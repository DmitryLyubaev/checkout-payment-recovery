import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import type { ChargeRequest, ChargeRow } from '../shared/types.ts';

type DbCharge = {
  id: string;
  idempotency_key: string;
  reference: string;
  amount_cents: number;
  currency: string;
  created_at: Date;
};

function toChargeRow(r: DbCharge): ChargeRow {
  return {
    id: r.id,
    idempotencyKey: r.idempotency_key,
    reference: r.reference,
    amountCents: r.amount_cents,
    currency: r.currency,
    createdAt: r.created_at.toISOString(),
  };
}

export async function createOrReplayCharge(
  pool: pg.Pool,
  req: ChargeRequest,
): Promise<{ kind: 'created' | 'replayed' | 'mismatch'; charge: ChargeRow }> {
  const id = `ch_${randomBytes(12).toString('hex')}`;
  const inserted = await pool.query<DbCharge>(
    `insert into provider.charges (id, idempotency_key, reference, amount_cents, currency)
     values ($1, $2, $3, $4, $5)
     on conflict (idempotency_key) do nothing
     returning *`,
    [id, req.idempotencyKey, req.reference, req.amountCents, req.currency],
  );
  if (inserted.rows.length === 1) {
    return { kind: 'created', charge: toChargeRow(inserted.rows[0]) };
  }
  const existing = await pool.query<DbCharge>(
    'select * from provider.charges where idempotency_key = $1',
    [req.idempotencyKey],
  );
  const charge = toChargeRow(existing.rows[0]);
  const same =
    charge.amountCents === req.amountCents &&
    charge.currency === req.currency &&
    charge.reference === req.reference;
  return { kind: same ? 'replayed' : 'mismatch', charge };
}

export async function countChargesByReference(pool: pg.Pool, reference: string): Promise<number> {
  const { rows } = await pool.query<{ count: string }>(
    'select count(*) from provider.charges where reference = $1',
    [reference],
  );
  return Number(rows[0].count);
}

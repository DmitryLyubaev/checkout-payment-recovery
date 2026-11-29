import type pg from 'pg';
import { ORDER_FIXTURE } from '../shared/fixture.ts';
import type { CheckoutView } from '../shared/types.ts';
import type { ProviderClient } from './providerClient.ts';

export async function createCheckout(pool: pg.Pool): Promise<CheckoutView> {
  const { rows } = await pool.query(
    `insert into checkout.orders (item_name, amount_cents, currency)
     values ($1, $2, $3) returning id`,
    [ORDER_FIXTURE.itemName, ORDER_FIXTURE.amountCents, ORDER_FIXTURE.currency],
  );
  return {
    orderId: rows[0].id,
    state: 'ready',
    itemName: ORDER_FIXTURE.itemName,
    amountCents: ORDER_FIXTURE.amountCents,
    currency: ORDER_FIXTURE.currency,
    confirmation: null,
  };
}

/** Read-only. confirmed = confirmation row; checking = attempt without confirmation; else ready. */
export async function getCheckout(pool: pg.Pool, orderId: string): Promise<CheckoutView | null> {
  const { rows } = await pool.query(
    `select o.id, o.item_name, o.amount_cents, o.currency,
            c.provider_charge_id, c.confirmed_at,
            (a.id is not null) as has_attempt
       from checkout.orders o
       left join checkout.order_confirmations c on c.order_id = o.id
       left join checkout.payment_attempts a on a.order_id = o.id
      where o.id = $1`,
    [orderId],
  );
  const r = rows[0];
  if (!r) return null;
  const confirmed = r.provider_charge_id !== null;
  return {
    orderId: r.id,
    state: confirmed ? 'confirmed' : r.has_attempt ? 'checking' : 'ready',
    itemName: r.item_name,
    amountCents: r.amount_cents,
    currency: r.currency,
    confirmation: confirmed
      ? { providerChargeId: r.provider_charge_id, confirmedAt: new Date(r.confirmed_at).toISOString() }
      : null,
  };
}

export async function payCheckout(
  pool: pg.Pool,
  provider: ProviderClient,
  orderId: string,
): Promise<{ httpStatus: 200 | 202 | 502; view: CheckoutView } | null> {
  const existing = await getCheckout(pool, orderId);
  if (!existing) return null;
  if (existing.state === 'confirmed') return { httpStatus: 200, view: existing };
  // The URL may use either UUID casing; everything below uses the stored canonical id.
  const canonicalId = existing.orderId;

  // Get or create the attempt; the unique order_id constraint makes concurrent calls share one key.
  await pool.query(
    `insert into checkout.payment_attempts (order_id, status)
     values ($1, 'sent') on conflict (order_id) do nothing`,
    [canonicalId],
  );
  const { rows } = await pool.query(
    `select id, idempotency_key from checkout.payment_attempts where order_id = $1`,
    [canonicalId],
  );
  const attempt = rows[0] as { id: string; idempotency_key: string };

  const outcome = await provider.createCharge({
    idempotencyKey: attempt.idempotency_key,
    amountCents: ORDER_FIXTURE.amountCents,
    currency: ORDER_FIXTURE.currency,
    reference: canonicalId,
  });

  if (outcome.kind === 'charged') {
    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query(
        `update checkout.payment_attempts
            set status = 'succeeded', provider_charge_id = $2, updated_at = now()
          where id = $1`,
        [attempt.id, outcome.chargeId],
      );
      await client.query(
        `insert into checkout.order_confirmations (order_id, payment_attempt_id, provider_charge_id)
         values ($1, $2, $3) on conflict do nothing`,
        [canonicalId, attempt.id, outcome.chargeId],
      );
      await client.query('commit');
    } catch (err) {
      await client.query('rollback').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  } else if (outcome.kind === 'uncertain') {
    // Guarded so a late timeout never downgrades an attempt another request already confirmed.
    await pool.query(
      `update checkout.payment_attempts set status = 'uncertain', updated_at = now()
        where id = $1 and status = 'sent'`,
      [attempt.id],
    );
  }

  const view = (await getCheckout(pool, canonicalId))!;
  if (view.state === 'confirmed') return { httpStatus: 200, view };
  return { httpStatus: outcome.kind === 'rejected' ? 502 : 202, view };
}

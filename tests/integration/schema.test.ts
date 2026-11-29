import { afterAll, describe, expect, it } from 'vitest';
import { testPool } from './helpers.ts';

const pool = testPool();
afterAll(() => pool.end());

describe('schema', () => {
  it('enforces one payment attempt per order and one confirmation per order', async () => {
    const { rows: [o] } = await pool.query(
      `insert into checkout.orders (item_name, amount_cents, currency) values ('x', 4250, 'AUD') returning id`);
    const { rows: [a] } = await pool.query(
      `insert into checkout.payment_attempts (order_id, status) values ($1, 'sent') returning id`, [o.id]);
    await expect(pool.query(`insert into checkout.payment_attempts (order_id, status) values ($1, 'sent')`, [o.id]))
      .rejects.toMatchObject({ code: '23505' });

    const confirm = (chargeId: string) => pool.query(
      `insert into checkout.order_confirmations (order_id, payment_attempt_id, provider_charge_id) values ($1, $2, $3)`,
      [o.id, a.id, chargeId]);
    await confirm('ch_1');
    await expect(confirm('ch_2')).rejects.toMatchObject({ code: '23505' });
  });

  it('enforces one provider charge per idempotency key', async () => {
    const key = crypto.randomUUID();
    const insert = () => pool.query(
      `insert into provider.charges (id, idempotency_key, reference, amount_cents, currency)
       values ($1, $2, 'ref', 4250, 'AUD')`, [`ch_${crypto.randomUUID()}`, key]);
    await insert();
    await expect(insert()).rejects.toMatchObject({ code: '23505' });
  });

  it('rejects non-positive amounts', async () => {
    await expect(pool.query(
      `insert into checkout.orders (item_name, amount_cents, currency) values ('x', 0, 'AUD')`))
      .rejects.toMatchObject({ code: '23514' });
    await expect(pool.query(
      `insert into provider.charges (id, idempotency_key, reference, amount_cents, currency)
       values ('ch_zero', $1, 'ref', 0, 'AUD')`, [crypto.randomUUID()]))
      .rejects.toMatchObject({ code: '23514' });
  });
});

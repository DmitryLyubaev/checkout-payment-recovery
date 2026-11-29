import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { Evidence } from '../shared/types.ts';
import type { ProviderClient } from './providerClient.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Read-only evidence for the on-screen demo panel, plus the provider's timeout switch. */
export function registerDemoRoutes(
  app: FastifyInstance,
  opts: { pool: pg.Pool; provider: ProviderClient },
): void {
  app.get('/api/demo/checkouts/:id/evidence', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!UUID.test(id)) return reply.code(404).send({ error: 'not_found' });

    const { rows } = await opts.pool.query(
      `select o.id as order_id, a.status, a.idempotency_key,
              (select count(*) from checkout.order_confirmations c where c.order_id = o.id) as confirmed
         from checkout.orders o
         left join checkout.payment_attempts a on a.order_id = o.id
        where o.id = $1`,
      [id],
    );
    const row = rows[0];
    if (!row) return reply.code(404).send({ error: 'not_found' });

    // The panel polls this every second: a provider outage must not hide the database facts.
    let simulatorCharges: number | null = null;
    let timeoutNextCharge: boolean | null = null;
    try {
      [simulatorCharges, timeoutNextCharge] = await Promise.all([
        opts.provider.countCharges(row.order_id),
        opts.provider.getMode(),
      ]);
    } catch {
      simulatorCharges = null;
      timeoutNextCharge = null;
    }
    const evidence: Evidence = {
      orderId: row.order_id,
      simulatorCharges,
      confirmedOrders: Number(row.confirmed),
      attempt: row.status ? { status: row.status, idempotencyKey: row.idempotency_key } : null,
      timeoutNextCharge,
    };
    return evidence;
  });

  app.put('/api/demo/provider-mode', async (request, reply) => {
    const value = (request.body as { timeoutNextCharge?: unknown } | null | undefined)?.timeoutNextCharge;
    if (typeof value !== 'boolean') return reply.code(400).send({ error: 'invalid_body' });
    try {
      return { timeoutNextCharge: await opts.provider.setMode(value) };
    } catch {
      return reply.code(502).send({ error: 'provider_unavailable' });
    }
  });
}

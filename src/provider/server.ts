import Fastify, { type FastifyInstance } from 'fastify';
import type pg from 'pg';
import { countChargesByReference, createOrReplayCharge } from './charges.ts';

type ChargeBody = { amountCents?: unknown; currency?: unknown; reference?: unknown };

export function buildProviderApp(opts: {
  pool: pg.Pool;
  timeoutDelayMs: number;
  logger?: boolean;
}): FastifyInstance {
  const app = Fastify({ logger: opts.logger ?? false });
  let timeoutNextCharge = false;

  app.post('/charges', async (request, reply) => {
    const key = request.headers['idempotency-key'];
    const body = (request.body ?? {}) as ChargeBody;
    const { amountCents, currency, reference } = body;
    if (
      typeof key !== 'string' ||
      key === '' ||
      typeof amountCents !== 'number' ||
      !Number.isInteger(amountCents) ||
      amountCents <= 0 ||
      typeof currency !== 'string' ||
      currency.length !== 3 ||
      typeof reference !== 'string' ||
      reference === ''
    ) {
      return reply.code(400).send({ error: 'invalid_request' });
    }

    const result = await createOrReplayCharge(opts.pool, {
      idempotencyKey: key,
      amountCents,
      currency,
      reference,
    });

    if (result.kind === 'mismatch') {
      return reply.code(422).send({ error: 'idempotency_key_reused' });
    }
    if (result.kind === 'replayed') {
      request.log.info({ chargeId: result.charge.id }, 'replay returned existing charge');
      return reply.code(200).send(result.charge);
    }

    request.log.info({ chargeId: result.charge.id }, 'charge committed');
    if (timeoutNextCharge) {
      timeoutNextCharge = false;
      request.log.info({ delayMs: opts.timeoutDelayMs }, 'delaying response');
      await new Promise((resolve) => setTimeout(resolve, opts.timeoutDelayMs));
    }
    return reply.code(201).send(result.charge);
  });

  app.put('/admin/mode', async (request, reply) => {
    const value = (request.body as { timeoutNextCharge?: unknown } | null)?.timeoutNextCharge;
    if (typeof value !== 'boolean') {
      return reply.code(400).send({ error: 'invalid_request' });
    }
    timeoutNextCharge = value;
    return { timeoutNextCharge };
  });

  app.get('/admin/mode', async () => ({ timeoutNextCharge }));

  app.get('/admin/charges/count', async (request, reply) => {
    const reference = (request.query as { reference?: unknown }).reference;
    if (typeof reference !== 'string' || reference === '') {
      return reply.code(400).send({ error: 'invalid_request' });
    }
    return { count: await countChargesByReference(opts.pool, reference) };
  });

  return app;
}

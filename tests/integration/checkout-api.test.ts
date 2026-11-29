import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createProviderClient, type ProviderClient } from '../../src/api/providerClient.ts';
import { buildApiApp } from '../../src/api/server.ts';
import { rowCount, startProvider, testPool } from './helpers.ts';

describe('checkout API', () => {
  let pool: pg.Pool;
  let provider: Awaited<ReturnType<typeof startProvider>>;
  let client: ProviderClient;
  let app: FastifyInstance;

  beforeAll(async () => {
    pool = testPool();
    provider = await startProvider(1500);
    client = createProviderClient({ baseUrl: provider.url, timeoutMs: 300 });
    app = buildApiApp({ pool, provider: client, demoRoutes: false });
  });

  afterAll(async () => {
    await app.close();
    await provider.close();
    await pool.end();
  });

  beforeEach(async () => {
    await client.setMode(false);
  });

  async function create() {
    const res = await app.inject({ method: 'POST', url: '/api/checkouts' });
    expect(res.statusCode).toBe(201);
    return res.json() as { orderId: string };
  }
  const pay = (id: string, a: FastifyInstance = app, payload?: object) =>
    a.inject({ method: 'POST', url: `/api/checkouts/${id}/pay`, payload });
  const get = (id: string) => app.inject({ method: 'GET', url: `/api/checkouts/${id}` });
  const charges = (id: string) =>
    rowCount(pool, 'select count(*) from provider.charges where reference = $1', [id]);
  const confirmations = (id: string) =>
    rowCount(pool, 'select count(*) from checkout.order_confirmations where order_id = $1', [id]);
  const attemptStatus = async (id: string) =>
    (await pool.query('select status from checkout.payment_attempts where order_id = $1', [id]))
      .rows[0]?.status;
  const onlyChargeId = async (id: string) =>
    (await pool.query('select id from provider.charges where reference = $1', [id])).rows[0].id;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  async function waitForCharge(id: string) {
    for (let i = 0; i < 100; i++) {
      if ((await charges(id)) > 0) return;
      await sleep(20);
    }
    throw new Error('charge never appeared');
  }

  it('creates a ready checkout from the fixture', async () => {
    const view = await create();
    const res = await get(view.orderId);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      state: 'ready',
      itemName: 'Synthetic Field Notebook',
      amountCents: 4250,
      currency: 'AUD',
      confirmation: null,
    });
  });

  it('confirms on the normal path with one charge and one confirmation', async () => {
    const { orderId: id } = await create();
    const res = await pay(id);
    expect(res.statusCode).toBe(200);
    expect(res.json().state).toBe('confirmed');
    expect(await charges(id)).toBe(1);
    expect(await confirmations(id)).toBe(1);
    expect(res.json().confirmation.providerChargeId).toBe(await onlyChargeId(id));
  });

  it('returns 202 checking when the provider times out after committing', async () => {
    const { orderId: id } = await create();
    await client.setMode(true);
    const res = await pay(id);
    expect(res.statusCode).toBe(202);
    expect(res.json().state).toBe('checking');
    expect(await charges(id)).toBe(1);
    expect(await confirmations(id)).toBe(0);
    expect(await attemptStatus(id)).toBe('uncertain');
  });

  it('recovers on a second pay with the same key and the original charge id', async () => {
    const { orderId: id } = await create();
    await client.setMode(true);
    expect((await pay(id)).statusCode).toBe(202);
    const keyBefore = (
      await pool.query('select idempotency_key from checkout.payment_attempts where order_id = $1', [id])
    ).rows[0].idempotency_key;
    const res = await pay(id);
    expect(res.statusCode).toBe(200);
    expect(res.json().state).toBe('confirmed');
    expect(res.json().confirmation.providerChargeId).toBe(await onlyChargeId(id));
    const keyAfter = (
      await pool.query('select idempotency_key from checkout.payment_attempts where order_id = $1', [id])
    ).rows[0].idempotency_key;
    expect(keyAfter).toBe(keyBefore);
    expect(await charges(id)).toBe(1);
    expect(await confirmations(id)).toBe(1);
    expect(await attemptStatus(id)).toBe('succeeded');
  });

  it('keeps one charge and one confirmation when five pays race while uncertain', async () => {
    const { orderId: id } = await create();
    await client.setMode(true);
    expect((await pay(id)).statusCode).toBe(202);
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => pay(id)));
    for (const r of results) {
      expect(r.statusCode).toBe(200);
      expect(r.json().state).toBe('confirmed');
    }
    expect(new Set(results.map((r) => r.json().confirmation.providerChargeId)).size).toBe(1);
    expect(await charges(id)).toBe(1);
    expect(await confirmations(id)).toBe(1);
  });

  it('keeps one charge and one confirmation when five first pays race', async () => {
    const { orderId: id } = await create();
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => pay(id)));
    for (const r of results) expect(r.statusCode).toBe(200);
    expect(await charges(id)).toBe(1);
    expect(await confirmations(id)).toBe(1);
  });

  it('does not downgrade a confirmed attempt when the first call times out late', async () => {
    const { orderId: id } = await create();
    await client.setMode(true);
    const a = pay(id);
    await waitForCharge(id);
    const b = await pay(id);
    expect(b.statusCode).toBe(200);
    expect(b.json().state).toBe('confirmed');
    const aRes = await a;
    expect(aRes.statusCode).toBe(200);
    expect(aRes.json().state).toBe('confirmed');
    expect(await attemptStatus(id)).toBe('succeeded');
    expect(await charges(id)).toBe(1);
    expect(await confirmations(id)).toBe(1);
  });

  it('does not call the provider when the order is already confirmed', async () => {
    const { orderId: id } = await create();
    expect((await pay(id)).statusCode).toBe(200);
    const calls: unknown[] = [];
    const stub: ProviderClient = {
      ...client,
      createCharge: async (req) => {
        calls.push(req);
        throw new Error('provider must not be called');
      },
    };
    const stubApp = buildApiApp({ pool, provider: stub, demoRoutes: false });
    const res = await pay(id, stubApp);
    expect(res.statusCode).toBe(200);
    expect(res.json().state).toBe('confirmed');
    expect(calls).toHaveLength(0);
    await stubApp.close();
  });

  it('ignores the pay body even when it is empty JSON, invalid JSON or an unknown type', async () => {
    const bodies: Array<[string, string]> = [
      ['application/json', ''],
      ['application/json', 'not json'],
      ['text/plain', 'hello'],
    ];
    for (const [contentType, payload] of bodies) {
      const { orderId: id } = await create();
      const res = await app.inject({
        method: 'POST',
        url: `/api/checkouts/${id}/pay`,
        headers: { 'content-type': contentType },
        payload,
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().state).toBe('confirmed');
      expect(await charges(id)).toBe(1);
    }
  });

  it('GET never changes the attempt', async () => {
    const { orderId: id } = await create();
    await client.setMode(true);
    await pay(id);
    for (let i = 0; i < 2; i++) {
      const res = await get(id);
      expect(res.statusCode).toBe(200);
      expect(res.json().state).toBe('checking');
    }
    expect(await attemptStatus(id)).toBe('uncertain');
  });

  it('returns 404 for unknown and malformed ids on GET and pay', async () => {
    for (const id of [randomUUID(), 'not-a-uuid']) {
      const g = await get(id);
      expect(g.statusCode).toBe(404);
      expect(g.json()).toEqual({ error: 'not_found' });
      const p = await pay(id);
      expect(p.statusCode).toBe(404);
      expect(p.json()).toEqual({ error: 'not_found' });
    }
  });

  it('treats an unreachable provider as uncertain and recovers once it is back', async () => {
    const { orderId: id } = await create();
    const deadApp = buildApiApp({
      pool,
      provider: createProviderClient({ baseUrl: 'http://127.0.0.1:1', timeoutMs: 300 }),
      demoRoutes: false,
    });
    const res = await pay(id, deadApp);
    expect(res.statusCode).toBe(202);
    expect(res.json().state).toBe('checking');
    expect(await charges(id)).toBe(0);
    await deadApp.close();

    const back = await pay(id);
    expect(back.statusCode).toBe(200);
    expect(back.json().state).toBe('confirmed');
    expect(await charges(id)).toBe(1);
    expect(await confirmations(id)).toBe(1);
  });

  it('charges the fixture amount even if the client sends one', async () => {
    const { orderId: id } = await create();
    const res = await pay(id, app, { amountCents: 1 });
    expect(res.statusCode).toBe(200);
    const row = (await pool.query('select amount_cents, currency from provider.charges where reference = $1', [id]))
      .rows[0];
    expect(row.amount_cents).toBe(4250);
    expect(row.currency).toBe('AUD');
  });

  it('uses the stored canonical id as the provider reference whichever casing the URL has', async () => {
    const { orderId: id } = await create();
    await client.setMode(true);
    const first = await pay(id.toUpperCase());
    expect(first.statusCode).toBe(202);
    expect(first.json().state).toBe('checking');
    expect(await charges(id)).toBe(1);
    const second = await pay(id);
    expect(second.statusCode).toBe(200);
    expect(second.json().state).toBe('confirmed');
    expect(await charges(id)).toBe(1);
    expect(await confirmations(id)).toBe(1);
  });

  it('returns 502 and keeps the attempt sent when the provider rejects the charge', async () => {
    const { orderId: id } = await create();
    const rejecting: ProviderClient = {
      ...client,
      createCharge: async () => ({ kind: 'rejected', status: 422 }),
    };
    const rejectApp = buildApiApp({ pool, provider: rejecting, demoRoutes: false });
    const res = await pay(id, rejectApp);
    await rejectApp.close();
    expect(res.statusCode).toBe(502);
    expect(res.json().state).toBe('checking');
    expect(await attemptStatus(id)).toBe('sent');
    expect(await confirmations(id)).toBe(0);
  });
});

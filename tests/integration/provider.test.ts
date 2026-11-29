import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type pg from 'pg';
import { countChargesByReference } from '../../src/provider/charges.ts';
import { buildProviderApp } from '../../src/provider/server.ts';
import { testPool } from './helpers.ts';

describe('simulated provider', () => {
  let pool: pg.Pool;
  let app: FastifyInstance;
  let key: string;
  let reference: string;
  let body: { amountCents: number; currency: string; reference: string };

  beforeAll(async () => {
    pool = testPool();
    app = buildProviderApp({ pool, timeoutDelayMs: 400, logger: false });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });
  beforeEach(async () => {
    key = randomUUID();
    reference = randomUUID();
    body = { amountCents: 4250, currency: 'AUD', reference };
    await arm(false);
  });

  const post = (k: string | undefined, payload: unknown) =>
    app.inject({
      method: 'POST',
      url: '/charges',
      headers: k === undefined ? {} : { 'idempotency-key': k },
      payload: payload as object,
    });
  const arm = (timeoutNextCharge: boolean) =>
    app.inject({ method: 'PUT', url: '/admin/mode', payload: { timeoutNextCharge } });

  it('creates a charge with 201', async () => {
    const res = await post(key, body);
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      id: expect.stringMatching(/^ch_[0-9a-f]{24}$/),
      amountCents: 4250,
    });
  });

  it('replays the same key with 200 and the same id, without a second row', async () => {
    const a = await post(key, body);
    const b = await post(key, body);
    expect(b.statusCode).toBe(200);
    expect(b.json().id).toBe(a.json().id);
    expect(await countChargesByReference(pool, reference)).toBe(1);
  });

  it('stores one row when five same-key requests race', async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => post(key, body)));
    expect(new Set(results.map((r) => r.json().id)).size).toBe(1);
    expect(await countChargesByReference(pool, reference)).toBe(1);
  });

  it('returns 422 when a key is reused with a different amount', async () => {
    expect((await post(key, body)).statusCode).toBe(201);
    const res = await post(key, { ...body, amountCents: 100 });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({ error: 'idempotency_key_reused' });
    expect(await countChargesByReference(pool, reference)).toBe(1);
  });

  it('returns 400 without Idempotency-Key or with amountCents 0, 42.5 or "4250"', async () => {
    expect((await post(undefined, body)).statusCode).toBe(400);
    for (const amountCents of [0, 42.5, '4250']) {
      expect((await post(key, { ...body, amountCents })).statusCode).toBe(400);
    }
    expect(await countChargesByReference(pool, reference)).toBe(0);
  });

  it('in timeout mode commits before replying and delays the reply', async () => {
    await arm(true);
    let settled = false;
    const pending = post(key, body).then((r) => {
      settled = true;
      return r;
    });
    await vi.waitFor(async () =>
      expect(await countChargesByReference(pool, reference)).toBe(1),
    );
    expect(settled).toBe(false);
    expect((await pending).statusCode).toBe(201);
  });

  it('clears timeout mode after one new charge', async () => {
    await arm(true);
    expect((await app.inject({ method: 'GET', url: '/admin/mode' })).json()).toEqual({
      timeoutNextCharge: true,
    });
    await post(key, body);
    expect((await app.inject({ method: 'GET', url: '/admin/mode' })).json()).toEqual({
      timeoutNextCharge: false,
    });
  });

  it('replays an existing key immediately while the first reply is delayed', async () => {
    await arm(true);
    let aSettled = false;
    const a = post(key, body).then((r) => {
      aSettled = true;
      return r;
    });
    await vi.waitFor(async () =>
      expect(await countChargesByReference(pool, reference)).toBe(1),
    );
    const b = await post(key, body);
    expect(aSettled).toBe(false);
    expect(b.statusCode).toBe(200);
    expect(b.json().id).toBe((await a).json().id);
  });

  it('counts charges by reference via GET /admin/charges/count', async () => {
    await post(key, body);
    const res = await app.inject({
      method: 'GET',
      url: `/admin/charges/count?reference=${reference}`,
    });
    expect(res.json()).toEqual({ count: 1 });
  });
});

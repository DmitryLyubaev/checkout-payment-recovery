import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { Socket } from 'node:net';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createProviderClient, type ProviderClient } from '../../src/api/providerClient.ts';
import { buildApiApp } from '../../src/api/server.ts';
import { startProvider, testPool } from './helpers.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

describe('demo routes', () => {
  let pool: pg.Pool;
  let provider: Awaited<ReturnType<typeof startProvider>>;
  let client: ProviderClient;
  let app: FastifyInstance;

  beforeAll(async () => {
    pool = testPool();
    provider = await startProvider(1500);
    client = createProviderClient({ baseUrl: provider.url, timeoutMs: 300 });
    app = buildApiApp({ pool, provider: client, demoRoutes: true });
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
    return (res.json() as { orderId: string }).orderId;
  }
  const pay = (id: string) => app.inject({ method: 'POST', url: `/api/checkouts/${id}/pay` });
  const evidence = (id: string) =>
    app.inject({ method: 'GET', url: `/api/demo/checkouts/${id}/evidence` });
  const putMode = (payload: unknown) =>
    app.inject({ method: 'PUT', url: '/api/demo/provider-mode', payload: payload as object });

  it('reports counts, attempt and provider mode for a checkout', async () => {
    const id = await create();
    const before = await evidence(id);
    expect(before.statusCode).toBe(200);
    expect(before.json()).toEqual({
      orderId: id,
      simulatorCharges: 0,
      confirmedOrders: 0,
      attempt: null,
      timeoutNextCharge: false,
    });

    expect((await pay(id)).statusCode).toBe(200);
    const after = (await evidence(id)).json();
    expect(after).toMatchObject({
      orderId: id,
      simulatorCharges: 1,
      confirmedOrders: 1,
      timeoutNextCharge: false,
    });
    expect(after.attempt.status).toBe('succeeded');
    expect(after.attempt.idempotencyKey).toMatch(UUID);
  });

  it('returns 404 for unknown and malformed ids', async () => {
    for (const id of [randomUUID(), 'not-a-uuid']) {
      const res = await evidence(id);
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'not_found' });
    }
  });

  it('arms and disarms timeout mode through PUT /api/demo/provider-mode', async () => {
    const id = await create();
    const on = await putMode({ timeoutNextCharge: true });
    expect(on.statusCode).toBe(200);
    expect(on.json()).toEqual({ timeoutNextCharge: true });
    expect(await client.getMode()).toBe(true);
    expect((await evidence(id)).json().timeoutNextCharge).toBe(true);

    const off = await putMode({ timeoutNextCharge: false });
    expect(off.json()).toEqual({ timeoutNextCharge: false });
    expect(await client.getMode()).toBe(false);
  });

  it('rejects a non-boolean provider-mode body with 400', async () => {
    for (const payload of [{ timeoutNextCharge: 'yes' }, {}, { timeoutNextCharge: 1 }]) {
      expect((await putMode(payload)).statusCode).toBe(400);
    }
    const noBody = await app.inject({ method: 'PUT', url: '/api/demo/provider-mode' });
    expect(noBody.statusCode).toBe(400);
    expect(await client.getMode()).toBe(false);
  });

  it('shows the gap: 1 charge, 0 confirmed, attempt uncertain after a timeout', async () => {
    const id = await create();
    await putMode({ timeoutNextCharge: true });
    expect((await pay(id)).statusCode).toBe(202);
    const gap = (await evidence(id)).json();
    expect(gap).toMatchObject({ simulatorCharges: 1, confirmedOrders: 0, timeoutNextCharge: false });
    expect(gap.attempt.status).toBe('uncertain');

    expect((await pay(id)).statusCode).toBe(200);
    const done = (await evidence(id)).json();
    expect(done).toMatchObject({ simulatorCharges: 1, confirmedOrders: 1 });
    expect(done.attempt.status).toBe('succeeded');
    expect(done.attempt.idempotencyKey).toBe(gap.attempt.idempotencyKey);
  });

  it('counts charges by the canonical id when the evidence URL is uppercase', async () => {
    const id = await create();
    expect((await pay(id)).statusCode).toBe(200);
    const res = (await evidence(id.toUpperCase())).json();
    expect(res).toMatchObject({ orderId: id, simulatorCharges: 1, confirmedOrders: 1 });
  });

  it('does not register demo routes when demoRoutes is false', async () => {
    const off = buildApiApp({ pool, provider: client, demoRoutes: false });
    const id = await create();
    expect((await off.inject({ method: 'GET', url: `/api/demo/checkouts/${id}/evidence` })).statusCode).toBe(404);
    const put = await off.inject({
      method: 'PUT',
      url: '/api/demo/provider-mode',
      payload: { timeoutNextCharge: true },
    });
    expect(put.statusCode).toBe(404);
    expect(await client.getMode()).toBe(false);
    await off.close();
  });

  it('keeps the database facts and nulls the provider facts when the provider is down', async () => {
    const id = await create();
    expect((await pay(id)).statusCode).toBe(200);
    const dead = buildApiApp({
      pool,
      provider: createProviderClient({ baseUrl: 'http://127.0.0.1:1', timeoutMs: 300 }),
      demoRoutes: true,
    });
    const res = await dead.inject({ method: 'GET', url: `/api/demo/checkouts/${id}/evidence` });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({
      orderId: id,
      simulatorCharges: null,
      confirmedOrders: 1,
      timeoutNextCharge: null,
    });
    expect(body.attempt.status).toBe('succeeded');

    const put = await dead.inject({
      method: 'PUT',
      url: '/api/demo/provider-mode',
      payload: { timeoutNextCharge: true },
    });
    expect(put.statusCode).toBe(502);
    expect(put.json()).toEqual({ error: 'provider_unavailable' });
    await dead.close();
  });

  it('returns nulls and 502 within a bounded time when the provider hangs', async () => {
    const sockets = new Set<Socket>();
    const hung = http.createServer(() => {
      /* accept the request and never respond */
    });
    hung.on('connection', (socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
    });
    await new Promise<void>((resolve) => hung.listen(0, '127.0.0.1', resolve));
    const { port } = hung.address() as { port: number };
    const slowApp = buildApiApp({
      pool,
      provider: createProviderClient({ baseUrl: `http://127.0.0.1:${port}`, timeoutMs: 300 }),
      demoRoutes: true,
    });
    try {
      const id = await create();
      expect((await pay(id)).statusCode).toBe(200);

      const started = Date.now();
      const res = await slowApp.inject({ method: 'GET', url: `/api/demo/checkouts/${id}/evidence` });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ simulatorCharges: null, confirmedOrders: 1, timeoutNextCharge: null });
      expect(res.json().attempt.status).toBe('succeeded');

      const put = await slowApp.inject({
        method: 'PUT',
        url: '/api/demo/provider-mode',
        payload: { timeoutNextCharge: true },
      });
      expect(put.statusCode).toBe(502);
      expect(put.json()).toEqual({ error: 'provider_unavailable' });
      expect(Date.now() - started).toBeLessThan(3000);
    } finally {
      await slowApp.close();
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => hung.close(() => resolve()));
    }
  });
});

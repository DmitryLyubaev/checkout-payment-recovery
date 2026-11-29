import Fastify, { type FastifyInstance } from 'fastify';
import type pg from 'pg';
import { registerDemoRoutes } from './demo.ts';
import { createCheckout, getCheckout, payCheckout } from './checkouts.ts';
import type { ProviderClient } from './providerClient.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function buildApiApp(opts: {
  pool: pg.Pool;
  provider: ProviderClient;
  demoRoutes: boolean;
}): FastifyInstance {
  const app = Fastify({ logger: false });
  if (opts.demoRoutes) registerDemoRoutes(app, { pool: opts.pool, provider: opts.provider });

  app.post('/api/checkouts', async (_request, reply) => {
    return reply.code(201).send(await createCheckout(opts.pool));
  });

  app.get('/api/checkouts/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const view = UUID.test(id) ? await getCheckout(opts.pool, id) : null;
    if (!view) return reply.code(404).send({ error: 'not_found' });
    return view;
  });

  // The pay body is ignored entirely: an encapsulated scope swaps every content-type parser for one
  // that discards the payload, so empty, malformed or unknown-typed bodies still reach the handler.
  app.register(async (payScope) => {
    payScope.removeAllContentTypeParsers();
    payScope.addContentTypeParser('*', { parseAs: 'buffer' }, (_request, _body, done) => {
      done(null, undefined);
    });
    payScope.post('/api/checkouts/:id/pay', async (request, reply) => {
      const { id } = request.params as { id: string };
      const result = UUID.test(id) ? await payCheckout(opts.pool, opts.provider, id) : null;
      if (!result) return reply.code(404).send({ error: 'not_found' });
      return reply.code(result.httpStatus).send(result.view);
    });
  });

  return app;
}

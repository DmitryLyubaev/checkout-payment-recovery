import { loadConfig } from '../shared/config.ts';
import { createPool } from '../shared/db.ts';
import { buildProviderApp } from './server.ts';

const config = loadConfig();
const app = buildProviderApp({
  pool: createPool(config.databaseUrl),
  timeoutDelayMs: config.providerTimeoutDelayMs,
  logger: true,
});
await app.listen({ port: config.providerPort, host: '0.0.0.0' });

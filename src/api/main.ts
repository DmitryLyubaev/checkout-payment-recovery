import { loadConfig } from '../shared/config.ts';
import { createPool } from '../shared/db.ts';
import { createProviderClient } from './providerClient.ts';
import { buildApiApp } from './server.ts';

const config = loadConfig();
const provider = createProviderClient({
  baseUrl: config.providerUrl,
  timeoutMs: config.providerClientTimeoutMs,
});
const app = buildApiApp({
  pool: createPool(config.databaseUrl),
  provider,
  demoRoutes: config.demoRoutes,
});
await app.listen({ port: config.apiPort, host: '0.0.0.0' });

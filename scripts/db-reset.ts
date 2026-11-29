import { loadConfig } from '../src/shared/config.ts';
import { createPool } from '../src/shared/db.ts';
import { migrate } from './migrate.ts';

const pool = createPool(loadConfig().databaseUrl);
try {
  await pool.query('drop schema if exists checkout cascade');
  await pool.query('drop schema if exists provider cascade');
  await pool.query('drop table if exists public.schema_migrations');
  const applied = await migrate(pool);
  console.log(`Reset. Applied: ${applied.join(', ')}`);
} finally {
  await pool.end();
}

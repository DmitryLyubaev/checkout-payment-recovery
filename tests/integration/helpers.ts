import type pg from 'pg';
import { loadConfig } from '../../src/shared/config.ts';
import { createPool } from '../../src/shared/db.ts';

export function testPool(): pg.Pool {
  return createPool(loadConfig().databaseUrl);
}

/** Runs a query and returns its count: the `count` column of a single row, else the number of rows. */
export async function rowCount(pool: pg.Pool, sql: string, params: unknown[] = []): Promise<number> {
  const { rows } = await pool.query(sql, params);
  return rows.length === 1 && 'count' in rows[0] ? Number(rows[0].count) : rows.length;
}

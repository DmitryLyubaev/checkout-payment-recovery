import pg from 'pg';

export function createPool(databaseUrl: string): pg.Pool {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  // An idle client can be terminated by the server (e.g. a database restart); without a listener
  // that 'error' event would crash the process. The pool discards the client and reconnects on demand.
  pool.on('error', (err) => {
    console.warn(`postgres pool: idle client error: ${err.message}`);
  });
  return pool;
}

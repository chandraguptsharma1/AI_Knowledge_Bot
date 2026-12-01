import pg from 'pg';
import { loadEnv } from './env.js';

// Return numeric/bigint as JS numbers where safe (costs, counts). bigserial ids
// stay below 2^53 for the life of this system.
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (v) => (v === null ? null : Number(v)));
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => (v === null ? null : Number(v)));

let pool: pg.Pool | undefined;

export function getPool(): pg.Pool {
  if (!pool) {
    loadEnv();
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_URL is not set (see .env.example)');
    // Hosted Postgres (e.g. Supabase) requires TLS; set PG_SSL=require to enable it.
    const ssl = process.env.PG_SSL === 'require' ? { rejectUnauthorized: false } : undefined;
    pool = new pg.Pool({ connectionString, ssl, max: Number(process.env.PG_POOL_MAX ?? 10) });
    pool.on('error', (err) => {
      // Idle client errors (e.g. DB restart) must not crash the process.
      console.error('[db] idle client error:', err.message);
    });
  }
  return pool;
}

export async function closePool(): Promise<void> {
  if (pool) {
    const p = pool;
    pool = undefined;
    await p.end();
  }
}

export type Queryable = Pick<pg.Pool | pg.PoolClient, 'query'>;

export async function query<T extends pg.QueryResultRow = any>(
  text: string,
  params: unknown[] = [],
  db: Queryable = getPool(),
): Promise<T[]> {
  const res = await db.query<T>(text, params as any[]);
  return res.rows;
}

export async function queryOne<T extends pg.QueryResultRow = any>(
  text: string,
  params: unknown[] = [],
  db: Queryable = getPool(),
): Promise<T | undefined> {
  const rows = await query<T>(text, params, db);
  return rows[0];
}

/** Run fn inside a transaction; rolls back on throw. */
export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

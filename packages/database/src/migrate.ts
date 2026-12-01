import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { getPool } from './pool.js';
import { loadEnv, repoRoot } from './env.js';

/**
 * Forward-only SQL migration runner. Each file runs in its own transaction and
 * is recorded with its checksum; editing an applied migration is an error.
 * A Postgres advisory lock prevents two processes migrating concurrently.
 */
export async function migrate(log: (m: string) => void = console.log): Promise<string[]> {
  const dir = join(repoRoot(), 'database', 'migrations');
  const files = readdirSync(dir).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
  // Advisory locks are session-scoped, so on a transaction-mode pooler (Supabase :6543)
  // migrations must use a session/direct connection via DATABASE_URL_MIGRATE.
  loadEnv();
  const migrateUrl = process.env.DATABASE_URL_MIGRATE;
  const own = migrateUrl
    ? new pg.Pool({ connectionString: migrateUrl, max: 1, ssl: process.env.PG_SSL === 'require' ? { rejectUnauthorized: false } : undefined })
    : undefined;
  const client = await (own ?? getPool()).connect();
  const applied: string[] = [];
  try {
    await client.query('SELECT pg_advisory_lock(727001)');
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    const done = new Map(
      (await client.query<{ name: string; checksum: string }>('SELECT name, checksum FROM schema_migrations')).rows.map(
        (r) => [r.name, r.checksum],
      ),
    );
    for (const file of files) {
      const sql = readFileSync(join(dir, file), 'utf8');
      const checksum = createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');
      const prev = done.get(file);
      if (prev) {
        if (prev !== checksum) throw new Error(`Migration ${file} was modified after being applied`);
        continue;
      }
      log(`[migrate] applying ${file}`);
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [file, checksum]);
        await client.query('COMMIT');
        applied.push(file);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} failed: ${(err as Error).message}`);
      }
    }
    if (applied.length === 0) log('[migrate] database is up to date');
    return applied;
  } finally {
    await client.query('SELECT pg_advisory_unlock(727001)').catch(() => undefined);
    client.release();
    if (own) await own.end();
  }
}

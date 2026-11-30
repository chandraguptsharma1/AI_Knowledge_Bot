import { query, queryOne, type Queryable, getPool } from '../pool.js';
import { audit } from './audit.js';

export async function getSetting<T>(key: string, fallback: T, db: Queryable = getPool()): Promise<T> {
  const row = await queryOne<{ value: T }>('SELECT value FROM app_settings WHERE key = $1', [key], db);
  return row ? row.value : fallback;
}

export async function getAllSettings(db: Queryable = getPool()): Promise<Record<string, unknown>> {
  const rows = await query<{ key: string; value: unknown }>('SELECT key, value FROM app_settings ORDER BY key', [], db);
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export async function setSetting(key: string, value: unknown, actor: string, db: Queryable = getPool()): Promise<void> {
  await query(
    `INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ($1, $2::jsonb, $3, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [key, JSON.stringify(value), actor],
    db,
  );
  await audit({ actor, action: 'setting.update', entityType: 'setting', entityId: key, data: { value } }, db);
}

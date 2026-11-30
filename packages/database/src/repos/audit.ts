import { query, type Queryable, getPool } from '../pool.js';

export interface AuditEntry {
  actor: string;
  action: string;
  entityType?: string;
  entityId?: string;
  data?: Record<string, unknown>;
  ip?: string;
}

export async function audit(e: AuditEntry, db: Queryable = getPool()): Promise<void> {
  await query(
    'INSERT INTO audit_log (actor, action, entity_type, entity_id, data, ip) VALUES ($1,$2,$3,$4,$5,$6)',
    [e.actor, e.action, e.entityType ?? null, e.entityId ?? null, JSON.stringify(e.data ?? {}), e.ip ?? null],
    db,
  );
}

export async function logProduction(
  productionId: string | undefined | null,
  botId: string | null,
  level: 'debug' | 'info' | 'warn' | 'error',
  message: string,
  data?: unknown,
  db: Queryable = getPool(),
): Promise<void> {
  await query(
    'INSERT INTO production_logs (production_id, bot_id, level, message, data) VALUES ($1,$2,$3,$4,$5)',
    [productionId ?? null, botId, level, message, data === undefined ? null : JSON.stringify(data)],
    db,
  );
}

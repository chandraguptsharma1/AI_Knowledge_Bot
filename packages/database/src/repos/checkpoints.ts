import { query, queryOne, type Queryable, getPool } from '../pool.js';

export interface CheckpointRow {
  production_id: string;
  stage: string;
  input_hash: string;
  status: 'running' | 'completed' | 'failed' | 'invalidated';
  output: unknown;
  attempts: number;
  worker_id: string | null;
  error: string | null;
  started_at: string;
  completed_at: string | null;
}

export async function getCheckpoint(productionId: string, stage: string, db: Queryable = getPool()) {
  return queryOne<CheckpointRow>(
    'SELECT * FROM stage_checkpoints WHERE production_id = $1 AND stage = $2',
    [productionId, stage],
    db,
  );
}

/** Returns a completed checkpoint only if its input hash matches (inputs unchanged). */
export async function findCompletedCheckpoint(productionId: string, stage: string, inputHash: string, db: Queryable = getPool()) {
  return queryOne<CheckpointRow>(
    `SELECT * FROM stage_checkpoints WHERE production_id = $1 AND stage = $2 AND input_hash = $3 AND status = 'completed'`,
    [productionId, stage, inputHash],
    db,
  );
}

export async function startCheckpoint(productionId: string, stage: string, inputHash: string, workerId: string, db: Queryable = getPool()) {
  await query(
    `INSERT INTO stage_checkpoints (production_id, stage, input_hash, status, attempts, worker_id, started_at)
     VALUES ($1,$2,$3,'running',1,$4,now())
     ON CONFLICT (production_id, stage) DO UPDATE SET
       input_hash = EXCLUDED.input_hash, status = 'running', worker_id = EXCLUDED.worker_id,
       attempts = stage_checkpoints.attempts + 1, error = NULL, started_at = now(), completed_at = NULL`,
    [productionId, stage, inputHash, workerId],
    db,
  );
}

export async function completeCheckpoint(productionId: string, stage: string, output: unknown, db: Queryable = getPool()) {
  await query(
    `UPDATE stage_checkpoints SET status = 'completed', output = $3::jsonb, completed_at = now(), error = NULL
     WHERE production_id = $1 AND stage = $2`,
    [productionId, stage, JSON.stringify(output ?? null)],
    db,
  );
}

export async function failCheckpoint(productionId: string, stage: string, error: string, db: Queryable = getPool()) {
  await query(
    `UPDATE stage_checkpoints SET status = 'failed', error = $3 WHERE production_id = $1 AND stage = $2`,
    [productionId, stage, error.slice(0, 4000)],
    db,
  );
}

/** Invalidate a stage and everything after it (used by revision requests). */
export async function invalidateCheckpoints(productionId: string, stages: string[], db: Queryable = getPool()) {
  await query(
    `UPDATE stage_checkpoints SET status = 'invalidated' WHERE production_id = $1 AND stage = ANY($2)`,
    [productionId, stages],
    db,
  );
}

export async function listCheckpoints(productionId: string, db: Queryable = getPool()) {
  return query<CheckpointRow>('SELECT * FROM stage_checkpoints WHERE production_id = $1 ORDER BY started_at', [productionId], db);
}

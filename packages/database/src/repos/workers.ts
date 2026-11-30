import type { WorkerHeartbeat } from '@tkt/shared-types';
import { query, type Queryable, getPool } from '../pool.js';

export async function upsertWorkerStatus(hb: WorkerHeartbeat, db: Queryable = getPool()): Promise<void> {
  await query(
    `INSERT INTO worker_status (worker_id, bot_id, queue, pid, hostname, status, concurrency, active_jobs,
        processed, failed, memory_rss_mb, cpu_percent, started_at, last_beat_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,$14)
     ON CONFLICT (worker_id) DO UPDATE SET
       status = EXCLUDED.status, concurrency = EXCLUDED.concurrency, active_jobs = EXCLUDED.active_jobs,
       processed = EXCLUDED.processed, failed = EXCLUDED.failed, memory_rss_mb = EXCLUDED.memory_rss_mb,
       cpu_percent = EXCLUDED.cpu_percent, last_beat_at = EXCLUDED.last_beat_at`,
    [
      hb.workerId, hb.botId, hb.queue, hb.pid, hb.hostname, hb.status, hb.concurrency, JSON.stringify(hb.activeJobs),
      hb.processed, hb.failed, hb.memoryRssMb, hb.cpuPercent, hb.startedAt, hb.lastBeatAt,
    ],
    db,
  );
}

export async function listWorkers(db: Queryable = getPool()) {
  return query(
    `SELECT *, EXTRACT(EPOCH FROM (now() - last_beat_at)) * 1000 AS ms_since_beat
     FROM worker_status ORDER BY bot_id, started_at DESC`,
    [],
    db,
  );
}

/** Remove stopped/dead worker rows older than the given age. */
export async function pruneWorkers(olderThanMs: number, db: Queryable = getPool()) {
  await query(`DELETE FROM worker_status WHERE last_beat_at < now() - ($1::text || ' milliseconds')::interval`, [String(olderThanMs)], db);
}

export async function recordJobStart(
  r: { queue: string; jobId: string; botId: string; workerId: string; productionId?: string; stage?: string; attempt: number },
  db: Queryable = getPool(),
): Promise<number> {
  const rows = await query<{ id: number }>(
    `INSERT INTO job_runs (queue, job_id, bot_id, worker_id, production_id, stage, attempt, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'running') RETURNING id`,
    [r.queue, r.jobId, r.botId, r.workerId, r.productionId ?? null, r.stage ?? null, r.attempt],
    db,
  );
  return rows[0]!.id;
}

export async function recordJobEnd(
  runId: number,
  status: 'completed' | 'failed' | 'skipped' | 'cancelled',
  error?: string,
  db: Queryable = getPool(),
): Promise<void> {
  await query(
    `UPDATE job_runs SET status = $2, error = $3, finished_at = now(),
       duration_ms = (EXTRACT(EPOCH FROM (now() - started_at)) * 1000)::int WHERE id = $1`,
    [runId, status, error?.slice(0, 4000) ?? null],
    db,
  );
}

export async function recordDeadLetter(
  d: { queue: string; jobId: string; jobName?: string; data: unknown; error: string; attempts: number },
  db: Queryable = getPool(),
): Promise<void> {
  await query(
    'INSERT INTO dead_letters (queue, job_id, job_name, data, error, attempts) VALUES ($1,$2,$3,$4,$5,$6)',
    [d.queue, d.jobId, d.jobName ?? null, JSON.stringify(d.data), d.error.slice(0, 4000), d.attempts],
    db,
  );
}

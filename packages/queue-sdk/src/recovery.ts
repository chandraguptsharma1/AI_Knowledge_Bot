import { getProduction, query, queryOne, transitionProduction, audit } from '@tkt/database';
import type { JobEnvelope, ProductionState } from '@tkt/shared-types';
import { enqueue } from './queues.js';

interface DeadLetterRow {
  id: number;
  queue: string;
  job_id: string;
  data: JobEnvelope<any>;
  error: string | null;
  resolved_at: string | null;
}

/**
 * Retry a dead-lettered job. If it belongs to a FAILED production, the
 * production is first moved back to the state it failed in. The SAME envelope
 * (same input hash) is re-enqueued, so already-completed stages are skipped by
 * their checkpoints and only the failed stage actually runs again.
 */
export async function retryDeadLetter(deadLetterId: number, actor: string): Promise<{ jobId: string }> {
  const dl = await queryOne<DeadLetterRow>('SELECT * FROM dead_letters WHERE id = $1', [deadLetterId]);
  if (!dl) throw new Error(`dead letter ${deadLetterId} not found`);
  if (dl.resolved_at) throw new Error(`dead letter ${deadLetterId} already resolved`);
  const pid = dl.data.productionId;
  if (pid) {
    const prod = await getProduction(pid);
    if (prod?.state === 'FAILED') {
      const back = (prod.previous_state ?? 'DISCOVERED') as ProductionState;
      await transitionProduction(pid, back, { actor, reason: `retry dead letter ${deadLetterId}` });
    }
  }
  const { jobId } = await enqueue(dl.queue, { ...dl.data, requestedBy: actor }, { jobId: dl.job_id });
  await query(`UPDATE dead_letters SET resolved_at = now(), resolution = 'retried' WHERE id = $1`, [deadLetterId]);
  await audit({ actor, action: 'dead_letter.retry', entityType: 'dead_letter', entityId: String(deadLetterId), data: { queue: dl.queue, jobId } });
  return { jobId };
}

/** Resume a FAILED production by retrying its most recent unresolved dead letter. */
export async function resumeProduction(productionId: string, actor: string): Promise<{ jobId: string } | null> {
  const dl = await queryOne<{ id: number }>(
    `SELECT id FROM dead_letters WHERE resolved_at IS NULL AND data->>'productionId' = $1 ORDER BY failed_at DESC LIMIT 1`,
    [productionId],
  );
  if (!dl) return null;
  return retryDeadLetter(dl.id, actor);
}

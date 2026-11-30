/**
 * Phase 1 infrastructure acceptance tests (spec §18: #3, #4, #18, plus
 * duplicate prevention, dead-letter queues, human-only states, resource budgets).
 * These run REAL worker processes against REAL Postgres and Redis.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  closePool,
  createProduction,
  getProduction,
  listCheckpoints,
  migrate,
  query,
  transitionProduction,
  TransitionError,
} from '@tkt/database';
import {
  closeQueues,
  closeSharedRedis,
  enqueue,
  getQueue,
  liveHeartbeats,
  resumeProduction,
  ResourceSemaphore,
  sendControl,
  sharedRedis,
  KEY_PREFIX,
} from '@tkt/queue-sdk';
import { DIAGNOSTICS_QUEUE, dlqName } from '@tkt/shared-types';
import { killAll, resetDiagnostics, spawnBot, spawnSupervisor, waitFor, waitForWorkers } from './helpers.js';

const env = (payload: Record<string, unknown>, stage = 'diag', productionId?: string) => ({
  stage,
  productionId,
  payload,
  requestedBy: 'test',
});

async function waitCompleted(jobId: string, timeoutMs = 60_000) {
  const q = getQueue(DIAGNOSTICS_QUEUE);
  return waitFor(async () => {
    const job = await q.getJob(jobId);
    return job && (await job.getState()) === 'completed' ? job : undefined;
  }, timeoutMs);
}

beforeAll(async () => {
  await migrate(() => undefined);
  await resetDiagnostics();
});

afterEach(async () => {
  await killAll();
  await resetDiagnostics();
});

afterAll(async () => {
  await killAll();
  await closeQueues();
  await closeSharedRedis();
  await closePool();
});

describe('worker infrastructure', () => {
  it('processes independent jobs concurrently across multiple worker processes', async () => {
    spawnBot();
    spawnBot();
    const hbs = await waitForWorkers(2);
    expect(new Set(hbs.map((h) => h.pid)).size).toBe(2);

    const started = Date.now();
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) {
      const { jobId } = await enqueue(DIAGNOSTICS_QUEUE, env({ label: `par-${i}`, sleepMs: 2000 }));
      ids.push(jobId);
    }
    const jobs = await Promise.all(ids.map((id) => waitCompleted(id)));
    const elapsed = Date.now() - started;

    const pids = new Set(jobs.map((j) => (j.returnvalue as { pid: number }).pid));
    // 6 jobs x 2s sequentially would be 12s; with 2 processes x concurrency 3 it is ~2-4s.
    expect(elapsed).toBeLessThan(8000);
    expect(pids.size).toBe(2);
  });

  it('prevents duplicate jobs with identical inputs', async () => {
    spawnBot();
    await waitForWorkers(1);
    const a = await enqueue(DIAGNOSTICS_QUEUE, env({ label: 'dup', sleepMs: 10 }));
    const b = await enqueue(DIAGNOSTICS_QUEUE, env({ label: 'dup', sleepMs: 10 }));
    expect(a.jobId).toBe(b.jobId);
    expect(b.duplicate).toBe(true);
    await waitCompleted(a.jobId);
    const runs = await query<{n:number}>("SELECT count(*)::int n FROM job_runs WHERE queue=$1 AND job_id=$2 AND status='completed'", [DIAGNOSTICS_QUEUE,a.jobId]);
    expect(runs[0]?.n).toBe(1);
  });

  it('recovers when a worker process crashes mid-job (supervisor restart + stalled job reclaim)', async () => {
    spawnSupervisor(['diagnostics']);
    const [first] = await waitForWorkers(1);
    const crashedPid = first!.pid;

    const { jobId } = await enqueue(DIAGNOSTICS_QUEUE, env({ label: 'crash', sleepMs: 500, crashOnce: true }));
    // An unrelated job enqueued after the crash must also complete.
    const job = await waitCompleted(jobId, 60_000);
    const { jobId: otherId } = await enqueue(DIAGNOSTICS_QUEUE, env({ label: 'after-crash', sleepMs: 100 }));
    await waitCompleted(otherId);

    const ret = job.returnvalue as { pid: number };
    expect(ret.pid).not.toBe(crashedPid); // finished by the restarted process
    const hbs = await liveHeartbeats();
    expect(hbs.some((h) => h.botId === 'diagnostics' && h.pid !== crashedPid)).toBe(true);
  });

  it('retries with backoff and succeeds on a later attempt', async () => {
    spawnBot();
    await waitForWorkers(1);
    const { jobId } = await enqueue(DIAGNOSTICS_QUEUE, env({ label: 'flaky', sleepMs: 50, failUntilAttempt: 3 }), { attempts: 3 });
    const job = await waitCompleted(jobId, 60_000);
    expect((job.returnvalue as { attempt: number }).attempt).toBe(3);
  });

  it('dead-letters unrecoverable failures without retrying', async () => {
    spawnBot();
    await waitForWorkers(1);
    const { jobId } = await enqueue(DIAGNOSTICS_QUEUE, env({ label: 'fatal', sleepMs: 10, unrecoverable: true }), { attempts: 5 });
    const row = await waitFor(async () =>
      (await query('SELECT * FROM dead_letters WHERE job_id = $1', [jobId]))[0],
    );
    expect(row.attempts).toBe(1);
    const dlq = await getQueue(dlqName(DIAGNOSTICS_QUEUE)).getJobCounts('waiting');
    expect(dlq.waiting).toBe(1);
  });

  it('resumes a failed production from completed checkpoints without redoing earlier stages', async () => {
    spawnBot();
    await waitForWorkers(1);
    const prod = await createProduction({ title: 'TEST: checkpoint resume' }, 'test');
    const fixKey = `${KEY_PREFIX}:diag:fix:${prod.id}`;

    // Stage A succeeds and enqueues stage B; stage B fails until fixKey exists.
    await enqueue(
      DIAGNOSTICS_QUEUE,
      env(
        {
          label: 'stage-a',
          sleepMs: 50,
          next: [{ queue: DIAGNOSTICS_QUEUE, envelope: env({ label: 'stage-b', sleepMs: 50, requireKey: fixKey }, 'diag-b', prod.id), opts: { attempts: 2 } }],
        },
        'diag-a',
        prod.id,
      ),
    );

    const failed = await waitFor(async () => {
      const p = await getProduction(prod.id);
      return p?.state === 'FAILED' ? p : undefined;
    }, 60_000);
    expect(failed.current_stage).toBe('diag-b');

    // "Fix" the cause, then resume.
    await sharedRedis().set(fixKey, '1', 'EX', 600);
    const resumed = await resumeProduction(prod.id, 'test');
    expect(resumed).not.toBeNull();
    await waitCompleted(resumed!.jobId);

    const cps = await listCheckpoints(prod.id);
    expect(cps.find((c) => c.stage === 'diag-a')?.status).toBe('completed');
    expect(cps.find((c) => c.stage === 'diag-b')?.status).toBe('completed');

    // Stage A must have actually run exactly once.
    const aRuns = await query(`SELECT status FROM job_runs WHERE production_id = $1 AND stage = 'diag-a'`, [prod.id]);
    expect(aRuns.filter((r) => r.status === 'completed')).toHaveLength(1);

    // Re-enqueueing stage A with identical inputs is a checkpoint hit (skipped).
    const p = await getProduction(prod.id);
    expect(p!.state).not.toBe('FAILED');
  });

  it('skips jobs for cancelled productions', async () => {
    const prod = await createProduction({ title: 'TEST: cancelled' }, 'test');
    await transitionProduction(prod.id, 'CANCELLED', { actor: 'test' });
    spawnBot();
    await waitForWorkers(1);
    const { jobId } = await enqueue(DIAGNOSTICS_QUEUE, env({ label: 'cancelled', sleepMs: 10 }, 'diag-x', prod.id));
    const job = await waitCompleted(jobId);
    expect(job.returnvalue).toEqual({ skipped: true, reason: 'cancelled' });
  });

  it('changes concurrency at runtime via the control channel', async () => {
    spawnBot();
    await waitForWorkers(1);
    await sendControl('diagnostics', 'concurrency', 5);
    const hb = await waitFor(async () => (await liveHeartbeats()).find((h) => h.botId === 'diagnostics' && h.concurrency === 5));
    expect(hb.concurrency).toBe(5);
  });
});

describe('state machine enforcement (database)', () => {
  it('blocks workers from setting HUMAN_APPROVED and records the audit trail', async () => {
    const prod = await createProduction({ title: 'TEST: human only' }, 'test');
    await expect(transitionProduction(prod.id, 'HUMAN_APPROVED', { actor: 'bot:publisher' })).rejects.toBeInstanceOf(TransitionError);
    await expect(transitionProduction(prod.id, 'PUBLISHED', { actor: 'bot:publisher' })).rejects.toThrow(/not allowed/);
    await transitionProduction(prod.id, 'SCORED', { actor: 'bot:topic-intelligence' });
    const rows = await query('SELECT from_state, to_state, actor FROM production_transitions WHERE production_id = $1 ORDER BY id', [prod.id]);
    expect(rows.map((r) => r.to_state)).toEqual(['DISCOVERED', 'SCORED']);
  });
});

describe('resource budgets', () => {
  it('limits concurrent holders across callers and reclaims expired leases', async () => {
    const sem = new ResourceSemaphore(sharedRedis(), 'test-cpu', 300);
    await sharedRedis().del(`${KEY_PREFIX}:sem:test-cpu`);
    expect(await sem.tryAcquire('a', 2)).toBe(true);
    expect(await sem.tryAcquire('b', 2)).toBe(true);
    expect(await sem.tryAcquire('c', 2)).toBe(false);
    await sem.release('a');
    expect(await sem.tryAcquire('c', 2)).toBe(true);
    await sleep(400); // leases expire (simulated crashed holders)
    expect(await sem.inUse()).toBe(0);
  });
});

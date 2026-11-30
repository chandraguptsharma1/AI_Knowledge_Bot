import { setTimeout as sleep } from 'node:timers/promises';
import { NonRetryableError, sharedRedis, KEY_PREFIX, type BotHandler, type NextJob } from '@tkt/queue-sdk';

/**
 * Diagnostics bot — exercises the worker infrastructure (concurrency, crash
 * recovery, retries, dead-lettering, checkpoints). Not part of video production.
 */
export interface DiagnosticsPayload extends Record<string, unknown> {
  label?: string;
  sleepMs?: number;
  /** Throw on attempts < failUntilAttempt (1-based). */
  failUntilAttempt?: number;
  /** Throw a non-retryable error. */
  unrecoverable?: boolean;
  /** Kill the whole process mid-job once per job id (simulates a crash). */
  crashOnce?: boolean;
  /** Fail permanently unless this Redis key exists (lets a test "fix" the cause). */
  requireKey?: string;
  next?: NextJob[];
}

export const diagnosticsHandler: BotHandler<DiagnosticsPayload> = async (ctx) => {
  const p = ctx.payload;
  const attempt = ctx.job.attemptsMade + 1;
  await ctx.progress(10, `attempt ${attempt}`);

  if (p.crashOnce) {
    const marker = `${KEY_PREFIX}:diag:crashed:${ctx.job.id}`;
    const first = await sharedRedis().set(marker, ctx.workerId, 'EX', 3600, 'NX');
    if (first === 'OK') {
      console.log(`[diagnostics] simulating crash on job ${ctx.job.id} (pid ${process.pid})`);
      await sleep(300);
      process.exit(1);
    }
  }

  const ms = Math.min(p.sleepMs ?? 500, 120_000);
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (ctx.signal.aborted) throw ctx.signal.reason ?? new Error('aborted');
    await sleep(Math.min(250, end - Date.now()));
  }

  if (p.unrecoverable) throw new NonRetryableError('diagnostics: unrecoverable failure requested');
  if (p.failUntilAttempt && attempt < p.failUntilAttempt) throw new Error(`diagnostics: planned failure on attempt ${attempt}`);
  if (p.requireKey && !(await sharedRedis().exists(p.requireKey))) {
    throw new Error(`diagnostics: required key ${p.requireKey} missing`);
  }

  await ctx.progress(100, 'done');
  return {
    output: { label: p.label, pid: process.pid, workerId: ctx.workerId, attempt, finishedAt: new Date().toISOString() },
    next: p.next,
  };
};

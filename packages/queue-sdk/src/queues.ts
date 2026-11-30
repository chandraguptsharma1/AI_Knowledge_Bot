import { Queue, type JobsOptions } from 'bullmq';
import { createHash } from 'node:crypto';
import { BOTS, dlqName, type BotDefinition, type JobEnvelope } from '@tkt/shared-types';
import { sharedRedis, KEY_PREFIX } from './connection.js';

const queues = new Map<string, Queue>();

export function getQueue(name: string): Queue {
  let q = queues.get(name);
  if (!q) {
    q = new Queue(name, { connection: sharedRedis(), prefix: KEY_PREFIX });
    queues.set(name, q);
  }
  return q;
}

export async function closeQueues(): Promise<void> {
  await Promise.all([...queues.values()].map((q) => q.close()));
  queues.clear();
}

export function allQueueNames(): string[] {
  return Object.values(BOTS).map((b) => b.queue);
}

export function botForQueue(queue: string): BotDefinition | undefined {
  return Object.values(BOTS).find((b) => b.queue === queue);
}

/** Stable hash of arbitrary JSON input (key order independent). */
export function hashInput(value: unknown): string {
  return createHash('sha256').update(stableStringify(value)).digest('hex').slice(0, 32);
}

export function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .sort()
    .filter((k) => o[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`)
    .join(',')}}`;
}

export class BackpressureError extends Error {
  constructor(readonly queue: string, readonly depth: number, readonly limit: number) {
    super(`Queue ${queue} is full (${depth}/${limit}); try again later`);
  }
}

export interface EnqueueOptions {
  priority?: number; // 1 (highest) .. 2^21
  delayMs?: number;
  /** Reject if waiting+delayed exceeds this. Default 500. */
  maxDepth?: number;
  attempts?: number;
  /** Override the deterministic job id. */
  jobId?: string;
}

/**
 * Enqueue a job with a deterministic id derived from (production, stage,
 * inputHash). BullMQ ignores adds with an existing id, which gives duplicate
 * prevention across retries, restarts and racing schedulers.
 */
export async function enqueue<P extends Record<string, unknown>>(
  queue: string,
  envelope: JobEnvelope<P>,
  opts: EnqueueOptions = {},
): Promise<{ jobId: string; duplicate: boolean }> {
  const q = getQueue(queue);
  const inputHash = envelope.inputHash ?? hashInput(envelope.payload);
  const env = { ...envelope, inputHash };
  const jobId =
    opts.jobId ??
    // BullMQ disallows ':' in custom ids.
    [envelope.productionId ?? 'global', envelope.stage, inputHash].join('__');

  const existing = await q.getJob(jobId);
  if (existing) {
    const state = await existing.getState();
    // A failed job in the main queue can be retried by re-adding: remove first.
    if (state === 'failed') await existing.remove();
    else return { jobId, duplicate: true };
  }

  const maxDepth = opts.maxDepth ?? 500;
  const counts = await q.getJobCounts('waiting', 'delayed', 'prioritized');
  const depth = (counts.waiting ?? 0) + (counts.delayed ?? 0) + (counts.prioritized ?? 0);
  if (depth >= maxDepth) throw new BackpressureError(queue, depth, maxDepth);

  const bot = botForQueue(queue);
  const jobOpts: JobsOptions = {
    jobId,
    priority: opts.priority,
    delay: opts.delayMs,
    attempts: opts.attempts ?? bot?.attempts ?? 3,
    backoff: { type: 'exponential', delay: 2000 },
    removeOnComplete: { age: 7 * 24 * 3600, count: 2000 },
    removeOnFail: { age: 30 * 24 * 3600 },
  };
  await q.add(envelope.stage, env, jobOpts);
  return { jobId, duplicate: false };
}

export async function moveToDeadLetter(queue: string, jobId: string, data: unknown, error: string): Promise<void> {
  await getQueue(dlqName(queue)).add('dead-letter', { originalQueue: queue, originalJobId: jobId, data, error }, {
    jobId: `${jobId}__dlq__${Date.now()}`,
    removeOnComplete: false,
  });
}

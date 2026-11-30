import type { JobEnvelope } from '@tkt/shared-types';
import { getQueue } from './queues.js';

/**
 * Repeatable jobs via BullMQ Job Schedulers. Upserting is idempotent: calling it
 * from several processes (bot start-up, API settings change) yields one schedule.
 */
export async function upsertSchedule(
  queue: string,
  schedulerId: string,
  everyMs: number,
  envelope: JobEnvelope<Record<string, unknown>>,
): Promise<void> {
  if (!Number.isFinite(everyMs) || everyMs < 60_000) throw new Error(`schedule interval too short: ${everyMs}ms`);
  await getQueue(queue).upsertJobScheduler(
    schedulerId,
    { every: everyMs },
    {
      name: envelope.stage,
      data: envelope,
      opts: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: { age: 7 * 24 * 3600, count: 500 },
        removeOnFail: { age: 30 * 24 * 3600 },
      },
    },
  );
}

export async function removeSchedule(queue: string, schedulerId: string): Promise<boolean> {
  return getQueue(queue).removeJobScheduler(schedulerId);
}

export interface ScheduleInfo {
  id: string;
  queue: string;
  everyMs?: number;
  nextRunAt?: number;
}

export async function listSchedules(queue: string): Promise<ScheduleInfo[]> {
  const items = await getQueue(queue).getJobSchedulers(0, 50);
  return items.map((s) => ({
    id: s.key,
    queue,
    everyMs: s.every ? Number(s.every) : undefined,
    nextRunAt: s.next,
  }));
}

export const TREND_SCHEDULER_ID = 'trend-scan';
export const TREND_QUEUE = 'trend-discovery';

/** Keeps the Trend Hunter schedule in line with the settings. */
export async function syncTrendSchedule(enabled: boolean, intervalMinutes: number): Promise<ScheduleInfo | null> {
  if (!enabled) {
    await removeSchedule(TREND_QUEUE, TREND_SCHEDULER_ID);
    return null;
  }
  const minutes = Math.max(15, Math.round(intervalMinutes));
  await upsertSchedule(TREND_QUEUE, TREND_SCHEDULER_ID, minutes * 60_000, {
    stage: 'trend-scan',
    payload: { trigger: 'schedule' },
    requestedBy: 'scheduler',
  });
  const all = await listSchedules(TREND_QUEUE);
  return all.find((s) => s.id === TREND_SCHEDULER_ID) ?? null;
}

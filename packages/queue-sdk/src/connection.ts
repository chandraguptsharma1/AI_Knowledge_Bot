import { Redis, type RedisOptions } from 'ioredis';
import { loadEnv } from '@tkt/database';

loadEnv();
export const KEY_PREFIX = process.env.TKT_QUEUE_PREFIX ?? 'tkt';

/**
 * Create a new Redis connection. BullMQ requires maxRetriesPerRequest=null for
 * blocking connections used by Workers.
 */
export function createRedis(extra: RedisOptions = {}): Redis {
  loadEnv();
  const url = process.env.REDIS_URL ?? 'redis://127.0.0.1:16379';
  return new Redis(url, { maxRetriesPerRequest: null, enableReadyCheck: true, ...extra });
}

let shared: Redis | undefined;

/** Shared non-blocking connection for queues, heartbeats, semaphores, pub. */
export function sharedRedis(): Redis {
  if (!shared) shared = createRedis();
  return shared;
}

export async function closeSharedRedis(): Promise<void> {
  if (shared) {
    const s = shared;
    shared = undefined;
    await s.quit().catch(() => s.disconnect());
  }
}

export const CHANNELS = {
  control: `${KEY_PREFIX}:control`,
  events: `${KEY_PREFIX}:events`,
} as const;

export const keys = {
  heartbeat: (workerId: string) => `${KEY_PREFIX}:hb:${workerId}`,
  heartbeatIndex: `${KEY_PREFIX}:hb:index`,
  semaphore: (resource: string) => `${KEY_PREFIX}:sem:${resource}`,
  concurrency: (botId: string) => `${KEY_PREFIX}:concurrency:${botId}`,
  stopped: (botId: string) => `${KEY_PREFIX}:stopped:${botId}`,
};

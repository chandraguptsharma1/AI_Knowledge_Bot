import type { WorkerHeartbeat } from '@tkt/shared-types';
import { CHANNELS, keys, sharedRedis } from './connection.js';
import { allQueueNames, getQueue } from './queues.js';
import { DIAGNOSTICS_QUEUE, dlqName } from '@tkt/shared-types';

export type ControlCommand = 'stop' | 'restart' | 'pause' | 'resume' | 'concurrency';

/** Send a command to a bot (all its workers), a single worker, or 'all'. */
export async function sendControl(target: string, cmd: ControlCommand, value?: unknown): Promise<number> {
  if (cmd === 'concurrency') await sharedRedis().set(keys.concurrency(target), String(value));
  return sharedRedis().publish(CHANNELS.control, JSON.stringify({ target, cmd, value }));
}

/** Live heartbeats (expire automatically when a worker dies). */
export async function liveHeartbeats(): Promise<WorkerHeartbeat[]> {
  const r = sharedRedis();
  const ids = await r.smembers(keys.heartbeatIndex);
  if (!ids.length) return [];
  const raws = await r.mget(ids.map(keys.heartbeat));
  const dead = ids.filter((_, i) => !raws[i]);
  if (dead.length) await r.srem(keys.heartbeatIndex, ...dead);
  return raws.filter((x): x is string => !!x).map((x) => JSON.parse(x) as WorkerHeartbeat);
}

export interface QueueStats {
  queue: string;
  paused: boolean;
  waiting: number;
  active: number;
  delayed: number;
  completed: number;
  failed: number;
  prioritized: number;
  deadLetters: number;
}

export async function queueStats(names: string[] = [...allQueueNames(), DIAGNOSTICS_QUEUE]): Promise<QueueStats[]> {
  return Promise.all(
    names.map(async (name) => {
      const q = getQueue(name);
      const [c, paused, dlq] = await Promise.all([
        q.getJobCounts('waiting', 'active', 'delayed', 'completed', 'failed', 'prioritized'),
        q.isPaused(),
        getQueue(dlqName(name)).getJobCounts('waiting'),
      ]);
      return {
        queue: name,
        paused,
        waiting: c.waiting ?? 0,
        active: c.active ?? 0,
        delayed: c.delayed ?? 0,
        completed: c.completed ?? 0,
        failed: c.failed ?? 0,
        prioritized: c.prioritized ?? 0,
        deadLetters: dlq.waiting ?? 0,
      };
    }),
  );
}

/** Global production pause: pauses every pipeline queue (in-flight jobs finish). */
export async function setGlobalPause(paused: boolean, names: string[] = allQueueNames()): Promise<void> {
  await Promise.all(names.map((n) => (paused ? getQueue(n).pause() : getQueue(n).resume())));
}

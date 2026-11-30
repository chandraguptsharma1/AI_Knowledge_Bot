import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { query, repoRoot } from '@tkt/database';
import { getQueue, liveHeartbeats, sharedRedis, KEY_PREFIX } from '@tkt/queue-sdk';
import { DIAGNOSTICS_QUEUE, dlqName } from '@tkt/shared-types';

const root = repoRoot();
export const TEST_ENV = {
  ...process.env,
  WORKER_LOCK_MS: '4000',
  WORKER_HEARTBEAT_MS: '1000',
  WORKER_DEAD_AFTER_MS: '5000',
};

const children: ChildProcess[] = [];

export function spawnBot(botId = 'diagnostics', extraEnv: Record<string, string> = {}): ChildProcess {
  const child = spawn(process.execPath, ['--import', 'tsx', join(root, 'bots/src/run.ts'), botId], {
    cwd: root,
    env: { ...TEST_ENV, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', (d) => process.env.TEST_VERBOSE && process.stdout.write(`[child ${child.pid}] ${d}`));
  child.stderr?.on('data', (d) => process.env.TEST_VERBOSE && process.stderr.write(`[child ${child.pid}] ${d}`));
  children.push(child);
  return child;
}

export function spawnSupervisor(bots: string[]): ChildProcess {
  const child = spawn(process.execPath, ['--import', 'tsx', join(root, 'bots/src/supervisor.ts'), ...bots], {
    cwd: root,
    env: TEST_ENV,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', (d) => process.env.TEST_VERBOSE && process.stdout.write(`[sup] ${d}`));
  child.stderr?.on('data', (d) => process.env.TEST_VERBOSE && process.stderr.write(`[sup] ${d}`));
  children.push(child);
  return child;
}

export async function killAll(): Promise<void> {
  await Promise.all(
    children.splice(0).map(
      (c) =>
        new Promise<void>((res) => {
          if (c.exitCode !== null || c.signalCode !== null) return res();
          c.once('exit', () => res());
          // On Windows, kill the whole tree (supervisor children would orphan).
          if (process.platform === 'win32' && c.pid) spawn('taskkill', ['/pid', String(c.pid), '/T', '/F'], { stdio: 'ignore' });
          else c.kill('SIGTERM');
          setTimeout(() => {
            c.kill('SIGKILL');
            res();
          }, 8000).unref();
        }),
    ),
  );
}

export async function waitFor<T>(fn: () => Promise<T | undefined | null | false>, timeoutMs = 30_000, stepMs = 250): Promise<T> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(stepMs);
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

export async function waitForWorkers(count: number, botId = 'diagnostics', excludePids: number[] = []) {
  return waitFor(async () => {
    const hbs = (await liveHeartbeats()).filter((h) => h.botId === botId && h.status === 'running' && !excludePids.includes(h.pid));
    return hbs.length >= count ? hbs : undefined;
  }, 45_000);
}

export async function resetDiagnostics(): Promise<void> {
  for (const name of [DIAGNOSTICS_QUEUE, dlqName(DIAGNOSTICS_QUEUE)]) {
    const q = getQueue(name);
    await q.resume().catch(() => undefined);
    await q.obliterate({ force: true });
  }
  const r = sharedRedis();
  const markers = await r.keys(`${KEY_PREFIX}:diag:*`);
  if (markers.length) await r.del(...markers);
  await r.del(`${KEY_PREFIX}:concurrency:diagnostics`, `${KEY_PREFIX}:sem:io`);
  // Force-killed workers leave heartbeats until TTL expiry; clear them.
  const hbs = await r.keys(`${KEY_PREFIX}:hb:diagnostics@*`);
  if (hbs.length) await r.del(...hbs);
  const idx = (await r.smembers(`${KEY_PREFIX}:hb:index`)).filter((m) => m.startsWith('diagnostics@'));
  if (idx.length) await r.srem(`${KEY_PREFIX}:hb:index`, ...idx);
  await query(`DELETE FROM worker_status WHERE bot_id = 'diagnostics'`);
  await query(`DELETE FROM dead_letters WHERE queue = $1`, [DIAGNOSTICS_QUEUE]);
  await query(`DELETE FROM job_runs WHERE queue = $1`, [DIAGNOSTICS_QUEUE]);
  await query(`DELETE FROM productions WHERE title LIKE 'TEST:%'`);
}

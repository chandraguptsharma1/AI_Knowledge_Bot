/**
 * Process supervisor: starts each implemented bot as an independent child
 * process and restarts it if it crashes (exponential backoff, capped).
 *
 *   npm run bots:all                 # all implemented bots
 *   npm run bots:all -- diagnostics  # a subset
 *
 * Exit code 0 from a bot = intentional stop (not restarted).
 * Exit code 75 = restart requested. Anything else = crash -> restart.
 * In Docker each bot runs as its own container instead (restart: unless-stopped).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { implementedBots } from './registry.js';

const here = dirname(fileURLToPath(import.meta.url));
const runScript = join(here, 'run.ts');
const requested = process.argv.slice(2);
const bots = requested.length ? requested : implementedBots();

interface Managed {
  id: string;
  child?: ChildProcess;
  restarts: number;
  lastStart: number;
  stopped: boolean;
}

const managed = new Map<string, Managed>();
let shuttingDown = false;

function start(m: Managed) {
  m.lastStart = Date.now();
  const child = spawn(process.execPath, ['--import', 'tsx', runScript, m.id], {
    stdio: ['ignore', 'inherit', 'inherit'],
    env: process.env,
  });
  m.child = child;
  console.log(`[supervisor] started ${m.id} (pid ${child.pid})`);
  child.on('exit', (code, signal) => {
    m.child = undefined;
    if (shuttingDown) return;
    if (code === 0) {
      console.log(`[supervisor] ${m.id} stopped intentionally`);
      m.stopped = true;
      return;
    }
    // Reset backoff if it ran healthy for a while.
    if (Date.now() - m.lastStart > 60_000) m.restarts = 0;
    const delay = code === 75 ? 500 : Math.min(30_000, 1000 * 2 ** m.restarts);
    m.restarts++;
    console.warn(`[supervisor] ${m.id} exited (code ${code}, signal ${signal}); restarting in ${delay}ms`);
    setTimeout(() => !shuttingDown && start(m), delay);
  });
}

for (const id of bots) {
  const m: Managed = { id, restarts: 0, lastStart: 0, stopped: false };
  managed.set(id, m);
  start(m);
}

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('[supervisor] shutting down bots...');
  const waits = [...managed.values()]
    .filter((m) => m.child)
    .map(
      (m) =>
        new Promise<void>((res) => {
          m.child!.once('exit', () => res());
          m.child!.kill('SIGTERM');
        }),
    );
  await Promise.race([Promise.all(waits), new Promise((r) => setTimeout(r, 65_000))]);
  process.exit(0);
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

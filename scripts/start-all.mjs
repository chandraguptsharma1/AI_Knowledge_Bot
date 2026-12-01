#!/usr/bin/env node

/**
 * Single-command / single-button unified studio launcher.
 *
 * Starts and coordinates:
 *   1. Infrastructure (Docker or standalone PostgreSQL + Redis in tools/)
 *   2. Fastify API Server (port 4410)
 *   3. Autonomous Bots Supervisor
 *   4. Next.js Dashboard UI (port 3410)
 *   5. Automatically opens browser to http://localhost:3410
 */

import { spawn, exec, execSync } from 'node:child_process';
import { createConnection } from 'node:net';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');

// Colors
const c = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  white: '\x1b[37m',
};

function log(tag, color, msg) {
  const ts = new Date().toLocaleTimeString();
  console.log(`${c.dim}${ts}${c.reset} ${color}${tag}${c.reset} ${msg}`);
}

function sysLog(msg) {
  log('[SYSTEM]', c.yellow + c.bright, msg);
}
function infraLog(msg) {
  log('[INFRA] ', c.blue + c.bright, msg);
}
function apiLog(msg) {
  log('[API]   ', c.cyan, msg);
}
function botLog(msg) {
  log('[BOTS]  ', c.magenta, msg);
}
function dashLog(msg) {
  log('[DASH]  ', c.green, msg);
}
function errLog(msg) {
  log('[ERROR] ', c.red + c.bright, msg);
}

const children = [];
let isShuttingDown = false;

function killProcessTree(pid) {
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /pid ${pid} /T /F`, { stdio: 'ignore' });
    } else {
      process.kill(-pid, 'SIGTERM');
    }
  } catch {
    // Ignore already exited
  }
}

function freePort(port) {
  try {
    if (process.platform === 'win32') {
      const out = execSync(`netstat -ano | findstr :${port}`, { encoding: 'utf8' });
      for (const line of out.split('\n')) {
        if (line.includes('LISTENING') || line.includes('LISTEN')) {
          const parts = line.trim().split(/\s+/);
          const pid = parts[parts.length - 1];
          if (pid && pid !== '0' && pid !== `${process.pid}`) {
            execSync(`taskkill /pid ${pid} /T /F`, { stdio: 'ignore' });
          }
        }
      }
    }
  } catch {}
}

function shutdown() {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log('\n');
  sysLog('Shutting down all studio processes...');

  // Attempt graceful shutdown of Redis and PostgreSQL if local tools were used
  try {
    const redisCli = join(ROOT_DIR, 'tools', 'redis', 'redis-cli.exe');
    if (existsSync(redisCli)) execSync(`"${redisCli}" -p 16379 shutdown`, { stdio: 'ignore' });
  } catch {}

  try {
    const pgCtl = join(ROOT_DIR, 'tools', 'pgsql', 'bin', 'pg_ctl.exe');
    const pgData = join(ROOT_DIR, 'tools', 'data', 'postgres');
    if (existsSync(pgCtl)) execSync(`"${pgCtl}" -D "${pgData}" stop -m fast`, { stdio: 'ignore' });
  } catch {}

  for (const child of children) {
    if (child.pid) {
      killProcessTree(child.pid);
    }
  }

  sysLog('Studio stopped cleanly. Goodbye!');
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGHUP', shutdown);

function checkPort(host, port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const socket = new createConnection({ host, port });
    let resolved = false;

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => {
      resolved = true;
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      if (!resolved) {
        resolved = true;
        socket.destroy();
        resolve(false);
      }
    });
    socket.once('error', () => {
      if (!resolved) {
        resolved = true;
        resolve(false);
      }
    });
  });
}

function pipeOutput(child, tag, color) {
  const rlOut = readline.createInterface({ input: child.stdout });
  rlOut.on('line', (line) => {
    if (line.trim()) log(tag, color, line);
  });
  const rlErr = readline.createInterface({ input: child.stderr });
  rlErr.on('line', (line) => {
    if (line.trim()) log(tag, color, line);
  });
}

async function waitForPort(host, port, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await checkPort(host, port)) return true;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

function isPostgresReady(pgIsReadyExe) {
  if (!existsSync(pgIsReadyExe)) return false;
  try {
    execSync(`"${pgIsReadyExe}" -h 127.0.0.1 -p 15432`, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

async function waitForPostgresReady(pgIsReadyExe, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (existsSync(pgIsReadyExe) ? isPostgresReady(pgIsReadyExe) : await checkPort('127.0.0.1', 15432)) {
      return true;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

async function waitForHttp(url, timeoutMs = 30000, intervalMs = 800) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.status >= 200 && res.status < 500) return true;
    } catch {
      // Not ready yet
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return false;
}

function openBrowser(url) {
  const cmd = process.platform === 'win32'
    ? `start "" "${url}"`
    : process.platform === 'darwin'
    ? `open "${url}"`
    : `xdg-open "${url}"`;
  exec(cmd, { stdio: 'ignore' });
}

async function main() {
  console.log(`
${c.cyan}${c.bright}========================================================================
             THE KNOWLEDGE TALES — STUDIO ALL-IN-ONE LAUNCHER           
========================================================================${c.reset}
`);

  const tsxCli = join(ROOT_DIR, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const nextCli = join(ROOT_DIR, 'node_modules', 'next', 'dist', 'bin', 'next');

  const pgExe = join(ROOT_DIR, 'tools', 'pgsql', 'bin', 'postgres.exe');
  const pgCtl = join(ROOT_DIR, 'tools', 'pgsql', 'bin', 'pg_ctl.exe');
  const pgIsReady = join(ROOT_DIR, 'tools', 'pgsql', 'bin', 'pg_isready.exe');
  const pgData = join(ROOT_DIR, 'tools', 'data', 'postgres');
  const pgLog = join(pgData, 'server.log');
  const redisExe = join(ROOT_DIR, 'tools', 'redis', 'redis-server.exe');
  const redisData = join(ROOT_DIR, 'tools', 'data', 'redis');

  // Ensure ports 4410 and 3410 are free from stale processes
  freePort(4410);
  freePort(3410);

  // 1. Check if database / redis ports already online (and Postgres is genuinely accepting connections)
  // Remote Postgres (e.g. Supabase): DATABASE_URL in .env points off-machine, so skip local Postgres.
  let remoteDb = false;
  try {
    const envText = existsSync(join(ROOT_DIR, '.env')) ? readFileSync(join(ROOT_DIR, '.env'), 'utf8') : '';
    const line = envText.split(/\r?\n/).find((l) => l.startsWith('DATABASE_URL='));
    if (line && !/@(127\.0\.0\.1|localhost)[:/]/.test(line)) remoteDb = true;
  } catch {}
  let pgUp = remoteDb ? true : existsSync(pgIsReady) ? isPostgresReady(pgIsReady) : await checkPort('127.0.0.1', 15432);
  let redisUp = await checkPort('127.0.0.1', 16379);

  // If Postgres is mid-recovery or mid-shutdown from a prior run, give it a moment to settle
  if (!remoteDb && !pgUp && (await checkPort('127.0.0.1', 15432))) {
    infraLog('PostgreSQL port 15432 is busy (recovering/shutting down), waiting...');
    pgUp = await waitForPostgresReady(pgIsReady, 6000);
  }

  // If not online, check Docker
  if (!pgUp || !redisUp) {
    let dockerAvailable = false;
    try {
      execSync('docker --version', { stdio: 'ignore' });
      dockerAvailable = true;
    } catch {}

    if (dockerAvailable) {
      infraLog('Docker detected. Starting postgres and redis containers...');
      try {
        execSync('docker compose up -d postgres redis', { cwd: ROOT_DIR, stdio: 'inherit' });
        pgUp = await waitForPostgresReady(pgIsReady, 15000);
        redisUp = await waitForPort('127.0.0.1', 16379, 10000);
      } catch (err) {
        infraLog(`Docker compose failed: ${err.message}`);
      }
    }
  }

  // If still not online, start local standalone tools
  if (!pgUp && existsSync(pgData) && (existsSync(pgCtl) || existsSync(pgExe))) {
    infraLog('Starting standalone PostgreSQL (port 15432)...');
    if (existsSync(pgCtl)) {
      try {
        execSync(`"${pgCtl}" -D "${pgData}" -l "${pgLog}" -w -t 25 start`, { cwd: ROOT_DIR, stdio: 'inherit' });
      } catch (err) {
        infraLog(`pg_ctl start failed: ${err.message}`);
      }
      pgUp = await waitForPostgresReady(pgIsReady, 10000);
    } else {
      const pgChild = spawn(pgExe, ['-D', pgData], {
        cwd: ROOT_DIR,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      children.push(pgChild);
      pipeOutput(pgChild, '[PGSQL] ', c.blue);
      pgUp = await waitForPostgresReady(pgIsReady, 15000);
    }
  }

  if (!redisUp && existsSync(redisExe)) {
    mkdirSync(redisData, { recursive: true });
    infraLog('Starting standalone Redis (port 16379)...');
    const redisChild = spawn(
      redisExe,
      ['--port', '16379', '--dir', redisData, '--appendonly', 'yes', '--maxmemory-policy', 'noeviction'],
      {
        cwd: ROOT_DIR,
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    children.push(redisChild);
    pipeOutput(redisChild, '[REDIS] ', c.blue);
    redisUp = await waitForPort('127.0.0.1', 16379, 10000);
  }

  let backendReady = pgUp && redisUp;

  if (backendReady) {
    sysLog(`${c.green}PostgreSQL (15432) and Redis (16379) are ONLINE.${c.reset}`);
  } else {
    errLog(`Database/Queue services could not be reached:`);
    if (!pgUp) console.log(`  ${c.red}x${c.reset} PostgreSQL on 127.0.0.1:15432 is OFFLINE`);
    if (!redisUp) console.log(`  ${c.red}x${c.reset} Redis on 127.0.0.1:16379 is OFFLINE`);
  }

  // 2. Start API Server (if database is online)
  if (backendReady) {
    sysLog('Starting Fastify API server on port 4410...');
    const apiProcess = spawn(
      process.execPath,
      [tsxCli, join(ROOT_DIR, 'apps', 'api', 'src', 'server.ts')],
      {
        cwd: ROOT_DIR,
        env: { ...process.env },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    children.push(apiProcess);
    pipeOutput(apiProcess, '[API]   ', c.cyan);

    apiProcess.on('exit', (code) => {
      if (!isShuttingDown) errLog(`API server process exited with code ${code}`);
    });

    sysLog('Waiting for API health check (http://127.0.0.1:4410/api/health)...');
    const apiReady = await waitForHttp('http://127.0.0.1:4410/api/health', 45000);
    if (apiReady) {
      sysLog(`${c.green}API Server is healthy and listening on http://127.0.0.1:4410${c.reset}`);

      // 3. Start Bots Supervisor
      sysLog('Starting autonomous Bots supervisor...');
      const botProcess = spawn(
        process.execPath,
        [tsxCli, join(ROOT_DIR, 'bots', 'src', 'supervisor.ts')],
        {
          cwd: ROOT_DIR,
          env: { ...process.env },
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      );
      children.push(botProcess);
      pipeOutput(botProcess, '[BOTS]  ', c.magenta);

      botProcess.on('exit', (code) => {
        if (!isShuttingDown) errLog(`Bots supervisor process exited with code ${code}`);
      });
    } else {
      errLog('API server did not respond within 45 seconds. Check logs above.');
    }
  } else {
    sysLog(`${c.yellow}Skipping API and Bots (waiting for database). Starting Dashboard UI...${c.reset}`);
  }

  // 4. Start Dashboard
  sysLog('Starting Next.js Dashboard UI on port 3410...');
  const dashProcess = spawn(
    process.execPath,
    [nextCli, 'dev', '-p', '3410'],
    {
      cwd: join(ROOT_DIR, 'apps', 'dashboard'),
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  children.push(dashProcess);
  pipeOutput(dashProcess, '[DASH]  ', c.green);

  dashProcess.on('exit', (code) => {
    if (!isShuttingDown) errLog(`Dashboard UI process exited with code ${code}`);
  });

  sysLog('Waiting for Dashboard UI to become ready...');
  const dashReady = await waitForHttp('http://localhost:3410', 25000);
  if (dashReady) {
    sysLog(`${c.green}${c.bright}✓ Dashboard UI is LIVE on http://localhost:3410${c.reset}`);
    sysLog('Opening dashboard in your default browser...');
    openBrowser('http://localhost:3410');
  }

  console.log(`
${c.green}${c.bright}========================================================================
 ALL SERVICES ARE RUNNING! Press Ctrl+C in this window to stop all.
 Dashboard: http://localhost:3410
 API:       http://127.0.0.1:4410
 PostgreSQL: 127.0.0.1:15432
 Redis:      127.0.0.1:16379
========================================================================${c.reset}
`);
}

main().catch((err) => {
  errLog(`Fatal startup error: ${err.stack || err.message}`);
  shutdown();
});

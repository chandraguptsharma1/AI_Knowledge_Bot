#!/usr/bin/env node

/**
 * Infrastructure manager for local-first development without Docker.
 * Manages:
 *   - PostgreSQL (port 15432) from tools/pgsql
 *   - Redis (port 16379) from tools/redis
 */

import { spawn, execSync } from 'node:child_process';
import { createConnection } from 'node:net';
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');

const PG_DIR = join(ROOT_DIR, 'tools', 'pgsql');
const PG_BIN = join(PG_DIR, 'bin');
const PG_DATA = join(ROOT_DIR, 'tools', 'data', 'postgres');
const REDIS_DIR = join(ROOT_DIR, 'tools', 'redis');
const REDIS_DATA = join(ROOT_DIR, 'tools', 'data', 'redis');

const PID_FILE = join(ROOT_DIR, 'tools', '.infra.pids.json');

const c = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  cyan: '\x1b[36m',
};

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

async function waitForPort(host, port, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await checkPort(host, port)) return true;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

export async function isInfraRunning() {
  const pg = await checkPort('127.0.0.1', 15432);
  const rd = await checkPort('127.0.0.1', 16379);
  return { pg, rd, all: pg && rd };
}

export async function startInfra(log = console.log) {
  // Check if Docker is available and preferred
  let dockerAvailable = false;
  try {
    execSync('docker --version', { stdio: 'ignore' });
    dockerAvailable = true;
  } catch {
    dockerAvailable = false;
  }

  if (dockerAvailable) {
    try {
      log(`${c.cyan}[INFRA] Docker detected, running docker compose up -d postgres redis...${c.reset}`);
      execSync('docker compose up -d postgres redis', { cwd: ROOT_DIR, stdio: 'inherit' });
      const ready = await waitForPort('127.0.0.1', 15432) && await waitForPort('127.0.0.1', 16379);
      if (ready) {
        log(`${c.green}[INFRA] Docker services online.${c.reset}`);
        return true;
      }
    } catch {
      log(`${c.yellow}[INFRA] Docker compose failed, falling back to standalone tools...${c.reset}`);
    }
  }

  // Standalone tools
  mkdirSync(REDIS_DATA, { recursive: true });

  const pids = {};

  // 1. PostgreSQL
  const pgUp = await checkPort('127.0.0.1', 15432);
  if (pgUp) {
    log(`${c.green}[INFRA] PostgreSQL is already running on port 15432.${c.reset}`);
  } else {
    log(`${c.cyan}[INFRA] Starting local PostgreSQL on port 15432...${c.reset}`);
    const pgExe = join(PG_BIN, 'postgres.exe');
    if (!existsSync(pgExe)) {
      throw new Error(`PostgreSQL binary not found at ${pgExe}`);
    }

    const pgChild = spawn(pgExe, ['-D', PG_DATA], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    pgChild.unref();
    pids.postgres = pgChild.pid;

    const ready = await waitForPort('127.0.0.1', 15432, 15000);
    if (!ready) {
      throw new Error('PostgreSQL did not start within 15 seconds. Check server.log');
    }
    log(`${c.green}[INFRA] PostgreSQL started successfully (PID: ${pgChild.pid}).${c.reset}`);
  }

  // 2. Redis
  const rdUp = await checkPort('127.0.0.1', 16379);
  if (rdUp) {
    log(`${c.green}[INFRA] Redis is already running on port 16379.${c.reset}`);
  } else {
    log(`${c.cyan}[INFRA] Starting local Redis on port 16379...${c.reset}`);
    const redisExe = join(REDIS_DIR, 'redis-server.exe');
    if (!existsSync(redisExe)) {
      throw new Error(`Redis binary not found at ${redisExe}`);
    }

    const redisChild = spawn(
      redisExe,
      ['--port', '16379', '--dir', REDIS_DATA, '--appendonly', 'yes', '--maxmemory-policy', 'noeviction'],
      {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      }
    );
    redisChild.unref();
    pids.redis = redisChild.pid;

    const ready = await waitForPort('127.0.0.1', 16379, 15000);
    if (!ready) {
      throw new Error('Redis did not start within 15 seconds.');
    }
    log(`${c.green}[INFRA] Redis started successfully (PID: ${redisChild.pid}).${c.reset}`);
  }

  writeFileSync(PID_FILE, JSON.stringify(pids, null, 2));
  return true;
}

export async function stopInfra(log = console.log) {
  log(`${c.yellow}[INFRA] Stopping infrastructure services...${c.reset}`);

  // Try docker compose down
  try {
    execSync('docker compose down', { cwd: ROOT_DIR, stdio: 'ignore' });
  } catch {
    // Ignore
  }

  // Stop Redis via redis-cli
  try {
    const redisCli = join(REDIS_DIR, 'redis-cli.exe');
    if (existsSync(redisCli)) {
      execSync(`"${redisCli}" -p 16379 shutdown`, { stdio: 'ignore' });
      log(`${c.green}[INFRA] Redis stopped.${c.reset}`);
    }
  } catch {
    // Might not be running
  }

  // Stop PostgreSQL via pg_ctl
  try {
    const pgCtl = join(PG_BIN, 'pg_ctl.exe');
    if (existsSync(pgCtl)) {
      execSync(`"${pgCtl}" -D "${PG_DATA}" stop -m fast`, { stdio: 'ignore' });
      log(`${c.green}[INFRA] PostgreSQL stopped.${c.reset}`);
    }
  } catch {
    // Might not be running
  }

  if (existsSync(PID_FILE)) {
    try { unlinkSync(PID_FILE); } catch {}
  }
}

// CLI Execution
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const action = process.argv[2] ?? 'status';

  if (action === 'start' || action === 'up') {
    startInfra().catch((err) => {
      console.error(`${c.red}[ERROR] ${err.message}${c.reset}`);
      process.exit(1);
    });
  } else if (action === 'stop' || action === 'down') {
    stopInfra().catch((err) => {
      console.error(`${c.red}[ERROR] ${err.message}${c.reset}`);
      process.exit(1);
    });
  } else if (action === 'status') {
    isInfraRunning().then(({ pg, rd, all }) => {
      console.log(`PostgreSQL (15432): ${pg ? c.green + 'ONLINE' : c.red + 'OFFLINE'}${c.reset}`);
      console.log(`Redis (16379):      ${rd ? c.green + 'ONLINE' : c.red + 'OFFLINE'}${c.reset}`);
      if (!all) process.exit(1);
    });
  }
}

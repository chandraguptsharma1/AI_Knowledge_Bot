import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

let loaded = false;

/** Locate the repository root (directory containing docker-compose.yml). */
export function repoRoot(): string {
  let dir = resolve(process.cwd());
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(dir, 'docker-compose.yml')) && existsSync(join(dir, 'database'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return resolve(process.cwd());
}

/**
 * Minimal .env loader (no dependency). Existing process.env values win, so
 * Docker/CI-provided variables are never overridden by a local file.
 */
export function loadEnv(): void {
  if (loaded) return;
  loaded = true;
  const file = join(repoRoot(), '.env');
  if (!existsSync(file)) return;
  for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined || (process.env[key] === '' && val !== '')) {
      process.env[key] = val;
    }
  }
}

import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Repository asset directory (override with TKT_ASSETS_DIR). */
export function assetsDir(): string {
  if (process.env.TKT_ASSETS_DIR) return resolve(process.env.TKT_ASSETS_DIR);
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(dir, 'assets', 'fonts'))) return join(dir, 'assets');
    dir = dirname(dir);
  }
  throw new Error('assets directory not found (set TKT_ASSETS_DIR)');
}

/** Bundled OFL fonts — the only fonts the rasteriser loads (deterministic output). */
export function fontFiles(): string[] {
  const d = join(assetsDir(), 'fonts');
  return ['Poppins-ExtraBold.ttf', 'Poppins-SemiBold.ttf'].map((f) => join(d, f));
}

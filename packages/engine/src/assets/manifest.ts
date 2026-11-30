import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { RegistryAsset } from '../compiler.js';
import { assetsDir } from '../render/fonts.js';
import type { RenderPreset } from '../schema.js';

/**
 * The curated asset manifest (assets/library.json). External assets are only
 * "approved" when their license evidence file confirms the declared license and the
 * license permits commercial use.
 */
export const LICENSES: Record<string, { commercial: boolean; attribution: boolean }> = {
  'CC0-1.0': { commercial: true, attribution: false },
  'CC-BY-4.0': { commercial: true, attribution: true },
  original: { commercial: true, attribution: false },
  'public-domain': { commercial: true, attribution: false },
  'OFL-1.1': { commercial: true, attribution: false },
  'CC-BY-NC-4.0': { commercial: false, attribution: true },
};

export interface ManifestAsset {
  key: string;
  kind: 'prop' | 'character' | 'environment' | 'texture' | 'music' | 'sfx' | 'animation' | 'svg' | 'font';
  format: string;
  title: string;
  category?: string;
  tags: string[];
  periods: string[];
  source: { name: string; url?: string; author?: string };
  license: string;
  licenseEvidence?: { file: string; field: string; expect: string };
  attribution?: string;
  file?: string;
  fallbackProp?: string | null;
  presets: RenderPreset[];
  targetHeightPx?: number;
}

export interface LicenseCheck {
  verified: boolean;
  commercial: boolean;
  detail: string;
}

export function repoPath(rel: string): string {
  return resolve(assetsDir(), '..', rel);
}

export function loadManifest(): ManifestAsset[] {
  const p = join(assetsDir(), 'library.json');
  return (JSON.parse(readFileSync(p, 'utf8')) as { assets: ManifestAsset[] }).assets;
}

/** Check the declared license against the evidence file shipped with the asset. */
export function verifyLicense(a: ManifestAsset): LicenseCheck {
  const lic = LICENSES[a.license];
  if (!lic) return { verified: false, commercial: false, detail: `unknown license ${a.license}` };
  if (a.license === 'original') return { verified: true, commercial: true, detail: 'original procedural asset' };
  const ev = a.licenseEvidence;
  if (!ev) return { verified: false, commercial: lic.commercial, detail: 'no license evidence recorded' };
  const file = repoPath(ev.file);
  if (!existsSync(file)) return { verified: false, commercial: lic.commercial, detail: `evidence file missing: ${ev.file}` };
  try {
    const doc = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    // field syntax: "legal[].spdx" → every legal entry's spdx must equal expect
    const m = /^(\w+)\[\]\.(\w+)$/.exec(ev.field);
    if (!m) return { verified: false, commercial: lic.commercial, detail: `unsupported evidence field ${ev.field}` };
    const list = doc[m[1]!] as Record<string, unknown>[] | undefined;
    if (!Array.isArray(list) || !list.length) return { verified: false, commercial: lic.commercial, detail: 'evidence has no entries' };
    const values = list.map((x) => String(x[m[2]!]));
    const ok = values.every((v) => v === ev.expect) && ev.expect === a.license;
    return { verified: ok, commercial: lic.commercial, detail: ok ? `${ev.file}: ${values.length} entr${values.length === 1 ? 'y' : 'ies'} all ${ev.expect}` : `evidence values ${values.join(', ')} ≠ ${a.license}` };
  } catch (e) {
    return { verified: false, commercial: lic.commercial, detail: `evidence unreadable: ${(e as Error).message}` };
  }
}

export function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** Optimised copy written by the Asset Manager, if present. */
export function optimizedPath(key: string): string {
  return join(assetsDir(), 'library', 'optimized', `${key}.glb`);
}

/**
 * Registry view for the compiler without a database (benchmarks, tests). The
 * production workers use the `assets` table, populated from the same manifest.
 */
export function registryFromManifest(): RegistryAsset[] {
  return loadManifest().map((a) => {
    const lic = verifyLicense(a);
    const opt = a.format === 'glb' ? optimizedPath(a.key) : undefined;
    const file = opt && existsSync(opt) ? opt : a.file ? repoPath(a.file) : null;
    const present = !!file && existsSync(file);
    return {
      key: a.key,
      kind: a.kind,
      format: a.format,
      status: lic.verified && lic.commercial && present ? 'approved' : 'pending',
      commercialUse: lic.commercial,
      tags: a.tags,
      periods: a.periods,
      filePath: file,
      fallbackProp: a.fallbackProp ?? null,
      presets: a.presets,
      heightPx: a.targetHeightPx,
    };
  });
}

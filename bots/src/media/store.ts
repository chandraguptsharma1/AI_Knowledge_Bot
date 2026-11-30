import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { getProduction, getSetting, query, queryOne, repoRoot, type ProductionRow } from '@tkt/database';
import type { RegistryAsset, RenderPreset } from '@tkt/engine';
import { NonRetryableError } from '@tkt/queue-sdk';

/** Shared persistence helpers for the media workers. */

export interface RenderSpecRow {
  id: string;
  production_id: string;
  version: number;
  source: 'manual' | 'storyboard';
  spec: Record<string, unknown> & { scenes: { segmentIds?: string[]; durationSeconds?: number }[] };
  narration: { segmentId: string; text: string }[];
  silent: boolean;
  content_hash: string;
}

export const sha256 = (buf: Buffer | string) => createHash('sha256').update(buf).digest('hex');
export const fileSha256 = (p: string) => sha256(readFileSync(p));
export const hashJson = (v: unknown) => sha256(JSON.stringify(v)).slice(0, 32);

export async function requireProduction(id: string | undefined): Promise<ProductionRow> {
  if (!id) throw new NonRetryableError('job has no productionId');
  const p = await getProduction(id);
  if (!p) throw new NonRetryableError(`production ${id} not found`);
  return p;
}

export async function latestSpec(productionId: string): Promise<RenderSpecRow> {
  const r = await queryOne<RenderSpecRow>('SELECT * FROM render_specs WHERE production_id = $1 ORDER BY version DESC LIMIT 1', [productionId]);
  if (!r) throw new NonRetryableError('no render spec (SDL v2 storyboard) attached to this production');
  return r;
}

export function productionDir(p: ProductionRow, specVersion: number): string {
  const d = join(repoRoot(), 'output', 'productions', p.code, `v${specVersion}`);
  mkdirSync(d, { recursive: true });
  return d;
}

export const rel = (p: string) => relative(repoRoot(), p).replace(/\\/g, '/');
export const abs = (p: string) => (/^[A-Za-z]:|^\//.test(p) ? p : join(repoRoot(), p));

/** Approved assets from the registry table, in the compiler's view. */
export async function loadRegistry(): Promise<RegistryAsset[]> {
  const rows = await query<{
    asset_key: string; kind: string; format: string | null; status: string; commercial_use: boolean; tags: string[]; periods: string[];
    file_path: string | null; optimized_path: string | null; presets: string[]; metadata: Record<string, unknown>;
  }>(
    `SELECT a.asset_key, a.kind, a.format, a.status, l.commercial_use, a.tags, a.periods, a.file_path, a.optimized_path, a.presets, a.metadata
       FROM assets a JOIN asset_licenses l ON l.id = a.license_id WHERE a.status = 'approved' AND a.source_name <> 'procedural'`,
  );
  return rows.map((r) => ({
    key: r.asset_key,
    kind: r.kind,
    format: r.format,
    status: r.status,
    commercialUse: r.commercial_use,
    tags: r.tags,
    periods: r.periods,
    filePath: r.optimized_path ? abs(r.optimized_path) : r.file_path ? abs(r.file_path) : null,
    fallbackProp: (r.metadata.fallbackProp as string | undefined) ?? null,
    presets: r.presets as RenderPreset[],
    heightPx: r.metadata.targetHeightPx as number | undefined,
  }));
}

export async function renderPreset(spec: { preset?: string }): Promise<RenderPreset> {
  const s = (spec.preset as RenderPreset | undefined) ?? (await getSetting<RenderPreset>('render.preset', 'lite'));
  return s === 'standard' ? 'standard' : s === 'cinematic' ? 'cinematic' : 'lite';
}

export interface ArtifactRow {
  id: string;
  kind: string;
  version: number;
  input_hash: string;
  file_path: string | null;
  sha256: string | null;
  metadata: Record<string, unknown>;
}

export async function findArtifact(productionId: string, kind: string, inputHash: string): Promise<ArtifactRow | undefined> {
  const a = await queryOne<ArtifactRow>(
    'SELECT * FROM media_artifacts WHERE production_id = $1 AND kind = $2 AND input_hash = $3 ORDER BY version DESC LIMIT 1',
    [productionId, kind, inputHash],
  );
  // a cached artifact is only valid if its file still exists with the same content hash
  if (a?.file_path && (!existsSync(abs(a.file_path)) || (a.sha256 && fileSha256(abs(a.file_path)) !== a.sha256))) return undefined;
  return a;
}

export async function latestArtifact(productionId: string, kind: string): Promise<ArtifactRow | undefined> {
  return queryOne<ArtifactRow>('SELECT * FROM media_artifacts WHERE production_id = $1 AND kind = $2 ORDER BY version DESC LIMIT 1', [productionId, kind]);
}

export async function saveArtifact(
  productionId: string,
  kind: string,
  inputHash: string,
  file: string | null,
  metadata: Record<string, unknown>,
  createdBy: string,
): Promise<ArtifactRow> {
  const sha = file ? fileSha256(file) : null;
  const size = file ? statSync(file).size : null;
  return (await queryOne<ArtifactRow>(
    `INSERT INTO media_artifacts (production_id, kind, version, input_hash, file_path, sha256, size_bytes, metadata, created_by)
     SELECT $1, $2, COALESCE(max(version), 0) + 1, $3, $4, $5, $6, $7::jsonb, $8 FROM media_artifacts WHERE production_id = $1 AND kind = $2
     RETURNING *`,
    [productionId, kind, inputHash, file ? rel(file) : null, sha, size, JSON.stringify(metadata), createdBy],
  ))!;
}

let lastProgress = 0;
export async function reportProgress(productionId: string, kind: string, p: { frame: number; total: number; sceneId?: string; phase: string }, force = false): Promise<void> {
  const now = Date.now();
  if (!force && now - lastProgress < 750) return;
  lastProgress = now;
  await query(
    `INSERT INTO render_progress (production_id, kind, frame, total, scene_id, phase, updated_at) VALUES ($1,$2,$3,$4,$5,$6,now())
     ON CONFLICT (production_id, kind) DO UPDATE SET frame = EXCLUDED.frame, total = EXCLUDED.total, scene_id = EXCLUDED.scene_id, phase = EXCLUDED.phase, updated_at = now()`,
    [productionId, kind, p.frame, p.total, p.sceneId ?? null, p.phase],
  ).catch(() => undefined);
}

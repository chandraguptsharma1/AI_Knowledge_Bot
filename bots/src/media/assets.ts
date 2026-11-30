import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { query, queryOne, repoRoot } from '@tkt/database';
import {
  CHARACTER_PRESETS, ENVIRONMENTS, PROPS, characterPreviewPng, compileVideo, environmentPreviewPng, extractFrame, inspectGlb, loadManifest,
  optimizeGlb, optimizedPath, planTimeline, propPreviewPng, renderStandard, repoPath, verifyLicense, type ManifestAsset, type RegistryAsset,
} from '@tkt/engine';
import { fileSha256, hashJson, rel, sha256 } from './store.js';

/**
 * Asset Manager — library import. Registers the curated manifest (external assets,
 * license-verified) plus the engine's procedural characters/props/environments.
 * Never downloads anything: files must already be in assets/ with license evidence.
 */
export interface ImportSummary {
  registered: number;
  approved: number;
  pending: number;
  rejected: number;
  duplicates: string[];
  optimized: { key: string; before: number; after: number }[];
  thumbnails: number;
  errors: { key: string; error: string }[];
}

const thumbDir = () => {
  const d = join(repoRoot(), 'assets', 'library', 'thumbnails');
  mkdirSync(d, { recursive: true });
  return d;
};

async function licenseId(code: string): Promise<string> {
  const r = await queryOne<{ id: string }>('SELECT id FROM asset_licenses WHERE code = $1', [code]);
  if (!r) throw new Error(`license ${code} not in asset_licenses`);
  return r.id;
}

async function upsert(a: {
  key: string; kind: string; category?: string | null; title: string; tags: string[]; source: string; sourceUrl?: string | null; author?: string | null;
  license: string; attribution?: string | null; filePath?: string | null; fileHash: string | null; format: string; dimensions?: unknown; capabilities?: string[];
  thumbnail?: string | null; status: string; metadata: Record<string, unknown>; licenseCheck: unknown; optimizedPath?: string | null; presets: string[]; periods: string[];
}): Promise<void> {
  await query(
    `INSERT INTO assets (asset_key, kind, category, title, tags, source_name, source_url, author, license_id, attribution_text, file_path, file_hash, format, dimensions, capabilities, thumbnail_path, status, metadata, license_check, optimized_path, presets, periods, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17,$18::jsonb,$19::jsonb,$20,$21,$22, now())
     ON CONFLICT (asset_key) DO UPDATE SET kind = EXCLUDED.kind, category = EXCLUDED.category, title = EXCLUDED.title, tags = EXCLUDED.tags, source_name = EXCLUDED.source_name,
       source_url = EXCLUDED.source_url, author = EXCLUDED.author, license_id = EXCLUDED.license_id, attribution_text = EXCLUDED.attribution_text, file_path = EXCLUDED.file_path,
       file_hash = EXCLUDED.file_hash, format = EXCLUDED.format, dimensions = EXCLUDED.dimensions, capabilities = EXCLUDED.capabilities, thumbnail_path = EXCLUDED.thumbnail_path,
       status = EXCLUDED.status, metadata = EXCLUDED.metadata, license_check = EXCLUDED.license_check, optimized_path = EXCLUDED.optimized_path, presets = EXCLUDED.presets,
       periods = EXCLUDED.periods, updated_at = now()`,
    [a.key, a.kind, a.category ?? null, a.title, a.tags, a.source, a.sourceUrl ?? null, a.author ?? null, await licenseId(a.license), a.attribution ?? null, a.filePath ?? null,
      a.fileHash, a.format, JSON.stringify(a.dimensions ?? null), a.capabilities ?? [], a.thumbnail ?? null, a.status, JSON.stringify(a.metadata), JSON.stringify(a.licenseCheck), a.optimizedPath ?? null, a.presets, a.periods],
  );
}

/** One-frame Standard render of a GLB on a neutral set → PNG thumbnail. */
async function glbThumbnail(a: ManifestAsset, file: string, out: string): Promise<void> {
  const spec = {
    schemaVersion: '2.0', id: `thumb-${a.key}`, title: a.title, period: 'any',
    captions: { burnIn: false },
    scenes: [{ id: 'T', durationSeconds: 0.5, environment: 'laboratory', camera: { preset: 'object_focus', target: 'p' }, props: [{ id: 'p', asset: a.key, x: 540, lift: 0, scale: 1.6 }] }],
  };
  const registry: RegistryAsset[] = [{ key: a.key, kind: 'prop', format: 'glb', status: 'approved', commercialUse: true, tags: a.tags, periods: ['any'], filePath: file, fallbackProp: null, presets: ['standard'], heightPx: a.targetHeightPx }];
  const tl = planTimeline(compileVideo(spec, { preset: 'standard', registry }).spec, null);
  const tmp = `${out}.mp4`;
  await renderStandard({ spec, registry, timeline: tl, width: 360, height: 640, out: tmp, cacheDir: thumbDir(), frameRange: [10, 12] });
  await extractFrame(tmp, 0, 30, out);
  rmSync(tmp, { force: true });
}

export async function importAssetLibrary(log: (m: string) => Promise<void> | void, signal?: AbortSignal): Promise<ImportSummary> {
  const s: ImportSummary = { registered: 0, approved: 0, pending: 0, rejected: 0, duplicates: [], optimized: [], thumbnails: 0, errors: [] };
  const seenHashes = new Map<string, string>();
  const td = thumbDir();

  // ---- external, curated assets -------------------------------------------
  for (const a of loadManifest()) {
    signal?.throwIfAborted();
    try {
      const lic = verifyLicense(a);
      const src = a.file ? repoPath(a.file) : null;
      if (!src || !existsSync(src)) throw new Error(`file missing: ${a.file}`);
      const hash = fileSha256(src);
      const dupOf = seenHashes.get(hash) ?? (await queryOne<{ asset_key: string }>('SELECT asset_key FROM assets WHERE file_hash = $1 AND asset_key <> $2', [hash, a.key]))?.asset_key;
      let status = lic.verified && lic.commercial ? 'approved' : 'pending';
      const metadata: Record<string, unknown> = { fallbackProp: a.fallbackProp ?? null, targetHeightPx: a.targetHeightPx ?? null, licenseEvidence: a.licenseEvidence ?? null };
      let opt: string | null = null;
      let dims: unknown = null;
      if (dupOf) {
        status = 'rejected';
        s.duplicates.push(`${a.key} duplicates ${dupOf}`);
        metadata.duplicateOf = dupOf;
      } else if (a.format === 'glb') {
        const rep = await inspectGlb(src);
        metadata.inspection = { triangles: rep.triangles, meshes: rep.meshes, textures: rep.textures, animations: rep.animations, upAxisGuess: rep.upAxisGuess, errors: rep.errors };
        dims = { sourceUnits: rep.bounds.size, maxExtent: rep.maxExtent };
        if (!rep.ok) status = 'rejected';
        else {
          const r = await optimizeGlb(src, optimizedPath(a.key), { maxTexture: 1024 });
          s.optimized.push({ key: a.key, ...r });
          const after = await inspectGlb(optimizedPath(a.key));
          if (!after.ok) status = 'rejected';
          metadata.optimized = { bytes: after.bytes, textures: after.textures, pivot: 'bottom-centre', minY: after.bounds.min[1] };
          opt = rel(optimizedPath(a.key));
        }
      }
      seenHashes.set(hash, a.key);
      let thumb: string | null = null;
      if (status === 'approved' && a.format === 'glb') {
        try {
          const out = join(td, `${a.key}.png`);
          await glbThumbnail(a, optimizedPath(a.key), out);
          thumb = rel(out);
          s.thumbnails++;
        } catch (e) {
          metadata.thumbnailError = (e as Error).message.slice(0, 300);
        }
      }
      await upsert({
        key: a.key, kind: a.kind, category: a.category, title: a.title, tags: a.tags, source: a.source.name, sourceUrl: a.source.url, author: a.source.author,
        license: a.license, attribution: a.attribution, filePath: a.file ?? null, fileHash: hash, format: a.format, dimensions: dims, thumbnail: thumb, status,
        metadata, licenseCheck: lic, optimizedPath: opt, presets: a.presets, periods: a.periods,
      });
      s.registered++;
      s[status === 'approved' ? 'approved' : status === 'rejected' ? 'rejected' : 'pending']++;
      await log(`${a.key}: ${status} (${lic.detail})`);
    } catch (e) {
      s.errors.push({ key: a.key, error: (e as Error).message });
    }
  }

  // ---- procedural (original) assets ----------------------------------------
  const original = { verified: true, commercial: true, detail: 'original procedural asset generated by @tkt/engine' };
  for (const c of CHARACTER_PRESETS) {
    const out = join(td, `character-${c.key}.png`);
    writeFileSync(out, characterPreviewPng(c.key));
    await upsert({ key: c.key, kind: 'character', category: c.role, title: c.title, tags: c.tags, source: 'procedural', license: 'original', fileHash: sha256(JSON.stringify(c.look)), format: 'svg-rig', thumbnail: rel(out), status: 'approved', metadata: { look: c.look }, licenseCheck: original, presets: ['lite', 'standard'], periods: ['any'], capabilities: ['all-actions'] });
    await query(`INSERT INTO characters (character_key, name, preset, base_asset_id) SELECT $1, $2, $3::jsonb, id FROM assets WHERE asset_key = $1 ON CONFLICT (character_key) DO UPDATE SET name = EXCLUDED.name, preset = EXCLUDED.preset`, [c.key, c.title, JSON.stringify(c.look)]);
    s.registered++; s.approved++; s.thumbnails++;
  }
  for (const p of PROPS) {
    const out = join(td, `prop-${p.key}.png`);
    writeFileSync(out, propPreviewPng(p.key));
    await upsert({ key: p.key, kind: 'prop', category: p.category, title: p.title, tags: p.tags, source: 'procedural', license: 'original', fileHash: sha256(p.draw.toString()), format: 'svg-procedural', thumbnail: rel(out), status: 'approved', metadata: { animations: p.animations, surface: p.surface ?? null, width: p.width, height: p.height }, licenseCheck: original, presets: ['lite', 'standard'], periods: p.periods, capabilities: p.animations });
    s.registered++; s.approved++; s.thumbnails++;
  }
  for (const e of ENVIRONMENTS) {
    const out = join(td, `environment-${e.key}.png`);
    writeFileSync(out, environmentPreviewPng(e.key));
    await upsert({ key: e.key, kind: 'environment', category: 'environment', title: e.title, tags: e.tags, source: 'procedural', license: 'original', fileHash: sha256(e.layers.toString()), format: 'svg-layers', thumbnail: rel(out), status: 'approved', metadata: { floorY: e.floorY, lighting: e.defaultLighting, standard3d: true }, licenseCheck: original, presets: ['lite', 'standard'], periods: e.periods });
    s.registered++; s.approved++; s.thumbnails++;
  }
  await log(`asset import: ${s.registered} registered, ${s.approved} approved, ${s.pending} pending, ${s.rejected} rejected, ${s.duplicates.length} duplicates`);
  void hashJson;
  return s;
}

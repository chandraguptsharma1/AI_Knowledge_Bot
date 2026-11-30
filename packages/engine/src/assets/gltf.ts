import { mkdirSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { NodeIO, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { center, dedup, prune, weld, resample, textureCompress, getBounds } from '@gltf-transform/functions';

/**
 * GLB inspection and optimisation with glTF Transform (no Blender required).
 *  - validate: parses, has a scene with meshes, reasonable size
 *  - normalise: pivot to bottom-centre (floor), scale recorded (renderer fits height)
 *  - optimise: dedup, prune, weld, resample animations, textures → WebP ≤ maxTexture px
 */
export interface GlbReport {
  ok: boolean;
  errors: string[];
  bytes: number;
  meshes: number;
  triangles: number;
  textures: { name: string; mime: string; width?: number; height?: number }[];
  animations: number;
  bounds: { min: number[]; max: number[]; size: number[] };
  /** Largest dimension in source units (glTF says metres). */
  maxExtent: number;
  upAxisGuess: 'Y' | 'Z?';
}

async function io(): Promise<NodeIO> {
  return new NodeIO().registerExtensions(ALL_EXTENSIONS);
}

function triangles(doc: Document): number {
  let n = 0;
  for (const mesh of doc.getRoot().listMeshes())
    for (const prim of mesh.listPrimitives()) {
      const idx = prim.getIndices();
      const pos = prim.getAttribute('POSITION');
      const mode = prim.getMode();
      if (mode !== 4) continue; // TRIANGLES
      n += idx ? idx.getCount() / 3 : (pos?.getCount() ?? 0) / 3;
    }
  return Math.round(n);
}

export async function inspectGlb(path: string): Promise<GlbReport> {
  const errors: string[] = [];
  const bytes = statSync(path).size;
  let doc: Document;
  try {
    doc = await (await io()).read(path);
  } catch (e) {
    return { ok: false, errors: [`unreadable glTF: ${(e as Error).message}`], bytes, meshes: 0, triangles: 0, textures: [], animations: 0, bounds: { min: [0, 0, 0], max: [0, 0, 0], size: [0, 0, 0] }, maxExtent: 0, upAxisGuess: 'Y' };
  }
  const root = doc.getRoot();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  if (!scene) errors.push('no scene');
  const meshes = root.listMeshes().length;
  if (!meshes) errors.push('no meshes');
  const b = scene ? getBounds(scene) : { min: [0, 0, 0], max: [0, 0, 0] };
  const size = [0, 1, 2].map((i) => b.max[i]! - b.min[i]!);
  if (size.some((s) => !Number.isFinite(s))) errors.push('invalid bounds');
  const textures = root.listTextures().map((t) => {
    const s = t.getSize();
    return { name: t.getName() || t.getURI() || 'texture', mime: t.getMimeType(), width: s?.[0], height: s?.[1] };
  });
  const tri = triangles(doc);
  if (tri > 500_000) errors.push(`too heavy for CPU rendering: ${tri} triangles`);
  if (bytes > 60 * 1024 * 1024) errors.push(`file too large: ${bytes} bytes`);
  return {
    ok: errors.length === 0,
    errors,
    bytes,
    meshes,
    triangles: tri,
    textures,
    animations: root.listAnimations().length,
    bounds: { min: [...b.min], max: [...b.max], size },
    maxExtent: Math.max(...size),
    upAxisGuess: size[2]! > size[1]! * 3 ? 'Z?' : 'Y',
  };
}

export async function optimizeGlb(src: string, dest: string, opts: { maxTexture?: number } = {}): Promise<{ before: number; after: number }> {
  const nio = await io();
  const doc = await nio.read(src);
  const transforms = [dedup(), prune(), weld(), resample(), center({ pivot: 'below' })];
  try {
    const sharp = (await import('sharp')).default;
    transforms.push(textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [opts.maxTexture ?? 1024, opts.maxTexture ?? 1024] }));
  } catch {
    // sharp unavailable: geometry-only optimisation
  }
  await doc.transform(...transforms);
  mkdirSync(dirname(dest), { recursive: true });
  await nio.write(dest, doc);
  return { before: statSync(src).size, after: statSync(dest).size };
}

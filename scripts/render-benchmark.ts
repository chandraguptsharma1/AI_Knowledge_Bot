/**
 * Visual render benchmark (spec Phase 4 §13): renders the hand-written 5-second
 * storyboard (packages/engine/fixtures/benchmark-storyboard.json, 150 frames @ 30 fps)
 * at 540×960, 720×1280 and 1080×1920 with each requested backend, measuring wall
 * time, s/frame, CPU, RAM, GPU (Windows counters), encode and file size.
 *
 *   npx tsx scripts/render-benchmark.ts            # lite + standard
 *   npx tsx scripts/render-benchmark.ts lite       # one backend
 */
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadEnv, repoRoot } from '@tkt/database';
import {
  compileVideo, planTimeline, renderLite, renderStandard, probe, parseRate, ResourceSampler, registryFromManifest, detectH264Encoders,
} from '@tkt/engine';

async function main() {
loadEnv();
const root = repoRoot();
const outDir = join(root, 'output', 'benchmark');
mkdirSync(outDir, { recursive: true });
const backends = process.argv.slice(2).length ? process.argv.slice(2) : ['lite', 'standard'];
const spec = JSON.parse(readFileSync(join(root, 'packages/engine/fixtures/benchmark-storyboard.json'), 'utf8'));
const registry = registryFromManifest();
const sizes: [number, number][] = [[540, 960], [720, 1280], [1080, 1920]];

const results: Record<string, unknown>[] = [];
const encoders = await detectH264Encoders();
console.log('working H.264 encoders:', encoders.join(', '));

for (const backend of backends) {
  const preset = backend === 'standard' ? 'standard' : 'lite';
  const compiled = compileVideo(spec, { preset, registry });
  const tl = planTimeline(compiled.spec, null);
  if (tl.totalFrames !== 150) throw new Error(`benchmark must be 150 frames, got ${tl.totalFrames}`);
  for (const [w, h] of sizes) {
    const out = join(outDir, `benchmark-${backend}-${w}x${h}.mp4`);
    const sampler = new ResourceSampler().start({ gpu: true });
    const t0 = performance.now();
    let result: Record<string, unknown> = { backend, width: w, height: h, frames: 150 };
    try {
      if (backend === 'standard') {
        const r = await renderStandard({ spec, registry, timeline: tl, width: w, height: h, out, cacheDir: join(outDir, 'cache'), noCache: true });
        result = { ...result, wallMs: Math.round(r.wallMs), renderer: r.renderer, gpuRenderer: r.webglRenderer, captureMsAvg: r.captureMsAvg, threeMsAvg: r.threeMsAvg, overlayMsAvg: r.overlayMsAvg, encodeMs: r.encodeMs, glbLoaded: r.glbLoaded };
      } else {
        rmSync(join(outDir, 'cache', `${w}`), { recursive: true, force: true }); // measure a full render, not the scene cache
        const r = await renderLite({ spec, registry, preset, timeline: tl, width: w, height: h, out, cacheDir: join(outDir, 'cache', `${w}`), sceneRetries: 0, onProgress: () => undefined });
        // remove the cached segment so each run measures a full render
        result = { ...result, wallMs: Math.round(r.wallMs), workers: r.workers, rasterMsAvgPerFrame: Math.round(r.segments[0]!.rasterMsAvg * 10) / 10 };
      }
      const p = await probe(out, true);
      const v = p.streams.find((s) => s.codec_type === 'video')!;
      const res = sampler.stop();
      const wall = performance.now() - t0;
      result = {
        ...result,
        ok: true,
        secondsPerFrame: Math.round((wall / 1000 / 150) * 1000) / 1000,
        realtimeFactor: Math.round((5 / (wall / 1000)) * 100) / 100,
        probe: { codec: v.codec_name, width: v.width, height: v.height, pix_fmt: v.pix_fmt, fps: parseRate(v.r_frame_rate), frames: Number(v.nb_read_frames), duration: Number(p.format.duration) },
        sizeBytes: statSync(out).size,
        resources: res,
      };
    } catch (err) {
      result = { ...result, ok: false, error: (err as Error).message.slice(0, 600), resources: sampler.stop() };
    }
    console.log(JSON.stringify(result));
    results.push(result);
  }
}
writeFileSync(join(outDir, `results-${Date.now()}.json`), JSON.stringify({ at: new Date().toISOString(), encoders, results }, null, 2));
writeFileSync(join(outDir, `results-latest-${backends.join('-')}.json`), JSON.stringify({ at: new Date().toISOString(), encoders, results }, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { RegistryAsset } from '../compiler.js';
import type { FrameMode } from '../frame.js';
import { ffmpeg } from '../media/ffmpeg.js';
import type { RenderPreset } from '../schema.js';
import type { Timeline } from '../timeline.js';
import { FrameEncoder } from './encoder.js';

/**
 * Lite backend ("svg2d"): SVG frames rasterised on the CPU by resvg in a worker
 * pool, streamed to FFmpeg. Each scene is rendered to its own cached segment
 * (cache key = content hash), retried once on failure, then concatenated.
 */
export const ENGINE_VERSION = 'engine-0.1.0';

export interface RenderProgress {
  frame: number;
  total: number;
  sceneId?: string;
  phase: 'render' | 'concat' | 'cached';
}

export interface LiteRenderJob {
  spec: unknown;
  registry?: RegistryAsset[];
  preset?: RenderPreset;
  timeline: Timeline;
  width: number;
  height: number;
  out: string;
  cacheDir: string;
  workers?: number;
  encoder?: string;
  crf?: number;
  x264Preset?: string;
  mode?: FrameMode;
  signal?: AbortSignal;
  onProgress?: (p: RenderProgress) => void;
  /** Render only these frames [start, end) — benchmark use. */
  frameRange?: [number, number];
  sceneRetries?: number;
}

export interface SegmentStats {
  sceneId: string;
  frames: number;
  wallMs: number;
  rasterMsAvg: number;
  cached: boolean;
  attempts: number;
  file: string;
}

export interface LiteRenderResult {
  out: string;
  frames: number;
  wallMs: number;
  segments: SegmentStats[];
  workers: number;
  backend: 'svg2d';
}

class FramePool {
  private workers: Worker[] = [];
  private waiting = new Map<number, { res: (v: { pixels: Buffer; rasterMs: number }) => void; rej: (e: Error) => void }>();
  private rr = 0;
  private closed = false;

  constructor(n: number, data: object) {
    const url = new URL('./frame-worker-entry.mjs', import.meta.url);
    const failAll = (err: Error) => {
      for (const [, p] of this.waiting) p.rej(err);
      this.waiting.clear();
    };
    for (let i = 0; i < n; i++) {
      const w = new Worker(url, { workerData: data });
      w.on('message', (m: { frame: number; pixels?: ArrayBuffer; error?: string; rasterMs?: number }) => {
        const p = this.waiting.get(m.frame);
        if (!p) return;
        this.waiting.delete(m.frame);
        if (m.error) p.rej(new Error(m.error));
        else p.res({ pixels: Buffer.from(m.pixels!), rasterMs: m.rasterMs ?? 0 });
      });
      w.on('error', failAll);
      w.on('exit', (code) => {
        if (!this.closed && code !== 0) failAll(new Error(`frame worker exited unexpectedly with code ${code}`));
      });
      this.workers.push(w);
    }
  }

  frame(f: number): Promise<{ pixels: Buffer; rasterMs: number }> {
    if (this.closed) return Promise.reject(new Error('frame pool closed'));
    return new Promise((res, rej) => {
      this.waiting.set(f, { res, rej });
      this.workers[this.rr++ % this.workers.length]!.postMessage({ frame: f });
    });
  }

  async close() {
    this.closed = true;
    await Promise.all(this.workers.map((w) => w.terminate()));
  }
}

export function defaultWorkerCount(): number {
  const env = Number(process.env.RENDER_WORKERS);
  if (env > 0) return env;
  return Math.max(1, Math.min(6, Math.floor(cpus().length / 4)));
}

async function renderRange(pool: FramePool, enc: FrameEncoder, a: number, b: number, onFrame: (f: number, ms: number) => void, signal?: AbortSignal) {
  const window = 12;
  const inflight = new Map<number, Promise<{ pixels: Buffer; rasterMs: number }>>();
  let next = a;
  for (let f = a; f < b; f++) {
    while (next < b && next < f + window) {
      inflight.set(next, pool.frame(next));
      next++;
    }
    if (signal?.aborted) throw new Error('render cancelled');
    const r = await inflight.get(f)!;
    inflight.delete(f);
    await enc.write(r.pixels);
    onFrame(f, r.rasterMs);
  }
}

export function segmentKey(job: LiteRenderJob, sceneIndex: number): string {
  const tl = job.timeline;
  const sc = tl.scenes[sceneIndex]!;
  const specScenes = (job.spec as { scenes: unknown[] }).scenes;
  const h = createHash('sha256');
  h.update(JSON.stringify({ v: ENGINE_VERSION, w: job.width, h: job.height, fps: tl.fps, crf: job.crf ?? 20, enc: job.encoder ?? 'libx264', mode: job.mode ?? 'full', preset: job.preset }));
  h.update(JSON.stringify({ spec: { ...(job.spec as object), scenes: undefined }, scene: specScenes[sceneIndex], prev: specScenes[sceneIndex - 1] ?? null }));
  h.update(JSON.stringify({ range: [sc.startFrame, sc.endFrame], prevRange: tl.scenes[sceneIndex - 1] ?? null, captions: tl.captions.filter((c) => c.endFrame > sc.startFrame && c.startFrame < sc.endFrame) }));
  return h.digest('hex').slice(0, 24);
}

export async function renderLite(job: LiteRenderJob): Promise<LiteRenderResult> {
  const t0 = performance.now();
  const n = job.workers ?? defaultWorkerCount();
  mkdirSync(job.cacheDir, { recursive: true });
  mkdirSync(dirname(job.out), { recursive: true });
  const pool = new FramePool(n, { spec: job.spec, registry: job.registry ?? [], preset: job.preset ?? 'lite', timeline: job.timeline, width: job.width, mode: job.mode ?? 'full' });
  const tl = job.timeline;
  const total = job.frameRange ? job.frameRange[1] - job.frameRange[0] : tl.totalFrames;
  let done = 0;
  const segments: SegmentStats[] = [];
  try {
    for (const [i, sc] of tl.scenes.entries()) {
      let a = sc.startFrame;
      let b = sc.endFrame;
      if (job.frameRange) {
        a = Math.max(a, job.frameRange[0]);
        b = Math.min(b, job.frameRange[1]);
        if (a >= b) continue;
      }
      const key = segmentKey(job, i) + (job.frameRange ? `-${a}-${b}` : '');
      const file = join(job.cacheDir, `${sc.sceneId}-${key}.mp4`);
      if (existsSync(file) && statSync(file).size > 1000) {
        done += b - a;
        segments.push({ sceneId: sc.sceneId, frames: b - a, wallMs: 0, rasterMsAvg: 0, cached: true, attempts: 0, file });
        job.onProgress?.({ frame: done, total, sceneId: sc.sceneId, phase: 'cached' });
        continue;
      }
      const retries = job.sceneRetries ?? 1;
      let attempt = 0;
      for (;;) {
        attempt++;
        const s0 = performance.now();
        let rasterSum = 0;
        const tmp = `${file}.part.mp4`;
        const enc = new FrameEncoder({ width: job.width, height: job.height, fps: tl.fps, out: tmp, input: 'rgba', encoder: job.encoder, crf: job.crf, preset: job.x264Preset, signal: job.signal });
        const before = done;
        try {
          await renderRange(pool, enc, a, b, (_f, ms) => {
            rasterSum += ms;
            done++;
            if (done % 5 === 0 || done === total) job.onProgress?.({ frame: done, total, sceneId: sc.sceneId, phase: 'render' });
          }, job.signal);
          await enc.finish();
          renameSync(tmp, file);
          segments.push({ sceneId: sc.sceneId, frames: b - a, wallMs: performance.now() - s0, rasterMsAvg: rasterSum / (b - a), cached: false, attempts: attempt, file });
          break;
        } catch (err) {
          enc.abort();
          rmSync(tmp, { force: true });
          done = before;
          if (job.signal?.aborted || attempt > retries) throw err;
        }
      }
    }
  } finally {
    await pool.close();
  }

  // Concatenate segments (identical encoding parameters → stream copy).
  job.onProgress?.({ frame: total, total, phase: 'concat' });
  const list = join(job.cacheDir, `concat-${Date.now()}.txt`);
  writeFileSync(list, segments.map((s) => `file '${s.file.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'));
  try {
    await ffmpeg(['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', job.out], job.signal);
  } finally {
    rmSync(list, { force: true });
  }
  return { out: job.out, frames: total, wallMs: performance.now() - t0, segments, workers: n, backend: 'svg2d' };
}

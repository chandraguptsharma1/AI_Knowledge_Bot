import { parentPort, workerData } from 'node:worker_threads';
import { compileVideo, type RegistryAsset } from '../compiler.js';
import { renderFrameSvg, type FrameMode } from '../frame.js';
import type { RenderPreset } from '../schema.js';
import type { Timeline } from '../timeline.js';
import { rasterizeRgba } from './rasterize.js';

/**
 * Frame worker thread: compiles the spec once (deterministic, so identical to the
 * main thread), then rasterises requested frames and transfers the RGBA buffers.
 */
interface Init {
  spec: unknown;
  registry: RegistryAsset[];
  preset: RenderPreset;
  timeline: Timeline;
  width: number;
  mode: FrameMode;
}

const init = workerData as Init;
const compiled = compileVideo(init.spec, { preset: init.preset, registry: init.registry });

parentPort!.on('message', (msg: { frame: number }) => {
  try {
    const svg = renderFrameSvg(compiled, init.timeline, msg.frame, { mode: init.mode });
    const t0 = performance.now();
    const { pixels, width, height } = rasterizeRgba(svg, init.width);
    const ab = pixels.buffer.slice(pixels.byteOffset, pixels.byteOffset + pixels.byteLength) as ArrayBuffer;
    parentPort!.postMessage({ frame: msg.frame, pixels: ab, width, height, rasterMs: performance.now() - t0 }, [ab]);
  } catch (err) {
    parentPort!.postMessage({ frame: msg.frame, error: (err as Error).stack ?? String(err) });
  }
});

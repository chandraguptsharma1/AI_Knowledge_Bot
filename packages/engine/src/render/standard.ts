import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { cameraAt, clampCamera } from '../camera.js';
import { compileVideo, type CompiledVideo, type RegistryAsset } from '../compiler.js';
import { environmentDef } from '../environments/library.js';
import { renderFrameSvg, sceneIndexAt } from '../frame.js';
import type { Timeline } from '../timeline.js';
import { clamp, STAGE_H, STAGE_W } from '../util.js';
import { FrameEncoder } from './encoder.js';
import { assetsDir } from './fonts.js';
import { rasterizePng } from './rasterize.js';

/**
 * Standard backend ("three-lowpoly"): headless Chromium (Playwright) renders a
 * low-poly Three.js environment + imported GLB props with simple lighting and
 * shadows; the SVG foreground (characters, procedural props, overlays, captions)
 * is rasterised by resvg and composited on top. A perspective camera is calibrated
 * so the z=0 plane maps exactly onto the 1080×1920 stage used by the SVG layer.
 *
 * Limitation (documented): GLB props are always drawn *behind* the SVG layer.
 */
const require = createRequire(import.meta.url);

export interface StandardRenderJob {
  spec: unknown;
  registry?: RegistryAsset[];
  timeline: Timeline;
  width: number;
  height: number;
  out: string;
  cacheDir: string;
  noCache?: boolean;
  encoder?: string;
  crf?: number;
  signal?: AbortSignal;
  onProgress?: (p: { frame: number; total: number; phase: 'render' }) => void;
  frameRange?: [number, number];
}

export interface StandardRenderResult {
  out: string;
  frames: number;
  wallMs: number;
  renderer: 'three-lowpoly';
  webglRenderer: string;
  threeMsAvg: number;
  overlayMsAvg: number;
  captureMsAvg: number;
  encodeMs: number;
  glbLoaded: string[];
}

const ENV3D: Record<string, { kind: 'room' | 'outdoor' | 'space' | 'street'; floor: string; wall: string; accent: string; sky?: string }> = {
  vintage_office: { kind: 'room', floor: '#7a4d2c', wall: '#c9a679', accent: '#6b4226' },
  laboratory: { kind: 'room', floor: '#9eb0ba', wall: '#dfe9ee', accent: '#8aa0ad' },
  simple_house: { kind: 'room', floor: '#a8784e', wall: '#e8d9c0', accent: '#5b7fa8' },
  classroom: { kind: 'room', floor: '#9a7048', wall: '#e9e2c8', accent: '#2f4a3c' },
  historical_street: { kind: 'street', floor: '#8a8580', wall: '#a8574a', accent: '#9a8f86', sky: '#f6c58f' },
  modern_city: { kind: 'street', floor: '#55595f', wall: '#5f7f9f', accent: '#9fb6cc', sky: '#7cc4f2' },
  outdoor_landscape: { kind: 'outdoor', floor: '#5f9a55', wall: '#8cbf8a', accent: '#3f8a4a', sky: '#8fcdf2' },
  space: { kind: 'space', floor: '#8f8a9a', wall: '#0b1026', accent: '#d9844a', sky: '#0b1026' },
};

const LIGHT3D: Record<string, { hemi: number; dir: number; color: string; ambient: string }> = {
  day: { hemi: 1.6, dir: 2.2, color: '#ffffff', ambient: '#ffffff' },
  warm: { hemi: 1.3, dir: 2.0, color: '#ffd9a0', ambient: '#ffe8cc' },
  night: { hemi: 0.5, dir: 0.9, color: '#9fb4ff', ambient: '#4a5a8a' },
  dramatic: { hemi: 0.7, dir: 2.6, color: '#ffc28a', ambient: '#5a3a5a' },
  cool: { hemi: 1.4, dir: 1.8, color: '#e6f2ff', ambient: '#d8ecff' },
};

const PAGE = String.raw`<!doctype html><html><head><meta charset="utf-8">
<style>html,body{margin:0;background:#000}canvas{display:block}</style>
<script type="importmap">{"imports":{"three":"http://tkt.local/three/build/three.module.js","three/addons/":"http://tkt.local/three/examples/jsm/"}}</script>
</head><body><canvas id="gl"></canvas>
<script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
const W = __W__, H = __H__, SW = 1080, SH = 1920;
const canvas = document.getElementById('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(1); renderer.setSize(W, H, false);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.8;
const out = document.createElement('canvas'); out.width = W; out.height = H;
const ctx = out.getContext('2d');
const FOV = 30, DIST = (SH / 2) / Math.tan(THREE.MathUtils.degToRad(FOV / 2));
const camera = new THREE.PerspectiveCamera(FOV, SW / SH, 10, 20000);
const scenes = {}; const glbs = {};
const loader = new GLTFLoader();
const pmrem = new THREE.PMREMGenerator(renderer); const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
function lambert(c) { return new THREE.MeshLambertMaterial({ color: c }); }
function box(w, h, d, c, x, y, z, parent, shadow = true) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), lambert(c));
  m.position.set(x, y, z); m.castShadow = shadow; m.receiveShadow = true; parent.add(m); return m;
}
function contactShadow(r) {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 4, 64, 64, 64); grd.addColorStop(0, 'rgba(0,0,0,0.55)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(r * 2, r * 2), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; return m;
}
function buildEnv(e) {
  const s = new THREE.Scene(); const f = -e.floorY; const p = e.palette;
  s.background = new THREE.Color(p.sky || p.wall); s.environment = envTex; s.environmentIntensity = 0.8;
  const hemi = new THREE.HemisphereLight(e.light.ambient, '#404040', e.light.hemi); s.add(hemi);
  const dir = new THREE.DirectionalLight(e.light.color, e.light.dir); dir.position.set(500, 1400, 1200); dir.target.position.set(540, f, -300);
  dir.castShadow = true; dir.shadow.mapSize.set(1024, 1024); Object.assign(dir.shadow.camera, { left: -1600, right: 1600, top: 1600, bottom: -1600, near: 10, far: 6000 });
  s.add(dir); s.add(dir.target);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(8000, 9000), lambert(p.floor)); floor.rotation.x = -Math.PI / 2; floor.position.set(540, f, 0); floor.receiveShadow = true; s.add(floor);
  if (e.kind === 'room') {
    box(5000, 2600, 20, p.wall, 540, f + 1300, -900, s, false);
    box(5000, 300, 30, p.accent, 540, f + 150, -880, s, false);
    box(30, 2600, 2400, p.wall, -1100, f + 1300, -200, s, false); box(30, 2600, 2400, p.wall, 2180, f + 1300, -200, s, false);
    box(420, 520, 30, '#e9dfc9', 60, f + 1250, -870, s, false); box(380, 480, 10, '#9fd3f2', 60, f + 1250, -850, s, false);
    for (let i = 0; i < 3; i++) box(560, 22, 90, p.accent, 900, f + 900 + i * 240, -840, s);
    for (let i = 0; i < 9; i++) box(40, 120, 40, ['#e0566b','#4fb3e8','#59c97a','#f2b84b'][i % 4], 680 + i * 55, f + 980 + (i % 3) * 240, -820, s);
  } else if (e.kind === 'street') {
    for (let i = 0; i < 8; i++) { const h = 900 + (i % 3) * 260; box(420, h, 300, i % 2 ? p.wall : p.accent, -900 + i * 460, f + h / 2, -1100 - (i % 2) * 300, s); }
    box(6000, 20, 400, '#b8bcc2', 540, f + 10, -600, s, false);
  } else if (e.kind === 'outdoor') {
    for (let i = 0; i < 7; i++) { const m = new THREE.Mesh(new THREE.ConeGeometry(500 + i * 40, 600 + (i % 3) * 200, 6), lambert(i % 2 ? p.wall : '#7fb27c')); m.position.set(-1500 + i * 650, f + 250, -2600 - (i % 2) * 500); s.add(m); }
    for (let i = 0; i < 6; i++) { const t = new THREE.Group(); box(36, 160, 36, '#6b4226', 0, 80, 0, t); const c = new THREE.Mesh(new THREE.IcosahedronGeometry(120, 0), lambert(p.accent)); c.position.y = 260; c.castShadow = true; t.add(c); t.position.set(-700 + i * 480, f, -700 - (i % 3) * 200); s.add(t); }
  } else if (e.kind === 'space') {
    const g = new THREE.BufferGeometry(); const pts = [];
    for (let i = 0; i < 1500; i++) { const a = Math.sin(i * 12.9898) * 43758.5453; const b = Math.sin(i * 78.233) * 12345.678; const c = Math.sin(i * 39.425) * 98765.43; pts.push((a - Math.floor(a)) * 8000 - 3500, (b - Math.floor(b)) * 6000 - 4000, -3000 - (c - Math.floor(c)) * 2000); }
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); s.add(new THREE.Points(g, new THREE.PointsMaterial({ color: '#ffffff', size: 6 })));
    const pl = new THREE.Mesh(new THREE.IcosahedronGeometry(500, 2), lambert(p.accent)); pl.position.set(1100, f + 1500, -2400); s.add(pl);
  }
  return s;
}
window.tktLoad = async (envs, props) => {
  for (const e of envs) scenes[e.key] = buildEnv(e);
  const loaded = [];
  for (const p of props) {
    const g = await loader.loadAsync(p.url);
    const obj = g.scene; const bb = new THREE.Box3().setFromObject(obj); const size = bb.getSize(new THREE.Vector3());
    const k = p.heightPx / Math.max(size.y, 1e-6); obj.scale.setScalar(k);
    const bb2 = new THREE.Box3().setFromObject(obj); const c = bb2.getCenter(new THREE.Vector3());
    obj.position.set(-c.x, -bb2.min.y, -c.z);
    obj.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    const holder = new THREE.Group(); holder.add(obj); const sh = contactShadow(Math.max(size.x, size.z) * k * 0.75); sh.position.y = 1; holder.add(sh);
    glbs[p.key] = holder; loaded.push(p.key);
  }
  const info = renderer.getContext().getExtension('WEBGL_debug_renderer_info');
  return { loaded, gpu: info ? renderer.getContext().getParameter(info.UNMASKED_RENDERER_WEBGL) : 'unknown' };
};
let current = null; const placed = {};
window.tktFrame = async (f) => {
  const t0 = performance.now();
  const s = scenes[f.env];
  if (current !== s) { for (const k in placed) { placed[k].parent && placed[k].parent.remove(placed[k]); delete placed[k]; } current = s; }
  for (const p of f.props) {
    let inst = placed[p.id]; if (!inst) { inst = glbs[p.key].clone(); placed[p.id] = inst; s.add(inst); }
    inst.position.set(p.x, -p.y, p.z); inst.rotation.y = p.rotY; inst.scale.setScalar(p.scale);
  }
  const vh = SH / f.cam.zoom; const d = (vh / 2) / Math.tan(THREE.MathUtils.degToRad(FOV / 2));
  camera.position.set(f.cam.cx, -f.cam.cy, d); camera.lookAt(f.cam.cx, -f.cam.cy, 0); camera.updateProjectionMatrix();
  renderer.render(s, camera);
  const t1 = performance.now();
  ctx.drawImage(canvas, 0, 0);
  if (f.overlay) { const img = await createImageBitmap(await (await fetch('data:image/png;base64,' + f.overlay)).blob()); ctx.drawImage(img, 0, 0, W, H); img.close(); }
  const png = out.toDataURL('image/png');
  return { png: png.slice(png.indexOf(',') + 1), threeMs: t1 - t0, compMs: performance.now() - t1 };
};
window.tktReady = true;
</script></body></html>`;

/** node_modules/three (resolved from its main entry; package.json isn't exported). */
function threeRoot(): string {
  return dirname(dirname(require.resolve('three')));
}

export async function renderStandard(job: StandardRenderJob): Promise<StandardRenderResult> {
  const t0 = performance.now();
  const cv: CompiledVideo = compileVideo(job.spec, { preset: 'standard', registry: job.registry });
  const tl = job.timeline;
  mkdirSync(dirname(job.out), { recursive: true });
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
  });
  const glbLoaded: string[] = [];
  let threeSum = 0;
  let overlaySum = 0;
  let captureSum = 0;
  const [a, b] = job.frameRange ?? [0, tl.totalFrames];
  const enc = new FrameEncoder({ width: job.width, height: job.height, fps: tl.fps, out: job.out, input: 'png', encoder: job.encoder, crf: job.crf, signal: job.signal });
  let encodeMs = 0;
  try {
    const page = await browser.newPage({ viewport: { width: Math.min(job.width, 1920), height: Math.min(job.height, 1920) } });
    const tRoot = threeRoot();
    const aDir = assetsDir();
    await page.route('http://tkt.local/**', (route) => {
      const u = new URL(route.request().url());
      if (u.pathname === '/index.html') return route.fulfill({ contentType: 'text/html', body: PAGE.replace('__W__', String(job.width)).replace('__H__', String(job.height)) });
      if (u.pathname.startsWith('/three/')) return route.fulfill({ path: join(tRoot, decodeURIComponent(u.pathname.slice(7))), contentType: 'text/javascript' });
      if (u.pathname.startsWith('/assets/')) {
        const p = resolve(aDir, decodeURIComponent(u.pathname.slice(8)));
        if (!p.startsWith(aDir) || !existsSync(p)) return route.fulfill({ status: 404 });
        return route.fulfill({ path: p, contentType: 'model/gltf-binary' });
      }
      return route.fulfill({ status: 404 });
    });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('http://tkt.local/index.html');
    await page.waitForFunction(() => (globalThis as unknown as { tktReady?: boolean }).tktReady === true, null, { timeout: 30000 }).catch(() => {
      throw new Error(`three page failed to start: ${errors.join('; ')}`);
    });

    // environments + GLB props used anywhere in the video
    const envs = [...new Set(cv.scenes.map((s) => s.environment))].map((key) => {
      const def = environmentDef(key)!;
      const sc = cv.scenes.find((s) => s.environment === key)!;
      return { key, floorY: def.floorY, palette: ENV3D[key] ?? ENV3D.laboratory!, kind: (ENV3D[key] ?? ENV3D.laboratory!).kind, light: LIGHT3D[sc.lighting] ?? LIGHT3D.day };
    });
    const glbProps = new Map<string, { key: string; url: string; heightPx: number }>();
    for (const sc of cv.scenes)
      for (const p of sc.props)
        if (p.resolved.kind === 'glb') {
          const rel = resolve(p.resolved.filePath).slice(aDir.length + 1).replace(/\\/g, '/');
          glbProps.set(p.resolved.key, { key: p.resolved.key, url: `http://tkt.local/assets/${rel}`, heightPx: p.resolved.heightPx });
        }
    const info = await page.evaluate(async ([e, p]) => (globalThis as any).tktLoad(e, p), [envs, [...glbProps.values()]] as const);
    glbLoaded.push(...info.loaded);
    const webglRenderer = info.gpu as string;

    for (let f = a; f < b; f++) {
      if (job.signal?.aborted) throw new Error('render cancelled');
      const i = sceneIndexAt(tl, f);
      const sc = cv.scenes[i]!;
      const ts = tl.scenes[i]!;
      const D = (ts.endFrame - ts.startFrame) / tl.fps;
      const tc = (f - ts.startFrame) / tl.fps;
      const env = environmentDef(sc.environment)!;
      // camera: same function and target as the SVG layer
      const svgFg = renderFrameSvg(cv, tl, f, { mode: 'foreground', width: job.width, height: job.height });
      const o0 = performance.now();
      const overlay = rasterizePng(svgFg, job.width).toString('base64');
      overlaySum += performance.now() - o0;
      const target = targetFor(cv, i, tc, D, env.floorY);
      const cam = clampCamera(cameraAt(sc.spec.camera.preset, clamp(tc / D), target));
      const props = sc.props
        .filter((p) => p.resolved.kind === 'glb')
        .map((p) => {
          const base = glbBase(sc, p.id, env.floorY);
          const spin = p.animate && p.animate.animation === 'spin' ? (tc / D) * Math.PI * 2 : 0.4;
          return { id: p.id, key: p.resolved.key, x: base.x, y: base.y, z: 0, rotY: spin, scale: p.scale };
        });
      const c0 = performance.now();
      const r = await page.evaluate((fr) => (globalThis as any).tktFrame(fr), { env: sc.environment, props, cam, overlay });
      captureSum += performance.now() - c0;
      threeSum += r.threeMs;
      const e0 = performance.now();
      await enc.write(Buffer.from(r.png, 'base64'));
      encodeMs += performance.now() - e0;
      if ((f - a) % 5 === 0) job.onProgress?.({ frame: f - a, total: b - a, phase: 'render' });
    }
    const e1 = performance.now();
    await enc.finish();
    encodeMs += performance.now() - e1;
    const n = b - a;
    return {
      out: job.out, frames: n, wallMs: performance.now() - t0, renderer: 'three-lowpoly', webglRenderer,
      threeMsAvg: Math.round((threeSum / n) * 10) / 10, overlayMsAvg: Math.round((overlaySum / n) * 10) / 10, captureMsAvg: Math.round((captureSum / n) * 10) / 10,
      encodeMs: Math.round(encodeMs), glbLoaded,
    };
  } catch (err) {
    enc.abort();
    throw err;
  } finally {
    await browser.close();
  }
}

function glbBase(sc: CompiledVideo['scenes'][number], id: string, floorY: number): { x: number; y: number } {
  const p = sc.props.find((x) => x.id === id)!;
  if (p.on) {
    const base = sc.props.find((x) => x.id === p.on);
    if (base && base.resolved.kind === 'procedural') return { x: p.x, y: floorY - (base.resolved.def.surface ?? 0) * base.scale };
  }
  return { x: p.x, y: floorY - p.lift };
}

function targetFor(cv: CompiledVideo, i: number, t: number, D: number, floorY: number) {
  // Mirror of frame.ts targetOf for characters/props (kept in sync by a unit test).
  const sc = cv.scenes[i]!;
  const id = sc.spec.camera.target ?? sc.spec.characters[0]?.castId;
  if (!id) return undefined;
  return cameraTargetOf(cv, i, id, t, D, floorY);
}

import { cameraTargetOf } from '../frame.js';
void STAGE_W;

import { cameraAt, clampCamera, layerTransform, type CameraTarget } from './camera.js';
import { actionPose, drawCharacter, lerpPose, type Expression, type Pose } from './characters/rig.js';
import type { CompiledScene, CompiledVideo } from './compiler.js';
import { environmentDef, LIGHTING, type LightingKey } from './environments/library.js';
import { drawCaption, drawDiagram } from './overlays.js';
import type { SceneCharacter } from './schema.js';
import { captionAt, type Timeline } from './timeline.js';
import { clamp, ease, r1, STAGE_H, STAGE_W } from './util.js';

/**
 * Frame composer: (compiled video, timeline, frame index) → SVG string.
 * Pure and deterministic. `mode` lets the Standard backend request only the
 * foreground (characters, SVG props, overlays) over a transparent background while
 * Three.js draws the environment and GLB props.
 */
export type FrameMode = 'full' | 'foreground';

const BLEND_S = 0.25;
const TRANSITION_FRAMES = { cut: 0, fade: 12, dip_to_black: 16, wipe: 12, slide: 14 } as const;
const CHAR_CHEST = 420;
const CHAR_HEAD = 600;

interface CharState {
  x: number;
  facing: 1 | -1;
  pose: Pose;
  expression: Expression;
}

/** Character position/pose/expression at scene time t (seconds) of a scene lasting D seconds. */
export function characterState(ch: SceneCharacter, t: number, D: number): CharState {
  const p = D > 0 ? t / D : 0;
  const acts = [...ch.actions].sort((a, b) => a.start - b.start);
  let x = ch.x;
  let facing: 1 | -1 = ch.facing === 'left' ? -1 : 1;
  let current: { pose: Pose; since: number } | undefined;
  let prevPose: Pose | undefined;
  let prevEnd = 0;
  for (const a of acts) {
    const s = a.start * D;
    const e = a.end * D;
    const moving = (a.action === 'walk' || a.action === 'run') && a.toX !== undefined;
    if (t >= e) {
      if (moving) {
        facing = a.toX! >= x ? 1 : -1;
        x = a.toX!;
      }
      prevPose = actionPose(a.action, e - s, 1, e - s);
      prevEnd = e;
      continue;
    }
    if (t >= s) {
      const lt = t - s;
      const k = (lt) / (e - s);
      if (moving) {
        facing = a.toX! >= x ? 1 : -1;
        x = x + (a.toX! - x) * ease.inOutSine(clamp(k));
      }
      current = { pose: actionPose(a.action, lt, k, e - s), since: s };
    }
    break;
  }
  const idle = actionPose('idle', t, p, D);
  let pose: Pose;
  if (current) {
    const from = prevPose && current.since - prevEnd < 0.05 ? prevPose : idle;
    pose = lerpPose(from, current.pose, ease.inOutSine(clamp((t - current.since) / BLEND_S)));
  } else if (prevPose) {
    // ease from the last action back to idle; "sit" and "hold" keep their end pose
    const lastAct = acts.filter((a) => a.end * D <= t).pop();
    const keep = lastAct && (lastAct.action === 'sit' || lastAct.action === 'look_left' || lastAct.action === 'look_right');
    pose = keep ? { ...prevPose, bodyY: prevPose.bodyY + idle.bodyY * 0.3 } : lerpPose(prevPose, idle, ease.inOutSine(clamp((t - prevEnd) / 0.4)));
  } else pose = idle;

  let expression: Expression = ch.expression;
  for (const e of [...ch.expressions].sort((a, b) => a.at - b.at)) if (p >= e.at) expression = e.expression;
  return { x, facing, pose, expression };
}

function propBase(scene: CompiledScene, propId: string, floorY: number, depth = 0): { x: number; y: number } {
  if (depth > 4) return { x: 540, y: floorY };
  const pr = scene.props.find((p) => p.id === propId)!;
  if (pr.on) {
    const base = scene.props.find((p) => p.id === pr.on);
    if (base) {
      const b = propBase(scene, base.id, floorY, depth + 1);
      const surface = base.resolved.kind === 'procedural' ? (base.resolved.def.surface ?? 0) * base.scale : 0;
      return { x: pr.x, y: b.y - surface };
    }
  }
  return { x: pr.x, y: floorY - pr.lift };
}

function targetOf(scene: CompiledScene, id: string | undefined, t: number, D: number, floorY: number): CameraTarget | undefined {
  if (!id) {
    const first = scene.spec.characters[0];
    if (!first) return undefined;
    id = first.castId;
  }
  const ch = scene.spec.characters.find((c) => c.castId === id);
  if (ch) {
    const s = characterState(ch, t, D);
    return { x: s.x, y: floorY - CHAR_CHEST * ch.scale + s.pose.bodyY, headY: floorY - CHAR_HEAD * ch.scale + s.pose.bodyY };
  }
  const pr = scene.props.find((p) => p.id === id);
  if (pr) {
    const b = propBase(scene, pr.id, floorY);
    const h = pr.resolved.kind === 'procedural' ? pr.resolved.def.height * pr.scale : 200 * pr.scale;
    return { x: b.x, y: b.y - h / 2 };
  }
  return undefined;
}

function drawProp(scene: CompiledScene, pr: CompiledScene['props'][number], t: number, D: number, floorY: number, hands: Map<string, { x: number; y: number }>): string {
  if (pr.resolved.kind !== 'procedural') return ''; // GLB props are drawn by the Standard (Three.js) backend
  const p = t / D;
  let pos = propBase(scene, pr.id, floorY);
  let held = false;
  if (pr.heldBy && p >= pr.heldBy.start && p <= pr.heldBy.end) {
    const h = hands.get(pr.heldBy.castId);
    if (h) {
      pos = { x: h.x, y: h.y + (pr.resolved.def.height * pr.scale) / 2 };
      held = true;
    }
  }
  let phase = 0;
  if (pr.animate && p >= pr.animate.start) phase = pr.animate.end > pr.animate.start ? clamp((p - pr.animate.start) / (pr.animate.end - pr.animate.start)) : 1;
  if (pr.animate && p > pr.animate.end && !['open', 'spin_in', 'glow', 'screen'].includes(pr.animate.animation)) phase = 0;
  if (pr.animate?.animation === 'drive' && phase > 0) pos = { ...pos, x: pos.x + (phase - 0.5) * 900 * (pr.flip ? -1 : 1) };
  const svg = pr.resolved.def.draw({ t, phase: phase || (pr.animate && p > pr.animate.end ? 1 : 0), variant: pr.variant });
  const sx = (pr.flip ? -1 : 1) * pr.scale;
  return `<g transform="translate(${r1(pos.x)} ${r1(pos.y)}) scale(${sx} ${pr.scale})${held ? ' rotate(-8)' : ''}">${svg}</g>`;
}

function sceneSvg(cv: CompiledVideo, tl: Timeline, sceneIndex: number, frame: number, mode: FrameMode, diagrams = true): string {
  const scene = cv.scenes[sceneIndex]!;
  const ts = tl.scenes[sceneIndex]!;
  const D = (ts.endFrame - ts.startFrame) / tl.fps;
  const t = (frame - ts.startFrame) / tl.fps; // may exceed D during an outgoing transition
  const tc = Math.max(0, t);
  const p = clamp(tc / D);
  const env = environmentDef(scene.environment)!;
  const floorY = env.floorY;
  const cam = clampCamera(cameraAt(scene.spec.camera.preset, p, targetOf(scene, scene.spec.camera.target, tc, D, floorY)));
  const absT = frame / tl.fps;

  let s = '';
  if (mode === 'full') for (const layer of env.layers(absT)) s += `<g transform="${layerTransform(cam, layer.depth)}">${layer.svg}</g>`;

  // characters first pass: compute hand positions so props can be held
  const hands = new Map<string, { x: number; y: number }>();
  const drawn: { layer: string; svg: string }[] = [];
  for (const ch of scene.spec.characters) {
    const look = cv.looks[ch.castId]!;
    const st = characterState(ch, tc, D);
    const d = drawCharacter(look, { pose: st.pose, expression: st.expression, time: absT, identity: ch.castId });
    const sx = st.facing * ch.scale;
    hands.set(ch.castId, { x: st.x + d.hand.x * sx, y: floorY + d.hand.y * ch.scale });
    drawn.push({ layer: ch.layer, svg: `<g transform="translate(${r1(st.x)} ${floorY}) scale(${r1(sx * 1000) / 1000} ${ch.scale})">${d.svg}</g>` });
  }
  let world = '';
  for (const c of drawn) if (c.layer === 'behind_props') world += c.svg;
  const heldProps = scene.props.filter((pr) => pr.heldBy && p >= pr.heldBy.start && p <= pr.heldBy.end);
  for (const pr of scene.props) if (!pr.front && !heldProps.includes(pr)) world += drawProp(scene, pr, tc, D, floorY, hands);
  for (const c of drawn) if (c.layer === 'front') world += c.svg;
  for (const pr of scene.props) if (pr.front || heldProps.includes(pr)) world += drawProp(scene, pr, tc, D, floorY, hands);
  s += `<g transform="${layerTransform(cam, 1)}">${world}</g>`;
  // Labels/arrows anchor to scene positions (projected through the camera) but are drawn
  // in screen space and clamped inside the frame so they are never cropped.
  const toScreen = (x: number, y: number): [number, number] => [(x - cam.cx) * cam.zoom + STAGE_W / 2, (y - cam.cy) * cam.zoom + STAGE_H / 2];
  for (const d of diagrams ? scene.spec.diagrams : []) {
    if (d.type === 'label') {
      const [sx, sy] = toScreen(d.x, d.y);
      const half = Math.max(160, d.text.length * 27 + 60) / 2;
      const x = Math.round(clamp(sx, half + 24, STAGE_W - half - 24));
      const y = Math.round(clamp(sy, 520, STAGE_H - 260));
      s += drawDiagram({ ...d, x, y, pointTo: d.pointTo ? toScreen(d.pointTo[0], d.pointTo[1]).map(Math.round) as [number, number] : undefined }, p);
    } else if (d.type === 'arrow') {
      s += drawDiagram({ ...d, from: toScreen(...d.from).map(Math.round) as [number, number], to: toScreen(...d.to).map(Math.round) as [number, number] }, p);
    }
  }

  if (mode === 'full') {
    const L = LIGHTING[scene.lighting as LightingKey] ?? LIGHTING.day;
    if (L.opacity > 0) s += `<rect width="${STAGE_W}" height="${STAGE_H}" fill="${L.tint}" fill-opacity="${L.opacity}"/>`;
    s += `<rect width="${STAGE_W}" height="${STAGE_H}" fill="url(#vig)" fill-opacity="${L.vignette}"/>`;
  }
  if (diagrams) for (const d of scene.spec.diagrams) if (d.type !== 'label' && d.type !== 'arrow') s += drawDiagram(d, p);
  return s;
}

/** Index of the scene containing `frame`. */
export function sceneIndexAt(tl: Timeline, frame: number): number {
  for (let i = 0; i < tl.scenes.length; i++) if (frame < tl.scenes[i]!.endFrame) return i;
  return tl.scenes.length - 1;
}

export function renderFrameSvg(cv: CompiledVideo, tl: Timeline, frame: number, opts: { mode?: FrameMode; width?: number; height?: number; captions?: boolean; diagrams?: boolean } = {}): string {
  const mode = opts.mode ?? 'full';
  const w = opts.width ?? STAGE_W;
  const h = opts.height ?? STAGE_H;
  const i = sceneIndexAt(tl, frame);
  const ts = tl.scenes[i]!;
  const tr = cv.scenes[i]!.spec.transition;
  const tf = TRANSITION_FRAMES[tr];
  const into = frame - ts.startFrame;
  const dg = opts.diagrams !== false;
  let body = sceneSvg(cv, tl, i, frame, mode, dg);

  if (i > 0 && tf > 0 && into < tf) {
    const k = into / tf;
    const prev = sceneSvg(cv, tl, i - 1, frame, mode, dg);
    if (tr === 'fade') {
      const op = Math.round(ease.inOutSine(k) * 100) / 100;
      body = op >= 0.02 ? `${prev}<g opacity="${op}">${body}</g>` : prev;
    } else if (tr === 'dip_to_black') {
      const half = k < 0.5;
      const a = half ? k * 2 : (1 - k) * 2;
      const op = Math.round(ease.inOutSine(a) * 100) / 100;
      body = `${half ? prev : body}${op >= 0.02 ? `<rect width="${STAGE_W}" height="${STAGE_H}" fill="#000" fill-opacity="${op}"/>` : ''}`;
    } else if (tr === 'wipe') {
      // Sweep incoming scene over outgoing scene with a gold divider instead of
      // <clipPath>, avoiding a resvg Rust panic (geom.rs) on clipped multi-layer props.
      const x = r1(STAGE_W * ease.inOutCubic(k));
      body = `${prev}<g transform="translate(${r1(x - STAGE_W)} 0)">${body}</g><rect x="${x - 10}" y="0" width="20" height="${STAGE_H}" fill="#f2b84b"/>`;
    } else if (tr === 'slide') {
      const off = r1(STAGE_W * ease.inOutCubic(k));
      body = `<g transform="translate(${-off} 0)">${prev}</g><g transform="translate(${r1(STAGE_W - off)} 0)">${body}</g>`;
    }
  }
  const caps = opts.captions !== false && cv.spec.captions.burnIn ? drawCaption(captionAt(tl, frame), frame, cv.spec.captions) : '';
  const defs = `<defs><radialGradient id="vig" cx="0.5" cy="0.5" r="0.75"><stop offset="0.55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="1"/></radialGradient></defs>`;
  const bg = mode === 'full' ? `<rect width="${STAGE_W}" height="${STAGE_H}" fill="#000"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${STAGE_W} ${STAGE_H}">${defs}${bg}<g>${body}</g>${caps}</svg>`;
}

/** Camera target lookup shared with the Standard (Three.js) backend. */
export function cameraTargetOf(cv: CompiledVideo, sceneIndex: number, id: string | undefined, t: number, D: number, floorY: number): CameraTarget | undefined {
  return targetOf(cv.scenes[sceneIndex]!, id, t, D, floorY);
}

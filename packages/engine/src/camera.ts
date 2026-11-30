import type { CameraPreset } from './schema.js';
import { clamp, ease, lerp, r1, STAGE_H, STAGE_W } from './util.js';

export interface CameraState {
  zoom: number;
  cx: number;
  cy: number;
}

export interface CameraTarget {
  /** Point of interest in stage space (e.g. a character's chest). */
  x: number;
  y: number;
  /** Head / top point, used by close-ups. */
  headY?: number;
}

const CENTER: CameraState = { zoom: 1, cx: STAGE_W / 2, cy: STAGE_H / 2 };

/**
 * Camera for a scene at progress p (0..1). Moves use eased curves; reaction close-ups
 * overshoot slightly (follow-through) and pushes start slowly (anticipation).
 */
export function cameraAt(preset: CameraPreset, p: number, target?: CameraTarget): CameraState {
  const t = clamp(p);
  const tx = target?.x ?? CENTER.cx;
  const ty = target?.y ?? CENTER.cy;
  const hy = target?.headY ?? ty - 180;
  switch (preset) {
    case 'static':
      return CENTER;
    case 'establishing':
      return { zoom: lerp(1.0, 1.06, ease.inOutSine(t)), cx: lerp(510, 570, ease.inOutSine(t)), cy: CENTER.cy };
    case 'parallax_drift':
      return { zoom: 1.1, cx: lerp(440, 640, ease.inOutSine(t)), cy: CENTER.cy + 20 };
    case 'medium': {
      const k = ease.outCubic(clamp(t / 0.3));
      return { zoom: lerp(1.3, 1.45, k), cx: lerp(CENTER.cx, tx, 0.85), cy: lerp(CENTER.cy, ty, 0.85) };
    }
    case 'closeup':
      return { zoom: 2.1, cx: tx, cy: hy + 60 };
    case 'push_in': {
      const k = ease.inOutCubic(t);
      return { zoom: lerp(1.0, 1.42, k), cx: lerp(CENTER.cx, tx, 0.75 * k), cy: lerp(CENTER.cy, ty, 0.75 * k) };
    }
    case 'pull_back': {
      const k = ease.inOutCubic(t);
      return { zoom: lerp(1.75, 1.0, k), cx: lerp(tx, CENTER.cx, k), cy: lerp(ty, CENTER.cy, k) };
    }
    case 'track_horizontal':
      return { zoom: 1.3, cx: target ? tx : lerp(380, 700, ease.inOutSine(t)), cy: target ? lerp(CENTER.cy, ty, 0.6) : CENTER.cy + 60 };
    case 'track_vertical': {
      const k = ease.inOutSine(t);
      return { zoom: 1.4, cx: lerp(CENTER.cx, tx, 0.7), cy: lerp(560, ty, k) };
    }
    case 'object_focus': {
      const k = ease.inOutCubic(clamp(t / 0.45));
      return { zoom: lerp(1.15, 1.6, k), cx: lerp(CENTER.cx, tx, 0.85 * k), cy: lerp(CENTER.cy, ty, 0.85 * k) };
    }
    case 'reaction_closeup': {
      const k = ease.outBack(clamp(t / 0.22));
      return { zoom: lerp(1.15, 2.15, k), cx: lerp(CENTER.cx, tx, clamp(k)), cy: lerp(CENTER.cy, hy + 70, clamp(k)) };
    }
  }
}

/** Keep the view inside the drawn overscan (±500 px horizontally). */
export function clampCamera(c: CameraState): CameraState {
  const zoom = clamp(c.zoom, 1, 3);
  const halfW = STAGE_W / 2 / zoom;
  const halfH = STAGE_H / 2 / zoom;
  return {
    zoom,
    cx: clamp(c.cx, -480 + halfW, STAGE_W + 480 - halfW),
    cy: clamp(c.cy, -380 + halfH, STAGE_H + 300 - halfH),
  };
}

/**
 * SVG transform for a layer at `depth` (0 far … 1 floor plane). Far layers zoom and
 * pan less than near ones, which produces parallax from any camera move.
 */
export function layerTransform(c: CameraState, depth: number): string {
  const d = clamp(depth);
  const z = 1 + (c.zoom - 1) * (0.3 + 0.7 * d);
  const f = 0.12 + 0.88 * d;
  const cx = STAGE_W / 2 + (c.cx - STAGE_W / 2) * f;
  const cy = STAGE_H / 2 + (c.cy - STAGE_H / 2) * f;
  return `translate(${r1(STAGE_W / 2)} ${r1(STAGE_H / 2)}) scale(${(Math.round(z * 10000) / 10000)}) translate(${r1(-cx)} ${r1(-cy)})`;
}

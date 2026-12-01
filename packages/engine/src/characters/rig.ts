import { bump, clamp, deg, ease, hash32, lerp, r1, shade } from '../util.js';

/**
 * Procedural SVG character rig (original design, license "original").
 * Origin = midpoint between the feet on the ground; units = stage pixels at scale 1
 * (1080×1920 stage). Every pose is a pure function of (action, local time).
 */

export type HairStyle = 'short' | 'side_part' | 'curly' | 'long' | 'bun' | 'ponytail' | 'bald' | 'buzz';
export type Outfit = 'shirt' | 'suit' | 'labcoat' | 'dress' | 'overalls' | 'explorer' | 'vest' | 'sweater';
export type Accessory =
  | 'glasses' | 'round_glasses' | 'tie' | 'bowtie' | 'hat_top' | 'hat_flat_cap' | 'hat_explorer' | 'hat_hard'
  | 'beard' | 'mustache' | 'earrings' | 'badge' | 'scarf';

export interface CharacterLook {
  skin: string;
  hair: { style: HairStyle; color: string };
  outfit: { type: Outfit; top: string; bottom: string; accent: string; shoes: string };
  accessories: Accessory[];
  /** 0.85–1.15 */
  height: number;
  build: 'slim' | 'regular' | 'broad';
  eyeColor: string;
}

export const ACTIONS = [
  'idle', 'walk', 'run', 'sit', 'stand_up', 'point', 'think', 'look_left', 'look_right', 'look_up', 'nod', 'shake_head',
  'explain', 'talk', 'wave', 'surprise', 'celebrate', 'fear', 'hold', 'read', 'write', 'type', 'pick_up', 'shrug',
] as const;
export type Action = (typeof ACTIONS)[number];

export const EXPRESSIONS = ['neutral', 'happy', 'surprised', 'concerned', 'fear', 'confused', 'thinking', 'sad', 'determined', 'excited'] as const;
export type Expression = (typeof EXPRESSIONS)[number];

/** Actions that need something to interact with. */
export const ACTION_REQUIRES: Partial<Record<Action, 'seat' | 'prop' | 'desk'>> = { sit: 'seat', write: 'desk', type: 'desk' };

export interface Pose {
  bodyY: number; // vertical offset (+ = down)
  lean: number; // torso rotation, degrees (+ = forward)
  hipF: number; kneeF: number; hipB: number; kneeB: number;
  shF: number; elF: number; shB: number; elB: number;
  headTilt: number; // degrees
  headTurn: number; // -1 (look back) .. 1 (look forward)
  gazeX: number; gazeY: number; // -1..1
  mouthOpen: number; // 0..1 talking overlay
  jitterX: number;
}

const BASE: Pose = {
  bodyY: 0, lean: 0, hipF: 0, kneeF: 0, hipB: 0, kneeB: 0, shF: 6, elF: 10, shB: -6, elB: 10,
  headTilt: 0, headTurn: 0, gazeX: 0.2, gazeY: 0, mouthOpen: 0, jitterX: 0,
};

const TAU = Math.PI * 2;
const ramp = (t: number, dur = 0.35) => ease.inOutCubic(clamp(t / dur));

/**
 * Pose for one action. `t` = seconds since the action began, `p` = 0..1 progress,
 * `dur` = action length in seconds.
 */
export function actionPose(action: Action, t: number, p: number, dur: number): Pose {
  const breathe = Math.sin((TAU * t) / 3.2);
  const idle: Pose = { ...BASE, bodyY: breathe * 2.5, shF: 6 + breathe * 2, shB: -6 - breathe * 2, headTilt: Math.sin((TAU * t) / 5.1) * 1.5 };
  switch (action) {
    case 'idle':
      return idle;
    case 'walk':
    case 'run': {
      const run = action === 'run';
      const period = run ? 0.5 : 0.92;
      const ph = (TAU * t) / period;
      const s = Math.sin(ph);
      const amp = run ? 38 : 24;
      // fade the cycle in/out at the ends so starts and stops don't pop
      const k = Math.min(ramp(t, 0.25), ramp(dur - t, 0.25));
      return {
        ...idle,
        bodyY: -Math.abs(Math.sin(ph)) * (run ? 14 : 7) * k,
        lean: (run ? 12 : 3) * k,
        hipF: amp * s * k,
        hipB: -amp * s * k,
        kneeF: -(run ? 70 : 32) * Math.max(0, -Math.cos(ph)) * k - 4,
        kneeB: -(run ? 70 : 32) * Math.max(0, Math.cos(ph)) * k - 4,
        shF: -(run ? 45 : 22) * s * k + 6,
        shB: (run ? 45 : 22) * s * k - 6,
        elF: run ? 85 : 18,
        elB: run ? 85 : 18,
        gazeX: 0.5,
      };
    }
    case 'sit': {
      const k = ease.inOutCubic(clamp(t / 0.5));
      return { ...idle, bodyY: 150 * k, hipF: 88 * k, hipB: 84 * k, kneeF: -88 * k, kneeB: -84 * k, shF: lerp(6, 25, k), elF: lerp(10, 50, k), lean: -4 * k };
    }
    case 'stand_up': {
      const k = 1 - ease.inOutCubic(clamp(t / 0.6));
      return { ...idle, bodyY: 150 * k, hipF: 88 * k, hipB: 84 * k, kneeF: -88 * k, kneeB: -84 * k, lean: 18 * bump(t, 0, 0.6) };
    }
    case 'point': {
      const k = ease.outBack(clamp((t - 0.08) / 0.35));
      const antic = bump(t, 0, 0.12) * -12;
      return { ...idle, shF: lerp(6, 100, k) + antic, elF: lerp(10, 2, k), lean: -3 * k, gazeX: 0.9, headTilt: -3 * k };
    }
    case 'think': {
      const k = ramp(t, 0.4);
      return { ...idle, shF: lerp(6, 96, k), elF: lerp(10, 166, k), shB: lerp(-6, 34, k), elB: lerp(10, 98, k), headTilt: 7 * k + Math.sin(TAU * t / 2.5) * 1.5 * k, gazeX: lerp(0.2, 0.5, k), gazeY: -0.7 * k };
    }
    case 'look_left':
    case 'look_right':
    case 'look_up': {
      const k = ramp(t, 0.3);
      if (action === 'look_up') return { ...idle, headTilt: -10 * k, gazeY: -0.9 * k };
      const dir = action === 'look_right' ? 1 : -1; // in character space (+ = forward)
      return { ...idle, headTurn: dir * k, gazeX: dir * k };
    }
    case 'nod':
      return { ...idle, headTilt: Math.sin((TAU * t) / 0.55) * 8 * Math.min(1, (dur - t) * 3) };
    case 'shake_head':
      return { ...idle, headTurn: Math.sin((TAU * t) / 0.6) * 0.7, gazeX: Math.sin((TAU * t) / 0.6) * 0.7 };
    case 'explain':
    case 'talk': {
      const talk = 0.5 + 0.5 * Math.sin(TAU * t * 3.7) * Math.sin(TAU * t * 1.3 + 1);
      if (action === 'talk') return { ...idle, mouthOpen: clamp(talk), headTilt: Math.sin(TAU * t / 1.7) * 2.5 };
      const k = ramp(t, 0.3);
      return {
        ...idle,
        shF: lerp(6, 38 + 14 * Math.sin((TAU * t) / 1.3), k),
        elF: lerp(10, 65 + 10 * Math.sin((TAU * t) / 0.9), k),
        shB: lerp(-6, 26 + 12 * Math.sin((TAU * t) / 1.3 + Math.PI), k),
        elB: lerp(10, 55, k),
        mouthOpen: clamp(talk),
        headTilt: Math.sin(TAU * t / 1.7) * 3,
        gazeX: 0.8,
      };
    }
    case 'wave': {
      const k = ramp(t, 0.3);
      return { ...idle, shF: lerp(6, 155, k), elF: lerp(10, 25 + 28 * Math.sin((TAU * t) / 0.45), k), gazeX: 1 };
    }
    case 'surprise': {
      const hop = bump(t, 0, 0.32);
      const k = ease.outBack(clamp(t / 0.25));
      return { ...idle, bodyY: -26 * hop, lean: -9 * k, shF: lerp(6, 125, k), elF: lerp(10, 45, k), shB: lerp(-6, 118, k), elB: lerp(10, 50, k), gazeX: 1, headTilt: -5 * k };
    }
    case 'celebrate': {
      const k = ramp(t, 0.25);
      const b = Math.abs(Math.sin((TAU * t) / 0.7));
      return { ...idle, bodyY: -18 * b * k, shF: lerp(6, 165, k), elF: 15, shB: lerp(-6, 160, k), elB: 15, headTilt: -6 * k };
    }
    case 'fear': {
      const k = ramp(t, 0.25);
      return { ...idle, lean: -10 * k, shF: lerp(6, 75, k), elF: lerp(10, 110, k), shB: lerp(-6, 65, k), elB: lerp(10, 115, k), jitterX: Math.sin(t * 61) * 2.2 * k, bodyY: 10 * k };
    }
    case 'hold':
    case 'read': {
      const k = ramp(t, 0.35);
      return { ...idle, shF: lerp(6, action === 'read' ? 55 : 40, k), elF: lerp(10, action === 'read' ? 80 : 70, k), shB: lerp(-6, action === 'read' ? 45 : 0, k), elB: lerp(10, action === 'read' ? 85 : 10, k), headTilt: (action === 'read' ? 10 : 2) * k, gazeY: (action === 'read' ? 0.6 : 0) * k, gazeX: 0.6 };
    }
    case 'write': {
      const k = ramp(t, 0.35);
      const scrib = Math.sin(TAU * t * 2.6) * 6 * k;
      return { ...idle, lean: 12 * k, shF: lerp(6, 62, k) + scrib, elF: lerp(10, 58, k) - scrib, shB: lerp(-6, 40, k), elB: lerp(10, 70, k), headTilt: 14 * k, gazeY: 0.85 * k, gazeX: 0.5 };
    }
    case 'type': {
      const k = ramp(t, 0.35);
      const tap = Math.sin(TAU * t * 5) * 4 * k;
      return { ...idle, lean: 6 * k, shF: lerp(6, 58, k) + tap, elF: lerp(10, 62, k), shB: lerp(-6, 52, k) - tap, elB: lerp(10, 66, k), headTilt: 6 * k, gazeY: 0.3 * k, gazeX: 0.7 };
    }
    case 'pick_up': {
      const down = bump(t, 0, Math.min(1.2, dur));
      return { ...idle, lean: 34 * down, bodyY: 34 * down, kneeF: -30 * down, kneeB: -30 * down, hipF: 18 * down, hipB: 18 * down, shF: lerp(40, 10, 1 - down) + 30 * down, elF: lerp(70, 10, down), gazeY: 0.8 * down };
    }
    case 'shrug': {
      const k = bump(t, 0, Math.max(0.6, Math.min(1.2, dur)));
      return { ...idle, shF: 30 + 20 * k, elF: 95 * k + 10, shB: 20 + 20 * k, elB: 95 * k + 10, headTilt: 8 * k, bodyY: -4 * k };
    }
  }
}

export function lerpPose(a: Pose, b: Pose, t: number): Pose {
  const out = { ...a };
  for (const k of Object.keys(a) as (keyof Pose)[]) out[k] = lerp(a[k], b[k], t);
  return out;
}

// ---------------------------------------------------------------------------
// Faces
// ---------------------------------------------------------------------------
interface Face {
  browRaise: number; // px up
  browTilt: number; // deg; + = inner ends up (worried)
  browAsym: number; // px: raise of the far brow relative to near
  eyeOpen: number; // 0..1.4
  pupil: number; // radius px
  mouth: 'smile' | 'grin' | 'o' | 'flat' | 'frown' | 'wavy' | 'side' | 'smirk' | 'open_smile';
}

const FACES: Record<Expression, Face> = {
  neutral: { browRaise: 0, browTilt: 0, browAsym: 0, eyeOpen: 1, pupil: 7, mouth: 'smile' },
  happy: { browRaise: 5, browTilt: -4, browAsym: 0, eyeOpen: 0.85, pupil: 7, mouth: 'grin' },
  excited: { browRaise: 10, browTilt: -6, browAsym: 0, eyeOpen: 1.15, pupil: 7.5, mouth: 'open_smile' },
  surprised: { browRaise: 16, browTilt: 0, browAsym: 0, eyeOpen: 1.35, pupil: 5, mouth: 'o' },
  concerned: { browRaise: 4, browTilt: 14, browAsym: 0, eyeOpen: 1, pupil: 7, mouth: 'flat' },
  fear: { browRaise: 12, browTilt: 18, browAsym: 0, eyeOpen: 1.3, pupil: 4.5, mouth: 'wavy' },
  confused: { browRaise: 6, browTilt: 0, browAsym: 12, eyeOpen: 1, pupil: 7, mouth: 'side' },
  thinking: { browRaise: 4, browTilt: -2, browAsym: 9, eyeOpen: 0.9, pupil: 7, mouth: 'smirk' },
  sad: { browRaise: 2, browTilt: 16, browAsym: 0, eyeOpen: 0.8, pupil: 7, mouth: 'frown' },
  determined: { browRaise: -3, browTilt: -14, browAsym: 0, eyeOpen: 0.9, pupil: 7, mouth: 'flat' },
};

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------
const OUT = '#1c1b29';
const L = { thigh: 150, shin: 140, upper: 118, fore: 108, hipY: -290, shoulderY: -488, headY: -600, headR: 90 };

function limb(x: number, y: number, a1: number, a2: number, l1: number, l2: number) {
  const kx = x + l1 * Math.sin(deg(a1));
  const ky = y + l1 * Math.cos(deg(a1));
  const ex = kx + l2 * Math.sin(deg(a1 + a2));
  const ey = ky + l2 * Math.cos(deg(a1 + a2));
  return { kx, ky, ex, ey };
}

function strokePath(pts: number[], color: string, w: number): string {
  const d = `M${r1(pts[0]!)} ${r1(pts[1]!)}` + pts.slice(2).reduce((s, v, i) => s + (i % 2 === 0 ? ` L${r1(v)}` : ` ${r1(v)}`), '');
  return `<path d="${d}" fill="none" stroke="${OUT}" stroke-width="${w + 9}" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<path d="${d}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

export interface CharacterFrameState {
  pose: Pose;
  expression: Expression;
  /** Time used for blinking (seconds since video start). */
  time: number;
  identity: string;
  /** Hand world position output (for held props). Filled by drawCharacter. */
}

export interface DrawnCharacter {
  svg: string;
  /** Front hand position in character-local units (before facing/scale). */
  hand: { x: number; y: number };
  headTop: number;
}

/** Deterministic blink: closes for ~0.13 s every 2.8–4.6 s depending on identity. */
export function blinkAmount(identity: string, time: number): number {
  const h = hash32(identity);
  const period = 2.8 + (h % 1800) / 1000;
  const offset = ((h >>> 8) % 1000) / 1000 * period;
  const ph = ((time + offset) % period) / period;
  const dur = 0.13 / period;
  return ph < dur ? Math.sin((ph / dur) * Math.PI) : 0;
}

function hairBack(look: CharacterLook, R: number): string {
  const c = look.hair.color;
  switch (look.hair.style) {
    case 'long':
      return `<path d="M${-R * 0.95} ${-R * 0.1} Q${-R * 1.15} ${R * 1.05} ${-R * 0.55} ${R * 1.25} L${R * 0.5} ${R * 1.25} Q${R * 1.05} ${R * 0.9} ${R * 0.9} ${-R * 0.1} Z" fill="${shade(c, -0.15)}" stroke="${OUT}" stroke-width="5"/>`;
    case 'ponytail':
      return `<path d="M${-R * 0.8} ${-R * 0.35} Q${-R * 1.55} ${R * 0.2} ${-R * 1.2} ${R * 1.0} Q${-R * 0.95} ${R * 0.4} ${-R * 0.6} ${R * 0.05} Z" fill="${shade(c, -0.1)}" stroke="${OUT}" stroke-width="5"/>`;
    case 'bun':
      return `<circle cx="${-R * 0.55}" cy="${-R * 0.85}" r="${R * 0.38}" fill="${c}" stroke="${OUT}" stroke-width="5"/>`;
    default:
      return '';
  }
}

function hairFront(look: CharacterLook, R: number): string {
  const c = look.hair.color;
  const s = `fill="${c}" stroke="${OUT}" stroke-width="5" stroke-linejoin="round"`;
  switch (look.hair.style) {
    case 'bald':
      return `<path d="M${-R * 0.98} ${-R * 0.05} Q${-R * 1.02} ${-R * 0.45} ${-R * 0.8} ${-R * 0.5} L${-R * 0.78} ${-R * 0.05} Z" ${s}/>`;
    case 'buzz':
      return `<path d="M${-R} ${-R * 0.1} A${R} ${R} 0 0 1 ${R} ${-R * 0.1} Q${R * 0.6} ${-R * 0.55} 0 ${-R * 0.62} Q${-R * 0.6} ${-R * 0.55} ${-R} ${-R * 0.1} Z" ${s} opacity="0.9"/>`;
    case 'curly': {
      let d = '';
      for (let i = 0; i < 9; i++) {
        const a = Math.PI + (i / 8) * Math.PI;
        d += `<circle cx="${r1(Math.cos(a) * R * 0.88)}" cy="${r1(Math.sin(a) * R * 0.88 - R * 0.05)}" r="${R * 0.3}" ${s}/>`;
      }
      return d;
    }
    case 'side_part':
      return `<path d="M${-R * 1.02} ${R * 0.05} Q${-R * 1.1} ${-R * 1.05} ${R * 0.05} ${-R * 1.04} Q${R * 1.05} ${-R * 1.0} ${R * 1.0} ${-R * 0.15} Q${R * 0.55} ${-R * 0.62} ${-R * 0.25} ${-R * 0.6} Q${-R * 0.7} ${-R * 0.45} ${-R * 0.78} ${R * 0.08} Z" ${s}/>`;
    case 'long':
    case 'ponytail':
    case 'bun':
      return `<path d="M${-R * 1.02} ${R * 0.15} Q${-R * 1.08} ${-R * 1.05} ${R * 0.1} ${-R * 1.02} Q${R * 1.08} ${-R * 0.95} ${R * 0.98} ${-R * 0.05} Q${R * 0.7} ${-R * 0.58} ${R * 0.1} ${-R * 0.62} Q${-R * 0.2} ${-R * 0.35} ${-R * 0.75} ${-R * 0.2} Z" ${s}/>`;
    case 'short':
    default:
      return `<path d="M${-R * 1.0} ${-R * 0.02} Q${-R * 1.04} ${-R * 1.0} ${R * 0.05} ${-R * 1.02} Q${R * 1.02} ${-R * 0.98} ${R * 0.98} ${-R * 0.12} Q${R * 0.62} ${-R * 0.5} ${R * 0.15} ${-R * 0.55} Q${-R * 0.4} ${-R * 0.58} ${-R * 0.72} ${-R * 0.02} Z" ${s}/>`;
  }
}

function hat(look: CharacterLook, R: number): string {
  const a = look.accessories;
  const s = `stroke="${OUT}" stroke-width="5" stroke-linejoin="round"`;
  if (a.includes('hat_top')) return `<rect x="${-R * 0.62}" y="${-R * 1.95}" width="${R * 1.24}" height="${R * 1.05}" rx="6" fill="#23202c" ${s}/><rect x="${-R * 0.62}" y="${-R * 1.12}" width="${R * 1.24}" height="${R * 0.18}" fill="#7a2230"/><ellipse cx="0" cy="${-R * 0.9}" rx="${R * 1.05}" ry="${R * 0.16}" fill="#23202c" ${s}/>`;
  if (a.includes('hat_flat_cap')) return `<path d="M${-R * 0.98} ${-R * 0.55} Q${-R * 0.9} ${-R * 1.2} ${R * 0.2} ${-R * 1.12} Q${R * 1.05} ${-R * 1.0} ${R * 1.45} ${-R * 0.58} Q${R * 0.4} ${-R * 0.5} ${-R * 0.98} ${-R * 0.55} Z" fill="${shade(look.outfit.top, -0.2)}" ${s}/>`;
  if (a.includes('hat_explorer')) return `<ellipse cx="0" cy="${-R * 0.72}" rx="${R * 1.35}" ry="${R * 0.24}" fill="#b89a62" ${s}/><path d="M${-R * 0.75} ${-R * 0.75} Q${-R * 0.8} ${-R * 1.5} 0 ${-R * 1.52} Q${R * 0.8} ${-R * 1.5} ${R * 0.75} ${-R * 0.75} Z" fill="#c9ab70" ${s}/><rect x="${-R * 0.76}" y="${-R * 0.95}" width="${R * 1.52}" height="${R * 0.16}" fill="#6b4e2a"/>`;
  if (a.includes('hat_hard')) return `<path d="M${-R * 1.05} ${-R * 0.6} Q${-R * 1.0} ${-R * 1.45} 0 ${-R * 1.45} Q${R * 1.0} ${-R * 1.45} ${R * 1.05} ${-R * 0.6} Z" fill="#f2c230" ${s}/><rect x="${-R * 1.25}" y="${-R * 0.68}" width="${R * 2.5}" height="${R * 0.16}" rx="6" fill="#e0ad1c" ${s}/>`;
  return '';
}

function mouthPath(kind: Face['mouth'], open: number, R: number): string {
  const y = R * 0.45;
  const st = `stroke="${OUT}" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"`;
  if (open > 0.08 && (kind === 'smile' || kind === 'flat' || kind === 'smirk' || kind === 'grin')) {
    const h = 6 + open * 20;
    return `<ellipse cx="${R * 0.12}" cy="${y}" rx="${R * 0.2}" ry="${h / 2}" fill="#5b1f2a" ${st}/>`;
  }
  switch (kind) {
    case 'smile':
      return `<path d="M${-R * 0.12} ${y - 2} Q${R * 0.12} ${y + 14} ${R * 0.36} ${y - 4}" fill="none" ${st}/>`;
    case 'grin':
      return `<path d="M${-R * 0.18} ${y - 6} Q${R * 0.12} ${y + 30} ${R * 0.42} ${y - 8} Z" fill="#5b1f2a" ${st}/><path d="M${-R * 0.1} ${y - 3} Q${R * 0.12} ${y + 2} ${R * 0.34} ${y - 4}" fill="none" stroke="#fff" stroke-width="5"/>`;
    case 'open_smile':
      return `<path d="M${-R * 0.2} ${y - 8} Q${R * 0.12} ${y + 40} ${R * 0.44} ${y - 10} Z" fill="#5b1f2a" ${st}/><ellipse cx="${R * 0.12}" cy="${y + 12}" rx="${R * 0.14}" ry="5" fill="#e0707f"/>`;
    case 'o':
      return `<ellipse cx="${R * 0.12}" cy="${y + 4}" rx="${R * 0.13}" ry="${R * 0.17}" fill="#5b1f2a" ${st}/>`;
    case 'flat':
      return `<path d="M${-R * 0.08} ${y + 2} L${R * 0.32} ${y + 2}" ${st}/>`;
    case 'frown':
      return `<path d="M${-R * 0.1} ${y + 10} Q${R * 0.12} ${y - 6} ${R * 0.34} ${y + 10}" fill="none" ${st}/>`;
    case 'wavy':
      return `<path d="M${-R * 0.12} ${y + 4} q${R * 0.08} -10 ${R * 0.16} 0 t${R * 0.16} 0 t${R * 0.16} 0" fill="none" ${st}/>`;
    case 'side':
      return `<path d="M${-R * 0.02} ${y + 6} Q${R * 0.16} ${y + 2} ${R * 0.36} ${y - 6}" fill="none" ${st}/>`;
    case 'smirk':
      return `<path d="M${R * 0.0} ${y + 4} Q${R * 0.2} ${y + 8} ${R * 0.36} ${y - 6}" fill="none" ${st}/>`;
  }
}

function face(look: CharacterLook, f: Face, pose: Pose, blink: number, R: number): string {
  const turn = pose.headTurn; // -1..1: features shift toward facing direction
  const fx = 22 + turn * 18; // feature centre offset (character faces +x)
  const eyeSep = 34 - Math.abs(turn) * 6;
  const eyeY = -R * 0.05;
  const open = Math.max(0.06, f.eyeOpen * (1 - blink));
  const gx = pose.gazeX * 4.5;
  const gy = pose.gazeY * 4;
  const eye = (cx: number, far: boolean) => {
    const ry = 15 * open;
    const rx = far ? 10.5 : 12.5;
    return `<ellipse cx="${r1(cx)}" cy="${r1(eyeY)}" rx="${rx}" ry="${r1(ry)}" fill="#fff" stroke="${OUT}" stroke-width="4"/>` +
      (open > 0.25 ? `<circle cx="${r1(cx + gx)}" cy="${r1(eyeY + gy)}" r="${r1(Math.min(f.pupil, ry))}" fill="${look.eyeColor}"/><circle cx="${r1(cx + gx + 2)}" cy="${r1(eyeY + gy - 3)}" r="2.2" fill="#fff"/>` : '');
  };
  const brow = (cx: number, inner: 1 | -1, extra: number) => {
    const by = eyeY - 30 - f.browRaise - extra;
    const tilt = f.browTilt * inner;
    return `<path d="M${r1(cx - 13)} ${r1(by + Math.sin(deg(tilt)) * 10)} L${r1(cx + 13)} ${r1(by - Math.sin(deg(tilt)) * 10)}" stroke="${shade(look.hair.color, -0.25)}" stroke-width="7" stroke-linecap="round"/>`;
  };
  const xNear = fx + eyeSep / 2 + 6;
  const xFar = fx - eyeSep / 2 - 6;
  let s = eye(xFar, true) + eye(xNear, false);
  // inner end of near brow is its left (toward the far eye)
  s += brow(xFar, 1, f.browAsym) + brow(xNear, -1, 0);
  s += `<path d="M${r1(fx + 6)} ${r1(R * 0.12)} q8 10 -2 14" fill="none" stroke="${shade(look.skin, -0.3)}" stroke-width="4" stroke-linecap="round"/>`;
  s += `<g transform="translate(${r1(fx - 22)} 0)">${mouthPath(f.mouth, pose.mouthOpen, R)}</g>`;
  s += `<ellipse cx="${r1(fx + eyeSep / 2 + 18)}" cy="${r1(R * 0.25)}" rx="11" ry="6" fill="#ff8a8a" fill-opacity="0.28"/>`;
  const a = look.accessories;
  if (a.includes('glasses') || a.includes('round_glasses')) {
    const round = a.includes('round_glasses');
    const g = (cx: number) => (round ? `<circle cx="${r1(cx)}" cy="${r1(eyeY)}" r="19" fill="#bfe3ff" fill-opacity="0.15" stroke="#2a2a35" stroke-width="5"/>` : `<rect x="${r1(cx - 19)}" y="${r1(eyeY - 15)}" width="38" height="30" rx="7" fill="#bfe3ff" fill-opacity="0.15" stroke="#2a2a35" stroke-width="5"/>`);
    s += g(xFar) + g(xNear) + `<path d="M${r1(xFar + 18)} ${r1(eyeY - 2)} L${r1(xNear - 18)} ${r1(eyeY - 2)}" stroke="#2a2a35" stroke-width="5"/>`;
  }
  if (a.includes('mustache')) s += `<path d="M${r1(fx - 16)} ${r1(R * 0.36)} q20 -14 30 0 q10 -14 30 0 q-14 12 -30 4 q-16 8 -30 -4 Z" fill="${shade(look.hair.color, -0.1)}" stroke="${OUT}" stroke-width="3"/>`;
  if (a.includes('beard')) s += `<path d="M${r1(-R * 0.75 + turn * 10)} ${r1(R * 0.1)} Q${r1(-R * 0.6)} ${r1(R * 1.05)} ${r1(fx)} ${r1(R * 1.02)} Q${r1(R * 0.9)} ${r1(R * 0.95)} ${r1(R * 0.92)} ${r1(R * 0.12)} Q${r1(fx + 20)} ${r1(R * 0.62)} ${r1(fx - 10)} ${r1(R * 0.6)} Q${r1(-R * 0.3)} ${r1(R * 0.6)} ${r1(-R * 0.75 + turn * 10)} ${r1(R * 0.1)} Z" fill="${look.hair.color}" stroke="${OUT}" stroke-width="4"/>`;
  return s;
}

function torso(look: CharacterLook, pose: Pose): string {
  const w = look.build === 'slim' ? 116 : look.build === 'broad' ? 160 : 136;
  const top = L.shoulderY - 12;
  const bot = L.hipY + 18;
  const o = look.outfit;
  const st = `stroke="${OUT}" stroke-width="6" stroke-linejoin="round"`;
  let s = '';
  const body = (fill: string, extraBottom = 0, flare = 0) =>
    `<path d="M${-w / 2 + 6} ${top + 10} Q${-w / 2} ${top} ${-w / 2 + 22} ${top - 4} L${w / 2 - 22} ${top - 4} Q${w / 2} ${top} ${w / 2 - 6} ${top + 10} L${w / 2 - 2 + flare} ${bot + extraBottom} Q0 ${bot + extraBottom + 10} ${-w / 2 + 2 - flare} ${bot + extraBottom} Z" fill="${fill}" ${st}/>`;
  switch (o.type) {
    case 'labcoat':
      s += body(o.top);
      s += body('#f4f6f8', 95, 12);
      s += `<path d="M0 ${top + 2} L-14 ${top + 70} M0 ${top + 2} L14 ${top + 70}" stroke="#c9cfd6" stroke-width="5"/>`;
      s += `<path d="M2 ${top + 70} L2 ${bot + 95}" stroke="#c9cfd6" stroke-width="4"/>`;
      s += `<rect x="${w / 2 - 44}" y="${top + 80}" width="28" height="22" rx="3" fill="none" stroke="#c9cfd6" stroke-width="4"/><path d="M${w / 2 - 38} ${top + 80} l0 -14" stroke="#3a7bd5" stroke-width="5"/>`;
      break;
    case 'suit':
      s += body(o.top);
      s += `<path d="M-22 ${top - 2} L0 ${top + 70} L22 ${top - 2} Z" fill="#f4f1ea" stroke="${OUT}" stroke-width="4"/>`;
      s += `<path d="M-24 ${top - 2} L-6 ${top + 96} L-34 ${top + 40} Z M24 ${top - 2} L6 ${top + 96} L34 ${top + 40} Z" fill="${shade(o.top, -0.18)}" stroke="${OUT}" stroke-width="4"/>`;
      s += `<circle cx="0" cy="${top + 120}" r="5" fill="${shade(o.top, -0.4)}"/><circle cx="0" cy="${top + 150}" r="5" fill="${shade(o.top, -0.4)}"/>`;
      break;
    case 'vest':
      s += body('#f1ede4');
      s += `<path d="M${-w / 2 + 8} ${top + 18} L-8 ${top + 50} L-6 ${bot - 6} L${-w / 2 + 4} ${bot} Z M${w / 2 - 8} ${top + 18} L8 ${top + 50} L6 ${bot - 6} L${w / 2 - 4} ${bot} Z" fill="${o.top}" stroke="${OUT}" stroke-width="4"/>`;
      s += `<path d="M14 ${top + 70} q14 10 0 22" fill="none" stroke="#c9a23a" stroke-width="3"/>`;
      break;
    case 'overalls':
      s += body(o.top);
      s += `<path d="M-38 ${top + 60} L38 ${top + 60} L${w / 2 - 4} ${bot} L${-w / 2 + 4} ${bot} Z" fill="${o.bottom}" stroke="${OUT}" stroke-width="5"/>`;
      s += `<path d="M-34 ${top + 62} L-44 ${top} M34 ${top + 62} L44 ${top}" stroke="${o.bottom}" stroke-width="14"/><circle cx="-34" cy="${top + 64}" r="5" fill="#d8c27a"/><circle cx="34" cy="${top + 64}" r="5" fill="#d8c27a"/>`;
      break;
    case 'explorer':
      s += body(o.top);
      s += `<rect x="${-w / 2 + 16}" y="${top + 40}" width="34" height="30" rx="4" fill="${shade(o.top, -0.12)}" stroke="${OUT}" stroke-width="3"/><rect x="${w / 2 - 50}" y="${top + 40}" width="34" height="30" rx="4" fill="${shade(o.top, -0.12)}" stroke="${OUT}" stroke-width="3"/>`;
      s += `<path d="M${-w / 2 + 6} ${top + 10} L${w / 2 - 20} ${bot - 10}" stroke="#6b4e2a" stroke-width="9"/>`;
      break;
    case 'dress':
      s += body(o.top, 70, 30);
      s += `<path d="M${-w / 2 + 4} ${bot - 30} Q0 ${bot - 18} ${w / 2 - 4} ${bot - 30}" fill="none" stroke="${o.accent}" stroke-width="8"/>`;
      break;
    case 'sweater':
      s += body(o.top);
      s += `<path d="M-30 ${top - 2} Q0 ${top + 26} 30 ${top - 2}" fill="none" stroke="${shade(o.top, -0.2)}" stroke-width="8"/>`;
      s += `<path d="M${-w / 2 + 6} ${bot - 8} L${w / 2 - 6} ${bot - 8}" stroke="${shade(o.top, -0.2)}" stroke-width="8"/>`;
      break;
    case 'shirt':
    default:
      s += body(o.top);
      s += `<path d="M-20 ${top - 3} L0 ${top + 22} L20 ${top - 3}" fill="none" stroke="${shade(o.top, -0.25)}" stroke-width="5"/>`;
      s += `<path d="M0 ${top + 24} L0 ${bot - 6}" stroke="${shade(o.top, -0.15)}" stroke-width="3"/>`;
  }
  const a = look.accessories;
  if (a.includes('tie')) s += `<path d="M-9 ${top + 4} L9 ${top + 4} L6 ${top + 18} L13 ${top + 98} L0 ${top + 116} L-13 ${top + 98} L-6 ${top + 18} Z" fill="${o.accent}" stroke="${OUT}" stroke-width="3.5"/>`;
  if (a.includes('bowtie')) s += `<path d="M0 ${top + 8} L-26 ${top - 6} L-26 ${top + 22} Z M0 ${top + 8} L26 ${top - 6} L26 ${top + 22} Z" fill="${o.accent}" stroke="${OUT}" stroke-width="3.5"/><circle cx="0" cy="${top + 8}" r="6" fill="${shade(o.accent, -0.2)}" stroke="${OUT}" stroke-width="3"/>`;
  if (a.includes('scarf')) s += `<path d="M-44 ${top - 4} Q0 ${top + 22} 44 ${top - 4} L40 ${top + 14} Q0 ${top + 40} -40 ${top + 14} Z M20 ${top + 18} L30 ${top + 90} L48 ${top + 86} L36 ${top + 14} Z" fill="${o.accent}" stroke="${OUT}" stroke-width="4"/>`;
  if (a.includes('badge')) s += `<rect x="${w / 2 - 48}" y="${top + 44}" width="26" height="34" rx="4" fill="#fff" stroke="${OUT}" stroke-width="3"/><rect x="${w / 2 - 44}" y="${top + 50}" width="18" height="6" fill="${o.accent}"/>`;
  void pose;
  return s;
}

/**
 * Draw a character in local space (facing +x). Caller applies translate/scale/flip.
 */
export function drawCharacter(look: CharacterLook, st: CharacterFrameState): DrawnCharacter {
  const p = st.pose;
  const f = FACES[st.expression];
  const blink = blinkAmount(st.identity, st.time);
  const R = L.headR;
  const skin = look.skin;
  const o = look.outfit;
  const sleeve = o.type === 'labcoat' ? '#f4f6f8' : o.type === 'vest' ? '#f1ede4' : o.type === 'dress' ? o.top : o.top;
  const legColor = o.type === 'dress' ? skin : o.bottom;
  const hipW = look.build === 'broad' ? 38 : 30;

  // Legs (from hips; the body offset moves the hips, feet stay planted unless walking/hopping)
  const hy = L.hipY + p.bodyY;
  const legB = limb(-hipW + 6, hy, p.hipB, p.kneeB, L.thigh, L.shin);
  const legF = limb(hipW - 6, hy, p.hipF, p.kneeF, L.thigh, L.shin);
  const shoe = (x: number, y: number, a: number, c: string) =>
    `<g transform="translate(${r1(x)} ${r1(y)}) rotate(${r1(a)})"><path d="M-14 -8 Q-16 14 4 14 L40 14 Q46 4 34 -2 Q20 -10 -14 -8 Z" fill="${c}" stroke="${OUT}" stroke-width="5"/></g>`;

  // Upper body pivots at the hip centre by `lean`.
  const lean = p.lean;
  const shY = L.shoulderY + p.bodyY;
  const shoulderPt = (x: number) => {
    const dx = x;
    const dy = shY - hy;
    const a = deg(lean);
    return { x: dx * Math.cos(a) - dy * Math.sin(a) + p.jitterX, y: hy + dx * Math.sin(a) + dy * Math.cos(a) };
  };
  const sw = look.build === 'slim' ? 54 : look.build === 'broad' ? 74 : 64;
  const sB = shoulderPt(-sw + 18);
  const sF = shoulderPt(sw - 18);
  const armB = limb(sB.x, sB.y, p.shB + lean, p.elB, L.upper, L.fore);
  const armF = limb(sF.x, sF.y, p.shF + lean, p.elF, L.upper, L.fore);

  let svg = '';
  // shadow
  svg += `<ellipse cx="0" cy="6" rx="${r1(92 - Math.max(0, -p.bodyY) * 0.6)}" ry="16" fill="#000" fill-opacity="0.18"/>`;
  // back arm
  svg += strokePath([sB.x, sB.y, armB.kx, armB.ky, armB.ex, armB.ey], shade(sleeve, -0.18), 34);
  svg += `<circle cx="${r1(armB.ex)}" cy="${r1(armB.ey)}" r="18" fill="${shade(skin, -0.12)}" stroke="${OUT}" stroke-width="5"/>`;
  // legs
  svg += strokePath([-hipW + 6, hy, legB.kx, legB.ky, legB.ex, legB.ey], shade(legColor, -0.18), 44);
  svg += shoe(legB.ex, legB.ey, p.hipB + p.kneeB, shade(o.shoes, -0.2));
  svg += strokePath([hipW - 6, hy, legF.kx, legF.ky, legF.ex, legF.ey], legColor, 44);
  svg += shoe(legF.ex, legF.ey, p.hipF + p.kneeF, o.shoes);
  // torso + head, rotated about the hip centre
  const headY = L.headY + p.bodyY;
  let upper = torso(look, p);
  upper += `<rect x="-18" y="${L.shoulderY - 40}" width="36" height="40" rx="10" fill="${shade(skin, -0.1)}" stroke="${OUT}" stroke-width="5"/>`;
  const head =
    hairBack(look, R) +
    `<ellipse cx="${r1(-R * 0.82 - p.headTurn * 10)}" cy="${R * 0.05}" rx="16" ry="22" fill="${skin}" stroke="${OUT}" stroke-width="5"/>` +
    `<circle cx="0" cy="0" r="${R}" fill="${skin}" stroke="${OUT}" stroke-width="6"/>` +
    (look.accessories.includes('earrings') ? `<circle cx="${r1(-R * 0.82 - p.headTurn * 10)}" cy="${R * 0.32}" r="6" fill="#f2c230" stroke="${OUT}" stroke-width="2"/>` : '') +
    face(look, f, p, blink, R) +
    hairFront(look, R) +
    hat(look, R);
  upper += `<g transform="translate(${r1(p.headTurn * 4)} ${r1(headY - p.bodyY)}) rotate(${r1(p.headTilt)} 0 ${R * 0.8})">${head}</g>`;
  svg += `<g transform="translate(${r1(p.jitterX)} ${r1(p.bodyY)}) rotate(${r1(lean)} 0 ${r1(L.hipY)})">${upper}</g>`;
  // front arm last
  svg += strokePath([sF.x, sF.y, armF.kx, armF.ky, armF.ex, armF.ey], sleeve, 36);
  svg += `<circle cx="${r1(armF.ex)}" cy="${r1(armF.ey)}" r="19" fill="${skin}" stroke="${OUT}" stroke-width="5"/>`;

  const scale = look.height;
  return {
    svg: scale === 1 ? svg : `<g transform="scale(${scale})">${svg}</g>`,
    hand: { x: armF.ex * scale, y: armF.ey * scale },
    headTop: (headY - R * 1.1) * scale,
  };
}

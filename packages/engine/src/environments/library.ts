import { r1, rand, shade, STAGE_H, STAGE_W } from '../util.js';

/**
 * Procedural layered environments (original, license "original"). Each returns
 * parallax layers drawn in stage space (1080×1920) with overscan so camera moves
 * never reveal edges. depth: 0 = infinitely far (moves least), 1 = the floor plane
 * the characters stand on.
 */
export interface EnvLayer {
  depth: number;
  svg: string;
}

export interface EnvironmentDef {
  key: string;
  title: string;
  tags: string[];
  periods: ('ancient' | '1800s' | '1900s' | '1930s' | '1950s' | 'modern' | 'any' | 'future')[];
  floorY: number;
  defaultLighting: LightingKey;
  /** Where props like windows/blackboards look natural (stage y of wall centre). */
  wallY: number;
  layers(t: number): EnvLayer[];
}

export type LightingKey = 'day' | 'warm' | 'night' | 'dramatic' | 'cool';
export const LIGHTING: Record<LightingKey, { tint: string; opacity: number; vignette: number }> = {
  day: { tint: '#ffffff', opacity: 0, vignette: 0.18 },
  warm: { tint: '#ffb347', opacity: 0.1, vignette: 0.28 },
  night: { tint: '#1b2a5a', opacity: 0.3, vignette: 0.45 },
  dramatic: { tint: '#2a1030', opacity: 0.16, vignette: 0.55 },
  cool: { tint: '#5ab0ff', opacity: 0.08, vignette: 0.25 },
};

const X0 = -500;
const X1 = STAGE_W + 500;
const W = X1 - X0;
const O = '#1c1b29';

function floorBoards(y: number, c: string): string {
  let s = `<rect x="${X0}" y="${y}" width="${W}" height="${STAGE_H - y + 400}" fill="${c}"/>`;
  for (let i = 0; i < 14; i++) s += `<path d="M${X0} ${y + 40 + i * i * 6} L${X1} ${y + 40 + i * i * 6}" stroke="${shade(c, -0.12)}" stroke-width="4"/>`;
  return s + `<rect x="${X0}" y="${y - 18}" width="${W}" height="22" fill="${shade(c, -0.3)}"/>`;
}

function sky(top: string, bottom: string, id: string): string {
  return `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient></defs><rect x="${X0}" y="-400" width="${W}" height="${STAGE_H + 800}" fill="url(#${id})"/>`;
}

function cloud(x: number, y: number, s: number, o = 0.95) {
  return `<g transform="translate(${r1(x)} ${r1(y)}) scale(${s})" opacity="${o}"><ellipse cx="0" cy="0" rx="90" ry="34" fill="#fff"/><ellipse cx="-50" cy="8" rx="60" ry="26" fill="#fff"/><ellipse cx="40" cy="-18" rx="56" ry="34" fill="#fff"/></g>`;
}

function shelf(x: number, y: number, seed: string): string {
  let s = `<rect x="${x}" y="${y}" width="300" height="420" fill="#6b4226" stroke="${O}" stroke-width="5"/>`;
  for (let r = 0; r < 4; r++) {
    const sy = y + 20 + r * 100;
    s += `<rect x="${x + 10}" y="${sy + 76}" width="280" height="12" fill="#4f2f1a"/>`;
    let bx = x + 16;
    for (let b = 0; b < 9 && bx < x + 270; b++) {
      const w = 18 + Math.round(rand(seed, r * 20 + b) * 16);
      const h = 54 + Math.round(rand(seed, r * 20 + b + 7) * 20);
      const cols = ['#a63d3d', '#3a6ea5', '#3f7d5a', '#c9a23a', '#7a5cd6', '#d9d2c3'];
      s += `<rect x="${bx}" y="${sy + 76 - h}" width="${w}" height="${h}" fill="${cols[(r * 3 + b) % cols.length]}" stroke="${O}" stroke-width="3"/>`;
      bx += w + 3;
    }
  }
  return s;
}

function building(x: number, w: number, h: number, base: number, c: string, seed: string, windows = true, lit = false): string {
  let s = `<rect x="${x}" y="${base - h}" width="${w}" height="${h}" fill="${c}" stroke="${O}" stroke-width="4"/>`;
  if (windows)
    for (let yy = base - h + 30; yy < base - 60; yy += 70)
      for (let xx = x + 20; xx < x + w - 40; xx += 56) {
        const on = lit && rand(seed, xx * 7 + yy) > 0.45;
        s += `<rect x="${xx}" y="${yy}" width="30" height="40" rx="3" fill="${on ? '#ffe39a' : shade(c, -0.3)}"/>`;
      }
  return s;
}

export const ENVIRONMENTS: EnvironmentDef[] = [
  {
    key: 'vintage_office', title: 'Vintage office', tags: ['office', 'study', 'indoor', 'vintage', 'history'], periods: ['1900s', '1930s', '1950s'], floorY: 1480, wallY: 900, defaultLighting: 'warm',
    layers: () => [
      { depth: 0.55, svg: `<rect x="${X0}" y="-400" width="${W}" height="2800" fill="#c9a679"/>` + Array.from({ length: 12 }, (_, i) => `<rect x="${X0 + i * 180}" y="-400" width="90" height="1900" fill="#c19c6e"/>`).join('') + `<rect x="${X0}" y="1110" width="${W}" height="380" fill="#6b4226"/>` + Array.from({ length: 14 }, (_, i) => `<rect x="${X0 + 20 + i * 150}" y="1140" width="120" height="300" rx="6" fill="none" stroke="#5a3620" stroke-width="7"/>`).join('') + `<rect x="${X0}" y="1095" width="${W}" height="22" fill="#4f2f1a"/>` },
      { depth: 0.62, svg: `<g transform="translate(140 470)"><rect x="-150" y="0" width="300" height="360" rx="8" fill="#e9dfc9" stroke="${O}" stroke-width="5"/><rect x="-132" y="18" width="264" height="324" fill="#9fc9e2"/><ellipse cx="-30" cy="140" rx="70" ry="22" fill="#fff" fill-opacity="0.9"/>` + Array.from({ length: 9 }, (_, i) => `<rect x="-132" y="${18 + i * 36}" width="264" height="14" fill="#d8c8a6" fill-opacity="0.85"/>`).join('') + `</g>` + shelf(660, 680, 'office') + `<g transform="translate(470 560)"><rect x="-70" y="-90" width="140" height="180" rx="4" fill="#c9a23a" stroke="${O}" stroke-width="5"/><rect x="-54" y="-74" width="108" height="148" fill="#7a9a6a"/><circle cx="0" cy="-10" r="26" fill="#e9d6b0"/></g>` },
      { depth: 1, svg: floorBoards(1480, '#7a4d2c') },
    ],
  },
  {
    key: 'laboratory', title: 'Laboratory', tags: ['lab', 'science', 'indoor', 'research'], periods: ['1950s', 'modern'], floorY: 1480, wallY: 860, defaultLighting: 'cool',
    layers: (t) => [
      { depth: 0.55, svg: `<rect x="${X0}" y="-400" width="${W}" height="2800" fill="#dfe9ee"/>` + Array.from({ length: 16 }, (_, i) => `<path d="M${X0 + i * 130} 300 L${X0 + i * 130} 1480" stroke="#cbd8df" stroke-width="4"/>`).join('') + Array.from({ length: 9 }, (_, i) => `<path d="M${X0} ${300 + i * 130} L${X1} ${300 + i * 130}" stroke="#cbd8df" stroke-width="4"/>`).join('') },
      {
        depth: 0.62,
        svg: `<g transform="translate(250 520)"><rect x="-230" y="0" width="460" height="300" rx="10" fill="#f8fbfc" stroke="${O}" stroke-width="5"/><path d="M-190 220 Q-110 60 -30 160 T130 80 T200 50" fill="none" stroke="#3a7bd5" stroke-width="8"/><circle cx="-110" cy="100" r="10" fill="#e0566b"/><text x="-190" y="50" font-family="Poppins" font-weight="800" font-size="34" fill="#3a3f4c">E = ?</text></g>` +
          `<g transform="translate(790 640)"><rect x="-170" y="0" width="340" height="16" fill="#8aa0ad" stroke="${O}" stroke-width="4"/><rect x="-170" y="140" width="340" height="16" fill="#8aa0ad" stroke="${O}" stroke-width="4"/>` +
          [-120, -60, 0, 60, 120].map((x, i) => `<path d="M${x - 14} ${-70 + (i % 2) * 10} L${x + 14} ${-70 + (i % 2) * 10} L${x + 14} -30 L${x + 30} 0 L${x - 30} 0 L${x - 14} -30 Z" fill="#eaf6fb" stroke="${O}" stroke-width="4"/><rect x="${x - 26}" y="-16" width="52" height="14" fill="${['#59c97a', '#4fb3e8', '#9b6be0', '#f2b84b', '#e0566b'][i]}"/>`).join('') +
          [-110, -30, 50, 130].map((x, i) => `<rect x="${x - 24}" y="${80 - i * 6}" width="48" height="${60 + i * 6}" rx="8" fill="#eaf6fb" stroke="${O}" stroke-width="4"/>`).join('') + `</g>` +
          `<g transform="translate(-60 300)"><rect x="-60" y="0" width="120" height="16" fill="#cfd8dd"/><circle cx="0" cy="40" r="${r1(28 + Math.sin(t * 2) * 1)}" fill="#fff8d0" fill-opacity="0.9"/></g>`,
      },
      { depth: 0.9, svg: `<rect x="${X0}" y="1250" width="${W}" height="40" fill="#d0dbe1" stroke="${O}" stroke-width="4"/><rect x="${X0}" y="1290" width="${W}" height="190" fill="#b8c7cf"/>` + Array.from({ length: 10 }, (_, i) => `<rect x="${X0 + 40 + i * 200}" y="1310" width="160" height="150" rx="6" fill="#aebdc6" stroke="#93a5af" stroke-width="5"/>`).join('') },
      { depth: 1, svg: `<rect x="${X0}" y="1480" width="${W}" height="900" fill="#9eb0ba"/>` + Array.from({ length: 12 }, (_, i) => `<path d="M${X0 + i * 200} 1480 L${X0 + i * 200 - 300} 2300" stroke="#90a3ad" stroke-width="4"/>`).join('') },
    ],
  },
  {
    key: 'historical_street', title: 'Historical street', tags: ['street', 'town', 'outdoor', 'history', 'victorian', 'city'], periods: ['1800s', '1900s', '1930s'], floorY: 1520, wallY: 900, defaultLighting: 'warm',
    layers: (t) => [
      { depth: 0.1, svg: sky('#f6c58f', '#f9e6c4', 'hsky') + cloud(200 + t * 6, 300, 1.2) + cloud(900 + t * 4, 220, 0.9) },
      { depth: 0.4, svg: [0, 1, 2, 3, 4, 5, 6].map((i) => building(X0 + i * 290, 260, 700 + (i % 3) * 120, 1300, ['#9a8f86', '#a89a8a', '#8f8378'][i % 3]!, `hb${i}`, true)).join('') },
      { depth: 0.75, svg: [0, 1, 2, 3, 4].map((i) => building(X0 + 40 + i * 420, 380, 820 + (i % 2) * 140, 1520, ['#a8574a', '#8a4a3e', '#b0664f'][i % 3]!, `hs${i}`, true)).join('') + [0, 1, 2, 3, 4].map((i) => `<rect x="${X0 + 170 + i * 420}" y="1340" width="110" height="180" rx="4" fill="#3b2a20" stroke="${O}" stroke-width="4"/>`).join('') },
      { depth: 1, svg: `<rect x="${X0}" y="1520" width="${W}" height="900" fill="#8a8580"/>` + Array.from({ length: 70 }, (_, i) => `<ellipse cx="${X0 + (i % 14) * 140 + (Math.floor(i / 14) % 2) * 70}" cy="${1560 + Math.floor(i / 14) * 70}" rx="60" ry="22" fill="#9d9892" stroke="#77726d" stroke-width="3"/>`).join('') + [0, 1, 2].map((i) => `<g transform="translate(${-80 + i * 620} 1520)"><rect x="-8" y="-420" width="16" height="420" fill="#2b2b33"/><path d="M-30 -470 L30 -470 L22 -420 L-22 -420 Z" fill="#ffe39a" stroke="${O}" stroke-width="4"/></g>`).join('') },
    ],
  },
  {
    key: 'modern_city', title: 'Modern city', tags: ['city', 'urban', 'outdoor', 'modern', 'skyline'], periods: ['modern'], floorY: 1540, wallY: 900, defaultLighting: 'day',
    layers: (t) => [
      { depth: 0.08, svg: sky('#7cc4f2', '#d6eefb', 'csky') + cloud(100 + t * 8, 260, 1) + cloud(820 + t * 5, 360, 1.3) },
      { depth: 0.3, svg: Array.from({ length: 12 }, (_, i) => building(X0 + i * 175, 160, 500 + Math.round(rand('c1', i) * 600), 1300, '#9fb6cc', `c1${i}`, false)).join('') },
      { depth: 0.6, svg: Array.from({ length: 9 }, (_, i) => building(X0 + i * 240, 210, 600 + Math.round(rand('c2', i) * 500), 1450, ['#5f7f9f', '#6f8fa8', '#4f6f8f'][i % 3]!, `c2${i}`, true)).join('') },
      { depth: 1, svg: `<rect x="${X0}" y="1540" width="${W}" height="900" fill="#55595f"/><rect x="${X0}" y="1520" width="${W}" height="30" fill="#b8bcc2"/>` + Array.from({ length: 12 }, (_, i) => `<rect x="${X0 + i * 200}" y="1700" width="110" height="14" fill="#f2f2e8"/>`).join('') },
    ],
  },
  {
    key: 'simple_house', title: 'House interior', tags: ['house', 'home', 'indoor', 'living room', 'family'], periods: ['1950s', 'modern'], floorY: 1480, wallY: 860, defaultLighting: 'warm',
    layers: () => [
      { depth: 0.55, svg: `<rect x="${X0}" y="-400" width="${W}" height="2800" fill="#e8d9c0"/>` + Array.from({ length: 30 }, (_, i) => `<circle cx="${X0 + 40 + (i % 10) * 200}" cy="${200 + Math.floor(i / 10) * 300}" r="10" fill="#dcc8a8"/>`).join('') + `<rect x="${X0}" y="1380" width="${W}" height="100" fill="#cdb894"/>` },
      { depth: 0.65, svg: `<g transform="translate(300 520)"><rect x="-150" y="0" width="300" height="340" rx="8" fill="#fff" stroke="${O}" stroke-width="5"/><rect x="-132" y="18" width="264" height="304" fill="#a8dcf5"/><path d="M-132 260 Q-60 200 0 250 T132 230 L132 322 L-132 322 Z" fill="#7cc070"/><path d="M0 18 L0 322 M-132 170 L132 170" stroke="#fff" stroke-width="12"/><path d="M-170 -10 Q-150 200 -190 380 L-120 380 Q-150 200 -130 -10 Z" fill="#c4554d" stroke="${O}" stroke-width="4"/><path d="M170 -10 Q150 200 190 380 L120 380 Q150 200 130 -10 Z" fill="#c4554d" stroke="${O}" stroke-width="4"/></g>` + `<g transform="translate(800 1380)"><rect x="-210" y="-170" width="420" height="120" rx="30" fill="#5b7fa8" stroke="${O}" stroke-width="5"/><rect x="-240" y="-90" width="480" height="90" rx="26" fill="#6a8fb8" stroke="${O}" stroke-width="5"/><rect x="-200" y="-20" width="20" height="40" fill="#3b2a20"/><rect x="180" y="-20" width="20" height="40" fill="#3b2a20"/></g>` },
      { depth: 1, svg: floorBoards(1480, '#a8784e') },
    ],
  },
  {
    key: 'outdoor_landscape', title: 'Outdoor landscape', tags: ['outdoor', 'nature', 'landscape', 'hills', 'countryside'], periods: ['any'], floorY: 1520, wallY: 900, defaultLighting: 'day',
    layers: (t) => [
      { depth: 0.05, svg: sky('#6ab8ee', '#d9f0fb', 'lsky') + `<circle cx="820" cy="360" r="90" fill="#fff1a8"/>` + cloud(150 + t * 10, 300, 1.1) + cloud(700 + t * 7, 520, 0.8) },
      { depth: 0.25, svg: `<path d="M${X0} 1250 Q-100 860 300 1080 Q620 820 1000 1060 Q1300 900 ${X1} 1150 L${X1} 1600 L${X0} 1600 Z" fill="#8cbf8a"/>` },
      { depth: 0.55, svg: `<path d="M${X0} 1380 Q100 1180 520 1320 Q900 1180 ${X1} 1340 L${X1} 1700 L${X0} 1700 Z" fill="#6aa86a"/>` + [-200, 120, 980, 1250].map((x, i) => `<g transform="translate(${x} ${1320 - (i % 2) * 30})"><rect x="-14" y="-80" width="28" height="90" fill="#6b4226"/><circle cx="0" cy="-130" r="${70 + (i % 2) * 14}" fill="#3f8a4a" stroke="${O}" stroke-width="4"/></g>`).join('') },
      { depth: 1, svg: `<rect x="${X0}" y="1520" width="${W}" height="900" fill="#5f9a55"/><path d="M200 2400 Q480 1700 560 1520 L640 1520 Q700 1700 1000 2400 Z" fill="#c9b07a"/>` + Array.from({ length: 30 }, (_, i) => `<path d="M${X0 + (i * 71) % W} ${1600 + (i * 37) % 300} l8 -22 l8 22" fill="none" stroke="#4d8a46" stroke-width="5"/>`).join('') },
    ],
  },
  {
    key: 'space', title: 'Outer space', tags: ['space', 'stars', 'planet', 'cosmos', 'astronomy'], periods: ['any'], floorY: 1600, wallY: 900, defaultLighting: 'night',
    layers: (t) => [
      { depth: 0.03, svg: `<rect x="${X0}" y="-400" width="${W}" height="${STAGE_H + 800}" fill="#0b1026"/><defs><radialGradient id="neb" cx="0.3" cy="0.3" r="0.6"><stop offset="0" stop-color="#6b3fa8" stop-opacity="0.55"/><stop offset="1" stop-color="#0b1026" stop-opacity="0"/></radialGradient></defs><rect x="${X0}" y="-400" width="${W}" height="1600" fill="url(#neb)"/>` + Array.from({ length: 160 }, (_, i) => `<circle cx="${r1(X0 + rand('st', i) * W)}" cy="${r1(-300 + rand('st', i + 999) * 2300)}" r="${r1(1 + rand('sr', i) * 2.6)}" fill="#fff" fill-opacity="${r1(0.4 + 0.6 * Math.abs(Math.sin(t * 1.3 + i)))}"/>`).join('') },
      { depth: 0.2, svg: `<circle cx="860" cy="520" r="210" fill="#d9844a" stroke="${O}" stroke-width="5"/><path d="M670 470 Q860 430 1050 500 M660 560 Q860 520 1060 600" stroke="#b8643a" stroke-width="22" fill="none" stroke-opacity="0.7"/><ellipse cx="860" cy="520" rx="330" ry="56" fill="none" stroke="#e8c49a" stroke-width="14" transform="rotate(-12 860 520)"/>` },
      { depth: 1, svg: `<path d="M${X0} 1640 Q540 1480 ${X1} 1640 L${X1} 2400 L${X0} 2400 Z" fill="#8f8a9a" stroke="${O}" stroke-width="5"/>` + [[100, 1700, 60], [700, 1760, 90], [420, 1900, 40], [960, 1880, 55]].map(([x, y, r]) => `<ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r! * 0.35}" fill="#7a7586" stroke="#6a6576" stroke-width="4"/>`).join('') },
    ],
  },
  {
    key: 'classroom', title: 'Classroom', tags: ['classroom', 'school', 'lecture', 'presentation', 'indoor'], periods: ['1900s', '1930s', '1950s', 'modern'], floorY: 1480, wallY: 820, defaultLighting: 'day',
    layers: () => [
      { depth: 0.55, svg: `<rect x="${X0}" y="-400" width="${W}" height="2800" fill="#e9e2c8"/><rect x="${X0}" y="1200" width="${W}" height="280" fill="#bfa77e"/><rect x="${X0}" y="1190" width="${W}" height="18" fill="#8a6d45"/>` },
      { depth: 0.62, svg: `<g transform="translate(540 520)"><rect x="-420" y="0" width="840" height="430" rx="12" fill="#7a5233" stroke="${O}" stroke-width="5"/><rect x="-396" y="22" width="792" height="386" fill="#2f4a3c"/><path d="M-340 120 L-120 120 M-340 180 L-180 180 M60 300 Q160 140 300 260" stroke="#e9eee6" stroke-width="7" fill="none" stroke-opacity="0.8"/><circle cx="160" cy="120" r="50" fill="none" stroke="#e9eee6" stroke-width="7" stroke-opacity="0.8"/></g><g transform="translate(-150 300)"><circle r="70" fill="#fff" stroke="${O}" stroke-width="6"/><path d="M0 0 L0 -46 M0 0 L32 14" stroke="${O}" stroke-width="7" stroke-linecap="round"/></g>` },
      { depth: 1, svg: floorBoards(1480, '#9a7048') },
    ],
  },
];

export function environmentDef(key: string): EnvironmentDef | undefined {
  return ENVIRONMENTS.find((e) => e.key === key);
}

import { EXTRA_ENVIRONMENTS } from './extra.js';
ENVIRONMENTS.push(...EXTRA_ENVIRONMENTS);

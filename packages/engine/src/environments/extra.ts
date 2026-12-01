import { r1, rand, shade, STAGE_H, STAGE_W } from '../util.js';
import type { EnvironmentDef } from './library.js';

/**
 * Finance / Gen Z / study / incident environments (original procedural SVG, license
 * "original"). Same layer contract as the starter set: stage space 1080×1920 with
 * overscan, depth 0 = far, depth 1 = the floor the characters stand on.
 */
const X0 = -500;
const X1 = STAGE_W + 500;
const W = X1 - X0;
const O = '#14131d';

function candles(cx: number, cy: number, w: number, h: number, seed: string, t: number, n = 11): string {
  const gap = w / n;
  let s = '';
  let prev = 0.5;
  for (let i = 0; i < n; i++) {
    const open = prev;
    let close = Math.min(0.92, Math.max(0.08, open + (rand(seed, i) - 0.45) * 0.34));
    if (i === n - 1) close = Math.min(0.95, Math.max(0.05, close + Math.sin(t * 2.2) * 0.07));
    prev = close;
    const up = close >= open;
    const col = up ? '#3ddc84' : '#ff5470';
    const x = cx - w / 2 + gap * (i + 0.5);
    const y1 = cy + h / 2 - Math.max(open, close) * h;
    const y2 = cy + h / 2 - Math.min(open, close) * h;
    const wick = 0.05 + rand(seed, i + 40) * 0.08;
    s += `<path d="M${r1(x)} ${r1(y1 - wick * h)} L${r1(x)} ${r1(y2 + wick * h)}" stroke="${col}" stroke-width="4"/>`;
    s += `<rect x="${r1(x - gap * 0.28)}" y="${r1(y1)}" width="${r1(gap * 0.56)}" height="${r1(Math.max(6, y2 - y1))}" fill="${col}"/>`;
  }
  return s;
}

function monitor(x: number, y: number, w: number, h: number, seed: string, t: number): string {
  return (
    `<g transform="translate(${x} ${y})">` +
    `<rect x="${-w / 2 - 14}" y="-14" width="${w + 28}" height="${h + 28}" rx="14" fill="#232b45" stroke="${O}" stroke-width="5"/>` +
    `<rect x="${-w / 2}" y="0" width="${w}" height="${h}" rx="6" fill="#0b1226"/>` +
    [0.25, 0.5, 0.75].map((f) => `<path d="M${-w / 2 + 10} ${r1(h * f)} L${w / 2 - 10} ${r1(h * f)}" stroke="#1d2a4d" stroke-width="2"/>`).join('') +
    candles(0, h / 2, w - 40, h - 50, seed, t) +
    `<rect x="-26" y="${h + 14}" width="52" height="40" fill="#232b45" stroke="${O}" stroke-width="4"/>` +
    `<rect x="-90" y="${h + 50}" width="180" height="16" rx="6" fill="#232b45" stroke="${O}" stroke-width="4"/></g>`
  );
}

function tallBuilding(x: number, w: number, h: number, base: number, c: string, seed: string, lit: number): string {
  let s = `<rect x="${x}" y="${base - h}" width="${w}" height="${h}" fill="${c}" stroke="${O}" stroke-width="4"/>`;
  for (let yy = base - h + 28; yy < base - 70; yy += 64)
    for (let xx = x + 18; xx < x + w - 36; xx += 50) {
      const on = rand(seed, xx * 7 + yy) < lit;
      s += `<rect x="${xx}" y="${yy}" width="26" height="36" rx="3" fill="${on ? '#ffe08a' : shade(c, -0.25)}"/>`;
    }
  return s;
}

export const EXTRA_ENVIRONMENTS: EnvironmentDef[] = [
  {
    key: 'trading_room',
    title: 'Trading room',
    tags: ['trading', 'finance', 'market', 'stocks', 'crypto', 'trader', 'office', 'indoor', 'money'],
    periods: ['modern', 'future'],
    floorY: 1480,
    wallY: 700,
    defaultLighting: 'cool',
    layers: (t) => [
      {
        depth: 0.55,
        svg:
          `<rect x="${X0}" y="-400" width="${W}" height="2800" fill="#111a30"/>` +
          Array.from({ length: 14 }, (_, i) => `<path d="M${X0 + i * 160} 0 L${X0 + i * 160} 1480" stroke="#18233f" stroke-width="3"/>`).join('') +
          `<rect x="${X0}" y="1180" width="${W}" height="300" fill="#0c1428"/><rect x="${X0}" y="1172" width="${W}" height="10" fill="#2a6df4" opacity="0.7"/>`,
      },
      {
        depth: 0.62,
        svg:
          monitor(190, 330, 270, 200, 'tm1', t) +
          monitor(540, 270, 340, 250, 'tm2', t + 1.3) +
          monitor(890, 330, 270, 200, 'tm3', t + 2.1) +
          `<g transform="translate(540 1010)"><rect x="-480" y="-26" width="960" height="52" rx="12" fill="#0b1226" stroke="${O}" stroke-width="4"/>` +
          Array.from({ length: 8 }, (_, i) => {
            const x = -430 + i * 122 + (((-t * 40) % 122) + 122) % 122 - 122;
            const up = rand('tick', i) > 0.45;
            return `<text x="${r1(x)}" y="8" font-family="Poppins" font-weight="700" font-size="26" fill="${up ? '#3ddc84' : '#ff5470'}">${up ? '+' : '-'}${(rand('tk', i) * 9 + 0.3).toFixed(1)}%</text>`;
          }).join('') +
          `</g>`,
      },
      {
        depth: 1,
        svg:
          `<rect x="${X0}" y="1480" width="${W}" height="900" fill="#1a2238"/>` +
          Array.from({ length: 10 }, (_, i) => `<path d="M${X0} ${1520 + i * i * 7} L${X1} ${1520 + i * i * 7}" stroke="#222c48" stroke-width="5"/>`).join('') +
          `<rect x="${X0}" y="1466" width="${W}" height="18" fill="#2a6df4" opacity="0.55"/>`,
      },
    ],
  },
  {
    key: 'study_room',
    title: 'Study room',
    tags: ['study', 'student', 'students', 'room', 'home', 'bedroom', 'exam', 'learn', 'career', 'genz', 'indoor', 'night'],
    periods: ['modern', 'future'],
    floorY: 1480,
    wallY: 760,
    defaultLighting: 'warm',
    layers: (t) => [
      {
        depth: 0.55,
        svg:
          `<rect x="${X0}" y="-400" width="${W}" height="2800" fill="#3b3f73"/>` +
          Array.from({ length: 12 }, (_, i) => `<rect x="${X0 + i * 180}" y="-400" width="90" height="1900" fill="#363a6c"/>`).join('') +
          `<rect x="${X0}" y="1190" width="${W}" height="290" fill="#2e325f"/><rect x="${X0}" y="1180" width="${W}" height="18" fill="#252850"/>` +
          // string lights
          `<path d="M-40 140 Q270 260 540 140 T1120 140" fill="none" stroke="${O}" stroke-width="4"/>` +
          Array.from({ length: 11 }, (_, i) => {
            const x = -20 + i * 110;
            const y = 150 + Math.sin(i * 0.9) * 18 + 60;
            const on = Math.sin(t * 3 + i * 1.7) > -0.3;
            return `<circle cx="${x}" cy="${r1(y)}" r="12" fill="${on ? ['#ffd166', '#ff6b9d', '#4ecdc4'][i % 3] : '#6b6f9c'}"/>`;
          }).join(''),
      },
      {
        depth: 0.62,
        svg:
          // window with night skyline
          `<g transform="translate(250 560)"><rect x="-190" y="0" width="380" height="420" rx="10" fill="#1d2246" stroke="${O}" stroke-width="6"/>` +
          `<rect x="-172" y="18" width="344" height="384" fill="#0f1535"/><circle cx="90" cy="90" r="32" fill="#fff4c2"/>` +
          [-140, -80, -10, 60, 120].map((x, i) => `<rect x="${x}" y="${230 - (i % 3) * 40}" width="52" height="${172 + (i % 3) * 40}" fill="#1b2150"/>`).join('') +
          Array.from({ length: 10 }, (_, i) => `<rect x="${-130 + i * 28}" y="${260 + (i % 4) * 30}" width="10" height="14" fill="#ffe08a"/>`).join('') +
          `<path d="M0 0 L0 420 M-190 210 L190 210" stroke="${O}" stroke-width="6"/></g>` +
          // poster
          `<g transform="translate(820 600)"><rect x="-120" y="-10" width="240" height="320" rx="8" fill="#f5efe0" stroke="${O}" stroke-width="5"/>` +
          `<path d="M-90 230 L-50 160 L-10 200 L40 110 L90 60" fill="none" stroke="#3ddc84" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>` +
          `<rect x="-90" y="20" width="180" height="22" rx="6" fill="#e0566b"/><rect x="-90" y="54" width="120" height="14" rx="6" fill="#9aa0c8"/></g>` +
          // shelf with books
          `<g transform="translate(790 950)"><rect x="-150" y="0" width="300" height="16" fill="#6b4226" stroke="${O}" stroke-width="4"/>` +
          Array.from({ length: 8 }, (_, i) => `<rect x="${-136 + i * 34}" y="${-70 + (i % 3) * 8}" width="28" height="${70 - (i % 3) * 8}" fill="${['#e0566b', '#3a6ea5', '#f2b84b', '#4fb39b'][i % 4]}" stroke="${O}" stroke-width="3"/>`).join('') +
          `</g>`,
      },
      {
        depth: 1,
        svg:
          `<rect x="${X0}" y="1480" width="${W}" height="900" fill="#5a4a3a"/>` +
          Array.from({ length: 12 }, (_, i) => `<path d="M${X0} ${1520 + i * i * 6} L${X1} ${1520 + i * i * 6}" stroke="#4d3f31" stroke-width="4"/>`).join('') +
          `<ellipse cx="540" cy="1640" rx="420" ry="70" fill="#e0566b" stroke="${O}" stroke-width="5"/><ellipse cx="540" cy="1640" rx="300" ry="46" fill="#f08a9a"/>`,
      },
    ],
  },
  {
    key: 'night_street',
    title: 'Night street',
    tags: ['night', 'street', 'city', 'incident', 'scam', 'crash', 'fraud', 'heist', 'hack', 'dramatic', 'outdoor', 'urban'],
    periods: ['modern', 'future'],
    floorY: 1520,
    wallY: 800,
    defaultLighting: 'dramatic',
    layers: (t) => [
      {
        depth: 0.06,
        svg:
          `<defs><linearGradient id="nsky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#070b22"/><stop offset="1" stop-color="#2b2150"/></linearGradient></defs>` +
          `<rect x="${X0}" y="-400" width="${W}" height="2200" fill="url(#nsky)"/><circle cx="860" cy="300" r="70" fill="#fff4c2"/>` +
          Array.from({ length: 40 }, (_, i) => `<circle cx="${r1(X0 + rand('ns', i) * W)}" cy="${r1(rand('ns2', i) * 900)}" r="${r1(1.5 + rand('ns3', i) * 2.5)}" fill="#fff" opacity="${r1(0.4 + 0.5 * Math.abs(Math.sin(t + i)))}"/>`).join(''),
      },
      { depth: 0.3, svg: Array.from({ length: 12 }, (_, i) => tallBuilding(X0 + i * 175, 160, 520 + Math.round(rand('n1', i) * 360), 1300, '#2a2f5c', 'nw1', 0.35)).join('') },
      {
        depth: 0.6,
        svg:
          Array.from({ length: 9 }, (_, i) => tallBuilding(X0 + i * 240, 210, 660 + Math.round(rand('n2', i) * 420), 1460, '#353b73', 'nw2', 0.5)).join('') +
          // neon sign
          `<g transform="translate(300 760)"><rect x="-130" y="-34" width="260" height="68" rx="14" fill="#14131d" stroke="${Math.sin(t * 6) > -0.8 ? '#ff4fa3' : '#7a2a58'}" stroke-width="8"/><path d="M-80 0 L-30 0 M-10 0 L40 0 M60 0 L80 0" stroke="#ff4fa3" stroke-width="10" stroke-linecap="round"/></g>`,
      },
      {
        depth: 1,
        svg:
          `<rect x="${X0}" y="1520" width="${W}" height="900" fill="#2a2d3d"/><rect x="${X0}" y="1500" width="${W}" height="26" fill="#454a63" stroke="${O}" stroke-width="4"/>` +
          Array.from({ length: 12 }, (_, i) => `<rect x="${X0 + i * 200}" y="1700" width="110" height="16" rx="6" fill="#e9dca0"/>`).join('') +
          // street lamp glow
          `<ellipse cx="760" cy="1540" rx="260" ry="46" fill="#ffd166" opacity="0.14"/>`,
      },
    ],
  },
];

import { r1 } from '../util.js';
import type { PropDef } from './library.js';

/** Finance / Gen Z / incident props (original procedural SVG, license "original"). Origin = bottom centre. */
const O = '#1c1b29';
const st = (w = 5) => `stroke="${O}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"`;

function miniCandles(w: number, h: number, t: number, n = 8): string {
  let s = '';
  let prev = 0.45;
  for (let i = 0; i < n; i++) {
    const open = prev;
    let close = Math.min(0.9, Math.max(0.1, open + (((i * 37) % 11) / 11 - 0.42) * 0.36));
    if (i === n - 1) close = Math.min(0.95, Math.max(0.05, close + Math.sin(t * 2.4) * 0.08));
    prev = close;
    const up = close >= open;
    const col = up ? '#3ddc84' : '#ff5470';
    const x = -w / 2 + (w / n) * (i + 0.5);
    const top = h / 2 - Math.max(open, close) * h;
    const bot = h / 2 - Math.min(open, close) * h;
    s += `<path d="M${r1(x)} ${r1(top - 8)} L${r1(x)} ${r1(bot + 8)}" stroke="${col}" stroke-width="3"/><rect x="${r1(x - w / n * 0.27)}" y="${r1(top)}" width="${r1(w / n * 0.54)}" height="${r1(Math.max(5, bot - top))}" fill="${col}"/>`;
  }
  return s;
}

export const EXTRA_PROPS: PropDef[] = [
  {
    key: 'candle_chart', title: 'Candlestick chart board', category: 'tech', tags: ['chart', 'trading', 'stocks', 'crypto', 'market', 'finance', 'graph'], width: 420, height: 320,
    periods: ['modern'], animations: ['screen', 'float'],
    draw: ({ t }) =>
      `<rect x="-210" y="-320" width="420" height="300" rx="16" fill="#0b1226" ${st()}/>` +
      [0.3, 0.55, 0.8].map((f) => `<path d="M-190 ${r1(-320 + 300 * f)} L190 ${r1(-320 + 300 * f)}" stroke="#1d2a4d" stroke-width="2"/>`).join('') +
      `<g transform="translate(0 -170)">${miniCandles(360, 220, t)}</g>` +
      `<rect x="-30" y="-20" width="60" height="20" fill="#232b45" ${st(4)}/><rect x="-100" y="-4" width="200" height="12" rx="5" fill="#232b45" ${st(4)}/>`,
  },
  {
    key: 'phone', title: 'Smartphone with trading app', category: 'tech', tags: ['phone', 'mobile', 'app', 'genz', 'social', 'trading', 'crypto'], width: 130, height: 250, surface: 0,
    periods: ['modern'], animations: ['screen', 'float'],
    draw: ({ t }) =>
      `<rect x="-65" y="-250" width="130" height="250" rx="22" fill="#1d2236" ${st()}/><rect x="-54" y="-232" width="108" height="206" rx="12" fill="#0b1226"/>` +
      `<text x="0" y="-198" text-anchor="middle" font-family="Poppins" font-weight="800" font-size="20" fill="#3ddc84">+${(12.4 + Math.sin(t * 2) * 1.2).toFixed(1)}%</text>` +
      `<g transform="translate(0 -110)">${miniCandles(90, 100, t, 6)}</g><rect x="-22" y="-246" width="44" height="6" rx="3" fill="#0b1226"/>`,
  },
  {
    key: 'laptop', title: 'Laptop', category: 'tech', tags: ['laptop', 'computer', 'work', 'study', 'trading', 'student', 'genz'], width: 300, height: 200, surface: 14,
    periods: ['modern'], animations: ['screen'],
    draw: ({ t }) =>
      `<path d="M-120 -190 L120 -190 L130 -22 L-130 -22 Z" fill="#232b45" ${st()}/><rect x="-108" y="-176" width="216" height="140" rx="6" fill="#0b1226"/>` +
      `<g transform="translate(0 -106)">${miniCandles(190, 110, t, 9)}</g>` +
      `<path d="M-150 -22 L150 -22 L134 0 L-134 0 Z" fill="#aab3c8" ${st()}/><rect x="-26" y="-14" width="52" height="6" rx="3" fill="#6f7894"/>`,
  },
  {
    key: 'coin', title: 'Gold coin', category: 'money', tags: ['coin', 'bitcoin', 'crypto', 'gold', 'money', 'cash', 'finance', 'token'], width: 150, height: 150,
    periods: ['modern', 'any'], animations: ['float', 'spin'],
    draw: ({ t, phase }) => {
      const sx = phase > 0 ? Math.abs(Math.cos(t * 3)) * 0.85 + 0.15 : 1;
      return `<g transform="translate(0 -75) scale(${r1(sx * 1000) / 1000} 1)"><circle r="70" fill="#f2b84b" ${st(6)}/><circle r="54" fill="none" stroke="#c98a1c" stroke-width="5"/>` +
        `<text x="0" y="22" text-anchor="middle" font-family="Poppins" font-weight="800" font-size="70" fill="#c98a1c">$</text></g>`;
    },
  },
  {
    key: 'bar_chart', title: 'Growing bar chart', category: 'misc', tags: ['chart', 'bar', 'growth', 'graph', 'income', 'finance', 'money', 'stats', 'revenue'], width: 380, height: 320,
    periods: ['modern', 'any'], animations: ['float', 'screen'],
    draw: ({ t, phase }) => {
      const k = phase > 0 ? 1 : 0.55 + 0.05 * Math.sin(t * 2);
      const hs = [0.3, 0.45, 0.4, 0.65, 0.8, 1];
      return `<rect x="-190" y="-320" width="380" height="320" rx="14" fill="#f8f5ec" ${st()}/>` +
        hs.map((h, i) => `<rect x="${-160 + i * 56}" y="${r1(-40 - 240 * h * k)}" width="40" height="${r1(240 * h * k)}" rx="5" fill="${i === hs.length - 1 ? '#3ddc84' : '#3a7bd5'}" ${st(4)}/>`).join('') +
        `<path d="M-170 -40 L170 -40" stroke="${O}" stroke-width="4"/>`;
    },
  },
  {
    key: 'warning_sign', title: 'Warning sign', category: 'misc', tags: ['warning', 'alert', 'incident', 'scam', 'fraud', 'danger', 'crash', 'risk'], width: 200, height: 300,
    periods: ['modern', 'any'], animations: ['glow', 'float'],
    draw: ({ t, phase }) => {
      const flash = phase > 0 ? 0.55 + 0.45 * Math.abs(Math.sin(t * 6)) : 1;
      return `<rect x="-8" y="-120" width="16" height="120" fill="#6b6f80" ${st(4)}/>` +
        `<path d="M0 -300 L100 -128 L-100 -128 Z" fill="#ff5470" opacity="${r1(flash)}" ${st(6)}/><rect x="-8" y="-250" width="16" height="70" rx="6" fill="#fff"/><circle cx="0" cy="-156" r="10" fill="#fff"/>`;
    },
  },
  {
    key: 'graduation_cap', title: 'Graduation cap', category: 'misc', tags: ['graduation', 'student', 'study', 'college', 'degree', 'career', 'exam'], width: 190, height: 120,
    periods: ['any'], animations: ['float'],
    draw: () =>
      `<path d="M0 -118 L96 -76 L0 -34 L-96 -76 Z" fill="#232b45" ${st()}/><path d="M-52 -58 L-52 -22 Q0 6 52 -22 L52 -58 L0 -36 Z" fill="#2f3a5c" ${st(4)}/>` +
      `<path d="M96 -76 L96 -30" stroke="#f2b84b" stroke-width="6"/><circle cx="96" cy="-24" r="9" fill="#f2b84b" ${st(3)}/>`,
  },
];

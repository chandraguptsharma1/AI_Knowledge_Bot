import { r1, shade } from '../util.js';

/**
 * Procedural SVG props (original, license "original"). Origin = bottom centre on the
 * surface the prop stands on. `surface` = height (px) of the top surface items can
 * be placed on (desks, tables). `state` animates the prop deterministically:
 * 0..1 phase for things like a lamp glow, phone ring, door opening or wheel spin.
 */
export interface PropDef {
  key: string;
  title: string;
  category: 'furniture' | 'paper' | 'tech' | 'science' | 'money' | 'vehicle' | 'architecture' | 'misc';
  tags: string[];
  width: number;
  height: number;
  surface?: number;
  /** Historical periods the design is plausible for (used by the compiler's accuracy guard). */
  periods: ('ancient' | 'medieval' | '1800s' | '1900s' | '1930s' | '1950s' | 'modern' | 'any')[];
  /** Animations this prop supports via `state`. */
  animations: string[];
  draw(state: { t: number; phase: number; variant?: string }): string;
}

const O = '#1c1b29';
const st = (w = 5) => `stroke="${O}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"`;

export const PROPS: PropDef[] = [
  {
    key: 'desk', title: 'Wooden desk', category: 'furniture', tags: ['office', 'study', 'furniture', 'wood'], width: 460, height: 270, surface: 262,
    periods: ['1800s', '1900s', '1930s', '1950s', 'modern'], animations: [],
    draw: () => `<rect x="-230" y="-270" width="460" height="34" rx="6" fill="#8a5a36" ${st()}/><rect x="-210" y="-238" width="130" height="238" fill="#764a2b" ${st()}/><rect x="80" y="-238" width="130" height="238" fill="#764a2b" ${st()}/>` +
      `<rect x="-196" y="-220" width="102" height="60" rx="4" fill="#8a5a36" ${st(4)}/><rect x="-196" y="-148" width="102" height="60" rx="4" fill="#8a5a36" ${st(4)}/><rect x="94" y="-220" width="102" height="60" rx="4" fill="#8a5a36" ${st(4)}/>` +
      `<circle cx="-145" cy="-190" r="6" fill="#d8b46a"/><circle cx="-145" cy="-118" r="6" fill="#d8b46a"/><circle cx="145" cy="-190" r="6" fill="#d8b46a"/><path d="M-226 -250 L226 -250" stroke="#a87348" stroke-width="5"/>`,
  },
  {
    key: 'chair', title: 'Chair', category: 'furniture', tags: ['office', 'seat', 'furniture'], width: 150, height: 300, surface: 150,
    periods: ['1800s', '1900s', '1930s', '1950s', 'modern'], animations: [],
    draw: () => `<rect x="-60" y="-300" width="22" height="300" rx="6" fill="#6b4226" ${st()}/><rect x="-60" y="-300" width="40" height="150" rx="10" fill="#7a4d2c" ${st()}/><rect x="-66" y="-162" width="140" height="26" rx="8" fill="#8a5a36" ${st()}/><rect x="52" y="-140" width="18" height="140" rx="5" fill="#6b4226" ${st()}/><rect x="-46" y="-140" width="16" height="140" rx="5" fill="#5e3a21" ${st(4)}/>`,
  },
  {
    key: 'paper', title: 'Sheet of paper', category: 'paper', tags: ['document', 'paper', 'manuscript', 'note'], width: 90, height: 120,
    periods: ['any'], animations: ['flutter'],
    draw: ({ t }) => `<g transform="rotate(${r1(Math.sin(t * 3) * 2)})"><path d="M-45 -120 L32 -120 L45 -106 L45 0 L-45 0 Z" fill="#fbf8ee" ${st(4)}/><path d="M-32 -96 L30 -96 M-32 -78 L30 -78 M-32 -60 L18 -60 M-32 -42 L28 -42 M-32 -24 L10 -24" stroke="#8c94a6" stroke-width="4"/></g>`,
  },
  {
    key: 'book', title: 'Book', category: 'paper', tags: ['book', 'study', 'library', 'knowledge'], width: 120, height: 34,
    periods: ['any'], animations: [],
    draw: ({ variant }) => {
      const c = variant === 'blue' ? '#3a6ea5' : variant === 'green' ? '#3f7d5a' : '#a63d3d';
      return `<rect x="-60" y="-34" width="120" height="34" rx="5" fill="${c}" ${st(4)}/><rect x="-52" y="-27" width="104" height="20" rx="3" fill="#f4ecd8" ${st(3)}/><rect x="-60" y="-34" width="14" height="34" fill="${shade(c, -0.25)}"/>`;
    },
  },
  {
    key: 'newspaper', title: 'Newspaper', category: 'paper', tags: ['news', 'newspaper', 'headline', 'press'], width: 220, height: 280,
    periods: ['1800s', '1900s', '1930s', '1950s', 'modern'], animations: ['spin_in'],
    draw: ({ phase }) => {
      const s = phase < 1 ? phase : 1;
      return `<g transform="rotate(${r1((1 - s) * 720)}) scale(${r1(0.15 + 0.85 * s)})"><rect x="-110" y="-280" width="220" height="280" fill="#f2eee2" ${st()}/><rect x="-92" y="-262" width="184" height="34" fill="#2b2b33"/><rect x="-92" y="-216" width="184" height="16" fill="#2b2b33"/><rect x="-92" y="-190" width="86" height="80" fill="#c9c3b2" ${st(3)}/>` +
        Array.from({ length: 8 }, (_, i) => `<path d="M6 ${-186 + i * 12} L92 ${-186 + i * 12}" stroke="#9a9488" stroke-width="5"/>`).join('') +
        Array.from({ length: 6 }, (_, i) => `<path d="M-92 ${-96 + i * 14} L92 ${-96 + i * 14}" stroke="#9a9488" stroke-width="5"/>`).join('') + `</g>`;
    },
  },
  {
    key: 'lamp', title: 'Desk lamp', category: 'tech', tags: ['lamp', 'light', 'office', 'desk'], width: 120, height: 210,
    periods: ['1930s', '1950s', 'modern'], animations: ['glow'],
    draw: ({ phase }) => {
      const p = Math.min(1, Math.max(0, phase));
      const beamOp = Math.round(0.22 * p * 100) / 100;
      const bulbOp = Math.round(p * 100) / 100;
      return `<ellipse cx="0" cy="-8" rx="55" ry="12" fill="#2f4a3a" ${st()}/><path d="M0 -14 L-20 -120 L40 -180" fill="none" stroke="#2f4a3a" stroke-width="12" stroke-linecap="round"/>` +
        `<path d="M14 -205 L84 -160 L58 -128 Z" fill="#3f6e52" ${st()}/>` +
        (beamOp >= 0.02 ? `<path d="M70 -146 L200 40 L-60 40 Z" fill="#ffe9a8" fill-opacity="${beamOp}"/>` : '') +
        (bulbOp >= 0.02 ? `<circle cx="66" cy="-142" r="12" fill="#fff4c4" fill-opacity="${bulbOp}"/>` : '');
    },
  },
  {
    key: 'telephone', title: 'Rotary telephone', category: 'tech', tags: ['phone', 'telephone', 'call', 'vintage'], width: 150, height: 110,
    periods: ['1930s', '1950s'], animations: ['ring'],
    draw: ({ t, phase }) => {
      const shake = phase > 0 ? Math.sin(t * 60) * 4 : 0;
      const ringOp = Math.max(0.05, r1(0.5 + 0.5 * Math.sin(t * 14)));
      return `<g transform="rotate(${r1(shake)} 0 -40)"><path d="M-70 0 L-54 -64 L54 -64 L70 0 Z" fill="#20202a" ${st()}/><circle cx="0" cy="-34" r="26" fill="#e9e3d2" ${st(4)}/><circle cx="0" cy="-34" r="8" fill="#20202a"/><path d="M-78 -76 Q0 -112 78 -76 L68 -62 Q0 -88 -68 -62 Z" fill="#20202a" ${st()}/></g>` +
        (phase > 0 ? `<path d="M-96 -96 q-14 14 0 28 M96 -96 q14 14 0 28 M-112 -110 q-22 28 0 56 M112 -110 q22 28 0 56" fill="none" stroke="#f2b84b" stroke-width="6" stroke-linecap="round" stroke-opacity="${ringOp}"/>` : '');
    },
  },
  {
    key: 'typewriter', title: 'Typewriter', category: 'tech', tags: ['typewriter', 'writing', 'vintage', 'office'], width: 200, height: 120,
    periods: ['1900s', '1930s', '1950s'], animations: ['typing'],
    draw: ({ t, phase }) => `<path d="M-96 0 L-80 -70 L80 -70 L96 0 Z" fill="#2c2c34" ${st()}/><rect x="-70" y="-120" width="140" height="56" rx="4" fill="#fbf8ee" ${st(4)}/><rect x="-100" y="-86" width="200" height="20" rx="8" fill="#3a3a44" ${st(4)}/>` +
      Array.from({ length: 9 }, (_, i) => `<circle cx="${-64 + i * 16}" cy="${-30 + (phase > 0 && Math.floor(t * 12) % 9 === i ? 3 : 0)}" r="6" fill="#e9e3d2"/>`).join('') +
      Array.from({ length: 3 }, (_, i) => `<path d="M-56 ${-108 + i * 12} L${phase > 0 ? -56 + ((t * 40) % 110) : 40} ${-108 + i * 12}" stroke="#8c94a6" stroke-width="3"/>`).join(''),
  },
  {
    key: 'computer', title: 'Computer', category: 'tech', tags: ['computer', 'screen', 'technology', 'modern', 'office'], width: 230, height: 210,
    periods: ['modern'], animations: ['screen'],
    draw: ({ t, phase }) => `<rect x="-115" y="-210" width="230" height="150" rx="12" fill="#2b2f3a" ${st()}/><rect x="-100" y="-196" width="200" height="122" rx="6" fill="${phase > 0 ? '#163f5c' : '#10131a'}"/>` +
      (phase > 0 ? Array.from({ length: 5 }, (_, i) => `<rect x="-86" y="${-184 + i * 22}" width="${r1(60 + ((i * 37 + Math.floor(t * 2) * 13) % 90))}" height="9" rx="4" fill="#4fd1c5" fill-opacity="0.85"/>`).join('') : '') +
      `<rect x="-18" y="-60" width="36" height="44" fill="#3a3f4c" ${st(4)}/><rect x="-70" y="-18" width="140" height="18" rx="6" fill="#3a3f4c" ${st(4)}/>`,
  },
  {
    key: 'microscope', title: 'Microscope', category: 'science', tags: ['microscope', 'lab', 'science', 'biology'], width: 120, height: 220,
    periods: ['1900s', '1930s', '1950s', 'modern'], animations: [],
    draw: () => `<rect x="-60" y="-22" width="120" height="22" rx="6" fill="#2f3a4a" ${st()}/><path d="M30 -22 Q60 -110 10 -150" fill="none" stroke="#2f3a4a" stroke-width="20" stroke-linecap="round"/><rect x="-40" y="-70" width="70" height="12" rx="4" fill="#5a6b80" ${st(4)}/>` +
      `<g transform="rotate(-24 0 -160)"><rect x="-16" y="-215" width="32" height="110" rx="8" fill="#e4e8ee" ${st()}/><rect x="-20" y="-222" width="40" height="18" rx="5" fill="#2f3a4a" ${st(4)}/><rect x="-10" y="-110" width="20" height="24" fill="#2f3a4a" ${st(4)}/></g>`,
  },
  {
    key: 'flask', title: 'Laboratory flask', category: 'science', tags: ['flask', 'chemistry', 'lab', 'experiment'], width: 90, height: 130,
    periods: ['1800s', '1900s', '1930s', '1950s', 'modern'], animations: ['bubble'],
    draw: ({ t, phase, variant }) => {
      const c = variant === 'green' ? '#59c97a' : variant === 'purple' ? '#9b6be0' : '#4fb3e8';
      const bubbles = phase > 0 ? Array.from({ length: 5 }, (_, i) => { const y = -20 - (((t * 60 + i * 23) % 70)); return `<circle cx="${-14 + i * 7}" cy="${r1(y)}" r="${4 + (i % 2) * 2}" fill="#fff" fill-opacity="0.7"/>`; }).join('') : '';
      return `<path d="M-14 -130 L14 -130 L14 -84 L44 -12 Q48 0 34 0 L-34 0 Q-48 0 -44 -12 L-14 -84 Z" fill="#eaf6fb" fill-opacity="0.6" ${st()}/><path d="M-34 -36 L34 -36 L42 -12 Q44 -4 34 -4 L-34 -4 Q-44 -4 -42 -12 Z" fill="${c}"/>${bubbles}<rect x="-18" y="-138" width="36" height="12" rx="4" fill="#c9cfd6" ${st(4)}/>`;
    },
  },
  {
    key: 'money', title: 'Stack of banknotes', category: 'money', tags: ['money', 'cash', 'banknotes', 'economy', 'wealth'], width: 160, height: 70,
    periods: ['1900s', '1930s', '1950s', 'modern'], animations: ['float'],
    draw: ({ t, phase }) => {
      let s = '';
      for (let i = 0; i < 4; i++) s += `<rect x="-80" y="${-18 - i * 16}" width="160" height="18" rx="3" fill="${i % 2 ? '#7fbf7a' : '#6aad66'}" ${st(4)}/><circle cx="0" cy="${-9 - i * 16}" r="6" fill="#3f7d3a"/>`;
      if (phase > 0) for (let i = 0; i < 3; i++) { const y = -90 - ((t * 120 + i * 50) % 160); s += `<g transform="translate(${r1(Math.sin(t * 2 + i) * 50)} ${r1(y)}) rotate(${r1(Math.sin(t * 3 + i) * 25)})"><rect x="-40" y="-12" width="80" height="24" rx="3" fill="#7fbf7a" ${st(3)}/></g>`; }
      return s;
    },
  },
  {
    key: 'car_vintage', title: 'Vintage car', category: 'vehicle', tags: ['car', 'vehicle', 'transport', 'vintage', 'automobile'], width: 520, height: 230,
    periods: ['1930s', '1950s'], animations: ['drive'],
    draw: ({ t, phase }) => {
      const spin = phase > 0 ? (t * 540) % 360 : 0;
      const wheel = (x: number) => `<g transform="translate(${x} -46) rotate(${r1(spin)})"><circle r="46" fill="#22222a" ${st()}/><circle r="22" fill="#c9cfd6" ${st(4)}/><path d="M-22 0 L22 0 M0 -22 L0 22" stroke="#5a5a66" stroke-width="5"/></g>`;
      return `<path d="M-250 -60 L-250 -120 Q-240 -140 -180 -140 L-120 -140 L-80 -220 L120 -220 L170 -140 L230 -136 Q260 -130 260 -96 L260 -60 Z" fill="#a8322f" ${st()}/><path d="M-66 -206 L-20 -206 L-20 -146 L-100 -146 Z M0 -206 L106 -206 L146 -146 L0 -146 Z" fill="#cfe8f5" ${st(4)}/><rect x="-262" y="-72" width="530" height="22" rx="8" fill="#3a3a44" ${st(4)}/><circle cx="244" cy="-110" r="12" fill="#ffe9a8" ${st(3)}/>${wheel(-160)}${wheel(170)}`;
    },
  },
  {
    key: 'locomotive', title: 'Steam locomotive', category: 'vehicle', tags: ['train', 'locomotive', 'steam', 'railway', '1930s'], width: 640, height: 330,
    periods: ['1900s', '1930s'], animations: ['drive', 'steam'],
    draw: ({ t, phase }) => {
      const spin = phase > 0 ? (t * 720) % 360 : 0;
      const wheel = (x: number, r: number) => `<g transform="translate(${x} ${-r}) rotate(${r1(spin)})"><circle r="${r}" fill="#2a2a32" ${st()}/><circle r="${r * 0.5}" fill="#7a2230" ${st(3)}/><path d="M${-r * 0.8} 0 L${r * 0.8} 0 M0 ${-r * 0.8} L0 ${r * 0.8}" stroke="#9a9aa6" stroke-width="5"/></g>`;
      const puff = phase > 0 ? Array.from({ length: 4 }, (_, i) => { const k = ((t * 0.9 + i * 0.25) % 1); const op = Math.max(0.05, r1(0.85 * (1 - k))); return `<circle cx="${r1(170 - k * 260)}" cy="${r1(-330 - k * 140)}" r="${r1(24 + k * 50)}" fill="#e9eef3" fill-opacity="${op}"/>`; }).join('') : '';
      return `${puff}<rect x="-300" y="-250" width="200" height="170" rx="10" fill="#2f5a3e" ${st()}/><rect x="-270" y="-226" width="70" height="60" rx="6" fill="#cfe8f5" ${st(4)}/><path d="M-110 -200 L240 -200 Q300 -200 300 -150 L300 -90 L-110 -90 Z" fill="#2f6b4a" ${st()}/><rect x="150" y="-290" width="44" height="90" rx="6" fill="#23232b" ${st()}/><rect x="-320" y="-96" width="640" height="26" rx="8" fill="#23232b" ${st(4)}/>` +
        `${wheel(-210, 52)}${wheel(-60, 70)}${wheel(100, 70)}${wheel(240, 46)}<path d="M-60 -70 L100 -70" stroke="#c9cfd6" stroke-width="10" stroke-linecap="round"/>`;
    },
  },
  {
    key: 'door', title: 'Door', category: 'architecture', tags: ['door', 'entrance', 'room', 'house'], width: 220, height: 420,
    periods: ['any'], animations: ['open'],
    draw: ({ phase }) => {
      const open = Math.min(1, phase);
      return `<rect x="-118" y="-428" width="236" height="428" fill="#3b2a20" ${st()}/><rect x="-104" y="-414" width="208" height="414" fill="#1d1712"/>` +
        `<g transform="translate(-104 0) scale(${r1(1 - open * 0.85)} 1)"><rect x="0" y="-414" width="208" height="414" fill="#8a5a36" ${st()}/><rect x="26" y="-386" width="156" height="150" rx="6" fill="none" stroke="#6b4226" stroke-width="7"/><rect x="26" y="-206" width="156" height="170" rx="6" fill="none" stroke="#6b4226" stroke-width="7"/><circle cx="182" cy="-206" r="11" fill="#d8b46a" ${st(3)}/></g>`;
    },
  },
  {
    key: 'window', title: 'Window', category: 'architecture', tags: ['window', 'room', 'light'], width: 260, height: 300,
    periods: ['any'], animations: [],
    draw: ({ variant }) => {
      const sky = variant === 'night' ? '#1f2a4a' : '#9fd3f2';
      return `<rect x="-130" y="-300" width="260" height="300" rx="8" fill="#e9dfc9" ${st()}/><rect x="-112" y="-282" width="224" height="264" fill="${sky}"/>${variant === 'night' ? '<circle cx="50" cy="-220" r="22" fill="#f4f1d0"/>' : '<circle cx="60" cy="-230" r="28" fill="#fff1a8"/><ellipse cx="-40" cy="-160" rx="50" ry="18" fill="#fff" fill-opacity="0.9"/>'}<path d="M0 -282 L0 -18 M-112 -150 L112 -150" stroke="#e9dfc9" stroke-width="14"/><rect x="-142" y="-14" width="284" height="18" rx="5" fill="#cbbd9e" ${st(4)}/>`;
    },
  },
  {
    key: 'globe', title: 'Globe', category: 'misc', tags: ['globe', 'world', 'geography', 'study'], width: 130, height: 190,
    periods: ['1800s', '1900s', '1930s', '1950s', 'modern'], animations: ['spin'],
    draw: ({ t, phase }) => {
      const off = phase > 0 ? (t * 40) % 120 : 0;
      return `<rect x="-40" y="-18" width="80" height="18" rx="6" fill="#6b4226" ${st(4)}/><path d="M0 -18 L0 -50" stroke="#6b4226" stroke-width="10"/><defs><clipPath id="gclip"><circle cx="0" cy="-118" r="60"/></clipPath></defs><circle cx="0" cy="-118" r="60" fill="#4f9fd8" ${st()}/>` +
        `<g clip-path="url(#gclip)"><path d="M${r1(-90 + off)} -150 q30 -20 50 0 q10 30 -20 40 q-30 -10 -30 -40 Z M${r1(-30 + off)} -110 q40 -10 50 20 q-10 30 -40 20 Z M${r1(-210 + off)} -150 q30 -20 50 0 q10 30 -20 40 q-30 -10 -30 -40 Z M${r1(-150 + off)} -110 q40 -10 50 20 q-10 30 -40 20 Z" fill="#6cc070"/></g><path d="M-74 -150 A80 80 0 0 0 40 -40" fill="none" stroke="#c9a23a" stroke-width="7"/>`;
    },
  },
  {
    key: 'blackboard', title: 'Blackboard', category: 'misc', tags: ['blackboard', 'chalkboard', 'classroom', 'lecture'], width: 520, height: 330,
    periods: ['1800s', '1900s', '1930s', '1950s', 'modern'], animations: [],
    draw: () => `<rect x="-260" y="-330" width="520" height="300" rx="10" fill="#7a5233" ${st()}/><rect x="-240" y="-312" width="480" height="264" fill="#2f4a3c"/><rect x="-200" y="-34" width="400" height="14" rx="4" fill="#6b4226" ${st(3)}/><rect x="-160" y="-40" width="40" height="8" rx="3" fill="#f4f1e8"/>`,
  },
  {
    key: 'crate', title: 'Wooden crate', category: 'misc', tags: ['crate', 'box', 'storage', 'cargo'], width: 160, height: 150,
    periods: ['any'], animations: [],
    draw: () => `<rect x="-80" y="-150" width="160" height="150" fill="#b07a45" ${st()}/><path d="M-80 -150 L80 0 M80 -150 L-80 0" stroke="#8a5a36" stroke-width="10"/><rect x="-80" y="-150" width="160" height="150" fill="none" ${st()}/>`,
  },
  {
    key: 'tape_machine', title: 'Symbol tape (diagram prop)', category: 'misc', tags: ['tape', 'computation', 'symbols', 'diagram'], width: 600, height: 120,
    periods: ['any'], animations: ['scroll'],
    draw: ({ t, phase }) => {
      const shift = phase > 0 ? -((t * 60) % 80) : 0;
      let s = `<defs><clipPath id="tclip"><rect x="-300" y="-100" width="600" height="90"/></clipPath></defs><g clip-path="url(#tclip)">`;
      const sym = ['1', '0', '1', '1', '0', ' ', '1', '0', '0', '1', '1', ' '];
      for (let i = -1; i < 10; i++) s += `<rect x="${r1(-300 + i * 80 + shift)}" y="-96" width="76" height="82" rx="6" fill="#fbf8ee" ${st(4)}/><text x="${r1(-262 + i * 80 + shift)}" y="-38" text-anchor="middle" font-family="Poppins" font-weight="800" font-size="46" fill="#2b2b33">${sym[(i + 12) % sym.length]}</text>`;
      return s + `</g><path d="M-26 -118 L26 -118 L0 -96 Z" fill="#e0566b" ${st(4)}/>`;
    },
  },
];

export function propDef(key: string): PropDef | undefined {
  return PROPS.find((p) => p.key === key);
}

import { EXTRA_PROPS } from './extra.js';
PROPS.push(...EXTRA_PROPS);

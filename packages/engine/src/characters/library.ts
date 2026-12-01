import type { CharacterLook } from './rig.js';

/**
 * Starter cast: original procedural characters (license "original").
 * Keys are stable identities referenced by storyboards; a production can override
 * colours per cast member but the identity (and therefore blink rhythm) stays fixed.
 */
export interface CharacterPreset {
  key: string;
  title: string;
  role: string;
  tags: string[];
  look: CharacterLook;
}

const SKIN = { light: '#f6d2b5', fair: '#efc09a', tan: '#d9a074', brown: '#a8704a', deep: '#7a4b2e' };

export const CHARACTER_PRESETS: CharacterPreset[] = [
  {
    key: 'alex', title: 'Alex', role: 'generic_male', tags: ['male', 'modern', 'generic'],
    look: { skin: SKIN.fair, hair: { style: 'short', color: '#3b2a20' }, outfit: { type: 'shirt', top: '#3f7fd8', bottom: '#2f3a52', accent: '#f2b84b', shoes: '#3a2e2a' }, accessories: [], height: 1.0, build: 'regular', eyeColor: '#2b2b2b' },
  },
  {
    key: 'maya', title: 'Maya', role: 'generic_female', tags: ['female', 'modern', 'generic'],
    look: { skin: SKIN.brown, hair: { style: 'ponytail', color: '#1f1612' }, outfit: { type: 'sweater', top: '#e0566b', bottom: '#2c3550', accent: '#f2b84b', shoes: '#2a2a33' }, accessories: ['earrings'], height: 0.96, build: 'slim', eyeColor: '#2b1d14' },
  },
  {
    key: 'dr_ada', title: 'Dr. Ada', role: 'scientist', tags: ['female', 'scientist', 'lab', 'modern'],
    look: { skin: SKIN.light, hair: { style: 'bun', color: '#8a4b2a' }, outfit: { type: 'labcoat', top: '#4fb39b', bottom: '#33394d', accent: '#3a7bd5', shoes: '#30303a' }, accessories: ['round_glasses', 'badge'], height: 0.97, build: 'slim', eyeColor: '#3b5f3a' },
  },
  {
    key: 'victor', title: 'Victor', role: 'businessman', tags: ['male', 'business', 'suit', 'modern'],
    look: { skin: SKIN.tan, hair: { style: 'side_part', color: '#2a211c' }, outfit: { type: 'suit', top: '#2e3a55', bottom: '#2a3248', accent: '#c4392f', shoes: '#1f1b1b' }, accessories: ['tie'], height: 1.04, build: 'broad', eyeColor: '#2b2b2b' },
  },
  {
    key: 'edwin', title: 'Edwin', role: 'historical_civilian', tags: ['male', 'historical', '1900s', 'victorian'],
    look: { skin: SKIN.light, hair: { style: 'short', color: '#6b5a48' }, outfit: { type: 'vest', top: '#5b4636', bottom: '#4a4a52', accent: '#7a2230', shoes: '#2b211c' }, accessories: ['mustache', 'hat_flat_cap'], height: 1.0, build: 'regular', eyeColor: '#3a3a3a' },
  },
  {
    key: 'ines', title: 'Inés', role: 'explorer', tags: ['female', 'explorer', 'outdoor', 'adventure'],
    look: { skin: SKIN.tan, hair: { style: 'long', color: '#2d1d14' }, outfit: { type: 'explorer', top: '#c7a46a', bottom: '#6f6248', accent: '#2f6b4f', shoes: '#4b3420' }, accessories: ['hat_explorer', 'scarf'], height: 0.98, build: 'regular', eyeColor: '#3a2a1a' },
  },
  {
    key: 'sam', title: 'Sam', role: 'worker', tags: ['male', 'worker', 'industrial', 'construction'],
    look: { skin: SKIN.deep, hair: { style: 'buzz', color: '#15100d' }, outfit: { type: 'overalls', top: '#d9d2c3', bottom: '#3a5f8f', accent: '#f2b84b', shoes: '#3b2a1e' }, accessories: ['hat_hard'], height: 1.03, build: 'broad', eyeColor: '#1f1612' },
  },
  {
    key: 'nova', title: 'Nova', role: 'narrator', tags: ['female', 'narrator', 'presenter', 'host'],
    look: { skin: SKIN.fair, hair: { style: 'curly', color: '#c9572e' }, outfit: { type: 'shirt', top: '#7a5cd6', bottom: '#2b2f45', accent: '#f2b84b', shoes: '#2b2b33' }, accessories: ['bowtie'], height: 0.95, build: 'slim', eyeColor: '#2f4f6f' },
  },
  {
    key: 'professor_1930s', title: '1930s mathematician', role: 'historical_scientist', tags: ['male', 'historical', '1930s', 'scientist', 'mathematician'],
    look: { skin: SKIN.light, hair: { style: 'side_part', color: '#2a1f18' }, outfit: { type: 'suit', top: '#6b5640', bottom: '#5a4a38', accent: '#2f4f6f', shoes: '#2b211c' }, accessories: ['tie'], height: 1.0, build: 'slim', eyeColor: '#3a3a3a' },
  },
];

export function characterPreset(key: string): CharacterPreset | undefined {
  return CHARACTER_PRESETS.find((c) => c.key === key);
}

/** Gen Z / finance / study cast (original procedural, license "original"). */
CHARACTER_PRESETS.push(
  {
    key: 'zane', title: 'Zane', role: 'genz_trader', tags: ['male', 'genz', 'trader', 'modern', 'casual', 'crypto'],
    look: { skin: SKIN.tan, hair: { style: 'short', color: '#14110f' }, outfit: { type: 'sweater', top: '#1f2a44', bottom: '#3a4254', accent: '#22d3ee', shoes: '#f3f4f6' }, accessories: ['hat_flat_cap'], height: 1.0, build: 'regular', eyeColor: '#1f1612' },
  },
  {
    key: 'priya', title: 'Priya', role: 'student', tags: ['female', 'student', 'genz', 'study', 'modern', 'college'],
    look: { skin: SKIN.brown, hair: { style: 'long', color: '#17110e' }, outfit: { type: 'sweater', top: '#f59e0b', bottom: '#1e3a5f', accent: '#ffffff', shoes: '#f3f4f6' }, accessories: ['round_glasses'], height: 0.95, build: 'slim', eyeColor: '#2b1d14' },
  },
  {
    key: 'rohan', title: 'Rohan', role: 'analyst', tags: ['male', 'analyst', 'finance', 'business', 'modern', 'trader'],
    look: { skin: SKIN.fair, hair: { style: 'side_part', color: '#241a14' }, outfit: { type: 'shirt', top: '#e5e7eb', bottom: '#1f2937', accent: '#ef4444', shoes: '#1f1b1b' }, accessories: ['tie', 'glasses'], height: 1.02, build: 'regular', eyeColor: '#2b2b2b' },
  },
  {
    key: 'kira', title: 'Kira', role: 'investor', tags: ['female', 'investor', 'finance', 'genz', 'modern', 'founder'],
    look: { skin: SKIN.light, hair: { style: 'ponytail', color: '#c026d3' }, outfit: { type: 'shirt', top: '#10b981', bottom: '#1f2937', accent: '#f2b84b', shoes: '#2a2a33' }, accessories: ['earrings'], height: 0.97, build: 'slim', eyeColor: '#3b5f3a' },
  },
);

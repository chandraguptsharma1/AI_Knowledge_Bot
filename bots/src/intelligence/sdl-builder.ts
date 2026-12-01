import { compileVideo, type VideoSpec } from '@tkt/engine';
import type { z } from 'zod';
import type { storyboardSchema } from './contracts.js';

type StoryboardDoc = z.infer<typeof storyboardSchema>;

const MODERN_ENVS = ['laboratory', 'classroom', 'modern_city', 'simple_house'] as const;
const CAST_IDS = ['nova', 'alex', 'victor'] as const;
const LIGHTING_BY_ENV: Record<(typeof MODERN_ENVS)[number], 'day' | 'cool' | 'warm'> = {
  laboratory: 'cool',
  classroom: 'day',
  modern_city: 'day',
  simple_house: 'warm',
};

function pickEnvironment(desc: string, index: number): (typeof MODERN_ENVS)[number] {
  const d = desc.toLowerCase();
  if (/\b(code|ai|bot|server|software|cyber|lab|chip|data|terminal|laptop|screen)\b/.test(d)) return 'laboratory';
  if (/\b(student|learn|study|school|class|explain|chart|diagram|timeline)\b/.test(d)) return 'classroom';
  if (/\b(city|market|office|street|company|business|startup|wall street|corporate)\b/.test(d)) return 'modern_city';
  if (/\b(night|sleep|home|bedroom|house|late|midnight)\b/.test(d)) return 'simple_house';
  return MODERN_ENVS[index % MODERN_ENVS.length]!;
}

function pickCamera(cam: string, index: number): 'push_in' | 'medium' | 'pull_back' | 'track_horizontal' | 'establishing' {
  if (cam === 'camera.push') return 'push_in';
  if (cam === 'camera.pan') return index % 2 === 0 ? 'track_horizontal' : 'pull_back';
  return index === 0 ? 'establishing' : 'medium';
}

function shortHeadline(text: string): string {
  const clean = text.replace(/[^A-Za-z0-9 %$.,:-]/g, ' ').replace(/\s+/g, ' ').trim();
  const words = clean.split(' ').filter(Boolean).slice(0, 5);
  const joined = words.join(' ');
  return (joined.length > 48 ? `${joined.slice(0, 45)}...` : joined) || 'Key Insight';
}

/**
 * Deterministically converts an approved script + v1 storyboard into a compiler-validated
 * SDL v2 render package using modern procedural characters, environments, props, and diagrams.
 */
export function buildSdl2Package(input: {
  productionCode: string;
  title: string;
  segments: { id: string; text: string }[];
  storyboard: StoryboardDoc;
}): {
  spec: VideoSpec;
  narration: { segmentId: string; text: string }[];
} {
  const segById = new Map(input.segments.map((s) => [s.id, s]));
  const narration = input.storyboard.scenes.flatMap((sc) =>
    sc.segmentIds.map((sid) => ({
      segmentId: sid,
      text: segById.get(sid)?.text ?? '',
    })),
  );

  const safeId = input.productionCode.replace(/[^A-Za-z0-9_-]/g, '') || 'prod';
  const scenes: VideoSpec['scenes'] = input.storyboard.scenes.map((sc, i) => {
    const env = pickEnvironment(sc.description, i);
    const castId = CAST_IDS[i % CAST_IDS.length]!;
    const segText = sc.segmentIds.map((sid) => segById.get(sid)?.text ?? '').join(' ');
    const isMoneyOrTrading = /\b(money|profit|revenue|stock|crypto|bitcoin|trader|trading|dollar|earn|market)\b/i.test(segText);
    const isTech = /\b(ai|bot|agent|code|software|laptop|computer|email|github|slack|data|tech|system)\b/i.test(segText);
    const isNight = /\b(night|midnight|sleep|lid closed|dark)\b/i.test(sc.description + ' ' + segText);

    const props: VideoSpec['scenes'][number]['props'] = [];
    if (env === 'laboratory' || env === 'simple_house') {
      props.push({ id: `desk_${i}`, asset: 'desk', x: 700, lift: 0, scale: 1, flip: false, essential: true, alternatives: [], front: false });
      props.push({
        id: `pc_${i}`,
        asset: 'computer',
        x: 700,
        on: `desk_${i}`,
        lift: 0,
        scale: 1,
        flip: false,
        essential: false,
        alternatives: [],
        front: false,
        animate: { animation: 'screen', start: 0.05, end: 0.95 },
      });
      if (isMoneyOrTrading) {
        props.push({
          id: `cash_${i}`,
          asset: 'money',
          x: 860,
          on: `desk_${i}`,
          lift: 0,
          scale: 0.85,
          flip: false,
          essential: false,
          alternatives: [],
          front: false,
          animate: { animation: 'float', start: 0.2, end: 0.9 },
        });
      } else {
        props.push({ id: `lamp_${i}`, asset: 'lamp', x: 860, on: `desk_${i}`, lift: 0, scale: 0.9, flip: false, essential: false, alternatives: [], front: false, animate: { animation: 'glow', start: 0.0, end: 1.0 } });
      }
    } else if (env === 'classroom') {
      props.push({ id: `board_${i}`, asset: 'blackboard', x: 640, lift: 340, scale: 0.95, flip: false, essential: false, alternatives: [], front: false });
      if (isTech) {
        props.push({ id: `desk_${i}`, asset: 'desk', x: 760, lift: 0, scale: 0.95, flip: false, essential: false, alternatives: [], front: false });
        props.push({ id: `pc_${i}`, asset: 'computer', x: 760, on: `desk_${i}`, lift: 0, scale: 0.9, flip: false, essential: false, alternatives: [], front: false, animate: { animation: 'screen', start: 0.1, end: 0.9 } });
      }
    } else if (isMoneyOrTrading) {
      props.push({ id: `cash_${i}`, asset: 'money', x: 780, lift: 40, scale: 1.1, flip: false, essential: false, alternatives: [], front: false, animate: { animation: 'float', start: 0.15, end: 0.95 } });
    } else {
      props.push({ id: `news_${i}`, asset: 'newspaper', x: 790, lift: 180, scale: 0.9, flip: false, essential: false, alternatives: [], front: false, animate: { animation: 'spin_in', start: 0.05, end: 0.45 } });
    }

    const actions: VideoSpec['scenes'][number]['characters'][number]['actions'] =
      i === 0
        ? [
            { action: 'walk', start: 0.0, end: 0.35, toX: 430 },
            { action: 'explain', start: 0.36, end: 0.98 },
          ]
        : i % 3 === 1
          ? [
              { action: 'think', start: 0.0, end: 0.32 },
              { action: 'point', start: 0.35, end: 0.95 },
            ]
          : [
              { action: 'talk', start: 0.05, end: 0.65 },
              { action: 'nod', start: 0.68, end: 0.96 },
            ];

    const diagrams: VideoSpec['scenes'][number]['diagrams'] =
      i === 0
        ? [{ type: 'title', text: shortHeadline(input.title), sub: 'Deep Dive · 2:58', start: 0.05, end: 0.75, y: 660 }]
        : [{ type: 'label', text: shortHeadline(segText || sc.description), x: 540, y: 620, start: 0.15, end: 0.85 }];

    return {
      id: sc.id,
      segmentIds: sc.segmentIds,
      durationSeconds: Math.min(60, Math.max(0.5, sc.durationSeconds)),
      environment: env,
      lighting: isNight ? 'night' : LIGHTING_BY_ENV[env],
      camera: { preset: pickCamera(sc.camera, i), target: castId },
      characters: [
        {
          castId,
          x: i === 0 ? 180 : 340,
          facing: 'right',
          scale: 1,
          expression: i === 0 ? 'surprised' : isMoneyOrTrading ? 'excited' : 'determined',
          actions,
          expressions: [],
          layer: 'front',
        },
      ],
      props,
      diagrams,
      transition: i === 0 ? 'cut' : i % 2 === 0 ? 'wipe' : 'fade',
      sounds: [],
    };
  });

  const spec: VideoSpec = {
    schemaVersion: '2.0',
    id: safeId,
    title: input.title.slice(0, 120),
    language: 'en',
    period: 'modern',
    cast: [
      { id: 'nova', character: 'nova', name: 'Nova' },
      { id: 'alex', character: 'alex', name: 'Alex' },
      { id: 'victor', character: 'victor', name: 'Victor' },
    ],
    captions: { position: 'top', accent: '#f2b84b', burnIn: true },
    scenes,
  };

  // Validate against the deterministic compiler before returning.
  compileVideo(spec);
  return { spec, narration };
}

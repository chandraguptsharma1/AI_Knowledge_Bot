import { compileVideo, type VideoSpec } from '@tkt/engine';
import type { z } from 'zod';
import type { storyboardSchema } from './contracts.js';

type StoryboardDoc = z.infer<typeof storyboardSchema>;
type Scene = VideoSpec['scenes'][number];
type SceneProp = Scene['props'][number];
type SceneDiagram = Scene['diagrams'][number];

type Env = 'trading_room' | 'study_room' | 'night_street' | 'modern_city' | 'classroom' | 'laboratory' | 'simple_house';
type Lighting = 'day' | 'cool' | 'warm' | 'night' | 'dramatic';

const LIGHTING_BY_ENV: Record<Env, Lighting> = {
  trading_room: 'cool',
  study_room: 'warm',
  night_street: 'dramatic',
  modern_city: 'day',
  classroom: 'day',
  laboratory: 'cool',
  simple_house: 'warm',
};

/** Keyword rules, strongest first. A scene takes the best-scoring environment that differs from the previous scene. */
const ENV_RULES: { env: Env; re: RegExp; weight: number }[] = [
  { env: 'night_street', re: /\b(scam|scams|fraud|ponzi|hack|hacked|breach|heist|collapse|collapsed|crash|crashed|bankrupt|bankruptcy|rug ?pull|laundering|scandal|meltdown|arrest|charges?|lawsuit|investigation|ban(ned)?|shut ?down|suspended|warning|risk)\b/i, weight: 3 },
  { env: 'trading_room', re: /\b(trade|trader|traders|trading|stock|stocks|crypto|bitcoin|btc|ethereum|market|markets|futures|perps?|volume|nifty|sensex|nasdaq|exchange|invest|investor|investing|portfolio|price|rally|bull|bear|options|leverage|chart)\b/i, weight: 3 },
  { env: 'study_room', re: /\b(student|students|study|studying|exam|exams|college|university|career|job|jobs|skill|skills|learn|learning|degree|internship|placement|resume|course|gen ?z|teen|young|phone|app|social)\b/i, weight: 2 },
  { env: 'classroom', re: /\b(explain|explained|lesson|theory|concept|rule|rules|regulation|regulated|law|legal|definition|means|called|works?|how)\b/i, weight: 1 },
  { env: 'modern_city', re: /\b(business|company|companies|startup|founder|founders|ceo|revenue|profit|deal|funding|valuation|million|billion|bank|economy|income|money|wealth|office|corporate|growth)\b/i, weight: 2 },
];
const ENV_FALLBACK: Env[] = ['trading_room', 'modern_city', 'study_room', 'classroom'];

function rankEnvironments(text: string, topicEnv: Env): Env[] {
  const scores = new Map<Env, number>();
  for (const r of ENV_RULES) {
    const hits = (text.match(new RegExp(r.re.source, 'gi')) ?? []).length;
    if (hits) scores.set(r.env, (scores.get(r.env) ?? 0) + Math.min(3, hits) * r.weight);
  }
  scores.set(topicEnv, (scores.get(topicEnv) ?? 0) + 0.5);
  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]).map(([e]) => e);
  for (const e of ENV_FALLBACK) if (!ranked.includes(e)) ranked.push(e);
  return ranked;
}

/** Cast per topic: Gen Z / finance first, plus a presenter. Never the same face in two consecutive scenes. */
const CAST: { id: string; character: string; name: string }[] = [
  { id: 'zane', character: 'zane', name: 'Zane' },
  { id: 'priya', character: 'priya', name: 'Priya' },
  { id: 'rohan', character: 'rohan', name: 'Rohan' },
  { id: 'kira', character: 'kira', name: 'Kira' },
  { id: 'nova', character: 'nova', name: 'Nova' },
  { id: 'victor', character: 'victor', name: 'Victor' },
];

const STOP = new Set(
  'the a an and or but if then than that this these those to of in on at for from by with as is are was were be been being it its it\'s into over under about after before while when where which who whom what why how just also very more most much many some any each every such only own same so too can could should would will may might must do does did have has had not no nor all one two new now up out off their there they them you your we our i he she his her'.split(
    ' ',
  ),
);

function keyPhrase(text: string): string {
  const clean = text.replace(/[“”"‘’]/g, '').replace(/\s+/g, ' ').trim();
  const words = clean.split(' ');
  // Prefer a run of capitalised words that is not the sentence opener (a name/brand), e.g. "Kalshi", "Bill Ackman".
  const caps: string[] = [];
  for (let i = 1; i < words.length; i++) {
    const w = words[i]!.replace(/[^A-Za-z0-9$%.&-]/g, '');
    if (/^[A-Z][A-Za-z0-9&-]{1,}$/.test(w) && !STOP.has(w.toLowerCase())) {
      const run = [w];
      while (i + 1 < words.length && /^[A-Z][A-Za-z0-9&-]{1,}$/.test(words[i + 1]!.replace(/[^A-Za-z0-9&-]/g, ''))) run.push(words[++i]!.replace(/[^A-Za-z0-9&-]/g, ''));
      caps.push(run.slice(0, 3).join(' '));
    }
  }
  if (caps.length) return caps.sort((a, b) => b.length - a.length)[0]!;
  return ''; // no proper noun: better to show no label than a word salad
}

/** "$3.4 billion" -> {prefix:"$", to:3.4, suffix:"B"}, "22%" -> {to:22, suffix:"%"}. Years and tiny numbers are ignored. */
function parseStat(text: string): { prefix: string; to: number; suffix: string; decimals: number } | undefined {
  const m = text.match(/(\$|€|£|₹)?\s?(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)\s?(%|percent|billion|bn|b|million|mn|m|k|thousand|trillion|x)?\b/i);
  if (!m) return undefined;
  const n = Number(m[2]!.replace(/,/g, ''));
  if (!Number.isFinite(n) || n <= 0) return undefined;
  const unit = (m[3] ?? '').toLowerCase();
  if (!m[1] && !unit && n >= 1900 && n <= 2100) return undefined; // a year
  if (!m[1] && !unit && n < 10) return undefined;
  const suffix = ({ '%': '%', percent: '%', billion: 'B', bn: 'B', b: 'B', million: 'M', mn: 'M', m: 'M', k: 'K', thousand: 'K', trillion: 'T', x: 'x' } as Record<string, string>)[unit] ?? '';
  const decimals = m[2]!.includes('.') ? Math.min(2, m[2]!.split('.')[1]!.length) : 0;
  return { prefix: m[1] ?? '', to: n, suffix, decimals };
}

function shortTitle(title: string): string {
  const clean = title.replace(/[‘’“”]/g, "'").replace(/\s+/g, ' ').trim();
  return clean.length > 74 ? clean.slice(0, 71).replace(/\s+\S*$/, '') + '…' : clean;
}

function pickCamera(cam: string, index: number): 'push_in' | 'medium' | 'pull_back' | 'track_horizontal' | 'establishing' {
  if (cam === 'camera.push') return 'push_in';
  if (cam === 'camera.pan') return index % 2 === 0 ? 'track_horizontal' : 'pull_back';
  return index === 0 ? 'establishing' : 'medium';
}

function prop(id: string, asset: string, x: number, extra: Partial<SceneProp> = {}): SceneProp {
  return { id, asset, x, lift: 0, scale: 1, flip: false, essential: false, alternatives: [], front: false, ...extra } as SceneProp;
}

function propsFor(env: Env, i: number, text: string, twoShot: boolean): SceneProp[] {
  const growth = /\b(growth|grew|rise|rose|surge|surged|climb|climbs|top|tops|record|profit|revenue|income|billion|million|volume)\b/i.test(text);
  const drop = /\b(crash|drop|fell|plunge|loss|losses|collapse|decline)\b/i.test(text);
  const money = /\b(money|cash|profit|earn|income|dollar|billion|million|price|fee|payout)\b/i.test(text);
  if (twoShot) {
    return [prop(`float_${i}`, money ? 'coin' : 'candle_chart', 560, { lift: 420, scale: 0.8, animate: { animation: 'float', start: 0.15, end: 0.9 } })];
  }
  switch (env) {
    case 'trading_room':
      return [
        prop(`desk_${i}`, 'desk', 720, { essential: true }),
        prop(`laptop_${i}`, 'laptop', 700, { on: `desk_${i}`, animate: { animation: 'screen', start: 0.05, end: 0.95 } }),
        i % 2 === 0
          ? prop(`coin_${i}`, 'coin', 880, { on: `desk_${i}`, scale: 0.55, animate: { animation: 'spin', start: 0.1, end: 0.9 } })
          : prop(`chart_${i}`, growth && !drop ? 'bar_chart' : 'candle_chart', 840, { lift: 560, scale: 0.55, animate: { animation: 'float', start: 0.1, end: 0.9 } }),
      ];
    case 'study_room':
      return [
        prop(`desk_${i}`, 'desk', 720, { essential: true }),
        prop(`laptop_${i}`, 'laptop', 690, { on: `desk_${i}`, animate: { animation: 'screen', start: 0.05, end: 0.95 } }),
        i % 2 === 0
          ? prop(`lamp_${i}`, 'lamp', 880, { on: `desk_${i}`, scale: 0.85, animate: { animation: 'glow', start: 0.05, end: 0.95 } })
          : prop(`cap_${i}`, 'graduation_cap', 870, { lift: 520, scale: 0.7, animate: { animation: 'float', start: 0.1, end: 0.9 } }),
      ];
    case 'night_street':
      return [
        prop(`sign_${i}`, 'warning_sign', 820, { scale: 1.1, animate: { animation: 'glow', start: 0.05, end: 0.95 } }),
        ...(i % 2 === 1 ? [prop(`phone_${i}`, 'phone', 640, { lift: 360, scale: 0.9, animate: { animation: 'float', start: 0.1, end: 0.9 } })] : []),
      ];
    case 'modern_city':
      return [
        money || growth
          ? prop(`chart_${i}`, growth ? 'bar_chart' : 'coin', 790, { lift: 140, scale: 0.8, animate: { animation: 'float', start: 0.15, end: 0.9 } })
          : prop(`phone_${i}`, 'phone', 800, { lift: 200, scale: 1, animate: { animation: 'float', start: 0.15, end: 0.9 } }),
      ];
    case 'classroom':
      return [prop(`board_${i}`, 'blackboard', 640, { lift: 340, scale: 0.95 }), prop(`book_${i}`, 'book', 820, { lift: 0, scale: 1 })];
    default:
      return [prop(`news_${i}`, 'newspaper', 790, { lift: 180, scale: 0.9, animate: { animation: 'spin_in', start: 0.1, end: 0.9 } })];
  }
}

/**
 * Deterministically converts an approved script + v1 storyboard into a compiler-validated
 * SDL v2 render package. Environments, cast, props and on-screen text follow the topic
 * (trading / money / study / incidents) and never repeat back-to-back.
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

  const fullText = input.storyboard.scenes.map((sc) => sc.segmentIds.map((sid) => segById.get(sid)?.text ?? '').join(' ')).join(' ') + ' ' + input.title;
  const topicEnv: Env = ENV_RULES.map((r) => ({ env: r.env, n: (fullText.match(new RegExp(r.re.source, 'gi')) ?? []).length * r.weight }))
    .sort((a, b) => b.n - a.n)[0]?.env ?? 'trading_room';

  // Rotate cast so consecutive scenes always show a different face.
  const castOrder = [...CAST];
  const safeId = input.productionCode.replace(/[^A-Za-z0-9_-]/g, '') || 'prod';
  let prevEnv: Env | undefined;
  let prevCast: string | undefined;
  let statsShown = 0;

  const scenes: VideoSpec['scenes'] = input.storyboard.scenes.map((sc, i) => {
    const segText = sc.segmentIds.map((sid) => segById.get(sid)?.text ?? '').join(' ');
    const sceneText = `${segText} ${sc.description}`;
    const ranked = rankEnvironments(sceneText, topicEnv);
    const env = ranked.find((e) => e !== prevEnv) ?? ranked[0]!;
    prevEnv = env;

    let ci = (i * 3) % castOrder.length;
    if (castOrder[ci]!.id === prevCast) ci = (ci + 1) % castOrder.length;
    const castId = castOrder[ci]!.id;
    prevCast = castId;
    const twoShot = i > 0 && i % 4 === 2;
    const otherId = castOrder[(ci + 2) % castOrder.length]!.id;

    const isMoney = /\b(money|profit|revenue|stock|crypto|bitcoin|trader|trading|dollar|earn|market|billion|million|price)\b/i.test(sceneText);
    const isIncident = /\b(scam|fraud|hack|breach|crash|collapse|bankrupt|charges|lawsuit|suspended|ban|arrest)\b/i.test(sceneText);
    const props = propsFor(env, i, sceneText, twoShot);

    const actions: Scene['characters'][number]['actions'] =
      i === 0
        ? [
            { action: 'walk', start: 0.0, end: 0.35, toX: 430 },
            { action: 'explain', start: 0.36, end: 0.98 },
          ]
        : i % 4 === 1
          ? [
              { action: 'think', start: 0.0, end: 0.32 },
              { action: 'point', start: 0.35, end: 0.95 },
            ]
          : i % 4 === 2
            ? [
                { action: 'talk', start: 0.05, end: 0.5 },
                { action: isIncident ? 'fear' : 'shrug', start: 0.52, end: 0.95 },
              ]
            : [
                { action: 'talk', start: 0.05, end: 0.65 },
                { action: isMoney ? 'celebrate' : 'nod', start: 0.68, end: 0.96 },
              ];

    // On-screen text: the title first, then at most one stat or one key phrase every other scene (never cut mid-sentence).
    const diagrams: SceneDiagram[] = [];
    if (i === 0) {
      diagrams.push({ type: 'title', text: shortTitle(input.title), sub: 'Deep Dive · 2:58', start: 0.04, end: 0.8, y: 1600 } as SceneDiagram);
    } else {
      const stat = statsShown < 4 ? parseStat(segText) : undefined;
      if (stat && i % 2 === 1) {
        statsShown++;
        diagrams.push({ type: 'counter', from: 0, to: stat.to, decimals: stat.decimals, prefix: stat.prefix, suffix: stat.suffix, x: 540, y: 560, start: 0.12, end: 0.88 } as SceneDiagram);
      } else {
        const phrase = keyPhrase(segText || sc.description).slice(0, 38);
        if (phrase) diagrams.push({ type: 'label', text: phrase, x: 540, y: 560, start: 0.15, end: 0.85 } as SceneDiagram);
      }
    }

    const characters: Scene['characters'] = [
      {
        castId,
        x: twoShot ? 260 : i === 0 ? 180 : 340,
        facing: 'right',
        scale: 1,
        expression: i === 0 ? 'surprised' : isIncident ? 'concerned' : isMoney ? 'excited' : 'determined',
        actions,
        expressions: [],
        layer: 'front',
      } as Scene['characters'][number],
    ];
    if (twoShot) {
      characters.push({
        castId: otherId,
        x: 800,
        facing: 'left',
        scale: 1,
        expression: isIncident ? 'fear' : 'surprised',
        actions: [
          { action: 'look_left', start: 0.0, end: 0.4 },
          { action: 'nod', start: 0.45, end: 0.95 },
        ],
        expressions: [],
        layer: 'front',
      } as Scene['characters'][number]);
    }

    return {
      id: sc.id,
      segmentIds: sc.segmentIds,
      durationSeconds: Math.min(60, Math.max(0.5, sc.durationSeconds)),
      environment: env,
      lighting: isIncident && env !== 'night_street' ? 'dramatic' : LIGHTING_BY_ENV[env],
      camera: { preset: pickCamera(sc.camera, i), target: castId },
      characters,
      props,
      diagrams,
      transition: i === 0 ? 'cut' : i % 3 === 0 ? 'wipe' : 'fade',
      sounds: [],
    } as Scene;
  });

  const usedCast = new Set(scenes.flatMap((s) => s.characters.map((c) => c.castId)));
  const spec: VideoSpec = {
    schemaVersion: '2.0',
    id: safeId,
    title: input.title.slice(0, 120),
    language: 'en',
    period: 'modern',
    cast: CAST.filter((c) => usedCast.has(c.id)).slice(0, 6),
    captions: { position: 'top', accent: '#f2b84b', burnIn: true },
    scenes,
  };

  // Validate against the deterministic compiler before returning.
  compileVideo(spec);
  return { spec, narration };
}

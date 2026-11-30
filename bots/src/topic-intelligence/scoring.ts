import { cleanText, stem, tokenize } from '@tkt/shared-types';

/**
 * Deterministic topic scoring ("heuristic-v1").
 *
 * Every component is 0..1 and derived from observable signals. Storytelling
 * potential and animation feasibility are keyword priors for now; Phase 3 adds
 * an LLM assessment through the AI gateway, recorded as a different method.
 */

export const SCORE_METHOD = 'heuristic-v1';

const lex = (words: string): Set<string> => new Set(words.split(/\s+/).filter(Boolean).map((w) => stem(w.toLowerCase())));

export const CATEGORY_LEXICON: Record<string, Set<string>> = {
  ancient_civilizations: lex('ancient roman rome egypt egyptian pharaoh pyramid maya mayan aztec inca greek greece mesopotamia babylon viking vikings temple archaeologist archaeology archaeological tomb mummy bronze iron empire dynasty pompeii sumerian'),
  unusual_history: lex('history historic historical century war king queen emperor empire medieval battle treaty revolution founded independence colonial dynasty monarch siege crowned abolished signed ratified expedition'),
  historical_mysteries: lex('mystery mysterious lost vanished vanish disappear disappeared unsolved secret shipwreck treasure cipher legend myth hidden unexplained'),
  forgotten_inventions: lex('invent invented invention inventor patent machine engine device prototype telegraph telephone printing steam mechanical clock'),
  scientific_discoveries: lex('scientist scientists study research discover discovered discovery physics chemistry biology species fossil dna gene genetic quantum experiment molecule cell evolution dinosaur bacteria virus vaccine element atom particle'),
  space_mysteries: lex('space nasa planet planets moon lunar mars asteroid comet galaxy star stars telescope orbit astronaut rocket solar eclipse meteor meteorite nebula universe cosmic webb hubble spacecraft satellite jupiter saturn venus mercury neptune pluto exoplanet'),
  true_stories: lex('survivor survived rescue rescued escape escaped journey true story ordeal stranded castaway'),
  human_achievements: lex('first record summit expedition flight achievement pioneer breakthrough landmark milestone conquered crossed'),
  geography: lex('island mountain river volcano volcanic desert ocean earthquake glacier continent canyon cave reef lake arctic antarctic antarctica forest'),
  psychology: lex('brain mind psychology psychological behavior behaviour memory sleep emotion habit perception bias dream'),
  economics: lex('economy economic inflation market currency trade price bank money tariff recession gold'),
  technology: lex('ai robot robots robotic computer internet chip software algorithm digital technology engineering'),
};

/** Categories that are hard to animate safely/cheaply score lower on animation feasibility. */
const ANIMATION_PRIOR: Record<string, number> = {
  space_mysteries: 0.9,
  ancient_civilizations: 0.85,
  unusual_history: 0.8,
  historical_mysteries: 0.8,
  forgotten_inventions: 0.85,
  geography: 0.8,
  scientific_discoveries: 0.7,
  human_achievements: 0.75,
  true_stories: 0.65,
  technology: 0.6,
  psychology: 0.55,
  economics: 0.5,
};

/**
 * Off-channel / brand-unsafe topics: rejected outright with a reason.
 * `words` match single stemmed tokens, `phrases` match whole cleaned phrases.
 * Rules apply to current-news sources only: historical events ("first FIFA
 * World Cup", "the New Deal") from the anniversary feed are judged on merit.
 */
export const REJECT_RULES: { reason: string; words?: Set<string>; phrases?: string[] }[] = [
  { reason: 'sports', words: lex('nfl nba mlb nhl ufc wwe epl soccer basketball baseball playoff playoffs quarterback touchdown lakers knicks warriors yankees'), phrases: ['premier league', 'champions league', 'world series', 'super bowl', ' vs ', ' v '] },
  { reason: 'shopping/deals', words: lex('coupon coupons'), phrases: ['black friday', 'cyber monday', 'prime day', 'deals', 'discount code', 'on sale'] },
  { reason: 'utility search', words: lex('powerball megamillions lottery outage login'), phrases: ['flight status', 'weather forecast', 'near me', 'time zone', 'opening hours', 'what time', 'mega millions', 'is down'] },
  { reason: 'celebrity/entertainment gossip', words: lex('girlfriend boyfriend divorce dating trailer premiere'), phrases: ['net worth', 'tickets', 'release date', 'box office', 'season finale'] },
  { reason: 'active politics', words: lex('election senator congressman trump biden harris democrat democrats republican republicans ballot'), phrases: ['prime minister'] },
  { reason: 'recent tragedy (sensitive)', words: lex('killed dies died shooting murder stabbing victim victims funeral obituary arrested'), phrases: [] },
];

export interface ScoringInput {
  title: string;
  geo: string[];
  categoryHint?: string | null;
  mentionCount: number;
  signal: {
    sourceType?: string;
    maxTraffic?: number;
    traffic?: number;
    newsCount?: number;
    news?: { source?: string }[];
    year?: number;
    wikiPages?: unknown[];
    sources?: string[];
  };
  sourceUrls: string[];
  /** Highest jaccard similarity to an existing in-production/qualified topic (0 = novel). */
  maxSimilarity: number;
  targetCountries: string[];
  weights: Record<string, number>;
  allowedCategories: string[];
}

export interface ScoringResult {
  components: Record<'trending' | 'audience' | 'storytelling' | 'sources' | 'animation' | 'originality', number>;
  total: number;
  category: string | null;
  categoryHits: string[];
  rejectReason?: string;
  explanation: string[];
}

const clamp = (n: number) => Math.max(0, Math.min(1, n));
const REPUTABLE_HOSTS = ['nasa.gov', 'si.edu', 'smithsonianmag.com', 'sciencedaily.com', 'bbc.co.uk', 'bbc.com', 'wikipedia.org', 'nature.com', 'nationalgeographic.com', 'reuters.com', 'apnews.com', 'esa.int', 'noaa.gov', 'nih.gov'];

function host(u: string): string {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function classify(title: string, hint?: string | null, allowed?: string[]): { category: string | null; hits: string[]; strength: number } {
  const tokens = new Set(tokenize(title));
  let best: { category: string | null; hits: string[] } = { category: null, hits: [] };
  for (const [cat, words] of Object.entries(CATEGORY_LEXICON)) {
    if (allowed && !allowed.includes(cat)) continue;
    const hits = [...tokens].filter((t) => words.has(t));
    if (hits.length > best.hits.length) best = { category: cat, hits };
  }
  if (!best.category && hint && (!allowed || allowed.includes(hint))) return { category: hint, hits: [], strength: 0.35 };
  return { ...best, strength: clamp(best.hits.length ? 0.45 + 0.2 * best.hits.length : 0) };
}

export function rejectReason(title: string, sourceType?: string): string | undefined {
  if (sourceType === 'wikimedia_onthisday') return undefined;
  const tokens = new Set(tokenize(title));
  const cleaned = ` ${cleanText(title)} `;
  for (const rule of REJECT_RULES) {
    if (rule.words && [...tokens].some((t) => rule.words!.has(t))) return rule.reason;
    if (rule.phrases?.some((p) => cleaned.includes(p.startsWith(' ') ? p : ` ${p} `))) return rule.reason;
  }
  return undefined;
}

export function scoreTopic(i: ScoringInput): ScoringResult {
  const why: string[] = [];
  const type = i.signal.sourceType ?? 'unknown';
  const cls = classify(i.title, i.categoryHint, i.allowedCategories);
  const reject = rejectReason(i.title, type);

  // --- trending: how much attention the topic has right now -----------------
  let trending: number;
  if (type === 'google_trends') {
    const traffic = Number(i.signal.maxTraffic ?? i.signal.traffic ?? 0);
    trending = clamp(traffic > 0 ? Math.log10(traffic) / 6 : 0.2); // 1M+ searches → 1.0, 1K → 0.5
    why.push(`search traffic ~${traffic}`);
  } else if (type === 'wikimedia_onthisday') {
    trending = 0.5; // anniversary hook (date-relevant, evergreen)
    why.push('anniversary today');
  } else {
    trending = 0.45; // fresh article in an allowlisted publication
    why.push('fresh article');
  }
  const geoCount = i.geo.filter((g) => g !== 'GLOBAL').length;
  trending = clamp(trending + Math.min(0.25, 0.05 * (i.mentionCount - 1)) + (geoCount > 1 ? 0.1 * (geoCount - 1) : 0));

  // --- audience: overlap with target countries ------------------------------
  const targets = i.geo.filter((g) => i.targetCountries.includes(g)).length;
  const audience = i.geo.includes('GLOBAL') ? clamp(0.6 + 0.1 * targets) : clamp(targets / Math.max(1, i.targetCountries.length) + 0.25 * Math.min(1, targets));

  // --- storytelling: channel-fit prior --------------------------------------
  let storytelling = cls.strength;
  if (typeof i.signal.year === 'number' && i.signal.year < 1950) storytelling += 0.15;
  if (/\b(mystery|secret|lost|first|why|how|strange|forgotten)\b/i.test(i.title)) storytelling += 0.1;
  storytelling = clamp(storytelling);
  if (cls.category) why.push(`category ${cls.category}${cls.hits.length ? ` (${cls.hits.join(', ')})` : ' (hint)'}`);

  // --- sources: availability of reliable references -------------------------
  const hosts = new Set(i.sourceUrls.map(host).filter(Boolean));
  const reputable = [...hosts].filter((h) => REPUTABLE_HOSTS.some((r) => h === r || h.endsWith(`.${r}`))).length;
  const wikiPages = i.signal.wikiPages?.length ?? 0;
  const sources = clamp(0.15 * hosts.size + 0.25 * reputable + 0.15 * Math.min(3, wikiPages));
  why.push(`${hosts.size} source hosts (${reputable} reputable)`);

  // --- animation feasibility prior ------------------------------------------
  const animation = cls.category ? (ANIMATION_PRIOR[cls.category] ?? 0.5) : 0.35;

  // --- originality ------------------------------------------------------------
  const originality = clamp(1 - i.maxSimilarity);

  const components = {
    trending: round2(trending),
    audience: round2(audience),
    storytelling: round2(storytelling),
    sources: round2(sources),
    animation: round2(animation),
    originality: round2(originality),
  };
  const weightSum = Object.values(i.weights).reduce((a, b) => a + b, 0) || 1;
  let total = 0;
  for (const [k, v] of Object.entries(components)) total += (i.weights[k] ?? 0) * v;
  total = round2((total / weightSum) * 100);

  return { components, total, category: cls.category, categoryHits: cls.hits, rejectReason: reject, explanation: why };
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

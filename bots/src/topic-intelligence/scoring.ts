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
  it_ai: lex('ai artificial intelligence llm llms chatgpt gpt claude gemini openai anthropic deepseek perplexity cursor agent agents agentic automation automate software developer developers dev programming python typescript javascript react node cloud aws azure gcp cyber cybersecurity chip chips gpu nvidia semiconductor tech technology api model models rag ml machine deep neural robotics saas coding devops'),
  incidents: lex('scam scams scammer fraud fraudster ponzi heist hack hacked hacker breach rugpull laundering scandal meltdown bankruptcy bankrupt collapse collapsed insolvency embezzlement'),
  genz_trading: lex('trader traders trading crypto bitcoin btc eth ethereum solana xrp stock stocks nifty sensex banknifty nasdaq sp500 dow options futures forex candlestick chart charts bull bullish bear bearish market markets fintech defi portfolio hedge etf ipo daytrading scalping swing liquidity altcoin altcoins memecoin sebi sec binance zerodha groww robinhood'),
  business_founders: lex('business businessman businessmen entrepreneur entrepreneurship startup startups founder founders ceo b2b b2c revenue profit margin scaling scale unicorn venture vc funding valuation pitch brand branding marketing sales ecommerce dropshipping agency bootstrap franchise management strategy moat acquisition apple google microsoft meta amazon tesla stripe shopify figma vercel tata infosys tcs reliance'),
  money_making: lex('money wealth income passive hustle sidehustle monetize monetization earn earning earnings roi dividend dividends compounding cashflow finance financial invest investing investment millionaire billionaire creator youtube affiliate budget debt tax taxes saving savings rich'),
  students_career: lex('student students college university campus placement placements internship internships resume cv interview interviews skill skills upskill freelance freelancing learn learning study career job jobs hiring layoff layoffs fresher freshers grad graduate scholarship edtech bootcamp exam exams roadmap'),
};

/** Multi-word niche phrases and case-sensitive tokens (e.g. "IT") that complement single-token matching. */
const NICHE_PHRASES: Record<string, string[]> = {
  it_ai: ['information technology', 'it sector', 'it industry', 'it jobs', 'it career', 'it company', 'it companies', 'ai agent', 'ai agents', 'ai tool', 'ai tools', 'gen ai', 'generative ai', 'machine learning', 'deep learning', 'data science', 'software engineer', 'web development', 'cloud computing'],
  incidents: ['rug pull', 'market crash', 'stock market crash', 'crypto crash', 'flash crash', 'bank run', 'insider trading', 'pump and dump', 'data breach', 'ponzi scheme', 'financial fraud', 'accounting fraud'],
  genz_trading: ['gen z', 'gen-z', 'stock market', 'share market', 'crypto trading', 'day trading', 'swing trading', 'algo trading', 'options trading', 'risk management', 'price action', 'mutual fund', 'mutual funds', 'sip'],
  business_founders: ['business model', 'case study', 'venture capital', 'angel investor', 'product market fit', 'go to market', 'small business', 'online business'],
  money_making: ['make money', 'making money', 'earn money', 'side hustle', 'passive income', 'financial freedom', 'wealth building', 'personal finance', 'creator economy', 'youtube automation', 'high income', 'cash flow'],
  students_career: ['college students', 'for students', 'study tips', 'study hacks', 'campus placement', 'tech career', 'coding interview', 'first job'],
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
  technology: 0.7,
  psychology: 0.55,
  economics: 0.6,
  it_ai: 0.8,
  incidents: 0.75,
  genz_trading: 0.75,
  business_founders: 0.75,
  money_making: 0.7,
  students_career: 0.75,
};

/**
 * Off-channel / brand-unsafe topics: rejected outright with a reason.
 * `words` match single stemmed tokens, `phrases` match whole cleaned phrases.
 * Rules apply to current-news sources only: historical events ("first FIFA
 * World Cup", "the New Deal") from the anniversary feed are judged on merit.
 */
export const REJECT_RULES: { reason: string; words?: Set<string>; phrases?: string[] }[] = [
  { reason: 'AI-related (channel excludes AI topics)', words: lex('ai chatgpt openai llm llms gpt genai copilot anthropic deepseek perplexity gemini chatbot chatbots'), phrases: ['artificial intelligence', 'machine learning', 'generative ai', 'ai agent', 'ai agents'] },
  { reason: 'sports', words: lex('nfl nba mlb nhl ufc wwe epl soccer basketball baseball cricket ipl t20 fifa olympics wimbledon championship championships tournament darts tennis golf f1 formula football badminton hockey boxing match scoreboard league playoff playoffs quarterback touchdown lakers knicks warriors yankees'), phrases: ['premier league', 'champions league', 'world series', 'super bowl', 'world cup', 'grand prix', ' vs ', ' v '] },
  { reason: 'shopping/deals', words: lex('coupon coupons'), phrases: ['black friday', 'cyber monday', 'prime day', 'deals', 'discount code', 'on sale'] },
  { reason: 'utility search', words: lex('powerball megamillions lottery outage login'), phrases: ['flight status', 'weather forecast', 'near me', 'time zone', 'opening hours', 'what time', 'mega millions', 'is down'] },
  { reason: 'celebrity/entertainment gossip', words: lex('girlfriend boyfriend divorce dating trailer teaser premiere bollywood hollywood tollywood kardashian oscar grammy'), phrases: ['net worth', 'tickets', 'release date', 'box office', 'season finale', 'bigg boss'] },
  { reason: 'active politics', words: lex('election senator senate congress congressman parliament legislative trump biden harris democrat democrats republican republicans ballot'), phrases: ['prime minister'] },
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
    news?: { title?: string; source?: string }[];
    summary?: string;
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
  /** When true, topics with no keyword/phrase match in allowed niche categories are rejected as off-niche. */
  requireNicheMatch?: boolean;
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
const REPUTABLE_HOSTS = [
  'nasa.gov', 'si.edu', 'smithsonianmag.com', 'sciencedaily.com', 'bbc.co.uk', 'bbc.com', 'wikipedia.org',
  'nature.com', 'nationalgeographic.com', 'reuters.com', 'apnews.com', 'esa.int', 'noaa.gov', 'nih.gov',
  'techcrunch.com', 'arstechnica.com', 'technologyreview.com', 'venturebeat.com', 'cnbc.com', 'coindesk.com',
  'entrepreneur.com', 'inc.com', 'bloomberg.com', 'ft.com', 'economist.com', 'forbes.com', 'hbr.org',
  'github.com', 'openai.com', 'anthropic.com', 'deepmind.google', 'blog.google', 'news.ycombinator.com',
];

function host(u: string): string {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function classify(title: string, hint?: string | null, allowed?: string[], contextText?: string): { category: string | null; hits: string[]; strength: number } {
  const allowedList = allowed && allowed.length ? allowed : undefined;
  const combined = contextText ? `${title} ${contextText}` : title;
  const tokens = new Set(tokenize(combined));
  const cleaned = ` ${cleanText(combined)} `;
  let best: { category: string | null; hits: string[] } = { category: null, hits: [] };
  for (const [cat, words] of Object.entries(CATEGORY_LEXICON)) {
    if (allowedList && !allowedList.includes(cat)) continue;
    const hits = [...tokens].filter((t) => words.has(t));
    for (const phrase of NICHE_PHRASES[cat] ?? []) {
      if (cleaned.includes(` ${phrase} `)) hits.push(phrase);
    }
    if (cat === 'it_ai' && /\bIT\b/.test(combined)) hits.push('IT');
    const uniqueHits = [...new Set(hits)];
    if (uniqueHits.length > best.hits.length) best = { category: cat, hits: uniqueHits };
  }
  if (!best.category && hint && (!allowedList || allowedList.includes(hint))) return { category: hint, hits: [], strength: 0.35 };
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
  const newsContext = [
    i.signal.summary ?? '',
    ...(i.signal.news ?? []).map((n) => n.title ?? ''),
  ].filter(Boolean).join(' ');
  const cls = classify(i.title, i.categoryHint, i.allowedCategories, newsContext || undefined);
  let reject = rejectReason(i.title, type);
  if (!reject && type === 'google_trends') {
    if (i.sourceUrls.some((u) => /\/\/([^/]+\.)?espn\.|\/sport(s)?\//i.test(u)) || (newsContext && rejectReason(newsContext, type) === 'sports')) {
      reject = 'sports';
    }
  }
  if (!reject && i.requireNicheMatch && (!cls.category || cls.hits.length === 0)) {
    reject = 'off-niche (requires Gen Z, trading, money, study/career or financial incidents)';
  }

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
    trending = 0.55; // fresh article in an allowlisted niche publication
    why.push('fresh article');
  }
  const geoCount = i.geo.filter((g) => g !== 'GLOBAL').length;
  trending = clamp(trending + Math.min(0.25, 0.05 * (i.mentionCount - 1)) + (geoCount > 1 ? 0.1 * (geoCount - 1) : 0));

  // --- audience: overlap with target countries ------------------------------
  const targets = i.geo.filter((g) => i.targetCountries.includes(g)).length;
  const audience = i.geo.includes('GLOBAL') ? clamp(0.65 + 0.1 * targets) : clamp(targets / Math.max(1, i.targetCountries.length) + 0.25 * Math.min(1, targets));

  // --- storytelling: channel-fit prior --------------------------------------
  let storytelling = cls.strength;
  if (typeof i.signal.year === 'number' && i.signal.year < 1950) storytelling += 0.15;
  if (/\b(mystery|secret|lost|first|why|how|strange|forgotten|guide|blueprint|strategy|make|earn|build|crash|boom)\b/i.test(i.title)) storytelling += 0.1;
  storytelling = clamp(storytelling);
  if (cls.category) why.push(`category ${cls.category}${cls.hits.length ? ` (${cls.hits.join(', ')})` : ' (hint)'}`);
  if (reject) why.push(`rejected: ${reject}`);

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

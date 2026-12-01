import { describe, expect, it } from 'vitest';
import { classify, rejectReason, scoreTopic, type ScoringInput } from '../../bots/src/topic-intelligence/scoring.js';

const base: Omit<ScoringInput, 'title' | 'signal' | 'geo' | 'sourceUrls'> = {
  mentionCount: 1,
  maxSimilarity: 0,
  targetCountries: ['US', 'GB', 'CA', 'AU'],
  weights: { trending: 25, audience: 20, storytelling: 20, sources: 15, animation: 10, originality: 10 },
  allowedCategories: ['unusual_history', 'ancient_civilizations', 'space_mysteries', 'scientific_discoveries', 'historical_mysteries', 'forgotten_inventions', 'geography', 'human_achievements', 'true_stories', 'psychology', 'economics', 'technology'],
};

describe('topic scoring (heuristic-v1)', () => {
  it('classifies channel categories', () => {
    expect(classify('Howard Carter enters the tomb of Tutankhamun in Egypt').category).toBe('ancient_civilizations');
    expect(classify('NASA telescope spots comet near Jupiter').category).toBe('space_mysteries');
  });

  it('rejects off-channel current-news topics but not historical events', () => {
    expect(rejectReason('lakers vs warriors', 'google_trends')).toBe('sports');
    expect(rejectReason('sunday post thanksgiving flight status', 'google_trends')).toBe('utility search');
    expect(rejectReason('black friday deals 2026', 'google_trends')).toBe('shopping/deals');
    expect(rejectReason('Wright brothers first flight', 'google_trends')).toBeUndefined();
    expect(rejectReason('The New Deal explained', 'rss:x')).toBeUndefined();
    expect(rejectReason('red dead redemption 2', 'google_trends')).not.toBe('recent tragedy (sensitive)');
    expect(rejectReason('Gandhi is assassinated and dies in Delhi', 'wikimedia_onthisday')).toBeUndefined();
  });

  it('scores a strong evergreen history topic above a weak trend', () => {
    const history = scoreTopic({
      ...base,
      title: 'Howard Carter enters the tomb of Tutankhamun in Egypt',
      geo: ['GLOBAL'],
      signal: { sourceType: 'wikimedia_onthisday', year: 1922, wikiPages: [{}, {}] },
      sourceUrls: ['https://en.wikipedia.org/wiki/Tutankhamun', 'https://en.wikipedia.org/wiki/Howard_Carter'],
    });
    const weak = scoreTopic({
      ...base,
      title: 'paul walker',
      geo: ['US'],
      signal: { sourceType: 'google_trends', maxTraffic: 200 },
      sourceUrls: [],
    });
    expect(history.total).toBeGreaterThan(weak.total);
    expect(history.total).toBeGreaterThanOrEqual(62);
    expect(weak.total).toBeLessThan(62);
    for (const v of Object.values(history.components)) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('is deterministic and penalises similarity to existing productions', () => {
    const input: ScoringInput = { ...base, title: 'Comet discovered near Jupiter', geo: ['GLOBAL'], signal: { sourceType: 'rss' }, sourceUrls: ['https://www.nasa.gov/x'] };
    expect(scoreTopic(input)).toEqual(scoreTopic(input));
    expect(scoreTopic({ ...input, maxSimilarity: 0.9 }).total).toBeLessThan(scoreTopic(input).total);
  });

  it('matches target niche audiences and rejects off-niche random topics when requireNicheMatch is enabled', () => {
    const nicheAllowed = ['it_ai', 'genz_trading', 'business_founders', 'money_making', 'students_career'];
    const nicheBase = {
      ...base,
      targetCountries: ['IN', 'US', 'GB', 'CA', 'AU'],
      allowedCategories: nicheAllowed,
      requireNicheMatch: true,
    };

    const aiTopic = scoreTopic({
      ...nicheBase,
      title: 'OpenAI launches new AI coding agent for IT developers',
      geo: ['GLOBAL'],
      signal: { sourceType: 'rss:techcrunch-ai' },
      sourceUrls: ['https://techcrunch.com/ai-agent'],
    });
    expect(aiTopic.rejectReason).toBeUndefined();
    expect(aiTopic.category).toBe('it_ai');
    expect(aiTopic.total).toBeGreaterThanOrEqual(62);

    const tradingTopic = scoreTopic({
      ...nicheBase,
      title: 'How Gen Z traders manage risk in Nifty and crypto options',
      geo: ['IN'],
      signal: { sourceType: 'google_trends', maxTraffic: 50000 },
      sourceUrls: ['https://www.cnbc.com/markets'],
    });
    expect(tradingTopic.rejectReason).toBeUndefined();
    expect(tradingTopic.category).toBe('genz_trading');

    const bizTopic = classify('How SaaS startup founders scale B2B revenue and profit margins', null, nicheAllowed);
    expect(bizTopic.category).toBe('business_founders');

    const moneyTopic = classify('5 passive income side hustles to make money with automation', null, nicheAllowed);
    expect(moneyTopic.category).toBe('money_making');

    const studentTopic = classify('Top AI skills for college students preparing for campus placements', null, nicheAllowed);
    expect(studentTopic.category).toBe('students_career');

    const offNiche = scoreTopic({
      ...nicheBase,
      title: 'Best pasta recipe for Sunday family dinner',
      geo: ['US'],
      signal: { sourceType: 'google_trends', maxTraffic: 200000 },
      sourceUrls: ['https://example.com/pasta'],
    });
    expect(offNiche.rejectReason).toMatch(/off-niche/);

    const cricket = scoreTopic({
      ...nicheBase,
      title: 'IPL cricket match live score highlights',
      geo: ['IN'],
      signal: { sourceType: 'google_trends', maxTraffic: 500000 },
      sourceUrls: ['https://example.com/ipl'],
    });
    expect(cricket.rejectReason).toBe('sports');
  });
});

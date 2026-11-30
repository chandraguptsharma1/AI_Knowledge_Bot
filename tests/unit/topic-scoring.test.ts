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
});

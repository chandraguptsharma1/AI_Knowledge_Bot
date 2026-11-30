import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseArticleFeed, parseGoogleTrendsRss, parseOnThisDay, parseTraffic } from '../../bots/src/trend-hunter/parsers.js';
import { expandUrl } from '../../bots/src/trend-hunter/handler.js';

// Hand-written fixtures in tests/fixtures/feeds (NOT live data). Live feeds are verified separately.
const fx = (f: string) => readFileSync(join(__dirname, '../fixtures/feeds', f), 'utf8');

describe('trend source parsers', () => {
  it('parses Google Trends RSS with traffic and news items, dropping unsafe URLs', () => {
    const items = parseGoogleTrendsRss(fx('google-trends-us.xml'), 'US');
    expect(items).toHaveLength(2);
    expect(items[0]!.keyword).toBe('james webb telescope');
    expect(items[0]!.signal.traffic).toBe(200_000);
    expect(items[0]!.signal.newsCount).toBe(2);
    expect(items[0]!.sourceUrls).toContain('https://www.nasa.gov/webb/strange-galaxy');
    expect(items[1]!.sourceUrls).toEqual([]); // javascript: URL rejected
  });

  it('parses RSS 2.0 and Atom article feeds and strips HTML', () => {
    const rss = parseArticleFeed(fx('article-feed.xml'), 'GLOBAL', 'rss:test', 'scientific_discoveries');
    expect(rss).toHaveLength(1);
    expect(rss[0]!.title).toBe('Ancient Roman shipwreck found with intact cargo');
    expect(rss[0]!.signal.summary).toBe('Archaeologists discovered...');
    const atom = parseArticleFeed(fx('atom-feed.xml'), 'GLOBAL');
    expect(atom[0]!.sourceUrls).toEqual(['https://example.org/comet']);
  });

  it('parses Wikimedia on-this-day events with wiki page references', () => {
    const items = parseOnThisDay(fx('onthisday.json'));
    expect(items).toHaveLength(2);
    expect(items[1]!.signal.year).toBe(1922);
    expect(items[1]!.signal.wikiPages).toHaveLength(2);
  });

  it('parses traffic labels and expands date placeholders', () => {
    expect(parseTraffic('1000+')).toBe(1000);
    expect(parseTraffic('2M+')).toBe(2_000_000);
    expect(expandUrl('x/{MM}/{DD}', new Date(Date.UTC(2026, 0, 5)))).toBe('x/01/05');
  });
});

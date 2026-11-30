import { XMLParser } from 'fast-xml-parser';

/** A normalised observation from any discovery source. */
export interface TrendItem {
  /** Keyword / headline as published by the source. */
  keyword: string;
  /** Proposed topic title. */
  title: string;
  geo: string;
  sourceUrls: string[];
  categoryHint?: string;
  signal: {
    sourceType: string;
    traffic?: number;
    trafficLabel?: string;
    newsCount?: number;
    news?: { title: string; url: string; source?: string }[];
    publishedAt?: string;
    year?: number;
    summary?: string;
    wikiPages?: { title: string; url: string }[];
  };
}

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: true,
  processEntities: true,
  htmlEntities: true,
  // Never expand external entities/DTDs (fast-xml-parser does not resolve them).
});

const arr = <T>(v: T | T[] | undefined | null): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);

function text(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v).trim();
  if (typeof v === 'object' && '#text' in (v as Record<string, unknown>)) return String((v as Record<string, unknown>)['#text']).trim();
  return '';
}

export function stripHtml(s: string): string {
  return s
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#8217;|&rsquo;/g, '’')
    .replace(/&#8216;|&lsquo;/g, '‘')
    .replace(/&#8220;|&#8221;|&ldquo;|&rdquo;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
}

function safeUrl(u: string): string | undefined {
  try {
    const url = new URL(u);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

/** "1000+" → 1000, "200K+" → 200000, "2M+" → 2000000. */
export function parseTraffic(label: string): number | undefined {
  const m = /([\d.,]+)\s*([KMB])?/i.exec(label.replace(/,/g, ''));
  if (!m) return undefined;
  const mult = { K: 1e3, M: 1e6, B: 1e9 }[(m[2] ?? '').toUpperCase() as 'K' | 'M' | 'B'] ?? 1;
  const n = Number(m[1]) * mult;
  return Number.isFinite(n) ? Math.round(n) : undefined;
}

/** Google Trends "Daily Search Trends" RSS (https://trends.google.com/trending/rss?geo=XX). */
export function parseGoogleTrendsRss(body: string, geo: string): TrendItem[] {
  const doc = xml.parse(body);
  const items = arr(doc?.rss?.channel?.item);
  return items
    .map((it: Record<string, unknown>): TrendItem | undefined => {
      const keyword = text(it.title);
      if (!keyword) return undefined;
      const trafficLabel = text(it['ht:approx_traffic']);
      const news = arr(it['ht:news_item'] as Record<string, unknown>[])
        .map((n) => ({
          title: stripHtml(text(n['ht:news_item_title'])),
          url: safeUrl(text(n['ht:news_item_url'])) ?? '',
          source: text(n['ht:news_item_source']) || undefined,
        }))
        .filter((n) => n.title && n.url);
      return {
        keyword,
        title: keyword,
        geo,
        sourceUrls: news.map((n) => n.url),
        signal: {
          sourceType: 'google_trends',
          trafficLabel,
          traffic: parseTraffic(trafficLabel),
          newsCount: news.length,
          news,
          publishedAt: text(it.pubDate) || undefined,
        },
      };
    })
    .filter((x): x is TrendItem => !!x);
}

/** Generic RSS 2.0 / Atom feed of articles (NASA, Smithsonian, ScienceDaily, BBC…). */
export function parseArticleFeed(body: string, geo: string, sourceType = 'rss', categoryHint?: string): TrendItem[] {
  const doc = xml.parse(body);
  const rssItems = arr(doc?.rss?.channel?.item ?? doc?.['rdf:RDF']?.item);
  const atomEntries = arr(doc?.feed?.entry);
  const out: TrendItem[] = [];

  for (const it of rssItems as Record<string, unknown>[]) {
    const title = stripHtml(text(it.title));
    const link = safeUrl(text(it.link) || text(it.guid));
    if (!title || !link) continue;
    out.push({
      keyword: title,
      title,
      geo,
      categoryHint,
      sourceUrls: [link],
      signal: {
        sourceType,
        publishedAt: text(it.pubDate) || text(it['dc:date']) || undefined,
        summary: stripHtml(text(it.description)).slice(0, 600) || undefined,
        newsCount: 1,
      },
    });
  }
  for (const e of atomEntries as Record<string, unknown>[]) {
    const title = stripHtml(text(e.title));
    const links = arr(e.link as Record<string, string>[]);
    const href = links.find((l) => !l['@_rel'] || l['@_rel'] === 'alternate')?.['@_href'] ?? links[0]?.['@_href'];
    const link = href ? safeUrl(href) : undefined;
    if (!title || !link) continue;
    out.push({
      keyword: title,
      title,
      geo,
      categoryHint,
      sourceUrls: [link],
      signal: {
        sourceType,
        publishedAt: text(e.updated) || text(e.published) || undefined,
        summary: stripHtml(text(e.summary) || text(e.content)).slice(0, 600) || undefined,
        newsCount: 1,
      },
    });
  }
  return out;
}

interface OnThisDayPage {
  title?: string;
  normalizedtitle?: string;
  titles?: { normalized?: string };
  extract?: string;
  content_urls?: { desktop?: { page?: string } };
}

/** Wikimedia "On this day" feed (selected events) — evergreen history hooks. */
export function parseOnThisDay(body: string): TrendItem[] {
  const doc = JSON.parse(body) as { selected?: { text?: string; year?: number; pages?: OnThisDayPage[] }[] };
  return (doc.selected ?? [])
    .map((ev): TrendItem | undefined => {
      const t = (ev.text ?? '').trim();
      if (!t) return undefined;
      const pages = (ev.pages ?? [])
        .map((p) => ({
          title: p.titles?.normalized ?? p.normalizedtitle ?? p.title ?? '',
          url: safeUrl(p.content_urls?.desktop?.page ?? '') ?? '',
          extract: p.extract,
        }))
        .filter((p) => p.title && p.url);
      return {
        keyword: t,
        title: t.length > 200 ? `${t.slice(0, 197)}…` : t,
        geo: 'GLOBAL',
        categoryHint: 'unusual_history',
        sourceUrls: pages.map((p) => p.url),
        signal: {
          sourceType: 'wikimedia_onthisday',
          year: ev.year,
          summary: pages[0]?.extract?.slice(0, 600),
          wikiPages: pages.map(({ title, url }) => ({ title, url })),
          newsCount: 0,
        },
      };
    })
    .filter((x): x is TrendItem => !!x);
}

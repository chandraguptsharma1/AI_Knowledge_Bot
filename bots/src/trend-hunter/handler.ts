import { getSetting, recordScanRun, registerTopic, upsertTrend } from '@tkt/database';
import { RateLimitedError, syncTrendSchedule, type BotHandler, type NextJob } from '@tkt/queue-sdk';
import { safeFetch } from '../lib/http.js';
import { parseArticleFeed, parseGoogleTrendsRss, parseOnThisDay, type TrendItem } from './parsers.js';

export interface TrendSource {
  id: string;
  type: 'google_trends' | 'rss' | 'wikimedia_onthisday';
  geo: string;
  url: string;
  enabled: boolean;
  maxItems?: number;
  categoryHint?: string;
}

export interface TrendScanPayload extends Record<string, unknown> {
  trigger?: 'schedule' | 'manual' | 'test';
  /** Restrict to these source ids. */
  sourceIds?: string[];
  /** Unique per manual request so it isn't de-duplicated against older scans. */
  requestId?: string;
}

export interface SourceResult {
  sourceId: string;
  status: 'ok' | 'error';
  itemsSeen: number;
  trendsNew: number;
  topicsNew: number;
  merged: number;
  duplicates: number;
  error?: string;
  ms: number;
}

/** Expand {MM}/{DD} (UTC) placeholders, used by the Wikimedia "on this day" feed. */
export function expandUrl(url: string, now = new Date()): string {
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  return url.replace('{MM}', mm).replace('{DD}', dd);
}

export function parseSource(src: TrendSource, body: string): TrendItem[] {
  switch (src.type) {
    case 'google_trends':
      return parseGoogleTrendsRss(body, src.geo);
    case 'wikimedia_onthisday':
      return parseOnThisDay(body);
    case 'rss':
      return parseArticleFeed(body, src.geo, `rss:${src.id}`, src.categoryHint);
    default:
      throw new Error(`unknown source type ${(src as TrendSource).type}`);
  }
}

export const trendHunterHandler: BotHandler<TrendScanPayload> = async (ctx) => {
  const all = await getSetting<TrendSource[]>('trends.sources', []);
  const wanted = ctx.payload.sourceIds?.length ? new Set(ctx.payload.sourceIds) : null;
  const sources = all.filter((s) => s.enabled && (!wanted || wanted.has(s.id)));
  if (!sources.length) return { output: { message: 'no enabled sources', sources: [] } };

  const results: SourceResult[] = [];
  const next: NextJob[] = [];
  let rateLimited: RateLimitedError | undefined;

  for (const [i, src] of sources.entries()) {
    ctx.signal.throwIfAborted();
    const started = Date.now();
    const r: SourceResult = { sourceId: src.id, status: 'ok', itemsSeen: 0, trendsNew: 0, topicsNew: 0, merged: 0, duplicates: 0, ms: 0 };
    let httpStatus: number | undefined;
    try {
      const res = await safeFetch(expandUrl(src.url), { signal: ctx.signal, maxBytes: 4 * 1024 * 1024 });
      httpStatus = res.status;
      const items = parseSource(src, res.text).slice(0, src.maxItems ?? 25);
      r.itemsSeen = items.length;

      for (const item of items) {
        const sourceKey = src.type === 'rss' ? `rss:${src.id}` : src.type;
        const { trend, inserted } = await upsertTrend({
          source: sourceKey,
          keyword: item.keyword,
          geo: item.geo,
          signal: item.signal as Record<string, unknown>,
          sourceUrls: item.sourceUrls,
        });
        if (inserted) r.trendsNew++;

        const outcome = await registerTopic({
          title: item.title,
          category: item.categoryHint ?? null,
          geo: [item.geo],
          trendId: trend.id,
          sourceUrls: item.sourceUrls,
          signal: {
            ...item.signal,
            sources: [src.id],
            maxTraffic: item.signal.traffic ?? 0,
          },
        });
        if (outcome.kind === 'created') {
          r.topicsNew++;
          next.push({
            queue: 'topic-scoring',
            envelope: { stage: 'topic-score', payload: { topicId: outcome.topic.id }, requestedBy: 'bot:trend-hunter' },
          });
        } else if (outcome.kind === 'merged') {
          r.merged++;
        } else {
          r.duplicates++;
        }
      }
    } catch (err) {
      r.status = 'error';
      r.error = (err as Error).message;
      if (err instanceof RateLimitedError) rateLimited = err;
      console.warn(`[trend-hunter] source ${src.id} failed: ${r.error}`);
      await ctx.log('warn', `source ${src.id} failed: ${r.error}`);
    }
    r.ms = Date.now() - started;
    results.push(r);
    await recordScanRun({
      jobId: ctx.job.id,
      sourceId: src.id,
      sourceType: src.type,
      status: r.status,
      httpStatus,
      itemsSeen: r.itemsSeen,
      trendsNew: r.trendsNew,
      topicsNew: r.topicsNew,
      duplicates: r.duplicates + r.merged,
      error: r.error,
      durationMs: r.ms,
    });
    await ctx.progress(Math.round(((i + 1) / sources.length) * 100), src.id);
  }

  const ok = results.filter((r) => r.status === 'ok');
  if (!ok.length) {
    // Every source failed: let BullMQ retry (or delay if we were rate limited).
    if (rateLimited) throw rateLimited;
    throw new Error(`all ${results.length} trend sources failed: ${results.map((r) => `${r.sourceId}: ${r.error}`).join('; ')}`);
  }

  const totals = results.reduce(
    (a, r) => ({ items: a.items + r.itemsSeen, topicsNew: a.topicsNew + r.topicsNew, merged: a.merged + r.merged, duplicates: a.duplicates + r.duplicates }),
    { items: 0, topicsNew: 0, merged: 0, duplicates: 0 },
  );
  await ctx.log('info', `trend scan: ${totals.items} items, ${totals.topicsNew} new topics, ${totals.merged} merged, ${totals.duplicates} duplicates, ${results.length - ok.length} source errors`);
  return { output: { totals, sources: results }, next };
};

/** Called once when the trend-hunter process starts: keep the schedule in sync with settings. */
export async function trendHunterOnStart(): Promise<void> {
  const enabled = await getSetting<boolean>('trends.scheduler_enabled', true);
  const interval = await getSetting<number>('trends.interval_minutes', 120);
  const s = await syncTrendSchedule(enabled, interval);
  console.log(`[trend-hunter] schedule ${s ? `every ${Math.round((s.everyMs ?? 0) / 60000)} min` : 'disabled'}`);
}

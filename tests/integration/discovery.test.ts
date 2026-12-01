/**
 * Phase 2 discovery pipeline, end to end with REAL Postgres, Redis and spawned
 * bot processes (trend-hunter + topic-intelligence). Feeds are served by a local
 * HTTP server with generated fixture content so the test is deterministic and
 * never hits the internet. (Live feeds are verified separately; see TEST_REPORT.md.)
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePool, getSetting, migrate, promoteTopic, query, setSetting, TopicPromotionError, type TopicRow } from '@tkt/database';
import { closeQueues, closeSharedRedis, enqueue, getQueue, syncTrendSchedule, TREND_QUEUE } from '@tkt/queue-sdk';
import { killAll, spawnBot, waitFor, waitForWorkers } from './helpers.js';

const N = `zq${Date.now().toString(36)}`; // unique token isolates this run's topics
let server: Server;
let base = '';
let savedSources: unknown;
let savedScheduler: unknown;
let savedInterval: unknown;
let savedCategories: unknown;
let savedNicheFilter: unknown;

const gt = (titles: { t: string; traffic: string; urls: string[] }[]) => `<?xml version="1.0" encoding="UTF-8"?>
<rss xmlns:ht="https://trends.google.com/trending/rss" version="2.0"><channel><title>Daily Search Trends</title>
${titles
  .map(
    (x) => `<item><title>${x.t}</title><ht:approx_traffic>${x.traffic}</ht:approx_traffic>
${x.urls.map((u) => `<ht:news_item><ht:news_item_title>${x.t} news</ht:news_item_title><ht:news_item_url>${u}</ht:news_item_url><ht:news_item_source>Src</ht:news_item_source></ht:news_item>`).join('')}
</item>`,
  )
  .join('\n')}
</channel></rss>`;

const CARTER = `${N} howard carter tomb tutankhamun egypt discovery`;
const LAKERS = `${N} lakers vs warriors`;
const CARTER_FUZZY = `Howard Carter discovery of Tutankhamun tomb in Egypt ${N} revealed`;
const TELEGRAPH = `${N} First transatlantic telegraph message is sent`;

const ROUTES: Record<string, { type: string; body: () => string; status?: number }> = {
  '/gt-us': {
    type: 'application/rss+xml',
    body: () =>
      gt([
        { t: CARTER, traffic: '50K+', urls: ['https://www.bbc.com/news/a', 'https://www.nationalgeographic.com/b'] },
        { t: LAKERS, traffic: '500K+', urls: ['https://example.com/c'] },
      ]),
  },
  '/gt-gb': { type: 'application/rss+xml', body: () => gt([{ t: CARTER, traffic: '20K+', urls: ['https://www.bbc.co.uk/news/d'] }]) },
  '/rss': {
    type: 'application/rss+xml',
    body: () =>
      `<?xml version="1.0"?><rss version="2.0"><channel><title>x</title><item><title>${CARTER_FUZZY}</title><link>https://www.smithsonianmag.com/e</link></item></channel></rss>`,
  },
  '/otd': {
    type: 'application/json',
    body: () =>
      JSON.stringify({
        selected: [
          {
            text: TELEGRAPH,
            year: 1858,
            pages: [
              { titles: { normalized: 'Transatlantic telegraph cable' }, content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Transatlantic_telegraph_cable' } } },
              { titles: { normalized: 'Cyrus West Field' }, content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Cyrus_West_Field' } } },
            ],
          },
        ],
      }),
  },
  '/broken': { type: 'text/plain', body: () => 'gone', status: 404 },
};

const SOURCE_IDS = ['t-gt-us', 't-gt-gb', 't-rss', 't-otd', 't-broken'];

async function topicsOfRun(): Promise<TopicRow[]> {
  return query<TopicRow>(`SELECT * FROM topics WHERE title ILIKE $1 ORDER BY created_at`, [`%${N}%`]);
}

async function scan(): Promise<string> {
  const { jobId } = await enqueue(TREND_QUEUE, {
    stage: 'trend-scan',
    payload: { trigger: 'test', sourceIds: SOURCE_IDS, requestId: `${N}-${Math.random()}` },
    requestedBy: 'test',
  });
  const q = getQueue(TREND_QUEUE);
  await waitFor(async () => {
    const j = await q.getJob(jobId);
    const s = await j?.getState();
    if (s === 'failed') throw new Error(`scan failed: ${j?.failedReason}`);
    return s === 'completed';
  }, 60_000);
  return jobId;
}

beforeAll(async () => {
  await migrate(() => undefined);
  server = createServer((req, res) => {
    const r = ROUTES[req.url ?? ''];
    if (!r) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(r.status ?? 200, { 'Content-Type': r.type }).end(r.body());
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  savedSources = await getSetting('trends.sources', []);
  savedScheduler = await getSetting('trends.scheduler_enabled', true);
  savedInterval = await getSetting('trends.interval_minutes', 120);
  savedCategories = await getSetting('production.categories', []);
  savedNicheFilter = await getSetting('topics.niche_filter', null);
  await setSetting('trends.scheduler_enabled', false, 'test');
  await setSetting('production.categories', ['ancient_civilizations', 'forgotten_inventions', 'unusual_history'], 'test');
  await setSetting('topics.niche_filter', { enabled: false, requireNicheMatch: false, audiences: [] }, 'test');
  await setSetting(
    'trends.sources',
    [
      { id: 't-gt-us', type: 'google_trends', geo: 'US', url: `${base}/gt-us`, enabled: true },
      { id: 't-gt-gb', type: 'google_trends', geo: 'GB', url: `${base}/gt-gb`, enabled: true },
      { id: 't-rss', type: 'rss', geo: 'GLOBAL', url: `${base}/rss`, enabled: true },
      { id: 't-otd', type: 'wikimedia_onthisday', geo: 'GLOBAL', url: `${base}/otd`, enabled: true },
      { id: 't-broken', type: 'rss', geo: 'GLOBAL', url: `${base}/broken`, enabled: true },
    ],
    'test',
  );
  spawnBot('trend-hunter');
  spawnBot('topic-intelligence');
  await waitForWorkers(1, 'trend-hunter');
  await waitForWorkers(1, 'topic-intelligence');
}, 90_000);

afterAll(async () => {
  await killAll();
  const ids = (await topicsOfRun()).map((t) => t.id);
  if (ids.length) {
    await query(`DELETE FROM productions WHERE topic_id = ANY($1::uuid[])`, [ids]);
    await query(`DELETE FROM topics WHERE id = ANY($1::uuid[])`, [ids]);
  }
  await query(`DELETE FROM trends WHERE keyword ILIKE $1`, [`%${N}%`]);
  await query(`DELETE FROM trend_scan_runs WHERE source_id = ANY($1::text[])`, [SOURCE_IDS]);
  await setSetting('trends.sources', savedSources, 'test');
  await setSetting('trends.scheduler_enabled', savedScheduler, 'test');
  await setSetting('production.categories', savedCategories, 'test');
  if (savedNicheFilter !== null) await setSetting('topics.niche_filter', savedNicheFilter, 'test');
  await syncTrendSchedule(savedScheduler === true, Number(savedInterval));
  server.close();
  await closeQueues();
  await closeSharedRedis();
  await closePool();
}, 60_000);

describe('content discovery (Phase 2)', () => {
  let carter: TopicRow;

  it('trending topics enter the DB automatically, with per-source health (acceptance #1)', async () => {
    const jobId = await scan();
    const runs = await query<{ source_id: string; status: string; error: string | null }>(
      `SELECT source_id, status, error FROM trend_scan_runs WHERE job_id = $1`,
      [jobId],
    );
    expect(runs).toHaveLength(5);
    expect(runs.find((r) => r.source_id === 't-broken')!.status).toBe('error');
    expect(runs.filter((r) => r.status === 'ok')).toHaveLength(4);

    const trends = await query(`SELECT * FROM trends WHERE keyword ILIKE $1`, [`%${N}%`]);
    expect(trends.length).toBe(5); // carter@US, lakers@US, carter@GB, fuzzy@rss, telegraph@otd

    const topics = await topicsOfRun();
    const live = topics.filter((t) => t.status !== 'duplicate');
    expect(live.map((t) => t.title).sort()).toEqual([CARTER, LAKERS, TELEGRAPH].sort());
  });

  it('detects duplicate topics: exact merge across countries and fuzzy duplicates (acceptance #2)', async () => {
    const topics = await topicsOfRun();
    carter = topics.find((t) => t.title === CARTER)!;
    expect(carter.geo).toEqual(expect.arrayContaining(['GB', 'US'])); // plus GLOBAL from the fuzzy duplicate
    expect(carter.mention_count).toBeGreaterThanOrEqual(3); // US + GB + fuzzy duplicate
    const dup = topics.find((t) => t.status === 'duplicate')!;
    expect(dup.title).toBe(CARTER_FUZZY);
    expect(dup.duplicate_of).toBe(carter.id);
    expect(dup.duplicate_reason).toMatch(/jaccard|contained/);
  });

  it('Topic Intelligence scores every new topic and rejects off-channel ones', async () => {
    const scored = await waitFor(async () => {
      const t = (await topicsOfRun()).filter((x) => x.status !== 'duplicate');
      return t.every((x) => x.scored_at) ? t : undefined;
    }, 30_000);
    for (const t of scored) {
      expect(t.score_method).toBe('heuristic-v1');
      expect(Number(t.total_score)).toBeGreaterThan(0);
    }
    const lakers = scored.find((t) => t.title === LAKERS)!;
    expect(lakers.status).toBe('rejected');
    expect(lakers.notes).toMatch(/sports/);
    const telegraph = scored.find((t) => t.title === TELEGRAPH)!;
    expect(['scored', 'qualified']).toContain(telegraph.status);
    expect(telegraph.category).toBe('forgotten_inventions');
    carter = scored.find((t) => t.title === CARTER)!;
    expect(carter.category).toBe('ancient_civilizations');
  });

  it('re-running the scan is idempotent (no new topics, mentions merged)', async () => {
    const before = (await topicsOfRun()).length;
    await scan();
    const after = await topicsOfRun();
    expect(after.length).toBe(before);
    expect(after.find((t) => t.title === CARTER)!.mention_count).toBeGreaterThan(carter.mention_count);
  });

  it('approving a topic creates exactly one production at SCORED', async () => {
    const r = await promoteTopic(carter.id, 'test');
    const [p] = await query<{ state: string; topic_id: string }>(`SELECT state, topic_id FROM productions WHERE id = $1`, [r.productionId]);
    expect(p!.state).toBe('SCORED');
    expect(p!.topic_id).toBe(carter.id);
    await expect(promoteTopic(carter.id, 'test')).rejects.toBeInstanceOf(TopicPromotionError);
    const [t] = await query<{ status: string }>(`SELECT status FROM topics WHERE id = $1`, [carter.id]);
    expect(t!.status).toBe('in_production');
  });
});

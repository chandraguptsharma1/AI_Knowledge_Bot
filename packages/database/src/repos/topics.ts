import { compareTopics, fingerprint, normalizedKey } from '@tkt/shared-types';
import { getPool, query, queryOne, withTransaction, type Queryable } from '../pool.js';
import { getSetting } from './settings.js';
import { createProduction, transitionProduction } from './productions.js';

export interface TrendRow {
  id: string;
  source: string;
  keyword: string;
  keyword_norm: string;
  geo: string;
  signal: Record<string, unknown>;
  source_urls: string[];
  discovered_at: string;
  discovered_day: string;
}

export interface TopicRow {
  ai_assessment?: unknown;
  id: string;
  title: string;
  normalized_key: string;
  fingerprint: string[];
  category: string | null;
  geo: string[];
  trend_id: string | null;
  status: 'new' | 'scored' | 'qualified' | 'rejected' | 'duplicate' | 'in_production' | 'archived';
  scores: Record<string, unknown>;
  total_score: number | null;
  duplicate_of: string | null;
  duplicate_reason: string | null;
  decided_by: string | null;
  notes: string | null;
  mention_count: number;
  last_seen_at: string;
  signal: Record<string, unknown>;
  source_urls: string[];
  score_method: string | null;
  scored_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TrendInput {
  source: string;
  keyword: string;
  geo: string;
  signal: Record<string, unknown>;
  sourceUrls: string[];
}

/** Insert a trend observation; the same keyword/source/geo/day merges into one row. */
export async function upsertTrend(t: TrendInput, db: Queryable = getPool()): Promise<{ trend: TrendRow; inserted: boolean }> {
  const row = await queryOne<TrendRow & { inserted: boolean }>(
    `INSERT INTO trends (source, keyword, keyword_norm, geo, signal, source_urls)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6)
     ON CONFLICT (source, geo, keyword_norm, discovered_day) DO UPDATE
       SET signal = trends.signal || EXCLUDED.signal,
           source_urls = ARRAY(SELECT DISTINCT unnest(trends.source_urls || EXCLUDED.source_urls))
     RETURNING *, (xmax = 0) AS inserted`,
    [t.source, t.keyword.slice(0, 500), normalizedKey(t.keyword), t.geo, JSON.stringify(t.signal), t.sourceUrls.slice(0, 20)],
    db,
  );
  const { inserted, ...trend } = row!;
  return { trend, inserted };
}

export interface TopicInput {
  title: string;
  category?: string | null;
  geo: string[];
  trendId?: string | null;
  signal?: Record<string, unknown>;
  sourceUrls?: string[];
}

export type RegisterOutcome =
  | { kind: 'created'; topic: TopicRow }
  | { kind: 'merged'; topic: TopicRow; reason: string }
  | { kind: 'duplicate'; topic: TopicRow; of: { type: 'topic' | 'production'; id: string; title: string }; reason: string };

function mergeSignal(existing: Record<string, unknown>, incoming: Record<string, unknown> | undefined) {
  if (!incoming) return existing;
  const sources = new Set<string>([...((existing.sources as string[]) ?? []), ...((incoming.sources as string[]) ?? [])]);
  return {
    ...existing,
    ...incoming,
    maxTraffic: Math.max(Number(existing.maxTraffic ?? 0), Number(incoming.maxTraffic ?? 0)),
    newsCount: Math.max(Number(existing.newsCount ?? 0), Number(incoming.newsCount ?? 0)),
    sources: [...sources],
  };
}

/**
 * Register a discovered topic with duplicate detection (acceptance test #2):
 *  1. exact: same normalized key as a live topic → merged (mention_count++, geo union)
 *  2. fuzzy: token-set Jaccard / containment vs recent topics → stored as 'duplicate'
 *  3. fuzzy vs active productions' titles → stored as 'duplicate'
 *  4. otherwise a new topic (status 'new').
 */
export async function registerTopic(input: TopicInput, db: Queryable = getPool()): Promise<RegisterOutcome> {
  const title = input.title.trim().slice(0, 300);
  const key = normalizedKey(title);
  const fp = fingerprint(title);
  const threshold = Number(await getSetting('topics.duplicate_jaccard', 0.6, db));
  const windowDays = Number(await getSetting('topics.dedup_window_days', 120, db));
  const urls = (input.sourceUrls ?? []).slice(0, 20);

  return withTransaction(async (c) => {
    // Serialise registration per key so concurrent scans can't double insert.
    await query('SELECT pg_advisory_xact_lock(hashtext($1))', [key], c);

    const exact = await queryOne<TopicRow>(
      `SELECT * FROM topics WHERE normalized_key = $1 AND status <> 'duplicate' FOR UPDATE`,
      [key],
      c,
    );
    if (!exact) {
      // Already recorded as a fuzzy duplicate earlier: reinforce the original, don't add another row.
      const knownDup = await queryOne<TopicRow>(
        `SELECT * FROM topics WHERE normalized_key = $1 AND status = 'duplicate' ORDER BY created_at LIMIT 1 FOR UPDATE`,
        [key],
        c,
      );
      if (knownDup) {
        await query(`UPDATE topics SET last_seen_at = now(), mention_count = mention_count + 1 WHERE id = $1`, [knownDup.id], c);
        if (knownDup.duplicate_of) {
          await query(
            `UPDATE topics SET mention_count = mention_count + 1, last_seen_at = now(),
                    geo = ARRAY(SELECT DISTINCT unnest(geo || $2::text[])) WHERE id = $1`,
            [knownDup.duplicate_of, input.geo],
            c,
          );
        }
        return { kind: 'merged', topic: knownDup, reason: 'known duplicate' };
      }
    }
    if (exact) {
      const merged = await queryOne<TopicRow>(
        `UPDATE topics SET mention_count = mention_count + 1, last_seen_at = now(), updated_at = now(),
                geo = ARRAY(SELECT DISTINCT unnest(geo || $2::text[])),
                source_urls = (ARRAY(SELECT DISTINCT unnest(source_urls || $3::text[])))[1:30],
                signal = $4::jsonb
         WHERE id = $1 RETURNING *`,
        [exact.id, input.geo, urls, JSON.stringify(mergeSignal(exact.signal, input.signal))],
        c,
      );
      return { kind: 'merged', topic: merged!, reason: 'exact normalized key' };
    }

    // Fuzzy: candidates share at least one token (GIN index on fingerprint).
    let dup: { type: 'topic' | 'production'; id: string; title: string; reason: string } | undefined;
    if (fp.length) {
      const candidates = await query<Pick<TopicRow, 'id' | 'title' | 'fingerprint'>>(
        `SELECT id, title, fingerprint FROM topics
          WHERE status <> 'duplicate' AND fingerprint && $1::text[]
            AND created_at > now() - make_interval(days => $2)
          ORDER BY created_at DESC LIMIT 300`,
        [fp, windowDays],
        c,
      );
      for (const cand of candidates) {
        const v = compareTopics(fp, cand.fingerprint, threshold);
        if (v.duplicate) {
          dup = { type: 'topic', id: cand.id, title: cand.title, reason: v.reason! };
          break;
        }
      }
      if (!dup) {
        const prods = await query<{ id: string; code: string; title: string }>(
          `SELECT id, code, title FROM productions
            WHERE state NOT IN ('CANCELLED','REJECTED') AND created_at > now() - make_interval(days => $1)`,
          [windowDays],
          c,
        );
        for (const p of prods) {
          const v = compareTopics(fp, fingerprint(p.title), threshold);
          if (v.duplicate) {
            dup = { type: 'production', id: p.id, title: `${p.code} ${p.title}`, reason: v.reason! };
            break;
          }
        }
      }
    }

    const row = await queryOne<TopicRow>(
      `INSERT INTO topics (title, normalized_key, fingerprint, category, geo, trend_id, status, duplicate_of, duplicate_reason, signal, source_urls)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11) RETURNING *`,
      [
        title,
        key,
        fp,
        input.category ?? null,
        input.geo,
        input.trendId ?? null,
        dup ? 'duplicate' : 'new',
        dup?.type === 'topic' ? dup.id : null,
        dup ? `${dup.reason} ~ ${dup.type} "${dup.title}"` : null,
        JSON.stringify(input.signal ?? {}),
        urls,
      ],
      c,
    );
    if (dup?.type === 'topic') {
      await query(
        `UPDATE topics SET mention_count = mention_count + 1, last_seen_at = now(),
                geo = ARRAY(SELECT DISTINCT unnest(geo || $2::text[])) WHERE id = $1`,
        [dup.id, input.geo],
        c,
      );
    }
    if (dup) return { kind: 'duplicate', topic: row!, of: { type: dup.type, id: dup.id, title: dup.title }, reason: dup.reason };
    return { kind: 'created', topic: row! };
  });
}

export async function getTopic(id: string, db: Queryable = getPool()): Promise<TopicRow | undefined> {
  return queryOne<TopicRow>('SELECT * FROM topics WHERE id = $1', [id], db);
}

export async function saveTopicScore(
  id: string,
  s: { scores: Record<string, unknown>; total: number; status: TopicRow['status']; category: string | null; method: string; notes?: string | null },
  db: Queryable = getPool(),
): Promise<TopicRow | undefined> {
  return queryOne<TopicRow>(
    `UPDATE topics SET scores = $2::jsonb, total_score = $3, status = $4, category = COALESCE($5, category),
            score_method = $6, scored_at = now(),
            notes = CASE WHEN $7::text IS NOT NULL THEN $7 WHEN notes LIKE 'auto-rejected:%' THEN NULL ELSE notes END,
            updated_at = now()
      WHERE id = $1 AND status IN ('new','scored','qualified') RETURNING *`,
    [id, JSON.stringify(s.scores), s.total, s.status, s.category, s.method, s.notes ?? null],
    db,
  );
}

export async function setTopicDecision(
  id: string,
  status: 'rejected' | 'in_production' | 'archived' | 'new',
  actor: string,
  notes: string | null,
  db: Queryable = getPool(),
): Promise<TopicRow | undefined> {
  return queryOne<TopicRow>(
    `UPDATE topics SET status = $2, decided_by = $3, notes = COALESCE($4, notes), updated_at = now() WHERE id = $1 RETURNING *`,
    [id, status, actor, notes],
    db,
  );
}

export interface TopicFilter {
  status?: string;
  q?: string;
  limit?: number;
  offset?: number;
  sort?: 'score' | 'recent';
}

export async function listTopics(f: TopicFilter = {}, db: Queryable = getPool()): Promise<{ items: TopicRow[]; total: number }> {
  const where: string[] = [];
  const args: unknown[] = [];
  if (f.status && f.status !== 'all') {
    args.push(f.status);
    where.push(`status = $${args.length}`);
  }
  if (f.q) {
    args.push(`%${f.q}%`);
    where.push(`title ILIKE $${args.length}`);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const order = f.sort === 'recent' ? 'created_at DESC' : 'total_score DESC NULLS LAST, last_seen_at DESC';
  const total = await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM topics ${w}`, args, db);
  args.push(Math.min(f.limit ?? 50, 200), f.offset ?? 0);
  const items = await query<TopicRow>(
    `SELECT * FROM topics ${w} ORDER BY ${order} LIMIT $${args.length - 1} OFFSET $${args.length}`,
    args,
    db,
  );
  return { items, total: total?.n ?? 0 };
}

export async function topicStatusCounts(db: Queryable = getPool()): Promise<Record<string, number>> {
  const rows = await query<{ status: string; n: number }>('SELECT status, count(*)::int AS n FROM topics GROUP BY status', [], db);
  return Object.fromEntries(rows.map((r) => [r.status, r.n]));
}

export async function listTrends(limit = 100, db: Queryable = getPool()): Promise<TrendRow[]> {
  return query<TrendRow>('SELECT * FROM trends ORDER BY discovered_at DESC LIMIT $1', [Math.min(limit, 500)], db);
}

export interface ScanRunInput {
  jobId?: string;
  sourceId: string;
  sourceType: string;
  status: 'ok' | 'error' | 'skipped';
  httpStatus?: number;
  itemsSeen?: number;
  trendsNew?: number;
  topicsNew?: number;
  duplicates?: number;
  error?: string;
  durationMs?: number;
}

export async function recordScanRun(r: ScanRunInput, db: Queryable = getPool()): Promise<void> {
  await query(
    `INSERT INTO trend_scan_runs (job_id, source_id, source_type, status, http_status, items_seen, trends_new, topics_new, duplicates, error, duration_ms)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [r.jobId ?? null, r.sourceId, r.sourceType, r.status, r.httpStatus ?? null, r.itemsSeen ?? 0, r.trendsNew ?? 0, r.topicsNew ?? 0, r.duplicates ?? 0, r.error?.slice(0, 1000) ?? null, r.durationMs ?? null],
    db,
  );
}

export async function latestScanRuns(limit = 50, db: Queryable = getPool()) {
  return query<Record<string, unknown>>('SELECT * FROM trend_scan_runs ORDER BY created_at DESC LIMIT $1', [limit], db);
}

export class TopicPromotionError extends Error {
  constructor(message: string, readonly code: 'NOT_FOUND' | 'CONFLICT') {
    super(message);
  }
}

/**
 * Turn a topic into a production. The topic row is claimed first (atomic
 * status change) so two approvals can never create two productions.
 * The production enters at DISCOVERED and is moved to SCORED with the
 * topic's score recorded in the transition reason.
 */
export async function resolveDefaultProductionShape(
  formatOverride?: string,
  durationOverride?: number,
  db: Queryable = getPool(),
): Promise<{ format: string; targetDurationS: number }> {
  const defaultFormat = formatOverride ?? (await getSetting<string>('production.default_format', 'long_form', db));
  const format = ['short', 'extended_short', 'educational', 'long_form'].includes(defaultFormat) ? defaultFormat : 'long_form';
  if (durationOverride != null) return { format, targetDurationS: durationOverride };
  if (format === 'short') {
    const shortCfg = await getSetting<{ target?: number }>('production.short_duration_s', { target: 45 }, db);
    return { format, targetDurationS: Number(shortCfg?.target ?? 45) };
  }
  if (format === 'extended_short') {
    return { format, targetDurationS: 90 };
  }
  const longCfg = await getSetting<{ target?: number }>('production.long_duration_s', { target: 178 }, db);
  return { format, targetDurationS: Number(longCfg?.target ?? 178) };
}

export async function promoteTopic(
  topicId: string,
  actor: string,
  opts: { titleOverride?: string; priority?: number; format?: string; targetDurationS?: number } = {},
): Promise<{ topic: TopicRow; productionId: string; productionCode: string }> {
  const claimed = await queryOne<TopicRow & { old_status: TopicRow['status'] }>(
    `UPDATE topics t SET status = 'in_production', decided_by = $2, updated_at = now()
       FROM (SELECT id, status AS old_status FROM topics WHERE id = $1 FOR UPDATE) o
      WHERE t.id = o.id AND o.old_status IN ('new','scored','qualified')
      RETURNING t.*, o.old_status`,
    [topicId, actor],
  );
  if (!claimed) {
    const t = await getTopic(topicId);
    if (!t) throw new TopicPromotionError('topic not found', 'NOT_FOUND');
    throw new TopicPromotionError(`topic is ${t.status}; only new/scored/qualified topics can be promoted`, 'CONFLICT');
  }
  try {
    const shape = await resolveDefaultProductionShape(opts.format, opts.targetDurationS);
    const p = await createProduction(
      {
        title: opts.titleOverride ?? claimed.title,
        topicId,
        priority: opts.priority,
        format: shape.format,
        targetDurationS: shape.targetDurationS,
      },
      actor,
    );
    await transitionProduction(p.id, 'SCORED', {
      actor,
      reason: `from topic (score ${claimed.total_score ?? 'n/a'}, ${claimed.score_method ?? 'unscored'})`,
      expectFrom: 'DISCOVERED',
    });
    return { topic: claimed, productionId: p.id, productionCode: p.code };
  } catch (err) {
    await query(`UPDATE topics SET status = $2, updated_at = now() WHERE id = $1`, [topicId, claimed.old_status]);
    throw err;
  }
}

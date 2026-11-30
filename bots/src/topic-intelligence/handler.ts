import { compareTopics } from '@tkt/shared-types';
import { getSetting, getTopic, promoteTopic, query, queryOne, saveTopicScore, audit } from '@tkt/database';
import { NonRetryableError, type BotHandler } from '@tkt/queue-sdk';
import { SCORE_METHOD, scoreTopic } from './scoring.js';

export interface TopicScorePayload extends Record<string, unknown> {
  topicId: string;
  /** Re-score even if already scored (manual rescore). */
  force?: boolean;
  requestId?: string;
}

export const topicIntelligenceHandler: BotHandler<TopicScorePayload> = async (ctx) => {
  const topic = await getTopic(ctx.payload.topicId);
  if (!topic) throw new NonRetryableError(`topic ${ctx.payload.topicId} not found`);
  if (!['new', 'scored', 'qualified'].includes(topic.status)) {
    return { output: { skipped: true, reason: `topic is ${topic.status}` } };
  }
  if (topic.scored_at && !ctx.payload.force) return { output: { skipped: true, reason: 'already scored' } };

  const [weights, threshold, targets, categories] = await Promise.all([
    getSetting<Record<string, number>>('topics.score_weights', { trending: 25, audience: 20, storytelling: 20, sources: 15, animation: 10, originality: 10 }),
    getSetting<number>('topics.qualify_threshold', 62),
    getSetting<string[]>('production.target_countries', ['US', 'GB', 'CA', 'AU']),
    getSetting<string[]>('production.categories', []),
  ]);

  // Originality: similarity to topics already chosen for production (or qualified).
  const chosen = await query<{ fingerprint: string[] }>(
    `SELECT fingerprint FROM topics WHERE id <> $1 AND status IN ('in_production','qualified') AND fingerprint && $2::text[] LIMIT 300`,
    [topic.id, topic.fingerprint],
  );
  const maxSimilarity = chosen.reduce((m, c) => Math.max(m, compareTopics(topic.fingerprint, c.fingerprint).jaccard), 0);

  const r = scoreTopic({
    title: topic.title,
    geo: topic.geo,
    categoryHint: topic.category,
    mentionCount: topic.mention_count,
    signal: topic.signal as never,
    sourceUrls: topic.source_urls,
    maxSimilarity,
    targetCountries: targets,
    weights,
    allowedCategories: categories,
  });

  const status = r.rejectReason ? 'rejected' : r.total >= threshold ? 'qualified' : 'scored';
  const saved = await saveTopicScore(topic.id, {
    scores: { ...r.components, explanation: r.explanation, categoryHits: r.categoryHits, rejectReason: r.rejectReason ?? null, threshold },
    total: r.total,
    status,
    category: r.category,
    method: SCORE_METHOD,
    notes: r.rejectReason ? `auto-rejected: ${r.rejectReason}` : null,
  });
  if (!saved) return { output: { skipped: true, reason: 'topic changed during scoring' } };

  let promoted: { productionId: string; productionCode: string } | undefined;
  if (status === 'qualified' && (await getSetting<boolean>('topics.auto_promote', false))) {
    const maxActive = await getSetting<number>('production.max_active', 6);
    const active = await queryOne<{ n: number }>(
      `SELECT count(*)::int AS n FROM productions WHERE state NOT IN ('PUBLISHED','ANALYTICS_TRACKING','REJECTED','CANCELLED','FAILED')`,
    );
    if ((active?.n ?? 0) < maxActive) {
      const p = await promoteTopic(topic.id, 'bot:topic-intelligence');
      promoted = { productionId: p.productionId, productionCode: p.productionCode };
      await audit({ actor: 'bot:topic-intelligence', action: 'topic.auto_promote', entityType: 'topic', entityId: topic.id, data: promoted });
    }
  }

  return { output: { topicId: topic.id, total: r.total, status, category: r.category, components: r.components, promoted } };
};

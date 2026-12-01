import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  audit,
  getTopic,
  latestScanRuns,
  listTopics,
  listTrends,
  promoteTopic,
  query,
  setTopicDecision,
  topicStatusCounts,
  TopicPromotionError,
} from '@tkt/database';
import { enqueue, listSchedules, TREND_QUEUE } from '@tkt/queue-sdk';
import { BOTS } from '@tkt/shared-types';
import { requireRole } from '../auth.js';

const uuid = z.string().regex(/^[0-9a-f-]{36}$/);

export async function topicRoutes(app: FastifyInstance) {

  app.get('/api/topics', { preHandler: requireRole('viewer') }, async (req) => {
    const q = z
      .object({
        status: z.enum(['all', 'new', 'scored', 'qualified', 'rejected', 'duplicate', 'in_production', 'archived']).optional(),
        q: z.string().max(100).optional(),
        sort: z.enum(['score', 'recent']).optional(),
        limit: z.coerce.number().int().min(1).max(200).optional(),
        offset: z.coerce.number().int().min(0).optional(),
      })
      .parse(req.query);
    const [list, counts] = await Promise.all([listTopics(q), topicStatusCounts()]);
    return { ...list, counts };
  });

  app.get<{ Params: { id: string } }>('/api/topics/:id', { preHandler: requireRole('viewer') }, async (req, reply) => {
    const id = uuid.parse(req.params.id);
    const topic = await getTopic(id);
    if (!topic) return reply.code(404).send({ error: 'not found' });
    const [duplicates, trend, productions] = await Promise.all([
      query('SELECT id, title, duplicate_reason, created_at FROM topics WHERE duplicate_of = $1 ORDER BY created_at DESC LIMIT 50', [id]),
      topic.trend_id ? query('SELECT * FROM trends WHERE id = $1', [topic.trend_id]) : Promise.resolve([]),
      query('SELECT id, code, title, state FROM productions WHERE topic_id = $1', [id]),
    ]);
    return { topic, duplicates, trend: trend[0] ?? null, productions };
  });

  // Approve a topic → create a production (human decision).
  app.post<{ Params: { id: string } }>('/api/topics/:id/approve', { preHandler: requireRole('editor') }, async (req, reply) => {
    const id = uuid.parse(req.params.id);
    const body = z
      .object({
        title: z.string().min(3).max(200).optional(),
        format: z.enum(['short', 'extended_short', 'educational', 'long_form']).optional(),
        targetDurationS: z.number().int().min(15).max(1200).optional(),
      })
      .parse(req.body ?? {});
    const actor = `user:${req.user!.id}`;
    try {
      const r = await promoteTopic(id, actor, {
        titleOverride: body.title,
        format: body.format,
        targetDurationS: body.targetDurationS,
      });
      await audit({ actor, action: 'topic.approve', entityType: 'topic', entityId: id, data: { productionId: r.productionId }, ip: req.ip });
      // Hand off to Research only once that bot exists; otherwise the production waits at SCORED.
      let queued: string | null = null;
      if (BOTS.research.implemented) {
        queued = (await enqueue(BOTS.research.queue, { productionId: r.productionId, stage: 'research', payload: {}, requestedBy: actor })).jobId;
      }
      return { ok: true, productionId: r.productionId, productionCode: r.productionCode, researchJob: queued };
    } catch (err) {
      if (err instanceof TopicPromotionError) return reply.code(err.code === 'NOT_FOUND' ? 404 : 409).send({ error: err.message });
      throw err;
    }
  });

  app.post<{ Params: { id: string } }>('/api/topics/:id/reject', { preHandler: requireRole('editor') }, async (req, reply) => {
    const id = uuid.parse(req.params.id);
    const { reason } = z.object({ reason: z.string().max(500).optional() }).parse(req.body ?? {});
    const t = await getTopic(id);
    if (!t) return reply.code(404).send({ error: 'not found' });
    if (t.status === 'in_production') return reply.code(409).send({ error: 'topic already in production; cancel the production instead' });
    const actor = `user:${req.user!.id}`;
    const updated = await setTopicDecision(id, 'rejected', actor, reason ? `rejected: ${reason}` : 'rejected by owner');
    await audit({ actor, action: 'topic.reject', entityType: 'topic', entityId: id, data: { reason }, ip: req.ip });
    return { ok: true, topic: updated };
  });

  app.post<{ Params: { id: string } }>('/api/topics/:id/rescore', { preHandler: requireRole('editor') }, async (req, reply) => {
    const id = uuid.parse(req.params.id);
    const t = await getTopic(id);
    if (!t) return reply.code(404).send({ error: 'not found' });
    if (!['new', 'scored', 'qualified', 'rejected'].includes(t.status)) return reply.code(409).send({ error: `topic is ${t.status}` });
    if (t.status === 'rejected') await setTopicDecision(id, 'new', `user:${req.user!.id}`, null);
    const job = await enqueue(BOTS['topic-intelligence'].queue, {
      stage: 'topic-score',
      payload: { topicId: id, force: true, requestId: randomUUID() },
      requestedBy: `user:${req.user!.id}`,
    });
    return { ok: true, jobId: job.jobId };
  });

  app.get('/api/trends', { preHandler: requireRole('viewer') }, async (req) => {
    const limit = z.coerce.number().int().min(1).max(500).default(100).parse((req.query as { limit?: string }).limit);
    const [trends, runs, schedules] = await Promise.all([listTrends(limit), latestScanRuns(40), listSchedules(TREND_QUEUE)]);
    return { trends, runs, schedules };
  });

  // Run a discovery scan now (in addition to the schedule).
  app.post('/api/trends/scan', { preHandler: requireRole('editor') }, async (req) => {
    const { sourceIds } = z.object({ sourceIds: z.array(z.string().max(60)).max(30).optional() }).parse(req.body ?? {});
    const actor = `user:${req.user!.id}`;
    const job = await enqueue(TREND_QUEUE, {
      stage: 'trend-scan',
      payload: { trigger: 'manual', sourceIds, requestId: randomUUID() },
      requestedBy: actor,
    }, { priority: 1 });
    await audit({ actor, action: 'trends.scan', data: { jobId: job.jobId, sourceIds }, ip: req.ip });
    return { ok: true, jobId: job.jobId };
  });
}

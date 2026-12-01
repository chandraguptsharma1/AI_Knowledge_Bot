import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  audit,
  createProduction,
  getProduction,
  listCheckpoints,
  listProductions,
  productionTransitions,
  query,
  resolveDefaultProductionShape,
  transitionProduction,
} from '@tkt/database';
import { resumeProduction, retryDeadLetter } from '@tkt/queue-sdk';
import { isProductionState, type ProductionState } from '@tkt/shared-types';
import { requireRole } from '../auth.js';

export async function productionRoutes(app: FastifyInstance) {
  app.get('/api/productions', { preHandler: requireRole('viewer') }, async (req) => {
    const q = req.query as { state?: string; limit?: string };
    const states = q.state?.split(',').filter(isProductionState);
    return listProductions({ states, limit: q.limit ? Number(q.limit) : undefined });
  });

  app.get<{ Params: { id: string } }>('/api/productions/:id', { preHandler: requireRole('viewer') }, async (req, reply) => {
    const id = req.params.id;
    if (!/^[0-9a-f-]{36}$/.test(id)) return reply.code(400).send({ error: 'invalid id' });
    const p = await getProduction(id);
    if (!p) return reply.code(404).send({ error: 'not found' });
    const [transitions, checkpoints, logs, runs, deadLetters] = await Promise.all([
      productionTransitions(id),
      listCheckpoints(id),
      query('SELECT * FROM production_logs WHERE production_id = $1 ORDER BY at DESC LIMIT 200', [id]),
      query('SELECT * FROM job_runs WHERE production_id = $1 ORDER BY started_at DESC LIMIT 100', [id]),
      query(`SELECT id, queue, job_id, error, failed_at, resolved_at FROM dead_letters WHERE data->>'productionId' = $1 ORDER BY failed_at DESC`, [id]),
    ]);
    return { production: p, transitions, checkpoints, logs, runs, deadLetters };
  });

  const createBody = z.object({
    title: z.string().min(3).max(200),
    format: z.enum(['short', 'extended_short', 'educational', 'long_form']).optional(),
    targetDurationS: z.number().int().min(15).max(1200).optional(),
    priority: z.number().int().min(1).max(10).optional(),
    isFiction: z.boolean().optional(),
  });

  app.post('/api/productions', { preHandler: requireRole('editor') }, async (req, reply) => {
    const body = createBody.parse(req.body);
    const shape = await resolveDefaultProductionShape(body.format, body.targetDurationS);
    const p = await createProduction({ ...body, format: shape.format, targetDurationS: shape.targetDurationS }, `user:${req.user!.id}`);
    await audit({ actor: `user:${req.user!.id}`, action: 'production.create', entityType: 'production', entityId: p.id, ip: req.ip });
    return reply.code(201).send(p);
  });

  // Worker-reachable side states only. Approval/rejection have dedicated routes (Phase 6).
  const ACTIONS: Record<string, ProductionState> = { cancel: 'CANCELLED', pause: 'PAUSED', 'manual-review': 'NEEDS_MANUAL_REVIEW' };

  app.post<{ Params: { id: string; action: string } }>(
    '/api/productions/:id/:action',
    { preHandler: requireRole('editor') },
    async (req, reply) => {
      const to = ACTIONS[req.params.action];
      if (!to) return reply.code(404).send({ error: 'unknown action' });
      const { reason } = z.object({ reason: z.string().max(500).optional() }).parse(req.body ?? {});
      const p = await transitionProduction(req.params.id, to, { actor: `user:${req.user!.id}`, reason });
      await audit({ actor: `user:${req.user!.id}`, action: `production.${req.params.action}`, entityType: 'production', entityId: p.id, ip: req.ip });
      return p;
    },
  );

  /** Resume a PAUSED production (back to previous state) or a FAILED one (retry its dead letter). */
  app.post<{ Params: { id: string } }>('/api/productions/:id/resume', { preHandler: requireRole('editor') }, async (req, reply) => {
    const p = await getProduction(req.params.id);
    if (!p) return reply.code(404).send({ error: 'not found' });
    const actor = `user:${req.user!.id}`;
    if (p.state === 'PAUSED') {
      const back = await transitionProduction(p.id, (p.previous_state ?? 'DISCOVERED') as ProductionState, { actor, reason: 'resume' });
      return { production: back };
    }
    if (p.state === 'FAILED') {
      const r = await resumeProduction(p.id, actor);
      if (!r) return reply.code(409).send({ error: 'no dead-lettered job to retry for this production' });
      return { production: await getProduction(p.id), retriedJob: r.jobId };
    }
    return reply.code(409).send({ error: `cannot resume from ${p.state}` });
  });

  app.get('/api/dead-letters', { preHandler: requireRole('viewer') }, async (req) => {
    const open = (req.query as { all?: string }).all !== '1';
    return query(`SELECT * FROM dead_letters ${open ? 'WHERE resolved_at IS NULL' : ''} ORDER BY failed_at DESC LIMIT 200`);
  });

  app.post<{ Params: { id: string } }>('/api/dead-letters/:id/retry', { preHandler: requireRole('editor') }, async (req) => {
    return retryDeadLetter(Number(req.params.id), `user:${req.user!.id}`);
  });

  app.get('/api/logs', { preHandler: requireRole('viewer') }, async (req) => {
    const limit = Math.min(Number((req.query as { limit?: string }).limit ?? 100), 500);
    return query(
      `SELECT l.*, p.code FROM production_logs l LEFT JOIN productions p ON p.id = l.production_id ORDER BY l.at DESC LIMIT $1`,
      [limit],
    );
  });

  app.get('/api/job-runs', { preHandler: requireRole('viewer') }, async (req) => {
    const limit = Math.min(Number((req.query as { limit?: string }).limit ?? 100), 500);
    return query('SELECT * FROM job_runs ORDER BY started_at DESC LIMIT $1', [limit]);
  });
}

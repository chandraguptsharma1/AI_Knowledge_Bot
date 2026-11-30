import type { FastifyInstance } from 'fastify';
import { readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { audit, getAllSettings, getPool, getSetting, query, queryOne, repoRoot, setSetting } from '@tkt/database';
import { BOTS, BOT_IDS, DIAGNOSTICS_QUEUE, PIPELINE_STATES, SIDE_STATES } from '@tkt/shared-types';
import {
  enqueue,
  liveHeartbeats,
  queueStats,
  sendControl,
  setGlobalPause,
  sharedRedis,
  CHANNELS,
  createRedis,
  syncTrendSchedule,
} from '@tkt/queue-sdk';
import { requireRole } from '../auth.js';
import { configSchema } from '@tkt/ai-gateway';
import { researchConfigSchema } from '../../../../bots/src/research/sources.js';

/** Bots with real handlers (BOTS[id].implemented is kept in sync with bots/src/registry.ts by a unit test). */
async function implementedBotIds(): Promise<string[]> {
  return ['diagnostics', ...BOT_IDS.filter((id) => BOTS[id].implemented)];
}

async function dirSize(dir: string): Promise<number> {
  let total = 0;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) total += await dirSize(p);
    else total += (await stat(p)).size;
  }
  return total;
}

export async function systemRoutes(app: FastifyInstance) {
  // Public liveness/readiness probe — reveals no data.
  app.get('/api/health', async (_req, reply) => {
    const checks: Record<string, { ok: boolean; ms?: number; error?: string }> = {};
    const t0 = Date.now();
    try {
      await getPool().query('SELECT 1');
      checks.postgres = { ok: true, ms: Date.now() - t0 };
    } catch (e) {
      checks.postgres = { ok: false, error: (e as Error).message };
    }
    const t1 = Date.now();
    try {
      await sharedRedis().ping();
      checks.redis = { ok: true, ms: Date.now() - t1 };
    } catch (e) {
      checks.redis = { ok: false, error: (e as Error).message };
    }
    const ok = Object.values(checks).every((c) => c.ok);
    return reply.code(ok ? 200 : 503).send({ ok, checks, at: new Date().toISOString() });
  });

  app.get('/api/dashboard/summary', { preHandler: requireRole('viewer') }, async () => {
    const [byState, hbs, queues, spendDay, spendMonth, approvals, settings] = await Promise.all([
      query<{ state: string; n: number }>('SELECT state, count(*)::int AS n FROM productions GROUP BY state'),
      liveHeartbeats(),
      queueStats(),
      queryOne<{ usd: number }>(`SELECT COALESCE(sum(cost_usd),0) AS usd FROM api_usage WHERE created_at >= date_trunc('day', now())`),
      queryOne<{ usd: number }>(`SELECT COALESCE(sum(cost_usd),0) AS usd FROM api_usage WHERE created_at >= date_trunc('month', now())`),
      queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM productions WHERE state = 'REVIEW_READY'`),
      getAllSettings(),
    ]);
    const states = Object.fromEntries(byState.map((r) => [r.state, r.n]));
    const topics = await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM topics WHERE status IN ('new','scored','qualified')`);
    const outputBytes = await dirSize(resolve(repoRoot(), process.env.OUTPUT_DIR ?? 'output'));
    const cloud = await queryOne<{ bytes: number }>(`SELECT COALESCE(sum(size_bytes),0) AS bytes FROM cloud_objects WHERE deleted_at IS NULL`);
    return {
      productions: {
        total: byState.reduce((a, r) => a + r.n, 0),
        byState: states,
        readyScripts: states.SCRIPT_APPROVED ?? 0,
        rendering: (states.RENDERING ?? 0) + (states.ANIMATING ?? 0),
        awaitingApproval: approvals?.n ?? 0,
        scheduled: states.SCHEDULED ?? 0,
        published: (states.PUBLISHED ?? 0) + (states.ANALYTICS_TRACKING ?? 0),
        failed: states.FAILED ?? 0,
      },
      pendingTopics: topics?.n ?? 0,
      workers: { live: hbs.length, bots: [...new Set(hbs.map((h) => h.botId))].length },
      queues: {
        active: queues.reduce((a, q) => a + q.active, 0),
        waiting: queues.reduce((a, q) => a + q.waiting + q.prioritized + q.delayed, 0),
        deadLetters: queues.reduce((a, q) => a + q.deadLetters, 0),
      },
      spending: {
        todayUsd: spendDay?.usd ?? 0,
        monthUsd: spendMonth?.usd ?? 0,
        dailyBudgetUsd: settings['budget.daily_usd'],
        monthlyBudgetUsd: settings['budget.monthly_usd'],
      },
      storage: { localOutputBytes: outputBytes, cloudBytes: cloud?.bytes ?? 0 },
      flags: {
        globalPause: settings['production.global_pause'] === true,
        emergencyStop: settings['publishing.emergency_stop'] === true,
      },
    };
  });

  app.get('/api/bots', { preHandler: requireRole('viewer') }, async () => {
    const [hbs, queues, implemented, runs] = await Promise.all([
      liveHeartbeats(),
      queueStats(),
      implementedBotIds(),
      query<{ bot_id: string; completed: number; failed: number }>(
        `SELECT bot_id, count(*) FILTER (WHERE status='completed')::int AS completed,
                count(*) FILTER (WHERE status='failed')::int AS failed
         FROM job_runs WHERE started_at > now() - interval '24 hours' GROUP BY bot_id`,
      ),
    ]);
    const usage = await query<{ bot_id: string; usd: number; calls: number }>(
      `SELECT bot_id, COALESCE(sum(cost_usd),0) AS usd, count(*)::int AS calls FROM api_usage
       WHERE created_at >= date_trunc('month', now()) GROUP BY bot_id`,
    );
    const defs = [
      ...BOT_IDS.map((id) => BOTS[id]),
      { id: 'diagnostics', number: 0, name: 'Diagnostics (infrastructure test)', queue: DIAGNOSTICS_QUEUE, resource: 'io', defaultConcurrency: 3 },
    ];
    return defs.map((d) => {
      const workers = hbs.filter((h) => h.botId === d.id);
      const q = queues.find((x) => x.queue === d.queue);
      const r = runs.find((x) => x.bot_id === d.id);
      const u = usage.find((x) => x.bot_id === d.id);
      return {
        ...d,
        implemented: implemented.includes(d.id),
        status: workers.length === 0 ? 'stopped' : workers.some((w) => w.status === 'running') ? 'running' : workers[0]!.status,
        workers,
        currentJobs: workers.flatMap((w) => w.activeJobs),
        cpuPercent: workers.reduce((a, w) => a + w.cpuPercent, 0),
        memoryRssMb: workers.reduce((a, w) => a + w.memoryRssMb, 0),
        queue: q,
        last24h: { completed: r?.completed ?? 0, failed: r?.failed ?? 0 },
        apiUsageMonth: { usd: u?.usd ?? 0, calls: u?.calls ?? 0 },
      };
    });
  });

  const controlBody = z.object({
    cmd: z.enum(['stop', 'restart', 'pause', 'resume', 'concurrency']),
    value: z.number().int().min(1).max(64).optional(),
  });

  app.post<{ Params: { id: string } }>('/api/bots/:id/control', { preHandler: requireRole('editor') }, async (req, reply) => {
    const body = controlBody.parse(req.body);
    const id = req.params.id;
    if (!(BOT_IDS as readonly string[]).includes(id) && id !== 'diagnostics') return reply.code(404).send({ error: 'unknown bot' });
    if (body.cmd === 'concurrency') {
      if (!body.value) return reply.code(400).send({ error: 'value required' });
      const map = await getSetting<Record<string, number>>('workers.concurrency', {});
      await setSetting('workers.concurrency', { ...map, [id]: body.value }, `user:${req.user!.id}`);
    }
    const delivered = await sendControl(id, body.cmd, body.value);
    await audit({ actor: `user:${req.user!.id}`, action: `bot.${body.cmd}`, entityType: 'bot', entityId: id, data: body, ip: req.ip });
    return { ok: true, delivered };
  });

  app.get('/api/queues', { preHandler: requireRole('viewer') }, async () => queueStats());

  app.post('/api/system/pause', { preHandler: requireRole('editor') }, async (req) => {
    const { paused } = z.object({ paused: z.boolean() }).parse(req.body);
    await setGlobalPause(paused);
    await setSetting('production.global_pause', paused, `user:${req.user!.id}`);
    return { ok: true, paused };
  });

  app.post('/api/system/emergency-stop', { preHandler: requireRole('editor') }, async (req) => {
    const { stopped } = z.object({ stopped: z.boolean() }).parse(req.body);
    // Publishing queue is paused immediately; the publisher also re-checks this flag before every upload.
    await setGlobalPause(stopped, [BOTS.publisher.queue]);
    await setSetting('publishing.emergency_stop', stopped, `user:${req.user!.id}`);
    return { ok: true, stopped };
  });

  app.get('/api/meta/states', { preHandler: requireRole('viewer') }, async () => ({ pipeline: PIPELINE_STATES, side: SIDE_STATES }));

  // Diagnostics: enqueue a burst of test jobs to watch parallel processing live.
  app.post('/api/diagnostics/burst', { preHandler: requireRole('editor') }, async (req) => {
    const { jobs, sleepMs } = z.object({ jobs: z.number().int().min(1).max(50), sleepMs: z.number().int().min(10).max(30_000) }).parse(req.body);
    const nonce = Date.now();
    const ids = [];
    for (let i = 0; i < jobs; i++) {
      ids.push((await enqueue(DIAGNOSTICS_QUEUE, { stage: 'diag', payload: { label: `burst-${nonce}-${i}`, sleepMs }, requestedBy: `user:${req.user!.id}` })).jobId);
    }
    return { ok: true, jobIds: ids };
  });

  app.get('/api/settings', { preHandler: requireRole('viewer') }, async () => getAllSettings());

  app.put<{ Params: { key: string } }>('/api/settings/:key', { preHandler: requireRole('owner') }, async (req, reply) => {
    const key = req.params.key;
    if (!/^[a-z0-9_.]+$/.test(key)) return reply.code(400).send({ error: 'invalid key' });
    const { value } = z.object({ value: z.unknown() }).parse(req.body);
    if (value === undefined) return reply.code(400).send({ error: 'value required' });
    if(key==='ai.config') configSchema.parse(value);
    if(key==='research.config') researchConfigSchema.parse(value);
    if(key==='story.config') z.object({wordsPerMinute:z.number().min(80).max(220),maxRevisions:z.number().int().min(0).max(2)}).strict().parse(value);
    if(key==='topics.promotion_limits') z.object({daily:z.number().int().min(1).max(100),minScore:z.number().min(0).max(100),researchQueue:z.number().int().min(1).max(100),categories:z.array(z.string()).max(30)}).strict().parse(value);
    if(key==='topics.auto_promote' && value===true && !await getSetting('topics.live_quality_validated',false))return reply.code(409).send({error:'Live research and script quality must be validated first'});
    await setSetting(key, value, `user:${req.user!.id}`);
    // Keep the Trend Hunter's repeatable schedule in line with its settings.
    if (key === 'trends.interval_minutes' || key === 'trends.scheduler_enabled') {
      const enabled = await getSetting<boolean>('trends.scheduler_enabled', true);
      const minutes = await getSetting<number>('trends.interval_minutes', 120);
      const schedule = await syncTrendSchedule(enabled === true, Number(minutes));
      return { ok: true, schedule };
    }
    return { ok: true };
  });

  app.get('/api/audit', { preHandler: requireRole('viewer') }, async (req) => {
    const limit = Math.min(Number((req.query as { limit?: string }).limit ?? 100), 500);
    return query('SELECT * FROM audit_log ORDER BY at DESC LIMIT $1', [limit]);
  });

  // Server-sent events: live job/worker events for the dashboard.
  app.get('/api/events', { preHandler: requireRole('viewer') }, async (req, reply) => {
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    reply.raw.write(': connected\n\n');
    const sub = createRedis();
    await sub.subscribe(CHANNELS.events);
    sub.on('message', (_c, msg) => reply.raw.write(`data: ${msg}\n\n`));
    const ping = setInterval(() => reply.raw.write(': ping\n\n'), 20_000);
    req.raw.on('close', () => {
      clearInterval(ping);
      void sub.quit().catch(() => sub.disconnect());
    });
    return reply;
  });
}

import type { FastifyInstance, FastifyReply } from 'fastify';
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { z } from 'zod';
import { audit, getProduction, getSetting, query, queryOne, repoRoot, setSetting, transitionProduction } from '@tkt/database';
import {
  audioDurationMs, capabilityRegistry, CompileError, compileVideo, DEFAULT_SARVAM_CONFIG, normalizeNarration, SARVAM_DOCS, sarvamCostInr, SarvamError,
  sarvamTts, validateSarvamConfig, videoSpecSchema, type RegistryAsset, type RenderPreset, type SarvamConfig, type Timeline,
} from '@tkt/engine';
import { enqueue, getQueue } from '@tkt/queue-sdk';
import { BOTS } from '@tkt/shared-types';
import { requireRole } from '../auth.js';
import { generateShortsArtifacts } from '../../../../bots/src/media/shorts.js';
import { latestSpec } from '../../../../bots/src/media/store.js';

const uuid = z.string().regex(/^[0-9a-f-]{36}$/);
const root = () => repoRoot();
const MEDIA_QUEUES = ['asset-manager', 'voice', 'timeline', 'animation', 'sound-design', 'captions', 'thumbnail', 'renderer', 'quality-inspector'] as const;

/** Only files under output/ or assets/library/ may be served. */
function safeFile(rel: string | null | undefined): string | null {
  if (!rel) return null;
  const p = resolve(root(), rel);
  const allowed = [resolve(root(), 'output'), resolve(root(), 'assets', 'library')];
  if (!allowed.some((a) => p.startsWith(a + (process.platform === 'win32' ? '\\' : '/')))) return null;
  return existsSync(p) ? p : null;
}

const MIME: Record<string, string> = { mp4: 'video/mp4', png: 'image/png', json: 'application/json', srt: 'application/x-subrip', m4a: 'audio/mp4', wav: 'audio/wav' };

/** Stream a file with HTTP Range support (needed for video seeking on phones). */
function sendFile(reply: FastifyReply, file: string, range: string | undefined, download?: string) {
  const size = statSync(file).size;
  const type = MIME[file.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream';
  reply.header('Content-Type', type).header('Accept-Ranges', 'bytes').header('Cache-Control', 'private, max-age=60');
  if (download) reply.header('Content-Disposition', `attachment; filename="${download.replace(/[^\w.-]/g, '_')}"`);
  const m = range && /^bytes=(\d*)-(\d*)$/.exec(range);
  if (m) {
    const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start >= size || end < start) return reply.code(416).header('Content-Range', `bytes */${size}`).send();
    reply.code(206).header('Content-Range', `bytes ${start}-${end}/${size}`).header('Content-Length', end - start + 1);
    return reply.send(createReadStream(file, { start, end }));
  }
  reply.header('Content-Length', size);
  return reply.send(createReadStream(file));
}

async function dbRegistry(): Promise<RegistryAsset[]> {
  const rows = await query<{ asset_key: string; kind: string; format: string; status: string; commercial_use: boolean; tags: string[]; periods: string[]; file_path: string | null; optimized_path: string | null; presets: string[]; metadata: Record<string, unknown> }>(
    `SELECT a.asset_key, a.kind, a.format, a.status, l.commercial_use, a.tags, a.periods, a.file_path, a.optimized_path, a.presets, a.metadata FROM assets a JOIN asset_licenses l ON l.id = a.license_id WHERE a.source_name <> 'procedural'`,
  );
  return rows.map((r) => ({
    key: r.asset_key, kind: r.kind, format: r.format, status: r.status, commercialUse: r.commercial_use, tags: r.tags, periods: r.periods,
    filePath: r.optimized_path ? join(root(), r.optimized_path) : r.file_path ? join(root(), r.file_path) : null,
    fallbackProp: (r.metadata.fallbackProp as string) ?? null, presets: r.presets as RenderPreset[], heightPx: r.metadata.targetHeightPx as number | undefined,
  }));
}

const packageBody = z.object({
  spec: z.unknown(),
  narration: z.array(z.object({ segmentId: z.string().regex(/^[A-Za-z0-9_-]{1,60}$/), text: z.string().min(1).max(2500) }).strict()).min(1).max(40),
  silent: z.boolean().default(false),
  notes: z.string().max(1000).optional(),
  /** false = attach only (e.g. upload narration first), start later via media/retry {stage:'asset-manager'} */
  start: z.boolean().default(true),
});

export async function mediaRoutes(app: FastifyInstance) {
  app.addContentTypeParser(['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/mpeg', 'audio/mp3'], { parseAs: 'buffer', bodyLimit: 25 * 1024 * 1024 }, (_req, body, done) => done(null, body));

  // ---------------- Asset library ----------------
  app.get('/api/assets', { preHandler: requireRole('viewer') }, async (req) => {
    const q = z.object({ kind: z.string().max(30).optional(), q: z.string().max(60).optional(), tag: z.string().max(40).optional(), status: z.string().max(20).optional() }).parse(req.query);
    const where: string[] = [];
    const args: unknown[] = [];
    if (q.kind) { args.push(q.kind); where.push(`a.kind = $${args.length}`); }
    if (q.status) { args.push(q.status); where.push(`a.status = $${args.length}`); }
    if (q.tag) { args.push(q.tag); where.push(`$${args.length} = ANY(a.tags)`); }
    if (q.q) { args.push(`%${q.q}%`); where.push(`(a.title ILIKE $${args.length} OR a.asset_key ILIKE $${args.length} OR array_to_string(a.tags, ' ') ILIKE $${args.length})`); }
    const rows = await query(
      `SELECT a.id, a.asset_key, a.kind, a.category, a.title, a.tags, a.source_name, a.source_url, a.author, l.code AS license, l.commercial_use, l.attribution_required,
              a.attribution_text, a.format, a.file_hash, a.thumbnail_path IS NOT NULL AS has_thumbnail, a.status, a.presets, a.periods, a.license_check, a.metadata - 'look' AS metadata, a.updated_at,
              (SELECT count(*)::int FROM asset_usage u WHERE u.asset_id = a.id) AS uses
         FROM assets a JOIN asset_licenses l ON l.id = a.license_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY a.kind, a.asset_key LIMIT 300`,
      args,
    );
    const counts = await query(`SELECT kind, status, count(*)::int AS n FROM assets GROUP BY kind, status`);
    return { items: rows, counts };
  });

  app.get<{ Params: { key: string } }>('/api/assets/:key/thumbnail', { preHandler: requireRole('viewer') }, async (req, reply) => {
    const a = await queryOne<{ thumbnail_path: string | null }>('SELECT thumbnail_path FROM assets WHERE asset_key = $1', [req.params.key]);
    const f = safeFile(a?.thumbnail_path);
    if (!f) return reply.code(404).send({ error: 'no thumbnail' });
    return sendFile(reply, f, undefined);
  });

  app.post('/api/assets/import', { preHandler: requireRole('owner') }, async (req) => {
    const job = await enqueue(BOTS['asset-manager'].queue, { stage: 'asset-import', payload: { mode: 'import', requestId: randomUUID() }, requestedBy: `user:${req.user!.id}` });
    await audit({ actor: `user:${req.user!.id}`, action: 'assets.import', data: { jobId: job.jobId }, ip: req.ip });
    return { ok: true, jobId: job.jobId };
  });

  app.get('/api/engine/capabilities', { preHandler: requireRole('viewer') }, async () => capabilityRegistry(await dbRegistry()));

  // ---------------- Voice (Sarvam) ----------------
  app.get('/api/voice/config', { preHandler: requireRole('viewer') }, async () => {
    const cfg = { ...DEFAULT_SARVAM_CONFIG, ...(await getSetting<Partial<SarvamConfig>>('voice.sarvam', {})) };
    const usage = await queryOne(`SELECT count(*)::int AS requests, COALESCE(sum(units),0)::int AS characters, count(*) FILTER (WHERE NOT success)::int AS failures FROM api_usage WHERE provider = 'sarvam' AND created_at >= date_trunc('month', now())`);
    return {
      provider: await getSetting('voice.provider', 'sarvam'),
      config: cfg,
      credentialsConfigured: !!process.env.SARVAM_API_KEY,
      docs: { verifiedAt: SARVAM_DOCS.verifiedAt, reference: SARVAM_DOCS.reference, pricing: SARVAM_DOCS.pricing, models: SARVAM_DOCS.models, speakersV3: SARVAM_DOCS.speakersV3, languages: SARVAM_DOCS.languages, ranges: SARVAM_DOCS.ranges, sampleRates: SARVAM_DOCS.sampleRates, priceInrPer1k: SARVAM_DOCS.priceInrPer1k },
      usageThisMonth: { ...usage, estimatedInr: sarvamCostInr(Number(usage?.characters ?? 0), String(cfg.model)) },
    };
  });

  app.put('/api/voice/config', { preHandler: requireRole('owner') }, async (req, reply) => {
    const cfg = { ...DEFAULT_SARVAM_CONFIG, ...(z.record(z.unknown()).parse(req.body) as Partial<SarvamConfig>) } as SarvamConfig;
    const errs = validateSarvamConfig(cfg);
    if (errs.length) return reply.code(400).send({ error: 'invalid voice configuration', issues: errs });
    await setSetting('voice.sarvam', cfg, `user:${req.user!.id}`);
    return { ok: true, config: cfg };
  });

  app.post('/api/voice/test', { preHandler: requireRole('owner') }, async (req, reply) => {
    const key = process.env.SARVAM_API_KEY;
    if (!key) return reply.code(409).send({ ok: false, blocked: true, error: 'SARVAM_API_KEY is not configured on the server. Add it to .env and restart the API and voice worker.' });
    const cfg = { ...DEFAULT_SARVAM_CONFIG, ...(await getSetting<Partial<SarvamConfig>>('voice.sarvam', {})) } as SarvamConfig;
    const text = 'This is a connection test for The Knowledge Tales.';
    const t0 = Date.now();
    try {
      const r = await sarvamTts(key, text, cfg);
      const dir = join(root(), 'output', 'voice-tests');
      mkdirSync(dir, { recursive: true });
      const f = join(dir, `test-${Date.now()}.wav`);
      writeFileSync(f, r.audio);
      const ms = await audioDurationMs(f);
      await query(`INSERT INTO api_usage (provider, model, bot_id, task, units, cost_usd, success, latency_ms) VALUES ('sarvam',$1,'api','voice connection test cost_inr=${sarvamCostInr(r.characters, cfg.model)}',$2,0,true,$3)`, [cfg.model, r.characters, Date.now() - t0]);
      await audit({ actor: `user:${req.user!.id}`, action: 'voice.test', data: { ok: true, requestId: r.requestId, durationMs: ms }, ip: req.ip });
      return { ok: true, requestId: r.requestId, durationMs: ms, latencyMs: Date.now() - t0, file: f.slice(root().length + 1).replace(/\\/g, '/') };
    } catch (e) {
      const err = e as SarvamError;
      await query(`INSERT INTO api_usage (provider, model, bot_id, task, units, success, latency_ms) VALUES ('sarvam',$1,'api','voice connection test',$2,false,$3)`, [cfg.model, text.length, Date.now() - t0]);
      return reply.code(502).send({ ok: false, status: err.status, code: err.code, error: err.message });
    }
  });

  // ---------------- Production media ----------------
  /** Attach a render package (SDL v2 storyboard + narration text) and start asset preparation. */
  app.post<{ Params: { id: string } }>('/api/productions/:id/package', { preHandler: requireRole('editor') }, async (req, reply) => {
    const id = uuid.parse(req.params.id);
    const body = packageBody.parse(req.body);
    const p = await getProduction(id);
    if (!p) return reply.code(404).send({ error: 'not found' });
    if (['CANCELLED', 'REJECTED', 'PUBLISHED', 'HUMAN_APPROVED', 'YOUTUBE_UPLOADING', 'SCHEDULED'].includes(p.state)) return reply.code(409).send({ error: `production is ${p.state}` });
    let compiled;
    try {
      compiled = compileVideo(body.spec, { registry: await dbRegistry() });
    } catch (e) {
      if (e instanceof CompileError) return reply.code(422).send({ error: 'storyboard rejected by the scene compiler', issues: e.issues });
      throw e;
    }
    const segIds = compiled.spec.scenes.flatMap((s) => s.segmentIds);
    const textIds = body.narration.map((n) => n.segmentId);
    if (JSON.stringify(segIds) !== JSON.stringify(textIds)) return reply.code(422).send({ error: 'narration segments must match the scenes\' segmentIds in order', scenes: segIds, narration: textIds });
    const spec = videoSpecSchema.parse(body.spec);
    const hash = createHash('sha256').update(JSON.stringify({ spec, narration: body.narration, silent: body.silent })).digest('hex').slice(0, 32);
    const actor = `user:${req.user!.id}`;
    const row = await queryOne<{ version: number }>(
      `INSERT INTO render_specs (production_id, version, source, spec, narration, silent, content_hash, created_by, notes)
       SELECT $1, COALESCE(max(version),0)+1, 'manual', $2::jsonb, $3::jsonb, $4, $5, $6, $7 FROM render_specs WHERE production_id = $1 RETURNING version`,
      [id, JSON.stringify(spec), JSON.stringify(body.narration), body.silent, hash, actor, body.notes ?? null],
    );
    if (p.state !== 'NEEDS_MANUAL_REVIEW') await transitionProduction(id, 'NEEDS_MANUAL_REVIEW', { actor, reason: `human render package v${row!.version} attached` });
    const job = body.start ? await enqueue(BOTS['asset-manager'].queue, { productionId: id, stage: 'asset-manager', inputHash: hash, payload: { mode: 'prepare', specVersion: row!.version }, requestedBy: actor }) : null;
    await audit({ actor, action: 'production.package', entityType: 'production', entityId: id, data: { version: row!.version, silent: body.silent, warnings: compiled.warnings, started: body.start }, ip: req.ip });
    return { ok: true, version: row!.version, jobId: job?.jobId ?? null, warnings: compiled.warnings, substitutions: compiled.substitutions };
  });

  /** Upload supplied narration audio for one segment (WAV/MP3). */
  app.post<{ Params: { id: string; segmentId: string } }>('/api/productions/:id/narration/:segmentId', { preHandler: requireRole('editor') }, async (req, reply) => {
    const id = uuid.parse(req.params.id);
    const segmentId = z.string().regex(/^[A-Za-z0-9_-]{1,60}$/).parse(req.params.segmentId);
    const body = req.body as Buffer;
    if (!Buffer.isBuffer(body) || body.length < 100) return reply.code(400).send({ error: 'send the audio file as the request body (audio/wav or audio/mpeg)' });
    const spec = await queryOne<{ version: number; narration: { segmentId: string; text: string }[] }>('SELECT version, narration FROM render_specs WHERE production_id = $1 ORDER BY version DESC LIMIT 1', [id]);
    const seg = spec?.narration.find((n) => n.segmentId === segmentId);
    if (!spec || !seg) return reply.code(404).send({ error: 'segment not in the latest render package' });
    const p = (await getProduction(id))!;
    const dir = join(root(), 'output', 'productions', p.code, `v${spec.version}`, 'supplied');
    mkdirSync(dir, { recursive: true });
    const ext = String(req.headers['content-type']).includes('mpeg') || String(req.headers['content-type']).includes('mp3') ? 'mp3' : 'wav';
    const original = join(dir, `${segmentId}.original.${ext}`);
    writeFileSync(original, body);
    const wav = join(dir, `${segmentId}.wav`);
    try {
      await normalizeNarration(original, wav);
    } catch {
      return reply.code(400).send({ error: 'file is not decodable audio' });
    }
    const ms = await audioDurationMs(wav);
    const sha = createHash('sha256').update(await import('node:fs').then((fs) => fs.readFileSync(wav))).digest('hex');
    const relPath = wav.slice(root().length + 1).replace(/\\/g, '/');
    await query(
      `INSERT INTO narration_segments (production_id, segment_index, segment_key, spec_version, text, cache_key, provider, voice, params, audio_path, duration_ms, duration_source, sha256, characters, cached)
       VALUES ($1, $2, $3, $4, $5, $6, 'manual', $7, '{}'::jsonb, $8, $9, 'ffprobe', $10, $11, false)
       ON CONFLICT (production_id, segment_key, spec_version) DO UPDATE SET text = EXCLUDED.text, provider = 'manual', voice = EXCLUDED.voice, audio_path = EXCLUDED.audio_path, duration_ms = EXCLUDED.duration_ms, sha256 = EXCLUDED.sha256`,
      [id, spec.narration.indexOf(seg), segmentId, spec.version, seg.text, sha, String(req.headers['x-tkt-voice-label'] ?? 'supplied file').slice(0, 80), relPath, ms, sha, seg.text.length],
    );
    await audit({ actor: `user:${req.user!.id}`, action: 'narration.upload', entityType: 'production', entityId: id, data: { segmentId, durationMs: ms, sha256: sha }, ip: req.ip });
    return { ok: true, segmentId, durationMs: ms, sha256: sha };
  });

  app.get<{ Params: { id: string } }>('/api/productions/:id/media', { preHandler: requireRole('viewer') }, async (req) => {
    const id = uuid.parse(req.params.id);
    const [specs, narration, artifacts, progress, reports, thumbs, exceptions, usage] = await Promise.all([
      query('SELECT id, version, source, silent, narration, content_hash, created_by, notes, created_at FROM render_specs WHERE production_id = $1 ORDER BY version DESC LIMIT 5', [id]),
      query('SELECT segment_key, spec_version, provider, voice, duration_ms, duration_source, cached, request_id, created_at FROM narration_segments WHERE production_id = $1 ORDER BY spec_version DESC, segment_index', [id]),
      query('SELECT id, kind, version, input_hash, file_path, sha256, size_bytes, metadata, created_by, created_at FROM media_artifacts WHERE production_id = $1 ORDER BY created_at DESC LIMIT 60', [id]),
      query('SELECT * FROM render_progress WHERE production_id = $1', [id]),
      query(`SELECT q.id, q.passed, q.checks, q.created_at, r.version, r.file_path FROM quality_reports q JOIN render_outputs r ON r.id = q.render_output_id WHERE r.production_id = $1 ORDER BY q.created_at DESC LIMIT 5`, [id]),
      query('SELECT id, sha256, evaluation, selected, created_at FROM thumbnails WHERE production_id = $1 ORDER BY created_at DESC LIMIT 6', [id]),
      query('SELECT * FROM scene_exceptions WHERE production_id = $1 ORDER BY created_at DESC LIMIT 20', [id]),
      queryOne(`SELECT count(*)::int AS requests, COALESCE(sum(units),0)::int AS characters FROM api_usage WHERE production_id = $1 AND provider = 'sarvam'`, [id]),
    ]);
    return { specs, narration, artifacts, progress, reports, thumbnails: thumbs, exceptions, voiceUsage: usage };
  });

  app.get<{ Params: { id: string } }>('/api/media/artifacts/:id/file', { preHandler: requireRole('viewer') }, async (req, reply) => {
    const a = await queryOne<{ file_path: string | null; kind: string; version: number }>('SELECT file_path, kind, version FROM media_artifacts WHERE id = $1', [uuid.parse(req.params.id)]);
    const f = safeFile(a?.file_path);
    if (!f) return reply.code(404).send({ error: 'file not found' });
    const dl = (req.query as { download?: string }).download === '1' ? f.split(/[\\/]/).pop() : undefined;
    return sendFile(reply, f, req.headers.range, dl);
  });

  app.get<{ Params: { id: string } }>('/api/media/thumbnails/:id/file', { preHandler: requireRole('viewer') }, async (req, reply) => {
    const t = await queryOne<{ file_path: string }>('SELECT file_path FROM thumbnails WHERE id = $1', [uuid.parse(req.params.id)]);
    const f = safeFile(t?.file_path);
    if (!f) return reply.code(404).send({ error: 'file not found' });
    return sendFile(reply, f, undefined);
  });

  /** Re-run a media stage (e.g. after fixing a scene) — real jobs, real workers. */
  app.post<{ Params: { id: string } }>('/api/productions/:id/media/retry', { preHandler: requireRole('editor') }, async (req, reply) => {
    const id = uuid.parse(req.params.id);
    const { stage } = z.object({ stage: z.enum(['asset-manager', 'voice', 'timeline', 'animation', 'renderer', 'quality-inspector', 'thumbnail']) }).parse(req.body);
    const p = await getProduction(id);
    if (!p) return reply.code(404).send({ error: 'not found' });
    const spec = await queryOne<{ version: number; content_hash: string }>('SELECT version, content_hash FROM render_specs WHERE production_id = $1 ORDER BY version DESC LIMIT 1', [id]);
    if (!spec) return reply.code(409).send({ error: 'no render package attached' });
    const actor = `user:${req.user!.id}`;
    if (!['NEEDS_MANUAL_REVIEW', 'FAILED'].includes(p.state)) await transitionProduction(id, 'NEEDS_MANUAL_REVIEW', { actor, reason: `manual retry of ${stage}` });
    const tl = await queryOne<{ input_hash: string }>(`SELECT input_hash FROM media_artifacts WHERE production_id = $1 AND kind = 'timeline' ORDER BY version DESC LIMIT 1`, [id]);
    const ro = await queryOne<{ id: string }>(`SELECT id FROM render_outputs WHERE production_id = $1 AND kind = 'final' ORDER BY version DESC LIMIT 1`, [id]);
    const payload: Record<string, unknown> = { specVersion: spec.version, requestId: randomUUID() };
    if (['animation', 'renderer', 'quality-inspector', 'thumbnail'].includes(stage)) {
      if (!tl) return reply.code(409).send({ error: 'no timeline yet; retry an earlier stage' });
      payload.timelineHash = tl.input_hash;
    }
    if (['quality-inspector', 'thumbnail'].includes(stage)) {
      if (!ro) return reply.code(409).send({ error: 'no final render yet' });
      payload.renderOutputId = ro.id;
    }
    if (stage === 'asset-manager') payload.mode = 'prepare';
    const job = await enqueue(BOTS[stage].queue, { productionId: id, stage, payload, requestedBy: actor }, { priority: 1 });
    await audit({ actor, action: 'media.retry', entityType: 'production', entityId: id, data: { stage, jobId: job.jobId }, ip: req.ip });
    return { ok: true, jobId: job.jobId };
  });

  app.post<{ Params: { id: string } }>('/api/scene-exceptions/:id/dismiss', { preHandler: requireRole('editor') }, async (req) => {
    await query(`UPDATE scene_exceptions SET status = 'dismissed', resolved_by = $2, resolved_at = now() WHERE id = $1`, [uuid.parse(req.params.id), `user:${req.user!.id}`]);
    return { ok: true };
  });

  /** Slice YouTube Shorts (25-58s vertical clips + SRT) from a rendered production video. */
  app.post<{ Params: { id: string } }>('/api/productions/:id/shorts', { preHandler: requireRole('editor') }, async (req, reply) => {
    const id = uuid.parse(req.params.id);
    const body = z
      .object({
        maxShorts: z.number().int().min(1).max(10).optional(),
        minSeconds: z.number().min(5).max(58).optional(),
        maxSeconds: z.number().min(10).max(59).optional(),
        targetSeconds: z.number().min(10).max(58).optional(),
        force: z.boolean().optional(),
      })
      .parse(req.body ?? {});
    const p = await getProduction(id);
    if (!p) return reply.code(404).send({ error: 'not found' });
    const finalArt = await queryOne<{ file_path: string | null; input_hash: string }>(
      `SELECT file_path, input_hash FROM media_artifacts WHERE production_id = $1 AND kind = 'final' ORDER BY version DESC LIMIT 1`,
      [id],
    );
    const tlArt = await queryOne<{ file_path: string | null; input_hash: string }>(
      `SELECT file_path, input_hash FROM media_artifacts WHERE production_id = $1 AND kind = 'timeline' ORDER BY version DESC LIMIT 1`,
      [id],
    );
    const finalFile = safeFile(finalArt?.file_path);
    const tlFile = safeFile(tlArt?.file_path);
    if (!finalFile || !tlFile) return reply.code(409).send({ error: 'final video and timeline are required before generating Shorts' });
    const spec = await latestSpec(id);
    const timeline = JSON.parse(readFileSync(tlFile, 'utf8')) as Timeline;
    const encSetting = await getSetting<unknown>('render.encoder', 'libx264');
    const encoder = typeof encSetting === 'string' ? encSetting : String((encSetting as { fallback?: string } | null)?.fallback ?? 'libx264');
    const actor = `user:${req.user!.id}`;
    const result = await generateShortsArtifacts({
      production: p,
      spec,
      timeline,
      timelineHash: tlArt!.input_hash,
      finalVideoPath: finalFile,
      actor,
      encoder,
      overrides: { ...body, force: body.force ?? true },
    });
    await audit({ actor, action: 'production.generate_shorts', entityType: 'production', entityId: id, data: { count: result.shorts.length }, ip: req.ip });
    return { ok: true, ...result };
  });

  // ---------------- Render queue ----------------
  app.get('/api/render/queue', { preHandler: requireRole('viewer') }, async () => {
    const queues = await Promise.all(
      MEDIA_QUEUES.map(async (b) => {
        const q = getQueue(BOTS[b].queue);
        const c = await q.getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed', 'prioritized');
        const active = await q.getJobs(['active'], 0, 5);
        return { bot: b, queue: BOTS[b].queue, counts: c, active: active.map((j) => ({ id: j.id, productionId: j.data?.productionId, progress: j.progress })) };
      }),
    );
    const progress = await query(`SELECT r.*, p.code, p.title, p.state FROM render_progress r JOIN productions p ON p.id = r.production_id WHERE r.updated_at > now() - interval '2 days' ORDER BY r.updated_at DESC LIMIT 20`);
    const recent = await query(`SELECT a.id, a.kind, a.version, a.size_bytes, a.metadata, a.created_at, p.code, p.title, p.id AS production_id FROM media_artifacts a JOIN productions p ON p.id = a.production_id WHERE a.kind IN ('final','preview') ORDER BY a.created_at DESC LIMIT 12`);
    return { queues, progress, recent, preset: await getSetting('render.preset', 'lite'), presetSource: await getSetting('render.preset_source', ''), presets: await getSetting('render.presets', {}) };
  });
}

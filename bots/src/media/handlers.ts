import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { audit, getSetting, query, queryOne, repoRoot, withTransaction } from '@tkt/database';
import {
  audioDurationMs, buildSoundtrack, chunkNarration, compileVideo, CompileError, contactSheet, DEFAULT_SARVAM_CONFIG, ffmpeg, inspectVideo,
  muxAudio, normalizeNarration, planTimeline, renderLite, renderStandard, sarvamCacheKey, sarvamCostInr, SarvamError, sarvamTts,
  thumbnailCandidates, toSrt, validateSarvamConfig, type NarrationClip, type SarvamConfig, type Timeline,
} from '@tkt/engine';
import { BOTS, type BotId } from '@tkt/shared-types';
import { NonRetryableError, RateLimitedError, type BotContext, type BotHandler, type NextJob } from '@tkt/queue-sdk';
import {
  abs, fileSha256, findArtifact, hashJson, latestArtifact, latestSpec, loadRegistry, productionDir, rel, renderPreset, reportProgress,
  requireProduction, saveArtifact, type RenderSpecRow,
} from './store.js';
import { importAssetLibrary } from './assets.js';
import { generateShortsArtifacts } from './shorts.js';

/**
 * Media production workers (Phase 4/5). Dependency graph per production:
 *   asset-manager → voice → timeline → { captions, sound-design, animation(preview) }
 *   animation → renderer (waits for soundtrack + captions) → { quality-inspector, thumbnail }
 */

const nextJob = (bot: BotId, ctx: BotContext<any>, payload: Record<string, unknown>): NextJob => ({
  queue: BOTS[bot].queue,
  envelope: { productionId: ctx.envelope.productionId, stage: bot, inputHash: hashJson({ bot, payload }), payload, requestedBy: `bot:${ctx.botId}` },
});

async function compileFor(spec: RenderSpecRow) {
  const registry = await loadRegistry();
  const preset = await renderPreset(spec.spec as { preset?: string });
  return { compiled: compileVideo(spec.spec, { preset, registry }), registry, preset };
}

// ---------------------------------------------------------------------------
// 9. Asset Manager
// ---------------------------------------------------------------------------
export const assetManagerHandler: BotHandler<{ mode?: 'import' | 'prepare'; specVersion?: number }> = async (ctx) => {
  if (ctx.payload.mode === 'import' || !ctx.envelope.productionId) {
    const summary = await importAssetLibrary((m) => ctx.log('info', m), ctx.signal);
    return { output: summary };
  }
  const p = await requireProduction(ctx.envelope.productionId);
  const spec = await latestSpec(p.id);
  try {
    const { compiled, preset } = await compileFor(spec);
    const dir = productionDir(p, spec.version);
    const planFile = join(dir, 'compiled-plan.json');
    writeFileSync(planFile, JSON.stringify({ preset, substitutions: compiled.substitutions, warnings: compiled.warnings, scenes: compiled.scenes.map((s) => ({ id: s.spec.id, environment: s.environment, lighting: s.lighting, props: s.props.map((x) => ({ id: x.id, requested: x.asset, resolved: x.resolved.key, kind: x.resolved.kind })) })) }, null, 2));
    await saveArtifact(p.id, 'compiled_plan', spec.content_hash, planFile, { preset, substitutions: compiled.substitutions, warnings: compiled.warnings }, `bot:${ctx.botId}`);
    // asset usage (procedural assets are registered under their keys too)
    for (const s of compiled.scenes)
      for (const key of [s.environment, ...s.props.map((x) => x.resolved.key), ...s.spec.characters.map((c) => compiled.spec.cast.find((k) => k.id === c.castId)?.character ?? '')])
        await query(
          `INSERT INTO asset_usage (asset_id, production_id, scene_key) SELECT id, $2, $3 FROM assets WHERE asset_key = $1 ON CONFLICT DO NOTHING`,
          [key, p.id, s.spec.id],
        );
    await query(`UPDATE scene_exceptions SET status = 'resolved', resolved_by = $2, resolved_at = now() WHERE production_id = $1 AND status = 'open'`, [p.id, `bot:${ctx.botId}`]);
    return { output: { preset, substitutions: compiled.substitutions.length, warnings: compiled.warnings }, next: [nextJob('voice', ctx, { specVersion: spec.version })] };
  } catch (e) {
    if (!(e instanceof CompileError)) throw e;
    for (const sceneId of e.exceptionScenes.length ? e.exceptionScenes : [null])
      await query('INSERT INTO scene_exceptions (production_id, spec_version, scene_id, issues) VALUES ($1,$2,$3,$4::jsonb)', [
        p.id, spec.version, sceneId, JSON.stringify(e.issues.filter((i) => (i.sceneId ?? null) === sceneId)),
      ]);
    await ctx.log('warn', `storyboard rejected by the scene compiler: ${e.message}`);
    return { output: { rejected: true, issues: e.issues }, doneState: 'NEEDS_MANUAL_REVIEW' };
  }
};

// ---------------------------------------------------------------------------
// 10. Voice Artist (Sarvam primary; supplied narration; explicit silent)
// ---------------------------------------------------------------------------
interface SegRow { id: string; segment_key: string; provider: string; audio_path: string; duration_ms: number; sha256: string | null; text: string }

export const voiceHandler: BotHandler<{ specVersion: number }> = async (ctx) => {
  const p = await requireProduction(ctx.envelope.productionId);
  const spec = await latestSpec(p.id);
  if (!spec.narration.length) throw new NonRetryableError('render spec has no narration segments');
  const dir = productionDir(p, spec.version);
  const existing = await query<SegRow>('SELECT * FROM narration_segments WHERE production_id = $1 AND spec_version = $2', [p.id, spec.version]);
  const provider = await getSetting<string>('voice.provider', 'sarvam');
  const cfg: SarvamConfig = { ...DEFAULT_SARVAM_CONFIG, ...(await getSetting<Partial<SarvamConfig>>('voice.sarvam', {})) } as SarvamConfig;
  const apiKey = process.env.SARVAM_API_KEY ?? '';
  const results: { segmentId: string; source: string; durationMs: number; cached: boolean }[] = [];

  for (const [i, seg] of spec.narration.entries()) {
    await ctx.checkCancelled();
    const have = existing.find((r) => r.segment_key === seg.segmentId);
    // 1. Reuse existing audio for exactly this text (supplied file or earlier synthesis).
    if (have && have.text === seg.text && existsSync(abs(have.audio_path)) && (!have.sha256 || fileSha256(abs(have.audio_path)) === have.sha256)) {
      results.push({ segmentId: seg.segmentId, source: have.provider, durationMs: have.duration_ms, cached: true });
      continue;
    }
    if (spec.silent) continue; // explicit, human-chosen silent demonstration: no audio at all
    if (provider !== 'sarvam') throw new NonRetryableError(`voice provider "${provider}" is not implemented`);
    if (!apiKey) {
      // Blocked, not failed: a human must add credentials or supply narration files.
      await ctx.log('warn', `VOICE BLOCKED: SARVAM_API_KEY is not configured and segment ${seg.segmentId} has no supplied narration`);
      await audit({ actor: `bot:${ctx.botId}`, action: 'voice.blocked', entityType: 'production', entityId: p.id, data: { reason: 'missing SARVAM_API_KEY', segment: seg.segmentId } });
      return { output: { blocked: true, reason: 'SARVAM_API_KEY not configured; supply narration audio per segment or mark the package silent' }, doneState: 'NEEDS_MANUAL_REVIEW' };
    }
    const errs = validateSarvamConfig(cfg);
    if (errs.length) throw new NonRetryableError(`voice.sarvam setting invalid: ${errs.join('; ')}`);
    // 2. Synthesise with Sarvam, chunked at sentence boundaries; shared cache by content key.
    const key = sarvamCacheKey(seg.text, cfg);
    const cacheDir = join(repoRoot(), 'output', 'cache', 'tts');
    mkdirSync(cacheDir, { recursive: true });
    const cached = join(cacheDir, `${key}.wav`);
    let requestId: string | undefined;
    let wasCached = existsSync(cached);
    if (!wasCached) {
      const parts: string[] = [];
      for (const [ci, chunk] of chunkNarration(seg.text).entries()) {
        const t0 = Date.now();
        try {
          const r = await sarvamTts(apiKey, chunk, cfg, { signal: ctx.signal });
          requestId = r.requestId;
          const part = join(cacheDir, `${key}.part${ci}.wav`);
          writeFileSync(part, r.audio);
          parts.push(part);
          await query(
            `INSERT INTO api_usage (provider, model, bot_id, production_id, task, units, cost_usd, success, latency_ms) VALUES ('sarvam', $1, $2, $3, $4, $5, 0, true, $6)`,
            [cfg.model, ctx.botId, p.id, `tts segment ${seg.segmentId} cost_inr=${sarvamCostInr(r.characters, cfg.model)}`, r.characters, Date.now() - t0],
          );
        } catch (err) {
          await query(`INSERT INTO api_usage (provider, model, bot_id, production_id, task, units, success, latency_ms) VALUES ('sarvam', $1, $2, $3, $4, $5, false, $6)`, [
            cfg.model, ctx.botId, p.id, `tts segment ${seg.segmentId} error`, chunk.length, Date.now() - t0,
          ]);
          if (err instanceof SarvamError) {
            if (err.status === 429 || err.status === 503) throw new RateLimitedError(30_000, err.message);
            if (!err.retryable) throw new NonRetryableError(err.message);
          }
          throw err;
        }
      }
      if (parts.length === 1) copyFileSync(parts[0]!, cached);
      else {
        const list = join(cacheDir, `${key}.txt`);
        writeFileSync(list, parts.map((x) => `file '${x.replace(/\\/g, '/')}'`).join('\n'));
        await ffmpeg(['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', cached]);
      }
    }
    const out = join(dir, `narration-${String(i + 1).padStart(2, '0')}-${seg.segmentId}.wav`);
    await normalizeNarration(cached, out, ctx.signal);
    const durationMs = await audioDurationMs(out);
    await query(
      `INSERT INTO narration_segments (production_id, segment_index, segment_key, spec_version, text, cache_key, provider, voice, params, audio_path, duration_ms, duration_source, sha256, request_id, characters, cached, cost_usd)
       VALUES ($1,$2,$3,$4,$5,$6,'sarvam',$7,$8::jsonb,$9,$10,'ffprobe',$11,$12,$13,$14,0)
       ON CONFLICT (production_id, segment_key, spec_version) DO UPDATE SET text = EXCLUDED.text, cache_key = EXCLUDED.cache_key, audio_path = EXCLUDED.audio_path, duration_ms = EXCLUDED.duration_ms, sha256 = EXCLUDED.sha256, request_id = EXCLUDED.request_id, cached = EXCLUDED.cached, provider = 'sarvam'`,
      [p.id, i, seg.segmentId, spec.version, seg.text, key, cfg.speaker ?? `${cfg.model}:default`, JSON.stringify(cfg), rel(out), durationMs, fileSha256(out), requestId ?? null, seg.text.length, wasCached],
    );
    wasCached = false;
    results.push({ segmentId: seg.segmentId, source: 'sarvam', durationMs, cached: existsSync(cached) && !requestId });
  }
  if (!spec.silent && results.length !== spec.narration.length) throw new NonRetryableError('narration incomplete');
  return { output: { silent: spec.silent, segments: results }, next: [nextJob('timeline', ctx, { specVersion: spec.version, narration: results.map((r) => [r.segmentId, r.durationMs]) })] };
};

// ---------------------------------------------------------------------------
// 11. Timeline Engineer
// ---------------------------------------------------------------------------
async function narrationClips(productionId: string, spec: RenderSpecRow): Promise<NarrationClip[] | null> {
  if (spec.silent) {
    // Planned on-screen time for captions in an explicitly silent demonstration (~2.6 words/s).
    return spec.narration.map((n) => ({ segmentId: n.segmentId, text: n.text, durationMs: Math.max(1500, Math.round((n.text.split(/\s+/).length / 2.6) * 1000)), durationSource: 'planned_silent' as const }));
  }
  const rows = await query<SegRow>('SELECT * FROM narration_segments WHERE production_id = $1 AND spec_version = $2', [productionId, spec.version]);
  return spec.narration.map((n) => {
    const r = rows.find((x) => x.segment_key === n.segmentId);
    if (!r) throw new NonRetryableError(`no narration audio for segment ${n.segmentId}`);
    return { segmentId: n.segmentId, text: n.text, durationMs: r.duration_ms, audioPath: abs(r.audio_path), durationSource: 'ffprobe' as const };
  });
}

export const timelineHandler: BotHandler<{ specVersion: number }> = async (ctx) => {
  const p = await requireProduction(ctx.envelope.productionId);
  const spec = await latestSpec(p.id);
  const { compiled } = await compileFor(spec);
  const clips = await narrationClips(p.id, spec);
  const tl = planTimeline(compiled.spec, clips);
  const dir = productionDir(p, spec.version);
  const file = join(dir, 'timeline.json');
  writeFileSync(file, JSON.stringify(tl, null, 2));
  const tlHash = hashJson(tl);
  await saveArtifact(p.id, 'timeline', tlHash, file, { totalFrames: tl.totalFrames, durationMs: tl.durationMs, scenes: tl.scenes.length, captions: tl.captions.length, captionMethod: tl.captionMethod, hasNarrationAudio: tl.hasNarrationAudio }, `bot:${ctx.botId}`);
  const payload = { specVersion: spec.version, timelineHash: tlHash };
  return {
    output: { timelineHash: tlHash, frames: tl.totalFrames, durationMs: tl.durationMs },
    next: [nextJob('captions', ctx, payload), nextJob('sound-design', ctx, payload), nextJob('animation', ctx, payload)],
  };
};

async function loadTimeline(productionId: string, timelineHash: string): Promise<Timeline> {
  const a = await findArtifact(productionId, 'timeline', timelineHash);
  if (!a?.file_path) throw new NonRetryableError(`timeline ${timelineHash} not found`);
  return JSON.parse(readFileSync(abs(a.file_path), 'utf8')) as Timeline;
}

// ---------------------------------------------------------------------------
// 14. Caption Editor
// ---------------------------------------------------------------------------
export const captionsHandler: BotHandler<{ specVersion: number; timelineHash: string }> = async (ctx) => {
  const p = await requireProduction(ctx.envelope.productionId);
  const tl = await loadTimeline(p.id, ctx.payload.timelineHash);
  const dir = productionDir(p, ctx.payload.specVersion);
  const srt = join(dir, 'captions.srt');
  writeFileSync(srt, toSrt(tl));
  const overlaps = tl.captions.filter((c, i) => i > 0 && c.startFrame < tl.captions[i - 1]!.endFrame).length;
  if (overlaps) throw new NonRetryableError(`caption cues overlap (${overlaps})`);
  await saveArtifact(p.id, 'captions_srt', ctx.payload.timelineHash, srt, { cues: tl.captions.length, method: tl.captionMethod, burnIn: true }, `bot:${ctx.botId}`);
  return { output: { cues: tl.captions.length, method: tl.captionMethod } };
};

// ---------------------------------------------------------------------------
// 13. Sound Designer
// ---------------------------------------------------------------------------
export const soundDesignHandler: BotHandler<{ specVersion: number; timelineHash: string }> = async (ctx) => {
  const p = await requireProduction(ctx.envelope.productionId);
  const spec = await latestSpec(p.id);
  const tl = await loadTimeline(p.id, ctx.payload.timelineHash);
  const { compiled } = await compileFor(spec);
  const dir = productionDir(p, spec.version);
  const music = compiled.spec.music && compiled.audioAssets[compiled.spec.music.asset] ? { file: abs(compiled.audioAssets[compiled.spec.music.asset]!), volume: compiled.spec.music.volume } : undefined;
  const sfx = tl.sounds.filter((s) => compiled.audioAssets[s.sfx]).map((s) => ({ file: abs(compiled.audioAssets[s.sfx]!), frame: s.frame, volume: s.volume }));
  const out = join(dir, 'soundtrack.m4a');
  const r = await buildSoundtrack({ timeline: tl, out, music, sfx, signal: ctx.signal });
  await saveArtifact(p.id, 'soundtrack', ctx.payload.timelineHash, r.out, { hasNarration: r.hasNarration, hasMusic: r.hasMusic, sfx: r.sfxCount, silent: !r.out, loudnessTarget: -16 }, `bot:${ctx.botId}`);
  return { output: { silent: !r.out, hasNarration: r.hasNarration, hasMusic: r.hasMusic, sfx: r.sfxCount } };
};

// ---------------------------------------------------------------------------
// 12. Animation Director (scene construction + preview render)
// ---------------------------------------------------------------------------
async function renderVideo(ctx: BotContext<any>, kind: 'preview' | 'final', spec: RenderSpecRow, tl: Timeline, size: { width: number; height: number }, out: string) {
  const p = await requireProduction(ctx.envelope.productionId);
  const { registry, preset } = await compileFor(spec);
  const cacheDir = join(repoRoot(), 'output', 'cache', 'segments', p.code);
  const onProgress = (pr: { frame: number; total: number; sceneId?: string; phase: string }) => {
    void reportProgress(p.id, kind, pr);
    void ctx.progress(Math.round((pr.frame / Math.max(1, pr.total)) * 100), `${kind} ${pr.phase} ${pr.frame}/${pr.total}`);
  };
  const workers = (await getSetting<number>('render.workers', 0)) || undefined;
  // render.encoder is either "libx264" or (migration 003) { prefer: [...], fallback: "libx264" }
  const encSetting = await getSetting<unknown>('render.encoder', 'libx264');
  const encoder = typeof encSetting === 'string' ? encSetting : String((encSetting as { fallback?: string } | null)?.fallback ?? 'libx264');
  if (preset === 'standard') {
    const r = await renderStandard({ spec: spec.spec, registry, timeline: tl, width: size.width, height: size.height, out, cacheDir, signal: ctx.signal, encoder, onProgress });
    return { preset, backend: r.renderer, wallMs: Math.round(r.wallMs), gpu: r.webglRenderer };
  }
  const r = await renderLite({ spec: spec.spec, registry, preset, timeline: tl, width: size.width, height: size.height, out, cacheDir, workers, encoder, signal: ctx.signal, onProgress });
  await reportProgress(p.id, kind, { frame: tl.totalFrames, total: tl.totalFrames, phase: 'done' }, true);
  return { preset, backend: r.backend, wallMs: Math.round(r.wallMs), segments: r.segments.map((s) => ({ scene: s.sceneId, cached: s.cached, ms: Math.round(s.wallMs), attempts: s.attempts })) };
}

export const animationHandler: BotHandler<{ specVersion: number; timelineHash: string }> = async (ctx) => {
  const p = await requireProduction(ctx.envelope.productionId);
  const spec = await latestSpec(p.id);
  const tl = await loadTimeline(p.id, ctx.payload.timelineHash);
  const size = await getSetting('render.preview_size', { width: 540, height: 960 });
  const out = join(productionDir(p, spec.version), 'preview-540x960.mp4');
  const r = await renderVideo(ctx, 'preview', spec, tl, size, out);
  await saveArtifact(p.id, 'preview', ctx.payload.timelineHash, out, { ...size, ...r, audio: false }, `bot:${ctx.botId}`);
  return { output: r, next: [nextJob('renderer', ctx, { specVersion: spec.version, timelineHash: ctx.payload.timelineHash })] };
};

// ---------------------------------------------------------------------------
// 16. Render Worker (final composition)
// ---------------------------------------------------------------------------
export const rendererHandler: BotHandler<{ specVersion: number; timelineHash: string }> = async (ctx) => {
  const p = await requireProduction(ctx.envelope.productionId);
  const spec = await latestSpec(p.id);
  const h = ctx.payload.timelineHash;
  const soundtrack = await findArtifact(p.id, 'soundtrack', h);
  const captions = await findArtifact(p.id, 'captions_srt', h);
  // Dependencies run in parallel; wait (without using up attempts) until they exist.
  if (!soundtrack || !captions) throw new RateLimitedError(4000, `waiting for ${!soundtrack ? 'soundtrack' : ''}${!soundtrack && !captions ? ' and ' : ''}${!captions ? 'captions' : ''}`);
  const tl = await loadTimeline(p.id, h);
  const size = await getSetting('render.final_size', { width: 1080, height: 1920 });
  const dir = productionDir(p, spec.version);
  const raw = join(dir, `video-${size.width}x${size.height}.mp4`);
  const r = await renderVideo(ctx, 'final', spec, tl, size, raw);
  await saveArtifact(p.id, 'video_raw', h, raw, { ...size, ...r }, `bot:${ctx.botId}`);
  const final = join(dir, `final-${size.width}x${size.height}.mp4`);
  await muxAudio(raw, soundtrack.file_path ? abs(soundtrack.file_path) : null, final, ctx.signal);
  const art = await saveArtifact(p.id, 'final', h, final, { ...size, fps: tl.fps, frames: tl.totalFrames, durationMs: tl.durationMs, audio: !!soundtrack.file_path, narration: tl.hasNarrationAudio, preset: r.preset }, `bot:${ctx.botId}`);
  const ro = await queryOne<{ id: string }>(
    `INSERT INTO render_outputs (production_id, kind, version, file_path, sha256, width, height, fps, duration_ms, video_codec, audio_codec, size_bytes)
     SELECT $1, 'final', COALESCE(max(version),0)+1, $2, $3, $4, $5, $6, $7, 'h264', $8, (SELECT size_bytes FROM media_artifacts WHERE id = $9) FROM render_outputs WHERE production_id = $1 AND kind = 'final'
     RETURNING id`,
    [p.id, rel(final), art.sha256, size.width, size.height, tl.fps, tl.durationMs, soundtrack.file_path ? 'aac' : null, art.id],
  );
  const encSetting = await getSetting<unknown>('render.encoder', 'libx264');
  const encoder = typeof encSetting === 'string' ? encSetting : String((encSetting as { fallback?: string } | null)?.fallback ?? 'libx264');
  // Shorts are a bonus: if slicing fails, the full ~3 min video is still the deliverable.
  let shortsResult: Awaited<ReturnType<typeof generateShortsArtifacts>> = { skipped: true, reason: 'shorts failed', shorts: [] };
  try {
    shortsResult = await generateShortsArtifacts({
      production: p,
      spec,
      timeline: tl,
      timelineHash: h,
      finalVideoPath: final,
      actor: `bot:${ctx.botId}`,
      encoder,
      signal: ctx.signal,
    });
  } catch (err) {
    ctx.signal.throwIfAborted();
    await ctx.log('warn', `Shorts generation failed (${(err as Error).message}); continuing with the long video only`);
  }
  if (!shortsResult.skipped) {
    await ctx.log('info', `generated ${shortsResult.shorts.length} YouTube Short(s) from ${Math.round(tl.durationMs / 1000)}s render`);
  }
  const payload = { specVersion: spec.version, timelineHash: h, renderOutputId: ro!.id };
  return { output: { final: rel(final), shorts: shortsResult.shorts, ...r }, next: [nextJob('quality-inspector', ctx, payload), nextJob('thumbnail', ctx, payload)] };
};

// ---------------------------------------------------------------------------
// 17. Quality Inspector
// ---------------------------------------------------------------------------
export const qualityHandler: BotHandler<{ specVersion: number; timelineHash: string; renderOutputId: string }> = async (ctx) => {
  const p = await requireProduction(ctx.envelope.productionId);
  const spec = await latestSpec(p.id);
  const ro = await queryOne<{ id: string; file_path: string; width: number; height: number }>('SELECT * FROM render_outputs WHERE id = $1', [ctx.payload.renderOutputId]);
  if (!ro) throw new NonRetryableError('render output not found');
  const tl = await loadTimeline(p.id, ctx.payload.timelineHash);
  const file = abs(ro.file_path);
  const report = await inspectVideo(file, { width: ro.width, height: ro.height, fps: tl.fps, frames: tl.totalFrames, durationMs: tl.durationMs, requireAudio: tl.hasNarrationAudio, timeline: tl });
  const plan = await latestArtifact(p.id, 'compiled_plan');
  report.checks.push({ name: 'asset_references', ok: !!plan, severity: plan ? 'info' : 'error', detail: plan ? `scene compiler validated all references (${(plan.metadata.substitutions as unknown[] | undefined)?.length ?? 0} documented substitutions)` : 'no compiled plan' });
  const open = await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM scene_exceptions WHERE production_id = $1 AND status = 'open'`, [p.id]);
  report.checks.push({ name: 'scene_exceptions', ok: (open?.n ?? 0) === 0, severity: (open?.n ?? 0) ? 'error' : 'info', detail: `${open?.n ?? 0} open` });
  report.checks.push({ name: 'visual_review', ok: false, severity: 'warning', detail: 'technical checks only — a human must review the contact sheet and video before approval' });
  report.passed = report.checks.every((c) => c.ok || c.severity !== 'error');
  const dir = productionDir(p, spec.version);
  const sheet = join(dir, 'contact-sheet.png');
  await contactSheet(file, sheet, { frames: tl.totalFrames, cols: 4, rows: 3, tileWidth: 270 });
  await saveArtifact(p.id, 'contact_sheet', ctx.payload.timelineHash, sheet, { cols: 4, rows: 3 }, `bot:${ctx.botId}`);
  const reportFile = join(dir, 'quality-report.json');
  writeFileSync(reportFile, JSON.stringify(report, null, 2));
  await saveArtifact(p.id, 'qa_report', ctx.payload.timelineHash, reportFile, { passed: report.passed }, `bot:${ctx.botId}`);
  await query('INSERT INTO quality_reports (render_output_id, passed, checks) VALUES ($1, $2, $3::jsonb)', [ro.id, report.passed, JSON.stringify({ checks: report.checks, measured: report.measured })]);
  await ctx.log(report.passed ? 'info' : 'warn', `quality inspection ${report.passed ? 'passed technical checks — awaiting human review' : 'FAILED'}`);
  // Never auto-publish: passing videos wait for human review (cloud upload is Phase 6).
  return { output: { passed: report.passed, failed: report.checks.filter((c) => !c.ok && c.severity === 'error').map((c) => c.name) }, doneState: report.passed ? null : 'NEEDS_MANUAL_REVIEW' };
};

// ---------------------------------------------------------------------------
// 15. Thumbnail Designer
// ---------------------------------------------------------------------------
export const thumbnailHandler: BotHandler<{ specVersion: number; timelineHash: string; renderOutputId: string }> = async (ctx) => {
  const p = await requireProduction(ctx.envelope.productionId);
  const spec = await latestSpec(p.id);
  const { compiled } = await compileFor(spec);
  const tl = await loadTimeline(p.id, ctx.payload.timelineHash);
  // Representative frames: the moment of highest action in early, middle and late scenes.
  const pick = (sceneIdx: number, frac: number) => {
    const s = tl.scenes[Math.min(sceneIdx, tl.scenes.length - 1)]!;
    return Math.round(s.startFrame + (s.endFrame - s.startFrame) * frac);
  };
  const frames = [pick(0, 0.7), pick(Math.floor(tl.scenes.length / 2), 0.6), pick(tl.scenes.length - 2, 0.65)];
  const cands = thumbnailCandidates(compiled, tl, compiled.spec.title, frames);
  const dir = join(productionDir(p, spec.version), 'thumbnails');
  mkdirSync(dir, { recursive: true });
  await withTransaction(async (db) => {
    await query('UPDATE thumbnails SET selected = false WHERE production_id = $1', [p.id], db);
    for (const [i, c] of cands.entries()) {
      const f = join(dir, `thumb-${i + 1}-${c.layout}.png`);
      writeFileSync(f, c.png);
      await query('INSERT INTO thumbnails (production_id, file_path, sha256, evaluation, selected) VALUES ($1,$2,$3,$4::jsonb,$5)', [p.id, rel(f), fileSha256(f), JSON.stringify({ frame: c.frame, layout: c.layout, method: 'programmatic-frame+svg-typography' }), i === 0], db);
    }
  });
  return { output: { candidates: cands.length } };
};

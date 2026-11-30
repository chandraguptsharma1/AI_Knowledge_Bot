/**
 * Phase 4/5 media pipeline with REAL FFmpeg renders, REAL Postgres/Redis and the nine
 * media workers as separate processes. Narration here is a generated test tone
 * (supplied-audio path) or an explicitly silent package — never a fake Sarvam response.
 */
import { join } from 'node:path';
import { mkdirSync, rmSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePool, createProduction, getSetting, migrate, query, queryOne, repoRoot, setSetting, transitionProduction } from '@tkt/database';
import { audioDurationMs, compileVideo, detectH264Encoders, ffmpeg, inspectVideo, planTimeline, renderLite } from '@tkt/engine';
import { closeQueues, closeSharedRedis, enqueue } from '@tkt/queue-sdk';
import { BOTS } from '@tkt/shared-types';
import { killAll, spawnBot, waitFor, waitForWorkers } from './helpers.js';

const root = repoRoot();
const tmp = join(root, 'output', 'test-media');
const MEDIA_BOTS = ['asset-manager', 'voice', 'timeline', 'captions', 'sound-design', 'animation', 'renderer', 'quality-inspector', 'thumbnail'] as const;
const saved: Record<string, unknown> = {};

const spec = (id: string) => ({
  schemaVersion: '2.0', id, title: `Media test ${id}`, period: 'any',
  cast: [{ id: 'a', character: 'alex' }],
  scenes: [
    { id: 'S1', segmentIds: ['n1'], environment: 'laboratory', camera: { preset: 'push_in', target: 'a' }, characters: [{ castId: 'a', x: 300, actions: [{ action: 'walk', start: 0, end: 0.6, toX: 520 }] }], props: [{ id: 'f', asset: 'flask', x: 700, lift: 0 }] },
    { id: 'S2', segmentIds: ['n2'], environment: 'outdoor_landscape', camera: { preset: 'establishing' }, characters: [{ castId: 'a', x: 540, actions: [{ action: 'wave', start: 0.1, end: 0.9 }] }], transition: 'fade' },
  ],
});
const narration = [{ segmentId: 'n1', text: 'A quick test of the pipeline.' }, { segmentId: 'n2', text: 'Goodbye.' }];

async function makeProduction(title: string, silent: boolean) {
  const p = await createProduction({ title }, 'test');
  const s = spec(p.code.replace(/[^A-Za-z0-9_-]/g, ''));
  await query(`INSERT INTO render_specs (production_id, version, source, spec, narration, silent, content_hash, created_by) VALUES ($1,1,'manual',$2::jsonb,$3::jsonb,$4,$5,'test')`, [p.id, JSON.stringify(s), JSON.stringify(narration), silent, `h-${p.id}`]);
  await transitionProduction(p.id, 'NEEDS_MANUAL_REVIEW', { actor: 'test', reason: 'test package' });
  return p;
}

async function start(productionId: string) {
  await enqueue(BOTS['asset-manager'].queue, { productionId, stage: 'asset-manager', inputHash: `h-${productionId}`, payload: { mode: 'prepare', specVersion: 1 }, requestedBy: 'test' });
}

beforeAll(async () => {
  await migrate(() => undefined);
  mkdirSync(tmp, { recursive: true });
  for (const k of ['render.final_size', 'render.preview_size', 'render.preset']) saved[k] = await getSetting(k, null);
  await setSetting('render.final_size', { width: 270, height: 480 }, 'test');
  await setSetting('render.preview_size', { width: 180, height: 320 }, 'test');
  await setSetting('render.preset', 'lite', 'test');
}, 60_000);

afterAll(async () => {
  await killAll();
  await query(`DELETE FROM productions WHERE title LIKE 'TEST:media%'`);
  for (const [k, v] of Object.entries(saved)) if (v !== null) await setSetting(k, v, 'test');
  rmSync(tmp, { recursive: true, force: true });
  await closeQueues();
  await closeSharedRedis();
  await closePool();
}, 60_000);

describe('media engine (real FFmpeg)', () => {
  it('extracts real audio duration with FFprobe', async () => {
    const f = join(tmp, 'tone.wav');
    await ffmpeg(['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.5', f]);
    expect(Math.abs((await audioDurationMs(f)) - 1500)).toBeLessThan(30);
  });

  it('renders, caches scene segments, recovers from encoder failure and validates output', async () => {
    const s = { ...spec('cache'), scenes: spec('cache').scenes.map((x) => ({ ...x, segmentIds: [], durationSeconds: 1 })) };
    const cv = compileVideo(s);
    const tl = planTimeline(cv.spec, null);
    const job = { spec: s, timeline: tl, width: 180, height: 320, cacheDir: join(tmp, 'cache'), workers: 2 };
    // unknown encoder names are refused outright (no silent fallback)
    await expect(renderLite({ ...job, out: join(tmp, 'bad.mp4'), encoder: 'no_such_encoder' })).rejects.toThrow(/unsupported encoder/);
    // runtime failure: an encoder FFmpeg lists but this machine can't run fails each scene attempt (retried once) and surfaces the error
    const working = await detectH264Encoders(['h264_nvenc', 'h264_amf']);
    const broken = ['h264_nvenc', 'h264_amf'].find((e) => !working.includes(e));
    if (broken) await expect(renderLite({ ...job, out: join(tmp, 'bad2.mp4'), encoder: broken, sceneRetries: 1 })).rejects.toThrow(/ffmpeg encode failed|encoder exited/);
    const r1 = await renderLite({ ...job, out: join(tmp, 'a.mp4') });
    expect(r1.segments.every((x) => !x.cached)).toBe(true);
    const r2 = await renderLite({ ...job, out: join(tmp, 'b.mp4') });
    expect(r2.segments.every((x) => x.cached)).toBe(true); // completed scenes are not regenerated
    const ok = await inspectVideo(join(tmp, 'b.mp4'), { width: 180, height: 320, fps: 30, frames: 60, durationMs: 2000, requireAudio: false, timeline: tl });
    expect(ok.passed).toBe(true);
    const wrong = await inspectVideo(join(tmp, 'b.mp4'), { width: 1080, height: 1920, fps: 30, frames: 61, requireAudio: true });
    expect(wrong.passed).toBe(false);
    expect(wrong.checks.filter((c) => !c.ok).map((c) => c.name)).toEqual(expect.arrayContaining(['dimensions', 'audio_present']));
  }, 120_000);
});

describe('media workers (separate processes, parallel productions)', () => {
  it('runs two productions concurrently to QA and blocks narration without credentials', async () => {
    for (const b of MEDIA_BOTS) spawnBot(b, { SARVAM_API_KEY: '' });
    for (const b of MEDIA_BOTS) await waitForWorkers(1, b);

    const silent = await makeProduction('TEST:media silent', true);
    const voiced = await makeProduction('TEST:media supplied narration', false);
    const blocked = await makeProduction('TEST:media no credentials', false);
    // supplied narration for `voiced`: generated tones (real files, measured by FFprobe)
    const dir = join(root, 'output', 'test-media', voiced.code);
    mkdirSync(dir, { recursive: true });
    for (const [i, [id, sec]] of ([['n1', 1.4], ['n2', 0.9]] as const).entries()) {
      const f = join(dir, `${id}.wav`);
      await ffmpeg(['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `sine=frequency=${330 + i * 110}:duration=${sec}`, '-ac', '1', '-ar', '48000', f]);
      await query(
        `INSERT INTO narration_segments (production_id, segment_index, segment_key, spec_version, text, cache_key, provider, voice, audio_path, duration_ms, duration_source) VALUES ($1,$2,$3,1,$4,'tone','manual','test tone',$5,$6,'ffprobe')`,
        [voiced.id, i, id, narration[i]!.text, f.slice(root.length + 1).replace(/\\/g, '/'), await audioDurationMs(f)],
      );
    }
    await Promise.all([start(silent.id), start(voiced.id), start(blocked.id)]);

    const state = async (id: string) => (await queryOne<{ state: string }>('SELECT state FROM productions WHERE id = $1', [id]))!.state;
    await waitFor(async () => (await state(blocked.id)) === 'NEEDS_MANUAL_REVIEW' && (await queryOne(`SELECT 1 FROM audit_log WHERE action = 'voice.blocked' AND entity_id = $1`, [blocked.id])), 60_000);
    const diag = async () => {
      const st = await query(`SELECT code, state, last_error FROM productions WHERE id = ANY($1::uuid[])`, [[silent.id, voiced.id, blocked.id]]);
      const r = (await import('@tkt/queue-sdk')).sharedRedis();
      const sems = { cpu: await r.zrange('tkt:sem:cpu', 0, -1, 'WITHSCORES'), io: await r.zrange('tkt:sem:io', 0, -1, 'WITHSCORES') };
      const runs = await query(`SELECT production_id, stage, status, error FROM job_runs WHERE production_id = ANY($1::uuid[]) ORDER BY started_at`, [[silent.id, voiced.id]]);
      const gp = await getSetting('production.global_pause', null);
      console.log('DIAG', JSON.stringify({ st, sems, gp, runs }).slice(0, 4000));
    };
    for (const p of [silent, voiced])
      await waitFor(async () => (await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM thumbnails WHERE production_id = $1`, [p.id]))!.n >= 3 && (await queryOne(`SELECT 1 FROM quality_reports q JOIN render_outputs r ON r.id = q.render_output_id WHERE r.production_id = $1`, [p.id])), 150_000, 1000).catch(async (e) => { await diag(); throw e; });

    for (const p of [silent, voiced]) {
      expect(await state(p.id)).toBe('QUALITY_CHECK');
      const qa = await queryOne<{ passed: boolean; checks: { checks: { name: string; ok: boolean; severity: string }[] } }>(`SELECT q.passed, q.checks FROM quality_reports q JOIN render_outputs r ON r.id = q.render_output_id WHERE r.production_id = $1`, [p.id]);
      expect(qa!.passed, JSON.stringify(qa!.checks.checks.filter((c) => !c.ok))).toBe(true);
      const kinds = (await query<{ kind: string }>('SELECT DISTINCT kind FROM media_artifacts WHERE production_id = $1', [p.id])).map((r) => r.kind);
      expect(kinds).toEqual(expect.arrayContaining(['compiled_plan', 'timeline', 'captions_srt', 'soundtrack', 'preview', 'video_raw', 'final', 'contact_sheet', 'qa_report']));
    }
    const finalVoiced = await queryOne<{ metadata: { audio: boolean; narration: boolean } }>(`SELECT metadata FROM media_artifacts WHERE production_id = $1 AND kind = 'final'`, [voiced.id]);
    expect(finalVoiced!.metadata).toMatchObject({ audio: true, narration: true });
    const finalSilent = await queryOne<{ metadata: { audio: boolean } }>(`SELECT metadata FROM media_artifacts WHERE production_id = $1 AND kind = 'final'`, [silent.id]);
    expect(finalSilent!.metadata.audio).toBe(false);

    // Parallelism: some stage of one production overlapped in time with a stage of the other.
    const runs = await query<{ production_id: string; started_at: Date; finished_at: Date }>(
      `SELECT production_id, started_at, finished_at FROM job_runs WHERE production_id = ANY($1::uuid[]) AND status = 'completed'`, [[silent.id, voiced.id]],
    );
    const a = runs.filter((r) => r.production_id === silent.id);
    const b = runs.filter((r) => r.production_id === voiced.id);
    const overlap = a.some((x) => b.some((y) => x.started_at < y.finished_at && y.started_at < x.finished_at));
    expect(overlap).toBe(true);
  }, 240_000);
});

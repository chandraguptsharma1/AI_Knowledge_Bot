import { describe, expect, it } from 'vitest';
import {
  capabilityRegistry, chunkNarration, CompileError, compileVideo, DEFAULT_SARVAM_CONFIG, loadManifest, phraseChunks, planTimeline, registryFromManifest,
  renderFrameSvg, SarvamError, sarvamTts, toSrt, validateSarvamConfig, verifyLicense, blinkAmount, type RegistryAsset,
} from '@tkt/engine';

const base = () => ({
  schemaVersion: '2.0',
  id: 'unit',
  title: 'Unit test',
  period: '1930s',
  cast: [{ id: 'a', character: 'professor_1930s' }],
  scenes: [
    { id: 'S1', durationSeconds: 2, environment: 'vintage_office', camera: { preset: 'push_in', target: 'a' }, characters: [{ castId: 'a', x: 400, actions: [{ action: 'walk', start: 0, end: 0.5, toX: 600 }] }], props: [{ id: 'desk', asset: 'desk', x: 800 }] },
    { id: 'S2', durationSeconds: 1, environment: 'classroom', camera: { preset: 'static' }, characters: [{ castId: 'a', x: 500, actions: [{ action: 'wave', start: 0.1, end: 0.9 }] }], transition: 'fade' },
  ],
});
const issues = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof CompileError) return e.issues.map((i) => i.code);
    throw e;
  }
  return [];
};

describe('scene schema + compiler', () => {
  it('accepts a valid storyboard and resolves every reference', () => {
    const cv = compileVideo(base());
    expect(cv.scenes).toHaveLength(2);
    expect(cv.scenes[0]!.props[0]!.resolved.kind).toBe('procedural');
  });
  it('rejects unsupported actions (schema) and unknown references', () => {
    const s = base();
    (s.scenes[0]!.characters![0]!.actions as unknown[]).push({ action: 'backflip', start: 0.6, end: 0.9 });
    expect(issues(() => compileVideo(s))).toContain('SCHEMA');
    const t = base();
    t.scenes[0]!.camera.target = 'ghost';
    expect(issues(() => compileVideo(t))).toContain('BAD_REFERENCE');
    const u = base();
    u.cast[0]!.character = 'nobody';
    expect(issues(() => compileVideo(u))).toContain('UNKNOWN_CHARACTER');
  });
  it('requires interaction targets and rejects overlapping actions', () => {
    const s = base();
    (s.scenes[0]!.characters![0]!.actions as unknown[]).push({ action: 'sit', start: 0.6, end: 0.9 });
    expect(issues(() => compileVideo(s))).toContain('ACTION_NEEDS_TARGET');
    const o = base();
    (o.scenes[0]!.characters![0]!.actions as unknown[]).push({ action: 'wave', start: 0.4, end: 0.8 });
    expect(issues(() => compileVideo(o))).toContain('OVERLAPPING_ACTIONS');
  });
  it('never silently renders an inaccurate object: period guard → exception, non-essential → dropped', () => {
    const s = base();
    (s.scenes[0]!.props as unknown[]).push({ id: 'pc', asset: 'computer', x: 700 });
    let err: CompileError | undefined;
    try { compileVideo(s); } catch (e) { err = e as CompileError; }
    expect(err?.issues.map((i) => i.code)).toContain('PERIOD_MISMATCH');
    expect(err?.exceptionScenes).toEqual(['S1']);
    const n = base();
    (n.scenes[0]!.props as unknown[]).push({ id: 'pc', asset: 'computer', x: 700, essential: false });
    const cv = compileVideo(n);
    expect(cv.substitutions.map((x) => x.rule)).toContain('dropped_non_essential');
  });
  it('enforces asset licensing and uses lite fallbacks for 3D assets', () => {
    const glb: RegistryAsset = { key: 'bottle3d', kind: 'prop', format: 'glb', status: 'approved', commercialUse: true, tags: ['bottle'], periods: ['any'], filePath: 'x.glb', fallbackProp: 'flask', presets: ['standard'] };
    const s = base();
    (s.scenes[0]!.props as unknown[]).push({ id: 'b', asset: 'bottle3d', x: 700 });
    expect(compileVideo(s, { registry: [glb] }).substitutions[0]!.rule).toBe('lite_fallback');
    expect(compileVideo(s, { registry: [glb], preset: 'standard' }).scenes[0]!.props[1]!.resolved.kind).toBe('glb');
    expect(issues(() => compileVideo(s, { registry: [{ ...glb, commercialUse: false }] }))).toContain('UNLICENSED_ASSET');
    expect(issues(() => compileVideo(s, { registry: [{ ...glb, status: 'pending' }] }))).toContain('MISSING_ESSENTIAL_ASSET');
    expect(issues(() => compileVideo(base(), { preset: 'cinematic' }))).toContain('UNSUPPORTED_PRESET');
  });
  it('capability registry reflects the real implementation', () => {
    const c = capabilityRegistry();
    expect(c.presets.cinematic).toBe('not_implemented');
    expect(c.actions.find((a) => a.key === 'sit')!.requires).toBe('seat');
    expect(c.characters.length).toBeGreaterThanOrEqual(8);
    expect(c.environments.length).toBeGreaterThanOrEqual(8);
  });
});

describe('asset license verification', () => {
  it('verifies shipped evidence and refuses mismatches', () => {
    for (const a of loadManifest()) expect(verifyLicense(a).verified).toBe(true);
    const a = loadManifest()[0]!;
    expect(verifyLicense({ ...a, license: 'CC-BY-4.0' }).verified).toBe(false);
    expect(verifyLicense({ ...a, licenseEvidence: undefined }).verified).toBe(false);
    expect(verifyLicense({ ...a, license: 'CC-BY-NC-4.0' }).commercial).toBe(false);
    expect(registryFromManifest().every((r) => r.status === 'approved')).toBe(true);
  });
});

describe('deterministic rendering + identity', () => {
  const cv = compileVideo(base());
  const tl = planTimeline(cv.spec, null);
  it('the same frame always produces the same SVG, different frames differ', () => {
    expect(renderFrameSvg(cv, tl, 17)).toBe(renderFrameSvg(cv, tl, 17));
    expect(renderFrameSvg(cv, tl, 17)).not.toBe(renderFrameSvg(cv, tl, 40));
  });
  it('a cast member keeps one identity (look + blink rhythm) across scenes', () => {
    expect(cv.looks.a).toBe(cv.looks.a);
    const s1 = renderFrameSvg(cv, tl, 5);
    const s2 = renderFrameSvg(cv, tl, 75);
    for (const colour of [cv.looks.a!.outfit.top, cv.looks.a!.skin]) {
      expect(s1).toContain(colour);
      expect(s2).toContain(colour);
    }
    expect(blinkAmount('a', 1.234)).toBe(blinkAmount('a', 1.234));
  });
  it('frame math: durations → exact frame counts at 30 fps', () => {
    expect(tl.totalFrames).toBe(90);
    expect(tl.scenes.map((s) => [s.startFrame, s.endFrame])).toEqual([[0, 60], [60, 90]]);
  });
});

describe('timeline from measured narration', () => {
  const spec = base() as unknown as { scenes: { segmentIds?: string[] }[] };
  spec.scenes[0]!.segmentIds = ['n1'];
  spec.scenes[1]!.segmentIds = ['n2'];
  const cv = compileVideo(spec);
  const clips = [
    { segmentId: 'n1', text: 'In 1936, a young mathematician imagined a new machine.', durationMs: 4000, audioPath: 'a.wav', durationSource: 'ffprobe' as const },
    { segmentId: 'n2', text: 'Not bad at all.', durationMs: 1500, audioPath: 'b.wav', durationSource: 'ffprobe' as const },
  ];
  it('uses actual audio duration as the master clock', () => {
    const tl = planTimeline(cv.spec, clips, { leadMs: 250, gapMs: 180, tailMs: 700 });
    expect(tl.narration.map((n) => n.startMs)).toEqual([250, 250 + 4000 + 180]);
    expect(tl.scenes[1]!.startFrame).toBe(Math.round(((250 + 4000 + 180) / 1000) * 30));
    expect(tl.durationMs).toBeGreaterThanOrEqual(250 + 4000 + 180 + 1500);
    expect(tl.captionMethod).toBe('phrase-proportional-within-measured-segment');
  });
  it('phrase captions stay inside their measured segment, never overlap, and export as SRT', () => {
    const tl = planTimeline(cv.spec, clips);
    for (let i = 1; i < tl.captions.length; i++) expect(tl.captions[i]!.startFrame).toBeGreaterThanOrEqual(tl.captions[i - 1]!.endFrame);
    const seg1End = Math.round(((250 + 4000) / 1000) * 30);
    expect(tl.captions.filter((c) => c.text.includes('mathematician'))[0]!.endFrame).toBeLessThanOrEqual(seg1End);
    expect(toSrt(tl)).toMatch(/^1\n00:00:00,\d{3} --> 00:00:0\d,\d{3}\n/);
    for (const p of phraseChunks('In 1936, a young mathematician imagined a machine that did not exist yet.')) expect(p.split(' ').length).toBeLessThanOrEqual(5);
  });
  it('rejects missing or uncovered narration segments', () => {
    expect(() => planTimeline(cv.spec, clips.slice(0, 1))).toThrow(/n2/);
    expect(() => planTimeline(cv.spec, [...clips, { ...clips[0]!, segmentId: 'extra' }])).toThrow(/not covered/);
  });
});

describe('Sarvam adapter (mocked HTTP — not a live test)', () => {
  const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(40)]).toString('base64');
  const fake = (status: number, body: unknown): typeof fetch => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  it('blocks without credentials and validates documented parameters', async () => {
    await expect(sarvamTts('', 'hello', DEFAULT_SARVAM_CONFIG)).rejects.toMatchObject({ code: 'missing_credentials', retryable: false });
    expect(validateSarvamConfig({ ...DEFAULT_SARVAM_CONFIG, speaker: 'made_up_voice' })).toHaveLength(1);
    expect(validateSarvamConfig({ ...DEFAULT_SARVAM_CONFIG, pace: 3 })).toHaveLength(1);
    expect(validateSarvamConfig({ ...DEFAULT_SARVAM_CONFIG, speaker: 'shubh' })).toHaveLength(0);
  });
  it('parses audio and classifies errors', async () => {
    const r = await sarvamTts('k', 'hello there', DEFAULT_SARVAM_CONFIG, { fetchImpl: fake(200, { request_id: 'r1', audios: [wav] }) });
    expect(r.audio.subarray(0, 4).toString()).toBe('RIFF');
    expect(r.requestId).toBe('r1');
    await expect(sarvamTts('k', 'x', DEFAULT_SARVAM_CONFIG, { fetchImpl: fake(429, { error: { code: 'rate_limit_exceeded_error', message: 'slow' } }) })).rejects.toMatchObject({ status: 429, retryable: true });
    await expect(sarvamTts('k', 'x', DEFAULT_SARVAM_CONFIG, { fetchImpl: fake(402, { error: { code: 'insufficient_quota_error', message: 'pay' } }) })).rejects.toMatchObject({ retryable: false });
    await expect(sarvamTts('k', 'x', DEFAULT_SARVAM_CONFIG, { fetchImpl: fake(200, { audios: [] }) })).rejects.toBeInstanceOf(SarvamError);
  });
  it('chunks long narration at sentence boundaries within the 2,500-char limit', () => {
    const long = Array.from({ length: 80 }, (_, i) => `Sentence number ${i} talks about history.`).join(' ');
    const chunks = chunkNarration(long);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(2500);
      expect(c.trim().endsWith('.')).toBe(true);
    }
  });
});

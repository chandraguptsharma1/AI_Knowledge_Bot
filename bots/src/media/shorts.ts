import { join } from 'node:path';
import { getSetting, type ProductionRow } from '@tkt/database';
import { extractShortClips, type ShortPlanOptions, type Timeline } from '@tkt/engine';
import { hashJson, productionDir, rel, saveArtifact, type RenderSpecRow } from './store.js';

export interface AutoShortsSetting {
  enabled: boolean;
  maxShorts: number;
  minSeconds: number;
  maxSeconds: number;
  targetSeconds: number;
  minSourceSeconds: number;
}

export const DEFAULT_AUTO_SHORTS: AutoShortsSetting = {
  enabled: true,
  maxShorts: 3,
  minSeconds: 25,
  maxSeconds: 58,
  targetSeconds: 45,
  minSourceSeconds: 60,
};

export async function generateShortsArtifacts(opts: {
  production: ProductionRow;
  spec: RenderSpecRow;
  timeline: Timeline;
  timelineHash: string;
  finalVideoPath: string;
  actor: string;
  encoder?: string;
  overrides?: ShortPlanOptions;
  signal?: AbortSignal;
}) {
  const cfg = {
    ...DEFAULT_AUTO_SHORTS,
    ...(await getSetting<Partial<AutoShortsSetting>>('production.auto_shorts', {})),
  };
  const planOpts: ShortPlanOptions = {
    maxShorts: opts.overrides?.maxShorts ?? cfg.maxShorts,
    minSeconds: opts.overrides?.minSeconds ?? cfg.minSeconds,
    maxSeconds: opts.overrides?.maxSeconds ?? cfg.maxSeconds,
    targetSeconds: opts.overrides?.targetSeconds ?? cfg.targetSeconds,
    minSourceSeconds: opts.overrides?.minSourceSeconds ?? cfg.minSourceSeconds,
    force: opts.overrides?.force,
  };
  if (!opts.overrides?.force && !cfg.enabled) {
    return { skipped: true, reason: 'auto_shorts disabled', shorts: [] as unknown[] };
  }

  const narrationTexts = Object.fromEntries(opts.spec.narration.map((n) => [n.segmentId, n.text]));
  const outDir = join(productionDir(opts.production, opts.spec.version), 'shorts');
  const extracted = await extractShortClips({
    videoFile: opts.finalVideoPath,
    timeline: opts.timeline,
    outDir,
    narrationTexts,
    encoder: opts.encoder ?? 'libx264',
    signal: opts.signal,
    ...planOpts,
  });

  if (!extracted.generated.length) {
    return { skipped: true, reason: 'source video shorter than minimum duration for Shorts slicing', shorts: [] as unknown[] };
  }

  const savedShorts: { id: string; artifactId: string; srtArtifactId: string; file: string; durationSec: number; label: string }[] = [];
  for (const s of extracted.generated) {
    const clipHash = hashJson({ timelineHash: opts.timelineHash, short: s.id, startFrame: s.startFrame, endFrame: s.endFrame });
    const srtArt = await saveArtifact(
      opts.production.id,
      'short_captions',
      clipHash,
      s.srtPath,
      { shortId: s.id, index: s.index, cues: s.captions.length, durationSec: s.durationSec },
      opts.actor,
    );
    const clipArt = await saveArtifact(
      opts.production.id,
      'short_clip',
      clipHash,
      s.videoPath,
      {
        shortId: s.id,
        index: s.index,
        label: s.label,
        startSec: s.startSec,
        endSec: s.endSec,
        durationSec: s.durationSec,
        width: s.width,
        height: s.height,
        sceneIds: s.sceneIds,
        segmentIds: s.segmentIds,
        hookText: s.hookText,
        srtArtifactId: srtArt.id,
      },
      opts.actor,
    );
    savedShorts.push({
      id: s.id,
      artifactId: clipArt.id,
      srtArtifactId: srtArt.id,
      file: rel(s.videoPath),
      durationSec: s.durationSec,
      label: s.label,
    });
  }

  const manifestArt = await saveArtifact(
    opts.production.id,
    'shorts_manifest',
    hashJson({ timelineHash: opts.timelineHash, shorts: savedShorts.map((x) => x.artifactId) }),
    extracted.manifestPath,
    { count: savedShorts.length, shorts: savedShorts },
    opts.actor,
  );

  return { skipped: false, manifestArtifactId: manifestArt.id, shorts: savedShorts };
}

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CaptionCue } from '../overlays.js';
import { videoCodecArgs } from '../render/encoder.js';
import type { Timeline } from '../timeline.js';
import { ffmpeg, probe } from './ffmpeg.js';

export interface ShortPlanOptions {
  maxShorts?: number;
  minSeconds?: number;
  maxSeconds?: number;
  targetSeconds?: number;
  /** Minimum source video duration (seconds) required before auto-slicing Shorts. */
  minSourceSeconds?: number;
  /** Force planning even when source duration is under minSourceSeconds (for manual triggers). */
  force?: boolean;
}

export interface PlannedShort {
  index: number;
  id: string;
  label: string;
  startFrame: number;
  endFrame: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  sceneIds: string[];
  segmentIds: string[];
  hookText: string;
  captions: CaptionCue[];
  srt: string;
}

function srtTimestamp(frame: number, fps: number): string {
  const ms = Math.max(0, Math.round((frame / fps) * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(r).padStart(3, '0')}`;
}

export function cuesToSrt(cues: CaptionCue[], fps: number): string {
  return cues.map((c, i) => `${i + 1}\n${srtTimestamp(c.startFrame, fps)} --> ${srtTimestamp(c.endFrame, fps)}\n${c.text}\n`).join('\n');
}

function defaultLabel(index: number, totalExpected: number): string {
  if (index === 1) return 'Hook & Setup';
  if (index === totalExpected && index > 1) return 'Takeaway & Action';
  return `Key Insight #${index}`;
}

/**
 * Deterministically partition a long video's timeline into 1..maxShorts self-contained
 * vertical Shorts windows aligned on scene boundaries (falling back to clamped frame
 * windows only if a single scene exceeds maxSeconds).
 */
export function planShortClips(
  timeline: Timeline,
  narrationTexts: Record<string, string> = {},
  opts: ShortPlanOptions = {},
): PlannedShort[] {
  const maxShorts = Math.max(1, Math.min(10, opts.maxShorts ?? 3));
  const minSeconds = Math.max(5, opts.minSeconds ?? 25);
  const maxSeconds = Math.max(minSeconds, opts.maxSeconds ?? 58);
  const targetSeconds = Math.max(minSeconds, Math.min(maxSeconds, opts.targetSeconds ?? 45));
  const minSourceSeconds = opts.minSourceSeconds ?? 60;

  const fps = timeline.fps || 30;
  const totalSec = timeline.totalFrames / fps;
  if (!timeline.scenes.length) return [];
  if (!opts.force && totalSec < minSourceSeconds) return [];

  const scenes = timeline.scenes;
  const windows: { startIdx: number; endIdx: number; startFrame: number; endFrame: number }[] = [];

  let i = 0;
  while (i < scenes.length && windows.length < maxShorts) {
    const startIdx = i;
    const startFrame = scenes[startIdx]!.startFrame;
    let endIdx = startIdx;

    while (endIdx + 1 < scenes.length) {
      const nextEndFrame = scenes[endIdx + 1]!.endFrame;
      const curDur = (scenes[endIdx]!.endFrame - startFrame) / fps;
      const nextDur = (nextEndFrame - startFrame) / fps;
      if (nextDur > maxSeconds) break;
      if (curDur >= targetSeconds) break;
      endIdx++;
    }

    let endFrame = scenes[endIdx]!.endFrame;
    let dur = (endFrame - startFrame) / fps;

    // Single huge scene > maxSeconds: clamp to maxSeconds.
    if (dur > maxSeconds) {
      endFrame = Math.min(endFrame, startFrame + Math.floor(maxSeconds * fps));
      dur = (endFrame - startFrame) / fps;
    }

    if (dur >= minSeconds || (opts.force && windows.length === 0 && dur >= 2)) {
      windows.push({ startIdx, endIdx, startFrame, endFrame });
      i = endIdx + 1;
    } else if (windows.length > 0 && endIdx === scenes.length - 1) {
      // Tail scenes are shorter than minSeconds: borrow earlier scene(s) if possible
      // without overlapping the first clip, otherwise skip tail.
      let backIdx = startIdx;
      const prevEnd = windows[windows.length - 1]!.endIdx;
      while (backIdx - 1 > prevEnd && (endFrame - scenes[backIdx - 1]!.startFrame) / fps <= maxSeconds) {
        backIdx--;
      }
      const adjustedStart = scenes[backIdx]!.startFrame;
      if ((endFrame - adjustedStart) / fps >= minSeconds) {
        windows.push({ startIdx: backIdx, endIdx, startFrame: adjustedStart, endFrame });
      }
      break;
    } else {
      i = endIdx + 1;
    }
  }

  // If force is set on a video shorter than minSourceSeconds and we got 0 windows, emit full video clamped to maxSeconds.
  if (opts.force && windows.length === 0 && totalSec >= 2) {
    const endFrame = Math.min(timeline.totalFrames, Math.floor(maxSeconds * fps));
    windows.push({ startIdx: 0, endIdx: scenes.length - 1, startFrame: 0, endFrame });
  }

  return windows.map((w, idx) => {
    const index = idx + 1;
    const sliceScenes = scenes.slice(w.startIdx, w.endIdx + 1);
    const sceneIds = sliceScenes.map((s) => s.sceneId);
    const segmentIds = sliceScenes.flatMap((s) => s.segments.map((seg) => seg.segmentId));
    const rawHook = segmentIds.map((sid) => narrationTexts[sid]).find(Boolean) ?? `Part ${index}`;
    const hookText = rawHook.length > 140 ? `${rawHook.slice(0, 137)}...` : rawHook;

    const spanFrames = Math.max(1, w.endFrame - w.startFrame);
    const captions: CaptionCue[] = timeline.captions
      .filter((c) => c.endFrame > w.startFrame && c.startFrame < w.endFrame)
      .map((c) => ({
        startFrame: Math.max(0, c.startFrame - w.startFrame),
        endFrame: Math.min(spanFrames, c.endFrame - w.startFrame),
        text: c.text,
      }))
      .filter((c) => c.endFrame > c.startFrame);

    const startSec = Number((w.startFrame / fps).toFixed(3));
    const endSec = Number((w.endFrame / fps).toFixed(3));
    const durationSec = Number(((w.endFrame - w.startFrame) / fps).toFixed(3));

    return {
      index,
      id: `short-${String(index).padStart(2, '0')}`,
      label: defaultLabel(index, windows.length),
      startFrame: w.startFrame,
      endFrame: w.endFrame,
      startSec,
      endSec,
      durationSec,
      sceneIds,
      segmentIds,
      hookText,
      captions,
      srt: cuesToSrt(captions, fps),
    };
  });
}

export interface ExtractShortsOptions extends ShortPlanOptions {
  videoFile: string;
  timeline: Timeline;
  outDir: string;
  narrationTexts?: Record<string, string>;
  encoder?: string;
  crf?: number;
  preset?: string;
  signal?: AbortSignal;
}

export interface GeneratedShort extends PlannedShort {
  videoPath: string;
  srtPath: string;
  width: number;
  height: number;
}

/**
 * Extract frame-accurate 9:16 Shorts MP4 + SRT files from a rendered main video.
 * Landscape sources (width > height) are automatically converted to 1080x1920
 * with a blurred background fill and centered main frame; vertical sources keep
 * their crisp vertical aspect ratio.
 */
export async function extractShortClips(opts: ExtractShortsOptions): Promise<{
  planned: PlannedShort[];
  generated: GeneratedShort[];
  manifestPath: string;
}> {
  const planned = planShortClips(opts.timeline, opts.narrationTexts ?? {}, opts);
  mkdirSync(opts.outDir, { recursive: true });

  const info = await probe(opts.videoFile);
  const vStream = info.streams.find((s) => s.codec_type === 'video');
  const aStream = info.streams.find((s) => s.codec_type === 'audio');
  const srcW = vStream?.width ?? 1080;
  const srcH = vStream?.height ?? 1920;
  const isLandscape = srcW > srcH;
  const outW = isLandscape ? 1080 : srcW;
  const outH = isLandscape ? 1920 : srcH;
  const hasAudio = !!aStream;

  const encoder = opts.encoder ?? 'libx264';
  const crf = opts.crf ?? 18;
  const preset = opts.preset ?? 'fast';

  const generated: GeneratedShort[] = [];
  for (const clip of planned) {
    opts.signal?.throwIfAborted();
    const videoPath = join(opts.outDir, `${clip.id}.mp4`);
    const srtPath = join(opts.outDir, `${clip.id}.srt`);
    writeFileSync(srtPath, clip.srt, 'utf8');

    const fadeOutStart = Math.max(0.05, clip.durationSec - 0.18).toFixed(3);
    const args: string[] = [
      '-y',
      '-loglevel', 'error',
      '-ss', clip.startSec.toFixed(3),
      '-t', clip.durationSec.toFixed(3),
      '-i', opts.videoFile,
    ];

    if (isLandscape) {
      args.push(
        '-filter_complex',
        `[0:v]split=2[bg][fg];[bg]scale=${outW}:${outH}:force_original_aspect_ratio=increase,crop=${outW}:${outH},boxblur=20:5[b];[fg]scale=${outW}:-2[f];[b][f]overlay=(W-w)/2:(H-h)/2,format=yuv420p[v]`,
        '-map', '[v]',
      );
      if (hasAudio) args.push('-map', '0:a:0');
    } else {
      args.push('-vf', `scale=${outW}:${outH}:flags=lanczos,format=yuv420p`);
    }

    args.push(...videoCodecArgs(encoder, crf, preset), '-pix_fmt', 'yuv420p');
    if (hasAudio) {
      args.push('-af', `afade=t=in:st=0:d=0.10,afade=t=out:st=${fadeOutStart}:d=0.18`, '-c:a', 'aac', '-b:a', '192k');
    } else {
      args.push('-an');
    }
    args.push('-movflags', '+faststart', videoPath);

    await ffmpeg(args, opts.signal);
    generated.push({ ...clip, videoPath, srtPath, width: outW, height: outH });
  }

  const manifestPath = join(opts.outDir, 'shorts-manifest.json');
  writeFileSync(
    manifestPath,
    JSON.stringify(
      {
        sourceVideo: opts.videoFile,
        sourceDurationSec: Number((opts.timeline.totalFrames / opts.timeline.fps).toFixed(3)),
        shortsCount: generated.length,
        shorts: generated.map((g) => ({
          id: g.id,
          index: g.index,
          label: g.label,
          startSec: g.startSec,
          endSec: g.endSec,
          durationSec: g.durationSec,
          width: g.width,
          height: g.height,
          sceneIds: g.sceneIds,
          segmentIds: g.segmentIds,
          hookText: g.hookText,
          videoPath: g.videoPath,
          srtPath: g.srtPath,
        })),
      },
      null,
      2,
    ),
    'utf8',
  );

  return { planned, generated, manifestPath };
}

import { openSync, readSync, closeSync, statSync } from 'node:fs';
import { ffmpeg, ffmpegPaths, parseRate, probe, run } from './ffmpeg.js';
import type { Timeline } from '../timeline.js';

/**
 * Quality Inspector checks. Technical validation only — visual quality still needs a
 * human; passing videos go to review, never straight to publishing.
 */
export interface QaCheck {
  name: string;
  ok: boolean;
  severity: 'error' | 'warning' | 'info';
  detail: string;
}

export interface QaReport {
  passed: boolean;
  checks: QaCheck[];
  measured: {
    width?: number; height?: number; fps?: number; frames?: number; durationS?: number; videoCodec?: string; pixFmt?: string;
    audioCodec?: string; sizeBytes: number; faststart: boolean; blackSegments: number; frozenSegments: number; silentSegments: number;
    peakDb?: number; meanVolumeDb?: number;
  };
}

export interface QaExpectations {
  width: number;
  height: number;
  fps: number;
  frames?: number;
  durationMs?: number;
  requireAudio: boolean;
  timeline?: Timeline;
  maxBytes?: number;
}

/** True when the 'moov' atom precedes 'mdat' (progressive playback / fast start). */
export function isFaststart(file: string): boolean {
  const fd = openSync(file, 'r');
  try {
    const buf = Buffer.alloc(64);
    let pos = 0;
    const size = statSync(file).size;
    while (pos < size) {
      readSync(fd, buf, 0, 16, pos);
      let len = buf.readUInt32BE(0);
      const type = buf.toString('latin1', 4, 8);
      if (len === 1) len = Number(buf.readBigUInt64BE(8));
      if (type === 'moov') return true;
      if (type === 'mdat') return false;
      if (len < 8) return false;
      pos += len;
    }
    return false;
  } finally {
    closeSync(fd);
  }
}

export async function inspectVideo(file: string, exp: QaExpectations): Promise<QaReport> {
  const checks: QaCheck[] = [];
  const add = (name: string, ok: boolean, detail: string, severity: QaCheck['severity'] = 'error') => checks.push({ name, ok, severity: ok ? 'info' : severity, detail });
  const sizeBytes = statSync(file).size;
  const p = await probe(file, true);
  const v = p.streams.find((s) => s.codec_type === 'video');
  const a = p.streams.find((s) => s.codec_type === 'audio');
  const fps = parseRate(v?.r_frame_rate);
  const frames = Number(v?.nb_read_frames ?? v?.nb_frames ?? 0);
  const durationS = Number(p.format.duration ?? 0);
  add('integrity', !!v, v ? 'video stream decodes' : 'no video stream');
  add('codec', v?.codec_name === 'h264', `video codec ${v?.codec_name}`);
  add('pixel_format', v?.pix_fmt === 'yuv420p', `pix_fmt ${v?.pix_fmt}`);
  add('dimensions', v?.width === exp.width && v?.height === exp.height, `${v?.width}×${v?.height} (expected ${exp.width}×${exp.height})`);
  add('frame_rate', Math.abs(fps - exp.fps) < 0.01, `${fps.toFixed(3)} fps (expected ${exp.fps})`);
  if (exp.frames !== undefined) add('frame_count', Math.abs(frames - exp.frames) <= 1, `${frames} frames (expected ${exp.frames})`);
  if (exp.durationMs !== undefined) add('duration', Math.abs(durationS * 1000 - exp.durationMs) <= 1000 / exp.fps + 50, `${durationS.toFixed(3)} s (expected ${(exp.durationMs / 1000).toFixed(3)} s)`);
  const fast = isFaststart(file);
  add('faststart', fast, fast ? 'moov before mdat' : 'moov after mdat (no fast start)');
  const maxBytes = exp.maxBytes ?? 256 * 1024 * 1024;
  add('file_size', sizeBytes > 10_000 && sizeBytes < maxBytes, `${(sizeBytes / 1048576).toFixed(2)} MB`);
  if (exp.requireAudio) add('audio_present', !!a, a ? `audio ${a.codec_name} ${a.sample_rate} Hz` : 'no audio stream');
  else add('audio_present', true, a ? `audio ${a.codec_name} (optional)` : 'silent video (no narration supplied)', 'info');

  // One decode pass for black / frozen frames (+ silence and levels when audio exists).
  const filters = ['-vf', 'blackdetect=d=0.4:pix_th=0.08,freezedetect=n=0.0008:d=3'];
  const af = a ? ['-af', 'silencedetect=n=-45dB:d=1.2,volumedetect'] : ['-an'];
  const r = await run(ffmpegPaths().ffmpeg, ['-hide_banner', '-nostdin', '-i', file, ...filters, ...af, '-f', 'null', '-']);
  const err = r.stderr;
  const black = [...err.matchAll(/black_start:([\d.]+) black_end:([\d.]+)/g)];
  const frozen = [...err.matchAll(/freeze_start: ([\d.]+)/g)];
  const silent = [...err.matchAll(/silence_start: ([\d.]+)/g)];
  add('black_frames', black.length === 0, black.length ? `black segments at ${black.map((m) => `${m[1]}–${m[2]}s`).join(', ')}` : 'none');
  add('frozen_frames', frozen.length === 0, frozen.length ? `frozen ≥3 s at ${frozen.map((m) => `${m[1]}s`).join(', ')}` : 'none', 'warning');
  let peakDb: number | undefined;
  let meanVolumeDb: number | undefined;
  if (a) {
    peakDb = Number(/max_volume: (-?[\d.]+) dB/.exec(err)?.[1]);
    meanVolumeDb = Number(/mean_volume: (-?[\d.]+) dB/.exec(err)?.[1]);
    add('audio_clipping', Number.isFinite(peakDb) && peakDb < -0.1, `peak ${peakDb} dBFS`);
    // Silence inside narration windows is unexpected (pauses between segments are short).
    const tl = exp.timeline;
    const inNarr = silent.filter((m) => {
      const t = Number(m[1]) * 1000;
      return tl?.narration.some((n) => t > n.startMs + 300 && t < n.startMs + n.durationMs - 1200);
    });
    add('unexpected_silence', inNarr.length === 0, inNarr.length ? `silence starting inside narration at ${inNarr.map((m) => `${m[1]}s`).join(', ')}` : `${silent.length} pause(s), none inside narration`, 'warning');
    add('audio_level', Number.isFinite(meanVolumeDb) && meanVolumeDb! > -35, `mean ${meanVolumeDb} dB`, 'warning');
  }
  if (exp.timeline) {
    const t = exp.timeline;
    const overlaps = t.captions.filter((c, i) => i > 0 && c.startFrame < t.captions[i - 1]!.endFrame).length;
    const short = t.captions.filter((c) => c.endFrame - c.startFrame < Math.round(t.fps * 0.25)).length;
    const outside = t.captions.filter((c) => c.endFrame > t.totalFrames).length;
    add('caption_timing', overlaps === 0 && outside === 0, `${t.captions.length} cues, ${overlaps} overlaps, ${outside} beyond end, ${short} shorter than 0.25 s (${t.captionMethod})`);
  }
  const passed = checks.every((c) => c.ok || c.severity !== 'error');
  return {
    passed,
    checks,
    measured: { width: v?.width, height: v?.height, fps, frames, durationS, videoCodec: v?.codec_name, pixFmt: v?.pix_fmt, audioCodec: a?.codec_name, sizeBytes, faststart: fast, blackSegments: black.length, frozenSegments: frozen.length, silentSegments: silent.length, peakDb, meanVolumeDb },
  };
}

/** Contact sheet: `count` evenly spaced frames tiled into one PNG for human review. */
export async function contactSheet(file: string, out: string, opts: { cols?: number; rows?: number; frames: number; tileWidth?: number }): Promise<void> {
  const cols = opts.cols ?? 4;
  const rows = opts.rows ?? 3;
  const n = cols * rows;
  const step = Math.max(1, Math.floor(opts.frames / n));
  await ffmpeg(['-y', '-loglevel', 'error', '-i', file, '-vf', `select='not(mod(n\\,${step}))',scale=${opts.tileWidth ?? 270}:-1,tile=${cols}x${rows}:padding=6:color=0x111111`, '-frames:v', '1', '-update', '1', out]);
}

/** Extract one frame as PNG. */
export async function extractFrame(file: string, frame: number, fps: number, out: string): Promise<void> {
  await ffmpeg(['-y', '-loglevel', 'error', '-ss', (frame / fps).toFixed(3), '-i', file, '-frames:v', '1', '-update', '1', out]);
}

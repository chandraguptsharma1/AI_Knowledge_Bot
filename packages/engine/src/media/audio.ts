import { ffmpeg } from './ffmpeg.js';
import type { Timeline } from '../timeline.js';

/**
 * Sound design and final audio composition with FFmpeg:
 *  narration clips placed at their timeline offsets, optional music bed ducked
 *  under narration (sidechain compression), optional SFX, fades, loudness
 *  normalisation (EBU R128 loudnorm) and a true-peak ceiling to prevent clipping.
 */
export interface SoundtrackInput {
  timeline: Timeline;
  out: string; // .m4a (AAC) or .wav
  music?: { file: string; volume: number };
  sfx?: { file: string; frame: number; volume: number }[];
  loudnessLufs?: number;
  signal?: AbortSignal;
}

export interface SoundtrackResult {
  out: string | null;
  hasNarration: boolean;
  hasMusic: boolean;
  sfxCount: number;
  filter: string;
}

export async function buildSoundtrack(o: SoundtrackInput): Promise<SoundtrackResult> {
  const tl = o.timeline;
  const narr = tl.narration.filter((n) => n.audioPath);
  const sfx = o.sfx ?? [];
  if (!narr.length && !o.music && !sfx.length) return { out: null, hasNarration: false, hasMusic: false, sfxCount: 0, filter: '' };
  const dur = (tl.totalFrames / tl.fps).toFixed(3);
  const args: string[] = ['-y', '-loglevel', 'error'];
  const parts: string[] = [];
  let idx = 0;
  const fmt = 'aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo';

  const narrLabels: string[] = [];
  for (const n of narr) {
    args.push('-i', n.audioPath!);
    parts.push(`[${idx}:a]${fmt},adelay=${n.startMs}|${n.startMs}[n${idx}]`);
    narrLabels.push(`[n${idx}]`);
    idx++;
  }
  let musicIdx = -1;
  if (o.music) {
    args.push('-stream_loop', '-1', '-i', o.music.file);
    musicIdx = idx++;
  }
  const sfxLabels: string[] = [];
  for (const s of sfx) {
    args.push('-i', s.file);
    const ms = Math.round((s.frame / tl.fps) * 1000);
    parts.push(`[${idx}:a]${fmt},volume=${s.volume},adelay=${ms}|${ms}[s${idx}]`);
    sfxLabels.push(`[s${idx}]`);
    idx++;
  }

  const mixIn: string[] = [];
  if (narrLabels.length) {
    parts.push(`${narrLabels.join('')}amix=inputs=${narrLabels.length}:normalize=0:dropout_transition=0,apad,atrim=0:${dur}[narr]`);
    if (musicIdx >= 0) parts.push('[narr]asplit=2[narrmix][narrsc]');
    mixIn.push(musicIdx >= 0 ? '[narrmix]' : '[narr]');
  }
  if (musicIdx >= 0) {
    const fadeOut = Math.max(0, Number(dur) - 1.5).toFixed(3);
    parts.push(`[${musicIdx}:a]${fmt},atrim=0:${dur},volume=${o.music!.volume},afade=t=in:d=1,afade=t=out:st=${fadeOut}:d=1.5[mus]`);
    if (narrLabels.length) {
      parts.push('[mus][narrsc]sidechaincompress=threshold=0.02:ratio=10:attack=15:release=350:makeup=1[musd]');
      mixIn.push('[musd]');
    } else mixIn.push('[mus]');
  }
  if (sfxLabels.length) {
    parts.push(`${sfxLabels.join('')}amix=inputs=${sfxLabels.length}:normalize=0[fx]`);
    mixIn.push('[fx]');
  }
  const lufs = o.loudnessLufs ?? -16;
  parts.push(`${mixIn.join('')}amix=inputs=${mixIn.length}:normalize=0:dropout_transition=0,apad,atrim=0:${dur},loudnorm=I=${lufs}:TP=-1.5:LRA=11,alimiter=limit=0.89:level=false,aresample=48000[out]`);
  const filter = parts.join(';');
  args.push('-filter_complex', filter, '-map', '[out]');
  if (o.out.endsWith('.wav')) args.push('-c:a', 'pcm_s16le');
  else args.push('-c:a', 'aac', '-b:a', '192k');
  args.push(o.out);
  await ffmpeg(args, o.signal);
  return { out: o.out, hasNarration: narrLabels.length > 0, hasMusic: musicIdx >= 0, sfxCount: sfxLabels.length, filter };
}

/** Final composition: video (copied, never re-encoded) + soundtrack → MP4 with +faststart. */
export async function muxAudio(video: string, audio: string | null, out: string, signal?: AbortSignal): Promise<void> {
  if (!audio) {
    await ffmpeg(['-y', '-loglevel', 'error', '-i', video, '-c', 'copy', '-movflags', '+faststart', out], signal);
    return;
  }
  await ffmpeg(['-y', '-loglevel', 'error', '-i', video, '-i', audio, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', out], signal);
}

/** Normalise any supplied narration file (WAV/MP3/…) to 48 kHz mono WAV. */
export async function normalizeNarration(src: string, dest: string, signal?: AbortSignal): Promise<void> {
  await ffmpeg(['-y', '-loglevel', 'error', '-i', src, '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', dest], signal);
}

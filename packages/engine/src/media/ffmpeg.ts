import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Locating and running FFmpeg / FFprobe. Resolution order:
 * FFMPEG_PATH / FFPROBE_PATH env → PATH → WinGet Gyan.FFmpeg install (Windows dev).
 */
let cached: { ffmpeg: string; ffprobe: string } | undefined;

function onPath(bin: string): boolean {
  const r = spawnSync(bin, ['-version'], { stdio: 'ignore', windowsHide: true });
  return r.status === 0;
}

function wingetBin(): string | undefined {
  const base = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages') : '';
  if (!base || !existsSync(base)) return undefined;
  for (const pkg of readdirSync(base).filter((d) => d.startsWith('Gyan.FFmpeg'))) {
    const root = join(base, pkg);
    for (const sub of readdirSync(root)) {
      const bin = join(root, sub, 'bin');
      if (existsSync(join(bin, 'ffmpeg.exe'))) return bin;
    }
  }
  return undefined;
}

export function ffmpegPaths(): { ffmpeg: string; ffprobe: string } {
  if (cached) return cached;
  let ffmpeg = process.env.FFMPEG_PATH && process.env.FFMPEG_PATH !== 'ffmpeg' ? process.env.FFMPEG_PATH : '';
  let ffprobe = process.env.FFPROBE_PATH && process.env.FFPROBE_PATH !== 'ffprobe' ? process.env.FFPROBE_PATH : '';
  if (!ffmpeg || !existsSync(ffmpeg)) ffmpeg = onPath('ffmpeg') ? 'ffmpeg' : '';
  if (!ffprobe || !existsSync(ffprobe)) ffprobe = onPath('ffprobe') ? 'ffprobe' : '';
  if (!ffmpeg || !ffprobe) {
    const bin = wingetBin();
    if (bin) {
      ffmpeg ||= join(bin, 'ffmpeg.exe');
      ffprobe ||= join(bin, 'ffprobe.exe');
    }
  }
  if (!ffmpeg || !ffprobe) throw new Error('FFmpeg/FFprobe not found. Install FFmpeg and set FFMPEG_PATH / FFPROBE_PATH.');
  cached = { ffmpeg, ffprobe };
  return cached;
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export function run(bin: string, args: string[], opts: { signal?: AbortSignal; input?: Buffer } = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true, signal: opts.signal });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => err.push(d));
    child.on('error', reject);
    child.on('close', (code) =>
      resolve({ code: code ?? -1, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') }),
    );
    if (opts.input) child.stdin.end(opts.input);
    else child.stdin.end();
  });
}

export async function ffmpeg(args: string[], signal?: AbortSignal): Promise<RunResult> {
  const r = await run(ffmpegPaths().ffmpeg, ['-hide_banner', '-nostdin', ...args], { signal });
  if (r.code !== 0) throw new Error(`ffmpeg failed (${r.code}): ${r.stderr.split('\n').slice(-6).join(' | ')}`);
  return r;
}

export interface ProbeStream {
  codec_type: 'video' | 'audio' | string;
  codec_name: string;
  width?: number;
  height?: number;
  pix_fmt?: string;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  nb_frames?: string;
  nb_read_frames?: string;
  sample_rate?: string;
  channels?: number;
  duration?: string;
}

export interface ProbeResult {
  streams: ProbeStream[];
  format: { duration?: string; size?: string; format_name?: string; bit_rate?: string; tags?: Record<string, string> };
}

export async function probe(file: string, countFrames = false): Promise<ProbeResult> {
  const args = ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams'];
  if (countFrames) args.push('-count_frames');
  args.push(file);
  const r = await run(ffmpegPaths().ffprobe, args);
  if (r.code !== 0) throw new Error(`ffprobe failed for ${file}: ${r.stderr.trim().slice(0, 400)}`);
  return JSON.parse(r.stdout) as ProbeResult;
}

/** Actual audio duration (ms) measured by FFprobe — the master clock for timelines. */
export async function audioDurationMs(file: string): Promise<number> {
  const p = await probe(file);
  const a = p.streams.find((s) => s.codec_type === 'audio');
  if (!a) throw new Error(`no audio stream in ${file}`);
  const d = Number(a.duration ?? p.format.duration);
  if (!Number.isFinite(d) || d <= 0) throw new Error(`could not measure duration of ${file}`);
  return Math.round(d * 1000);
}

export function parseRate(r?: string): number {
  if (!r) return 0;
  const [n, d] = r.split('/').map(Number);
  return d ? n! / d : Number(n);
}

/** Probe which H.264 encoders actually work on this machine (encodes a tiny clip with each). */
export async function detectH264Encoders(candidates = ['h264_qsv', 'h264_nvenc', 'h264_amf', 'libx264']): Promise<string[]> {
  const ok: string[] = [];
  for (const enc of candidates) {
    const r = await run(ffmpegPaths().ffmpeg, [
      '-hide_banner', '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=256x256:r=30', '-frames:v', '10', '-c:v', enc, '-f', 'null', '-',
    ]);
    if (r.code === 0) ok.push(enc);
  }
  return ok;
}

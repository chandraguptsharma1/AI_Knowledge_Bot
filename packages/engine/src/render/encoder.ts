import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { ffmpegPaths } from '../media/ffmpeg.js';

/**
 * Streams frames into FFmpeg and encodes H.264 / yuv420p / +faststart.
 * Input is raw RGBA (Lite) or PNG images (Standard, from Chromium).
 */
export interface EncoderOptions {
  width: number;
  height: number;
  fps: number;
  out: string;
  input: 'rgba' | 'png';
  encoder?: string; // libx264 (default), h264_qsv, h264_nvenc, h264_amf
  crf?: number;
  preset?: string;
  signal?: AbortSignal;
}

export function videoCodecArgs(encoder: string, crf: number, preset: string): string[] {
  switch (encoder) {
    case 'h264_qsv':
      return ['-c:v', 'h264_qsv', '-global_quality', String(crf + 2), '-preset', 'medium'];
    case 'h264_nvenc':
      return ['-c:v', 'h264_nvenc', '-cq', String(crf + 2), '-preset', 'p5'];
    case 'h264_amf':
      return ['-c:v', 'h264_amf', '-qp_i', String(crf), '-qp_p', String(crf + 2)];
    case 'libx264':
      return ['-c:v', 'libx264', '-crf', String(crf), '-preset', preset, '-tune', 'animation'];
    default:
      throw new Error(`unsupported encoder "${encoder}" (use libx264, h264_qsv, h264_nvenc or h264_amf)`);
  }
}

export class FrameEncoder {
  private child: ChildProcessWithoutNullStreams;
  private stderr = '';
  private done: Promise<number>;
  readonly started = performance.now();

  constructor(readonly o: EncoderOptions) {
    const enc = o.encoder ?? 'libx264';
    const inArgs =
      o.input === 'rgba'
        ? ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${o.width}x${o.height}`, '-r', String(o.fps), '-i', 'pipe:0']
        : ['-f', 'image2pipe', '-c:v', 'png', '-r', String(o.fps), '-i', 'pipe:0'];
    const args = [
      '-hide_banner', '-loglevel', 'error', '-y', ...inArgs,
      ...videoCodecArgs(enc, o.crf ?? 20, o.preset ?? 'medium'),
      '-pix_fmt', 'yuv420p', '-r', String(o.fps), '-vf', `scale=${o.width}:${o.height}:flags=lanczos,format=yuv420p`,
      '-movflags', '+faststart', '-an', o.out,
    ];
    this.child = spawn(ffmpegPaths().ffmpeg, args, { windowsHide: true, signal: o.signal });
    this.child.stderr.on('data', (d) => (this.stderr += d.toString()));
    this.child.stdin.on('error', () => undefined); // surfaced via exit code
    this.done = new Promise((res, rej) => {
      this.child.on('error', rej);
      this.child.on('close', (code) => res(code ?? -1));
    });
  }

  /** Write one frame, respecting pipe backpressure. */
  write(buf: Buffer): Promise<void> {
    return new Promise((res, rej) => {
      if (this.child.exitCode !== null || this.child.stdin.destroyed) return rej(new Error(`encoder exited: ${this.stderr.slice(-400)}`));
      // If FFmpeg dies mid-stream, 'drain' never fires: reject on exit instead of hanging.
      const onClose = () => rej(new Error(`encoder exited: ${this.stderr.slice(-400)}`));
      this.child.once('close', onClose);
      const done = () => {
        this.child.off('close', onClose);
        res();
      };
      if (this.child.stdin.write(buf)) done();
      else this.child.stdin.once('drain', done);
    });
  }

  async finish(): Promise<void> {
    this.child.stdin.end();
    const code = await this.done;
    if (code !== 0) throw new Error(`ffmpeg encode failed (${code}): ${this.stderr.slice(-600)}`);
  }

  abort(): void {
    try {
      this.child.kill('SIGKILL');
    } catch {
      /* already gone */
    }
  }
}

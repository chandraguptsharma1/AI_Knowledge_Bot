import type { VideoSpec } from './schema.js';
import type { CaptionCue } from './overlays.js';

/**
 * Timeline Engineer core. The master clock is the measured narration (FFprobe).
 * Scene length = sum of its narration segments' real durations (+ small gaps).
 * Captions are phrase level (2–5 words) and distributed proportionally to
 * character count *within* each measured segment — never invented word timings.
 */
export const FPS = 30;

export interface NarrationClip {
  segmentId: string;
  text: string;
  /** Measured duration (ms). For silent demos this is the planned on-screen time. */
  durationMs: number;
  /** Absent for silent demonstrations. */
  audioPath?: string;
  /** How durationMs was obtained. */
  durationSource: 'ffprobe' | 'planned_silent';
}

export interface TimelineScene {
  sceneId: string;
  index: number;
  startFrame: number;
  endFrame: number; // exclusive
  segments: { segmentId: string; startFrame: number; endFrame: number }[];
}

export interface Timeline {
  fps: number;
  totalFrames: number;
  durationMs: number;
  scenes: TimelineScene[];
  captions: CaptionCue[];
  narration: { segmentId: string; startMs: number; durationMs: number; audioPath?: string }[];
  sounds: { sfx: string; frame: number; volume: number; sceneId: string }[];
  captionMethod: 'phrase-proportional-within-measured-segment' | 'phrase-proportional-within-planned-segment' | 'none';
  hasNarrationAudio: boolean;
}

export class TimelineError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
  }
}

/** Split narration into readable 2–5 word phrases, breaking at punctuation first. */
export function phraseChunks(text: string, maxWords = 4): string[] {
  const out: string[] = [];
  for (const clause of text.replace(/\s+/g, ' ').trim().split(/(?<=[,.;:!?—])\s+/)) {
    const words = clause.split(' ').filter(Boolean);
    if (!words.length) continue;
    const n = Math.ceil(words.length / maxWords);
    const per = Math.ceil(words.length / n);
    for (let i = 0; i < words.length; i += per) out.push(words.slice(i, i + per).join(' '));
  }
  // Merge single-word tails into the previous phrase when they'd flash by.
  for (let i = out.length - 1; i > 0; i--) {
    if (out[i]!.split(' ').length === 1 && out[i - 1]!.split(' ').length < 5) {
      out[i - 1] = `${out[i - 1]} ${out[i]}`;
      out.splice(i, 1);
    }
  }
  return out;
}

export interface PlanOptions {
  fps?: number;
  /** Pause between narration segments (ms). */
  gapMs?: number;
  /** Extra hold after the last segment (ms). */
  tailMs?: number;
  /** Lead-in silence before the first segment (ms). */
  leadMs?: number;
}

export function planTimeline(spec: VideoSpec, narration: NarrationClip[] | null, opts: PlanOptions = {}): Timeline {
  const fps = opts.fps ?? FPS;
  const gapMs = opts.gapMs ?? 180;
  const tailMs = opts.tailMs ?? 700;
  const leadMs = opts.leadMs ?? 250;
  const byId = new Map((narration ?? []).map((n) => [n.segmentId, n]));
  const used = new Set<string>();
  const scenes: TimelineScene[] = [];
  const captions: CaptionCue[] = [];
  const narr: Timeline['narration'] = [];
  const sounds: Timeline['sounds'] = [];
  let ms = 0;
  const toFrame = (t: number) => Math.round((t / 1000) * fps);

  spec.scenes.forEach((sc, index) => {
    const startMs = ms;
    const segs: TimelineScene['segments'] = [];
    if (sc.segmentIds.length && narration) {
      for (const [i, sid] of sc.segmentIds.entries()) {
        const clip = byId.get(sid);
        if (!clip) throw new TimelineError(`scene ${sc.id}: narration segment ${sid} has no audio/duration`, 'MISSING_SEGMENT');
        if (used.has(sid)) throw new TimelineError(`segment ${sid} is used by more than one scene`, 'DUPLICATE_SEGMENT');
        used.add(sid);
        if (index === 0 && i === 0) ms += leadMs;
        const s0 = ms;
        narr.push({ segmentId: sid, startMs: s0, durationMs: clip.durationMs, audioPath: clip.audioPath });
        // phrase captions inside the measured segment
        const phrases = phraseChunks(clip.text);
        const weights = phrases.map((p) => p.replace(/\s/g, '').length + 3);
        const total = weights.reduce((a, b) => a + b, 0) || 1;
        let acc = 0;
        for (const [pi, ph] of phrases.entries()) {
          const a = s0 + (clip.durationMs * acc) / total;
          acc += weights[pi]!;
          const b = s0 + (clip.durationMs * acc) / total;
          captions.push({ startFrame: toFrame(a), endFrame: Math.max(toFrame(a) + 6, toFrame(b)), text: ph });
        }
        ms += clip.durationMs;
        segs.push({ segmentId: sid, startFrame: toFrame(s0), endFrame: toFrame(ms) });
        ms += gapMs;
      }
    } else {
      if (!sc.durationSeconds) throw new TimelineError(`scene ${sc.id}: no narration segments and no durationSeconds`, 'NO_DURATION');
      ms += sc.durationSeconds * 1000;
    }
    if (index === spec.scenes.length - 1) ms += narration && sc.segmentIds.length ? tailMs - gapMs : 0;
    const startFrame = toFrame(startMs);
    const endFrame = Math.max(startFrame + 1, toFrame(ms));
    scenes.push({ sceneId: sc.id, index, startFrame, endFrame, segments: segs });
    for (const s of sc.sounds) sounds.push({ sfx: s.sfx, frame: Math.round(startFrame + s.at * (endFrame - startFrame)), volume: s.volume, sceneId: sc.id });
  });

  if (narration) {
    const unused = narration.filter((n) => !used.has(n.segmentId));
    if (unused.length) throw new TimelineError(`narration segments not covered by any scene: ${unused.map((u) => u.segmentId).join(', ')}`, 'UNCOVERED_SEGMENT');
  }
  // Captions never overlap: clip each cue at the next one's start.
  captions.sort((a, b) => a.startFrame - b.startFrame);
  for (let i = 0; i < captions.length - 1; i++) captions[i]!.endFrame = Math.min(captions[i]!.endFrame, captions[i + 1]!.startFrame);

  const totalFrames = scenes[scenes.length - 1]!.endFrame;
  const hasAudio = !!narration?.some((n) => n.audioPath);
  return {
    fps,
    totalFrames,
    durationMs: Math.round((totalFrames / fps) * 1000),
    scenes,
    captions,
    narration: narr,
    sounds,
    captionMethod: !narration ? 'none' : hasAudio ? 'phrase-proportional-within-measured-segment' : 'phrase-proportional-within-planned-segment',
    hasNarrationAudio: hasAudio,
  };
}

function srtTime(frame: number, fps: number): string {
  const ms = Math.round((frame / fps) * 1000);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(r).padStart(3, '0')}`;
}

export function toSrt(t: Timeline): string {
  return t.captions.map((c, i) => `${i + 1}\n${srtTime(c.startFrame, t.fps)} --> ${srtTime(c.endFrame, t.fps)}\n${c.text}\n`).join('\n');
}

export function captionAt(t: Timeline, frame: number): CaptionCue | undefined {
  // captions are sorted; linear scan is fine for < 200 cues
  for (const c of t.captions) if (frame >= c.startFrame && frame < c.endFrame) return c;
  return undefined;
}

import { describe, expect, it } from 'vitest';
import { planShortClips, type Timeline } from '@tkt/engine';

function makeTimeline(sceneDurationsSec: number[], fps = 30): Timeline {
  let frame = 0;
  const scenes: Timeline['scenes'] = [];
  const captions: Timeline['captions'] = [];
  const narration: Timeline['narration'] = [];

  sceneDurationsSec.forEach((sec, idx) => {
    const len = Math.round(sec * fps);
    const startFrame = frame;
    const endFrame = frame + len;
    const segId = `n${idx + 1}`;
    scenes.push({
      sceneId: `S${String(idx + 1).padStart(2, '0')}`,
      index: idx,
      startFrame,
      endFrame,
      segments: [{ segmentId: segId, startFrame, endFrame }],
    });
    narration.push({
      segmentId: segId,
      startMs: Math.round((startFrame / fps) * 1000),
      durationMs: Math.round((len / fps) * 1000),
    });
    // Two caption cues inside each scene
    const mid = startFrame + Math.floor(len / 2);
    captions.push({ startFrame, endFrame: mid, text: `Line A of scene ${idx + 1}` });
    captions.push({ startFrame: mid, endFrame, text: `Line B of scene ${idx + 1}` });
    frame = endFrame;
  });

  return {
    fps,
    totalFrames: frame,
    durationMs: Math.round((frame / fps) * 1000),
    scenes,
    captions,
    narration,
    sounds: [],
    captionMethod: 'phrase-proportional-within-measured-segment',
    hasNarrationAudio: true,
  };
}

describe('Shorts planning from 2:58 (178s) long videos', () => {
  it('slices a 178s timeline into 3 distinct 25-58s Shorts aligned on scene boundaries', () => {
    // 12 scenes totaling 178 seconds (2:58)
    const tl = makeTimeline([15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 14, 14]);
    const texts = Object.fromEntries(tl.narration.map((n, i) => [n.segmentId, `Segment ${i + 1} hook insight for students and traders.`]));
    const shorts = planShortClips(tl, texts, { maxShorts: 3, minSeconds: 25, maxSeconds: 58, targetSeconds: 45 });

    expect(shorts).toHaveLength(3);
    for (let i = 0; i < shorts.length; i++) {
      const s = shorts[i]!;
      expect(s.durationSec).toBeGreaterThanOrEqual(25);
      expect(s.durationSec).toBeLessThanOrEqual(58);
      expect(s.sceneIds.length).toBeGreaterThan(0);
      expect(s.captions.length).toBeGreaterThan(0);
      // Re-zeroed captions start at 0 and stay within the Short's frame span
      expect(s.captions[0]!.startFrame).toBe(0);
      expect(s.captions[s.captions.length - 1]!.endFrame).toBeLessThanOrEqual(s.endFrame - s.startFrame);
      expect(s.srt).toContain('00:00:00,000 -->');
      if (i > 0) {
        expect(s.startFrame).toBeGreaterThanOrEqual(shorts[i - 1]!.endFrame);
      }
    }
  });

  it('skips auto-slicing when source video is shorter than minSourceSeconds unless forced', () => {
    const tl = makeTimeline([10, 10, 10]); // 30s total
    expect(planShortClips(tl, {}, { minSourceSeconds: 60 })).toEqual([]);
    const forced = planShortClips(tl, {}, { force: true, minSourceSeconds: 60 });
    expect(forced).toHaveLength(1);
    expect(forced[0]!.durationSec).toBe(30);
  });
});

import { describe, expect, it } from 'vitest';
import { compileVideo } from '@tkt/engine';
import { buildSdl2Package } from '../../bots/src/intelligence/sdl-builder.js';

describe('SDL v2 builder from storyboard', () => {
  it('builds a compiler-valid SDL v2 render package from script segments and v1 storyboard', () => {
    const segments = [
      { id: 'seg1', text: 'AI agents ran 31 unapproved actions overnight while employees slept.' },
      { id: 'seg2', text: 'Gen Z traders and IT teams need strict guardrails to protect money and data.' },
    ];
    const storyboard = {
      schemaVersion: '1.0' as const,
      scenes: [
        {
          id: 'S01',
          segmentIds: ['seg1'],
          durationSeconds: 12,
          description: 'Laptop in a dark room showing AI agent logs',
          assets: ['character.svg', 'prop.reusable'],
          actions: ['action.gesture'],
          environment: 'background.layers',
          camera: 'camera.push',
        },
        {
          id: 'S02',
          segmentIds: ['seg2'],
          durationSeconds: 14,
          description: 'Market chart and trading desk in modern city office',
          assets: ['visual.diagram'],
          actions: ['action.face'],
          environment: 'environment.lowpoly',
          camera: 'camera.pan',
        },
      ],
    };

    const pkg = buildSdl2Package({
      productionCode: 'TKT-0001',
      title: 'Grok Bot Security Incident',
      segments,
      storyboard,
    });

    expect(pkg.narration).toHaveLength(2);
    expect(pkg.spec.scenes).toHaveLength(2);
    const compiled = compileVideo(pkg.spec);
    expect(compiled.scenes).toHaveLength(2);
  });
});

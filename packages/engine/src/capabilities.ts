import { ACTIONS, ACTION_REQUIRES, EXPRESSIONS } from './characters/rig.js';
import { CHARACTER_PRESETS } from './characters/library.js';
import type { RegistryAsset } from './compiler.js';
import { ENVIRONMENTS } from './environments/library.js';
import { PROPS } from './props/library.js';
import { CAMERA_PRESETS, LIGHTING_PRESETS, TRANSITIONS } from './schema.js';

/**
 * Explicit capability registry: generated from the engine's actual implementation
 * (not hand-maintained), so the Storyboard Director only ever sees things the
 * renderer genuinely supports.
 */
export function capabilityRegistry(registry: RegistryAsset[] = []) {
  const approved = registry.filter((a) => a.status === 'approved');
  return {
    schemaVersion: '2.0' as const,
    presets: { lite: 'supported', standard: 'supported', cinematic: 'not_implemented' } as const,
    characters: CHARACTER_PRESETS.map((c) => ({ key: c.key, role: c.role, tags: c.tags })),
    actions: ACTIONS.map((a) => ({ key: a, requires: ACTION_REQUIRES[a] ?? null })),
    expressions: [...EXPRESSIONS],
    cameras: [...CAMERA_PRESETS],
    transitions: [...TRANSITIONS],
    lighting: [...LIGHTING_PRESETS],
    environments: ENVIRONMENTS.map((e) => ({ key: e.key, tags: e.tags, periods: e.periods })),
    props: [
      ...PROPS.map((p) => ({ key: p.key, source: 'procedural' as const, tags: p.tags, periods: p.periods, animations: p.animations, hasSurface: p.surface !== undefined, presets: ['lite', 'standard'] })),
      ...approved
        .filter((a) => a.kind === 'prop')
        .map((a) => ({ key: a.key, source: 'registry' as const, tags: a.tags, periods: a.periods, animations: ['spin'], hasSurface: false, presets: a.fallbackProp ? ['lite', 'standard'] : a.presets })),
    ],
    diagrams: ['title', 'label', 'counter', 'timeline', 'year_badge', 'arrow'],
    sounds: approved.filter((a) => a.kind === 'sfx').map((a) => a.key),
    music: approved.filter((a) => a.kind === 'music').map((a) => a.key),
  };
}

export type CapabilityRegistry = ReturnType<typeof capabilityRegistry>;

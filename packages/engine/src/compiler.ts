import { ZodError } from 'zod';
import { ACTION_REQUIRES, type CharacterLook } from './characters/rig.js';
import { characterPreset } from './characters/library.js';
import { environmentDef } from './environments/library.js';
import { propDef, type PropDef } from './props/library.js';
import { videoSpecSchema, type RenderPreset, type SceneProp, type SceneSpec, type VideoSpec } from './schema.js';

/**
 * Scene Compiler: storyboard JSON (SDL v2) → validated, fully-resolved render plan.
 * It never generates or evaluates code. Every reference is checked; missing assets go
 * through an explicit fallback chain and anything that would misrepresent the story
 * becomes a scene exception for human review.
 */

/** Approved registry asset as seen by the compiler (loaded from the `assets` table). */
export interface RegistryAsset {
  key: string;
  kind: string;
  format: string | null;
  status: string;
  commercialUse: boolean;
  tags: string[];
  periods: string[];
  filePath?: string | null;
  /** Procedural prop used when the renderer can't draw this format (e.g. GLB in Lite). */
  fallbackProp?: string | null;
  /** Renderer presets that can draw this asset natively. */
  presets: RenderPreset[];
  /** Rendered height in stage px for 3D props (scaled by the scene prop's scale). */
  heightPx?: number;
}

export type ResolvedProp =
  | { kind: 'procedural'; key: string; def: PropDef }
  | { kind: 'glb'; key: string; filePath: string; fallback?: string; heightPx: number };

export interface CompiledProp extends SceneProp {
  resolved: ResolvedProp;
}

export interface CompiledScene {
  spec: SceneSpec;
  environment: string;
  lighting: string;
  props: CompiledProp[];
}

export interface CompiledVideo {
  spec: VideoSpec;
  preset: RenderPreset;
  looks: Record<string, CharacterLook>;
  scenes: CompiledScene[];
  substitutions: Substitution[];
  warnings: string[];
  /** Sound/music keys resolved to files. */
  audioAssets: Record<string, string>;
}

export interface Substitution {
  sceneId: string;
  propId: string;
  requested: string;
  used: string;
  rule: 'approved_alternative' | 'procedural_replacement' | 'lite_fallback' | 'dropped_non_essential';
}

export interface CompileIssue {
  sceneId?: string;
  path?: string;
  code:
    | 'SCHEMA' | 'UNKNOWN_CHARACTER' | 'UNKNOWN_CAST' | 'DUPLICATE_ID' | 'UNKNOWN_ENVIRONMENT' | 'PERIOD_MISMATCH'
    | 'MISSING_ESSENTIAL_ASSET' | 'UNLICENSED_ASSET' | 'BAD_REFERENCE' | 'ACTION_NEEDS_TARGET' | 'UNSUPPORTED_ANIMATION'
    | 'UNSUPPORTED_PRESET' | 'OVERLAPPING_ACTIONS';
  message: string;
}

export class CompileError extends Error {
  constructor(readonly issues: CompileIssue[]) {
    super(`storyboard rejected: ${issues.map((i) => `${i.sceneId ? `[${i.sceneId}] ` : ''}${i.code}: ${i.message}`).join('; ')}`);
  }
  /** Scenes that must go to the exception queue (human review). */
  get exceptionScenes(): string[] {
    return [...new Set(this.issues.map((i) => i.sceneId).filter((s): s is string => !!s))];
  }
}

export interface CompileOptions {
  preset?: RenderPreset;
  registry?: RegistryAsset[];
}

const periodOk = (periods: readonly string[], period: string) => period === 'any' || periods.includes('any') || periods.includes(period);

export function compileVideo(input: unknown, opts: CompileOptions = {}): CompiledVideo {
  let spec: VideoSpec;
  try {
    spec = videoSpecSchema.parse(input);
  } catch (e) {
    if (e instanceof ZodError) throw new CompileError(e.issues.map((i) => ({ code: 'SCHEMA', path: i.path.join('.'), message: i.message })));
    throw e;
  }
  const preset: RenderPreset = opts.preset ?? spec.preset ?? 'lite';
  const registry = (opts.registry ?? []).filter((a) => a.status === 'approved');
  const issues: CompileIssue[] = [];
  const warnings: string[] = [];
  const substitutions: Substitution[] = [];
  const audioAssets: Record<string, string> = {};

  if (preset === 'cinematic') issues.push({ code: 'UNSUPPORTED_PRESET', message: 'the cinematic preset is not implemented yet' });

  // ---- cast ----------------------------------------------------------------
  const looks: Record<string, CharacterLook> = {};
  const castIds = new Set<string>();
  for (const c of spec.cast) {
    if (castIds.has(c.id)) issues.push({ code: 'DUPLICATE_ID', message: `cast id ${c.id} used twice` });
    castIds.add(c.id);
    const preset = characterPreset(c.character);
    if (!preset) issues.push({ code: 'UNKNOWN_CHARACTER', message: `character "${c.character}" is not in the character library` });
    else looks[c.id] = preset.look;
  }

  // ---- audio assets (optional: warn and drop, never block) --------------------
  const audioKey = (key: string, kind: 'sfx' | 'music') => {
    const a = registry.find((r) => r.key === key && r.kind === kind);
    if (!a) return false;
    if (!a.commercialUse) {
      issues.push({ code: 'UNLICENSED_ASSET', message: `${kind} ${key} is not licensed for commercial use` });
      return false;
    }
    if (a.filePath) audioAssets[key] = a.filePath;
    return true;
  };
  if (spec.music && !audioKey(spec.music.asset, 'music')) warnings.push(`music ${spec.music.asset} not in the approved registry; video will have no music`);

  // ---- scenes --------------------------------------------------------------
  const sceneIds = new Set<string>();
  const scenes: CompiledScene[] = [];
  for (const sc of spec.scenes) {
    const S = sc.id;
    if (sceneIds.has(S)) issues.push({ sceneId: S, code: 'DUPLICATE_ID', message: 'scene id used twice' });
    sceneIds.add(S);

    const env = environmentDef(sc.environment);
    if (!env) issues.push({ sceneId: S, code: 'UNKNOWN_ENVIRONMENT', message: `environment "${sc.environment}" does not exist` });
    else if (!periodOk(env.periods, spec.period)) issues.push({ sceneId: S, code: 'PERIOD_MISMATCH', message: `environment ${env.key} (${env.periods.join('/')}) does not fit period ${spec.period}` });

    // props
    const propIds = new Set<string>();
    const compiledProps: CompiledProp[] = [];
    for (const pr of sc.props) {
      if (propIds.has(pr.id)) issues.push({ sceneId: S, code: 'DUPLICATE_ID', message: `prop id ${pr.id} used twice` });
      propIds.add(pr.id);
      const r = resolveProp(pr, spec.period, preset, registry, S, substitutions, issues);
      if (r) compiledProps.push({ ...pr, resolved: r });
    }
    const resolvedIds = new Set(compiledProps.map((p) => p.id));
    const propById = new Map(compiledProps.map((p) => [p.id, p]));
    for (const pr of compiledProps) {
      if (pr.on) {
        const base = propById.get(pr.on);
        if (!base) issues.push({ sceneId: S, code: 'BAD_REFERENCE', message: `prop ${pr.id} is placed on unknown prop ${pr.on}` });
        else if (base.resolved.kind === 'procedural' && base.resolved.def.surface === undefined) issues.push({ sceneId: S, code: 'BAD_REFERENCE', message: `prop ${pr.on} has no surface to place ${pr.id} on` });
      }
      if (pr.animate) {
        const supported = pr.resolved.kind === 'procedural' ? pr.resolved.def.animations : ['spin', 'bounce', 'float'];
        if (!supported.includes(pr.animate.animation)) issues.push({ sceneId: S, code: 'UNSUPPORTED_ANIMATION', message: `prop ${pr.id} (${pr.resolved.key}) does not support "${pr.animate.animation}" (supported: ${supported.join(', ') || 'none'})` });
      }
      if (pr.heldBy && !sc.characters.some((c) => c.castId === pr.heldBy!.castId)) issues.push({ sceneId: S, code: 'BAD_REFERENCE', message: `prop ${pr.id} held by ${pr.heldBy.castId}, who is not in the scene` });
    }

    // characters
    const inScene = new Set<string>();
    for (const ch of sc.characters) {
      if (!castIds.has(ch.castId)) issues.push({ sceneId: S, code: 'UNKNOWN_CAST', message: `character ${ch.castId} is not in the cast` });
      if (inScene.has(ch.castId)) issues.push({ sceneId: S, code: 'DUPLICATE_ID', message: `character ${ch.castId} appears twice in one scene` });
      inScene.add(ch.castId);
      const sorted = [...ch.actions].sort((a, b) => a.start - b.start);
      for (let i = 1; i < sorted.length; i++)
        if (sorted[i]!.start < sorted[i - 1]!.end - 1e-6) issues.push({ sceneId: S, code: 'OVERLAPPING_ACTIONS', message: `${ch.castId}: ${sorted[i - 1]!.action} and ${sorted[i]!.action} overlap` });
      for (const a of ch.actions) {
        const need = ACTION_REQUIRES[a.action];
        if (a.target && !resolvedIds.has(a.target)) issues.push({ sceneId: S, code: 'BAD_REFERENCE', message: `${ch.castId}.${a.action} targets unknown prop ${a.target}` });
        if (need && !a.target) issues.push({ sceneId: S, code: 'ACTION_NEEDS_TARGET', message: `${ch.castId}.${a.action} needs a ${need} target` });
        if (need && a.target) {
          const t = propById.get(a.target);
          if (t && t.resolved.kind === 'procedural' && t.resolved.def.surface === undefined) issues.push({ sceneId: S, code: 'ACTION_NEEDS_TARGET', message: `${ch.castId}.${a.action}: ${a.target} cannot be used as a ${need}` });
        }
        if ((a.action === 'walk' || a.action === 'run') && a.toX === undefined) warnings.push(`[${S}] ${ch.castId}.${a.action} has no toX; the character walks in place`);
      }
    }
    if (sc.camera.target && !inScene.has(sc.camera.target) && !resolvedIds.has(sc.camera.target))
      issues.push({ sceneId: S, code: 'BAD_REFERENCE', message: `camera target ${sc.camera.target} is not in the scene` });

    for (const s of sc.sounds) if (!audioKey(s.sfx, 'sfx')) warnings.push(`[${S}] sound "${s.sfx}" not in the approved registry; skipped`);

    scenes.push({ spec: sc, environment: sc.environment, lighting: sc.lighting ?? env?.defaultLighting ?? 'day', props: compiledProps });
  }

  if (issues.length) throw new CompileError(issues);
  return { spec, preset, looks, scenes, substitutions, warnings, audioAssets };
}

function resolveProp(
  pr: SceneProp,
  period: string,
  preset: RenderPreset,
  registry: RegistryAsset[],
  sceneId: string,
  subs: Substitution[],
  issues: CompileIssue[],
): ResolvedProp | undefined {
  const fromKey = (key: string): ResolvedProp | 'period' | 'license' | undefined => {
    const proc = propDef(key);
    if (proc) return periodOk(proc.periods, period) ? { kind: 'procedural', key, def: proc } : 'period';
    const a = registry.find((r) => r.key === key && (r.kind === 'prop' || r.kind === 'environment'));
    if (!a) return undefined;
    if (!a.commercialUse) return 'license';
    if (!periodOk(a.periods.length ? a.periods : ['any'], period)) return 'period';
    if (a.presets.includes(preset) && a.format === 'glb' && a.filePath) return { kind: 'glb', key, filePath: a.filePath, fallback: a.fallbackProp ?? undefined, heightPx: a.heightPx ?? 200 };
    if (a.fallbackProp) {
      const f = propDef(a.fallbackProp);
      if (f && periodOk(f.periods, period)) {
        subs.push({ sceneId, propId: pr.id, requested: key, used: a.fallbackProp, rule: 'lite_fallback' });
        return { kind: 'procedural', key: a.fallbackProp, def: f };
      }
    }
    return undefined;
  };

  const direct = fromKey(pr.asset);
  if (direct && typeof direct === 'object') return direct;
  if (direct === 'license') {
    issues.push({ sceneId, code: 'UNLICENSED_ASSET', message: `asset ${pr.asset} is not licensed for commercial use` });
    return undefined;
  }
  // 1. explicitly approved alternatives
  for (const alt of pr.alternatives) {
    const r = fromKey(alt);
    if (r && typeof r === 'object') {
      subs.push({ sceneId, propId: pr.id, requested: pr.asset, used: alt, rule: 'approved_alternative' });
      return r;
    }
  }
  // 2. procedural replacement: only for non-essential props, same primary tag, period-correct
  const requestedTags = registry.find((r) => r.key === pr.asset)?.tags ?? propDef(pr.asset)?.tags ?? [];
  if (!pr.essential && requestedTags.length) {
    const primary = requestedTags[0]!;
    const { PROPS } = propsModule;
    const rep = PROPS.find((p) => p.key !== pr.asset && p.tags.includes(primary) && periodOk(p.periods, period));
    if (rep) {
      subs.push({ sceneId, propId: pr.id, requested: pr.asset, used: rep.key, rule: 'procedural_replacement' });
      return { kind: 'procedural', key: rep.key, def: rep };
    }
  }
  // 3. simplify: drop a non-essential prop
  if (!pr.essential) {
    subs.push({ sceneId, propId: pr.id, requested: pr.asset, used: '(dropped)', rule: 'dropped_non_essential' });
    return undefined;
  }
  // 4. exception queue
  issues.push({
    sceneId,
    code: direct === 'period' ? 'PERIOD_MISMATCH' : 'MISSING_ESSENTIAL_ASSET',
    message: direct === 'period' ? `prop ${pr.asset} is not accurate for period ${period}` : `essential prop "${pr.asset}" has no approved asset for the ${preset} preset`,
  });
  return undefined;
}

// Late-bound to avoid a circular import in type-only contexts.
import * as propsModule from './props/library.js';

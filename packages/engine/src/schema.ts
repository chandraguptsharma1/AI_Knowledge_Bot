import { z } from 'zod';
import { ACTIONS, EXPRESSIONS } from './characters/rig.js';

/**
 * Scene Description Language v2 — the render-ready storyboard.
 * Data only: validated with zod, interpreted by the deterministic compiler.
 * Times inside a scene are fractions (0..1) of the scene's duration so they stay
 * valid when the measured narration changes the scene length.
 * Positions are stage pixels on the 1080×1920 design canvas.
 */

export const CAMERA_PRESETS = [
  'static', 'establishing', 'medium', 'closeup', 'push_in', 'pull_back', 'track_horizontal', 'track_vertical',
  'object_focus', 'reaction_closeup', 'parallax_drift',
] as const;
export const TRANSITIONS = ['cut', 'fade', 'dip_to_black', 'wipe', 'slide'] as const;
export const LIGHTING_PRESETS = ['day', 'warm', 'night', 'dramatic', 'cool'] as const;
export const PERIODS = ['ancient', 'medieval', '1800s', '1900s', '1930s', '1950s', 'modern', 'future', 'any'] as const;
export const RENDER_PRESETS = ['lite', 'standard', 'cinematic'] as const;

const id = z.string().regex(/^[A-Za-z0-9_-]{1,60}$/);
const frac = z.number().min(0).max(1);
const stageX = z.number().min(-400).max(1480);
const stageY = z.number().min(-400).max(2300);
const text = (max: number) => z.string().min(1).max(max);

const actionSchema = z
  .object({
    action: z.enum(ACTIONS),
    start: frac,
    end: frac,
    /** Walk/run destination (stage x). */
    toX: stageX.optional(),
    /** Prop the action interacts with (sit on chair, write on desk, hold paper…). */
    target: id.optional(),
  })
  .strict()
  .refine((a) => a.end > a.start, { message: 'action end must be after start' });

const characterSchema = z
  .object({
    castId: id,
    x: stageX,
    facing: z.enum(['left', 'right']).default('right'),
    scale: z.number().min(0.4).max(1.8).default(1),
    expression: z.enum(EXPRESSIONS).default('neutral'),
    actions: z.array(actionSchema).max(12).default([]),
    expressions: z.array(z.object({ expression: z.enum(EXPRESSIONS), at: frac }).strict()).max(12).default([]),
    /** Draw in front of props (default) or behind (e.g. behind a desk). */
    layer: z.enum(['front', 'behind_props']).default('front'),
  })
  .strict();

const propSchema = z
  .object({
    id,
    /** Procedural prop key or asset-registry key. */
    asset: z.string().min(1).max(80),
    x: stageX,
    /** Offset above the floor (px, + = up). Ignored when `on` is set. */
    lift: z.number().min(-200).max(1600).default(0),
    /** Place on another prop's surface (e.g. paper on desk). */
    on: id.optional(),
    scale: z.number().min(0.2).max(3).default(1),
    flip: z.boolean().default(false),
    variant: z.string().max(30).optional(),
    /** Prop animation: one of the prop's supported animations. */
    animate: z.object({ animation: z.string().max(30), start: frac, end: frac }).strict().optional(),
    /** Attach to a character's front hand during [start,end]. */
    heldBy: z.object({ castId: id, start: frac, end: frac }).strict().optional(),
    /** Essential props never get silently replaced; a missing essential prop raises a scene exception. */
    essential: z.boolean().default(true),
    /** Explicitly acceptable substitutes (asset or prop keys). */
    alternatives: z.array(z.string().max(80)).max(5).default([]),
    front: z.boolean().default(false),
  })
  .strict();

const diagramSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('title'), text: text(80), sub: z.string().max(120).optional(), start: frac, end: frac, y: stageY.default(760) }).strict(),
  z.object({ type: z.literal('label'), text: text(60), x: stageX, y: stageY, start: frac, end: frac, pointTo: z.tuple([stageX, stageY]).optional() }).strict(),
  z.object({ type: z.literal('counter'), from: z.number(), to: z.number(), decimals: z.number().int().min(0).max(3).default(0), prefix: z.string().max(10).default(''), suffix: z.string().max(14).default(''), x: stageX, y: stageY, start: frac, end: frac }).strict(),
  z.object({ type: z.literal('timeline'), items: z.array(z.object({ label: text(40), year: text(12) }).strict()).min(2).max(5), start: frac, end: frac, y: stageY.default(1180), highlight: z.number().int().min(0).max(4).optional() }).strict(),
  z.object({ type: z.literal('year_badge'), text: text(16), start: frac, end: frac }).strict(),
  z.object({ type: z.literal('arrow'), from: z.tuple([stageX, stageY]), to: z.tuple([stageX, stageY]), start: frac, end: frac }).strict(),
]);

export const sceneSchema = z
  .object({
    id,
    /** Narration segments (from the approved script) this scene covers, in order. */
    segmentIds: z.array(z.string().max(60)).max(10).default([]),
    /** Used when there is no measured narration for the scene. */
    durationSeconds: z.number().min(0.5).max(60).optional(),
    environment: z.string().max(60),
    lighting: z.enum(LIGHTING_PRESETS).optional(),
    camera: z.object({ preset: z.enum(CAMERA_PRESETS), target: id.optional() }).strict(),
    characters: z.array(characterSchema).max(4).default([]),
    props: z.array(propSchema).max(12).default([]),
    diagrams: z.array(diagramSchema).max(6).default([]),
    transition: z.enum(TRANSITIONS).default('cut'),
    sounds: z.array(z.object({ sfx: z.string().max(60), at: frac, volume: z.number().min(0).max(1.5).default(0.8) }).strict()).max(10).default([]),
  })
  .strict();

export const videoSpecSchema = z
  .object({
    schemaVersion: z.literal('2.0'),
    id,
    title: text(120),
    language: z.literal('en').default('en'),
    /** Historical period of the story: used by the accuracy guard on props/environments. */
    period: z.enum(PERIODS).default('any'),
    preset: z.enum(RENDER_PRESETS).optional(),
    cast: z.array(z.object({ id, character: z.string().max(60), name: z.string().max(60).optional() }).strict()).min(0).max(6).default([]),
    captions: z
      .object({ position: z.enum(['top', 'center', 'bottom']).default('top'), accent: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#f2b84b'), burnIn: z.boolean().default(true) })
      .strict()
      .default({}),
    music: z.object({ asset: z.string().max(80), volume: z.number().min(0).max(1).default(0.25) }).strict().optional(),
    scenes: z.array(sceneSchema).min(1).max(30),
  })
  .strict();

export type VideoSpec = z.infer<typeof videoSpecSchema>;
export type SceneSpec = z.infer<typeof sceneSchema>;
export type SceneCharacter = z.infer<typeof characterSchema>;
export type SceneProp = z.infer<typeof propSchema>;
export type Diagram = z.infer<typeof diagramSchema>;
export type CameraPreset = (typeof CAMERA_PRESETS)[number];
export type Transition = (typeof TRANSITIONS)[number];
export type RenderPreset = (typeof RENDER_PRESETS)[number];

import type { ProductionState } from './states.js';

/**
 * Registry of all 20 bot departments (spec §5) and their queues (spec §9).
 * `resource` selects the budget pool: 'api' (external API bound),
 * 'cpu' (render/media bound) or 'io' (network/storage/db bound).
 */
export type ResourceClass = 'api' | 'cpu' | 'io';

export interface BotDefinition {
  id: BotId;
  number: number;
  name: string;
  queue: string;
  resource: ResourceClass;
  defaultConcurrency: number;
  /** Per-job timeout in ms. */
  timeoutMs: number;
  /** Attempts before the job is dead-lettered. */
  attempts: number;
  /** Production state while this bot is working (if it drives a production). */
  workingState?: ProductionState;
  /** Production state set when this bot finishes successfully. */
  doneState?: ProductionState;
  /** Implementation status, shown honestly in the dashboard. */
  implemented: boolean;
}

export const BOT_IDS = [
  'trend-hunter',
  'topic-intelligence',
  'research',
  'fact-checker',
  'story-writer',
  'hook-specialist',
  'script-critic',
  'storyboard',
  'asset-manager',
  'voice',
  'timeline',
  'animation',
  'sound-design',
  'captions',
  'thumbnail',
  'renderer',
  'quality-inspector',
  'cloud-manager',
  'publisher',
  'analytics',
] as const;

export type BotId = (typeof BOT_IDS)[number];

const MIN = 60_000;

export const BOTS: Record<BotId, BotDefinition> = {
  'trend-hunter': { id: 'trend-hunter', number: 1, name: 'Trend Hunter', queue: 'trend-discovery', resource: 'io', defaultConcurrency: 1, timeoutMs: 3 * MIN, attempts: 3, implemented: true },
  'topic-intelligence': { id: 'topic-intelligence', number: 2, name: 'Topic Intelligence', queue: 'topic-scoring', resource: 'api', defaultConcurrency: 4, timeoutMs: 2 * MIN, attempts: 3, implemented: true },
  research: { id: 'research', number: 3, name: 'Research Agent', queue: 'research', resource: 'api', defaultConcurrency: 2, timeoutMs: 10 * MIN, attempts: 3, workingState: 'RESEARCHING', implemented: false },
  'fact-checker': { id: 'fact-checker', number: 4, name: 'Fact Verification Agent', queue: 'fact-verification', resource: 'api', defaultConcurrency: 2, timeoutMs: 10 * MIN, attempts: 3, doneState: 'VERIFIED', implemented: false },
  'story-writer': { id: 'story-writer', number: 5, name: 'Story Writer', queue: 'script-generation', resource: 'api', defaultConcurrency: 2, timeoutMs: 5 * MIN, attempts: 3, workingState: 'SCRIPTING', implemented: false },
  'hook-specialist': { id: 'hook-specialist', number: 6, name: 'Hook Specialist', queue: 'hook-generation', resource: 'api', defaultConcurrency: 2, timeoutMs: 3 * MIN, attempts: 3, implemented: false },
  'script-critic': { id: 'script-critic', number: 7, name: 'Script Critic', queue: 'script-review', resource: 'api', defaultConcurrency: 2, timeoutMs: 5 * MIN, attempts: 3, workingState: 'SCRIPT_REVIEW', doneState: 'SCRIPT_APPROVED', implemented: false },
  storyboard: { id: 'storyboard', number: 8, name: 'Storyboard Director', queue: 'storyboarding', resource: 'api', defaultConcurrency: 2, timeoutMs: 5 * MIN, attempts: 3, workingState: 'STORYBOARDING', implemented: false },
  'asset-manager': { id: 'asset-manager', number: 9, name: 'Asset Manager', queue: 'asset-preparation', resource: 'cpu', defaultConcurrency: 1, timeoutMs: 15 * MIN, attempts: 2, workingState: 'ASSET_PREPARATION', implemented: false },
  voice: { id: 'voice', number: 10, name: 'Voice Artist', queue: 'voice-generation', resource: 'api', defaultConcurrency: 2, timeoutMs: 5 * MIN, attempts: 3, workingState: 'VOICE_GENERATION', implemented: false },
  timeline: { id: 'timeline', number: 11, name: 'Timeline Engineer', queue: 'timeline-preparation', resource: 'cpu', defaultConcurrency: 2, timeoutMs: 5 * MIN, attempts: 3, doneState: 'TIMELINE_READY', implemented: false },
  animation: { id: 'animation', number: 12, name: 'Animation Director', queue: 'scene-construction', resource: 'cpu', defaultConcurrency: 1, timeoutMs: 10 * MIN, attempts: 2, workingState: 'ANIMATING', implemented: false },
  'sound-design': { id: 'sound-design', number: 13, name: 'Sound Designer', queue: 'sound-design', resource: 'cpu', defaultConcurrency: 2, timeoutMs: 5 * MIN, attempts: 3, implemented: false },
  captions: { id: 'captions', number: 14, name: 'Caption Editor', queue: 'captions', resource: 'cpu', defaultConcurrency: 2, timeoutMs: 3 * MIN, attempts: 3, implemented: false },
  thumbnail: { id: 'thumbnail', number: 15, name: 'Thumbnail Designer', queue: 'thumbnail-generation', resource: 'cpu', defaultConcurrency: 1, timeoutMs: 5 * MIN, attempts: 2, implemented: false },
  renderer: { id: 'renderer', number: 16, name: 'Render Worker', queue: 'final-rendering', resource: 'cpu', defaultConcurrency: 1, timeoutMs: 60 * MIN, attempts: 2, workingState: 'RENDERING', implemented: false },
  'quality-inspector': { id: 'quality-inspector', number: 17, name: 'Quality Inspector', queue: 'quality-inspection', resource: 'cpu', defaultConcurrency: 2, timeoutMs: 10 * MIN, attempts: 2, workingState: 'QUALITY_CHECK', implemented: false },
  'cloud-manager': { id: 'cloud-manager', number: 18, name: 'Cloud Manager', queue: 'cloud-upload', resource: 'io', defaultConcurrency: 2, timeoutMs: 30 * MIN, attempts: 5, workingState: 'CLOUD_UPLOADING', doneState: 'REVIEW_READY', implemented: false },
  publisher: { id: 'publisher', number: 19, name: 'Publishing Manager', queue: 'publishing', resource: 'io', defaultConcurrency: 1, timeoutMs: 30 * MIN, attempts: 5, workingState: 'YOUTUBE_UPLOADING', implemented: false },
  analytics: { id: 'analytics', number: 20, name: 'Analytics Intelligence', queue: 'analytics', resource: 'io', defaultConcurrency: 1, timeoutMs: 5 * MIN, attempts: 3, implemented: false },
};

/** Extra queue used for Phase 1 infrastructure tests only. */
export const DIAGNOSTICS_QUEUE = 'diagnostics';

export function dlqName(queue: string): string {
  return `${queue}--dlq`;
}

export function isBotId(v: unknown): v is BotId {
  return typeof v === 'string' && (BOT_IDS as readonly string[]).includes(v);
}

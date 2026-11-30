/**
 * Production state machine (spec §10).
 * Every transition is validated against ALLOWED_TRANSITIONS and audit-logged.
 */

export const PIPELINE_STATES = [
  'DISCOVERED',
  'SCORED',
  'RESEARCHING',
  'VERIFIED',
  'SCRIPTING',
  'SCRIPT_REVIEW',
  'SCRIPT_APPROVED',
  'STORYBOARDING',
  'ASSET_PREPARATION',
  'VOICE_GENERATION',
  'TIMELINE_READY',
  'ANIMATING',
  'RENDERING',
  'QUALITY_CHECK',
  'CLOUD_UPLOADING',
  'REVIEW_READY',
  'HUMAN_APPROVED',
  'YOUTUBE_UPLOADING',
  'SCHEDULED',
  'PUBLISHED',
  'ANALYTICS_TRACKING',
] as const;

export const SIDE_STATES = [
  'FAILED',
  'PAUSED',
  'NEEDS_REVISION',
  'REJECTED',
  'NEEDS_MANUAL_REVIEW',
  'CANCELLED',
] as const;

export type PipelineState = (typeof PIPELINE_STATES)[number];
export type SideState = (typeof SIDE_STATES)[number];
export type ProductionState = PipelineState | SideState;

export const ALL_STATES: readonly ProductionState[] = [...PIPELINE_STATES, ...SIDE_STATES];

/** States from which no automatic progress is possible. */
export const TERMINAL_STATES: readonly ProductionState[] = ['REJECTED', 'CANCELLED'];

/**
 * States that may only be entered through an authenticated human action
 * (never by a worker). Enforced in the database layer.
 */
export const HUMAN_ONLY_STATES: readonly ProductionState[] = ['HUMAN_APPROVED', 'REJECTED'];

function linear(): Record<string, ProductionState[]> {
  const map: Record<string, ProductionState[]> = {};
  PIPELINE_STATES.forEach((s, i) => {
    const next = PIPELINE_STATES[i + 1];
    map[s] = next ? [next] : [];
  });
  return map;
}

const base = linear();

// Script review loop: critic may send a script back for another writing pass.
base.SCRIPT_REVIEW = ['SCRIPT_APPROVED', 'SCRIPTING'];
// Approval is NOT a worker transition: REVIEW_READY -> HUMAN_APPROVED is human-only.
// A human may also send a review back for revision.
base.REVIEW_READY = ['HUMAN_APPROVED', 'NEEDS_REVISION', 'REJECTED'];
// If a video/metadata changes after approval, approval is invalidated -> REVIEW_READY.
base.HUMAN_APPROVED = ['YOUTUBE_UPLOADING', 'REVIEW_READY'];
// Upload may publish immediately or schedule.
base.YOUTUBE_UPLOADING = ['SCHEDULED', 'PUBLISHED'];

const SIDE_FROM_ANY: ProductionState[] = ['FAILED', 'PAUSED', 'NEEDS_MANUAL_REVIEW', 'CANCELLED'];

export const ALLOWED_TRANSITIONS: Record<ProductionState, readonly ProductionState[]> = (() => {
  const out = {} as Record<ProductionState, ProductionState[]>;
  for (const s of PIPELINE_STATES) {
    out[s] = [...new Set([...(base[s] ?? []), ...SIDE_FROM_ANY])];
  }
  // Published videos can't be "paused" in a meaningful sense; keep tracking/cancel only.
  out.PUBLISHED = ['ANALYTICS_TRACKING', 'FAILED'];
  out.ANALYTICS_TRACKING = ['FAILED'];
  // Recoverable side states can resume to any pipeline state (resume from checkpoint).
  out.FAILED = [...PIPELINE_STATES.filter((s) => !HUMAN_ONLY_STATES.includes(s)), 'CANCELLED', 'NEEDS_MANUAL_REVIEW'];
  out.PAUSED = [...PIPELINE_STATES.filter((s) => !HUMAN_ONLY_STATES.includes(s)), 'CANCELLED'];
  out.NEEDS_MANUAL_REVIEW = [...PIPELINE_STATES.filter((s) => !HUMAN_ONLY_STATES.includes(s)), 'REJECTED', 'CANCELLED'];
  out.NEEDS_REVISION = ['SCRIPTING', 'STORYBOARDING', 'ASSET_PREPARATION', 'VOICE_GENERATION', 'ANIMATING', 'RENDERING', 'REJECTED', 'CANCELLED'];
  out.REJECTED = [];
  out.CANCELLED = [];
  return out;
})();

export function canTransition(from: ProductionState, to: ProductionState): boolean {
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

export function isProductionState(v: unknown): v is ProductionState {
  return typeof v === 'string' && (ALL_STATES as readonly string[]).includes(v);
}

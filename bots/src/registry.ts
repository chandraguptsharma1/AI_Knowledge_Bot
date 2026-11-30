import { BOTS, DIAGNOSTICS_QUEUE, type BotId } from '@tkt/shared-types';
import type { BotWorkerOptions } from '@tkt/queue-sdk';
import { diagnosticsHandler } from './diagnostics/handler.js';
import { trendHunterHandler, trendHunterOnStart } from './trend-hunter/handler.js';
import { topicIntelligenceHandler } from './topic-intelligence/handler.js';
import { researchHandler, factCheckerHandler, storyWriterHandler, hookHandler, criticHandler, storyboardHandler } from './intelligence/handlers.js';

export interface BotRegistration extends BotWorkerOptions {
  /** Runs once in the bot process before the worker starts (e.g. schedule sync). */
  onStart?: () => Promise<void>;
}

const fromSpec = (id: BotId): BotWorkerOptions['definition'] => {
  const b = BOTS[id];
  return { id: b.id, queue: b.queue, resource: b.resource, defaultConcurrency: b.defaultConcurrency, timeoutMs: b.timeoutMs, workingState: b.workingState, doneState: b.doneState };
};

/**
 * Bot id -> worker options. Only bots with real handlers are registered; the
 * dashboard shows the rest as "not implemented" rather than faking activity.
 */
export const REGISTRY: Record<string, BotRegistration> = {
  research: {definition:fromSpec('research'),handler:researchHandler},
  'fact-checker': {definition:fromSpec('fact-checker'),handler:factCheckerHandler},
  'story-writer': {definition:fromSpec('story-writer'),handler:storyWriterHandler},
  'hook-specialist': {definition:fromSpec('hook-specialist'),handler:hookHandler},
  'script-critic': {definition:fromSpec('script-critic'),handler:criticHandler},
  storyboard: {definition:fromSpec('storyboard'),handler:storyboardHandler},
  diagnostics: {
    definition: {
      id: 'diagnostics' as BotId,
      queue: DIAGNOSTICS_QUEUE,
      resource: 'io',
      defaultConcurrency: 3,
      timeoutMs: 150_000,
    },
    handler: diagnosticsHandler,
  },
  'trend-hunter': {
    definition: fromSpec('trend-hunter'),
    handler: trendHunterHandler,
    onStart: trendHunterOnStart,
  },
  'topic-intelligence': {
    definition: fromSpec('topic-intelligence'),
    handler: topicIntelligenceHandler,
  },
};

export function implementedBots(): string[] {
  return Object.keys(REGISTRY);
}

export function definitionFor(id: string) {
  return REGISTRY[id]?.definition ?? (BOTS as Record<string, unknown>)[id];
}

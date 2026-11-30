import { describe, expect, it } from 'vitest';
import { BOTS, BOT_IDS } from '@tkt/shared-types';
import { REGISTRY } from '../../bots/src/registry.js';

describe('bot registry', () => {
  it('BOTS[id].implemented matches the handlers actually registered', () => {
    for (const id of BOT_IDS) {
      expect(BOTS[id].implemented, id).toBe(Boolean(REGISTRY[id]));
    }
  });
  it('every bot has a unique queue', () => {
    const queues = BOT_IDS.map((id) => BOTS[id].queue);
    expect(new Set(queues).size).toBe(queues.length);
  });
});

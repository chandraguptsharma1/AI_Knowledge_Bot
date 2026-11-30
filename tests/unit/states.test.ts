import { describe, expect, it } from 'vitest';
import { ALLOWED_TRANSITIONS, ALL_STATES, canTransition, PIPELINE_STATES } from '@tkt/shared-types';
import { hashInput, stableStringify } from '../../packages/queue-sdk/src/queues.js';

describe('production state machine', () => {
  it('defines transitions for every state', () => {
    for (const s of ALL_STATES) expect(ALLOWED_TRANSITIONS[s]).toBeDefined();
  });

  it('allows the linear happy path', () => {
    const path = PIPELINE_STATES;
    for (let i = 0; i < path.length - 1; i++) {
      expect(canTransition(path[i]!, path[i + 1]!), `${path[i]} -> ${path[i + 1]}`).toBe(true);
    }
  });

  it('never allows skipping human approval', () => {
    expect(canTransition('QUALITY_CHECK', 'YOUTUBE_UPLOADING')).toBe(false);
    expect(canTransition('REVIEW_READY', 'YOUTUBE_UPLOADING')).toBe(false);
    expect(canTransition('REVIEW_READY', 'PUBLISHED')).toBe(false);
    expect(canTransition('CLOUD_UPLOADING', 'HUMAN_APPROVED')).toBe(false);
  });

  it('does not let recovery states jump into HUMAN_APPROVED', () => {
    expect(canTransition('FAILED', 'HUMAN_APPROVED')).toBe(false);
    expect(canTransition('PAUSED', 'HUMAN_APPROVED')).toBe(false);
    expect(canTransition('NEEDS_MANUAL_REVIEW', 'HUMAN_APPROVED')).toBe(false);
  });

  it('treats REJECTED and CANCELLED as terminal', () => {
    expect(ALLOWED_TRANSITIONS.REJECTED).toHaveLength(0);
    expect(ALLOWED_TRANSITIONS.CANCELLED).toHaveLength(0);
  });

  it('supports the script revision loop', () => {
    expect(canTransition('SCRIPT_REVIEW', 'SCRIPTING')).toBe(true);
  });

  it('allows approval invalidation back to REVIEW_READY', () => {
    expect(canTransition('HUMAN_APPROVED', 'REVIEW_READY')).toBe(true);
  });
});

describe('input hashing', () => {
  it('is key-order independent', () => {
    expect(hashInput({ a: 1, b: { c: 2, d: [1, 2] } })).toBe(hashInput({ b: { d: [1, 2], c: 2 }, a: 1 }));
  });
  it('changes when content changes', () => {
    expect(hashInput({ a: 1 })).not.toBe(hashInput({ a: 2 }));
  });
  it('ignores undefined keys', () => {
    expect(stableStringify({ a: 1, b: undefined })).toBe('{"a":1}');
  });
});

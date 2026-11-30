import { describe, expect, it } from 'vitest';
import { compareTopics, fingerprint, jaccard, normalizedKey, stem } from '@tkt/shared-types';

describe('topic text normalisation', () => {
  it('normalizes order, case, punctuation and stopwords', () => {
    expect(normalizedKey('Walker, Paul!')).toBe(normalizedKey('paul walker'));
    expect(normalizedKey('The Lost City of Atlantis')).toBe(normalizedKey('lost city atlantis'));
    expect(normalizedKey('Pompéii’s ruins')).toBe(normalizedKey('pompeii ruin'));
  });

  it('stems plurals and verb forms lightly', () => {
    expect(stem('pyramids')).toBe('pyramid');
    expect(stem('discoveries')).toBe('discovery');
    expect(stem('glass')).toBe('glass');
    expect(stem('1872')).toBe('1872');
  });

  it('fingerprints are sorted unique token sets', () => {
    expect(fingerprint('Mars mars MARS rover')).toEqual(['mar', 'rover']);
  });

  it('detects fuzzy duplicates but not distinct topics', () => {
    const a = fingerprint('James Webb telescope finds strange galaxy');
    const b = fingerprint('Strange galaxy found by James Webb telescope');
    expect(compareTopics(a, b).duplicate).toBe(true);
    expect(compareTopics(fingerprint('paul walker'), fingerprint('paul walker anniversary tribute')).duplicate).toBe(true);
    expect(compareTopics(fingerprint('moon landing 1969'), fingerprint('moon phases explained')).duplicate).toBe(false);
    // one shared word is not enough
    expect(compareTopics(fingerprint('mars'), fingerprint('mars rover discovers water')).duplicate).toBe(false);
    // live-data regression: a short trend must not swallow a long historical event
    expect(compareTopics(fingerprint('alaska earthquake'), fingerprint('A magnitude-7.1 earthquake hit Anchorage, Alaska, causing damage to roads and buildings')).duplicate).toBe(false);
    expect(jaccard([], [])).toBe(1);
  });
});

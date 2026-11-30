/**
 * Deterministic text normalisation used for topic duplicate detection.
 * Pure functions: no I/O, unit tested.
 */

export const STOPWORDS = new Set(
  (
    'a an and are as at be been being but by did do does for from had has have how i if in into is it its ' +
    'me my of on or our so than that the their them then there these they this those to too up us was we ' +
    'were what when where which who whom why will with you your new news latest today live update updates ' +
    'vs versus about after before over under more most just very can could would should may might also'
  ).split(' '),
);

/** Lowercase, strip accents and punctuation, collapse whitespace. */
export function cleanText(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&amp;/g, ' and ')
    .replace(/['’`]s\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Very light stemmer: enough to merge plural/singular and -ing/-ed variants. */
export function stem(token: string): string {
  if (/^\d+$/.test(token) || token.length <= 3) return token;
  if (token.endsWith('ies') && token.length > 4) return token.slice(0, -3) + 'y';
  if (token.endsWith('ing') && token.length > 5) return token.slice(0, -3);
  if (token.endsWith('ed') && token.length > 4) return token.slice(0, -2);
  if (token.endsWith('es') && token.length > 4 && /(sh|ch|x|z|ss)es$/.test(token)) return token.slice(0, -2);
  if (token.endsWith('s') && !token.endsWith('ss') && token.length > 3) return token.slice(0, -1);
  return token;
}

export function tokenize(s: string): string[] {
  return cleanText(s)
    .split(' ')
    .filter((t) => t && !STOPWORDS.has(t))
    .map(stem);
}

/** Sorted unique token set: order-insensitive fingerprint. */
export function fingerprint(s: string): string[] {
  return [...new Set(tokenize(s))].sort();
}

/** Exact-duplicate key: the fingerprint joined. "Walker, Paul" == "paul walker". */
export function normalizedKey(s: string): string {
  const fp = fingerprint(s);
  return fp.length ? fp.join(' ') : cleanText(s);
}

export function jaccard(a: readonly string[], b: readonly string[]): number {
  if (!a.length && !b.length) return 1;
  const A = new Set(a);
  const B = new Set(b);
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}

/** |A∩B| / min(|A|,|B|): catches "paul walker" vs "paul walker anniversary". */
export function containment(a: readonly string[], b: readonly string[]): number {
  const A = new Set(a);
  const B = new Set(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / Math.min(A.size, B.size);
}

export interface SimilarityVerdict {
  duplicate: boolean;
  jaccard: number;
  containment: number;
  reason?: string;
}

export function compareTopics(a: readonly string[], b: readonly string[], jaccardThreshold = 0.6): SimilarityVerdict {
  const j = jaccard(a, b);
  const c = containment(a, b);
  const minSize = Math.min(new Set(a).size, new Set(b).size);
  if (j >= jaccardThreshold) return { duplicate: true, jaccard: j, containment: c, reason: `jaccard ${j.toFixed(2)}` };
  // The shorter title is fully contained in the longer one. Needs ≥3 meaningful tokens,
  // or 2 tokens with reasonable overlap, so "alaska earthquake" doesn't swallow every
  // long sentence that mentions an Alaskan earthquake.
  if (c >= 1 && (minSize >= 3 || (minSize === 2 && j >= 0.3))) {
    return { duplicate: true, jaccard: j, containment: c, reason: `contained (${minSize} tokens)` };
  }
  return { duplicate: false, jaccard: j, containment: c };
}

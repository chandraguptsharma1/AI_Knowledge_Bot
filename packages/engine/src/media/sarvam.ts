import { createHash } from 'node:crypto';

/**
 * Sarvam AI Text-to-Speech adapter (REST).
 * Contract verified against the official docs on 2026-11-30:
 *   https://docs.sarvam.ai/api-reference-docs/text-to-speech/convert
 *   https://docs.sarvam.ai/api/getting-started/pricing
 * The API key is read server-side only (SARVAM_API_KEY) and never logged.
 */
export const SARVAM_DOCS = {
  verifiedAt: '2026-11-30',
  endpoint: 'https://api.sarvam.ai/text-to-speech',
  reference: 'https://docs.sarvam.ai/api-reference-docs/text-to-speech/convert',
  pricing: 'https://docs.sarvam.ai/api/getting-started/pricing',
  models: ['bulbul:v3', 'bulbul:v4-flash'] as const,
  languages: ['bn-IN', 'en-IN', 'gu-IN', 'hi-IN', 'kn-IN', 'ml-IN', 'mr-IN', 'od-IN', 'pa-IN', 'ta-IN', 'te-IN'] as const,
  /** bulbul:v3 speakers as listed on the convert reference page. */
  speakersV3: [
    'shubh', 'aditya', 'ritu', 'priya', 'neha', 'rahul', 'pooja', 'rohan', 'simran', 'kavya', 'amit', 'dev', 'ishita', 'shreya', 'ratan', 'varun', 'manan',
    'sumit', 'roopa', 'kabir', 'aayan', 'ashutosh', 'advait', 'anand', 'tanya', 'tarun', 'sunny', 'mani', 'gokul', 'vijay', 'shruti', 'suhani', 'mohit',
    'kavitha', 'rehan', 'soham', 'rupali',
  ] as const,
  ranges: { pace: [0.5, 2.0], pitch: [-0.5, 0.5], loudness: [0.1, 2.5], temperature: [0.01, 1.0] },
  sampleRates: [8000, 16000, 22050, 24000, 32000, 44100, 48000],
  maxChars: 2500,
  /** INR per 1,000 characters, pay-as-you-go, excl. GST (docs pricing page, 2026-11-30). */
  priceInrPer1k: { 'bulbul:v3': 3.0, 'bulbul:v4-flash': 2.0 } as Record<string, number>,
};

export interface SarvamConfig {
  model: (typeof SARVAM_DOCS.models)[number];
  /** null = provider default for the model. */
  speaker: string | null;
  language_code: string;
  pace: number;
  pitch: number;
  loudness: number;
  speech_sample_rate: number;
  enable_preprocessing: boolean;
}

export const DEFAULT_SARVAM_CONFIG: SarvamConfig = {
  model: 'bulbul:v3',
  speaker: null,
  language_code: 'en-IN',
  pace: 1.0,
  pitch: 0.0,
  loudness: 1.0,
  speech_sample_rate: 24000,
  enable_preprocessing: true,
};

export class SarvamError extends Error {
  constructor(message: string, readonly status: number, readonly code: string, readonly retryable: boolean, readonly requestId?: string) {
    super(message);
  }
}

export function validateSarvamConfig(c: SarvamConfig): string[] {
  const e: string[] = [];
  if (!SARVAM_DOCS.models.includes(c.model)) e.push(`model must be one of ${SARVAM_DOCS.models.join(', ')}`);
  if (!(SARVAM_DOCS.languages as readonly string[]).includes(c.language_code)) e.push(`language_code ${c.language_code} not supported`);
  const inRange = (k: 'pace' | 'pitch' | 'loudness', v: number) => {
    const [a, b] = SARVAM_DOCS.ranges[k];
    if (!(v >= a! && v <= b!)) e.push(`${k} must be between ${a} and ${b}`);
  };
  inRange('pace', c.pace);
  inRange('pitch', c.pitch);
  inRange('loudness', c.loudness);
  if (!SARVAM_DOCS.sampleRates.includes(c.speech_sample_rate)) e.push(`speech_sample_rate must be one of ${SARVAM_DOCS.sampleRates.join(', ')}`);
  if (c.speaker !== null) {
    if (c.model === 'bulbul:v3' && !(SARVAM_DOCS.speakersV3 as readonly string[]).includes(c.speaker)) e.push(`speaker "${c.speaker}" is not a documented bulbul:v3 speaker`);
    // v4-flash personas follow <name>_<language>_<style>; the full list lives on the Voices guide.
    if (c.model === 'bulbul:v4-flash' && !/^[a-z]+_[a-z]+_[a-z]+$/.test(c.speaker)) e.push(`speaker "${c.speaker}" does not match the bulbul:v4-flash persona format <name>_<language>_<style>`);
  }
  return e;
}

/** Split narration at sentence boundaries into chunks ≤ maxChars (coherent prosody). */
export function chunkNarration(text: string, maxChars = SARVAM_DOCS.maxChars): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return [clean];
  const sentences = clean.match(/[^.!?]+[.!?]+["”’)]?\s*|[^.!?]+$/g) ?? [clean];
  const chunks: string[] = [];
  let cur = '';
  for (const s of sentences) {
    if ((cur + s).length > maxChars && cur) {
      chunks.push(cur.trim());
      cur = '';
    }
    if (s.length > maxChars) {
      for (let i = 0; i < s.length; i += maxChars) chunks.push(s.slice(i, i + maxChars).trim());
    } else cur += s;
  }
  if (cur.trim()) chunks.push(cur.trim());
  return chunks;
}

/** Cache key: provider + model + speaker + every synthesis parameter + exact text. */
export function sarvamCacheKey(text: string, c: SarvamConfig): string {
  return createHash('sha256').update(JSON.stringify({ p: 'sarvam', c, text })).digest('hex');
}

export function sarvamCostInr(characters: number, model: string): number {
  return Math.round((characters / 1000) * (SARVAM_DOCS.priceInrPer1k[model] ?? 0) * 10000) / 10000;
}

export interface SarvamResult {
  audio: Buffer;
  requestId?: string;
  characters: number;
}

/** One synthesis request (text ≤ 2,500 chars). Returns WAV bytes. */
export async function sarvamTts(
  apiKey: string,
  text: string,
  c: SarvamConfig,
  opts: { signal?: AbortSignal; fetchImpl?: typeof fetch; endpoint?: string } = {},
): Promise<SarvamResult> {
  if (!apiKey) throw new SarvamError('SARVAM_API_KEY is not configured', 0, 'missing_credentials', false);
  const errs = validateSarvamConfig(c);
  if (errs.length) throw new SarvamError(`invalid Sarvam configuration: ${errs.join('; ')}`, 0, 'invalid_config', false);
  if (!text.trim() || text.length > SARVAM_DOCS.maxChars) throw new SarvamError(`text must be 1–${SARVAM_DOCS.maxChars} characters`, 0, 'invalid_text', false);
  const body: Record<string, unknown> = {
    text,
    language_code: c.language_code,
    model: c.model,
    pace: c.pace,
    pitch: c.pitch,
    loudness: c.loudness,
    speech_sample_rate: c.speech_sample_rate,
    enable_preprocessing: c.enable_preprocessing,
    output_audio_codec: 'wav',
  };
  if (c.speaker) body.speaker = c.speaker;
  const f = opts.fetchImpl ?? fetch;
  const res = await f(opts.endpoint ?? SARVAM_DOCS.endpoint, {
    method: 'POST',
    headers: { 'api-subscription-key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: opts.signal ? AbortSignal.any([opts.signal, AbortSignal.timeout(60_000)]) : AbortSignal.timeout(60_000),
  });
  const raw = await res.text();
  let json: { audios?: string[]; request_id?: string; error?: { message?: string; code?: string } } = {};
  try {
    json = JSON.parse(raw);
  } catch {
    /* non-JSON error body */
  }
  if (!res.ok) {
    const code = json.error?.code ?? `http_${res.status}`;
    const retryable = res.status === 429 || res.status === 503 || res.status >= 500;
    const msg = json.error?.message ?? raw.slice(0, 200);
    throw new SarvamError(`Sarvam TTS ${res.status} ${code}: ${msg}`, res.status, code, retryable && code !== 'insufficient_quota_error', json.request_id);
  }
  const b64 = json.audios?.[0];
  if (!b64) throw new SarvamError('Sarvam response contained no audio', res.status, 'empty_audio', true, json.request_id);
  const audio = Buffer.from(b64, 'base64');
  if (audio.subarray(0, 4).toString('latin1') !== 'RIFF') throw new SarvamError('Sarvam audio is not WAV (RIFF header missing)', res.status, 'bad_audio', true, json.request_id);
  return { audio, requestId: json.request_id, characters: text.length };
}

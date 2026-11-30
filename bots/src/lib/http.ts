import { NonRetryableError, RateLimitedError } from '@tkt/queue-sdk';

/**
 * Polite, bounded HTTP fetch for public feeds.
 *  - only http(s) URLs that the caller explicitly configured (no crawling)
 *  - generic User-Agent (no personal data), timeout, response size cap
 *  - 429/503 with Retry-After → RateLimitedError (job delayed, attempt not consumed)
 *  - 4xx (other than 408/429) → NonRetryableError
 */
export const USER_AGENT = 'TheKnowledgeTales/0.1 (automated educational research; respects robots and rate limits)';

export interface FetchResult {
  status: number;
  url: string;
  contentType: string;
  text: string;
  bytes: number;
}

export interface SafeFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  accept?: string;
  signal?: AbortSignal;
}

export class HttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function safeFetch(rawUrl: string, opts: SafeFetchOptions = {}): Promise<FetchResult> {
  const url = new URL(rawUrl);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new NonRetryableError(`unsupported protocol ${url.protocol}`);

  const timeout = AbortSignal.timeout(opts.timeoutMs ?? 20_000);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: opts.accept ?? 'application/rss+xml, application/xml, text/xml, application/json;q=0.9, */*;q=0.5' },
    redirect: 'follow',
    signal,
  });

  if (res.status === 429 || res.status === 503) {
    const ra = Number(res.headers.get('retry-after'));
    throw new RateLimitedError(Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 3_600_000) : 5 * 60_000);
  }
  if (res.status >= 400) {
    await res.body?.cancel().catch(() => undefined);
    const msg = `HTTP ${res.status} for ${url.host}${url.pathname}`;
    if (res.status === 408) throw new HttpError(msg, res.status);
    if (res.status < 500) throw new NonRetryableError(msg);
    throw new HttpError(msg, res.status);
  }

  const max = opts.maxBytes ?? 5 * 1024 * 1024;
  const reader = res.body?.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > max) {
        await reader.cancel().catch(() => undefined);
        throw new NonRetryableError(`response from ${url.host} exceeds ${max} bytes`);
      }
      chunks.push(value);
    }
  }
  const text = new TextDecoder('utf-8').decode(Buffer.concat(chunks));
  return { status: res.status, url: res.url, contentType: res.headers.get('content-type') ?? '', text, bytes };
}

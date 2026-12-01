import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import ipaddr from "ipaddr.js";
import { load } from "cheerio";
import { z } from "zod";
import { getSetting, query, queryOne } from "@tkt/database";
import { digest } from "@tkt/ai-gateway";

export const researchConfigSchema = z
  .object({
    maxSources: z.number().int().min(2).max(12),
    maxBytes: z.number().int().min(1000).max(5000000),
    timeoutMs: z.number().int().min(100).max(60000),
    cacheHours: z.number().min(0).max(8760),
    allowedDomains: z.array(z.string().regex(/^[a-z0-9.-]+$/)).max(100),
    search: z.array(z.enum(["brave", "tavily", "wikipedia"])).max(3),
  })
  .strict();
export async function researchConfig() {
  const cfg = researchConfigSchema.parse(await getSetting("research.config", {}));
  const hasTavilyKey = !!(process.env.TAVILY_API_KEY || process.env.TAVILY_API_KEYS);
  if (hasTavilyKey && !cfg.search.includes("tavily")) {
    cfg.search = [...cfg.search, "tavily"].slice(0, 3) as any;
  }
  return cfg;
}
export function normalizeUrl(raw: string): string {
  const u = new URL(raw);
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    (u.port && u.port !== "443")
  )
    throw new Error("UNSAFE_URL");
  u.hash = "";
  for (const k of [...u.searchParams.keys()])
    if (/^(utm_|fbclid$|gclid$)/i.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  return u.toString();
}
export function publicAddress(s: string): boolean {
  try {
    return ipaddr.process(s).range() === "unicast";
  } catch {
    return false;
  }
}
export interface Download {
  url: string;
  type: string;
  text: string;
}
export type Downloader = (
  url: string,
  options: {
    maxBytes: number;
    timeoutMs: number;
    allowedDomains: string[];
    signal?: AbortSignal;
  },
) => Promise<Download>;
// Resolve and validate every DNS answer, then pin the socket to a validated address.
// Redirects re-enter the complete validation path. No environment switch disables this.
export const safeDownload: Downloader = async (raw, options) => {
  const signal = options.signal
    ? AbortSignal.any([options.signal, AbortSignal.timeout(options.timeoutMs)])
    : AbortSignal.timeout(options.timeoutMs);
  let url = normalizeUrl(raw);
  for (let redirects = 0; redirects <= 4; redirects++) {
    signal.throwIfAborted();
    const u = new URL(url);
    const host = u.hostname.replace(/^\[|\]$/g, "");
    if (
      options.allowedDomains.length &&
      !options.allowedDomains.some((d) => host === d || host.endsWith("." + d))
    )
      throw new Error("DOMAIN_NOT_ALLOWED");
    const addresses = await lookup(host, { all: true });
    if (!addresses.length || addresses.some((a) => !publicAddress(a.address)))
      throw new Error("SSRF_BLOCKED");
    const pinned = addresses[0]!;
    const result = await new Promise<{
      status: number;
      location?: string;
      type: string;
      text: string;
    }>((resolve, reject) => {
      const req = httpsRequest(
        u,
        {
          signal,
          agent: false,
          family: pinned.family,
          headers: {
            "User-Agent":
              "TheKnowledgeTales/0.2 (research; evidence collection)",
            Accept: "text/html,application/json,text/plain",
            "Accept-Encoding": "identity",
          },
          lookup: (_h, _o, cb) => cb(null, pinned.address, pinned.family),
        },
        (res) => {
          const type = String(res.headers["content-type"] ?? "");
          const status = res.statusCode ?? 0;
          if (status >= 300 && status < 400) {
            res.resume();
            resolve({ status, location: res.headers.location, type, text: "" });
            return;
          }
          if (
            status !== 200 ||
            !/text\/html|text\/plain|application\/json|application\/xhtml\+xml/i.test(
              type,
            )
          ) {
            res.destroy();
            reject(new Error(`SOURCE_HTTP_${status}_OR_UNSUPPORTED_TYPE`));
            return;
          }
          if (Number(res.headers["content-length"] ?? 0) > options.maxBytes) {
            res.destroy();
            reject(new Error("SOURCE_TOO_LARGE"));
            return;
          }
          const chunks: Buffer[] = [];
          let size = 0;
          res.on("data", (b: Buffer) => {
            size += b.length;
            if (size > options.maxBytes) {
              res.destroy(new Error("SOURCE_TOO_LARGE"));
              return;
            }
            chunks.push(b);
          });
          res.on("end", () =>
            resolve({
              status,
              type,
              text: Buffer.concat(chunks).toString("utf8"),
            }),
          );
          res.on("error", reject);
        },
      );
      req.on("error", reject);
      req.end();
    });
    if (result.status >= 300 && result.status < 400) {
      if (!result.location) throw new Error("INVALID_REDIRECT");
      url = normalizeUrl(new URL(result.location, url).href);
      continue;
    }
    return { url, type: result.type, text: result.text };
  }
  throw new Error("REDIRECT_LIMIT");
};
export function extractDocument(d: Download) {
  const $ = load(d.text);
  $(
    "script,style,noscript,nav,footer,header,form,iframe,svg,[hidden]",
  ).remove();
  const title =
    $('meta[property="og:title"]').attr("content") ||
    $("title").text().trim() ||
    new URL(d.url).hostname;
  const publisher =
    $('meta[property="og:site_name"]').attr("content") ||
    new URL(d.url).hostname;
  const publishedAt =
    $(
      'meta[property="article:published_time"],meta[name="date"],meta[name="DC.date.issued"]',
    )
      .first()
      .attr("content") ||
    $("time[datetime]").first().attr("datetime") ||
    null;
  const root = $("article").first().length
    ? $("article").first()
    : $("main").first().length
      ? $("main").first()
      : $("body");
  const content = (d.type.includes("text/plain") ? d.text : root.text())
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60000);
  if (content.length < 80) throw new Error("SOURCE_EMPTY");
  return {
    url: d.url,
    title: title.slice(0, 500),
    publisher: publisher.slice(0, 300),
    publishedAt,
    content,
    contentHash: digest(content),
  };
}
export function sourceType(host: string): string {
  const h = host.replace(/^www\./, "");
  if (h === "wikipedia.org" || h.endsWith(".wikipedia.org"))
    return "encyclopedia";
  if (h.endsWith(".gov") || h.endsWith(".gov.uk")) return "government";
  if (h.endsWith(".edu") || h.endsWith(".ac.uk")) return "university";
  if (/(^|\.)(si.edu|britishmuseum.org|metmuseum.org)$/.test(h))
    return "museum";
  if (/(^|\.)(esa.int|cern.ch|science.nasa.gov)$/.test(h))
    return "scientific";
  if (
    /(^|\.)(reuters\.com|apnews\.com|bbc\.com|bbc\.co\.uk|cnbc\.com|bloomberg\.com|ft\.com|wsj\.com|economist\.com|forbes\.com|fortune\.com|techcrunch\.com|arstechnica\.com|theverge\.com|wired\.com|technologyreview\.com|venturebeat\.com|coindesk\.com|cointelegraph\.com|entrepreneur\.com|inc\.com|hbr\.org|nature\.com|science\.org|ieee\.org|acm\.org|arxiv\.org|github\.com|openai\.com|anthropic\.com|deepmind\.google|blog\.google|microsoft\.com|aws\.amazon\.com|nvidia\.com|dev\.to|news\.ycombinator\.com)$/.test(
      h,
    )
  )
    return "publication";
  return "web";
}
export async function retrieveSource(
  productionId: string,
  raw: string,
  signal?: AbortSignal,
  download: Downloader = safeDownload,
) {
  const cfg = await researchConfig();
  const url = normalizeUrl(raw);
  const cache = await queryOne(
    "SELECT * FROM source_cache WHERE url=$1 AND expires_at>now()",
    [url],
  );
  let doc;
  if (cache)
    doc = {
      url: cache.final_url,
      title: cache.title,
      publisher: cache.publisher,
      publishedAt: cache.published_at,
      content: cache.content,
      contentHash: cache.content_hash,
    };
  else {
    doc = extractDocument(await download(url, { ...cfg, signal }));
    await query(
      `INSERT INTO source_cache(url,final_url,content_hash,title,publisher,published_at,content,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,now()+$8*interval '1 hour') ON CONFLICT(url) DO UPDATE SET final_url=excluded.final_url,content_hash=excluded.content_hash,title=excluded.title,publisher=excluded.publisher,published_at=excluded.published_at,content=excluded.content,fetched_at=now(),expires_at=excluded.expires_at`,
      [
        url,
        doc.url,
        doc.contentHash,
        doc.title,
        doc.publisher,
        doc.publishedAt,
        doc.content,
        cfg.cacheHours,
      ],
    );
  }
  // Identical syndicated content is one source, even across different domains.
  const duplicate = await queryOne(
    "SELECT * FROM research_sources WHERE production_id=$1 AND content_hash=$2",
    [productionId, doc.contentHash],
  );
  if (duplicate) return duplicate;
  const domain = new URL(doc.url).hostname;
  return queryOne(
    `INSERT INTO research_sources(production_id,url,domain,title,publisher,source_type,content_hash,excerpt,content,published_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(production_id,url) DO UPDATE SET content_hash=excluded.content_hash,excerpt=excluded.excerpt,content=excluded.content,published_at=excluded.published_at,fetched_at=now() RETURNING *`,
    [
      productionId,
      doc.url,
      domain,
      doc.title,
      doc.publisher,
      sourceType(domain),
      doc.contentHash,
      doc.content.slice(0, 6000),
      doc.content,
      doc.publishedAt,
    ],
  );
}
export interface SearchAdapter {
  id: string;
  search(q: string, signal?: AbortSignal): Promise<string[]>;
}
export function searchAdapters(): SearchAdapter[] {
  return [
    {
      id: "brave",
      async search(q, signal) {
        const key = process.env.BRAVE_SEARCH_API_KEY;
        if (!key) return [];
        const r = await fetch(
          `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(q)}&count=8`,
          {
            headers: { "X-Subscription-Token": key },
            signal: signal
              ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
              : AbortSignal.timeout(15000),
            redirect: "error",
          },
        );
        if (!r.ok) throw new Error("SEARCH_FAILED");
        const d: any = await r.json();
        return d.web?.results?.map((r: any) => r.url) ?? [];
      },
    },
    {
      id: "tavily",
      async search(q, signal) {
        const rawKey =
          process.env.TAVILY_API_KEY || process.env.TAVILY_API_KEYS || "";
        const key = rawKey.split(/[,;\s]+/)[0]?.trim();
        if (!key) return [];
        const r = await fetch("https://api.tavily.com/search", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            api_key: key,
            query: q,
            max_results: 8,
            include_answer: false,
            include_raw_content: false,
          }),
          signal: signal
            ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
            : AbortSignal.timeout(15000),
          redirect: "error",
        });
        if (!r.ok) throw new Error("SEARCH_FAILED");
        const d: any = await r.json();
        return d.results?.map((r: any) => r.url) ?? [];
      },
    },
    {
      id: "wikipedia",
      async search(q, signal) {
        const d = await safeDownload(
          `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(q)}&limit=3&format=json`,
          {
            maxBytes: 200000,
            timeoutMs: 15000,
            allowedDomains: ["en.wikipedia.org"],
            signal,
          },
        );
        return JSON.parse(d.text)[3] ?? [];
      },
    },
  ];
}
export async function collectSources(
  productionId: string,
  title: string,
  urls: string[],
  signal?: AbortSignal,
) {
  const cfg = await researchConfig();
  const candidates = [...urls];
  const errors: { url: string; code: string }[] = [];
  for (const adapter of searchAdapters().filter((a) =>
    cfg.search.includes(a.id as any),
  )) {
    try {
      candidates.push(...(await adapter.search(title, signal)));
    } catch {
      errors.push({ url: adapter.id, code: "SEARCH_FAILED" });
    }
  }
  const normalized = [
    ...new Set(
      candidates.flatMap((u) => {
        try {
          return [normalizeUrl(u)];
        } catch {
          return [];
        }
      }),
    ),
  ];
  normalized.sort(
    (a, b) =>
      Number(sourceType(new URL(a).hostname) === "web") -
      Number(sourceType(new URL(b).hostname) === "web"),
  );
  const sources: any[] = [];
  for (const url of normalized.slice(0, cfg.maxSources * 3)) {
    signal?.throwIfAborted();
    if (sources.length >= cfg.maxSources) break;
    try {
      const s = await retrieveSource(productionId, url, signal);
      if (s && !sources.some((x) => x.id === s.id)) sources.push(s);
    } catch (e) {
      const code = (e as Error).message;
      errors.push({
        url,
        code: /^(SSRF_BLOCKED|SOURCE_HTTP_\d+_OR_UNSUPPORTED_TYPE|SOURCE_TOO_LARGE|SOURCE_EMPTY|DOMAIN_NOT_ALLOWED|REDIRECT_LIMIT)$/.test(
          code,
        )
          ? code
          : "FETCH_FAILED",
      });
    }
  }
  return { sources, errors };
}

import type { Model, ProviderId } from "./config.js";
import { deployment } from "./config.js";

export class ProviderError extends Error {
  constructor(
    readonly code: string,
    readonly retryable = false,
    readonly retryAfterMs = 0,
  ) {
    super(code);
  }
}
export interface ProviderResponse {
  text: string;
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
}
export interface AdapterRequest {
  model: Model;
  system: string;
  input: string;
  schema: unknown;
  signal: AbortSignal;
}
export interface Adapter {
  generate(r: AdapterRequest): Promise<ProviderResponse>;
  models(signal: AbortSignal): Promise<string[]>;
}

async function jsonFetch(url: string, init: RequestInit): Promise<any> {
  const res = await fetch(url, { ...init, redirect: "error" });
  if (!res.ok) {
    await res.body?.cancel();
    const h = res.headers.get("retry-after");
    const delay = h
      ? /^\d+(\.\d+)?$/.test(h)
        ? Number(h) * 1000
        : Math.max(0, Date.parse(h) - Date.now())
      : 0;
    throw new ProviderError(
      `HTTP_${res.status}`,
      res.status === 429 || res.status >= 500,
      Number.isFinite(delay) ? delay : 0,
    );
  }
  // Bound response size even for a misconfigured local endpoint.
  const reader = res.body!.getReader();
  let size = 0;
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 4_000_000) {
      await reader.cancel();
      throw new ProviderError("RESPONSE_TOO_LARGE");
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new ProviderError("INVALID_PROVIDER_JSON");
  }
}
function headers(id: ProviderId) {
  const { key } = deployment(id);
  return {
    "Content-Type": "application/json",
    ...(id === "gemini"
      ? { "x-goog-api-key": key }
      : id === "anthropic"
        ? { "x-api-key": key, "anthropic-version": "2023-06-01" }
        : key
          ? {
              Authorization: `Bearer ${key}`,
              ...(id === "openrouter"
                ? {
                    "HTTP-Referer": "http://127.0.0.1:3410",
                    "X-Title": "The Knowledge Tales",
                  }
                : {}),
            }
          : {}),
  };
}
function tokens(v: unknown): number | undefined {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : undefined;
}
function anthropicSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(anthropicSchema);
  if (!value || typeof value !== "object") return value;
  // Native grammar is a subset; the original local schema enforces all constraints.
  const unsupported = new Set([
    "$schema",
    "minimum",
    "maximum",
    "exclusiveMinimum",
    "exclusiveMaximum",
    "multipleOf",
    "minLength",
    "maxLength",
    "pattern",
    "format",
    "minItems",
    "maxItems",
    "uniqueItems",
  ]);
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !unsupported.has(key))
      .map(([key, v]) => [key, anthropicSchema(v)]),
  );
}
export function createAdapter(id: ProviderId): Adapter {
  return {
    async models(signal) {
      const d = await jsonFetch(`${deployment(id).base}/models`, {
        headers: headers(id),
        signal,
      });
      return (
        (id === "gemini" ? d.models : d.data)?.map((m: any) =>
          String(m.id ?? m.name).replace(/^models\//, ""),
        ) ?? []
      );
    },
    async generate(r) {
      const { base } = deployment(id);
      const m = r.model;
      let path = "/chat/completions";
      let body: Record<string, unknown>;
      if (id === "gemini") {
        path = `/models/${encodeURIComponent(m.model.replace(/^models\//, ""))}:generateContent`;
        body = {
          systemInstruction: { parts: [{ text: r.system }] },
          contents: [{ role: "user", parts: [{ text: r.input }] }],
          generationConfig: {
            maxOutputTokens: m.maxOutputTokens,
            ...(m.jsonMode === "prompt"
              ? {}
              : { responseMimeType: "application/json" }),
            ...(m.jsonMode === "json_schema"
              ? { responseJsonSchema: r.schema }
              : {}),
          },
        };
      } else if (id === "anthropic") {
        path = "/messages";
        body = {
          model: m.model,
          max_tokens: m.maxOutputTokens,
          system: r.system,
          messages: [{ role: "user", content: r.input }],
          ...(m.jsonMode === "json_schema"
            ? {
                output_config: {
                  format: {
                    type: "json_schema",
                    schema: anthropicSchema(r.schema),
                  },
                },
              }
            : {}),
        };
      } else {
        body = {
          model: m.model,
          messages: [
            { role: "system", content: r.system },
            { role: "user", content: r.input },
          ],
          [m.tokenParameter]: m.maxOutputTokens,
        };
        if (m.jsonMode === "json_object")
          body.response_format = { type: "json_object" };
        if (m.jsonMode === "json_schema")
          body.response_format = {
            type: "json_schema",
            json_schema: { name: "result", strict: true, schema: r.schema },
          };
        // Do not permit OpenRouter to silently route to another model/provider.
        if (id === "openrouter")
          body.provider = { allow_fallbacks: false, require_parameters: true };
      }
      const d = await jsonFetch(base + path, {
        method: "POST",
        headers: headers(id),
        body: JSON.stringify(body),
        signal: r.signal,
      });
      if (id === "gemini")
        return {
          text:
            d.candidates?.[0]?.content?.parts
              ?.filter((p: any) => !p.thought)
              .map((p: any) => p.text ?? "")
              .join("") ?? "",
          inputTokens: tokens(d.usageMetadata?.promptTokenCount),
          outputTokens:
            d.usageMetadata?.candidatesTokenCount === undefined &&
            d.usageMetadata?.thoughtsTokenCount === undefined
              ? undefined
              : tokens(
                  (d.usageMetadata?.candidatesTokenCount ?? 0) +
                    (d.usageMetadata?.thoughtsTokenCount ?? 0),
                ),
        };
      if (id === "anthropic")
        return {
          text:
            d.content
              ?.filter((p: any) => p.type === "text")
              .map((p: any) => p.text)
              .join("") ?? "",
          inputTokens: tokens(d.usage?.input_tokens),
          outputTokens: tokens(d.usage?.output_tokens),
        };
      return {
        text: d.choices?.[0]?.message?.content ?? "",
        inputTokens: tokens(d.usage?.prompt_tokens),
        outputTokens: tokens(d.usage?.completion_tokens),
        costUsd:
          typeof d.usage?.cost === "number" &&
          Number.isFinite(d.usage.cost) &&
          d.usage.cost >= 0
            ? d.usage.cost
            : undefined,
      };
    },
  };
}

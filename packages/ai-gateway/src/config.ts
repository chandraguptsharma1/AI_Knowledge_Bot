import { z } from "zod";
import { getSetting, loadEnv } from "@tkt/database";

export const PROVIDERS = [
  "gemini",
  "openai",
  "deepseek",
  "anthropic",
  "openrouter",
  "groq",
  "local",
] as const;
export const providerSchema = z
  .object({
    id: z.enum(PROVIDERS),
    enabled: z.boolean(),
    // Endpoints and secret names are deployment-owned, never accepted from the browser.
  })
  .strict();
export const modelSchema = z
  .object({
    key: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
    provider: z.enum(PROVIDERS),
    model: z.string().min(1).max(200),
    inputUsdPerMillion: z.number().finite().nonnegative(),
    outputUsdPerMillion: z.number().finite().nonnegative(),
    maxInputTokens: z.number().int().positive().max(1000000),
    maxOutputTokens: z.number().int().positive().max(100000),
    jsonMode: z.enum(["prompt", "json_object", "json_schema"]),
    tokenParameter: z
      .enum(["max_tokens", "max_completion_tokens"])
      .default("max_tokens"),
    // Explicit charge ceiling, including reasoning/caching/provider overhead, supplied by operator.
    maxRequestUsd: z.number().finite().nonnegative(),
  })
  .strict();
export const assignmentSchema = z
  .object({
    model: z.string(),
    fallbacks: z.array(z.string()).max(5).default([]),
    allowedProviders: z.array(z.enum(PROVIDERS)).min(1),
  })
  .strict();
export const configSchema = z
  .object({
    paused: z.boolean(),
    providers: z.array(providerSchema).max(10),
    models: z.array(modelSchema).max(100),
    assignments: z.record(assignmentSchema),
    dailyUsd: z.number().finite().nonnegative(),
    monthlyUsd: z.number().finite().nonnegative(),
    productionUsd: z.number().finite().nonnegative(),
    retries: z.number().int().min(0).max(3),
    timeoutMs: z.number().int().min(100).max(120000),
    cacheHours: z.number().min(0).max(8760),
    circuitFailures: z.number().int().min(1).max(20),
    circuitCooldownMs: z.number().int().min(100).max(3600000),
  })
  .strict()
  .superRefine((c, ctx) => {
    if (
      new Set(c.models.map((m) => m.key)).size !== c.models.length ||
      new Set(c.providers.map((p) => p.id)).size !== c.providers.length
    )
      ctx.addIssue({ code: "custom", message: "Duplicate registry keys" });
    for (const a of Object.values(c.assignments))
      for (const key of [a.model, ...a.fallbacks]) {
        const m = c.models.find((m) => m.key === key);
        if (!m || !a.allowedProviders.includes(m.provider))
          ctx.addIssue({
            code: "custom",
            message: `Invalid or forbidden assignment ${key}`,
          });
      }
  });
export type AIConfig = z.infer<typeof configSchema>;
export type Model = z.infer<typeof modelSchema>;
export type ProviderId = (typeof PROVIDERS)[number];
export const defaults: AIConfig = {
  paused: false,
  providers: [],
  models: [],
  assignments: {},
  dailyUsd: 2,
  monthlyUsd: 20,
  productionUsd: 1,
  retries: 1,
  timeoutMs: 60000,
  cacheHours: 168,
  circuitFailures: 3,
  circuitCooldownMs: 60000,
};
export async function getAIConfig(): Promise<AIConfig> {
  return configSchema.parse(await getSetting("ai.config", defaults));
}
const endpoints: Record<ProviderId, string> = {
  gemini: "https://generativelanguage.googleapis.com/v1beta",
  openai: "https://api.openai.com/v1",
  deepseek: "https://api.deepseek.com",
  anthropic: "https://api.anthropic.com/v1",
  openrouter: "https://openrouter.ai/api/v1",
  groq: "https://api.groq.com/openai/v1",
  local: "",
};
export function deployment(id: ProviderId) {
  loadEnv();
  const prefix = `AI_${id.toUpperCase()}`;
  const base = process.env[`${prefix}_BASE_URL`] || endpoints[id];
  const rawKey =
    process.env[`${prefix}_API_KEY`] ||
    process.env[`${prefix}_API_KEYS`] ||
    process.env[`${id.toUpperCase()}_API_KEY`] ||
    process.env[`${id.toUpperCase()}_API_KEYS`] ||
    "";
  const key = rawKey.split(/[,;\s]+/)[0]?.trim() || "";
  if (base) {
    const u = new URL(base);
    if (
      u.username ||
      u.password ||
      u.search ||
      u.hash ||
      (id !== "local" && u.protocol !== "https:") ||
      !["http:", "https:"].includes(u.protocol)
    )
      throw new Error("Invalid provider deployment endpoint");
  }
  return {
    base: base.replace(/\/$/, ""),
    key,
    configured: !!base && (id === "local" || !!key),
  };
}

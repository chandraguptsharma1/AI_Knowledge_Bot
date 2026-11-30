import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  AIGateway,
  defaults,
  configSchema,
  type AIConfig,
  type Model,
  type Adapter,
} from "@tkt/ai-gateway";
import {
  closePool,
  getSetting,
  migrate,
  query,
  setSetting,
  createProduction,
} from "@tkt/database";

const model: Model = {
  key: "test-small",
  provider: "local",
  model: "test-small",
  inputUsdPerMillion: 0,
  outputUsdPerMillion: 0,
  maxInputTokens: 100000,
  maxOutputTokens: 1000,
  jsonMode: "json_object",
  tokenParameter: "max_tokens",
  maxRequestUsd: 0.01,
};
const config: AIConfig = {
  ...defaults,
  providers: [{ id: "local", enabled: true }],
  models: [model],
  assignments: {
    default: { model: model.key, fallbacks: [], allowedProviders: ["local"] },
  },
  retries: 0,
  dailyUsd: 100,
  monthlyUsd: 100,
  productionUsd: 1,
};
const schema = z.object({ answer: z.string() }).strict();
const request = {
  botId: "test-gateway",
  promptVersion: "test-v1",
  instruction: "Return an answer.",
  input: { question: "test" },
  schema,
};
let saved: any;
let server: Server;
let count = 0;
let mode = "ok";
let oldLocal: string | undefined;
let oldKey: string | undefined;
beforeAll(async () => {
  await migrate(() => {});
  saved = await getSetting("ai.config", defaults);
  oldLocal = process.env.AI_LOCAL_BASE_URL;
  oldKey = process.env.AI_OPENAI_API_KEY;
  server = createServer(async (req, res) => {
    if (req.method === "GET") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ data: [{ id: "test-small" }] }));
      return;
    }
    count++;
    for await (const _ of req) {
    }
    res.setHeader("Content-Type", "application/json");
    if (mode === "rate") {
      res.writeHead(429, { "Retry-After": "60" });
      res.end("{}");
      return;
    }
    if (mode === "failure") {
      res.writeHead(503);
      res.end("{}");
      return;
    }
    if (mode === "timeout") {
      setTimeout(() => res.end("{}"), 300);
      return;
    }
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              content:
                mode === "bad" ? "{}" : JSON.stringify({ answer: "fixture" }),
            },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      }),
    );
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  process.env.AI_LOCAL_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
beforeEach(async () => {
  count = 0;
  mode = "ok";
  await query("DELETE FROM ai_requests WHERE bot_id='test-gateway'");
  await query(
    "DELETE FROM ai_cache WHERE provider IN ('local','openai','deepseek')",
  );
  await query(
    "DELETE FROM ai_provider_health WHERE provider IN ('local','openai','deepseek')",
  );
  await setSetting("ai.config", config, "test");
});
afterAll(async () => {
  await setSetting("ai.config", saved, "test");
  await query("DELETE FROM ai_requests WHERE bot_id='test-gateway'");
  await query("DELETE FROM productions WHERE title LIKE 'TEST: gateway%'");
  await query("DELETE FROM ai_cache WHERE provider='local'");
  await query(
    "DELETE FROM ai_provider_health WHERE provider IN ('local','openai','deepseek')",
  );
  if (oldLocal === undefined) delete process.env.AI_LOCAL_BASE_URL;
  else process.env.AI_LOCAL_BASE_URL = oldLocal;
  if (oldKey === undefined) delete process.env.AI_OPENAI_API_KEY;
  else process.env.AI_OPENAI_API_KEY = oldKey;
  server.closeAllConnections();
  await new Promise<void>((ok) => server.close(() => ok()));
  await closePool();
});
describe("persistent AI gateway", () => {
  it("validates registry and rejects secrets or unknown model assignments", () => {
    expect(() => configSchema.parse({ ...config, apiKey: "secret" })).toThrow();
    expect(() =>
      configSchema.parse({
        ...config,
        assignments: {
          default: {
            model: "missing",
            fallbacks: [],
            allowedProviders: ["local"],
          },
        },
      }),
    ).toThrow();
  });
  it("preserves a blocked result when credentials are missing", async () => {
    delete process.env.AI_OPENAI_API_KEY;
    await setSetting(
      "ai.config",
      {
        ...config,
        providers: [{ id: "openai", enabled: true }],
        models: [{ ...model, provider: "openai" }],
        assignments: {
          default: {
            model: model.key,
            fallbacks: [],
            allowedProviders: ["openai"],
          },
        },
      },
      "test",
    );
    await expect(new AIGateway().generate(request)).rejects.toThrow(
      "NO_CONFIGURED_PROVIDER",
    );
    expect(count).toBe(0);
  });
  it("uses a real HTTP adapter and reuses persisted cache across instances", async () => {
    expect(await new AIGateway().generate(request)).toEqual({
      answer: "fixture",
    });
    expect(await new AIGateway().generate(request)).toEqual({
      answer: "fixture",
    });
    expect(count).toBe(1);
    expect(
      (
        await query(
          "SELECT status FROM ai_requests WHERE bot_id='test-gateway' ORDER BY created_at",
        )
      ).map((r) => r.status),
    ).toEqual(["success", "cached"]);
  });
  it("rejects invalid structured output and does not cache it", async () => {
    mode = "bad";
    await expect(new AIGateway().generate(request)).rejects.toThrow(
      "SCHEMA_INVALID",
    );
    expect(
      await query("SELECT * FROM ai_cache WHERE provider='local'"),
    ).toHaveLength(0);
  });
  it("records rate limits and refuses calls while provider is cooling down", async () => {
    mode = "rate";
    await expect(new AIGateway().generate(request)).rejects.toThrow("HTTP_429");
    await expect(new AIGateway().generate(request)).rejects.toThrow(
      "PROVIDER_COOLDOWN",
    );
    expect(count).toBe(1);
  });
  it("opens the persistent circuit on repeated provider failures", async () => {
    mode = "failure";
    await setSetting("ai.config", { ...config, circuitFailures: 1 }, "test");
    await expect(new AIGateway().generate(request)).rejects.toThrow("HTTP_503");
    await expect(new AIGateway().generate(request)).rejects.toThrow(
      "PROVIDER_COOLDOWN",
    );
    expect(count).toBe(1);
  });
  it("applies request timeout", async () => {
    mode = "timeout";
    await setSetting("ai.config", { ...config, timeoutMs: 100 }, "test");
    await expect(new AIGateway().generate(request)).rejects.toThrow(
      "REQUEST_FAILED",
    );
  });
  it("enforces daily and monthly budget limits before making requests", async () => {
    for (const limits of [{ dailyUsd: 0 }, { monthlyUsd: 0 }]) {
      await setSetting("ai.config", { ...config, ...limits }, "test");
      await expect(new AIGateway().generate(request)).rejects.toThrow(
        "BUDGET_LIMIT",
      );
    }
    expect(count).toBe(0);
  });
  it("serializes concurrent reservations to enforce production budgets", async () => {
    const p = await createProduction(
      { title: "TEST: gateway parallel" },
      "test",
    );
    await setSetting("ai.config", { ...config, productionUsd: 0.01 }, "test");
    const results = await Promise.allSettled(
      [1, 2, 3].map((n) =>
        new AIGateway().generate({
          ...request,
          productionId: p.id,
          input: { n },
        }),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(count).toBe(1);
  });
  it("falls back only to explicitly permitted models with equal or lower prices", async () => {
    const fallback = {
      ...model,
      key: "fallback",
      model: "fallback",
      provider: "openai" as const,
    };
    process.env.AI_OPENAI_API_KEY = "test-not-a-real-key";
    await setSetting(
      "ai.config",
      {
        ...config,
        providers: [...config.providers, { id: "openai", enabled: true }],
        models: [model, fallback],
        assignments: {
          default: {
            model: model.key,
            fallbacks: [fallback.key],
            allowedProviders: ["local", "openai"],
          },
        },
      },
      "test",
    );
    const seen: string[] = [];
    const factory = (id: string): Adapter => ({
      models: async () => [],
      generate: async () => {
        seen.push(id);
        if (id === "local") throw new Error("fixture failure");
        return {
          text: '{"answer":"fallback"}',
          inputTokens: 1,
          outputTokens: 1,
        };
      },
    });
    expect(await new AIGateway(factory).generate(request)).toEqual({
      answer: "fallback",
    });
    expect(seen).toEqual(["local", "openai"]);
    await query("DELETE FROM ai_cache WHERE provider='openai'");
    seen.length = 0;
    await setSetting(
      "ai.config",
      {
        ...config,
        providers: [...config.providers, { id: "openai", enabled: true }],
        models: [model, { ...fallback, maxRequestUsd: 1 }],
        assignments: {
          default: {
            model: model.key,
            fallbacks: [fallback.key],
            allowedProviders: ["local", "openai"],
          },
        },
      },
      "test",
    );
    await expect(new AIGateway(factory).generate(request)).rejects.toThrow();
    expect(seen).toEqual(["local"]);
  });
});

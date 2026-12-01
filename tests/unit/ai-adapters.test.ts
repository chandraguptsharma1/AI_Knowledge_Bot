import { afterEach, describe, expect, it, vi } from "vitest";
import { createAdapter, type Model, type ProviderId } from "@tkt/ai-gateway";
const model: Model = {
  key: "fixture",
  model: "configured-model",
  provider: "local",
  inputUsdPerMillion: 0,
  outputUsdPerMillion: 0,
  maxInputTokens: 10000,
  maxOutputTokens: 500,
  maxRequestUsd: 0,
  jsonMode: "json_schema",
  tokenParameter: "max_completion_tokens",
};
afterEach(() => vi.unstubAllGlobals());
describe("provider wire contracts (mock HTTP only)", () => {
  it.each(["openai", "deepseek", "openrouter", "groq", "local"] as ProviderId[])(
    "serializes the configured chat contract for %s",
    async (id) => {
      const fn = vi.fn(async (_url: any, init: any) => {
        const body = JSON.parse(init.body);
        expect(body.model).toBe("configured-model");
        expect(body.max_completion_tokens).toBe(500);
        expect(body.response_format.type).toBe("json_schema");
        expect(body.tools).toBeUndefined();
        if (id === "openrouter")
          expect(body.provider.allow_fallbacks).toBe(false);
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"ok":true}' } }],
            usage: { prompt_tokens: 12, completion_tokens: 4 },
          }),
          { headers: { "Content-Type": "application/json" } },
        );
      });
      vi.stubGlobal("fetch", fn);
      const result = await createAdapter(id).generate({
        model: { ...model, provider: id },
        system: "JSON only",
        input: "{}",
        schema: { type: "object" },
        signal: AbortSignal.timeout(1000),
      });
      expect(result).toMatchObject({
        text: '{"ok":true}',
        inputTokens: 12,
        outputTokens: 4,
      });
      expect(fn).toHaveBeenCalledOnce();
    },
  );
  it("uses Gemini contents and generationConfig and includes thought token usage", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: any, init: any) => {
        expect(String(url)).toContain(
          "/models/configured-model:generateContent",
        );
        const body = JSON.parse(init.body);
        expect(body.systemInstruction.parts[0].text).toBe("JSON only");
        expect(body.generationConfig.responseJsonSchema).toEqual({
          type: "object",
        });
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    { text: "secret reasoning", thought: true },
                    { text: '{"ok":true}' },
                  ],
                },
              },
            ],
            usageMetadata: {
              promptTokenCount: 8,
              candidatesTokenCount: 4,
              thoughtsTokenCount: 2,
            },
          }),
        );
      }),
    );
    expect(
      await createAdapter("gemini").generate({
        model,
        system: "JSON only",
        input: "{}",
        schema: { type: "object" },
        signal: AbortSignal.timeout(1000),
      }),
    ).toEqual({ text: '{"ok":true}', inputTokens: 8, outputTokens: 6 });
  });
  it("uses Anthropic Messages with structured output and usage", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: any, init: any) => {
        expect(String(url)).toContain("/messages");
        const body = JSON.parse(init.body);
        expect(body.max_tokens).toBe(500);
        expect(body.output_config.format).toMatchObject({
          type: "json_schema",
          schema: { type: "object" },
        });
        expect(
          body.output_config.format.schema.properties.count.minimum,
        ).toBeUndefined();
        return new Response(
          JSON.stringify({
            content: [{ type: "text", text: '{"ok":true}' }],
            usage: { input_tokens: 8, output_tokens: 4 },
          }),
        );
      }),
    );
    expect(
      await createAdapter("anthropic").generate({
        model,
        system: "JSON only",
        input: "{}",
        schema: {
          type: "object",
          properties: { count: { type: "integer", minimum: 1 } },
        },
        signal: AbortSignal.timeout(1000),
      }),
    ).toEqual({ text: '{"ok":true}', inputTokens: 8, outputTokens: 4 });
  });
  it("leaves unreported token usage unknown", async () => {
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: "{}" }] } }],
          }),
        ),
    );
    const r = await createAdapter("gemini").generate({
      model,
      system: "JSON only",
      input: "{}",
      schema: {},
      signal: AbortSignal.timeout(1000),
    });
    expect(r.inputTokens).toBeUndefined();
    expect(r.outputTokens).toBeUndefined();
  });
});

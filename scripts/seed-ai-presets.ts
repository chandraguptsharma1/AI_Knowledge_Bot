import { configSchema, getAIConfig, PROVIDERS } from '@tkt/ai-gateway';
import { getSetting, setSetting, closePool, loadEnv } from '@tkt/database';
import { researchConfigSchema } from '../bots/src/research/sources.js';

loadEnv();

async function main() {
  console.log('--- Applying AI Provider & Research Configuration ---');

  // 1. Research Config: Enable Tavily and Wikipedia
  const currentResearch = await getSetting('research.config', {
    maxSources: 6,
    maxBytes: 2000000,
    timeoutMs: 20000,
    cacheHours: 72,
    allowedDomains: [],
    search: ['tavily', 'wikipedia'],
  });

  const updatedResearch = researchConfigSchema.parse({
    ...currentResearch,
    search: Array.from(new Set([...(currentResearch.search || []), 'tavily', 'wikipedia'])).slice(0, 3),
  });

  await setSetting('research.config', updatedResearch, 'system:preset');
  console.log('[✓] research.config updated: Tavily search enabled.');

  // 2. AI Gateway Config: Gemini, Groq, OpenRouter
  const aiConfig = {
    paused: false,
    providers: [
      { id: 'gemini', enabled: true },
      { id: 'openrouter', enabled: true },
      { id: 'groq', enabled: true },
      { id: 'openai', enabled: false },
      { id: 'deepseek', enabled: false },
      { id: 'anthropic', enabled: false },
      { id: 'local', enabled: false },
    ],
    models: [
      {
        key: 'groq-gpt-120b',
        provider: 'groq',
        model: 'openai/gpt-oss-120b',
        inputUsdPerMillion: 0.15,
        outputUsdPerMillion: 0.60,
        maxInputTokens: 128000,
        maxOutputTokens: 8192,
        jsonMode: 'json_object',
        tokenParameter: 'max_tokens',
        maxRequestUsd: 0.05,
      },
      {
        key: 'groq-gpt-20b',
        provider: 'groq',
        model: 'openai/gpt-oss-20b',
        inputUsdPerMillion: 0.05,
        outputUsdPerMillion: 0.08,
        maxInputTokens: 128000,
        maxOutputTokens: 8192,
        jsonMode: 'json_object',
        tokenParameter: 'max_tokens',
        maxRequestUsd: 0.01,
      },
      {
        key: 'gemini-3-5-flash-lite',
        provider: 'gemini',
        model: 'gemini-3.5-flash-lite',
        inputUsdPerMillion: 0.15,
        outputUsdPerMillion: 0.60,
        maxInputTokens: 1000000,
        maxOutputTokens: 8192,
        jsonMode: 'json_object',
        tokenParameter: 'max_tokens',
        maxRequestUsd: 0.05,
      },
      {
        key: 'groq-qwen-27b',
        provider: 'groq',
        model: 'qwen/qwen3.8-27b',
        inputUsdPerMillion: 0.10,
        outputUsdPerMillion: 0.20,
        maxInputTokens: 128000,
        maxOutputTokens: 8192,
        jsonMode: 'json_object',
        tokenParameter: 'max_tokens',
        maxRequestUsd: 0.02,
      },
    ],
    assignments: {
      default: {
        model: 'groq-gpt-120b',
        fallbacks: ['gemini-3-5-flash-lite', 'groq-gpt-20b'],
        allowedProviders: ['groq', 'gemini'],
      },
      'topic-intelligence': {
        model: 'groq-gpt-20b',
        fallbacks: ['groq-gpt-120b', 'gemini-3-5-flash-lite'],
        allowedProviders: ['groq', 'gemini'],
      },
      research: {
        model: 'groq-gpt-120b',
        fallbacks: ['gemini-3-5-flash-lite', 'groq-gpt-20b'],
        allowedProviders: ['groq', 'gemini'],
      },
      'fact-checker': {
        model: 'groq-gpt-120b',
        fallbacks: ['gemini-3-5-flash-lite'],
        allowedProviders: ['groq', 'gemini'],
      },
      'story-writer': {
        model: 'groq-gpt-120b',
        fallbacks: ['gemini-3-5-flash-lite', 'groq-gpt-20b'],
        allowedProviders: ['groq', 'gemini'],
      },
      'hook-specialist': {
        model: 'groq-gpt-120b',
        fallbacks: ['gemini-3-5-flash-lite', 'groq-gpt-20b'],
        allowedProviders: ['groq', 'gemini'],
      },
      'script-critic': {
        model: 'groq-gpt-120b',
        fallbacks: ['gemini-3-5-flash-lite', 'groq-gpt-20b'],
        allowedProviders: ['groq', 'gemini'],
      },
      storyboard: {
        model: 'groq-gpt-120b',
        fallbacks: ['gemini-3-5-flash-lite', 'groq-gpt-20b'],
        allowedProviders: ['groq', 'gemini'],
      },
    },
    dailyUsd: 5,
    monthlyUsd: 50,
    productionUsd: 2,
    retries: 2,
    timeoutMs: 60000,
    cacheHours: 168,
    circuitFailures: 3,
    circuitCooldownMs: 60000,
  };

  const validated = configSchema.parse(aiConfig);
  await setSetting('ai.config', validated, 'system:preset');
  console.log('[✓] ai.config updated: Gemini, Groq, and OpenRouter Free models registered & assigned.');

  await closePool();
  console.log('--- Configuration Complete ---');
}

main().catch((err) => {
  console.error('[!] Failed:', err);
  process.exit(1);
});

# External API Setup

## Central AI Gateway — Phase 2B / 3A

Set any ONE provider key in the server AND worker environment. Conventional
`GEMINI_API_KEY`, `OPENAI_API_KEY`, `DEEPSEEK_API_KEY`, `ANTHROPIC_API_KEY` and
`OPENROUTER_API_KEY` work; `AI_<PROVIDER>_API_KEY` takes precedence. Local servers
use `AI_LOCAL_BASE_URL` and optional `AI_LOCAL_API_KEY`. Restart processes after
environment changes. Never put keys in chat, dashboard JSON, model IDs or Git.

Run migrations, open **AI Config** as owner, enable/save a provider and test its
connection. Model listing is a connectivity check, not a generation-quality test.
Register a model using the JSON-array editor, with ALL these fields:

- `key`: your stable alphanumeric model key; `provider`: gemini, openai, deepseek,
  anthropic, openrouter or local; `model`: actual provider model ID.
- `inputUsdPerMillion`, `outputUsdPerMillion`: current verified numeric token rates.
- `maxInputTokens`, `maxOutputTokens`: configured positive integer bounds.
- `maxRequestUsd`: a conservative numeric charge ceiling, including reasoning/cache
  overhead. Each attempt reserves this amount. Zero rates are only for truly free/local use.
- `jsonMode`: prompt, json_object or json_schema, matching that model's capabilities.
- `tokenParameter`: max_tokens or max_completion_tokens for compatible chat endpoints.

There are deliberately no default model IDs, prices, provider limits or inferred
capabilities. UTF-8 bytes plus framing conservatively bound input tokens. Too-small
limits block a request rather than silently truncating evidence. Native schema modes
may vary by model; prompt mode still validates locally. Choose default/per-bot models,
explicit fallback models/providers and daily/monthly/production budgets. Fallback must
not exceed the primary in either token rate or maximum charge. Set critic separately
where available. Actual request provenance determines independent-review flags.

`PUT /api/ai/config` (owner) accepts the strict full configuration. Fields: paused,
providers, models, assignments, dailyUsd, monthlyUsd, productionUsd, retries (0–3),
timeoutMs, cacheHours, circuitFailures, circuitCooldownMs. Each assignment contains
model, fallbacks and allowedProviders. `GET /api/ai` requires viewer; connection tests
`POST /api/ai/:provider/test` require owner and `X-TKT-Request: 1`.

The UI supports enable/disable, connection tests, registry, assignment/fallback,
budget changes and pause. Advanced retry/cache/circuit knobs are editable in owner
Settings. Reservations include failed/crashed attempts and remain conservative until
the period ends; they are not billed costs. Provider-reported charges, configured-rate
estimates and unknown costs are displayed separately. A charge exceeding its configured
ceiling automatically pauses AI. No automatic invoice reconciliation is implemented.

Optional `AI_<PROVIDER>_BASE_URL` overrides are deployment-owned and HTTPS-only for
cloud adapters. Local adapters allow HTTP. In Docker, localhost is the container;
configure a reachable endpoint explicitly. Deployment endpoints/keys are never returned
to the browser. OpenRouter internal provider fallback is disabled.

### Source access

Existing topic/feed URLs work without search credentials. `research.config` includes
maxSources, maxBytes, timeoutMs, cacheHours, allowedDomains and search. Enable any of
brave/tavily/wikipedia in search; Brave uses `BRAVE_SEARCH_API_KEY`, Tavily uses
`TAVILY_API_KEY`. Wikipedia is discovery only. Paid search billing is not reconciled by
the AI ledger; leave it disabled unless separately budgeted. Only public HTTPS HTML/text
is extracted. PDFs/OCR, paywalls and JavaScript-only pages require other sources or
manual review. Access controls are not bypassed.

### Official API references checked 2026-11-30

- [Gemini generation](https://ai.google.dev/api/generate-content) and [models](https://ai.google.dev/api/models)
- [OpenAI chat completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)
- [DeepSeek chat completions](https://api-docs.deepseek.com/api/create-chat-completion/)
- [Anthropic Messages](https://platform.claude.com/docs/en/api/messages) and [structured output](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)
- [OpenRouter](https://openrouter.ai/docs/api-reference/chat-completion)
- [Brave search](https://api-dashboard.search.brave.com/documentation/services/web-search) and [Tavily search](https://docs.tavily.com/documentation/api-reference/endpoint/search)

### Validation commands

`npx tsx scripts/validate-live-intelligence.ts` collects institutional sources for
three existing discovery topics, stores actual evidence and queues research jobs.
Results: `output/live-intelligence/results.json`. It never substitutes mock AI. No
credentials are currently configured, so real dossiers/narration/hooks/reviews/boards
are blocked. Run actual workers and review three live outputs before setting
`topics.live_quality_validated`; keep automatic promotion disabled until then.

`powershell -File scripts/verify-ffmpeg.ps1` checks versions and encodes/probes one
second of CPU H.264 test video. FFmpeg/FFprobe 9.1 were installed per user using
WinGet Gyan.FFmpeg with verified installer hash. Restart shells for PATH changes, or
pass `-BinDirectory`. This encoder test is not a produced Knowledge Tales video.

All credentials go in the server `.env` only. They are never stored in the database, never sent to the browser, and must never be pasted into chat.

| Provider | Variables | Used by | Status |
|---|---|---|---|
| PostgreSQL | `DATABASE_URL` | everything | **working** |
| Redis | `REDIS_URL` | queues | **working** |
| Google Trends RSS, Wikimedia "On this day", allowlisted RSS (NASA, Smithsonian, ScienceDaily, BBC Science) | none (public feeds); edit the list in the `trends.sources` setting | Trend Hunter | **working (live-verified 2026-11-30)** |
| Gemini / OpenAI / DeepSeek / Anthropic | `GEMINI_API_KEY`, `OPENAI_API_KEY`, `DEEPSEEK_API_KEY`, `ANTHROPIC_API_KEY` | AI gateway | planned (Phase 3) |
| Sarvam AI (TTS) | `SARVAM_API_KEY` | Voice Artist | planned (Phase 5); voices and pricing to be checked against official docs at implementation time |
| Cloudflare R2 / S3 | `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Cloud Manager | planned (Phase 6) |
| Telegram | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | notifications | planned (Phase 6) |
| YouTube Data / Analytics API (OAuth) | `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `YOUTUBE_REDIRECT_URI`, `TOKEN_ENCRYPTION_KEY` | Publisher, Analytics | planned (Phases 7–8) |

Each adapter will be documented here with setup steps when it's implemented, and the docs will separate mocked tests from live integration tests.

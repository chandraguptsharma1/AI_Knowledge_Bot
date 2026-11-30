# External API Setup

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

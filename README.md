# The Knowledge Tales

> **Status (2026-11-30): the first complete animated video has been rendered by the autonomous media workers.**
>
> `npx tsx scripts/produce-demo.ts content/demo/turing-1936.json --sapi` drives the real pipeline through the API:
> Asset Manager → Voice → Timeline → Captions / Sound / Preview → Render → QA / Thumbnails.
> The output is a 48.6 s 1080×1920 MP4 in `output/productions/<code>/v1/`.
>
> Narration currently uses a clearly labelled local development voice, because no Sarvam key is configured; add `SARVAM_API_KEY` to `.env` to use Sarvam.
>
> Render benchmark: `npx tsx scripts/render-benchmark.ts` (see `docs/RENDER_BENCHMARK.md`). The default preset is **Lite** (SVG/2.5D, faster than real time at 1080p). **Standard** (Three.js + GLB on the iGPU) also works. **Cinematic** is not implemented.


### Phase 2B / 3A

Discovery now feeds Research, Fact Verification, Story Writer, Hook Specialist,
Script Critic and Storyboard Director: **eight production bots plus diagnostics**.
Start independent processes with `npm run bots:all` or `npm run bot -- research`.
The Compose app profile defines separate worker containers too.

New dashboard pages: **AI Config** (`/ai`) and **Research Center** (`/research`), with
Script Studio and Storyboard Preview on each production. Owner configuration uses
server environment secrets and explicit model IDs, pricing and spending/fallback
permissions. See [API setup](docs/API_SETUP.md). Missing providers preserve pending
jobs and working discovery. Auto-promotion remains off pending live quality review.
Three real topics have collected sources; their AI outputs remain blocked by missing keys.

Run migrations, `npm run typecheck`, `npm test`, and `npm run test:integration`.
Integration tests create/reset a dedicated PostgreSQL database ending in `_test` and
isolated Redis queues; never put production data in that disposable database. The
database user needs CREATE DATABASE permission initially, or pre-create and set
`TKT_TEST_DATABASE_URL`. Test-suite setup serializes runs with an advisory lock.

Live source check: `npx tsx scripts/validate-live-intelligence.ts`.
FFmpeg check: `powershell -File scripts/verify-ffmpeg.ps1`.
**Video production is not ready:** Sarvam voiceover, animation and rendering remain
unimplemented. Storyboards are declarative plans with engine capabilities marked planned.

An autonomous, local-first studio that will find topics, research and verify them, write stories, narrate them, animate them (lightweight SVG/2.5D and low-poly 3D), render videos, and publish to YouTube. Publishing always needs human approval.

> **Current status: Phase 1 complete; Phase 2 discovery working.** Infrastructure, API and mobile dashboard are tested. 2 of the 20 production bots (Trend Hunter, Topic Intelligence) run against live public feeds; research, writing, rendering and publishing are not built yet. V1 follows a lightweight rendering strategy (SVG/2.5D/low-poly; no GPU or Blender required). See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). See [docs/DEVELOPMENT_PROGRESS.md](docs/DEVELOPMENT_PROGRESS.md) for what is and isn't done.

## Requirements

| Tool | Version tested | Notes |
|---|---|---|
| Node.js | 20.20 | `>=20.10` |
| npm | 10.8 | npm workspaces |
| Docker Desktop | 29.5 / Compose v5 | runs Postgres 16 and Redis 7 |
| Python | 3.12 | not needed yet (asset pipeline, Phase 4) |
| FFmpeg | — | needed from Phase 4 (encoding) |
| Blender | — | optional (asset conversion only) |
| Playwright Chromium | 1.64.1 (dev) | dashboard screenshots: `node scripts/screenshot-dashboard.mjs` |

## Quick start (local development)

```bash
cp .env.example .env            # then set SESSION_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD (>=10 chars)
npm install
npm run infra:up                # Postgres :15432, Redis :16379 (localhost only)
npm run db:migrate

# three terminals:
npm run api                     # API on http://127.0.0.1:4410 (creates the owner account on first start)
npm run bots:all                # supervisor: one process per implemented bot, auto-restart on crash
npm run dashboard               # dashboard on http://localhost:3410 (log in with ADMIN_EMAIL / ADMIN_PASSWORD)
```

To use the dashboard on a phone on the same network, see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#mobile-access).

## Full stack in Docker

```bash
docker compose --profile app up -d --build
```

## Tests

```bash
npm test                        # unit tests (no infrastructure needed)
npm run test:integration        # needs infra:up; spawns real worker processes
npm run typecheck
```

Latest results are in [docs/TEST_REPORT.md](docs/TEST_REPORT.md).

## Repository layout

```text
apps/api            Fastify API: auth, roles, bot control, productions, settings, SSE events
apps/dashboard      Next.js PWA: Dashboard, Pipeline, Bots, Activity, Settings
bots/               One package, one OS process per bot (src/run.ts), supervisor (src/supervisor.ts)
packages/
  shared-types      Production state machine, bot/queue registry, job envelope
  database          pg pool, SQL migration runner, repositories (state transitions, checkpoints, workers)
  queue-sdk         BotWorker framework on BullMQ: checkpoints, retries, DLQ, heartbeats, budgets, control
database/migrations Forward-only SQL migrations (full schema for every phase)
docs/               Architecture, contracts, security, deployment, progress, test report
tests/              unit/ and integration/
```

## Documentation

- [ARCHITECTURE.md](docs/ARCHITECTURE.md): system design and decision log
- [BOT_CONTRACTS.md](docs/BOT_CONTRACTS.md): queue and job contracts for every bot
- [SCENE_SCHEMA.md](docs/SCENE_SCHEMA.md): Scene Description Language (design; Phase 3–4)
- [ASSET_GUIDELINES.md](docs/ASSET_GUIDELINES.md): asset licensing and import rules
- [API_SETUP.md](docs/API_SETUP.md): configuring external providers
- [DEPLOYMENT.md](docs/DEPLOYMENT.md)
- [SECURITY.md](docs/SECURITY.md)
- [TEST_REPORT.md](docs/TEST_REPORT.md)
- [DEVELOPMENT_PROGRESS.md](docs/DEVELOPMENT_PROGRESS.md): milestones and task list

Normal production never needs Codex, Claude Code or any other coding agent. Everything runs as permanent workers, scheduled jobs and deterministic engines.

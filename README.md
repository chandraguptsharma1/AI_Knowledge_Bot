# The Knowledge Tales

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

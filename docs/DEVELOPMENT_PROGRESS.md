# Development Progress & Task List

## Phase 2B / 3A update — 2026-11-30

Implemented: central gateway with six provider adapters; validated provider/model
registry, explicit assignments/fallbacks, circuits, rate limits, timeouts, retries,
JSON validation, prompt/version cache, spending reservations, usage/cost basis and
audit. Added research collection/cache, evidence-linked dossiers, verification gates,
versioned narration, hooks, bounded critique, declarative storyboards, dashboard AI
management and production research/script/storyboard views.

**Eight production worker implementations plus diagnostics** now exist. All six new
workers ran as actual independent Node processes: three concurrent fixture productions,
two-revision limit, checkpoint replay, killed/restarted research and manual editing.
Local checkpoint `2f4d9ac` preserves the infrastructure/discovery baseline. Nothing pushed.

Actual source collection for three existing real topics:

- Alan Turing: two retrieved pages, including King's College Cambridge's Turing archive.
- Flying Scotsman: one National Heritage Memorial Fund page; National Archives URL 410.
- Sylacauga meteorite: one NASA Science page; Alabama museum URLs 405, interactive
  specimen page insufficient static text.

Source text/metadata/hashes persist in PostgreSQL; `output/live-intelligence/results.json`
records source IDs and outcomes. These are collection examples, not verified dossiers.
No AI credentials are configured; no live provider generation passed and no real scripts,
hooks, reviews or storyboards were generated. Three jobs remain pending/retryable.
No live AI charge is recorded. Fixtures do not count as live production success.

FFmpeg/FFprobe 9.1 installed through WinGet Gyan; actual versions and one-second
libx264 encode/probe passed (160×90 H.264, 1.000 s). Blender/GPU remain optional.

Remaining gates: configure a provider with verified pricing/capabilities, review live
outputs for three topics, collect independent primary evidence for critical claims,
and retain auto-promotion off until quality approval. Different domains/content hashes
are independence heuristics, not proof of separate reporting. Literal evidence gates
send paraphrased or uncertain claims to manual review. PDF/OCR, inaccessible sources,
paid-search accounting and invoice/price reconciliation remain limitations.

Sarvam integration has approved narration-segment contracts and estimated pacing to
build on. Voice/audio timing, timeline, animation and rendering are not implemented or
tested. All visual engine capabilities remain planned; schema-valid boards are explicitly
not render-ready. The historical roadmap below records earlier milestones.

Legend: ✅ done and verified · 🟡 partial · ⬜ not started. "Verified" means it ran against real infrastructure, not just compiled.

_Last updated: 2026-11-30 (V1 lightweight strategy and Phase 2 discovery)_

## Environment inspection (2026-11-30)

| Item | Result |
|---|---|
| OS | Windows 11 Pro 10.0.26300 |
| CPU / RAM | Intel i7-14700K / 31.7 GB |
| GPU | Intel UHD Graphics (integrated only, **no discrete GPU**) |
| Node / npm | 20.20.2 / 10.8.2 |
| Python | 3.12.7 |
| Docker | 29.5.2, Compose v5.1.3 (daemon running) |
| Git | 2.54 |
| FFmpeg / FFprobe | **missing**: needed in Phase 4–5 (plan: install system FFmpeg or use Remotion's bundled binaries) |
| Blender | **missing**: needed for asset conversion (Phase 4); optional if glTF Transform covers the formats in use |
| pnpm | missing (npm workspaces used instead) |

## Phase 1: Foundation ✅

- ✅ Inspect environment
- ✅ Repository initialised (git), npm workspaces, TypeScript strict
- ✅ Docker Compose: Postgres 16 and Redis 7 (AOF, noeviction), localhost-only ports
- ✅ Full relational schema for all phases (migration 001) and seeded defaults (002); migration runner with checksums and an advisory lock
- ✅ Production state machine with DB-enforced transitions, human-only states and an audit trail
- ✅ Worker framework (`BotWorker`): concurrency, checkpoints, idempotent job ids, retries with exponential backoff, DLQ, priorities, cancellation, pause/resume (production, bot, global), heartbeats, timeouts, cross-process resource budgets, backpressure, rate-limit delays, crash recovery
- ✅ Per-bot runner and supervisor with crash restart and backoff
- ✅ Control channel: live concurrency, pause, resume, stop, restart
- ✅ Dead-letter retry and resume of a production from checkpoints
- ✅ Fastify API: auth (scrypt, signed HttpOnly cookie), roles, CSRF header, audit, health, dashboard summary, bots, queues, productions, dead letters, settings, logs, SSE events
- ✅ Dashboard PWA: login, Dashboard, Pipeline (+ production detail), Bot Control Center, Activity, Settings; manifest, icons and service worker; mobile tab bar
- ✅ Docker image and per-bot containers (built and verified with the diagnostics bot)
- ✅ Tests: 12 unit, 18 integration (see TEST_REPORT.md)
- ✅ Visual check: Playwright screenshots of every page at 1366×900 and 390×844 (`node scripts/screenshot-dashboard.mjs`). A mobile overflow bug (grid `1fr` min-content) was found and fixed. Not yet checked on a physical phone.

## V1 lightweight rendering strategy (owner directive, 2026-11-30)

The roadmap now puts **finishing the autonomous pipeline** ahead of 3D fidelity (ARCHITECTURE.md D13–D16):

- V1 visuals: SVG/procedural cartoon characters, 2.5D parallax layers, simple low-poly Three.js environments where they help, reusable GLB props, expressive faces, walks, gestures, object interactions, contact shadows, and deterministic cameras and transitions.
- Not required: a discrete GPU, Blender (optional, for asset conversion only), photorealism, ray tracing, heavy shaders or particles, generative image/video APIs.
- Output: preview 540×960; final 1080×1920 at 30 fps, with a 720×1280 fallback if the benchmark requires it. FFmpeg encodes with QSV/NVENC/AMF when available and libx264 otherwise.
- Presets `lite` / `standard` / `cinematic` share one storyboard schema, asset registry, queue set and timeline engine. They're stored in the `render.presets` setting (migration 003). The default is `lite` until the benchmark picks one (`render.preset_source` records why).
- A single render worker; every other bot stays independent and concurrent.
- **Milestone order:** (1) one complete, engaging English video produced end to end autonomously → (2) several videos moving through the queues at once → (3) graphics improvements.

## Phase 2: Content discovery 🟡 (discovery and scoring done; research next)

- ✅ **Trend Hunter:** Google Trends daily RSS for US/GB/CA/AU, Wikimedia "On this day", and allowlisted RSS (NASA, Smithsonian, ScienceDaily, BBC Science). Runs on a BullMQ job scheduler (`trends.interval_minutes`, synced on settings change) plus **Scan now**; per-source health in `trend_scan_runs`; polite HTTP (timeout, size cap, Retry-After). **Live-verified:** 9/9 sources returned HTTP 200, and the first automatic scheduled scan inserted 105 real topics.
- ✅ **Topic normalisation and duplicate detection:** normalized key (stemmed, order-insensitive), token-set Jaccard and containment, compared with recent topics and active productions; merges across countries; re-scans are idempotent. Tuned on live data (a 2-token trend no longer swallows long historical sentences).
- ✅ **Topic Intelligence `heuristic-v1`:** six explainable components, threshold 62 → `qualified`; off-channel news auto-rejected with a reason; optional auto-promotion (off by default). Live: 21 qualified, 81 scored, 3 rejected out of 105.
- ✅ **Trend Explorer page** (desktop and phone checked with Playwright screenshots): status filters with counts, search, score breakdown, source links, Approve → production (exactly one production, entering at SCORED), Reject, Rescore, source health table, schedule display.
- ⬜ **Research Agent** (moved after the AI gateway, since claim extraction needs an LLM): Wikipedia/Wikidata APIs as pointers, reliable-domain tiers, content hashing, cache.
- ⬜ **Fact Verification:** claim-to-source evidence matrix; unsupported claims excluded or sent to manual review.

## Phase 3: Multi-AI storytelling ⬜ (next: AI gateway first, then Research and Fact check)

- ⬜ `@tkt/ai-gateway`: provider adapters (Gemini, OpenAI, DeepSeek, Anthropic), structured JSON plus zod validation, cache (`ai_cache`), budgets (daily, monthly, per video), fallbacks, prompt versions, `api_usage` accounting. Needs at least one provider key in `.env` for live runs; mocked tests are kept separate.
- ⬜ Story Writer, Hook Specialist, Script Critic (capped revision cycles), script versioning
- ⬜ `@tkt/scene-schema` and Storyboard Director (validated JSON only; the same schema for every render preset)

## Phase 4: Lightweight animation foundation ⬜

- ⬜ Install FFmpeg; benchmark this machine: headless Chromium frame capture (iGPU vs SwiftShader) for SVG 2.5D and low-poly Three.js scenes at 540×960 and 1080×1920, plus encode speed (QSV vs libx264). Pick the default preset from the results.
- ⬜ `engine/` `lite` backend: SVG procedural characters (face rig: eyes, brows, mouth visemes; limbs: walk cycle, gestures), parallax layer system, camera moves, transitions; deterministic per frame
- ⬜ `standard` backend: low-poly Three.js environments with SVG or light 3D characters, contact shadows
- ⬜ `RenderBackend` interface plus Render Worker (single worker) plus FFmpeg encode with HW detection
- ⬜ A 5–10 s prototype rendered to MP4, then a visual review, before any large asset collection

## Phase 5: Complete video production ⬜
Sarvam TTS adapter and cache, FFprobe timing, timeline, captions (SRT/VTT), sound library and ducking, thumbnails, preview and final render, Quality Inspector. **Target: one complete, engaging 60–90 s English video produced autonomously.**

## Phase 6: Cloud & mobile control ⬜
R2/S3 uploads with sha256 verification, signed URLs, review page, approval bound to exact render and metadata hashes, revision requests, Telegram notifications, backups.

## Phase 7: Publishing ⬜
YouTube OAuth (encrypted tokens), private uploads first, resumable upload recovery, metadata, thumbnail, synthetic-media disclosure, scheduler, approval enforcement, emergency stop check. Then demonstrate several videos moving through the independent queues at once.

## Phase 8: Analytics & optimisation ⬜

## Acceptance tests (spec §18)

| # | Test | Status |
|---|---|---|
| 1 | Trending topics enter DB automatically | ✅ integration test plus live scheduled scan (105 topics from 9 real feeds) |
| 2 | Duplicate topics detected | ✅ integration test (exact merge, fuzzy duplicate, idempotent re-scan) plus unit tests |
| 3 | Multiple workers process jobs concurrently | ✅ integration test |
| 4 | Worker crash and recovery without restarting the system | ✅ integration test |
| 5 | Research claims keep their sources | ⬜ (schema ✅) |
| 6 | Scripts reviewed and versioned | ⬜ (schema ✅) |
| 7 | Storyboards pass strict schema validation | ⬜ |
| 8 | Three.js renders real animated 3D scenes | ⬜ |
| 9 | Character and asset libraries reused | ⬜ |
| 10 | Sarvam narration synced with video | ⬜ |
| 11 | Complete playable MP4 | ⬜ |
| 12 | Invalid assets and render failures detected | ⬜ |
| 13 | Upload to private cloud storage | ⬜ |
| 14 | Mobile review | 🟡 PWA shell ✅ and phone layout checked (Playwright, 390×844); review page ⬜ |
| 15 | Approval tied to exact video version | ⬜ (schema ✅) |
| 16 | Unapproved publishing blocked | 🟡 enforced in the state machine ✅; publisher ⬜ |
| 17 | Approved videos enter the schedule | ⬜ |
| 18 | Failed jobs resume from checkpoints | ✅ integration test |
| 19 | API spending limits | ⬜ Phase 3 |
| 20 | No coding agent needed in production | ✅ by design (permanent workers only) |

## Known limitations / blockers

- No discrete GPU: V1 targets lightweight SVG/2.5D/low-poly rendering (D13); actual throughput is measured in Phase 4.
- FFmpeg and Blender aren't installed.
- No external API credentials configured yet. The next step (AI gateway) needs at least one LLM provider key in `.env`, which the owner adds; never paste keys into chat.
- `npm audit` reports moderate advisories in dev-only tooling (vitest 2 / vite / esbuild dev server). They don't affect production code paths. Upgrading to vitest 4 is a breaking change, planned separately.
- The `heuristic-v1` scores are keyword priors, not editorial judgement; some qualified topics (e.g. a 1935 college football broadcast) are borderline for the channel. The LLM assessment in Phase 3 will refine this.
- A worker's "current jobs" list in the dashboard refreshes every heartbeat (5 s), so it can lag behind the queue's active count.

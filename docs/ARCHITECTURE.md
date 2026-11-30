# Architecture

## Phase 4/5 implementation: lightweight animation engine and media workers (2026-11-30)

```text
render package (SDL v2 JSON + narration text)          ← human-attached now; Storyboard Director later
   │  POST /api/productions/:id/package   (validated by the compiler before it is stored)
   ▼
asset-manager ── compile: validate every reference, resolve assets, period guard,
   │              fallbacks; failures → scene_exceptions + NEEDS_MANUAL_REVIEW
   ▼
voice ────────── Sarvam (cached by content key) | supplied WAV/MP3 | explicit silent
   │              missing key + no supplied audio → BLOCKED (NEEDS_MANUAL_REVIEW, audited)
   ▼
timeline ─────── FFprobe-measured durations = master clock → scene frame ranges,
   │              phrase captions within measured segments, sound-event frames
   ├──► captions ──────── SRT export + timing validation          (parallel)
   ├──► sound-design ──── narration placement, music ducking,     (parallel)
   │                      SFX, loudnorm −16 LUFS, true-peak limit
   └──► animation ─────── 540×960 preview render (single worker)
             ▼
        renderer ─────── waits for soundtrack + captions (RateLimitedError: no attempt
             │           used), final render (lite: resvg worker pool; standard:
             │           Chromium/Three.js), per-scene cached segments, concat,
             │           mux AAC, +faststart → render_outputs
             ├──► quality-inspector ── FFprobe/FFmpeg checks, contact sheet → awaiting human review
             └──► thumbnail ────────── 3 candidates from real frames + SVG typography
```

**`@tkt/engine`** (new package) is pure and deterministic. It contains:

- the SDL v2 schema;
- the Scene Compiler;
- the capability registry;
- the procedural SVG character rig (24 actions, 10 expressions, blinking/gaze, stable identities);
- 20 procedural props and 8 layered 2.5D environments;
- camera presets with easing, anticipation and follow-through;
- the timeline;
- captions and diagrams;
- the Lite and Standard backends;
- FFmpeg tooling (encode, probe, mix, mux, QA, contact sheets);
- glTF Transform inspection and optimisation;
- the Sarvam adapter.

It has no database dependency. The workers in `bots/src/media/` handle persistence (`render_specs`, `narration_segments`, `media_artifacts` versioned by input hash plus sha256, `render_progress`, `scene_exceptions`, `render_outputs`, `quality_reports`, `thumbnails`).

### Decisions (continued)

| # | Decision | Why |
|---|---|---|
| D17 | **Lite backend = SVG → resvg (Rust, CPU) in a `worker_threads` pool → raw RGBA piped to FFmpeg.** No browser in the default path. | Deterministic, font-controlled (bundled OFL Poppins), 1.26× real time at 1080p on this machine (RENDER_BENCHMARK.md). |
| D18 | **Standard backend = Playwright Chromium + Three.js**, with a perspective camera calibrated so the z=0 plane matches the SVG stage exactly; the SVG foreground is composited on top. | Real 3D depth, lighting and GLB props on the Intel UHD (ANGLE D3D11) while reusing the same characters, schema and timeline. Limitation: GLB props always draw behind the SVG layer. |
| D19 | **Remotion not used.** | Its license requires a paid company license above a small team size, and it adds a bundler or React render stack we don't need. Our frame function is already deterministic, and FFmpeg does composition, so the renderer stays replaceable (D14). |
| D20 | Scenes render to separately cached segments (key = engine version + scene + neighbour + frame range + captions + output parameters), are retried individually, then concatenated by stream copy. | Scene-level retry and caching; unchanged scenes are never re-rendered. |
| D21 | Narration is never fabricated. The Sarvam adapter follows the verified docs (bulbul:v3/v4-flash, `language_code`, ≤2,500 chars, base64 WAV). Without a key the voice stage is *blocked*. Supplied audio and explicitly silent packages are first-class and clearly labelled. | Spec §8: no fake successful responses. |
| D22 | Captions are phrase-level (2–5 words), spread by character count *within* each FFprobe-measured segment (`captionMethod` recorded); no word timestamps are invented. | Spec §9. Optional forced alignment can replace this later. |
| D23 | Quality Inspector passes still leave the production at `QUALITY_CHECK` (awaiting cloud upload and human review); failures go to `NEEDS_MANUAL_REVIEW`. | Technical validation isn't visual approval; nothing auto-publishes. |


## Phase 2B / 3A implementation (2026-11-30)

The runtime now has **eight production bot implementations plus diagnostics**. Each
has an independent process/queue: discovery, deterministic topic scoring (optional
qualified-topic AI assessment), research, fact verification, writing, hooks, critique,
and storyboard. `npm run bots:all` starts them under the existing supervisor; the
Compose app profile also defines separate containers. Codex and other coding agents
are not runtime dependencies.

`@tkt/ai-gateway` is a server-side library used by the API and production workers.
Both require deployment-owned environment secrets; the browser never receives them.
This supersedes the earlier statement that only the API process holds secrets.
Provider adapters implement Gemini GenerateContent, Anthropic Messages and chat
completions for OpenAI, DeepSeek, OpenRouter and optional local endpoints. There
are no default model IDs, inferred prices or assumed model capabilities. Registry
entries and per-bot assignments are validated, non-secret PostgreSQL settings.

Every uncached attempt first commits a conservative maximum-charge reservation
under a PostgreSQL advisory transaction lock. Daily, monthly and production limits
include outstanding, crashed and failed attempts. Retries reserve again. Actual
provider charges, configured-rate estimates and unknown costs are distinct ledger
states; reservations are not billed costs. Reservations are intentionally retained
until the budget period ends (no automatic reconciliation). Unexpected reported
charges above the configured ceiling pause AI production. Fallback must be explicitly
assigned, allowed and no more expensive in either token rate or maximum charge.
Shared provider health persists failure counts, circuit opening and rate-limit
cooldowns. Requests have abortable timeouts, bounded retries and exponential delays.
Prompt/schema/model/input hashes key a persistent validated JSON response cache.

Research downloads occur before LLM analysis. HTTPS retrieval checks all DNS answers,
pins one public IP, validates each redirect, restricts ports and optional domains,
and limits download size and time. HTML is parsed without executing scripts; source
text remains untrusted user-message data. The gateway exposes no tools, shell or
browser actions. URL/content caches and per-production source hashes deduplicate
evidence. Brave, Tavily and Wikipedia discovery adapters are optional; institutional
and existing feed URLs work directly. HTML/text documents are supported; PDF/OCR and
JavaScript-only sites are not implemented.

Dossier claims must cite existing source IDs and exact collected excerpts. Factual
context fields reference claim IDs. Verification evaluates source text independently
of the research model. Automatic VERIFIED status additionally requires literal claim
support in an authoritative source; critical claims need distinct registrable domains
and distinct content hashes. This is a conservative provenance check, not proof of
editorial independence between publishers. Critical disputed, partial, unsupported or
uncertain claims stop in NEEDS_MANUAL_REVIEW. Only VERIFIED claims enter narration.
Scripts retain internal claim references and separate narration from scene directions.
Numeric and quotation checks run deterministically; the critic checks semantic factual
consistency. A high quality score alone never approves a script.

Stage artifacts persist alongside existing checkpoints, enabling crash replay without
regenerating successful work. Critique allows at most two revision rounds; remaining
critical issues require manual review. Manual editing uses optimistic version checks,
creates a version, invalidates approval/storyboards and queues fresh review. Actual
writer/critic request provenance determines independent-review flags; routing through
OpenRouter/local cannot establish independent upstream providers.

Storyboards are validated declarative JSON. Capability keys distinguish asset, action,
environment and camera use; **all visual runtime capabilities are currently planned**.
`valid: true` means schema-valid, while `renderReady: false` explicitly means the engine
cannot render it yet. The pipeline ends at STORYBOARDING. Voice, animation and rendering
are not implemented. Earlier rendering diagrams below describe the planned foundation.

Automatic promotion defaults off and is also gated by `topics.live_quality_validated`.
Configured daily counts, score, research depth, categories, active-production limits
and spending preflight run under an automatic-promotion mutex. Final request spending
is enforced separately by the gateway. Do not mark live quality validated based on mocks.

Integration tests use a disposable `_test` database and `tkt-test` Redis namespace,
reset under a test-suite lock. Production queues/data are separate from mock providers.

## Overview

```text
             ┌─────────────── Browser / phone (PWA) ────────────────┐
             │  Next.js dashboard  — no secrets, same-origin /api/*  │
             └───────────────┬───────────────────────────────────────┘
                             │ HTTP (rewrite proxy)       SSE /api/events
                     ┌───────▼────────┐
                     │  Fastify API   │  auth · roles · CSRF guard · audit
                     └───┬───────┬────┘  holds ALL credentials
               SQL       │       │  BullMQ / pub-sub
        ┌────────────────▼┐   ┌──▼─────────────────┐
        │  PostgreSQL 16  │   │  Redis 7 (AOF)      │
        │  source of truth│   │  queues, heartbeats │
        │  + provenance   │   │  semaphores, control│
        └────────▲────────┘   └──▲─────────────────┘
                 │               │
   ┌─────────────┴───────────────┴───────────────────────────┐
   │ Bot processes (one OS process / container per bot)       │
   │  trend-hunter · research · … · renderer · publisher      │
   │  each: own queue, concurrency, retries, heartbeat, DLQ   │
   └──────────────────────────────────────────────────────────┘
```

**Postgres is the source of truth.** Redis holds only transient things: queue messages, heartbeats, locks, pub/sub. Queue payloads carry references (a production ID plus small parameters); bots load heavy data from Postgres.

## Production flow

Each video is a row in `productions` with a `state` from the state machine (spec §10, [states.ts](../packages/shared-types/src/states.ts)). Every state change goes through `transitionProduction()`, which:

1. locks the row (`SELECT … FOR UPDATE`),
2. checks the move against `ALLOWED_TRANSITIONS`,
3. rejects human-only states (`HUMAN_APPROVED`, `REJECTED`) unless the caller is an authenticated human route,
4. remembers `previous_state` when entering `PAUSED`, `FAILED` or `NEEDS_MANUAL_REVIEW`, so the production can resume,
5. writes `production_transitions` (the audit trail) in the same transaction.

Stages are chained by bots. A bot returns `next: [{queue, envelope}]` and the framework enqueues those jobs only after the current stage's checkpoint is committed.

## Worker framework (`@tkt/queue-sdk` → `BotWorker`)

| Requirement (spec §9) | Implementation |
|---|---|
| Independent workers | One OS process per bot (`bots/src/run.ts <id>`); one container per bot in Docker |
| Configurable concurrency | `workers.concurrency` setting plus a Redis override; changed live over the control channel |
| Job dependencies | A stage enqueues its successors only after its checkpoint commits |
| Persistent checkpoints | `stage_checkpoints(production_id, stage, input_hash, output)`; a completed checkpoint with the same input hash is skipped and its stored `next` jobs are replayed |
| Idempotency / duplicate prevention | Deterministic BullMQ job id `productionId__stage__inputHash`; BullMQ ignores a second add with the same id |
| Exponential retry backoff | BullMQ `attempts` + `backoff: exponential 2s` |
| Dead-letter queues | Final failure → `<queue>--dlq` BullMQ queue + `dead_letters` table + production `FAILED` |
| Priorities | BullMQ priority (1 = highest) |
| Cancellation | Worker checks production state before running and through `ctx.checkCancelled()`; jobs for `CANCELLED`/`REJECTED` productions are skipped |
| Pause / resume | Per production (`PAUSED` → job delayed 30 s and re-checked), per bot (`worker.pause()`), global (BullMQ `queue.pause()` on every pipeline queue) |
| Heartbeats | Every 5 s: Redis key with TTL (liveness) + `worker_status` row (history, CPU/RAM) |
| Timeouts | Per-bot `timeoutMs`; an `AbortSignal` is passed to the handler |
| Resource limits | Cross-process lease semaphore per resource class (`cpu` / `api` / `io`), set in `workers.resource_budget` |
| Backpressure | `enqueue()` throws `BackpressureError` when waiting + delayed ≥ `maxDepth` (API returns 429) |
| API rate limits | Handler throws `RateLimitedError(retryAfterMs)`: the job is delayed without using up an attempt; optional BullMQ token-bucket `limiter` |
| Crash recovery | BullMQ lock expiry + stalled-job detection hands the job to another or restarted worker; the supervisor restarts crashed bots with exponential backoff |
| No redo of earlier stages | Checkpoints plus `resumeProduction()` retry only the dead-lettered stage |

## Decision log

| # | Decision | Why |
|---|---|---|
| D1 | npm workspaces, TypeScript run from source with `tsx` | pnpm isn't installed; no build step keeps dev fast. Next.js compiles its own code. |
| D2 | Plain SQL migrations plus a ~70-line runner (checksums, advisory lock) | Clear provenance-heavy schema, no ORM lock-in. Applied migrations can't be edited (checksum check). |
| D3 | The full §13 schema lands in migration 001 | Provenance columns exist from day one, so later phases don't need disruptive migrations. |
| D4 | One `@tkt/bots` package, one process per bot | Processes stay isolated (the spec's "independent bots") without 20 duplicate dependency trees. |
| D5 | BullMQ 5 on Redis 7 with AOF and `noeviction` | Mature: retries, priorities, stalled detection, rate limits. AOF keeps jobs through a Redis restart. |
| D6 | Fastify API is the only holder of secrets; the dashboard proxies `/api/*` through Next rewrites | The cookie stays same-origin (`SameSite=Strict`) and no credentials reach browser JavaScript. |
| D7 | Stateless HMAC session token in an HttpOnly cookie, scrypt password hashes, plus a required `X-TKT-Request` header on mutations | No session store needed. The custom header blocks cross-site form CSRF. |
| D8 | Non-default host ports (Postgres 15432, Redis 16379, API 4410, dashboard 3410), bound to 127.0.0.1 | 5432/6379/3000 are used by other local projects; 55xxx falls inside Windows/Hyper-V reserved ranges. |
| D9 | Next.js 15.5 (not 16.x) with React 19 | A mature line whose APIs could be checked; 16 is very new. |
| D10 | Dashboard nav shows only implemented pages | Spec: no non-functional buttons or placeholder pages. |
| D11 | Polling (3–8 s, paused when the tab is hidden) plus SSE for the live event feed | Simple and robust on mobile networks. SSE confirmed working through the Next proxy. |
| D12 | No discrete GPU on the dev machine (Intel UHD only) | Rendering must work on CPU / iGPU. Superseded in detail by D13. |
| D13 | **V1 lightweight rendering strategy** (owner directive, 2026-11-30): SVG/procedural cartoon characters, 2.5D parallax layers and simple low-poly Three.js scenes. Blender, a discrete GPU and generative media APIs are all optional. | Finishing the whole autonomous pipeline matters more than graphics. One complete, engaging video comes first; visual fidelity can improve later by swapping the renderer. |
| D14 | Three render quality presets (`lite`, `standard`, `cinematic`) share one storyboard schema, asset registry, queue set and timeline engine | Moving to a better machine or a remote render worker is a config change, not a rebuild. |
| D15 | A single render worker by default (`renderer` concurrency 1, `cpu` budget); all other bots stay independent and concurrent | Rendering is the CPU-heavy step on an iGPU machine. Upstream bots keep filling the queue while it renders. |
| D16 | The default preset is chosen from a measured benchmark, not assumed | The spec forbids claiming render capability that hasn't been shown. |

## Rendering strategy (V1: lightweight, replaceable)

The dev machine has an Intel UHD iGPU and no discrete GPU, so V1 aims for complete autonomous production on modest hardware rather than high-end 3D.

```text
storyboard JSON (one schema for every preset)
        │  validated by @tkt/scene-schema (zod, allowlists)
        ▼
timeline engine ── frame-accurate timing from measured narration (FFprobe)
        │
        ▼
RenderBackend interface  ◄── chosen by the `render.preset` setting
  ├─ lite      SVG/procedural characters + layered 2.5D parallax backgrounds
  ├─ standard  SVG or light low-poly characters inside simple Three.js environments
  └─ cinematic advanced 3D assets, lighting, effects (future hardware / remote worker)
        │  frames (PNG) or a raw pipe
        ▼
FFmpeg encode ── h264_qsv / h264_nvenc when available, libx264 CPU fallback
        ▼
MP4 + preview (540×960) → Quality Inspector
```

**Visual vocabulary (all presets):** expressive faces (eyes, brows, mouth shapes), walk cycles, gestures, object interactions, deterministic camera moves (push-in, pan, orbit, shake), cut/fade/wipe transitions, simple lighting and contact shadows, lightweight materials.

**Avoided in V1:** photorealism, ray tracing, heavy shaders, expensive particle effects, and mandatory generative image/video APIs (`ai.generative_media_enabled` stays `false`). Blender is optional: it's only used for converting or cleaning assets when installed, and glTF Transform handles GLB optimisation without it.

**Resolutions:** preview 540×960, final 1080×1920 at 30 fps. A preset may lower the final resolution (for example 720×1280) if the benchmark shows 1080p is too slow. That fallback is recorded on each `render_outputs` row, never hidden.

**Determinism:** every frame is a pure function of `(storyboard, timeline, frameIndex, seed)`. No wall-clock time or `Math.random()` in renderers. That allows chunked or parallel renders later and reproducible re-renders after an approval.

**Replaceability:** the renderer is a bot (`renderer`, queue `final-rendering`) whose handler calls a `RenderBackend` with `render(job): {videoPath, width, height, fps, durationMs, sha256}`. A remote render worker on better hardware is just another process consuming the same queue.

The preset definitions live in the `render.presets` setting (migration 003) and can be edited in the dashboard.

## Planned next (see DEVELOPMENT_PROGRESS.md)

- **Phase 2:** Trend Hunter (Google Trends RSS, news RSS), Topic Intelligence scoring and dedup, Research, Fact checker.
- **Phase 3:** `@tkt/ai-gateway` (provider adapters, budgets, caching, prompt versions), writer, hooks, critic, storyboard → `@tkt/scene-schema`.
- **Phase 4 (lightweight):** render benchmark on this machine → `engine/` with the `lite` backend first (SVG characters, parallax, cameras), then `standard` (low-poly Three.js environments); FFmpeg encode with HW detection; a 5–10 s prototype before any large asset collection.
- **Priority order (owner directive):** prove one complete, engaging English video end to end, then several videos moving through independent queues at once, before investing in graphics fidelity.

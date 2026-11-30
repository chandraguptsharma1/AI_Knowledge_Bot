# Bot Contracts

## Phase 2B / 3A implemented contracts

All production payloads carry references; large documents remain in PostgreSQL.
Handlers and Zod contracts live in `bots/src/intelligence/`; sources live in
`bots/src/research/sources.ts`. Missing credentials, budget exhaustion or AI pause
delay the AI job without exhausting attempts. Non-AI discovery remains operational.

- **research / research**: SCORED → RESEARCHING. Collect actual sources first,
  then create a validated dossier in `research_documents`; enqueue fact-checker.
  Requires a discovered topic and an accessible non-encyclopedia source.
- **fact-checker / fact-verification**: compare dossier against collected evidence;
  persist `verified_claims`, `claim_evidence` and the report artifact. Public statuses
  are VERIFIED, PARTIALLY_VERIFIED, DISPUTED, UNSUPPORTED and REQUIRES_MANUAL_REVIEW
  (`verification_status`); legacy `status` remains compatible. Critical unresolved
  facts stop at NEEDS_MANUAL_REVIEW. Successful evidence gating enters VERIFIED.
- **story-writer / script-generation**: VERIFIED (or revision from SCRIPT_REVIEW)
  → SCRIPTING. Only verified claims; ordered segments contain `id`, spoken `text`,
  and internal `claimIds`. Preserve `script_versions` and narration estimates.
- **hook-specialist / hook-generation**: up to three grounded candidates. Select
  deterministically by clarity, curiosity, engagement and visual potential, with a
  length penalty and stable tie-break. The final narration replaces the first segment
  with the selected hook; the critic reviews that exact narration.
- **script-critic / script-review**: SCRIPTING → SCRIPT_REVIEW. Structured dimensions,
  critical issues, factual consistency, duration and actual reviewer provenance.
  No critical issues plus factual-reference validation → SCRIPT_APPROVED; otherwise
  at most two rewrites, then NEEDS_MANUAL_REVIEW. No score-only approval.
- **storyboard / storyboarding**: SCRIPT_APPROVED → STORYBOARDING. Every narration
  segment appears once in order, with matching approximate total timing. Persist
  versioned boards/scenes. Asset/action/environment/camera allowlists reject executable
  or unknown capabilities. All requested visuals remain planned, not render-ready.

Prompt versions are `topic-v1`, `research-v1`, `verification-v1`, `writer-v1`,
`hooks-v1`, `critic-v1`, `storyboard-v1`. Changing a prompt changes its cache key.
The API at `/api/intelligence/:id` exposes evidence, all versions and capabilities.
Script editing/retry require editor permission; AI settings/connection tests require owner.

Every bot is a `BotWorker` bound to one queue. All jobs share one envelope:

```ts
interface JobEnvelope<P> {
  productionId?: string;   // video this job belongs to
  stage: string;           // checkpoint key, e.g. "research"
  inputHash?: string;      // sha256 of stage inputs (auto-computed from payload if omitted)
  payload: P;              // small, bot-specific parameters (no large blobs)
  requestedBy: string;     // 'scheduler' | 'user:<id>' | 'bot:<id>'
}
```

A handler gets a `BotContext` (`payload`, `production`, `signal`, `log()`, `progress()`, `checkCancelled()`) and returns:

```ts
interface BotResult {
  output?: unknown;              // stored in stage_checkpoints.output
  next?: NextJob[];              // enqueued only after the checkpoint commits
  doneState?: ProductionState|null; // override the bot's default completion state
}
```

Errors:

| Throw | Effect |
|---|---|
| `Error` | Retried with exponential backoff up to `attempts`, then dead-lettered and production marked `FAILED` |
| `NonRetryableError` | Dead-lettered immediately |
| `RateLimitedError(ms)` | Job delayed by `ms`; does not use up an attempt |
| `CancelledError` | Job ends quietly; no state change |

## Registry

Source of truth: [packages/shared-types/src/bots.ts](../packages/shared-types/src/bots.ts).

| # | Bot | Queue | Resource | Default conc. | Working state → done state | Status |
|---|---|---|---|---|---|---|
| 01 | Trend Hunter | `trend-discovery` | io | 1 | — (works on topics, not productions) | **implemented** |
| 02 | Topic Intelligence | `topic-scoring` | api | 4 | — (works on topics; approval creates a production at SCORED) | **implemented** (`heuristic-v1`) |
| 03 | Research Agent | `research` | api | 2 | RESEARCHING | **implemented** (AI; live acceptance blocked by missing credentials) |
| 04 | Fact Verification | `fact-verification` | api | 2 | → VERIFIED | **implemented** (AI; live acceptance blocked by missing credentials) |
| 05 | Story Writer | `script-generation` | api | 2 | SCRIPTING | **implemented** (AI; live acceptance blocked by missing credentials) |
| 06 | Hook Specialist | `hook-generation` | api | 2 | — | **implemented** (AI; live acceptance blocked by missing credentials) |
| 07 | Script Critic | `script-review` | api | 2 | SCRIPT_REVIEW → SCRIPT_APPROVED | **implemented** (AI; live acceptance blocked by missing credentials) |
| 08 | Storyboard Director | `storyboarding` | api | 2 | STORYBOARDING | **implemented** (AI; live acceptance blocked by missing credentials) |
| 09 | Asset Manager | `asset-preparation` | cpu | 1 | ASSET_PREPARATION | **implemented** |
| 10 | Voice Artist | `voice-generation` | api | 2 | VOICE_GENERATION | **implemented** |
| 11 | Timeline Engineer | `timeline-preparation` | io | 2 | → TIMELINE_READY | **implemented** |
| 12 | Animation Director | `scene-construction` | cpu | 1 | ANIMATING (preview render) | **implemented** |
| 13 | Sound Designer | `sound-design` | io | 2 | — | **implemented** |
| 14 | Caption Editor | `captions` | io | 2 | — | **implemented** |
| 15 | Thumbnail Designer | `thumbnail-generation` | cpu | 1 | — | **implemented** |
| 16 | Render Worker | `final-rendering` | cpu | 1 (single render worker, D15) | RENDERING | **implemented** |
| 17 | Quality Inspector | `quality-inspection` | cpu | 2 | QUALITY_CHECK (pass: stays, awaiting review; fail → NEEDS_MANUAL_REVIEW) | **implemented** |
| 18 | Cloud Manager | `cloud-upload` | io | 2 | CLOUD_UPLOADING → REVIEW_READY | planned (Phase 6) |
| 19 | Publishing Manager | `publishing` | io | 1 | YOUTUBE_UPLOADING | planned (Phase 7) |
| 20 | Analytics Intelligence | `analytics` | io | 1 | — | planned (Phase 8) |
| — | Diagnostics | `diagnostics` | io | 3 | — | **implemented** (infrastructure tests only) |

Each production queue has a matching dead-letter queue named `<queue>--dlq`.

## Hard rules (enforced in code)

- Workers can never set `HUMAN_APPROVED` or `REJECTED` (`transitionProduction` throws `HUMAN_ONLY`).
- `REVIEW_READY → YOUTUBE_UPLOADING` isn't in the transition graph. Publishing can only follow `HUMAN_APPROVED`.
- Jobs for `CANCELLED` or `REJECTED` productions are skipped before the handler runs.

## Diagnostics bot payload

`{ label?, sleepMs?, failUntilAttempt?, unrecoverable?, crashOnce?, requireKey?, next? }`. Used by the integration tests and the dashboard's "Run diagnostics burst" button.

## Trend Hunter (`trend-discovery`)

- **Payload:** `{ trigger?: 'schedule'|'manual'|'test', sourceIds?: string[], requestId?: string }`.
- **Triggers:** a BullMQ job scheduler (`trend-scan`, every `trends.interval_minutes`, toggled by `trends.scheduler_enabled`), synced at bot start-up and whenever those settings change through the API; the dashboard's **Scan now** button (`POST /api/trends/scan`).
- **Sources:** only the URLs listed in the `trends.sources` setting are fetched. There's no link following or crawling. Supported types: `google_trends` (Daily Search Trends RSS), `rss` (RSS 2.0 or Atom), and `wikimedia_onthisday` (the URL can use `{MM}`/`{DD}`, in UTC).
- **HTTP:** a generic User-Agent, a 20 s timeout and a 4 MB cap. 429/503 becomes `RateLimitedError` (honours Retry-After). Other 4xx responses are non-retryable.
- **Per source:** one failing source doesn't fail the scan; each source writes a `trend_scan_runs` row. The job fails, and BullMQ retries it, only if **every** source fails.
- **Writes:** `trends` (one row per source/geo/keyword/day, merged on conflict) and `topics` through `registerTopic()`:
  1. exact `normalized_key` match: merged (mentions +1, geo and source URLs unioned);
  2. key of a known duplicate: the original is reinforced and no new row is added;
  3. fuzzy match against topics from the last `topics.dedup_window_days` days (Jaccard ≥ `topics.duplicate_jaccard`, or full containment of ≥3 tokens, or 2 tokens with Jaccard ≥ 0.3): stored as `duplicate` with `duplicate_of` and `duplicate_reason`;
  4. fuzzy match against an active production title: `duplicate`;
  5. otherwise a `new` topic.
- **Next:** a `topic-scoring` job for each newly created topic.

## Topic Intelligence (`topic-scoring`)

- **Payload:** `{ topicId, force?, requestId? }`.
- **Score method:** `heuristic-v1`, deterministic and explainable (no LLM yet). Six components, each 0–1, weighted by `topics.score_weights`:
  - trending: search traffic (log scale), mentions, multi-country;
  - audience: overlap with target countries;
  - storytelling: category lexicon match, plus bonuses for pre-1950 events and words like mystery/first;
  - sources: distinct source hosts and reputable hosts (nasa.gov, si.edu, wikipedia.org, bbc…);
  - animation: per-category feasibility prior;
  - originality: 1 − similarity to topics already chosen.
- **Outcome:** `qualified` if total ≥ `topics.qualify_threshold`, otherwise `scored`. Off-channel current-news topics (sports, shopping, utility searches, celebrity gossip, active politics, recent tragedies) are `rejected` with a reason. The anniversary feed is exempt from these rules.
- **Auto-promotion:** when `topics.auto_promote` is true (default **false**), qualified topics become productions, up to `production.max_active`.
- **Planned:** Phase 3 adds an LLM assessment of storytelling and animation feasibility through the AI gateway, recorded as a different `score_method`.


## Media workers (Phase 4/5)

All media workers take `{ specVersion, timelineHash?, renderOutputId? }` and run in separate processes. Artifacts are versioned in `media_artifacts` by `input_hash` and sha256. A cached artifact is reused only if its file still exists with the same hash.

| Bot | Input | Output | Notes |
|---|---|---|---|
| asset-manager | `{mode:'import'}` (global) or `{mode:'prepare', specVersion}` | registry rows, thumbnails, `compiled_plan` | import verifies license evidence and optimises GLBs; prepare compiles the SDL v2 spec, and on `CompileError` writes `scene_exceptions` and moves the production to `NEEDS_MANUAL_REVIEW` |
| voice | `{specVersion}` | `narration_segments` (+ WAV per segment) | Sarvam (`voice.sarvam` setting, validated against documented models/speakers/ranges), shared content-key cache in `output/cache/tts`, sentence chunking ≤2,500 chars, `api_usage` rows with `cost_inr` in `task`. Supplied audio is reused. A silent package has no audio. Without a key and without supplied audio: **blocked** (audit `voice.blocked`, `NEEDS_MANUAL_REVIEW`) |
| timeline | `{specVersion}` | `timeline` (JSON) | FFprobe durations; next → captions, sound-design, animation in parallel |
| captions | `{specVersion, timelineHash}` | `captions_srt` | phrase cues, overlap check |
| sound-design | same | `soundtrack` (m4a) or silent marker | adelay placement, sidechain ducking, SFX, loudnorm −16 LUFS, limiter |
| animation | same | `preview` (540×960) | single worker, real frame progress in `render_progress` |
| renderer | same | `video_raw`, `final`, `render_outputs` | waits for soundtrack + captions via `RateLimitedError` (no attempt consumed); scene segments cached and retried |
| quality-inspector | `+renderOutputId` | `quality_reports`, `qa_report`, `contact_sheet` | never approves visual quality |
| thumbnail | `+renderOutputId` | 3 rows in `thumbnails` | frames from early/middle/late scenes |

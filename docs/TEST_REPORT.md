# Test Report

## Phase 2B / 3A validation — 2026-11-30

- Baseline checkpoint: `2f4d9ac`, local only. Original 24 unit tests preserved.
- Unit suite: **40 passed** (24 original + 16 source/evidence/schema/adapter checks).
- Integration suite: **41 passed** (23 original + 18 gateway/intelligence checks),
  actual PostgreSQL/Redis and independent worker processes. Latest complete run:
  53.61 seconds. Dedicated `_test` database and `tkt-test` queue namespace now isolate
  fixtures from production. Setup resets disposable test state after interrupted runs.
- Backend typecheck and Next production build passed. Dashboard, Trends, AI Config,
  Research Center and a real research detail passed Playwright checks at 1366×900 and
  390×844: no horizontal overflow or console errors. Screenshots: `output/screenshots/`.
- An early test run shared runtime queues and left three fixture usage entries.
  Evidence validation rejected those outputs; no live dossiers or scripts were saved.
  The entries were removed, cleanup audited, and subsequent runs moved to dedicated
  test storage. The live AI ledger is empty, accurately reflecting no live provider use.
- Six provider wire formats tested with mock HTTP, including Gemini thought-token
  accounting and Anthropic structured output. Real local HTTP mock server exercised
  gateway timeout, missing credentials, failures, rate limits, cache, budget locking,
  fallback price permissions and circuit persistence. No paid live AI request was made.
- Three fixture productions passed all six new workers concurrently, with persisted
  dossiers, evidence matrix, verified claims, scripts, hooks, critiques and storyboards.
  Tests also killed/restarted Research, replayed completed checkpoints, enforced two
  revisions/three drafts, checked manual version edits and stale-edit rejection, and
  verified role restrictions. Fixtures are not evidence of live story quality.
- The original duplicate-job test assumed a job remained waiting while external
  workers could consume it. It now starts its own worker and asserts one completed
  execution. Existing crash recovery/backoff/pause/permissions tests still pass.
- Live collection: Turing (2 sources), Flying Scotsman (1), Sylacauga (1). Full results
  are in ignored `output/live-intelligence/results.json` and PostgreSQL. Archives 410,
  museum 405 and empty interactive pages are recorded failures, not fabricated evidence.
  After the live workers resumed, their collection expanded those totals to 6/3/3
  sources respectively, including Wikipedia discovery material. Verified claims and
  script versions remain zero for all three. Eight production workers plus diagnostics
  were confirmed running by live Redis heartbeats.
- **LIVE AI BLOCKED:** no Gemini/OpenAI/DeepSeek/Anthropic/OpenRouter/local deployment
  configured. Real dossier, verification report, narration, hook, review and storyboard
  acceptance outputs are pending. Recorded live AI charges: none. Auto-promotion stays off.
- FFmpeg/FFprobe 9.1 versions verified; libx264 encoding generated and probed a real
  160×90 H.264 file lasting 1.000 seconds (`output/ffmpeg-smoke.mp4`).
- No voice, animation, timeline or video-production test has passed; those stages do
  not exist yet. Different publisher domains alone do not establish true independence.

Dependency audit also reports existing Fast XML Parser/PostCSS/Zod advisories. No major
framework/schema-library upgrade was included in this phase; HTTP/provider/source bodies
are bounded. Review compatible upstream fixes before external deployment.

_Run: 2026-11-30 · Windows 11 · Node 20.20.2 · Postgres 16 and Redis 7 in Docker_

All results below come from real runs. Integration tests use **real** Postgres, **real** Redis and **real** spawned worker processes. Nothing is mocked.

## Summary

| Suite | Command | Result |
|---|---|---|
| Typecheck (backend) | `npm run typecheck` | ✅ pass |
| Typecheck and build (dashboard) | `npm run build -w @tkt/dashboard` | ✅ pass (11 routes) |
| Unit | `npm test` | ✅ 24 / 24 |
| Integration | `npm run test:integration` | ✅ 23 / 23 (35.8 s) |
| Docker image | `docker compose --profile app build api` | ✅ built (`tkt-app:latest`, 1.58 GB) |
| Containerised bot | `docker compose --profile app up -d --no-deps bot-diagnostics` | ✅ connected over the Compose network and heartbeated next to a host worker on the same queue |

## Integration tests

| Test | Time | What it proves |
|---|---|---|
| Concurrent jobs across 2 worker processes | 3.0 s | 6 × 2 s jobs finished in ~3 s (12 s if run one after another); both pids took part. **Acceptance #3** |
| Duplicate prevention | <1 s | Same envelope twice gives the same job id and only one queued job |
| Crash recovery | 12.1 s | The worker calls `process.exit(1)` mid-job; the supervisor restarts it; the stalled job is reclaimed after lock expiry (4 s test setting) and finished by the **new** pid; later jobs still run. **Acceptance #4** |
| Retry with backoff | 7.1 s | A job failing on attempts 1–2 succeeds on attempt 3 (exponential 2 s → 4 s) |
| Unrecoverable failure → DLQ | 1.0 s | Dead-lettered after 1 attempt (out of 5 allowed); in both the DLQ queue and the `dead_letters` table |
| Resume from checkpoints | 3.6 s | Stage A completes, stage B is dead-lettered, production → FAILED, cause fixed, `resumeProduction()` runs only B; A's `job_runs` shows exactly 1 completed run. **Acceptance #18** |
| Cancelled production | 0.9 s | Job skipped before the handler runs |
| Live concurrency change | 0.7 s | Control channel 3 → 5, reflected in the heartbeat |
| Human-only states | <1 s | `bot:*` can't set HUMAN_APPROVED; `DISCOVERED → PUBLISHED` rejected; transitions audited |
| Resource semaphore | 0.4 s | Limit 2 enforced; release frees a slot; expired leases reclaimed |
| API: health | | public; reports Postgres and Redis |
| API: auth | | 401 without a session, with a bad password, or with a forged cookie; cookie is HttpOnly |
| API: CSRF | | mutation without `X-TKT-Request` → 403 |
| API: roles | | viewer can't create productions or change settings (403) |
| API: lifecycle | | create → pause → resume → cancel; resume after cancel → 409; full transition audit |
| API: validation | | invalid body → 400 |

## Phase 2 discovery tests

| Test | What it proves |
|---|---|
| Unit: text normalisation (4) | Order/case/accent-insensitive keys, light stemming, Jaccard/containment; live regression (the "alaska earthquake" trend vs a long historical sentence is not a duplicate) |
| Unit: parsers (4) | Google Trends RSS (traffic, news items, `javascript:` URLs dropped), RSS 2.0 and Atom (HTML stripped), Wikimedia on-this-day, traffic labels, date templates. Uses **hand-written fixtures** in `tests/fixtures/feeds` |
| Unit: scoring (4) | Category classification; off-channel rejection without false positives ("first flight", "New Deal", historical deaths); evergreen history outscores weak trends; deterministic; originality penalty |
| Integration: discovery (5) | Real `trend-hunter` and `topic-intelligence` **processes**, real Postgres/Redis, feeds from a local HTTP server: topics enter the DB (**acceptance #1**); per-source health with one broken source; exact merge across US/GB and a fuzzy duplicate (**acceptance #2**); every topic scored and the sports topic auto-rejected; re-scan is idempotent; approval creates exactly one production at SCORED, and a second approval → conflict |

## Live verification (real internet feeds, 2026-11-30)

| Check | Result |
|---|---|
| First automatic scheduled scan (job scheduler fires on start-up) | ✅ 9/9 sources HTTP 200; 105 topics stored |
| Manual **Scan now** through the dashboard origin | ✅ all sources ok; every item recognised as already seen (merged or duplicate), so no duplicate rows |
| Scoring of live topics | 21 qualified · 81 scored · 3 rejected (utility search, two shopping/deals) |
| Bugs found on live data and fixed | Array-slice SQL syntax; repeated duplicate rows on re-scan; over-aggressive 2-token containment; "red dead redemption" flagged as "tragedy"; stale auto-reject note after rescore. Each has a regression test |
| Dashboard visual check (Playwright, 1366×900 and 390×844, all 6 pages) | ✅ no console errors; mobile overflow bug found and fixed |

## Manual end-to-end checks (live system: API, supervisor, `next start`)

| Check | Result |
|---|---|
| Owner account created on first API start | ✅ |
| Login through the dashboard origin (`:3410/api/*` proxy) | ✅ |
| Diagnostics burst of 12 jobs × 3 s | ✅ 3 active, 9 waiting, all completed |
| SSE `/api/events` through the Next proxy | ✅ 30 events received in 9 s |
| Concurrency 3 → 6 via `/api/bots/diagnostics/control` | ✅ applied without restart |
| Restart via the API | ✅ exit code 75, supervisor restarted (new pid), concurrency 6 kept |

## Not tested yet

- Dashboard on a physical phone (checked in headless Chromium with phone emulation only).
- Research, fact verification and everything downstream (not implemented yet).

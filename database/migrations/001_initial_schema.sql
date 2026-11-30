-- The Knowledge Tales — initial schema
-- Covers spec §13. All timestamps are timestamptz (UTC). UUID PKs via gen_random_uuid() (PG13+).

-- ---------------------------------------------------------------------------
-- Users, settings, audit
-- ---------------------------------------------------------------------------
CREATE TABLE app_users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email          text NOT NULL UNIQUE,
  password_hash  text NOT NULL,
  role           text NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
  disabled       boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_login_at  timestamptz
);

CREATE TABLE app_settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_by  text,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_log (
  id           bigserial PRIMARY KEY,
  actor        text NOT NULL,              -- 'user:<uuid>', 'bot:<id>', 'system'
  action       text NOT NULL,
  entity_type  text,
  entity_id    text,
  data         jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip           text,
  at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_entity_idx ON audit_log (entity_type, entity_id, at DESC);
CREATE INDEX audit_log_at_idx ON audit_log (at DESC);

-- ---------------------------------------------------------------------------
-- Discovery: trends & topics
-- ---------------------------------------------------------------------------
CREATE TABLE trends (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source          text NOT NULL,           -- 'google_trends_rss', 'news_rss', 'calendar', ...
  keyword         text NOT NULL,
  keyword_norm    text NOT NULL,
  geo             text NOT NULL,           -- ISO country code, e.g. 'US'
  signal          jsonb NOT NULL DEFAULT '{}'::jsonb,  -- traffic, rank, related queries
  source_urls     text[] NOT NULL DEFAULT '{}',
  discovered_at   timestamptz NOT NULL DEFAULT now(),
  discovered_day  date NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')::date,
  UNIQUE (source, geo, keyword_norm, discovered_day)
);
CREATE INDEX trends_discovered_idx ON trends (discovered_at DESC);

CREATE TABLE topics (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title           text NOT NULL,
  normalized_key  text NOT NULL,           -- normalized title used for exact duplicate detection
  fingerprint     text[] NOT NULL DEFAULT '{}', -- token set for fuzzy duplicate detection
  category        text,
  geo             text[] NOT NULL DEFAULT '{}',
  trend_id        uuid REFERENCES trends(id) ON DELETE SET NULL,
  status          text NOT NULL DEFAULT 'new'
                  CHECK (status IN ('new', 'scored', 'qualified', 'rejected', 'duplicate', 'in_production', 'archived')),
  scores          jsonb NOT NULL DEFAULT '{}'::jsonb,
  total_score     numeric(5,2),
  duplicate_of    uuid REFERENCES topics(id) ON DELETE SET NULL,
  decided_by      text,
  notes           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX topics_normalized_key_uq ON topics (normalized_key) WHERE status <> 'duplicate';
CREATE INDEX topics_status_score_idx ON topics (status, total_score DESC);
CREATE INDEX topics_fingerprint_gin ON topics USING gin (fingerprint);

-- ---------------------------------------------------------------------------
-- Productions (one per video) and state machine audit
-- ---------------------------------------------------------------------------
CREATE SEQUENCE production_code_seq START 1;

CREATE TABLE productions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code             text NOT NULL UNIQUE DEFAULT ('TKT-' || lpad(nextval('production_code_seq')::text, 4, '0')),
  topic_id         uuid REFERENCES topics(id) ON DELETE SET NULL,
  title            text NOT NULL,
  format           text NOT NULL DEFAULT 'short'
                   CHECK (format IN ('short', 'extended_short', 'educational', 'long_form')),
  target_duration_s integer NOT NULL DEFAULT 75,
  state            text NOT NULL DEFAULT 'DISCOVERED',
  previous_state   text,                   -- state before PAUSED/FAILED, used for resume
  priority         integer NOT NULL DEFAULT 5,  -- 1 = highest
  current_stage    text,
  last_error       text,
  is_fiction       boolean NOT NULL DEFAULT false,  -- "What If" stories must be labeled
  cost_usd         numeric(10,4) NOT NULL DEFAULT 0,
  budget_usd       numeric(10,4),
  version          integer NOT NULL DEFAULT 0,      -- optimistic concurrency
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX productions_state_idx ON productions (state, priority, created_at);

CREATE TABLE production_transitions (
  id             bigserial PRIMARY KEY,
  production_id  uuid NOT NULL REFERENCES productions(id) ON DELETE CASCADE,
  from_state     text,
  to_state       text NOT NULL,
  actor          text NOT NULL,
  reason         text,
  at             timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX production_transitions_prod_idx ON production_transitions (production_id, at);

-- Persistent checkpoints: a completed stage with the same input hash is never re-run.
CREATE TABLE stage_checkpoints (
  production_id  uuid NOT NULL REFERENCES productions(id) ON DELETE CASCADE,
  stage          text NOT NULL,
  input_hash     text NOT NULL,
  status         text NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'invalidated')),
  output         jsonb,
  attempts       integer NOT NULL DEFAULT 0,
  worker_id      text,
  error          text,
  started_at     timestamptz NOT NULL DEFAULT now(),
  completed_at   timestamptz,
  PRIMARY KEY (production_id, stage)
);

CREATE TABLE production_logs (
  id             bigserial PRIMARY KEY,
  production_id  uuid REFERENCES productions(id) ON DELETE CASCADE,
  bot_id         text,
  level          text NOT NULL CHECK (level IN ('debug', 'info', 'warn', 'error')),
  message        text NOT NULL,
  data           jsonb,
  at             timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX production_logs_prod_idx ON production_logs (production_id, at DESC);
CREATE INDEX production_logs_at_idx ON production_logs (at DESC);

-- ---------------------------------------------------------------------------
-- Research & verification
-- ---------------------------------------------------------------------------
CREATE TABLE research_sources (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  production_id  uuid NOT NULL REFERENCES productions(id) ON DELETE CASCADE,
  url            text NOT NULL,
  domain         text NOT NULL,
  title          text,
  publisher      text,
  source_type    text NOT NULL DEFAULT 'web'
                 CHECK (source_type IN ('government', 'university', 'scientific', 'museum', 'archive', 'paper', 'publication', 'primary', 'encyclopedia', 'web')),
  reliability    numeric(3,2),             -- 0..1
  content_hash   text,
  excerpt        text,
  fetched_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (production_id, url)
);

CREATE TABLE research_documents (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  production_id  uuid NOT NULL REFERENCES productions(id) ON DELETE CASCADE,
  version        integer NOT NULL,
  dossier        jsonb NOT NULL,           -- facts, dates, names, locations, uncertainties
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (production_id, version)
);

CREATE TABLE verified_claims (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  production_id  uuid NOT NULL REFERENCES productions(id) ON DELETE CASCADE,
  claim          text NOT NULL,
  importance     text NOT NULL DEFAULT 'normal' CHECK (importance IN ('critical', 'normal', 'minor')),
  status         text NOT NULL CHECK (status IN ('confirmed', 'disputed', 'unsupported', 'speculative', 'excluded', 'needs_manual_review')),
  confidence     numeric(3,2),
  notes          text,
  verified_by    text,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX verified_claims_prod_idx ON verified_claims (production_id, status);

CREATE TABLE claim_evidence (
  claim_id   uuid NOT NULL REFERENCES verified_claims(id) ON DELETE CASCADE,
  source_id  uuid NOT NULL REFERENCES research_sources(id) ON DELETE CASCADE,
  stance     text NOT NULL CHECK (stance IN ('supports', 'contradicts', 'partial', 'unrelated')),
  excerpt    text,
  PRIMARY KEY (claim_id, source_id)
);

-- ---------------------------------------------------------------------------
-- Scripts & storyboards
-- ---------------------------------------------------------------------------
CREATE TABLE story_scripts (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  production_id       uuid NOT NULL UNIQUE REFERENCES productions(id) ON DELETE CASCADE,
  approved_version_id uuid,
  revision_cycles     integer NOT NULL DEFAULT 0,
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE script_versions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  script_id        uuid NOT NULL REFERENCES story_scripts(id) ON DELETE CASCADE,
  version          integer NOT NULL,
  hook             text,
  hook_candidates  jsonb,
  body             text NOT NULL,
  segments         jsonb NOT NULL DEFAULT '[]'::jsonb,  -- narration segments
  word_count       integer NOT NULL,
  est_duration_s   numeric(6,1),
  author           text NOT NULL,          -- 'model:<provider>/<model>' or 'user:<id>'
  prompt_version   text,
  critic_report    jsonb,
  content_hash     text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (script_id, version)
);
ALTER TABLE story_scripts
  ADD CONSTRAINT story_scripts_approved_fk FOREIGN KEY (approved_version_id) REFERENCES script_versions(id) ON DELETE SET NULL;

CREATE TABLE storyboards (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  production_id      uuid NOT NULL REFERENCES productions(id) ON DELETE CASCADE,
  version            integer NOT NULL,
  script_version_id  uuid REFERENCES script_versions(id) ON DELETE SET NULL,
  schema_version     text NOT NULL,
  document           jsonb NOT NULL,
  valid              boolean NOT NULL,
  validation_errors  jsonb,
  content_hash       text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (production_id, version)
);

CREATE TABLE scenes (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  storyboard_id  uuid NOT NULL REFERENCES storyboards(id) ON DELETE CASCADE,
  scene_key      text NOT NULL,            -- e.g. TKT-0001-S01
  order_index    integer NOT NULL,
  spec           jsonb NOT NULL,
  start_ms       integer,
  duration_ms    integer,
  UNIQUE (storyboard_id, scene_key)
);

-- ---------------------------------------------------------------------------
-- Assets, characters, animation clips
-- ---------------------------------------------------------------------------
CREATE TABLE asset_licenses (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code                  text NOT NULL UNIQUE,  -- 'CC0-1.0', 'CC-BY-4.0', 'kenney', 'original'
  name                  text NOT NULL,
  url                   text,
  commercial_use        boolean NOT NULL,
  attribution_required  boolean NOT NULL,
  modifications_allowed boolean NOT NULL DEFAULT true,
  notes                 text
);

CREATE TABLE assets (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_key          text NOT NULL UNIQUE,  -- stable ID referenced by storyboards
  kind               text NOT NULL CHECK (kind IN ('character', 'prop', 'environment', 'animation', 'texture', 'hdri', 'music', 'sfx', 'font', 'svg')),
  category           text,
  title              text NOT NULL,
  tags               text[] NOT NULL DEFAULT '{}',
  source_name        text NOT NULL,         -- 'kenney', 'quaternius', 'polyhaven', 'procedural', ...
  source_url         text,
  author             text,
  license_id         uuid NOT NULL REFERENCES asset_licenses(id),
  attribution_text   text,
  historical_period  text,
  file_path          text,
  file_hash          text,
  format             text,
  dimensions         jsonb,                 -- bounding box in metres after normalization
  rig                jsonb,
  capabilities       text[] NOT NULL DEFAULT '{}',  -- supported actions
  thumbnail_path     text,
  status             text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'approved', 'rejected', 'retired')),
  metadata           jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assets_kind_status_idx ON assets (kind, status);
CREATE INDEX assets_tags_gin ON assets USING gin (tags);

CREATE TABLE characters (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  character_key  text NOT NULL UNIQUE,
  name           text NOT NULL,
  preset         jsonb NOT NULL,           -- proportions, palette, costume defaults
  base_asset_id  uuid REFERENCES assets(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE animation_clips (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clip_key     text NOT NULL UNIQUE,
  asset_id     uuid REFERENCES assets(id) ON DELETE CASCADE,
  action       text NOT NULL,              -- engine action it implements
  duration_ms  integer,
  loopable     boolean NOT NULL DEFAULT false,
  procedural   boolean NOT NULL DEFAULT false,
  tags         text[] NOT NULL DEFAULT '{}'
);

CREATE TABLE asset_usage (
  asset_id       uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  production_id  uuid NOT NULL REFERENCES productions(id) ON DELETE CASCADE,
  scene_key      text NOT NULL,
  used_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (asset_id, production_id, scene_key)
);

-- ---------------------------------------------------------------------------
-- Media: narration, renders, QA, thumbnails, cloud objects
-- ---------------------------------------------------------------------------
CREATE TABLE narration_segments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  production_id  uuid NOT NULL REFERENCES productions(id) ON DELETE CASCADE,
  segment_index  integer NOT NULL,
  text           text NOT NULL,
  cache_key      text NOT NULL,            -- sha256(provider|voice|params|text)
  provider       text NOT NULL,
  voice          text NOT NULL,
  params         jsonb NOT NULL DEFAULT '{}'::jsonb,
  audio_path     text NOT NULL,
  duration_ms    integer NOT NULL,
  cost_usd       numeric(10,6) NOT NULL DEFAULT 0,
  cached         boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (production_id, segment_index)
);
CREATE INDEX narration_cache_idx ON narration_segments (cache_key);

CREATE TABLE render_outputs (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  production_id  uuid NOT NULL REFERENCES productions(id) ON DELETE CASCADE,
  kind           text NOT NULL CHECK (kind IN ('preview', 'final', 'scene')),
  version        integer NOT NULL,
  file_path      text NOT NULL,
  sha256         text NOT NULL,
  width          integer,
  height         integer,
  fps            numeric(6,3),
  duration_ms    integer,
  video_codec    text,
  audio_codec    text,
  size_bytes     bigint,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (production_id, kind, version)
);

CREATE TABLE quality_reports (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  render_output_id  uuid NOT NULL REFERENCES render_outputs(id) ON DELETE CASCADE,
  passed            boolean NOT NULL,
  checks            jsonb NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE thumbnails (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  production_id  uuid NOT NULL REFERENCES productions(id) ON DELETE CASCADE,
  file_path      text NOT NULL,
  sha256         text NOT NULL,
  score          numeric(5,2),
  evaluation     jsonb,
  selected       boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX thumbnails_one_selected ON thumbnails (production_id) WHERE selected;

CREATE TABLE cloud_objects (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  production_id  uuid REFERENCES productions(id) ON DELETE SET NULL,
  kind           text NOT NULL,            -- 'final_video', 'preview', 'thumbnail', 'captions', 'metadata'
  local_ref_id   uuid,                     -- render_output / thumbnail id
  bucket         text NOT NULL,
  object_key     text NOT NULL,
  size_bytes     bigint NOT NULL,
  sha256         text NOT NULL,
  etag           text,
  uploaded_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz,
  UNIQUE (bucket, object_key)
);

-- ---------------------------------------------------------------------------
-- Approval & publishing
-- ---------------------------------------------------------------------------
CREATE TABLE metadata_versions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  production_id    uuid NOT NULL REFERENCES productions(id) ON DELETE CASCADE,
  version          integer NOT NULL,
  title            text NOT NULL,
  description      text NOT NULL,
  tags             text[] NOT NULL DEFAULT '{}',
  category_id      text NOT NULL DEFAULT '27',   -- YouTube "Education"
  default_language text NOT NULL DEFAULT 'en',
  made_for_kids    boolean NOT NULL DEFAULT false,
  contains_synthetic_media boolean NOT NULL DEFAULT true,
  content_hash     text NOT NULL,
  created_by       text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (production_id, version)
);

-- Approval is bound to exact render bytes (sha256) + exact metadata version + thumbnail.
CREATE TABLE user_approvals (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  production_id        uuid NOT NULL REFERENCES productions(id) ON DELETE CASCADE,
  render_output_id     uuid NOT NULL REFERENCES render_outputs(id),
  render_sha256        text NOT NULL,
  metadata_version_id  uuid NOT NULL REFERENCES metadata_versions(id),
  metadata_hash        text NOT NULL,
  thumbnail_id         uuid REFERENCES thumbnails(id),
  user_id              uuid NOT NULL REFERENCES app_users(id),
  action               text NOT NULL CHECK (action IN ('approve_schedule', 'approve_publish')),
  publish_at           timestamptz,
  valid                boolean NOT NULL DEFAULT true,
  invalidated_reason   text,
  invalidated_at       timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX user_approvals_one_valid ON user_approvals (production_id) WHERE valid;

CREATE TABLE review_decisions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  production_id  uuid NOT NULL REFERENCES productions(id) ON DELETE CASCADE,
  user_id        uuid NOT NULL REFERENCES app_users(id),
  decision       text NOT NULL CHECK (decision IN ('request_revision', 'reject')),
  target_stage   text,
  notes          text,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE publishing_schedules (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  production_id  uuid NOT NULL REFERENCES productions(id) ON DELETE CASCADE,
  approval_id    uuid NOT NULL REFERENCES user_approvals(id),
  publish_at     timestamptz NOT NULL,
  timezone       text NOT NULL DEFAULT 'America/New_York',
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'uploading', 'scheduled', 'published', 'cancelled', 'failed')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX publishing_schedules_due_idx ON publishing_schedules (status, publish_at);

CREATE TABLE youtube_channels (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id         text NOT NULL UNIQUE,
  title              text,
  encrypted_tokens   bytea NOT NULL,        -- AES-256-GCM, key from TOKEN_ENCRYPTION_KEY
  scopes             text[] NOT NULL DEFAULT '{}',
  connected_by       uuid REFERENCES app_users(id),
  connected_at       timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE youtube_videos (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  production_id     uuid NOT NULL REFERENCES productions(id) ON DELETE CASCADE,
  approval_id       uuid NOT NULL REFERENCES user_approvals(id),
  channel_id        text NOT NULL,
  youtube_video_id  text UNIQUE,
  upload_session_uri text,                 -- resumable upload recovery
  privacy_status    text NOT NULL DEFAULT 'private',
  publish_at        timestamptz,
  status            text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'uploading', 'uploaded', 'scheduled', 'published', 'failed')),
  error             text,
  uploaded_at       timestamptz,
  published_at      timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE analytics_snapshots (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  youtube_video_id  text NOT NULL,
  production_id     uuid REFERENCES productions(id) ON DELETE SET NULL,
  period_start      date,
  period_end        date,
  metrics           jsonb NOT NULL,         -- only metrics actually returned by the API
  captured_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX analytics_video_idx ON analytics_snapshots (youtube_video_id, captured_at DESC);

-- ---------------------------------------------------------------------------
-- API usage & costs
-- ---------------------------------------------------------------------------
CREATE TABLE api_usage (
  id             bigserial PRIMARY KEY,
  provider       text NOT NULL,
  model          text,
  bot_id         text,
  production_id  uuid REFERENCES productions(id) ON DELETE SET NULL,
  task           text,
  prompt_version text,
  input_tokens   integer,
  output_tokens  integer,
  units          numeric(12,3),             -- characters for TTS, requests, etc.
  cost_usd       numeric(10,6) NOT NULL DEFAULT 0,
  cached         boolean NOT NULL DEFAULT false,
  success        boolean NOT NULL DEFAULT true,
  latency_ms     integer,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX api_usage_created_idx ON api_usage (created_at DESC);
CREATE INDEX api_usage_prod_idx ON api_usage (production_id);

CREATE TABLE ai_cache (
  cache_key      text PRIMARY KEY,          -- sha256(provider|model|promptVersion|input)
  provider       text NOT NULL,
  model          text NOT NULL,
  response       jsonb NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz
);

-- ---------------------------------------------------------------------------
-- Workers & jobs
-- ---------------------------------------------------------------------------
CREATE TABLE worker_status (
  worker_id      text PRIMARY KEY,
  bot_id         text NOT NULL,
  queue          text NOT NULL,
  pid            integer,
  hostname       text,
  status         text NOT NULL,
  concurrency    integer NOT NULL,
  active_jobs    jsonb NOT NULL DEFAULT '[]'::jsonb,
  processed      integer NOT NULL DEFAULT 0,
  failed         integer NOT NULL DEFAULT 0,
  memory_rss_mb  numeric(10,1),
  cpu_percent    numeric(6,1),
  started_at     timestamptz NOT NULL DEFAULT now(),
  last_beat_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX worker_status_bot_idx ON worker_status (bot_id, last_beat_at DESC);

CREATE TABLE job_runs (
  id             bigserial PRIMARY KEY,
  queue          text NOT NULL,
  job_id         text NOT NULL,
  bot_id         text NOT NULL,
  worker_id      text NOT NULL,
  production_id  uuid REFERENCES productions(id) ON DELETE SET NULL,
  stage          text,
  attempt        integer NOT NULL,
  status         text NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'skipped', 'cancelled')),
  error          text,
  started_at     timestamptz NOT NULL DEFAULT now(),
  finished_at    timestamptz,
  duration_ms    integer
);
CREATE INDEX job_runs_queue_idx ON job_runs (queue, started_at DESC);
CREATE INDEX job_runs_prod_idx ON job_runs (production_id, started_at DESC);

CREATE TABLE dead_letters (
  id             bigserial PRIMARY KEY,
  queue          text NOT NULL,
  job_id         text NOT NULL,
  job_name       text,
  data           jsonb NOT NULL,
  error          text,
  attempts       integer,
  failed_at      timestamptz NOT NULL DEFAULT now(),
  resolved_at    timestamptz,
  resolution     text
);
CREATE INDEX dead_letters_open_idx ON dead_letters (queue) WHERE resolved_at IS NULL;

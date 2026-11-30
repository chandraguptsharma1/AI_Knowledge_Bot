-- Phase 4/5: render specs, narration, artifacts, scene exceptions, render progress.

-- Render-ready storyboards (SDL v2). Source: a human-prepared package or the Storyboard Director.
CREATE TABLE IF NOT EXISTS render_specs (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  production_id  uuid NOT NULL REFERENCES productions(id) ON DELETE CASCADE,
  version        integer NOT NULL,
  source         text NOT NULL CHECK (source IN ('manual', 'storyboard')),
  spec           jsonb NOT NULL,
  -- narration text per segment id: [{segmentId, text}]
  narration      jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- explicit, human-chosen silent demonstration (no narration audio)
  silent         boolean NOT NULL DEFAULT false,
  content_hash   text NOT NULL,
  created_by     text NOT NULL,
  notes          text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (production_id, version)
);

-- Narration segments: provider audio (Sarvam), supplied files (manual) — never fabricated.
ALTER TABLE narration_segments
  ADD COLUMN IF NOT EXISTS segment_key     text,
  ADD COLUMN IF NOT EXISTS sha256          text,
  ADD COLUMN IF NOT EXISTS duration_source text NOT NULL DEFAULT 'ffprobe',
  ADD COLUMN IF NOT EXISTS request_id      text,
  ADD COLUMN IF NOT EXISTS characters      integer,
  ADD COLUMN IF NOT EXISTS spec_version    integer;
ALTER TABLE narration_segments DROP CONSTRAINT IF EXISTS narration_segments_production_id_segment_index_key;
CREATE UNIQUE INDEX IF NOT EXISTS narration_segments_prod_key_uq ON narration_segments (production_id, segment_key, spec_version);

-- Versioned media artifacts produced by the media workers (content hashed).
CREATE TABLE IF NOT EXISTS media_artifacts (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  production_id  uuid NOT NULL REFERENCES productions(id) ON DELETE CASCADE,
  kind           text NOT NULL CHECK (kind IN ('compiled_plan', 'timeline', 'captions_srt', 'soundtrack', 'preview', 'video_raw', 'final', 'thumbnail', 'contact_sheet', 'qa_report')),
  version        integer NOT NULL,
  input_hash     text NOT NULL,
  file_path      text,
  sha256         text,
  size_bytes     bigint,
  metadata       jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (production_id, kind, version)
);
CREATE INDEX IF NOT EXISTS media_artifacts_lookup ON media_artifacts (production_id, kind, input_hash);

-- Scenes the compiler could not render faithfully (missing essential asset, period mismatch…).
CREATE TABLE IF NOT EXISTS scene_exceptions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  production_id  uuid NOT NULL REFERENCES productions(id) ON DELETE CASCADE,
  spec_version   integer NOT NULL,
  scene_id       text,
  issues         jsonb NOT NULL,
  status         text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  resolved_by    text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  resolved_at    timestamptz
);
CREATE INDEX IF NOT EXISTS scene_exceptions_open ON scene_exceptions (production_id) WHERE status = 'open';

-- Live render progress (real frame counts written by the render worker).
CREATE TABLE IF NOT EXISTS render_progress (
  production_id  uuid NOT NULL REFERENCES productions(id) ON DELETE CASCADE,
  kind           text NOT NULL,
  frame          integer NOT NULL,
  total          integer NOT NULL,
  scene_id       text,
  phase          text NOT NULL,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (production_id, kind)
);

-- Asset registry additions.
ALTER TABLE assets
  ADD COLUMN IF NOT EXISTS license_check jsonb,
  ADD COLUMN IF NOT EXISTS optimized_path text,
  ADD COLUMN IF NOT EXISTS presets text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS periods text[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS assets_file_hash_idx ON assets (file_hash);
CREATE INDEX IF NOT EXISTS assets_tags_gin ON assets USING gin (tags);
ALTER TABLE assets DROP CONSTRAINT IF EXISTS assets_kind_check;
ALTER TABLE assets ADD CONSTRAINT assets_kind_check CHECK (kind IN ('character', 'prop', 'environment', 'animation', 'texture', 'hdri', 'music', 'sfx', 'font', 'svg'));

INSERT INTO asset_licenses (code, name, url, commercial_use, attribution_required, modifications_allowed, notes) VALUES
  ('OFL-1.1', 'SIL Open Font License 1.1', 'https://openfontlicense.org', true, false, true, 'Fonts; may be embedded/used in videos.')
ON CONFLICT (code) DO NOTHING;

INSERT INTO app_settings (key, value, updated_by) VALUES
  -- Voice. Model/speaker values must come from the provider's current documentation;
  -- null speaker = provider default. See docs/API_SETUP.md.
  ('voice.provider', '"sarvam"'::jsonb, 'system'),
  ('voice.sarvam', '{"model":"bulbul:v3","speaker":null,"language_code":"en-IN","pace":1.0,"pitch":0.0,"loudness":1.0,"speech_sample_rate":24000,"enable_preprocessing":true,"price_inr_per_1k_chars":3.0}'::jsonb, 'system'),
  ('render.workers', '0'::jsonb, 'system'),
  ('render.encoder', '"libx264"'::jsonb, 'system'),
  ('render.final_size', '{"width":1080,"height":1920}'::jsonb, 'system'),
  ('render.preview_size', '{"width":540,"height":960}'::jsonb, 'system')
ON CONFLICT (key) DO NOTHING;

-- Benchmark-based default (docs/RENDER_BENCHMARK.md, 2026-11-30).
UPDATE app_settings SET value = '"lite"'::jsonb, updated_by = 'system'
 WHERE key = 'render.preset';
UPDATE app_settings SET value = '"benchmark 2026-11-30: lite 1080x1920 at 1.18x real time vs standard 0.4x on Intel UHD"'::jsonb, updated_by = 'system'
 WHERE key = 'render.preset_source';

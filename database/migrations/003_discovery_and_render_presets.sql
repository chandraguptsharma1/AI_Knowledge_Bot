-- Phase 2 (content discovery) + V1 lightweight rendering strategy settings.

-- Topic aggregation: how often a topic was seen, where, and its raw signals.
ALTER TABLE topics
  ADD COLUMN IF NOT EXISTS mention_count  integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS last_seen_at   timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS signal         jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS source_urls    text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS score_method   text,
  ADD COLUMN IF NOT EXISTS scored_at      timestamptz,
  ADD COLUMN IF NOT EXISTS duplicate_reason text;

CREATE INDEX IF NOT EXISTS topics_created_idx ON topics (created_at DESC);
CREATE INDEX IF NOT EXISTS trends_source_idx ON trends (source, discovered_at DESC);

-- One row per discovery run per source, for health and auditing.
CREATE TABLE IF NOT EXISTS trend_scan_runs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id        text,
  source_id     text NOT NULL,
  source_type   text NOT NULL,
  status        text NOT NULL CHECK (status IN ('ok', 'error', 'skipped')),
  http_status   integer,
  items_seen    integer NOT NULL DEFAULT 0,
  trends_new    integer NOT NULL DEFAULT 0,
  topics_new    integer NOT NULL DEFAULT 0,
  duplicates    integer NOT NULL DEFAULT 0,
  error         text,
  duration_ms   integer,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS trend_scan_runs_created_idx ON trend_scan_runs (created_at DESC);

INSERT INTO app_settings (key, value, updated_by) VALUES
  -- Only these feeds are ever fetched by the Trend Hunter (no link following).
  ('trends.sources', '[
     {"id":"gt-us","type":"google_trends","geo":"US","url":"https://trends.google.com/trending/rss?geo=US","enabled":true},
     {"id":"gt-gb","type":"google_trends","geo":"GB","url":"https://trends.google.com/trending/rss?geo=GB","enabled":true},
     {"id":"gt-ca","type":"google_trends","geo":"CA","url":"https://trends.google.com/trending/rss?geo=CA","enabled":true},
     {"id":"gt-au","type":"google_trends","geo":"AU","url":"https://trends.google.com/trending/rss?geo=AU","enabled":true},
     {"id":"wiki-onthisday","type":"wikimedia_onthisday","geo":"GLOBAL","url":"https://api.wikimedia.org/feed/v1/wikipedia/en/onthisday/selected/{MM}/{DD}","enabled":true,"maxItems":15},
     {"id":"nasa-news","type":"rss","geo":"GLOBAL","url":"https://www.nasa.gov/news-release/feed/","enabled":true,"categoryHint":"space_mysteries","maxItems":15},
     {"id":"smithsonian","type":"rss","geo":"GLOBAL","url":"https://www.smithsonianmag.com/rss/latest_articles/","enabled":true,"maxItems":15},
     {"id":"sciencedaily","type":"rss","geo":"GLOBAL","url":"https://www.sciencedaily.com/rss/top/science.xml","enabled":true,"categoryHint":"scientific_discoveries","maxItems":15},
     {"id":"bbc-science","type":"rss","geo":"GB","url":"https://feeds.bbci.co.uk/news/science_and_environment/rss.xml","enabled":true,"maxItems":15}
   ]'::jsonb, 'system'),
  ('trends.scheduler_enabled', 'true'::jsonb, 'system'),
  ('topics.duplicate_jaccard', '0.6'::jsonb, 'system'),
  ('topics.dedup_window_days', '120'::jsonb, 'system'),
  -- When true, Topic Intelligence creates productions for qualified topics automatically
  -- (bounded by production.max_active). Off until the downstream pipeline exists.
  ('topics.auto_promote', 'false'::jsonb, 'system'),

  -- V1 lightweight rendering strategy (ARCHITECTURE.md D13–D16).
  ('render.preset', '"lite"'::jsonb, 'system'),
  ('render.preset_source', '"default (benchmark pending)"'::jsonb, 'system'),
  ('render.preview', '{"width":540,"height":960,"fps":30,"crf":28}'::jsonb, 'system'),
  ('render.presets', '{
     "lite":      {"label":"Lite","description":"SVG characters, layered 2.5D backgrounds, basic animation","backend":"svg2d","width":1080,"height":1920,"fps":30,"fallbackWidth":720,"fallbackHeight":1280,"shadows":"none","maxLayers":6,"threeEnvironments":false},
     "standard":  {"label":"Standard","description":"SVG or lightweight 3D characters in low-poly Three.js environments","backend":"three-lowpoly","width":1080,"height":1920,"fps":30,"fallbackWidth":720,"fallbackHeight":1280,"shadows":"contact","maxLayers":6,"threeEnvironments":true,"maxTriangles":150000},
     "cinematic": {"label":"Cinematic","description":"Advanced 3D assets, lighting and effects (future hardware / remote worker)","backend":"three-cinematic","width":1080,"height":1920,"fps":30,"shadows":"soft","threeEnvironments":true,"requiresGpu":true}
   }'::jsonb, 'system'),
  ('render.encoder', '{"prefer":["h264_qsv","h264_nvenc","h264_amf"],"fallback":"libx264","preset":"medium"}'::jsonb, 'system')
ON CONFLICT (key) DO NOTHING;

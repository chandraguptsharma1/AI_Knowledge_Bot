-- Additive Phase 2B/3A persistence; no credentials belong in these tables.
CREATE TABLE ai_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), provider text NOT NULL, model text NOT NULL,
 bot_id text NOT NULL, production_id uuid REFERENCES productions(id) ON DELETE SET NULL,
 prompt_version text NOT NULL, cache_key text NOT NULL,
 status text NOT NULL CHECK(status IN ('reserved','success','failed','cached')),
 reserved_usd numeric(14,8) NOT NULL DEFAULT 0, cost_usd numeric(14,8),
 cost_basis text, input_tokens integer, output_tokens integer, error_code text,
 created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz
);
CREATE INDEX ai_requests_budget_idx ON ai_requests(created_at, production_id);
CREATE TABLE ai_provider_health (
 provider text PRIMARY KEY, failures integer NOT NULL DEFAULT 0,
 open_until timestamptz, rate_limited_until timestamptz, checked_at timestamptz,
 status text NOT NULL DEFAULT 'untested'
);
CREATE TABLE source_cache (
 url text PRIMARY KEY, final_url text NOT NULL, content_hash text NOT NULL,
 title text NOT NULL, publisher text, published_at text, content text NOT NULL,
 fetched_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL
);
ALTER TABLE research_sources ADD COLUMN content text, ADD COLUMN published_at text;
ALTER TABLE topics ADD COLUMN ai_assessment jsonb;
ALTER TABLE verified_claims ADD COLUMN claim_key text, ADD COLUMN verification_status text
 CHECK(verification_status IN ('VERIFIED','PARTIALLY_VERIFIED','DISPUTED','UNSUPPORTED','REQUIRES_MANUAL_REVIEW'));
CREATE TABLE intelligence_artifacts (
 production_id uuid NOT NULL REFERENCES productions(id) ON DELETE CASCADE,
 stage text NOT NULL, input_hash text NOT NULL, document jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(production_id, stage, input_hash)
);
INSERT INTO app_settings(key,value,updated_by) VALUES
 ('ai.config','{"paused":false,"providers":[],"models":[],"assignments":{},"dailyUsd":2,"monthlyUsd":20,"productionUsd":1,"retries":1,"timeoutMs":60000,"cacheHours":168,"circuitFailures":3,"circuitCooldownMs":60000}'::jsonb,'system'),
 ('research.config','{"maxSources":6,"maxBytes":2000000,"timeoutMs":20000,"cacheHours":72,"allowedDomains":[],"search":[]}'::jsonb,'system'),
 ('story.config','{"wordsPerMinute":145,"maxRevisions":2}'::jsonb,'system'),
 ('topics.ai_enabled','false'::jsonb,'system'),
 ('topics.live_quality_validated','false'::jsonb,'system'),
 ('topics.promotion_limits','{"daily":3,"minScore":75,"researchQueue":5,"categories":[]}'::jsonb,'system')
ON CONFLICT(key) DO NOTHING;
UPDATE app_settings SET value='false'::jsonb WHERE key='topics.auto_promote';

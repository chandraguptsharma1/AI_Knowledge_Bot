-- Default runtime settings. Editable from the dashboard Settings page.
INSERT INTO app_settings (key, value, updated_by) VALUES
  ('production.global_pause',   'false'::jsonb, 'system'),
  ('publishing.emergency_stop', 'false'::jsonb, 'system'),
  ('production.target_countries', '["US","GB","CA","AU"]'::jsonb, 'system'),
  ('production.categories', '["unusual_history","forgotten_inventions","scientific_discoveries","space_mysteries","true_stories","human_achievements","historical_mysteries","geography","psychology","economics","technology","ancient_civilizations","what_if_fiction"]'::jsonb, 'system'),
  ('production.default_format', '"short"'::jsonb, 'system'),
  ('production.short_duration_s', '{"min":60,"max":90,"target":75}'::jsonb, 'system'),
  ('production.max_active', '6'::jsonb, 'system'),
  ('topics.qualify_threshold', '62'::jsonb, 'system'),
  ('topics.score_weights', '{"trending":25,"audience":20,"storytelling":20,"sources":15,"animation":10,"originality":10}'::jsonb, 'system'),
  ('trends.interval_minutes', '120'::jsonb, 'system'),
  ('budget.daily_usd', '3'::jsonb, 'system'),
  ('budget.monthly_usd', '60'::jsonb, 'system'),
  ('budget.per_video_usd', '0.75'::jsonb, 'system'),
  ('ai.generative_media_enabled', 'false'::jsonb, 'system'),
  ('script.max_revision_cycles', '2'::jsonb, 'system'),
  ('render.short', '{"width":1080,"height":1920,"fps":30,"videoCodec":"h264","audioCodec":"aac","pixelFormat":"yuv420p","crf":18}'::jsonb, 'system'),
  ('render.long', '{"width":1920,"height":1080,"fps":30,"videoCodec":"h264","audioCodec":"aac","pixelFormat":"yuv420p","crf":18}'::jsonb, 'system'),
  ('publishing.owner_timezone', '"Asia/Kolkata"'::jsonb, 'system'),
  ('publishing.audience_timezone', '"America/New_York"'::jsonb, 'system'),
  ('publishing.slots', '["11:00","17:00"]'::jsonb, 'system'),
  ('workers.concurrency', '{}'::jsonb, 'system'),
  ('workers.resource_budget', '{"cpu":2,"api":8,"io":6}'::jsonb, 'system')
ON CONFLICT (key) DO NOTHING;

INSERT INTO asset_licenses (code, name, url, commercial_use, attribution_required, modifications_allowed, notes) VALUES
  ('CC0-1.0', 'Creative Commons Zero 1.0', 'https://creativecommons.org/publicdomain/zero/1.0/', true, false, true, 'Kenney, Quaternius, Poly Haven publish under CC0.'),
  ('CC-BY-4.0', 'Creative Commons Attribution 4.0', 'https://creativecommons.org/licenses/by/4.0/', true, true, true, 'Attribution must appear in video description.'),
  ('original', 'Original work of The Knowledge Tales', NULL, true, false, true, 'Procedural or in-house assets.'),
  ('public-domain', 'Public domain (verified)', NULL, true, false, true, 'e.g. NASA media, Smithsonian Open Access CC0 items. Verify per item.'),
  ('CC-BY-NC-4.0', 'Creative Commons Attribution-NonCommercial 4.0', 'https://creativecommons.org/licenses/by-nc/4.0/', false, true, true, 'NOT allowed in production (monetized channel).')
ON CONFLICT (code) DO NOTHING;

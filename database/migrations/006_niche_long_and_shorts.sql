-- Niche topic discovery (students, Gen Z traders, business, money-making, IT & AI),
-- 2:58 (178s) long-form default production format, and automated Shorts artifacts.

ALTER TABLE media_artifacts DROP CONSTRAINT IF EXISTS media_artifacts_kind_check;
ALTER TABLE media_artifacts ADD CONSTRAINT media_artifacts_kind_check CHECK (
  kind IN (
    'compiled_plan', 'timeline', 'captions_srt', 'soundtrack', 'preview',
    'video_raw', 'final', 'thumbnail', 'contact_sheet', 'qa_report',
    'short_clip', 'short_captions', 'shorts_manifest'
  )
);

ALTER TABLE render_outputs DROP CONSTRAINT IF EXISTS render_outputs_kind_check;
ALTER TABLE render_outputs ADD CONSTRAINT render_outputs_kind_check CHECK (
  kind IN ('preview', 'final', 'scene', 'short_clip')
);

INSERT INTO app_settings (key, value, updated_by) VALUES
  ('trends.sources', '[
     {"id":"gt-in","type":"google_trends","geo":"IN","url":"https://trends.google.com/trending/rss?geo=IN","enabled":true,"maxItems":25},
     {"id":"gt-us","type":"google_trends","geo":"US","url":"https://trends.google.com/trending/rss?geo=US","enabled":true,"maxItems":25},
     {"id":"gt-gb","type":"google_trends","geo":"GB","url":"https://trends.google.com/trending/rss?geo=GB","enabled":true,"maxItems":25},
     {"id":"techcrunch-ai","type":"rss","geo":"GLOBAL","url":"https://techcrunch.com/category/artificial-intelligence/feed/","enabled":true,"categoryHint":"it_ai","maxItems":15},
     {"id":"hacker-news","type":"rss","geo":"GLOBAL","url":"https://hnrss.org/frontpage","enabled":true,"categoryHint":"it_ai","maxItems":20},
     {"id":"venturebeat-ai","type":"rss","geo":"GLOBAL","url":"https://venturebeat.com/category/ai/feed/","enabled":true,"categoryHint":"it_ai","maxItems":15},
     {"id":"cnbc-markets","type":"rss","geo":"US","url":"https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10000664","enabled":true,"categoryHint":"genz_trading","maxItems":15},
     {"id":"coindesk","type":"rss","geo":"GLOBAL","url":"https://www.coindesk.com/arc/outboundfeeds/rss/","enabled":true,"categoryHint":"genz_trading","maxItems":15},
     {"id":"entrepreneur","type":"rss","geo":"GLOBAL","url":"https://www.entrepreneur.com/latest.rss","enabled":true,"categoryHint":"business_founders","maxItems":15},
     {"id":"inc-business","type":"rss","geo":"US","url":"https://www.inc.com/rss/","enabled":true,"categoryHint":"business_founders","maxItems":15}
   ]'::jsonb, 'migration:006'),
  ('production.target_countries', '["IN","US","GB","CA","AU"]'::jsonb, 'migration:006'),
  ('production.categories', '["it_ai","genz_trading","business_founders","money_making","students_career"]'::jsonb, 'migration:006'),
  ('topics.niche_filter', '{"enabled":true,"requireNicheMatch":true,"audiences":["students","genz_traders","businessmen","money_making","it_ai"]}'::jsonb, 'migration:006'),
  ('production.default_format', '"long_form"'::jsonb, 'migration:006'),
  ('production.long_duration_s', '{"min":165,"max":185,"target":178}'::jsonb, 'migration:006'),
  ('production.short_duration_s', '{"min":25,"max":58,"target":45}'::jsonb, 'migration:006'),
  ('production.auto_shorts', '{"enabled":true,"maxShorts":3,"minSeconds":25,"maxSeconds":58,"targetSeconds":45,"minSourceSeconds":60}'::jsonb, 'migration:006')
ON CONFLICT (key) DO UPDATE
  SET value = EXCLUDED.value,
      updated_by = EXCLUDED.updated_by,
      updated_at = now();

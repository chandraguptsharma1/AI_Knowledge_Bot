-- Replace rate-limited VentureBeat feed with reliable IT/AI/developer feeds.
INSERT INTO app_settings (key, value, updated_by) VALUES
  ('trends.sources', '[
     {"id":"gt-in","type":"google_trends","geo":"IN","url":"https://trends.google.com/trending/rss?geo=IN","enabled":true,"maxItems":25},
     {"id":"gt-us","type":"google_trends","geo":"US","url":"https://trends.google.com/trending/rss?geo=US","enabled":true,"maxItems":25},
     {"id":"gt-gb","type":"google_trends","geo":"GB","url":"https://trends.google.com/trending/rss?geo=GB","enabled":true,"maxItems":25},
     {"id":"techcrunch-ai","type":"rss","geo":"GLOBAL","url":"https://techcrunch.com/category/artificial-intelligence/feed/","enabled":true,"categoryHint":"it_ai","maxItems":15},
     {"id":"hacker-news","type":"rss","geo":"GLOBAL","url":"https://hnrss.org/frontpage","enabled":true,"categoryHint":"it_ai","maxItems":20},
     {"id":"arstechnica-tech","type":"rss","geo":"GLOBAL","url":"https://feeds.arstechnica.com/arstechnica/technology-lab","enabled":true,"categoryHint":"it_ai","maxItems":15},
     {"id":"mit-tech-review","type":"rss","geo":"GLOBAL","url":"https://www.technologyreview.com/feed/","enabled":true,"categoryHint":"it_ai","maxItems":15},
     {"id":"devto-ai","type":"rss","geo":"GLOBAL","url":"https://dev.to/feed/tag/ai","enabled":true,"categoryHint":"students_career","maxItems":15},
     {"id":"cnbc-markets","type":"rss","geo":"US","url":"https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10000664","enabled":true,"categoryHint":"genz_trading","maxItems":15},
     {"id":"coindesk","type":"rss","geo":"GLOBAL","url":"https://www.coindesk.com/arc/outboundfeeds/rss/","enabled":true,"categoryHint":"genz_trading","maxItems":15},
     {"id":"entrepreneur","type":"rss","geo":"GLOBAL","url":"https://www.entrepreneur.com/latest.rss","enabled":true,"categoryHint":"business_founders","maxItems":15},
     {"id":"inc-business","type":"rss","geo":"US","url":"https://www.inc.com/rss/","enabled":true,"categoryHint":"business_founders","maxItems":15}
   ]'::jsonb, 'migration:007')
ON CONFLICT (key) DO UPDATE
  SET value = EXCLUDED.value,
      updated_by = EXCLUDED.updated_by,
      updated_at = now();

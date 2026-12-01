-- Enable automatic SDL v2 render package generation & media handoff when Storyboard Director finishes.
INSERT INTO app_settings (key, value, updated_by) VALUES
  ('pipeline.auto_media_from_storyboard', 'true'::jsonb, 'migration:008')
ON CONFLICT (key) DO UPDATE
  SET value = EXCLUDED.value,
      updated_by = EXCLUDED.updated_by,
      updated_at = now();

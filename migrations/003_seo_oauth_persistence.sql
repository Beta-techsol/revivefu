-- Safe, idempotent migration for persistent Google Search Console & GA4 OAuth storage.
-- Preserves all existing integration rows and encrypted tokens.

ALTER TABLE seo_integrations ADD COLUMN IF NOT EXISTS account_id TEXT;
ALTER TABLE seo_integrations ADD COLUMN IF NOT EXISTS connection_status VARCHAR(32) NOT NULL DEFAULT 'disconnected';
ALTER TABLE seo_integrations ADD COLUMN IF NOT EXISTS last_refresh_at TIMESTAMP;

-- Backfill connection_status and last_refresh_at from existing columns where present
UPDATE seo_integrations
SET connection_status = CASE
    WHEN COALESCE(metadata->>'connectionState', '') IN (
      'connected', 'refreshing', 'reconnection_required',
      'configuration_missing', 'permission_error', 'temporarily_unavailable', 'disconnected'
    ) THEN metadata->>'connectionState'
    WHEN is_connected = true AND encrypted_refresh_token IS NOT NULL THEN 'connected'
    WHEN is_connected = false AND encrypted_refresh_token IS NOT NULL THEN 'reconnection_required'
    ELSE 'disconnected'
  END
WHERE connection_status IS NULL OR connection_status = 'disconnected';

UPDATE seo_integrations
SET last_refresh_at = COALESCE(
    NULLIF(metadata->>'lastRefreshAt', '')::timestamp,
    last_verified_at
  )
WHERE last_refresh_at IS NULL
  AND (metadata->>'lastRefreshAt' IS NOT NULL OR (is_connected = true AND last_verified_at IS NOT NULL));

CREATE INDEX IF NOT EXISTS idx_seo_integrations_status ON seo_integrations(connection_status);

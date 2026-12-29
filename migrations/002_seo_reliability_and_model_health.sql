-- Safe, idempotent migration for Revive AI SEO Center reliability architecture.
-- Adds persistent checkpoint recovery columns on seo_daily_runs and a cross-request
-- seo_model_health table for circuit-breaking and latency/success-rate tracking.
-- Never drops tables or deletes existing SEO data.

ALTER TABLE seo_daily_runs
  ADD COLUMN IF NOT EXISTS preview_status VARCHAR(32) NOT NULL DEFAULT 'pending';

ALTER TABLE seo_daily_runs
  ADD COLUMN IF NOT EXISTS generated_at TIMESTAMP;

ALTER TABLE seo_daily_runs
  ADD COLUMN IF NOT EXISTS attempts_count INTEGER NOT NULL DEFAULT 0;

ALTER TABLE seo_daily_runs
  ADD COLUMN IF NOT EXISTS last_checkpoint_at TIMESTAMP;

ALTER TABLE seo_daily_runs
  ADD COLUMN IF NOT EXISTS completed_stages JSONB NOT NULL DEFAULT '[]';

-- Backfill preview_status safely for existing completed/awaiting rows without overwriting custom states
UPDATE seo_daily_runs
SET preview_status = 'ready'
WHERE status IN ('awaiting_approval', 'approved')
  AND generated_payload IS NOT NULL
  AND (preview_status IS NULL OR preview_status = 'pending');

CREATE TABLE IF NOT EXISTS seo_model_health (
  model TEXT PRIMARY KEY,
  tier VARCHAR(32) NOT NULL DEFAULT 'capable',
  success_count INTEGER NOT NULL DEFAULT 0,
  failure_count INTEGER NOT NULL DEFAULT 0,
  timeout_count INTEGER NOT NULL DEFAULT 0,
  rate_limit_count INTEGER NOT NULL DEFAULT 0,
  unavailable_count INTEGER NOT NULL DEFAULT 0,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  avg_latency_ms INTEGER,
  last_latency_ms INTEGER,
  last_error_code VARCHAR(64),
  last_error_message TEXT,
  cooldown_until TIMESTAMP,
  last_success_at TIMESTAMP,
  last_failure_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_seo_model_health_cooldown ON seo_model_health(cooldown_until);
CREATE INDEX IF NOT EXISTS idx_seo_daily_runs_updated_at ON seo_daily_runs(updated_at DESC);

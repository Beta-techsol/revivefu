-- Revive AI SEO Center - Neon PostgreSQL Schema Migration
-- Preserves all existing tables and product IDs/slugs/images

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. SEO Settings
CREATE TABLE IF NOT EXISTS seo_settings (
    id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    gemini_model VARCHAR(100) NOT NULL DEFAULT 'gemini-4-hydrogen',
    target_category_slugs JSONB NOT NULL DEFAULT '["office", "office-furniture"]',
    target_category_ids JSONB NOT NULL DEFAULT '[]',
    excluded_category_slugs JSONB NOT NULL DEFAULT '["home", "home-furniture", "gaming", "gaming-furniture", "study", "study-furniture", "bed-room", "bedroom", "living-room", "dining", "home-decor"]',
    reoptimize_after_days INTEGER NOT NULL DEFAULT 90,
    research_cache_hours INTEGER NOT NULL DEFAULT 24,
    brand_voice_notes TEXT NOT NULL DEFAULT 'Write clear, warm, practical furniture copy for Pakistani home-office and corporate buyers. Emphasize ergonomics, durability, materials, and exact specifications without hype or clichés.',
    include_brand_in_title BOOLEAN NOT NULL DEFAULT true,
    updated_by VARCHAR(255),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO seo_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- 2. SEO Integrations (GSC & GA4 encrypted tokens and connection state)
CREATE TABLE IF NOT EXISTS seo_integrations (
    provider VARCHAR(32) PRIMARY KEY CHECK (provider IN ('gsc', 'ga4')),
    is_connected BOOLEAN NOT NULL DEFAULT false,
    encrypted_refresh_token TEXT,
    encrypted_access_token TEXT,
    token_expires_at TIMESTAMP,
    scope TEXT,
    account_email VARCHAR(255),
    site_url VARCHAR(500),
    property_id VARCHAR(100),
    last_verified_at TIMESTAMP,
    last_error TEXT,
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 3. Daily SEO Runs (Asia/Karachi calendar date concurrency + quota enforcement)
CREATE TABLE IF NOT EXISTS seo_daily_runs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    run_date DATE NOT NULL, -- Asia/Karachi YYYY-MM-DD
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    status VARCHAR(32) NOT NULL CHECK (status IN ('processing', 'awaiting_approval', 'approved', 'rejected', 'failed')),
    selection_reason VARCHAR(255),
    ai_provider VARCHAR(64) NOT NULL DEFAULT 'google-gemini',
    ai_model VARCHAR(100) NOT NULL,
    gsc_used BOOLEAN NOT NULL DEFAULT false,
    ga4_used BOOLEAN NOT NULL DEFAULT false,
    before_snapshot JSONB NOT NULL DEFAULT '{}',
    generated_payload JSONB,
    validation_report JSONB,
    score_before INTEGER DEFAULT 0,
    score_after INTEGER DEFAULT 0,
    error_message TEXT,
    initiated_by VARCHAR(255),
    approved_by VARCHAR(255),
    started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    completed_at TIMESTAMP,
    approved_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Enforce at most ONE active processing, awaiting_approval, or approved run per Pakistan calendar day
CREATE UNIQUE INDEX IF NOT EXISTS idx_seo_daily_runs_one_active_per_day
    ON seo_daily_runs(run_date)
    WHERE status IN ('processing', 'awaiting_approval', 'approved');

CREATE INDEX IF NOT EXISTS idx_seo_daily_runs_date ON seo_daily_runs(run_date DESC);
CREATE INDEX IF NOT EXISTS idx_seo_daily_runs_product ON seo_daily_runs(product_id);
CREATE INDEX IF NOT EXISTS idx_seo_daily_runs_status ON seo_daily_runs(status);

-- 4. Approved Product SEO Metadata (per-product rich SEO state)
CREATE TABLE IF NOT EXISTS seo_metadata (
    product_id UUID PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
    seo_title VARCHAR(255),
    meta_description TEXT,
    focus_keyword VARCHAR(255),
    secondary_keywords JSONB DEFAULT '[]',
    long_tail_keywords JSONB DEFAULT '[]',
    semantic_keywords JSONB DEFAULT '[]',
    short_description TEXT,
    optimized_description TEXT,
    image_alt_texts JSONB DEFAULT '[]',
    faqs JSONB DEFAULT '[]',
    canonical_url VARCHAR(500),
    search_intent VARCHAR(100),
    seo_score INTEGER DEFAULT 0,
    score_breakdown JSONB DEFAULT '{}',
    technical_audit JSONB DEFAULT '{}',
    last_run_id UUID REFERENCES seo_daily_runs(id) ON DELETE SET NULL,
    last_model VARCHAR(100),
    last_optimized_at TIMESTAMP,
    approved_by VARCHAR(255),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_seo_metadata_last_optimized ON seo_metadata(last_optimized_at);
CREATE INDEX IF NOT EXISTS idx_seo_metadata_score ON seo_metadata(seo_score);

-- 5. Optimization History & Restore Trail
CREATE TABLE IF NOT EXISTS seo_optimization_history (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    run_id UUID REFERENCES seo_daily_runs(id) ON DELETE SET NULL,
    previous_fields JSONB NOT NULL,
    new_fields JSONB NOT NULL,
    generated_keywords JSONB DEFAULT '{}',
    score_before INTEGER DEFAULT 0,
    score_after INTEGER DEFAULT 0,
    ai_provider VARCHAR(64) NOT NULL DEFAULT 'google-gemini',
    ai_model VARCHAR(100) NOT NULL,
    approval_status VARCHAR(32) NOT NULL CHECK (approval_status IN ('approved', 'rejected', 'restored')),
    restored_from_id UUID REFERENCES seo_optimization_history(id) ON DELETE SET NULL,
    admin_id VARCHAR(255),
    admin_email VARCHAR(255),
    notes TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_seo_history_product ON seo_optimization_history(product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_seo_history_created ON seo_optimization_history(created_at DESC);

-- 6. Keyword Research Cache (GSC, GA4, Autocomplete, Semantic Analysis)
CREATE TABLE IF NOT EXISTS seo_keyword_research (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    focus_keyword VARCHAR(255),
    secondary_keywords JSONB DEFAULT '[]',
    long_tail_keywords JSONB DEFAULT '[]',
    semantic_keywords JSONB DEFAULT '[]',
    search_intent VARCHAR(100),
    entities JSONB DEFAULT '[]',
    user_questions JSONB DEFAULT '[]',
    intent_gaps JSONB DEFAULT '[]',
    gsc_data JSONB DEFAULT '{}',
    ga4_data JSONB DEFAULT '{}',
    autocomplete_suggestions JSONB DEFAULT '[]',
    data_sources JSONB DEFAULT '[]',
    insufficient_gsc_data BOOLEAN NOT NULL DEFAULT true,
    expires_at TIMESTAMP NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_seo_research_product ON seo_keyword_research(product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_seo_research_expires ON seo_keyword_research(expires_at);

-- 7. Internal Linking Suggestions
CREATE TABLE IF NOT EXISTS seo_internal_links (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    run_id UUID REFERENCES seo_daily_runs(id) ON DELETE SET NULL,
    target_type VARCHAR(32) NOT NULL CHECK (target_type IN ('category', 'product', 'blog')),
    target_id VARCHAR(255),
    target_title VARCHAR(255) NOT NULL,
    target_url VARCHAR(500) NOT NULL,
    anchor_text VARCHAR(255) NOT NULL,
    relevance_reason TEXT,
    is_approved BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_seo_internal_links_product ON seo_internal_links(product_id);

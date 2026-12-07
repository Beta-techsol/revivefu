-- Revive AI SEO Center - Neon PostgreSQL Idempotent Schema Migration
-- Dynamically matches the actual products.id column type (INTEGER, BIGINT, UUID, VARCHAR, TEXT)
-- Preserves all existing tables, product records, slugs, images, and SEO history (no ON DELETE CASCADE)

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

DO $$
DECLARE
    product_id_type TEXT;
    product_id_udt TEXT;
    seo_table TEXT;
    curr_udt TEXT;
    row_cnt INTEGER;
    fk_rec RECORD;
BEGIN
    SELECT
        CASE
            WHEN udt_name = 'uuid' OR data_type = 'uuid' THEN 'UUID'
            WHEN udt_name = 'int8' OR data_type = 'bigint' THEN 'BIGINT'
            WHEN udt_name = 'int2' OR data_type = 'smallint' THEN 'SMALLINT'
            WHEN udt_name = 'int4' OR data_type = 'integer' THEN 'INTEGER'
            WHEN data_type = 'character varying' THEN 'VARCHAR(' || COALESCE(character_maximum_length, 255) || ')'
            WHEN data_type = 'text' THEN 'TEXT'
            ELSE 'INTEGER'
        END,
        udt_name
    INTO product_id_type, product_id_udt
    FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'products'
      AND column_name = 'id'
    LIMIT 1;

    IF product_id_type IS NULL THEN
        RAISE EXCEPTION 'Base table products(id) not found in schema %', current_schema();
    END IF;

    EXECUTE format($sql$
        CREATE TABLE IF NOT EXISTS seo_daily_runs (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            run_date DATE NOT NULL,
            product_id %s NOT NULL REFERENCES products(id) ON DELETE NO ACTION,
            status VARCHAR(32) NOT NULL CHECK (status IN ('processing', 'awaiting_approval', 'approved', 'rejected', 'failed')),
            selection_reason VARCHAR(255),
            ai_provider VARCHAR(64) NOT NULL DEFAULT 'google-gemini',
            ai_model VARCHAR(100) NOT NULL,
            gsc_used BOOLEAN NOT NULL DEFAULT false,
            ga4_used BOOLEAN NOT NULL DEFAULT false,
            before_snapshot JSONB NOT NULL DEFAULT '{}',
            generated_payload JSONB,
            validation_report JSONB,
            current_stage VARCHAR(64),
            progress_state JSONB NOT NULL DEFAULT '{}',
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
        )
    $sql$, product_id_type);
    ALTER TABLE seo_daily_runs ADD COLUMN IF NOT EXISTS current_stage VARCHAR(64);
    ALTER TABLE seo_daily_runs ADD COLUMN IF NOT EXISTS progress_state JSONB NOT NULL DEFAULT '{}';

    EXECUTE format($sql$
        CREATE TABLE IF NOT EXISTS seo_metadata (
            product_id %s PRIMARY KEY REFERENCES products(id) ON DELETE NO ACTION,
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
        )
    $sql$, product_id_type);

    EXECUTE format($sql$
        CREATE TABLE IF NOT EXISTS seo_optimization_history (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            product_id %s NOT NULL REFERENCES products(id) ON DELETE NO ACTION,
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
        )
    $sql$, product_id_type);

    EXECUTE format($sql$
        CREATE TABLE IF NOT EXISTS seo_keyword_research (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            product_id %s NOT NULL REFERENCES products(id) ON DELETE NO ACTION,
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
        )
    $sql$, product_id_type);

    EXECUTE format($sql$
        CREATE TABLE IF NOT EXISTS seo_internal_links (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            product_id %s NOT NULL REFERENCES products(id) ON DELETE NO ACTION,
            run_id UUID REFERENCES seo_daily_runs(id) ON DELETE SET NULL,
            target_type VARCHAR(32) NOT NULL CHECK (target_type IN ('category', 'product', 'blog')),
            target_id VARCHAR(255),
            target_title VARCHAR(255) NOT NULL,
            target_url VARCHAR(500) NOT NULL,
            anchor_text VARCHAR(255) NOT NULL,
            relevance_reason TEXT,
            is_approved BOOLEAN NOT NULL DEFAULT false,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    $sql$, product_id_type);

    -- Reconcile any partially initialized tables with mismatched types or CASCADE rules
    FOREACH seo_table IN ARRAY ARRAY['seo_daily_runs', 'seo_metadata', 'seo_optimization_history', 'seo_keyword_research', 'seo_internal_links']
    LOOP
        SELECT udt_name INTO curr_udt
        FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND table_name = seo_table
          AND column_name = 'product_id'
        LIMIT 1;

        IF curr_udt IS NOT NULL AND curr_udt <> product_id_udt THEN
            FOR fk_rec IN
                SELECT tc.constraint_name
                FROM information_schema.table_constraints tc
                JOIN information_schema.referential_constraints rc ON tc.constraint_name = rc.constraint_name AND tc.constraint_schema = rc.constraint_schema
                JOIN information_schema.constraint_column_usage ccu ON rc.unique_constraint_name = ccu.constraint_name AND rc.unique_constraint_schema = ccu.constraint_schema
                WHERE tc.table_schema = current_schema() AND tc.table_name = seo_table AND tc.constraint_type = 'FOREIGN KEY' AND ccu.table_name = 'products'
            LOOP
                EXECUTE format('ALTER TABLE %I DROP CONSTRAINT IF EXISTS %I', seo_table, fk_rec.constraint_name);
            END LOOP;

            EXECUTE format('SELECT COUNT(*)::int FROM %I', seo_table) INTO row_cnt;
            IF row_cnt = 0 THEN
                IF product_id_udt = 'uuid' THEN
                    EXECUTE format('ALTER TABLE %I ALTER COLUMN product_id TYPE UUID USING ''00000000-0000-0000-0000-000000000000''::uuid', seo_table);
                ELSIF product_id_udt IN ('int2', 'int4', 'int8') THEN
                    EXECUTE format('ALTER TABLE %I ALTER COLUMN product_id TYPE %s USING 0::%s', seo_table, product_id_type, product_id_type);
                ELSE
                    EXECUTE format('ALTER TABLE %I ALTER COLUMN product_id TYPE %s USING ''''::%s', seo_table, product_id_type, product_id_type);
                END IF;
            ELSIF product_id_udt IN ('int2', 'int4', 'int8') THEN
                EXECUTE format(
                    'ALTER TABLE %I ALTER COLUMN product_id TYPE %s USING (CASE WHEN product_id::text ~ ''^[0-9]+$'' THEN product_id::text::%s END)',
                    seo_table, product_id_type, product_id_type
                );
            ELSE
                EXECUTE format('ALTER TABLE %I ALTER COLUMN product_id TYPE %s USING product_id::text::%s', seo_table, product_id_type, product_id_type);
            END IF;

            EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE NO ACTION', seo_table, seo_table || '_product_id_fkey');
        ELSIF curr_udt IS NOT NULL THEN
            FOR fk_rec IN
                SELECT tc.constraint_name
                FROM information_schema.table_constraints tc
                JOIN information_schema.referential_constraints rc ON tc.constraint_name = rc.constraint_name AND tc.constraint_schema = rc.constraint_schema
                JOIN information_schema.constraint_column_usage ccu ON rc.unique_constraint_name = ccu.constraint_name AND rc.unique_constraint_schema = ccu.constraint_schema
                WHERE tc.table_schema = current_schema() AND tc.table_name = seo_table AND tc.constraint_type = 'FOREIGN KEY' AND ccu.table_name = 'products' AND rc.delete_rule = 'CASCADE'
            LOOP
                EXECUTE format('ALTER TABLE %I DROP CONSTRAINT IF EXISTS %I', seo_table, fk_rec.constraint_name);
                EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE NO ACTION', seo_table, seo_table || '_product_id_fkey');
            END LOOP;
        END IF;
    END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_seo_daily_runs_one_active_per_day
    ON seo_daily_runs(run_date)
    WHERE status IN ('processing', 'awaiting_approval', 'approved');
CREATE INDEX IF NOT EXISTS idx_seo_daily_runs_date ON seo_daily_runs(run_date DESC);
CREATE INDEX IF NOT EXISTS idx_seo_daily_runs_product ON seo_daily_runs(product_id);
CREATE INDEX IF NOT EXISTS idx_seo_daily_runs_status ON seo_daily_runs(status);

CREATE INDEX IF NOT EXISTS idx_seo_metadata_last_optimized ON seo_metadata(last_optimized_at);
CREATE INDEX IF NOT EXISTS idx_seo_metadata_score ON seo_metadata(seo_score);

CREATE INDEX IF NOT EXISTS idx_seo_history_product ON seo_optimization_history(product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_seo_history_created ON seo_optimization_history(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_seo_research_product ON seo_keyword_research(product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_seo_research_expires ON seo_keyword_research(expires_at);

CREATE INDEX IF NOT EXISTS idx_seo_internal_links_product ON seo_internal_links(product_id);

import crypto from "crypto"
import { sql } from "@/lib/db"
import { ensureProductCatalogStandards } from "@/lib/product-catalog-standards"
import type {
  CategorySeoRunRecord,
  DailyRunRecord,
  GeminiModelHealthRecord,
  IntegrationConnectionState,
  IntegrationStatus,
  KeywordResearchData,
  OptimizationHistoryRecord,
  SeoInternalLinkSuggestion,
  SeoSettings,
} from "./types"

export const hasDatabaseUrl = Boolean(process.env.DATABASE_URL)

export const DEFAULT_SEO_SETTINGS: SeoSettings = {
  geminiModel: "gemini-4-hydrogen",
  targetCategorySlugs: ["office", "office-furniture"],
  targetCategoryIds: [],
  excludedCategorySlugs: [
    "home",
    "home-furniture",
    "gaming",
    "gaming-furniture",
    "study",
    "study-furniture",
    "bed-room",
    "bedroom",
    "living-room",
    "dining",
    "home-decor",
  ],
  reoptimizeAfterDays: 90,
  researchCacheHours: 24,
  brandVoiceNotes:
    "Write clear, warm, practical furniture copy for Pakistani home-office and corporate buyers. Emphasize ergonomics, durability, materials, and exact specifications without hype or clichés.",
  includeBrandInTitle: true,
}

export interface InMemorySeoStore {
  settings: SeoSettings
  integrations: Record<
    "gsc" | "ga4",
    {
      isConnected: boolean
      encryptedRefreshToken: string | null
      encryptedAccessToken: string | null
      tokenExpiresAt: string | null
      scope: string | null
      accountEmail: string | null
      siteUrl: string | null
      propertyId: string | null
      lastVerifiedAt: string | null
      lastError: string | null
    }
  >
  metadata: Record<string, any>
  dailyRuns: DailyRunRecord[]
  history: OptimizationHistoryRecord[]
  research: Record<string, KeywordResearchData>
  internalLinks: Record<string, Array<SeoInternalLinkSuggestion & { runId?: string; isApproved: boolean }>>
  categoryMetadata: Record<string, any>
  categoryRuns: CategorySeoRunRecord[]
  categoryHistory: any[]
  modelHealth: Record<string, Omit<GeminiModelHealthRecord, "isCoolingDown" | "successRate">>
}

const globalForSeo = globalThis as unknown as {
  __reviveSeoStore?: InMemorySeoStore
  __reviveSeoSchemaReady?: Promise<void>
}

export function getInMemorySeoStore(): InMemorySeoStore {
  if (!globalForSeo.__reviveSeoStore) {
    globalForSeo.__reviveSeoStore = {
      settings: { ...DEFAULT_SEO_SETTINGS },
      integrations: {
        gsc: {
          isConnected: false,
          encryptedRefreshToken: null,
          encryptedAccessToken: null,
          tokenExpiresAt: null,
          scope: null,
          accountEmail: null,
          accountId: null,
          connectionStatus: "disconnected",
          lastRefreshAt: null,
          siteUrl: process.env.GOOGLE_SEARCH_CONSOLE_SITE_URL || "https://revivefurniture.pk/",
          propertyId: null,
          lastVerifiedAt: null,
          lastError: null,
        } as any,
        ga4: {
          isConnected: false,
          encryptedRefreshToken: null,
          encryptedAccessToken: null,
          tokenExpiresAt: null,
          scope: null,
          accountEmail: null,
          accountId: null,
          connectionStatus: "disconnected",
          lastRefreshAt: null,
          siteUrl: null,
          propertyId: process.env.GOOGLE_ANALYTICS_PROPERTY_ID || null,
          lastVerifiedAt: null,
          lastError: null,
        } as any,
      },
      metadata: {},
      dailyRuns: [],
      history: [],
      research: {},
      internalLinks: {},
      categoryMetadata: {},
      categoryRuns: [],
      categoryHistory: [],
      modelHealth: {},
    }
  }
  if (!globalForSeo.__reviveSeoStore.modelHealth) {
    globalForSeo.__reviveSeoStore.modelHealth = {}
  }
  return globalForSeo.__reviveSeoStore
}

/**
 * Returns the current Pakistan Standard Time (Asia/Karachi, UTC+5) calendar date as YYYY-MM-DD.
 */
export function getPakistanDateString(date: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
  return formatter.format(date)
}

export function getPakistanDateTimeFormatted(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-PK", {
    timeZone: "Asia/Karachi",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date)
}

const ALLOWED_PRODUCT_ID_TYPES = /^(UUID|INTEGER|BIGINT|SMALLINT|TEXT|VARCHAR\(\d+\))$/

function resolveProductIdSqlType(colRow: any): { sqlType: string; expectedUdt: string } {
  const dataType = String(colRow?.data_type || "").toLowerCase()
  const udtName = String(colRow?.udt_name || "").toLowerCase()
  const maxLen = Number(colRow?.character_maximum_length)

  if (udtName === "uuid" || dataType === "uuid") {
    return { sqlType: "UUID", expectedUdt: "uuid" }
  }
  if (udtName === "int8" || dataType === "bigint") {
    return { sqlType: "BIGINT", expectedUdt: "int8" }
  }
  if (udtName === "int2" || dataType === "smallint") {
    return { sqlType: "SMALLINT", expectedUdt: "int2" }
  }
  if (udtName === "int4" || dataType === "integer") {
    return { sqlType: "INTEGER", expectedUdt: "int4" }
  }
  if (dataType === "character varying" || udtName === "varchar") {
    const len = Number.isFinite(maxLen) && maxLen > 0 && maxLen <= 1024 ? maxLen : 255
    return { sqlType: `VARCHAR(${len})`, expectedUdt: "varchar" }
  }
  if (dataType === "text" || udtName === "text") {
    return { sqlType: "TEXT", expectedUdt: "text" }
  }

  return { sqlType: "INTEGER", expectedUdt: "int4" }
}

async function execSafeDdl(statement: string): Promise<void> {
  await sql.query(statement, [])
}

async function reconcileProductForeignKeyTable(
  tableName: "seo_daily_runs" | "seo_metadata" | "seo_optimization_history" | "seo_keyword_research" | "seo_internal_links",
  targetSqlType: string,
  expectedUdt: string,
): Promise<void> {
  if (!ALLOWED_PRODUCT_ID_TYPES.test(targetSqlType)) {
    throw new Error(`Unsupported products.id SQL type: ${targetSqlType}`)
  }

  const colRows = await sql`
    SELECT data_type, udt_name
    FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = ${tableName}
      AND column_name = 'product_id'
    LIMIT 1
  `
  if (!colRows || colRows.length === 0) {
    return
  }

  const currentUdt = String(colRows[0].udt_name || "").toLowerCase()

  // Find existing foreign keys from this SEO table to products
  const fkRows = await sql`
    SELECT tc.constraint_name, rc.delete_rule
    FROM information_schema.table_constraints tc
    JOIN information_schema.referential_constraints rc
      ON tc.constraint_name = rc.constraint_name
      AND tc.constraint_schema = rc.constraint_schema
    JOIN information_schema.constraint_column_usage ccu
      ON rc.unique_constraint_name = ccu.constraint_name
      AND rc.unique_constraint_schema = ccu.constraint_schema
    WHERE tc.table_schema = current_schema()
      AND tc.table_name = ${tableName}
      AND tc.constraint_type = 'FOREIGN KEY'
      AND ccu.table_name = 'products'
  `

  const expectedFkName = `${tableName}_product_id_fkey`

  // Case 1: Type mismatch (e.g. partially initialized with UUID against INTEGER products.id)
  if (currentUdt !== expectedUdt) {
    for (const fk of fkRows || []) {
      const cName = String(fk.constraint_name || "").replace(/"/g, "")
      if (cName) {
        await execSafeDdl(`ALTER TABLE "${tableName}" DROP CONSTRAINT IF EXISTS "${cName}"`)
      }
    }

    const countRows = await sql.query(`SELECT COUNT(*)::int AS cnt FROM "${tableName}"`, [])
    const rowCount = Number(countRows?.[0]?.cnt || 0)

    if (rowCount === 0) {
      const emptyExpr =
        expectedUdt === "uuid"
          ? "'00000000-0000-0000-0000-000000000000'::uuid"
          : expectedUdt === "int4" || expectedUdt === "int8" || expectedUdt === "int2"
            ? `0::${targetSqlType}`
            : `''::${targetSqlType}`
      await execSafeDdl(`ALTER TABLE "${tableName}" ALTER COLUMN product_id TYPE ${targetSqlType} USING ${emptyExpr}`)
    } else if (expectedUdt === "int4" || expectedUdt === "int8" || expectedUdt === "int2") {
      await execSafeDdl(
        `ALTER TABLE "${tableName}" ALTER COLUMN product_id TYPE ${targetSqlType} USING (CASE WHEN product_id::text ~ '^[0-9]+$' THEN product_id::text::${targetSqlType} END)`,
      )
    } else {
      await execSafeDdl(`ALTER TABLE "${tableName}" ALTER COLUMN product_id TYPE ${targetSqlType} USING product_id::text::${targetSqlType}`)
    }

    await execSafeDdl(
      `ALTER TABLE "${tableName}" ADD CONSTRAINT "${expectedFkName}" FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE NO ACTION`,
    )
    return
  }

  // Case 2: Type already matches, ensure no ON DELETE CASCADE remains on SEO history/tables
  const hasCascade = (fkRows || []).some((fk: any) => String(fk.delete_rule || "").toUpperCase() === "CASCADE")
  if (hasCascade) {
    for (const fk of fkRows || []) {
      const cName = String(fk.constraint_name || "").replace(/"/g, "")
      if (cName) {
        await execSafeDdl(`ALTER TABLE "${tableName}" DROP CONSTRAINT IF EXISTS "${cName}"`)
      }
    }
    await execSafeDdl(
      `ALTER TABLE "${tableName}" ADD CONSTRAINT "${expectedFkName}" FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE NO ACTION`,
    )
  } else if (!fkRows || fkRows.length === 0) {
    await execSafeDdl(
      `ALTER TABLE "${tableName}" ADD CONSTRAINT "${expectedFkName}" FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE NO ACTION`,
    )
  }
}

const ALLOWED_MIGRATION_TABLE = /^[a-z0-9_]+$/
const ALLOWED_MIGRATION_COLUMN = /^[a-z0-9_]+$/

async function widenCharacterVaryingColumnsToText(tableName: string, columns: string[]): Promise<void> {
  if (!ALLOWED_MIGRATION_TABLE.test(tableName) || columns.length === 0) return

  const existingCols = await sql`
    SELECT column_name, data_type, udt_name
    FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = ${tableName}
      AND column_name = ANY(${columns})
  `

  for (const row of existingCols || []) {
    const colName = String(row.column_name || "")
    const dataType = String(row.data_type || "").toLowerCase()
    const udtName = String(row.udt_name || "").toLowerCase()
    if (!ALLOWED_MIGRATION_COLUMN.test(colName)) continue

    if (dataType === "character varying" || udtName === "varchar") {
      await execSafeDdl(`ALTER TABLE "${tableName}" ALTER COLUMN "${colName}" TYPE TEXT`)
    }
  }
}

export async function ensureSeoSchema(): Promise<void> {
  if (!hasDatabaseUrl) {
    getInMemorySeoStore()
    return
  }

  if (!globalForSeo.__reviveSeoSchemaReady) {
    globalForSeo.__reviveSeoSchemaReady = (async () => {
      // Fast-path probe: on an already-migrated Neon database, a single round-trip (~30–80ms)
      // avoids 100+ sequential CREATE/ALTER/information_schema queries that cause Vercel 504 cold starts.
      try {
        const probeRows = await sql`
          SELECT
            (SELECT COUNT(*)::int FROM information_schema.tables
              WHERE table_schema = current_schema()
                AND table_name IN (
                  'seo_settings', 'seo_integrations', 'seo_daily_runs', 'seo_model_health',
                  'seo_metadata', 'seo_optimization_history', 'seo_keyword_research',
                  'seo_internal_links', 'category_seo_metadata', 'category_seo_runs', 'category_seo_history'
                )
            ) AS seo_table_count,
            (SELECT COUNT(*)::int FROM information_schema.columns
              WHERE table_schema = current_schema()
                AND table_name = 'seo_daily_runs'
                AND column_name IN (
                  'preview_status', 'generated_at', 'attempts_count', 'last_checkpoint_at', 'completed_stages'
                )
            ) AS reliability_col_count,
            (SELECT COUNT(*)::int FROM information_schema.columns
              WHERE table_schema = current_schema()
                AND table_name = 'seo_metadata'
                AND column_name IN ('og_title', 'twitter_title', 'related_search_terms')
            ) AS meta_col_count,
            (SELECT COUNT(*)::int FROM information_schema.columns
              WHERE table_schema = current_schema()
                AND table_name = 'seo_integrations'
                AND column_name IN ('account_id', 'connection_status', 'last_refresh_at')
            ) AS oauth_col_count
        `
        const p = probeRows?.[0]
        if (
          Number(p?.seo_table_count) === 11 &&
          Number(p?.reliability_col_count) === 5 &&
          Number(p?.meta_col_count) === 3 &&
          Number(p?.oauth_col_count) === 3
        ) {
          await ensureProductCatalogStandards()
          return
        }
      } catch {
        // Fall through to full idempotent schema setup
      }

      // Inspect actual products.id column type in Neon instead of assuming UUID or INTEGER
      const productIdCols = await sql`
        SELECT data_type, udt_name, character_maximum_length
        FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND table_name = 'products'
          AND column_name = 'id'
        LIMIT 1
      `
      if (!productIdCols || productIdCols.length === 0) {
        throw new Error("Base table 'products' (id column) was not found in the active PostgreSQL schema.")
      }

      const { sqlType: productIdSqlType, expectedUdt } = resolveProductIdSqlType(productIdCols[0])
      if (!ALLOWED_PRODUCT_ID_TYPES.test(productIdSqlType)) {
        throw new Error(`Unsupported products.id column type: ${productIdSqlType}`)
      }

      await sql`
        CREATE TABLE IF NOT EXISTS seo_settings (
          id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
          gemini_model TEXT NOT NULL DEFAULT 'gemini-4-hydrogen',
          target_category_slugs JSONB NOT NULL DEFAULT '["office", "office-furniture"]',
          target_category_ids JSONB NOT NULL DEFAULT '[]',
          excluded_category_slugs JSONB NOT NULL DEFAULT '["home", "home-furniture", "gaming", "gaming-furniture", "study", "study-furniture", "bed-room", "bedroom", "living-room", "dining", "home-decor"]',
          reoptimize_after_days INTEGER NOT NULL DEFAULT 90,
          research_cache_hours INTEGER NOT NULL DEFAULT 24,
          brand_voice_notes TEXT NOT NULL DEFAULT 'Write clear, warm, practical furniture copy for Pakistani home-office and corporate buyers. Emphasize ergonomics, durability, materials, and exact specifications without hype or clichés.',
          include_brand_in_title BOOLEAN NOT NULL DEFAULT true,
          updated_by TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `
      await widenCharacterVaryingColumnsToText("seo_settings", ["gemini_model", "updated_by"])
      await sql`INSERT INTO seo_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING`

      await sql`
        CREATE TABLE IF NOT EXISTS seo_integrations (
          provider VARCHAR(32) PRIMARY KEY CHECK (provider IN ('gsc', 'ga4')),
          is_connected BOOLEAN NOT NULL DEFAULT false,
          connection_status VARCHAR(32) NOT NULL DEFAULT 'disconnected',
          encrypted_refresh_token TEXT,
          encrypted_access_token TEXT,
          token_expires_at TIMESTAMP,
          scope TEXT,
          account_id TEXT,
          account_email TEXT,
          site_url TEXT,
          property_id TEXT,
          last_refresh_at TIMESTAMP,
          last_verified_at TIMESTAMP,
          last_error TEXT,
          metadata JSONB DEFAULT '{}',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `
      await execSafeDdl(`ALTER TABLE seo_integrations ADD COLUMN IF NOT EXISTS account_id TEXT`)
      await execSafeDdl(`ALTER TABLE seo_integrations ADD COLUMN IF NOT EXISTS connection_status VARCHAR(32) NOT NULL DEFAULT 'disconnected'`)
      await execSafeDdl(`ALTER TABLE seo_integrations ADD COLUMN IF NOT EXISTS last_refresh_at TIMESTAMP`)
      await execSafeDdl(`CREATE INDEX IF NOT EXISTS idx_seo_integrations_status ON seo_integrations(connection_status)`)
      await widenCharacterVaryingColumnsToText("seo_integrations", ["account_id", "account_email", "site_url", "property_id"])

      await execSafeDdl(`
        CREATE TABLE IF NOT EXISTS seo_daily_runs (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          run_date DATE NOT NULL,
          product_id ${productIdSqlType} NOT NULL REFERENCES products(id) ON DELETE NO ACTION,
          status VARCHAR(32) NOT NULL CHECK (status IN ('processing', 'awaiting_approval', 'approved', 'rejected', 'failed')),
          selection_reason TEXT,
          ai_provider VARCHAR(64) NOT NULL DEFAULT 'google-gemini',
          ai_model TEXT NOT NULL,
          gsc_used BOOLEAN NOT NULL DEFAULT false,
          ga4_used BOOLEAN NOT NULL DEFAULT false,
          before_snapshot JSONB NOT NULL DEFAULT '{}',
          generated_payload JSONB,
          validation_report JSONB,
          current_stage VARCHAR(64),
          progress_state JSONB NOT NULL DEFAULT '{}',
          stage_checkpoint JSONB NOT NULL DEFAULT '{}',
          score_before INTEGER DEFAULT 0,
          score_after INTEGER DEFAULT 0,
          error_message TEXT,
          initiated_by TEXT,
          approved_by TEXT,
          started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          completed_at TIMESTAMP,
          approved_at TIMESTAMP,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `)
      await reconcileProductForeignKeyTable("seo_daily_runs", productIdSqlType, expectedUdt)
      await execSafeDdl(`ALTER TABLE seo_daily_runs ADD COLUMN IF NOT EXISTS current_stage VARCHAR(64)`)
      await execSafeDdl(`ALTER TABLE seo_daily_runs ADD COLUMN IF NOT EXISTS progress_state JSONB NOT NULL DEFAULT '{}'`)
      await execSafeDdl(`ALTER TABLE seo_daily_runs ADD COLUMN IF NOT EXISTS stage_checkpoint JSONB NOT NULL DEFAULT '{}'`)
      await execSafeDdl(`ALTER TABLE seo_daily_runs ADD COLUMN IF NOT EXISTS preview_status VARCHAR(32) NOT NULL DEFAULT 'pending'`)
      await execSafeDdl(`ALTER TABLE seo_daily_runs ADD COLUMN IF NOT EXISTS generated_at TIMESTAMP`)
      await execSafeDdl(`ALTER TABLE seo_daily_runs ADD COLUMN IF NOT EXISTS attempts_count INTEGER NOT NULL DEFAULT 0`)
      await execSafeDdl(`ALTER TABLE seo_daily_runs ADD COLUMN IF NOT EXISTS last_checkpoint_at TIMESTAMP`)
      await execSafeDdl(`ALTER TABLE seo_daily_runs ADD COLUMN IF NOT EXISTS completed_stages JSONB NOT NULL DEFAULT '[]'`)
      await widenCharacterVaryingColumnsToText("seo_daily_runs", [
        "selection_reason",
        "ai_model",
        "initiated_by",
        "approved_by",
      ])
      await execSafeDdl(`
        UPDATE seo_daily_runs
        SET preview_status = 'ready'
        WHERE status IN ('awaiting_approval', 'approved')
          AND generated_payload IS NOT NULL
          AND (preview_status IS NULL OR preview_status = 'pending')
      `)

      await execSafeDdl(`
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
        )
      `)
      await execSafeDdl(`CREATE INDEX IF NOT EXISTS idx_seo_model_health_cooldown ON seo_model_health(cooldown_until)`)

      await sql`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_seo_daily_runs_one_active_per_day
        ON seo_daily_runs(run_date)
        WHERE status IN ('processing', 'awaiting_approval', 'approved')
      `
      await sql`CREATE INDEX IF NOT EXISTS idx_seo_daily_runs_date ON seo_daily_runs(run_date DESC)`
      await sql`CREATE INDEX IF NOT EXISTS idx_seo_daily_runs_product ON seo_daily_runs(product_id)`
      await sql`CREATE INDEX IF NOT EXISTS idx_seo_daily_runs_status ON seo_daily_runs(status)`
      await execSafeDdl(`CREATE INDEX IF NOT EXISTS idx_seo_daily_runs_updated_at ON seo_daily_runs(updated_at DESC)`)

      await execSafeDdl(`
        CREATE TABLE IF NOT EXISTS seo_metadata (
          product_id ${productIdSqlType} PRIMARY KEY REFERENCES products(id) ON DELETE NO ACTION,
          seo_title TEXT,
          meta_description TEXT,
          focus_keyword TEXT,
          secondary_keywords JSONB DEFAULT '[]',
          long_tail_keywords JSONB DEFAULT '[]',
          semantic_keywords JSONB DEFAULT '[]',
          short_description TEXT,
          optimized_description TEXT,
          image_alt_texts JSONB DEFAULT '[]',
          faqs JSONB DEFAULT '[]',
          canonical_url TEXT,
          search_intent TEXT,
          og_title TEXT,
          og_description TEXT,
          og_image TEXT,
          twitter_title TEXT,
          twitter_description TEXT,
          twitter_image TEXT,
          robots_index BOOLEAN DEFAULT true,
          robots_follow BOOLEAN DEFAULT true,
          related_search_terms JSONB DEFAULT '[]',
          seo_score INTEGER DEFAULT 0,
          score_breakdown JSONB DEFAULT '{}',
          technical_audit JSONB DEFAULT '{}',
          last_run_id UUID REFERENCES seo_daily_runs(id) ON DELETE SET NULL,
          last_model TEXT,
          last_optimized_at TIMESTAMP,
          approved_by TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `)
      await reconcileProductForeignKeyTable("seo_metadata", productIdSqlType, expectedUdt)
      await execSafeDdl(`ALTER TABLE seo_metadata ADD COLUMN IF NOT EXISTS og_title TEXT`)
      await execSafeDdl(`ALTER TABLE seo_metadata ADD COLUMN IF NOT EXISTS og_description TEXT`)
      await execSafeDdl(`ALTER TABLE seo_metadata ADD COLUMN IF NOT EXISTS og_image TEXT`)
      await execSafeDdl(`ALTER TABLE seo_metadata ADD COLUMN IF NOT EXISTS twitter_title TEXT`)
      await execSafeDdl(`ALTER TABLE seo_metadata ADD COLUMN IF NOT EXISTS twitter_description TEXT`)
      await execSafeDdl(`ALTER TABLE seo_metadata ADD COLUMN IF NOT EXISTS twitter_image TEXT`)
      await execSafeDdl(`ALTER TABLE seo_metadata ADD COLUMN IF NOT EXISTS robots_index BOOLEAN DEFAULT true`)
      await execSafeDdl(`ALTER TABLE seo_metadata ADD COLUMN IF NOT EXISTS robots_follow BOOLEAN DEFAULT true`)
      await execSafeDdl(`ALTER TABLE seo_metadata ADD COLUMN IF NOT EXISTS related_search_terms JSONB DEFAULT '[]'`)
      await widenCharacterVaryingColumnsToText("seo_metadata", [
        "seo_title",
        "focus_keyword",
        "canonical_url",
        "search_intent",
        "og_title",
        "og_image",
        "twitter_title",
        "twitter_image",
        "last_model",
        "approved_by",
      ])
      await sql`CREATE INDEX IF NOT EXISTS idx_seo_metadata_last_optimized ON seo_metadata(last_optimized_at)`
      await sql`CREATE INDEX IF NOT EXISTS idx_seo_metadata_score ON seo_metadata(seo_score)`

      await execSafeDdl(`
        CREATE TABLE IF NOT EXISTS seo_optimization_history (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          product_id ${productIdSqlType} NOT NULL REFERENCES products(id) ON DELETE NO ACTION,
          run_id UUID REFERENCES seo_daily_runs(id) ON DELETE SET NULL,
          previous_fields JSONB NOT NULL,
          new_fields JSONB NOT NULL,
          generated_keywords JSONB DEFAULT '{}',
          score_before INTEGER DEFAULT 0,
          score_after INTEGER DEFAULT 0,
          ai_provider VARCHAR(64) NOT NULL DEFAULT 'google-gemini',
          ai_model TEXT NOT NULL,
          approval_status VARCHAR(32) NOT NULL CHECK (approval_status IN ('approved', 'rejected', 'restored')),
          restored_from_id UUID REFERENCES seo_optimization_history(id) ON DELETE SET NULL,
          admin_id TEXT,
          admin_email TEXT,
          notes TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `)
      await reconcileProductForeignKeyTable("seo_optimization_history", productIdSqlType, expectedUdt)
      await widenCharacterVaryingColumnsToText("seo_optimization_history", ["ai_model", "admin_id", "admin_email"])
      await sql`CREATE INDEX IF NOT EXISTS idx_seo_history_product ON seo_optimization_history(product_id, created_at DESC)`
      await sql`CREATE INDEX IF NOT EXISTS idx_seo_history_created ON seo_optimization_history(created_at DESC)`

      await execSafeDdl(`
        CREATE TABLE IF NOT EXISTS seo_keyword_research (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          product_id ${productIdSqlType} NOT NULL REFERENCES products(id) ON DELETE NO ACTION,
          focus_keyword TEXT,
          secondary_keywords JSONB DEFAULT '[]',
          long_tail_keywords JSONB DEFAULT '[]',
          semantic_keywords JSONB DEFAULT '[]',
          search_intent TEXT,
          entities JSONB DEFAULT '[]',
          user_questions JSONB DEFAULT '[]',
          intent_gaps JSONB DEFAULT '[]',
          gsc_data JSONB DEFAULT '{}',
          ga4_data JSONB DEFAULT '{}',
          autocomplete_suggestions JSONB DEFAULT '[]',
          data_sources JSONB DEFAULT '[]',
          insufficient_gsc_data BOOLEAN NOT NULL DEFAULT true,
          serp_status VARCHAR(32) DEFAULT 'unavailable',
          serp_note TEXT,
          competitor_insights JSONB DEFAULT '[]',
          market_opportunity_notes JSONB DEFAULT '[]',
          expires_at TIMESTAMP NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `)
      await reconcileProductForeignKeyTable("seo_keyword_research", productIdSqlType, expectedUdt)
      await execSafeDdl(`ALTER TABLE seo_keyword_research ADD COLUMN IF NOT EXISTS serp_status VARCHAR(32) DEFAULT 'unavailable'`)
      await execSafeDdl(`ALTER TABLE seo_keyword_research ADD COLUMN IF NOT EXISTS serp_note TEXT`)
      await execSafeDdl(`ALTER TABLE seo_keyword_research ADD COLUMN IF NOT EXISTS competitor_insights JSONB DEFAULT '[]'`)
      await execSafeDdl(`ALTER TABLE seo_keyword_research ADD COLUMN IF NOT EXISTS market_opportunity_notes JSONB DEFAULT '[]'`)
      await widenCharacterVaryingColumnsToText("seo_keyword_research", ["focus_keyword", "search_intent"])
      await sql`CREATE INDEX IF NOT EXISTS idx_seo_research_product ON seo_keyword_research(product_id, created_at DESC)`
      await sql`CREATE INDEX IF NOT EXISTS idx_seo_research_expires ON seo_keyword_research(expires_at)`

      await execSafeDdl(`
        CREATE TABLE IF NOT EXISTS seo_internal_links (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          product_id ${productIdSqlType} NOT NULL REFERENCES products(id) ON DELETE NO ACTION,
          run_id UUID REFERENCES seo_daily_runs(id) ON DELETE SET NULL,
          target_type VARCHAR(32) NOT NULL CHECK (target_type IN ('category', 'product', 'blog')),
          target_id TEXT,
          target_title TEXT NOT NULL,
          target_url TEXT NOT NULL,
          anchor_text TEXT NOT NULL,
          relevance_reason TEXT,
          is_approved BOOLEAN NOT NULL DEFAULT false,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `)
      await reconcileProductForeignKeyTable("seo_internal_links", productIdSqlType, expectedUdt)
      await widenCharacterVaryingColumnsToText("seo_internal_links", [
        "target_id",
        "target_title",
        "target_url",
        "anchor_text",
      ])
      await sql`CREATE INDEX IF NOT EXISTS idx_seo_internal_links_product ON seo_internal_links(product_id)`

      // Full Manual SEO + AI Source Preservation columns on products
      const productSeoCols = [
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS seo_source VARCHAR(16) NOT NULL DEFAULT 'manual'`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS focus_keyword TEXT`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS secondary_keywords JSONB DEFAULT '[]'`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS long_tail_keywords JSONB DEFAULT '[]'`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS semantic_keywords JSONB DEFAULT '[]'`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS search_intent TEXT`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS canonical_url TEXT`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS og_title TEXT`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS og_description TEXT`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS og_image TEXT`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS twitter_title TEXT`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS twitter_description TEXT`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS twitter_image TEXT`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS robots_index BOOLEAN NOT NULL DEFAULT true`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS robots_follow BOOLEAN NOT NULL DEFAULT true`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS image_alt_texts JSONB DEFAULT '[]'`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS faqs JSONB DEFAULT '[]'`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS related_search_terms JSONB DEFAULT '[]'`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS internal_links JSONB DEFAULT '[]'`,
      ]
      for (const stmt of productSeoCols) {
        await execSafeDdl(stmt)
      }
      await widenCharacterVaryingColumnsToText("products", [
        "meta_title",
        "focus_keyword",
        "search_intent",
        "canonical_url",
        "og_title",
        "og_image",
        "twitter_title",
        "twitter_image",
      ])

      // Full Category SEO columns on categories + AI Category SEO tables
      const categoryIdCols = await sql`
        SELECT data_type, udt_name, character_maximum_length
        FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND table_name = 'categories'
          AND column_name = 'id'
        LIMIT 1
      `
      if (categoryIdCols && categoryIdCols.length > 0) {
        const { sqlType: categoryIdSqlType } = resolveProductIdSqlType(categoryIdCols[0])
        if (ALLOWED_PRODUCT_ID_TYPES.test(categoryIdSqlType)) {
          const categorySeoCols = [
            `ALTER TABLE categories ADD COLUMN IF NOT EXISTS seo_source VARCHAR(16) NOT NULL DEFAULT 'manual'`,
            `ALTER TABLE categories ADD COLUMN IF NOT EXISTS seo_title TEXT`,
            `ALTER TABLE categories ADD COLUMN IF NOT EXISTS meta_description TEXT`,
            `ALTER TABLE categories ADD COLUMN IF NOT EXISTS focus_keyword TEXT`,
            `ALTER TABLE categories ADD COLUMN IF NOT EXISTS secondary_keywords JSONB DEFAULT '[]'`,
            `ALTER TABLE categories ADD COLUMN IF NOT EXISTS long_tail_keywords JSONB DEFAULT '[]'`,
            `ALTER TABLE categories ADD COLUMN IF NOT EXISTS semantic_keywords JSONB DEFAULT '[]'`,
            `ALTER TABLE categories ADD COLUMN IF NOT EXISTS search_intent TEXT`,
            `ALTER TABLE categories ADD COLUMN IF NOT EXISTS short_intro TEXT`,
            `ALTER TABLE categories ADD COLUMN IF NOT EXISTS seo_content_html TEXT`,
            `ALTER TABLE categories ADD COLUMN IF NOT EXISTS faqs JSONB DEFAULT '[]'`,
            `ALTER TABLE categories ADD COLUMN IF NOT EXISTS related_search_terms JSONB DEFAULT '[]'`,
            `ALTER TABLE categories ADD COLUMN IF NOT EXISTS canonical_url TEXT`,
            `ALTER TABLE categories ADD COLUMN IF NOT EXISTS og_title TEXT`,
            `ALTER TABLE categories ADD COLUMN IF NOT EXISTS og_description TEXT`,
            `ALTER TABLE categories ADD COLUMN IF NOT EXISTS og_image TEXT`,
            `ALTER TABLE categories ADD COLUMN IF NOT EXISTS twitter_title TEXT`,
            `ALTER TABLE categories ADD COLUMN IF NOT EXISTS twitter_description TEXT`,
            `ALTER TABLE categories ADD COLUMN IF NOT EXISTS twitter_image TEXT`,
            `ALTER TABLE categories ADD COLUMN IF NOT EXISTS robots_index BOOLEAN NOT NULL DEFAULT true`,
            `ALTER TABLE categories ADD COLUMN IF NOT EXISTS robots_follow BOOLEAN NOT NULL DEFAULT true`,
            `ALTER TABLE categories ADD COLUMN IF NOT EXISTS internal_links JSONB DEFAULT '[]'`,
          ]
          for (const stmt of categorySeoCols) {
            await execSafeDdl(stmt)
          }
          await widenCharacterVaryingColumnsToText("categories", [
            "seo_title",
            "focus_keyword",
            "search_intent",
            "canonical_url",
            "og_title",
            "og_image",
            "twitter_title",
            "twitter_image",
          ])

          await execSafeDdl(`
            CREATE TABLE IF NOT EXISTS category_seo_metadata (
              category_id ${categoryIdSqlType} PRIMARY KEY REFERENCES categories(id) ON DELETE NO ACTION,
              seo_title TEXT,
              meta_description TEXT,
              focus_keyword TEXT,
              secondary_keywords JSONB DEFAULT '[]',
              long_tail_keywords JSONB DEFAULT '[]',
              semantic_keywords JSONB DEFAULT '[]',
              search_intent TEXT,
              short_intro TEXT,
              seo_content_html TEXT,
              faqs JSONB DEFAULT '[]',
              related_search_terms JSONB DEFAULT '[]',
              canonical_url TEXT,
              og_title TEXT,
              og_description TEXT,
              og_image TEXT,
              twitter_title TEXT,
              twitter_description TEXT,
              twitter_image TEXT,
              robots_index BOOLEAN DEFAULT true,
              robots_follow BOOLEAN DEFAULT true,
              internal_links JSONB DEFAULT '[]',
              seo_score INTEGER DEFAULT 0,
              score_breakdown JSONB DEFAULT '{}',
              technical_audit JSONB DEFAULT '{}',
              last_model TEXT,
              last_optimized_at TIMESTAMP,
              approved_by TEXT,
              created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
              updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
          `)
          await widenCharacterVaryingColumnsToText("category_seo_metadata", [
            "seo_title",
            "focus_keyword",
            "search_intent",
            "canonical_url",
            "og_title",
            "og_image",
            "twitter_title",
            "twitter_image",
            "last_model",
            "approved_by",
          ])

          await execSafeDdl(`
            CREATE TABLE IF NOT EXISTS category_seo_runs (
              id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
              category_id ${categoryIdSqlType} NOT NULL REFERENCES categories(id) ON DELETE NO ACTION,
              status VARCHAR(32) NOT NULL CHECK (status IN ('processing', 'awaiting_approval', 'approved', 'rejected', 'failed')),
              ai_provider VARCHAR(64) NOT NULL DEFAULT 'google-gemini',
              ai_model TEXT NOT NULL,
              before_snapshot JSONB NOT NULL DEFAULT '{}',
              generated_payload JSONB,
              validation_report JSONB,
              current_stage VARCHAR(64),
              progress_state JSONB NOT NULL DEFAULT '{}',
              stage_checkpoint JSONB NOT NULL DEFAULT '{}',
              score_before INTEGER DEFAULT 0,
              score_after INTEGER DEFAULT 0,
              error_message TEXT,
              initiated_by TEXT,
              approved_by TEXT,
              started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
              completed_at TIMESTAMP,
              approved_at TIMESTAMP,
              created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
              updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
          `)
          await widenCharacterVaryingColumnsToText("category_seo_runs", [
            "ai_model",
            "initiated_by",
            "approved_by",
          ])
          await sql`CREATE INDEX IF NOT EXISTS idx_cat_seo_runs_cat ON category_seo_runs(category_id, started_at DESC)`

          await execSafeDdl(`
            CREATE TABLE IF NOT EXISTS category_seo_history (
              id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
              category_id ${categoryIdSqlType} NOT NULL REFERENCES categories(id) ON DELETE NO ACTION,
              run_id UUID REFERENCES category_seo_runs(id) ON DELETE SET NULL,
              previous_fields JSONB NOT NULL,
              new_fields JSONB NOT NULL,
              score_before INTEGER DEFAULT 0,
              score_after INTEGER DEFAULT 0,
              ai_provider VARCHAR(64) NOT NULL DEFAULT 'google-gemini',
              ai_model TEXT NOT NULL,
              approval_status VARCHAR(32) NOT NULL CHECK (approval_status IN ('approved', 'rejected', 'restored')),
              admin_id TEXT,
              admin_email TEXT,
              notes TEXT,
              created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
          `)
          await widenCharacterVaryingColumnsToText("category_seo_history", ["ai_model", "admin_id", "admin_email"])
        }
      }
      await ensureProductCatalogStandards()
    })().catch((err) => {
      globalForSeo.__reviveSeoSchemaReady = undefined
      throw err
    })
  }

  return globalForSeo.__reviveSeoSchemaReady
}

export function safeJsonParse<T>(val: unknown, fallback: T): T {
  if (val === null || val === undefined) return fallback
  if (typeof val === "object") return val as T
  if (typeof val === "string") {
    try {
      return JSON.parse(val) as T
    } catch {
      return fallback
    }
  }
  return fallback
}

export async function getSeoSettings(): Promise<SeoSettings> {
  await ensureSeoSchema()
  if (!hasDatabaseUrl) {
    return { ...getInMemorySeoStore().settings }
  }

  const rows = await sql`SELECT * FROM seo_settings WHERE id = 1 LIMIT 1`
  if (!rows || rows.length === 0) {
    return { ...DEFAULT_SEO_SETTINGS }
  }
  const r = rows[0] as any
  return {
    geminiModel: r.gemini_model || DEFAULT_SEO_SETTINGS.geminiModel,
    targetCategorySlugs: safeJsonParse<string[]>(r.target_category_slugs, DEFAULT_SEO_SETTINGS.targetCategorySlugs),
    targetCategoryIds: safeJsonParse<string[]>(r.target_category_ids, []),
    excludedCategorySlugs: safeJsonParse<string[]>(r.excluded_category_slugs, DEFAULT_SEO_SETTINGS.excludedCategorySlugs),
    reoptimizeAfterDays: Number(r.reoptimize_after_days) || 90,
    researchCacheHours: Number(r.research_cache_hours) || 24,
    brandVoiceNotes: r.brand_voice_notes || DEFAULT_SEO_SETTINGS.brandVoiceNotes,
    includeBrandInTitle: r.include_brand_in_title !== false,
    updatedBy: r.updated_by || null,
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
  }
}

export async function updateSeoSettings(partial: Partial<SeoSettings>, updatedBy: string): Promise<SeoSettings> {
  await ensureSeoSchema()
  const current = await getSeoSettings()
  const next: SeoSettings = {
    geminiModel: partial.geminiModel?.trim() || current.geminiModel,
    targetCategorySlugs: Array.isArray(partial.targetCategorySlugs)
      ? partial.targetCategorySlugs.map((s) => s.trim().toLowerCase()).filter(Boolean)
      : current.targetCategorySlugs,
    targetCategoryIds: Array.isArray(partial.targetCategoryIds)
      ? partial.targetCategoryIds.map((s) => String(s).trim()).filter(Boolean)
      : current.targetCategoryIds,
    excludedCategorySlugs: Array.isArray(partial.excludedCategorySlugs)
      ? partial.excludedCategorySlugs.map((s) => s.trim().toLowerCase()).filter(Boolean)
      : current.excludedCategorySlugs,
    reoptimizeAfterDays:
      partial.reoptimizeAfterDays !== undefined
        ? Math.max(1, Math.min(365, Number(partial.reoptimizeAfterDays) || 90))
        : current.reoptimizeAfterDays,
    researchCacheHours:
      partial.researchCacheHours !== undefined
        ? Math.max(1, Math.min(168, Number(partial.researchCacheHours) || 24))
        : current.researchCacheHours,
    brandVoiceNotes:
      typeof partial.brandVoiceNotes === "string" && partial.brandVoiceNotes.trim().length > 0
        ? partial.brandVoiceNotes.trim().slice(0, 1500)
        : current.brandVoiceNotes,
    includeBrandInTitle:
      typeof partial.includeBrandInTitle === "boolean" ? partial.includeBrandInTitle : current.includeBrandInTitle,
    updatedBy,
    updatedAt: new Date().toISOString(),
  }

  if (!hasDatabaseUrl) {
    getInMemorySeoStore().settings = next
    return next
  }

  await sql`
    UPDATE seo_settings SET
      gemini_model = ${next.geminiModel},
      target_category_slugs = ${JSON.stringify(next.targetCategorySlugs)}::jsonb,
      target_category_ids = ${JSON.stringify(next.targetCategoryIds)}::jsonb,
      excluded_category_slugs = ${JSON.stringify(next.excludedCategorySlugs)}::jsonb,
      reoptimize_after_days = ${next.reoptimizeAfterDays},
      research_cache_hours = ${next.researchCacheHours},
      brand_voice_notes = ${next.brandVoiceNotes},
      include_brand_in_title = ${next.includeBrandInTitle},
      updated_by = ${updatedBy},
      updated_at = NOW()
    WHERE id = 1
  `
  return next
}

const CONNECTION_STATE_LABELS: Record<IntegrationConnectionState, string> = {
  connected: "Connected",
  refreshing: "Refreshing",
  reconnection_required: "Reconnection Required",
  configuration_missing: "Configuration Missing",
  permission_error: "Permission Error",
  temporarily_unavailable: "Temporarily Unavailable",
  disconnected: "Disconnected",
}

function deriveGoogleIntegrationStatus(params: {
  provider: "gsc" | "ga4"
  row: any | null
  envClientId: boolean
  envSecret: boolean
  envRefresh: boolean
  targetConfigured: boolean
  siteUrl?: string | null
  propertyId?: string | null
  scopes: string[]
}): IntegrationStatus {
  const { provider, row, envClientId, envSecret, envRefresh, targetConfigured, siteUrl, propertyId, scopes } = params
  const hasOAuthClient = envClientId && envSecret
  const hasDbRefreshToken = Boolean(row?.encrypted_refresh_token ?? row?.encryptedRefreshToken)
  const refreshTokenStored = hasDbRefreshToken || envRefresh
  const isConnectedFlag = Boolean(row?.is_connected ?? row?.isConnected)
  const lastError = (row?.last_error ?? row?.lastError ?? null) as string | null
  const lastVerifiedAt = row?.last_verified_at ?? row?.lastVerifiedAt ?? null
  const tokenExpiresAt = row?.token_expires_at ?? row?.tokenExpiresAt ?? null
  const meta = safeJsonParse<Record<string, any>>(row?.metadata, {})
  const errorCode = (meta?.errorCode as string | null | undefined) ?? null
  const lastCheckedAt = (meta?.lastCheckedAt as string | null | undefined) ?? (lastVerifiedAt ? String(lastVerifiedAt) : null)

  const errorIndicatesReconnect = Boolean(
    lastError &&
      /invalid_grant|expired or revoked|token has been revoked|token_decrypt_failed|cannot be decrypted|invalid credentials/i.test(
        lastError,
      ),
  )
  const errorIndicatesPermission = Boolean(
    lastError &&
      /permission error|permission_error|insufficient|does not have access|not found or your google account/i.test(
        lastError,
      ),
  )

  const hasEncryptionKey = Boolean((process.env.OAUTH_ENCRYPTION_KEY || process.env.JWT_SECRET || "").trim().length >= 8)
  const storedScopeStr = String(row?.scope || "").trim()
  const resolvedScopes = storedScopeStr
    ? storedScopeStr.split(/\s+/).filter(Boolean)
    : scopes
  const lastRefreshRaw = row?.last_refresh_at ?? row?.lastRefreshAt ?? meta?.lastRefreshAt ?? null
  const lastRefreshAt = lastRefreshRaw ? new Date(lastRefreshRaw).toISOString() : null
  const lastApiSuccessAt = (meta?.lastApiSuccessAt as string | null | undefined) ?? null
  const accountId = (row?.account_id ?? row?.accountId ?? null) as string | null

  let connectionState: IntegrationConnectionState
  if (!hasOAuthClient) {
    connectionState = "configuration_missing"
  } else if (provider === "ga4" && !targetConfigured && refreshTokenStored) {
    connectionState = "configuration_missing"
  } else if (
    meta?.connectionState === "reconnection_required" ||
    meta?.requiresReconnect === true ||
    errorIndicatesReconnect
  ) {
    connectionState = "reconnection_required"
  } else if (meta?.connectionState === "permission_error" || errorIndicatesPermission) {
    connectionState = "permission_error"
  } else if (meta?.connectionState === "temporarily_unavailable") {
    connectionState = "temporarily_unavailable"
  } else if (meta?.connectionState === "refreshing") {
    connectionState = "refreshing"
  } else if ((row?.connection_status === "disconnected" || meta?.connectionState === "disconnected") && !envRefresh && !hasDbRefreshToken) {
    connectionState = "disconnected"
  } else if (meta?.connectionState === "disconnected" && !envRefresh) {
    connectionState = "disconnected"
  } else if ((isConnectedFlag && hasDbRefreshToken) || (envRefresh && hasOAuthClient && targetConfigured)) {
    connectionState = "connected"
  } else if (hasDbRefreshToken && !isConnectedFlag) {
    connectionState = "reconnection_required"
  } else {
    connectionState = "disconnected"
  }

  const connected = connectionState === "connected" || connectionState === "refreshing"
  const requiresReconnect =
    connectionState === "reconnection_required" ||
    (connectionState === "configuration_missing" && Boolean(meta?.requiresReconnect))

  return {
    provider,
    connected,
    configured: hasOAuthClient,
    connectionState,
    statusLabel: CONNECTION_STATE_LABELS[connectionState],
    requiresReconnect,
    refreshTokenStored,
    tokenExpiresAt: tokenExpiresAt ? new Date(tokenExpiresAt).toISOString() : null,
    errorCode: errorCode || (errorIndicatesReconnect ? "invalid_grant" : errorIndicatesPermission ? "permission_error" : null),
    lastCheckedAt,
    lastRefreshAt,
    lastApiSuccessAt,
    encryptionKeyReady: hasEncryptionKey,
    accountId,
    source: hasDbRefreshToken ? "oauth_db" : envRefresh ? "env" : "not_configured",
    accountEmail: row?.account_email || row?.accountEmail || null,
    siteUrl: provider === "gsc" ? siteUrl : undefined,
    propertyId: provider === "ga4" ? propertyId : undefined,
    scopes: resolvedScopes,
    lastVerifiedAt: lastVerifiedAt ? new Date(lastVerifiedAt).toISOString() : null,
    lastError,
    envReady: {
      clientId: envClientId,
      clientSecret: envSecret,
      refreshToken: envRefresh,
      targetConfigured,
      encryptionKey: hasEncryptionKey,
    },
  }
}

export function buildIntegrationSummary(
  geminiModel: string,
  gscRow: any | null,
  ga4Row: any | null,
): IntegrationStatus[] {
  const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0)
  const sharedClientId = Boolean(process.env.GOOGLE_OAUTH_CLIENT_ID?.trim())
  const sharedClientSecret = Boolean(process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim())

  const gscEnvClientId = Boolean(process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_ID?.trim()) || sharedClientId
  const gscEnvSecret = Boolean(process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET?.trim()) || sharedClientSecret
  const gscEnvRefresh = Boolean(process.env.GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN?.trim())
  const gscSiteUrl =
    gscRow?.site_url || gscRow?.siteUrl || process.env.GOOGLE_SEARCH_CONSOLE_SITE_URL?.trim() || "https://revivefurniture.pk/"

  const ga4EnvClientId = Boolean(process.env.GOOGLE_ANALYTICS_CLIENT_ID?.trim()) || sharedClientId
  const ga4EnvSecret = Boolean(process.env.GOOGLE_ANALYTICS_CLIENT_SECRET?.trim()) || sharedClientSecret
  const ga4EnvRefresh = Boolean(process.env.GOOGLE_ANALYTICS_REFRESH_TOKEN?.trim())
  const ga4PropId = ga4Row?.property_id || ga4Row?.propertyId || process.env.GOOGLE_ANALYTICS_PROPERTY_ID?.trim() || null

  return [
    {
      provider: "gemini",
      connected: hasGeminiKey,
      configured: hasGeminiKey,
      connectionState: hasGeminiKey ? "connected" : "configuration_missing",
      statusLabel: hasGeminiKey ? "Server Key Configured" : "Configuration Missing",
      requiresReconnect: false,
      source: hasGeminiKey ? "env" : "not_configured",
      model: geminiModel,
      lastError: hasGeminiKey ? null : "GEMINI_API_KEY environment variable is not set.",
    },
    deriveGoogleIntegrationStatus({
      provider: "gsc",
      row: gscRow,
      envClientId: gscEnvClientId,
      envSecret: gscEnvSecret,
      envRefresh: gscEnvRefresh,
      targetConfigured: Boolean(gscSiteUrl),
      siteUrl: gscSiteUrl,
      scopes: ["https://www.googleapis.com/auth/webmasters.readonly"],
    }),
    deriveGoogleIntegrationStatus({
      provider: "ga4",
      row: ga4Row,
      envClientId: ga4EnvClientId,
      envSecret: ga4EnvSecret,
      envRefresh: ga4EnvRefresh,
      targetConfigured: Boolean(ga4PropId),
      propertyId: ga4PropId,
      scopes: ["https://www.googleapis.com/auth/analytics.readonly"],
    }),
  ]
}

export function generateUuid(): string {
  return crypto.randomUUID()
}

function decorateModelHealth(
  raw: Omit<GeminiModelHealthRecord, "isCoolingDown" | "successRate">,
): GeminiModelHealthRecord {
  const total = raw.successCount + raw.failureCount
  const cooldownMs = raw.cooldownUntil ? new Date(raw.cooldownUntil).getTime() : 0
  return {
    ...raw,
    isCoolingDown: Boolean(cooldownMs && cooldownMs > Date.now()),
    successRate: total > 0 ? Math.round((raw.successCount / total) * 100) : null,
  }
}

function mapModelHealthRow(row: any): GeminiModelHealthRecord {
  return decorateModelHealth({
    model: String(row.model),
    tier: row.tier === "lite" ? "lite" : row.tier === "unknown" ? "unknown" : "capable",
    successCount: Number(row.success_count) || 0,
    failureCount: Number(row.failure_count) || 0,
    timeoutCount: Number(row.timeout_count) || 0,
    rateLimitCount: Number(row.rate_limit_count) || 0,
    unavailableCount: Number(row.unavailable_count) || 0,
    consecutiveFailures: Number(row.consecutive_failures) || 0,
    avgLatencyMs: row.avg_latency_ms !== null && row.avg_latency_ms !== undefined ? Number(row.avg_latency_ms) : null,
    lastLatencyMs:
      row.last_latency_ms !== null && row.last_latency_ms !== undefined ? Number(row.last_latency_ms) : null,
    lastErrorCode: row.last_error_code ? String(row.last_error_code) : null,
    lastErrorMessage: row.last_error_message ? String(row.last_error_message) : null,
    cooldownUntil: row.cooldown_until ? new Date(row.cooldown_until).toISOString() : null,
    lastSuccessAt: row.last_success_at ? new Date(row.last_success_at).toISOString() : null,
    lastFailureAt: row.last_failure_at ? new Date(row.last_failure_at).toISOString() : null,
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  })
}

export async function listModelHealthRecords(): Promise<GeminiModelHealthRecord[]> {
  try {
    await ensureSeoSchema()
    if (!hasDatabaseUrl) {
      const store = getInMemorySeoStore()
      return Object.values(store.modelHealth || {})
        .map(decorateModelHealth)
        .sort((a, b) => a.model.localeCompare(b.model))
    }
    const rows = await sql`SELECT * FROM seo_model_health ORDER BY model ASC`
    return (rows || []).map(mapModelHealthRow)
  } catch {
    return []
  }
}

export async function getModelHealthMap(): Promise<Record<string, GeminiModelHealthRecord>> {
  const list = await listModelHealthRecords()
  const map: Record<string, GeminiModelHealthRecord> = {}
  for (const rec of list) map[rec.model] = rec
  return map
}

function computeModelCooldownMs(errorCode: string | undefined, consecutiveFailures: number): number {
  const step = Math.max(0, Math.min(3, consecutiveFailures - 1))
  switch (errorCode) {
    case "GEMINI_MODEL_UNAVAILABLE":
      return 6 * 60 * 60 * 1000 // 6h for 404 / unsupported
    case "GEMINI_QUOTA_429":
      return [60_000, 180_000, 600_000, 1_200_000][step] // 1m -> 3m -> 10m -> 20m
    case "GEMINI_TIMEOUT":
    case "GEMINI_UNAVAILABLE_503":
    case "GEMINI_SERVER_500":
      return [120_000, 300_000, 900_000, 1_800_000][step] // 2m -> 5m -> 15m -> 30m
    case "GEMINI_INVALID_JSON":
    case "GEMINI_SCHEMA_VALIDATION":
      return consecutiveFailures >= 2 ? 90_000 : 0
    default:
      return consecutiveFailures >= 2 ? 120_000 : 0
  }
}

export async function recordModelAttemptOutcome(params: {
  model: string
  tier?: "capable" | "lite" | "unknown"
  success: boolean
  latencyMs: number
  errorCode?: string
  errorMessage?: string
}): Promise<void> {
  try {
    await ensureSeoSchema()
    const model = params.model.replace(/^models\//, "").trim()
    if (!model) return
    const tier = params.tier || (/flash-lite|lite/i.test(model) ? "lite" : "capable")
    const latencyMs = Math.max(1, Math.round(params.latencyMs || 1))
    const nowIso = new Date().toISOString()

    if (!hasDatabaseUrl) {
      const store = getInMemorySeoStore()
      const prev = store.modelHealth[model] || {
        model,
        tier,
        successCount: 0,
        failureCount: 0,
        timeoutCount: 0,
        rateLimitCount: 0,
        unavailableCount: 0,
        consecutiveFailures: 0,
        avgLatencyMs: null,
        lastLatencyMs: null,
        lastErrorCode: null,
        lastErrorMessage: null,
        cooldownUntil: null,
        lastSuccessAt: null,
        lastFailureAt: null,
        updatedAt: nowIso,
      }
      if (params.success) {
        const nextSuccess = prev.successCount + 1
        const nextAvg =
          prev.avgLatencyMs === null
            ? latencyMs
            : Math.round((prev.avgLatencyMs * prev.successCount + latencyMs) / nextSuccess)
        store.modelHealth[model] = {
          ...prev,
          tier,
          successCount: nextSuccess,
          consecutiveFailures: 0,
          avgLatencyMs: nextAvg,
          lastLatencyMs: latencyMs,
          lastErrorCode: null,
          lastErrorMessage: null,
          cooldownUntil: null,
          lastSuccessAt: nowIso,
          updatedAt: nowIso,
        }
      } else {
        const nextConsec = prev.consecutiveFailures + 1
        const cooldownMs = computeModelCooldownMs(params.errorCode, nextConsec)
        store.modelHealth[model] = {
          ...prev,
          tier,
          failureCount: prev.failureCount + 1,
          timeoutCount: prev.timeoutCount + (params.errorCode === "GEMINI_TIMEOUT" ? 1 : 0),
          rateLimitCount: prev.rateLimitCount + (params.errorCode === "GEMINI_QUOTA_429" ? 1 : 0),
          unavailableCount:
            prev.unavailableCount +
            (params.errorCode === "GEMINI_UNAVAILABLE_503" || params.errorCode === "GEMINI_SERVER_500" ? 1 : 0),
          consecutiveFailures: nextConsec,
          lastLatencyMs: latencyMs,
          lastErrorCode: params.errorCode || "GEMINI_ERROR",
          lastErrorMessage: (params.errorMessage || "").slice(0, 500) || null,
          cooldownUntil: cooldownMs > 0 ? new Date(Date.now() + cooldownMs).toISOString() : prev.cooldownUntil,
          lastFailureAt: nowIso,
          updatedAt: nowIso,
        }
      }
      return
    }

    if (params.success) {
      await sql`
        INSERT INTO seo_model_health (
          model, tier, success_count, failure_count, timeout_count, rate_limit_count, unavailable_count,
          consecutive_failures, avg_latency_ms, last_latency_ms, last_error_code, last_error_message,
          cooldown_until, last_success_at, updated_at
        ) VALUES (
          ${model}, ${tier}, 1, 0, 0, 0, 0,
          0, ${latencyMs}, ${latencyMs}, NULL, NULL,
          NULL, NOW(), NOW()
        )
        ON CONFLICT (model) DO UPDATE SET
          tier = EXCLUDED.tier,
          success_count = seo_model_health.success_count + 1,
          consecutive_failures = 0,
          avg_latency_ms = CASE
            WHEN seo_model_health.avg_latency_ms IS NULL THEN ${latencyMs}
            ELSE ROUND((seo_model_health.avg_latency_ms * seo_model_health.success_count + ${latencyMs})::numeric / (seo_model_health.success_count + 1))::integer
          END,
          last_latency_ms = ${latencyMs},
          last_error_code = NULL,
          last_error_message = NULL,
          cooldown_until = NULL,
          last_success_at = NOW(),
          updated_at = NOW()
      `
    } else {
      const existing = await sql`SELECT consecutive_failures FROM seo_model_health WHERE model = ${model} LIMIT 1`
      const nextConsec = (Number(existing?.[0]?.consecutive_failures) || 0) + 1
      const cooldownMs = computeModelCooldownMs(params.errorCode, nextConsec)
      const cooldownIso = cooldownMs > 0 ? new Date(Date.now() + cooldownMs).toISOString() : null
      const timeoutInc = params.errorCode === "GEMINI_TIMEOUT" ? 1 : 0
      const rateInc = params.errorCode === "GEMINI_QUOTA_429" ? 1 : 0
      const unavailInc =
        params.errorCode === "GEMINI_UNAVAILABLE_503" || params.errorCode === "GEMINI_SERVER_500" ? 1 : 0
      const errMsg = (params.errorMessage || "").slice(0, 500)

      await sql`
        INSERT INTO seo_model_health (
          model, tier, success_count, failure_count, timeout_count, rate_limit_count, unavailable_count,
          consecutive_failures, last_latency_ms, last_error_code, last_error_message,
          cooldown_until, last_failure_at, updated_at
        ) VALUES (
          ${model}, ${tier}, 0, 1, ${timeoutInc}, ${rateInc}, ${unavailInc},
          ${nextConsec}, ${latencyMs}, ${params.errorCode || "GEMINI_ERROR"}, ${errMsg},
          ${cooldownIso}::timestamp, NOW(), NOW()
        )
        ON CONFLICT (model) DO UPDATE SET
          tier = EXCLUDED.tier,
          failure_count = seo_model_health.failure_count + 1,
          timeout_count = seo_model_health.timeout_count + ${timeoutInc},
          rate_limit_count = seo_model_health.rate_limit_count + ${rateInc},
          unavailable_count = seo_model_health.unavailable_count + ${unavailInc},
          consecutive_failures = ${nextConsec},
          last_latency_ms = ${latencyMs},
          last_error_code = ${params.errorCode || "GEMINI_ERROR"},
          last_error_message = ${errMsg},
          cooldown_until = ${cooldownIso}::timestamp,
          last_failure_at = NOW(),
          updated_at = NOW()
      `
    }
  } catch {
    // Health telemetry must never abort a generation run
  }
}

export async function clearModelCooldown(model?: string): Promise<void> {
  try {
    await ensureSeoSchema()
    if (!hasDatabaseUrl) {
      const store = getInMemorySeoStore()
      if (model) {
        const key = model.replace(/^models\//, "").trim()
        if (store.modelHealth[key]) {
          store.modelHealth[key].cooldownUntil = null
          store.modelHealth[key].consecutiveFailures = 0
        }
      } else {
        for (const rec of Object.values(store.modelHealth)) {
          rec.cooldownUntil = null
          rec.consecutiveFailures = 0
        }
      }
      return
    }
    if (model) {
      const key = model.replace(/^models\//, "").trim()
      await sql`
        UPDATE seo_model_health
        SET cooldown_until = NULL, consecutive_failures = 0, updated_at = NOW()
        WHERE model = ${key}
      `
    } else {
      await sql`
        UPDATE seo_model_health
        SET cooldown_until = NULL, consecutive_failures = 0, updated_at = NOW()
      `
    }
  } catch {
    // ignore
  }
}

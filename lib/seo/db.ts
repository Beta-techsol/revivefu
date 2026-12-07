import crypto from "crypto"
import { sql } from "@/lib/db"
import type {
  DailyRunRecord,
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
          siteUrl: process.env.GOOGLE_SEARCH_CONSOLE_SITE_URL || "https://revivefurniture.pk/",
          propertyId: null,
          lastVerifiedAt: null,
          lastError: null,
        },
        ga4: {
          isConnected: false,
          encryptedRefreshToken: null,
          encryptedAccessToken: null,
          tokenExpiresAt: null,
          scope: null,
          accountEmail: null,
          siteUrl: null,
          propertyId: process.env.GOOGLE_ANALYTICS_PROPERTY_ID || null,
          lastVerifiedAt: null,
          lastError: null,
        },
      },
      metadata: {},
      dailyRuns: [],
      history: [],
      research: {},
      internalLinks: {},
    }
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

export async function ensureSeoSchema(): Promise<void> {
  if (!hasDatabaseUrl) {
    getInMemorySeoStore()
    return
  }

  if (!globalForSeo.__reviveSeoSchemaReady) {
    globalForSeo.__reviveSeoSchemaReady = (async () => {
      try {
        await sql`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`
      } catch {
        // Ignore if extension already exists or managed by Neon role
      }

      await sql`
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
        )
      `
      await sql`INSERT INTO seo_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING`

      await sql`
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
        )
      `

      await sql`
        CREATE TABLE IF NOT EXISTS seo_daily_runs (
          id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
          run_date DATE NOT NULL,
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
        )
      `

      await sql`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_seo_daily_runs_one_active_per_day
        ON seo_daily_runs(run_date)
        WHERE status IN ('processing', 'awaiting_approval', 'approved')
      `
      await sql`CREATE INDEX IF NOT EXISTS idx_seo_daily_runs_date ON seo_daily_runs(run_date DESC)`
      await sql`CREATE INDEX IF NOT EXISTS idx_seo_daily_runs_product ON seo_daily_runs(product_id)`
      await sql`CREATE INDEX IF NOT EXISTS idx_seo_daily_runs_status ON seo_daily_runs(status)`

      await sql`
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
        )
      `

      await sql`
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
        )
      `
      await sql`CREATE INDEX IF NOT EXISTS idx_seo_history_product ON seo_optimization_history(product_id, created_at DESC)`

      await sql`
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
        )
      `
      await sql`CREATE INDEX IF NOT EXISTS idx_seo_research_product ON seo_keyword_research(product_id, created_at DESC)`

      await sql`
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
        )
      `
      await sql`CREATE INDEX IF NOT EXISTS idx_seo_internal_links_product ON seo_internal_links(product_id)`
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

export function buildIntegrationSummary(
  geminiModel: string,
  gscRow: any | null,
  ga4Row: any | null,
): IntegrationStatus[] {
  const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0)

  const gscEnvClientId = Boolean(process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_ID?.trim())
  const gscEnvSecret = Boolean(process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET?.trim())
  const gscEnvRefresh = Boolean(process.env.GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN?.trim())
  const gscSiteUrl =
    gscRow?.site_url || gscRow?.siteUrl || process.env.GOOGLE_SEARCH_CONSOLE_SITE_URL?.trim() || "https://revivefurniture.pk/"

  const gscDbConnected = Boolean((gscRow?.is_connected ?? gscRow?.isConnected) && (gscRow?.encrypted_refresh_token ?? gscRow?.encryptedRefreshToken))
  const gscEnvConnected = gscEnvClientId && gscEnvSecret && gscEnvRefresh

  const ga4EnvClientId = Boolean(process.env.GOOGLE_ANALYTICS_CLIENT_ID?.trim())
  const ga4EnvSecret = Boolean(process.env.GOOGLE_ANALYTICS_CLIENT_SECRET?.trim())
  const ga4EnvRefresh = Boolean(process.env.GOOGLE_ANALYTICS_REFRESH_TOKEN?.trim())
  const ga4PropId = ga4Row?.property_id || ga4Row?.propertyId || process.env.GOOGLE_ANALYTICS_PROPERTY_ID?.trim() || null

  const ga4DbConnected = Boolean((ga4Row?.is_connected ?? ga4Row?.isConnected) && (ga4Row?.encrypted_refresh_token ?? ga4Row?.encryptedRefreshToken))
  const ga4EnvConnected = ga4EnvClientId && ga4EnvSecret && ga4EnvRefresh && Boolean(ga4PropId)

  return [
    {
      provider: "gemini",
      connected: hasGeminiKey,
      configured: hasGeminiKey,
      source: hasGeminiKey ? "env" : "not_configured",
      model: geminiModel,
      lastError: hasGeminiKey ? null : "GEMINI_API_KEY environment variable is not set.",
    },
    {
      provider: "gsc",
      connected: gscDbConnected || gscEnvConnected,
      configured: gscEnvClientId && gscEnvSecret,
      source: gscDbConnected ? "oauth_db" : gscEnvConnected ? "env" : "not_configured",
      accountEmail: gscRow?.account_email || gscRow?.accountEmail || null,
      siteUrl: gscSiteUrl,
      scopes: ["https://www.googleapis.com/auth/webmasters.readonly"],
      lastVerifiedAt: gscRow?.last_verified_at || gscRow?.lastVerifiedAt || null,
      lastError: gscRow?.last_error || gscRow?.lastError || null,
      envReady: {
        clientId: gscEnvClientId,
        clientSecret: gscEnvSecret,
        refreshToken: gscEnvRefresh,
        targetConfigured: Boolean(gscSiteUrl),
      },
    },
    {
      provider: "ga4",
      connected: ga4DbConnected || ga4EnvConnected,
      configured: ga4EnvClientId && ga4EnvSecret,
      source: ga4DbConnected ? "oauth_db" : ga4EnvConnected ? "env" : "not_configured",
      accountEmail: ga4Row?.account_email || ga4Row?.accountEmail || null,
      propertyId: ga4PropId,
      scopes: ["https://www.googleapis.com/auth/analytics.readonly"],
      lastVerifiedAt: ga4Row?.last_verified_at || ga4Row?.lastVerifiedAt || null,
      lastError: ga4Row?.last_error || ga4Row?.lastError || null,
      envReady: {
        clientId: ga4EnvClientId,
        clientSecret: ga4EnvSecret,
        refreshToken: ga4EnvRefresh,
        targetConfigured: Boolean(ga4PropId),
      },
    },
  ]
}

export function generateUuid(): string {
  return crypto.randomUUID()
}

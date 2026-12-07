import { sql } from "@/lib/db"
import { ensureSeoSchema, getInMemorySeoStore, getSeoSettings, hasDatabaseUrl, safeJsonParse } from "./db"
import { fetchGa4ProductMetrics } from "./ga4"
import { fetchGscProductData } from "./gsc"
import type { KeywordResearchData, ProductSeoSnapshot } from "./types"

export interface CatalogLinkContext {
  officeCategories: Array<{ id: string; name: string; slug: string }>
  relatedProducts: Array<{ id: string; name: string; slug: string; categoryName: string | null }>
  relevantBlogs: Array<{ id: string; title: string; slug: string; category: string | null }>
}

/**
 * Fetches live Google Autocomplete suggestions for Pakistan (gl=pk&hl=en) with a bounded timeout.
 */
async function fetchGoogleAutocomplete(queries: string[]): Promise<{ suggestions: string[]; requestsMade: number }> {
  const suggestions = new Set<string>()
  const uniqueQueries = Array.from(new Set(queries.map((q) => q.trim()).filter((q) => q.length >= 3))).slice(0, 3)

  for (const q of uniqueQueries) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 3500)
    try {
      const url = `https://suggestqueries.google.com/complete/search?client=firefox&gl=pk&hl=en&q=${encodeURIComponent(q)}`
      const resp = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; ReviveFurnitureSEO/1.0)" },
        cache: "no-store",
        signal: controller.signal,
      })
      if (resp.ok) {
        const data = await resp.json()
        if (Array.isArray(data) && Array.isArray(data[1])) {
          for (const item of data[1]) {
            if (typeof item === "string" && item.trim()) {
              suggestions.add(item.trim())
            }
          }
        }
      }
    } catch {
      // Autocomplete is opportunistic; never fail the pipeline if unavailable
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    suggestions: Array.from(suggestions).slice(0, 18),
    requestsMade: uniqueQueries.length,
  }
}

export async function fetchCatalogLinkContext(
  product: ProductSeoSnapshot,
  officeCategories: Array<{ id: string; name: string; slug: string }>,
): Promise<CatalogLinkContext> {
  let relatedProducts: Array<{ id: string; name: string; slug: string; categoryName: string | null }> = []
  let relevantBlogs: Array<{ id: string; title: string; slug: string; category: string | null }> = []

  try {
    if (!hasDatabaseUrl) {
      const allProds = await sql`SELECT * FROM products WHERE status = 'active'`
      relatedProducts = (allProds || [])
        .filter((p: any) => String(p.id) !== product.productId)
        .filter((p: any) =>
          (p.categories || []).some((c: any) => officeCategories.some((oc) => oc.id === String(c.id))) ||
          officeCategories.some((oc) => oc.id === String(p.category_id)),
        )
        .slice(0, 8)
        .map((p: any) => ({
          id: String(p.id),
          name: String(p.name),
          slug: String(p.slug),
          categoryName: p.category_name || null,
        }))

      const blogs = await sql`SELECT * FROM blog_posts`
      relevantBlogs = (blogs || [])
        .filter((b: any) => b.status === "published")
        .slice(0, 6)
        .map((b: any) => ({
          id: String(b.id),
          title: String(b.title),
          slug: String(b.slug),
          category: b.category || null,
        }))
    } else {
      const catIds = officeCategories.map((c) => c.id)
      if (catIds.length > 0) {
        const relRows = await sql`
          SELECT DISTINCT p.id::text as id, p.name, p.slug, c.name as category_name
          FROM products p
          LEFT JOIN categories c ON p.category_id = c.id
          LEFT JOIN product_categories pc ON p.id = pc.product_id
          WHERE p.status = 'active'
            AND p.id::text <> ${product.productId}
            AND (p.category_id::text = ANY(${catIds}) OR pc.category_id::text = ANY(${catIds}))
          ORDER BY p.name ASC
          LIMIT 10
        `
        relatedProducts = (relRows || []).map((r: any) => ({
          id: String(r.id),
          name: String(r.name),
          slug: String(r.slug),
          categoryName: r.category_name || null,
        }))
      }

      const blogRows = await sql`
        SELECT id::text as id, title, slug, category
        FROM blog_posts
        WHERE status = 'published'
        ORDER BY published_at DESC NULLS LAST, created_at DESC
        LIMIT 8
      `
      relevantBlogs = (blogRows || []).map((b: any) => ({
        id: String(b.id),
        title: String(b.title),
        slug: String(b.slug),
        category: b.category || null,
      }))
    }
  } catch (err) {
    console.warn("Non-fatal error fetching catalog internal link context:", err)
  }

  return {
    officeCategories,
    relatedProducts,
    relevantBlogs,
  }
}

export async function getCachedResearch(productId: string): Promise<KeywordResearchData | null> {
  await ensureSeoSchema()
  if (!hasDatabaseUrl) {
    const cached = getInMemorySeoStore().research[productId]
    if (!cached) return null
    if (new Date(cached.expiresAt).getTime() <= Date.now()) return null
    return cached
  }

  const rows = await sql`
    SELECT *
    FROM seo_keyword_research
    WHERE product_id = ${productId}
      AND expires_at > NOW()
    ORDER BY created_at DESC
    LIMIT 1
  `
  if (!rows || rows.length === 0) return null
  const r = rows[0] as any
  return {
    productId: String(r.product_id),
    focusKeyword: r.focus_keyword || "",
    secondaryKeywords: safeJsonParse(r.secondary_keywords, []),
    longTailKeywords: safeJsonParse(r.long_tail_keywords, []),
    semanticKeywords: safeJsonParse(r.semantic_keywords, []),
    searchIntent: r.search_intent || "Commercial Investigation / Transactional",
    entities: safeJsonParse(r.entities, []),
    userQuestions: safeJsonParse(r.user_questions, []),
    intentGaps: safeJsonParse(r.intent_gaps, []),
    gscData: safeJsonParse(r.gsc_data, {
      available: false,
      insufficientData: true,
      pageMetrics: { clicks: 0, impressions: 0, ctr: 0, position: null },
      topQueries: [],
      siteOfficeQueries: [],
    }),
    ga4Data: safeJsonParse(r.ga4_data, {
      available: false,
      insufficientData: true,
      organicSessions: 0,
      organicUsers: 0,
      engagementRate: null,
      conversions: 0,
      pageViews: 0,
    }),
    autocompleteSuggestions: safeJsonParse(r.autocomplete_suggestions, []),
    dataSources: safeJsonParse(r.data_sources, []),
    insufficientGscData: Boolean(r.insufficient_gsc_data),
    cachedAt: new Date(r.created_at).toISOString(),
    expiresAt: new Date(r.expires_at).toISOString(),
  }
}

export async function saveKeywordResearch(data: KeywordResearchData): Promise<void> {
  await ensureSeoSchema()
  if (!hasDatabaseUrl) {
    getInMemorySeoStore().research[data.productId] = data
    return
  }

  await sql`
    INSERT INTO seo_keyword_research (
      product_id, focus_keyword, secondary_keywords, long_tail_keywords, semantic_keywords,
      search_intent, entities, user_questions, intent_gaps,
      gsc_data, ga4_data, autocomplete_suggestions, data_sources, insufficient_gsc_data, expires_at
    ) VALUES (
      ${data.productId},
      ${data.focusKeyword},
      ${JSON.stringify(data.secondaryKeywords)}::jsonb,
      ${JSON.stringify(data.longTailKeywords)}::jsonb,
      ${JSON.stringify(data.semanticKeywords)}::jsonb,
      ${data.searchIntent},
      ${JSON.stringify(data.entities)}::jsonb,
      ${JSON.stringify(data.userQuestions)}::jsonb,
      ${JSON.stringify(data.intentGaps)}::jsonb,
      ${JSON.stringify(data.gscData)}::jsonb,
      ${JSON.stringify(data.ga4Data)}::jsonb,
      ${JSON.stringify(data.autocompleteSuggestions)}::jsonb,
      ${JSON.stringify(data.dataSources)}::jsonb,
      ${data.insufficientGscData},
      ${data.expiresAt}
    )
  `
}

export async function gatherProductResearchWithMeta(
  product: ProductSeoSnapshot,
  forceRefresh = false,
): Promise<{
  research: KeywordResearchData
  fromCache: boolean
  autocompleteRequestsMade: number
}> {
  if (!forceRefresh) {
    const cached = await getCachedResearch(product.productId)
    if (cached) {
      return {
        research: cached,
        fromCache: true,
        autocompleteRequestsMade: 0,
      }
    }
  }

  const settings = await getSeoSettings()
  const seedQueries = [
    `${product.name} Pakistan`,
    `${product.name} price in Pakistan`,
    product.categoryName ? `${product.categoryName} Lahore` : `${product.name} Lahore`,
  ]

  // Fetch GSC, GA4, and Google Autocomplete concurrently within bounded timeouts
  const [gscData, ga4Data, autocompleteRes] = await Promise.all([
    fetchGscProductData(product.productUrl),
    fetchGa4ProductMetrics(product.slug),
    fetchGoogleAutocomplete(seedQueries),
  ])

  const autocompleteSuggestions = autocompleteRes.suggestions
  const dataSources: string[] = ["Catalog Specifications & Category Context"]
  if (gscData.available && !gscData.insufficientData) {
    dataSources.unshift("Google Search Console (Actual Queries)")
  } else if (gscData.available) {
    dataSources.push("Google Search Console (Connected - Insufficient Product Impressions)")
  }
  if (ga4Data.available) {
    dataSources.push("Google Analytics 4 (Organic Landing Metrics)")
  }
  if (autocompleteSuggestions.length > 0) {
    dataSources.push("Google Autocomplete (PK)")
  }

  const now = new Date()
  const expiresAt = new Date(now.getTime() + settings.researchCacheHours * 60 * 60 * 1000)

  const defaultFocus =
    gscData.topQueries[0]?.query ||
    product.focusKeyword ||
    `${product.name} Pakistan`

  const research: KeywordResearchData = {
    productId: product.productId,
    focusKeyword: defaultFocus,
    secondaryKeywords: product.secondaryKeywords,
    longTailKeywords: autocompleteSuggestions.slice(0, 6),
    semanticKeywords: [],
    searchIntent: "Commercial Investigation & Transactional",
    entities: [product.name, product.categoryName || "Office Furniture", product.material || "", "Pakistan"].filter(Boolean),
    userQuestions: [],
    intentGaps: [],
    gscData,
    ga4Data,
    autocompleteSuggestions,
    dataSources,
    insufficientGscData: gscData.insufficientData,
    cachedAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
  }

  await saveKeywordResearch(research)
  return {
    research,
    fromCache: false,
    autocompleteRequestsMade: autocompleteRes.requestsMade,
  }
}

export async function gatherProductResearch(
  product: ProductSeoSnapshot,
  forceRefresh = false,
): Promise<KeywordResearchData> {
  const res = await gatherProductResearchWithMeta(product, forceRefresh)
  return res.research
}

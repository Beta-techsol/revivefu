import { sql } from "@/lib/db"
import { ensureSeoSchema, getInMemorySeoStore, getSeoSettings, hasDatabaseUrl, safeJsonParse } from "./db"
import { fetchGa4ProductMetrics } from "./ga4"
import { fetchGscProductData } from "./gsc"
import { executeWithDiagnostics, SEO_FIELD_LIMITS } from "./validation"
import type { CategorySeoSnapshot, KeywordResearchData, ProductSeoSnapshot } from "./types"

export interface CatalogLinkContext {
  officeCategories: Array<{ id: string; name: string; slug: string }>
  relatedProducts: Array<{ id: string; name: string; slug: string; categoryName: string | null }>
  relevantBlogs: Array<{ id: string; title: string; slug: string; category: string | null }>
}

const PAKISTAN_CITIES = ["Lahore", "Karachi", "Islamabad", "Rawalpindi", "Faisalabad"]

function buildFurnitureAttributesContext(product: ProductSeoSnapshot): {
  entities: string[]
  marketOpportunityNotes: string[]
} {
  const entities = new Set<string>([
    product.name,
    product.categoryName || "Furniture",
    product.brand || "Revive Furniture",
    "Pakistan",
  ])
  if (product.material) entities.add(product.material)
  if (product.color) entities.add(product.color)
  if (product.roomType) entities.add(product.roomType)
  for (const c of product.allCategories || []) {
    if (c.name) entities.add(c.name)
  }

  const notes: string[] = [
    `Price positioning: PKR ${Number(product.price || 0).toLocaleString()}`,
    `Primary category scope: ${product.categoryName || "Furniture"}`,
    `City relevance candidates when natural: ${PAKISTAN_CITIES.slice(0, 3).join(", ")}`,
  ]
  if (product.material) notes.push(`Confirmed material: ${product.material}`)
  else notes.push("Material not specified in database — avoid inventing wood, fabric, or metal claims.")

  if (product.color) notes.push(`Confirmed color/finish: ${product.color}`)
  else notes.push("Color/finish not specified — omit color claims unless grounded.")

  if (!product.dimensions) {
    notes.push("Dimensions not specified — never fabricate measurements.")
  }

  return {
    entities: Array.from(entities).filter(Boolean),
    marketOpportunityNotes: notes,
  }
}

async function fetchGoogleAutocomplete(queries: string[]): Promise<{ suggestions: string[]; requestsMade: number }> {
  const suggestions = new Set<string>()
  const uniqueQueries = Array.from(new Set(queries.map((q) => q.trim()).filter((q) => q.length >= 3))).slice(0, 3)

  await Promise.all(
    uniqueQueries.map(async (q) => {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 2000)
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
        // Opportunistic lookup; never fail the pipeline
      } finally {
        clearTimeout(timer)
      }
    }),
  )

  return {
    suggestions: Array.from(suggestions).slice(0, 18),
    requestsMade: uniqueQueries.length,
  }
}

async function fetchExternalSerpSignals(query: string): Promise<{
  serpStatus: "available" | "unavailable"
  serpNote: string
  competitorInsights: string[]
}> {
  const serperKey = process.env.SERPER_API_KEY?.trim()
  if (!serperKey) {
    return {
      serpStatus: "unavailable",
      serpNote:
        "External SERP API (SERPER_API_KEY) is not configured. Using Google Search Console, GA4, Google Autocomplete (PK), and verified catalog attributes only.",
      competitorInsights: [],
    }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 2500)
  try {
    const resp = await fetch("https://google.serper.dev/search", {
      method: "POST",
      headers: {
        "X-API-KEY": serperKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ q: query, gl: "pk", hl: "en", num: 5 }),
      signal: controller.signal,
    })
    if (!resp.ok) {
      return {
        serpStatus: "unavailable",
        serpNote: `SERP lookup returned HTTP ${resp.status}; continuing with GSC/GA4/Autocomplete signals.`,
        competitorInsights: [],
      }
    }
    const json = await resp.json()
    const organic = Array.isArray(json?.organic) ? json.organic : []
    const insights = organic
      .slice(0, 5)
      .map((item: any) => `${String(item.title || "").trim()} (${String(item.link || "").replace(/^https?:\/\//, "").split("/")[0]})`)
      .filter(Boolean)
    return {
      serpStatus: insights.length > 0 ? "available" : "unavailable",
      serpNote:
        insights.length > 0
          ? `Inspected ${insights.length} live Pakistan SERP results via Serper.`
          : "Serper returned no organic competitor snippets for this query.",
      competitorInsights: insights,
    }
  } catch {
    return {
      serpStatus: "unavailable",
      serpNote: "Live SERP request timed out or failed; falling back to GSC/GA4/Autocomplete without fabricated SERP data.",
      competitorInsights: [],
    }
  } finally {
    clearTimeout(timer)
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
      const [relRows, blogRows] = await Promise.all([
        catIds.length > 0
          ? sql`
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
          : Promise.resolve([]),
        sql`
          SELECT id::text as id, title, slug, category
          FROM blog_posts
          WHERE status = 'published'
          ORDER BY published_at DESC NULLS LAST, created_at DESC
          LIMIT 8
        `,
      ])
      relatedProducts = (relRows || []).map((r: any) => ({
        id: String(r.id),
        name: String(r.name),
        slug: String(r.slug),
        categoryName: r.category_name || null,
      }))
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

export async function fetchCategoryLinkContext(category: CategorySeoSnapshot): Promise<CatalogLinkContext> {
  let otherCategories: Array<{ id: string; name: string; slug: string }> = []
  let relevantBlogs: Array<{ id: string; title: string; slug: string; category: string | null }> = []

  try {
    const allCats = await sql`SELECT id::text as id, name, slug FROM categories WHERE is_active = true`
    otherCategories = (allCats || [])
      .filter((c: any) => String(c.id) !== category.categoryId)
      .slice(0, 8)
      .map((c: any) => ({
        id: String(c.id),
        name: String(c.name),
        slug: String(c.slug),
      }))

    const blogRows = hasDatabaseUrl
      ? await sql`
          SELECT id::text as id, title, slug, category
          FROM blog_posts
          WHERE status = 'published'
          ORDER BY published_at DESC NULLS LAST, created_at DESC
          LIMIT 8
        `
      : await sql`SELECT * FROM blog_posts`

    relevantBlogs = (blogRows || [])
      .filter((b: any) => !b.status || b.status === "published")
      .slice(0, 6)
      .map((b: any) => ({
        id: String(b.id),
        title: String(b.title),
        slug: String(b.slug),
        category: b.category || null,
      }))
  } catch (err) {
    console.warn("Non-fatal error fetching category internal link context:", err)
  }

  return {
    officeCategories: otherCategories,
    relatedProducts: category.sampleProducts.map((p) => ({
      id: p.id,
      name: p.name,
      slug: p.slug,
      categoryName: category.name,
    })),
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
    serpStatus: r.serp_status === "available" ? "available" : "unavailable",
    serpNote:
      r.serp_note ||
      "SERP data unavailable unless Serper API is configured; research relies on GSC, GA4, Autocomplete (PK), and catalog facts.",
    competitorInsights: safeJsonParse(r.competitor_insights, []),
    marketOpportunityNotes: safeJsonParse(r.market_opportunity_notes, []),
    cachedAt: new Date(r.created_at).toISOString(),
    expiresAt: new Date(r.expires_at).toISOString(),
  }
}

export async function saveKeywordResearch(data: KeywordResearchData): Promise<void> {
  await ensureSeoSchema()
  const checks = [
    {
      field: "focusKeyword",
      column: "focus_keyword",
      value: data.focusKeyword,
      maxLength: SEO_FIELD_LIMITS.focusKeyword,
    },
    {
      field: "searchIntent",
      column: "search_intent",
      value: data.searchIntent,
      maxLength: SEO_FIELD_LIMITS.searchIntent,
    },
  ]

  await executeWithDiagnostics(
    "seo_keyword_research",
    checks,
    async () => {
      if (!hasDatabaseUrl) {
        getInMemorySeoStore().research[data.productId] = data
        return
      }

      await sql`
        INSERT INTO seo_keyword_research (
          product_id, focus_keyword, secondary_keywords, long_tail_keywords, semantic_keywords,
          search_intent, entities, user_questions, intent_gaps,
          gsc_data, ga4_data, autocomplete_suggestions, data_sources, insufficient_gsc_data,
          serp_status, serp_note, competitor_insights, market_opportunity_notes, expires_at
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
          ${data.serpStatus},
          ${data.serpNote},
          ${JSON.stringify(data.competitorInsights || [])}::jsonb,
          ${JSON.stringify(data.marketOpportunityNotes || [])}::jsonb,
          ${data.expiresAt}
        )
      `
    },
    hasDatabaseUrl,
  )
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

  const attrCtx = buildFurnitureAttributesContext(product)

  const withResearchDeadline = <T,>(promise: Promise<T>, fallback: T, ms = 5500): Promise<T> =>
    new Promise<T>((resolve) => {
      const t = setTimeout(() => resolve(fallback), ms)
      promise
        .then((val) => {
          clearTimeout(t)
          resolve(val)
        })
        .catch(() => {
          clearTimeout(t)
          resolve(fallback)
        })
    })

  const [gscData, ga4Data, autocompleteRes, serpRes] = await Promise.all([
    withResearchDeadline(fetchGscProductData(product.productUrl), {
      available: false,
      insufficientData: true,
      reason: "Search Console lookup timed out (>5.5s); continuing with catalog & keyword signals.",
      pageMetrics: { clicks: 0, impressions: 0, ctr: 0, position: null },
      topQueries: [],
      siteOfficeQueries: [],
    }),
    withResearchDeadline(fetchGa4ProductMetrics(product.slug), {
      available: false,
      insufficientData: true,
      reason: "GA4 lookup timed out (>5.5s); continuing with catalog & keyword signals.",
      organicSessions: 0,
      organicUsers: 0,
      engagementRate: null,
      conversions: 0,
      pageViews: 0,
    }),
    withResearchDeadline(fetchGoogleAutocomplete(seedQueries), { suggestions: [], requestsMade: 0 }, 3500),
    withResearchDeadline(
      fetchExternalSerpSignals(`${product.name} price in Pakistan`),
      {
        serpStatus: "unavailable" as const,
        serpNote: "SERP lookup timed out (>3.5s); continuing without competitor snippets.",
        competitorInsights: [],
      },
      3500,
    ),
  ])

  const autocompleteSuggestions = autocompleteRes.suggestions
  const dataSources: string[] = ["Catalog Specifications & Furniture Taxonomy"]
  if (gscData.available && !gscData.insufficientData) {
    dataSources.unshift("Google Search Console (Actual Queries)")
  } else if (gscData.available) {
    dataSources.push("Google Search Console (Connected - Low Product Impressions)")
  }
  if (ga4Data.available) {
    dataSources.push("Google Analytics 4 (Organic Landing Metrics)")
  }
  if (autocompleteSuggestions.length > 0) {
    dataSources.push("Google Autocomplete (PK)")
  }
  if (serpRes.serpStatus === "available") {
    dataSources.push("Live SERP Competitor Results (PK)")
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
    semanticKeywords: product.semanticKeywords,
    searchIntent: product.searchIntent || "Commercial Investigation & Transactional",
    entities: attrCtx.entities,
    userQuestions: product.relatedSearchTerms || [],
    intentGaps: [],
    gscData,
    ga4Data,
    autocompleteSuggestions,
    dataSources,
    insufficientGscData: gscData.insufficientData,
    serpStatus: serpRes.serpStatus,
    serpNote: serpRes.serpNote,
    competitorInsights: serpRes.competitorInsights,
    marketOpportunityNotes: attrCtx.marketOpportunityNotes,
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

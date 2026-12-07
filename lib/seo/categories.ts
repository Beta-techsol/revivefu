import { sql } from "@/lib/db"
import { getInMemorySeoStore, getSeoSettings, hasDatabaseUrl, safeJsonParse } from "./db"
import {
  normalizeSeoSource,
  parseFaqs,
  parseImageAltTexts,
  parseInternalLinks,
  parseStringArray,
  resolveActiveCategorySeo,
  resolveActiveProductSeo,
} from "./resolve-active-seo"
import type { CategorySeoSnapshot, ProductSeoSnapshot, SeoSettings } from "./types"

export interface CategoryNode {
  id: string
  name: string
  slug: string
  description: string | null
  parentId: string | null
  isActive: boolean
  productCount?: number
}

export interface OfficeCategoryResolution {
  allCategories: CategoryNode[]
  rootCategories: CategoryNode[]
  includedCategories: CategoryNode[]
  includedCategoryIds: string[]
  excludedCategoryIds: string[]
}

function normalizeSlug(val: string | null | undefined): string {
  return (val || "").trim().toLowerCase()
}

function isExcludedCategory(cat: CategoryNode, excludedSlugs: string[]): boolean {
  const slug = normalizeSlug(cat.slug)
  const nameSlug = normalizeSlug(cat.name).replace(/\s+/g, "-")
  return excludedSlugs.some((ex) => {
    const clean = ex.trim().toLowerCase()
    if (!clean) return false
    return slug === clean || nameSlug === clean || slug.includes(clean)
  })
}

function isTargetRootCategory(cat: CategoryNode, settings: SeoSettings): boolean {
  if (isExcludedCategory(cat, settings.excludedCategorySlugs)) return false

  if (settings.targetCategoryIds.length > 0) {
    return settings.targetCategoryIds.includes(String(cat.id))
  }

  const slug = normalizeSlug(cat.slug)
  const nameLower = (cat.name || "").trim().toLowerCase()
  const targetMatch = settings.targetCategorySlugs.some((t) => {
    const clean = t.trim().toLowerCase()
    return slug === clean || slug.includes(clean)
  })
  if (targetMatch) return true

  return nameLower === "office" || nameLower === "office furniture" || /\boffice\b/i.test(nameLower)
}

export async function fetchAllCategories(): Promise<CategoryNode[]> {
  if (!hasDatabaseUrl) {
    const rows = await sql`SELECT * FROM categories`
    return (rows || []).map((r: any) => ({
      id: String(r.id),
      name: String(r.name || ""),
      slug: String(r.slug || ""),
      description: r.description || null,
      parentId: r.parent_id ? String(r.parent_id) : null,
      isActive: r.is_active !== false,
      productCount: Number(r.product_count) || 0,
    }))
  }

  const rows = await sql`
    SELECT
      id::text as id,
      name,
      slug,
      description,
      parent_id::text as parent_id,
      is_active
    FROM categories
    ORDER BY sort_order ASC, name ASC
  `
  return (rows || []).map((r: any) => ({
    id: String(r.id),
    name: String(r.name || ""),
    slug: String(r.slug || ""),
    description: r.description || null,
    parentId: r.parent_id ? String(r.parent_id) : null,
    isActive: r.is_active !== false,
  }))
}

export async function resolveTargetCategories(customSettings?: SeoSettings): Promise<OfficeCategoryResolution> {
  const settings = customSettings || (await getSeoSettings())
  const allCategories = await fetchAllCategories()

  const excludedCategoryIds = allCategories
    .filter((c) => isExcludedCategory(c, settings.excludedCategorySlugs))
    .map((c) => c.id)

  const excludedSet = new Set(excludedCategoryIds)
  const rootCategories = allCategories.filter((c) => c.isActive && isTargetRootCategory(c, settings))

  const includedMap = new Map<string, CategoryNode>()
  const queue: CategoryNode[] = [...rootCategories]

  while (queue.length > 0) {
    const current = queue.shift()!
    if (includedMap.has(current.id) || excludedSet.has(current.id)) continue
    includedMap.set(current.id, current)

    const children = allCategories.filter(
      (child) => child.parentId === current.id && child.isActive && !excludedSet.has(child.id),
    )
    for (const child of children) {
      if (!includedMap.has(child.id)) {
        queue.push(child)
      }
    }
  }

  const includedCategories = Array.from(includedMap.values())
  return {
    allCategories,
    rootCategories,
    includedCategories,
    includedCategoryIds: includedCategories.map((c) => c.id),
    excludedCategoryIds,
  }
}

export async function getEligibleTargetProducts(customSettings?: SeoSettings): Promise<{
  resolution: OfficeCategoryResolution
  products: ProductSeoSnapshot[]
}> {
  const settings = customSettings || (await getSeoSettings())
  const resolution = await resolveTargetCategories(settings)
  const includedIdSet = new Set(resolution.includedCategoryIds)
  const excludedIdSet = new Set(resolution.excludedCategoryIds)

  if (includedIdSet.size === 0) {
    return { resolution, products: [] }
  }

  const baseUrl = (process.env.NEXT_PUBLIC_BASE_URL || "https://revivefurniture.pk").replace(/\/$/, "")

  let rawProducts: any[] = []
  if (!hasDatabaseUrl) {
    rawProducts = await sql`SELECT * FROM products WHERE status = 'active'`
  } else {
    const targetIds = Array.from(includedIdSet)
    rawProducts = await sql`
      SELECT DISTINCT ON (p.id)
        p.id::text as id,
        p.slug,
        p.name,
        p.sku,
        p.price::numeric as price,
        p.compare_price::numeric as compare_price,
        p.description,
        p.short_description,
        p.category_id::text as category_id,
        p.stock_quantity,
        p.continue_selling,
        p.dimensions,
        p.material,
        p.color,
        p.brand,
        p.images,
        p.tags,
        p.seo_source,
        p.meta_title,
        p.meta_description,
        p.focus_keyword,
        p.secondary_keywords,
        p.long_tail_keywords,
        p.semantic_keywords,
        p.search_intent,
        p.canonical_url,
        p.og_title,
        p.og_description,
        p.og_image,
        p.twitter_title,
        p.twitter_description,
        p.twitter_image,
        p.robots_index,
        p.robots_follow,
        p.image_alt_texts,
        p.faqs,
        p.related_search_terms,
        p.internal_links,
        p.average_rating::numeric as average_rating,
        p.review_count,
        p.created_at,
        p.updated_at,
        c.name as primary_category_name,
        c.slug as primary_category_slug,
        rt.name as room_type_name,
        COALESCE(
          (
            SELECT JSON_AGG(JSON_BUILD_OBJECT('id', cat.id::text, 'name', cat.name, 'slug', cat.slug))
            FROM product_categories pc2
            JOIN categories cat ON pc2.category_id = cat.id
            WHERE pc2.product_id = p.id
          ),
          '[]'::json
        ) as categories,
        sm.seo_title as sm_seo_title,
        sm.meta_description as sm_meta_description,
        sm.focus_keyword as sm_focus_keyword,
        sm.secondary_keywords as sm_secondary_keywords,
        sm.long_tail_keywords as sm_long_tail_keywords,
        sm.semantic_keywords as sm_semantic_keywords,
        sm.search_intent as sm_search_intent,
        sm.canonical_url as sm_canonical_url,
        sm.og_title as sm_og_title,
        sm.og_description as sm_og_description,
        sm.og_image as sm_og_image,
        sm.twitter_title as sm_twitter_title,
        sm.twitter_description as sm_twitter_description,
        sm.twitter_image as sm_twitter_image,
        sm.robots_index as sm_robots_index,
        sm.robots_follow as sm_robots_follow,
        sm.short_description as sm_short_description,
        sm.optimized_description as sm_optimized_description,
        sm.image_alt_texts as sm_image_alt_texts,
        sm.faqs as sm_faqs,
        sm.related_search_terms as sm_related_search_terms
      FROM products p
      LEFT JOIN categories c ON p.category_id = c.id
      LEFT JOIN room_type rt ON p.room_type_id = rt.id
      LEFT JOIN product_categories pc ON p.id = pc.product_id
      LEFT JOIN seo_metadata sm ON p.id = sm.product_id
      WHERE p.status = 'active'
        AND (p.category_id::text = ANY(${targetIds}) OR pc.category_id::text = ANY(${targetIds}))
      ORDER BY p.id, p.created_at ASC
    `
  }

  const snapshots: ProductSeoSnapshot[] = []
  const store = !hasDatabaseUrl ? getInMemorySeoStore() : null

  for (const row of rawProducts || []) {
    const rowCategories: Array<{ id: string; name: string; slug: string }> = Array.isArray(row.categories)
      ? row.categories.map((c: any) => ({ id: String(c.id), name: String(c.name), slug: String(c.slug) }))
      : []

    if (row.category_id && !rowCategories.some((c) => c.id === String(row.category_id))) {
      rowCategories.unshift({
        id: String(row.category_id),
        name: String(row.primary_category_name || row.category_name || ""),
        slug: String(row.primary_category_slug || row.category_slug || ""),
      })
    }

    const inIncludedCategory = rowCategories.some((c) => includedIdSet.has(c.id))
    const hasExcludedCategory = rowCategories.some((c) => excludedIdSet.has(c.id))

    if (!inIncludedCategory || hasExcludedCategory) {
      continue
    }

    const primaryOfficeCat = rowCategories.find((c) => includedIdSet.has(c.id)) || rowCategories[0] || null
    const images = safeJsonParse<string[]>(row.images, []).filter((u) => typeof u === "string" && u.trim().length > 0)
    const tags = safeJsonParse<string[]>(row.tags, []).map(String)

    const aiMetaRow = hasDatabaseUrl
      ? row.sm_seo_title || row.sm_meta_description || row.sm_optimized_description
        ? {
            seo_title: row.sm_seo_title,
            meta_description: row.sm_meta_description,
            focus_keyword: row.sm_focus_keyword,
            secondary_keywords: row.sm_secondary_keywords,
            long_tail_keywords: row.sm_long_tail_keywords,
            semantic_keywords: row.sm_semantic_keywords,
            search_intent: row.sm_search_intent,
            canonical_url: row.sm_canonical_url,
            og_title: row.sm_og_title,
            og_description: row.sm_og_description,
            og_image: row.sm_og_image,
            twitter_title: row.sm_twitter_title,
            twitter_description: row.sm_twitter_description,
            twitter_image: row.sm_twitter_image,
            robots_index: row.sm_robots_index,
            robots_follow: row.sm_robots_follow,
            short_description: row.sm_short_description,
            optimized_description: row.sm_optimized_description,
            image_alt_texts: row.sm_image_alt_texts,
            faqs: row.sm_faqs,
            related_search_terms: row.sm_related_search_terms,
          }
        : null
      : store?.metadata?.[String(row.id)] || null

    const approvedLinks = !hasDatabaseUrl
      ? (store?.internalLinks?.[String(row.id)] || []).filter((l) => l.isApproved)
      : []

    const activeSeo = resolveActiveProductSeo(row, aiMetaRow, approvedLinks)

    snapshots.push({
      productId: String(row.id),
      slug: String(row.slug),
      name: String(row.name || ""),
      sku: String(row.sku || ""),
      price: Number.parseFloat(String(row.price || 0)) || 0,
      comparePrice: row.compare_price ? Number.parseFloat(String(row.compare_price)) : null,
      categoryId: primaryOfficeCat?.id || (row.category_id ? String(row.category_id) : null),
      categoryName: primaryOfficeCat?.name || row.primary_category_name || row.category_name || null,
      categorySlug: primaryOfficeCat?.slug || row.primary_category_slug || row.category_slug || null,
      allCategories: rowCategories,
      roomType: row.room_type_name || row.room_type || null,
      brand: row.brand || "Revive Furniture",
      material: row.material || null,
      color: row.color || null,
      dimensions: row.dimensions || null,
      stockQuantity: Number.parseInt(String(row.stock_quantity ?? 0), 10) || 0,
      continueSelling: Boolean(row.continue_selling),
      images,
      tags,
      averageRating: Number.parseFloat(String(row.average_rating || 0)) || 0,
      reviewCount: Number.parseInt(String(row.review_count || 0), 10) || 0,
      productUrl: `${baseUrl}/product/${row.slug}`,
      seoSource: normalizeSeoSource(row.seo_source),
      seoTitle: activeSeo.seoTitle,
      metaDescription: activeSeo.metaDescription,
      focusKeyword: activeSeo.focusKeyword,
      secondaryKeywords: activeSeo.secondaryKeywords,
      longTailKeywords: activeSeo.longTailKeywords,
      semanticKeywords: activeSeo.semanticKeywords,
      searchIntent: activeSeo.searchIntent,
      canonicalUrl: activeSeo.canonicalUrl || `${baseUrl}/product/${row.slug}`,
      ogTitle: activeSeo.ogTitle,
      ogDescription: activeSeo.ogDescription,
      ogImage: activeSeo.ogImage || images[0] || "",
      twitterTitle: activeSeo.twitterTitle,
      twitterDescription: activeSeo.twitterDescription,
      twitterImage: activeSeo.twitterImage || images[0] || "",
      robotsIndex: activeSeo.robotsIndex,
      robotsFollow: activeSeo.robotsFollow,
      shortDescription: activeSeo.shortDescription,
      description: activeSeo.description,
      imageAltTexts: activeSeo.imageAltTexts,
      faqs: activeSeo.faqs,
      relatedSearchTerms: activeSeo.relatedSearchTerms,
      internalLinks: activeSeo.internalLinks,
    })
  }

  return { resolution, products: snapshots }
}

export async function isProductEligibleForTargetCategories(
  productId: string,
  customSettings?: SeoSettings,
): Promise<{ eligible: boolean; product: ProductSeoSnapshot | null; reason?: string }> {
  const { products } = await getEligibleTargetProducts(customSettings)
  const found = products.find((p) => p.productId === String(productId))
  if (!found) {
    return {
      eligible: false,
      product: null,
      reason: "Product does not belong to the active Office Furniture category tree or is excluded.",
    }
  }
  return { eligible: true, product: found }
}

export async function fetchCategorySeoSnapshots(): Promise<CategorySeoSnapshot[]> {
  const baseUrl = (process.env.NEXT_PUBLIC_BASE_URL || "https://revivefurniture.pk").replace(/\/$/, "")
  const categories = hasDatabaseUrl
    ? await sql`
        SELECT c.*, c.id::text as id, c.parent_id::text as parent_id
        FROM categories c
        WHERE c.is_active = true
        ORDER BY c.sort_order ASC, c.name ASC
      `
    : await sql`SELECT * FROM categories WHERE is_active = true`

  const aiMap = new Map<string, any>()
  if (hasDatabaseUrl) {
    try {
      const aiRows = await sql`SELECT * FROM category_seo_metadata`
      for (const r of aiRows || []) {
        aiMap.set(String(r.category_id), r)
      }
    } catch {}
  } else {
    const store = getInMemorySeoStore()
    for (const [cid, val] of Object.entries(store.categoryMetadata || {})) {
      aiMap.set(String(cid), val)
    }
  }

  const snapshots: CategorySeoSnapshot[] = []
  for (const c of categories || []) {
    const catId = String(c.id)
    let sampleRows: any[] = []
    let countVal = 0

    if (hasDatabaseUrl) {
      const prods = await sql`
        SELECT DISTINCT p.id::text as id, p.name, p.slug, p.price::numeric as price, p.material, p.color
        FROM products p
        LEFT JOIN product_categories pc ON pc.product_id = p.id
        WHERE p.status = 'active' AND (p.category_id::text = ${catId} OR pc.category_id::text = ${catId})
        ORDER BY p.name ASC
        LIMIT 8
      `
      sampleRows = prods || []
      const cnt = await sql`
        SELECT COUNT(DISTINCT p.id)::int as total
        FROM products p
        LEFT JOIN product_categories pc ON pc.product_id = p.id
        WHERE p.status = 'active' AND (p.category_id::text = ${catId} OR pc.category_id::text = ${catId})
      `
      countVal = Number(cnt?.[0]?.total || sampleRows.length)
    } else {
      const allProds = await sql`SELECT * FROM products WHERE status = 'active'`
      const matching = (allProds || []).filter(
        (p: any) =>
          String(p.category_id || "") === catId ||
          (Array.isArray(p.categories) && p.categories.some((pc: any) => String(pc.id) === catId)),
      )
      countVal = matching.length
      sampleRows = matching.slice(0, 8)
    }

    const aiRow = aiMap.get(catId) || null
    const resolved = resolveActiveCategorySeo(c, aiRow)

    snapshots.push({
      categoryId: catId,
      slug: String(c.slug || ""),
      name: String(c.name || ""),
      description: String(c.description || ""),
      imageUrl: String(c.image_url || ""),
      parentId: c.parent_id ? String(c.parent_id) : null,
      isActive: c.is_active !== false,
      productCount: countVal,
      sampleProducts: sampleRows.map((p: any) => ({
        id: String(p.id),
        name: String(p.name || ""),
        slug: String(p.slug || ""),
        price: Number.parseFloat(String(p.price || 0)) || 0,
        material: p.material || null,
        color: p.color || null,
      })),
      categoryUrl: `${baseUrl}/category/${c.slug}`,
      seoSource: resolved.seoSource,
      seoTitle: resolved.seoTitle,
      metaDescription: resolved.metaDescription,
      focusKeyword: resolved.focusKeyword,
      secondaryKeywords: resolved.secondaryKeywords,
      longTailKeywords: resolved.longTailKeywords,
      semanticKeywords: resolved.semanticKeywords,
      searchIntent: resolved.searchIntent,
      shortIntro: resolved.shortIntro,
      seoContentHtml: resolved.seoContentHtml,
      faqs: resolved.faqs,
      relatedSearchTerms: resolved.relatedSearchTerms,
      canonicalUrl: resolved.canonicalUrl || `${baseUrl}/category/${c.slug}`,
      ogTitle: resolved.ogTitle,
      ogDescription: resolved.ogDescription,
      ogImage: resolved.ogImage || String(c.image_url || ""),
      twitterTitle: resolved.twitterTitle,
      twitterDescription: resolved.twitterDescription,
      twitterImage: resolved.twitterImage || String(c.image_url || ""),
      robotsIndex: resolved.robotsIndex,
      robotsFollow: resolved.robotsFollow,
      internalLinks: resolved.internalLinks,
    })
  }

  return snapshots
}

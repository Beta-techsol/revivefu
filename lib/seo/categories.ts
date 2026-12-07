import { sql } from "@/lib/db"
import { getSeoSettings, hasDatabaseUrl, safeJsonParse } from "./db"
import type { ProductSeoSnapshot, SeoSettings } from "./types"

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

  // Dynamic fallback detection for "Office" / "Office Furniture" without hardcoding IDs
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

/**
 * Recursively resolves target parent categories (default: Office Furniture)
 * and all non-excluded descendant subcategories from the live category tree.
 */
export async function resolveTargetCategories(customSettings?: SeoSettings): Promise<OfficeCategoryResolution> {
  const settings = customSettings || (await getSeoSettings())
  const allCategories = await fetchAllCategories()

  const excludedCategoryIds = allCategories
    .filter((c) => isExcludedCategory(c, settings.excludedCategorySlugs))
    .map((c) => c.id)

  const excludedSet = new Set(excludedCategoryIds)
  const rootCategories = allCategories.filter((c) => c.isActive && isTargetRootCategory(c, settings))

  // Recursive BFS/DFS traversal over parent_id relationships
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
        p.meta_title,
        p.meta_description,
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
        sm.short_description as sm_short_description,
        sm.optimized_description as sm_optimized_description,
        sm.image_alt_texts as sm_image_alt_texts,
        sm.faqs as sm_faqs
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

    // Enforce target inclusion and non-target exclusion (Home, Gaming, Study, Bedroom, Living Room, etc.)
    if (!inIncludedCategory || hasExcludedCategory) {
      continue
    }

    const primaryOfficeCat = rowCategories.find((c) => includedIdSet.has(c.id)) || rowCategories[0] || null
    const images = safeJsonParse<string[]>(row.images, []).filter((u) => typeof u === "string" && u.trim().length > 0)
    const tags = safeJsonParse<string[]>(row.tags, []).map(String)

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
      seoTitle: String(row.sm_seo_title || row.meta_title || ""),
      metaDescription: String(row.sm_meta_description || row.meta_description || ""),
      focusKeyword: String(row.sm_focus_keyword || ""),
      secondaryKeywords: safeJsonParse<string[]>(row.sm_secondary_keywords, []),
      longTailKeywords: safeJsonParse<string[]>(row.sm_long_tail_keywords, []),
      shortDescription: String(row.sm_short_description || row.short_description || ""),
      description: String(row.sm_optimized_description || row.description || ""),
      imageAltTexts: safeJsonParse(row.sm_image_alt_texts, []),
      faqs: safeJsonParse(row.sm_faqs, []),
      internalLinks: [],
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

import { notFound } from "next/navigation"
import { sql } from "@/lib/db"
import { ensureSeoSchema, getInMemorySeoStore, hasDatabaseUrl } from "@/lib/seo/db"
import { resolveActiveCategorySeo } from "@/lib/seo/resolve-active-seo"
import CategoryPageClient, {
  type CategoryPageData,
  type CategoryPageProduct,
} from "@/components/category/category-page-client"

export const revalidate = 120

function safeStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item || "").trim()).filter(Boolean)
  }
  if (typeof value === "string") {
    const trimmed = value.trim()
    if (!trimmed) return []
    try {
      const parsed = JSON.parse(trimmed)
      return Array.isArray(parsed) ? parsed.map((item) => String(item || "").trim()).filter(Boolean) : [trimmed]
    } catch {
      return [trimmed]
    }
  }
  return []
}

async function getCategoryPageData(slug: string): Promise<{
  category: CategoryPageData | null
  products: CategoryPageProduct[]
}> {
  await ensureSeoSchema()

  const rows = hasDatabaseUrl
    ? await sql`
        SELECT * FROM categories
        WHERE LOWER(slug) = LOWER(${slug}) AND is_active = true
        LIMIT 1
      `
    : await sql`SELECT * FROM categories WHERE slug = ${slug} AND is_active = true`

  if (!rows || rows.length === 0) {
    return { category: null, products: [] }
  }

  const cat = rows[0]
  let aiRow: any = null
  try {
    if (hasDatabaseUrl) {
      const aiRes = await sql`
        SELECT * FROM category_seo_metadata
        WHERE category_id = ${cat.id}
        LIMIT 1
      `
      aiRow = aiRes?.[0] || null
    } else {
      aiRow = getInMemorySeoStore().categoryMetadata?.[String(cat.id)] || null
    }
  } catch {
    aiRow = null
  }

  const resolvedSeo = resolveActiveCategorySeo(cat, aiRow)

  let rawProducts: any[] = []
  try {
    if (hasDatabaseUrl) {
      rawProducts = await sql`
        WITH RECURSIVE target_cats AS (
          SELECT id FROM categories WHERE LOWER(slug) = LOWER(${slug}) OR id::text = ${String(cat.id)}
          UNION ALL
          SELECT c_child.id
          FROM categories c_child
          INNER JOIN target_cats tc ON c_child.parent_id = tc.id
        )
        SELECT
          p.id,
          p.slug,
          p.name,
          p.price::numeric as price,
          p.compare_price::numeric as compare_price,
          p.description,
          p.short_description,
          p.stock_quantity,
          p.continue_selling,
          p.images,
          p.tags,
          p.material,
          p.brand,
          p.category_id,
          p.average_rating::numeric as average_rating,
          p.review_count,
          p.is_featured,
          p.is_trending,
          p.is_best_seller,
          p.is_hot_selling,
          p.is_deal_of_day,
          p.is_latest,
          dc.name as direct_category_name,
          dc.slug as direct_category_slug,
          rt.name as room_type_name,
          rt.slug as room_type_slug,
          COALESCE(
            json_agg(DISTINCT jsonb_build_object('id', pc_cat.id::text, 'name', pc_cat.name, 'slug', pc_cat.slug))
            FILTER (WHERE pc_cat.id IS NOT NULL),
            '[]'::json
          ) as categories_json
        FROM products p
        LEFT JOIN categories dc ON p.category_id = dc.id
        LEFT JOIN room_type rt ON p.room_type_id = rt.id
        LEFT JOIN product_categories pc ON pc.product_id = p.id
        LEFT JOIN categories pc_cat ON pc_cat.id = pc.category_id
        WHERE p.status = 'active'
          AND (
            p.category_id IN (SELECT id FROM target_cats)
            OR EXISTS (
              SELECT 1 FROM product_categories pc2
              WHERE pc2.product_id = p.id AND pc2.category_id IN (SELECT id FROM target_cats)
            )
          )
        GROUP BY p.id, dc.name, dc.slug, rt.name, rt.slug
        ORDER BY p.is_featured DESC NULLS LAST, p.created_at DESC
      `
    } else {
      const all = await sql`SELECT * FROM products WHERE status = 'active'`
      rawProducts = (all || []).filter(
        (p: any) =>
          String(p.category_id || "") === String(cat.id) ||
          (Array.isArray(p.categories) && p.categories.some((c: any) => String(c.id) === String(cat.id))),
      )
    }
  } catch (err) {
    console.error("[category-ssr] Failed fetching products for category:", slug, err)
    rawProducts = []
  }

  const products: CategoryPageProduct[] = (rawProducts || []).map((row: any) => {
    const parsedStock = Number.parseInt(String(row.stock_quantity ?? 0), 10)
    const parsedCategories: Array<{ id: string; name: string; slug: string }> = Array.isArray(row.categories_json)
      ? row.categories_json
      : Array.isArray(row.categories)
        ? row.categories
        : []

    const directId = row.category_id != null ? String(row.category_id) : ""
    const directName = row.direct_category_name || row.category_name || cat.name || ""
    const directSlug = row.direct_category_slug || row.category_slug || cat.slug || slug
    const mergedCategories =
      parsedCategories.length > 0
        ? parsedCategories.map((c: any) => ({
            id: String(c.id ?? ""),
            name: String(c.name ?? ""),
            slug: String(c.slug ?? ""),
          }))
        : directId
          ? [{ id: directId, name: String(directName), slug: String(directSlug) }]
          : []

    return {
      id: String(row.id),
      slug: String(row.slug || ""),
      name: String(row.name || ""),
      price: Number.parseFloat(String(row.price ?? 0)) || 0,
      compare_price: row.compare_price != null ? Number.parseFloat(String(row.compare_price)) : null,
      images: safeStringArray(row.images),
      category_id: directId,
      category_name: String(mergedCategories[0]?.name || directName || ""),
      categories: mergedCategories,
      material: String(row.material ?? ""),
      brand: "Revive Furniture",
      average_rating: Number.parseFloat(String(row.average_rating ?? 0)) || 0,
      review_count: Number.parseInt(String(row.review_count ?? 0), 10) || 0,
      stock_quantity: Number.isFinite(parsedStock) ? Math.max(0, parsedStock) : 0,
      continue_selling: Boolean(row.continue_selling),
      tags: safeStringArray(row.tags),
      is_featured: Boolean(row.is_featured),
      is_trending: Boolean(row.is_trending),
      is_best_seller: Boolean(row.is_best_seller),
      is_hot_selling: Boolean(row.is_hot_selling),
      is_deal_of_day: Boolean(row.is_deal_of_day),
      is_latest: Boolean(row.is_latest),
      description: String(row.description ?? ""),
      short_description: String(row.short_description ?? ""),
      room_type: String(row.room_type_name ?? row.room_type ?? ""),
      room_type_slug: String(row.room_type_slug ?? ""),
    }
  })

  const category: CategoryPageData = {
    id: String(cat.id),
    name: String(cat.name || "").trim(),
    slug: String(cat.slug || slug).trim(),
    description: String(cat.description || ""),
    image_url: String(cat.image_url || ""),
    parent_id: cat.parent_id != null ? String(cat.parent_id) : null,
    product_count: products.length,
    seo: resolvedSeo,
  }

  return { category, products }
}

export default async function CategoryPage({ params }: { params: { slug: string } }) {
  const { category, products } = await getCategoryPageData(params.slug)

  if (!category) {
    notFound()
  }

  return <CategoryPageClient initialCategory={category} initialProducts={products} />
}

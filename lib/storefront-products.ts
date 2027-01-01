import { sql } from "@/lib/db"
import { ensureSeoSchema, hasDatabaseUrl } from "@/lib/seo/db"

export interface StorefrontProduct {
  id: string
  slug: string
  name: string
  price: number
  compare_price?: number
  images: string[]
  category_name: string
  categories: Array<{ id: string; name: string; slug: string }>
  material: string
  brand: string
  average_rating: number
  review_count: number
  stock_quantity: number
  continue_selling: boolean
  track_quantity: boolean
  tags: string[]
  is_featured: boolean
  is_trending: boolean
  is_best_seller: boolean
  is_hot_selling: boolean
  is_deal_of_day: boolean
  is_latest: boolean
  description: string
  short_description: string
  room_type: string
  room_type_slug: string
}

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

function mapRow(row: any): StorefrontProduct {
  const parsedCategories: Array<{ id: string; name: string; slug: string }> = Array.isArray(row.categories_json)
    ? row.categories_json.map((c: any) => ({
        id: String(c?.id ?? ""),
        name: String(c?.name ?? "").trim(),
        slug: String(c?.slug ?? "").trim(),
      }))
    : Array.isArray(row.categories)
      ? row.categories.map((c: any) =>
          typeof c === "string"
            ? { id: "", name: c.trim(), slug: "" }
            : { id: String(c?.id ?? ""), name: String(c?.name ?? "").trim(), slug: String(c?.slug ?? "").trim() },
        )
      : []

  const directName = String(row.direct_category_name ?? row.category_name ?? "").trim()
  const primaryName = parsedCategories[0]?.name || directName

  return {
    id: String(row.id),
    slug: String(row.slug || ""),
    name: String(row.name || ""),
    price: Number.parseFloat(String(row.price ?? 0)) || 0,
    compare_price: row.compare_price != null ? Number.parseFloat(String(row.compare_price)) : undefined,
    images: safeStringArray(row.images),
    category_name: primaryName,
    categories: parsedCategories,
    material: String(row.material ?? ""),
    brand: "Revive Furniture",
    average_rating: Number.parseFloat(String(row.average_rating ?? 0)) || 0,
    review_count: Number.parseInt(String(row.review_count ?? 0), 10) || 0,
    stock_quantity: Math.max(0, Number.parseInt(String(row.stock_quantity ?? 0), 10) || 0),
    continue_selling: Boolean(row.continue_selling),
    track_quantity: row.track_quantity !== false,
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
}

export async function getStorefrontProducts(): Promise<StorefrontProduct[]> {
  try {
    await ensureSeoSchema()
    if (!hasDatabaseUrl) {
      const rows = await sql`SELECT * FROM products WHERE status = 'active'`
      return (rows || []).map(mapRow)
    }

    const rows = await sql`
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
        p.track_quantity,
        p.images,
        p.tags,
        p.material,
        p.brand,
        p.average_rating::numeric as average_rating,
        p.review_count,
        p.is_featured,
        p.is_trending,
        p.is_best_seller,
        p.is_hot_selling,
        p.is_deal_of_day,
        p.is_latest,
        dc.name as direct_category_name,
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
      GROUP BY p.id, dc.name, rt.name, rt.slug
      ORDER BY p.is_latest DESC NULLS LAST, p.created_at DESC
    `
    return (rows || []).map(mapRow)
  } catch (err) {
    console.error("[storefront-products] Failed fetching SSR products:", err)
    return []
  }
}

export function filterProductsForSearchTerm(products: StorefrontProduct[], search?: string): StorefrontProduct[] {
  const term = (search || "").trim().toLowerCase()
  if (!term) return products
  return products.filter((product) => {
    const catNames = (product.categories || []).map((c) => c.name).join(" ")
    const haystack = [
      product.name,
      product.category_name,
      catNames,
      product.material,
      product.brand,
      product.room_type,
      product.description,
      product.short_description,
    ]
      .join(" ")
      .toLowerCase()
    return haystack.includes(term)
  })
}

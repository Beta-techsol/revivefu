import { notFound } from "next/navigation"
import { sql } from "@/lib/db"
import { ensureSeoSchema, getInMemorySeoStore, hasDatabaseUrl } from "@/lib/seo/db"
import { resolveActiveProductSeo } from "@/lib/seo/resolve-active-seo"
import ProductPageClient, { type ProductPageItem } from "@/components/product/product-page-client"

export const revalidate = 60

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

function serializeProductRow(row: any, resolvedSeo?: ReturnType<typeof resolveActiveProductSeo>): ProductPageItem {
  const parsedStock = Number.parseInt(String(row.stock_quantity ?? 0), 10)
  return {
    id: String(row.id ?? ""),
    slug: String(row.slug ?? ""),
    name: String(row.name ?? ""),
    price: Number.parseFloat(String(row.price ?? 0)) || 0,
    compare_price: row.compare_price != null ? Number.parseFloat(String(row.compare_price)) || null : null,
    description: resolvedSeo ? resolvedSeo.description || String(row.description ?? "") : String(row.description ?? ""),
    short_description: resolvedSeo
      ? resolvedSeo.shortDescription || String(row.short_description ?? "")
      : String(row.short_description ?? ""),
    sku: String(row.sku ?? ""),
    status: String(row.status ?? "active"),
    stock_quantity: Number.isFinite(parsedStock) ? Math.max(0, parsedStock) : 0,
    continue_selling: Boolean(row.continue_selling),
    track_quantity: row.track_quantity !== false,
    images: safeStringArray(row.images),
    tags: safeStringArray(row.tags),
    material: String(row.material ?? ""),
    brand: "Revive Furniture",
    average_rating: Number.parseFloat(String(row.average_rating ?? 0)) || 0,
    review_count: Number.parseInt(String(row.review_count ?? 0), 10) || 0,
    is_featured: Boolean(row.is_featured),
    is_trending: Boolean(row.is_trending),
    is_best_seller: Boolean(row.is_best_seller),
    is_hot_selling: Boolean(row.is_hot_selling),
    is_deal_of_day: Boolean(row.is_deal_of_day),
    is_latest: Boolean(row.is_latest),
    room_type: String(row.room_type_name ?? row.room_type ?? ""),
    room_type_slug: String(row.room_type_slug ?? ""),
    category_name: String(row.category_name ?? ""),
    category_slug: String(row.category_slug ?? ""),
    category_id: String(row.category_id ?? ""),
    seo_data: resolvedSeo
      ? {
          canonicalUrl: resolvedSeo.canonicalUrl || null,
          imageAltTexts: resolvedSeo.imageAltTexts,
          faqs: resolvedSeo.faqs,
          relatedSearchTerms: resolvedSeo.relatedSearchTerms,
          internalLinks: resolvedSeo.internalLinks,
        }
      : null,
  }
}

async function getProductPageData(slug: string): Promise<{
  product: ProductPageItem | null
  relatedProducts: ProductPageItem[]
}> {
  await ensureSeoSchema()

  const result = await sql`
    SELECT
      p.id,
      p.slug,
      p.name,
      p.price::numeric as price,
      p.compare_price::numeric as compare_price,
      p.description,
      p.short_description,
      p.sku,
      p.status,
      p.stock_quantity,
      p.continue_selling,
      p.track_quantity,
      p.images,
      p.tags,
      p.material,
      p.brand,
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
      p.is_featured,
      p.is_trending,
      p.is_best_seller,
      p.is_hot_selling,
      p.is_deal_of_day,
      p.is_latest,
      COALESCE(
        c.name,
        (
          SELECT cat.name
          FROM product_categories pc
          JOIN categories cat ON pc.category_id = cat.id
          WHERE pc.product_id = p.id
          LIMIT 1
        )
      ) as category_name,
      COALESCE(
        c.slug,
        (
          SELECT cat.slug
          FROM product_categories pc
          JOIN categories cat ON pc.category_id = cat.id
          WHERE pc.product_id = p.id
          LIMIT 1
        )
      ) as category_slug,
      COALESCE(
        c.id,
        (
          SELECT cat.id
          FROM product_categories pc
          JOIN categories cat ON pc.category_id = cat.id
          WHERE pc.product_id = p.id
          LIMIT 1
        )
      ) as category_id,
      rt.name as room_type_name,
      rt.slug as room_type_slug
    FROM products p
    LEFT JOIN categories c ON p.category_id = c.id
    LEFT JOIN room_type rt ON p.room_type_id = rt.id
    WHERE p.slug = ${slug} AND p.status = 'active'
    LIMIT 1
  `

  if (!result || result.length === 0) {
    return { product: null, relatedProducts: [] }
  }

  const productRow = result[0]
  let aiMetaRow: any = null
  let approvedAiLinks: any[] = []

  try {
    if (hasDatabaseUrl) {
      const [seoRows, linkRows] = await Promise.all([
        sql`SELECT * FROM seo_metadata WHERE product_id = ${productRow.id} LIMIT 1`,
        sql`
          SELECT target_type, target_id, target_title, target_url, anchor_text, relevance_reason
          FROM seo_internal_links
          WHERE product_id = ${productRow.id} AND is_approved = true
          LIMIT 8
        `,
      ])
      aiMetaRow = seoRows?.[0] || null
      approvedAiLinks = linkRows || []
    } else {
      const store = getInMemorySeoStore()
      aiMetaRow = store.metadata[String(productRow.id)] || null
      approvedAiLinks = (store.internalLinks[String(productRow.id)] || []).filter((l: any) => l.isApproved)
    }
  } catch {
    // Non-fatal fallback
  }

  const resolvedSeo = resolveActiveProductSeo(productRow, aiMetaRow, approvedAiLinks)
  const product = serializeProductRow(productRow, resolvedSeo)

  let relatedProducts: ProductPageItem[] = []
  try {
    const candidateRows = await sql`
      SELECT
        p.id,
        p.slug,
        p.name,
        p.price::numeric as price,
        p.compare_price::numeric as compare_price,
        p.short_description,
        p.description,
        p.sku,
        p.status,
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
        c.name as category_name,
        c.slug as category_slug,
        c.id as category_id,
        rt.name as room_type_name,
        rt.slug as room_type_slug
      FROM products p
      LEFT JOIN categories c ON p.category_id = c.id
      LEFT JOIN room_type rt ON p.room_type_id = rt.id
      WHERE p.status = 'active' AND p.slug != ${slug}
      ORDER BY p.is_featured DESC, p.created_at DESC
      LIMIT 16
    `
    const allSerialized = (candidateRows || []).map((row: any) => serializeProductRow(row))
    const matched = allSerialized.filter(
      (item: ProductPageItem) =>
        (product.category_name && item.category_name === product.category_name) ||
        (product.room_type && item.room_type === product.room_type),
    )
    relatedProducts = (matched.length > 0 ? matched : allSerialized).slice(0, 8)
  } catch {
    relatedProducts = []
  }

  return { product, relatedProducts }
}

export default async function ProductPage({ params }: { params: { slug: string } }) {
  const { product, relatedProducts } = await getProductPageData(params.slug)

  if (!product) {
    notFound()
  }

  return <ProductPageClient initialProduct={product} initialRelatedProducts={relatedProducts} />
}

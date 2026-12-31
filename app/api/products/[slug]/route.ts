import { type NextRequest, NextResponse } from "next/server"
import { sql } from "@/lib/db"
import { ensureSeoSchema, getInMemorySeoStore, hasDatabaseUrl } from "@/lib/seo/db"
import { resolveActiveProductSeo } from "@/lib/seo/resolve-active-seo"

export const revalidate = 60

const cacheHeaders = {
  "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
}

function safeJsonArray(value: unknown): any[] {
  if (Array.isArray(value)) return value
  if (typeof value === "string") {
    const trimmed = value.trim()
    if (!trimmed) return []
    try {
      const parsed = JSON.parse(trimmed)
      return Array.isArray(parsed) ? parsed : trimmed ? [trimmed] : []
    } catch {
      return trimmed.includes(",")
        ? trimmed.split(",").map((s) => s.trim()).filter(Boolean)
        : [trimmed]
    }
  }
  return []
}

export async function GET(request: NextRequest, { params }: { params: { slug: string } }) {
  try {
    await ensureSeoSchema()
    const { slug } = params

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
        p.created_at,
        p.updated_at,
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
        COALESCE(
          (
            SELECT JSON_AGG(
              JSON_BUILD_OBJECT('id', cat.id, 'name', cat.name, 'slug', cat.slug)
            )
            FROM product_categories pc
            JOIN categories cat ON pc.category_id = cat.id
            WHERE pc.product_id = p.id
          ),
          '[]'::json
        ) as categories,
        rt.name as room_type_name,
        rt.slug as room_type_slug,
        rt.id as room_type_id
      FROM products p
      LEFT JOIN categories c ON p.category_id = c.id
      LEFT JOIN room_type rt ON p.room_type_id = rt.id
      WHERE p.slug = ${slug} AND p.status = 'active'
      LIMIT 1
    `

    if (!result || result.length === 0) {
      return NextResponse.json(
        {
          success: false,
          error: "Product not found",
        },
        {
          status: 404,
          headers: { "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0" },
        },
      )
    }

    const product = result[0]
    const parsedStock = Number.parseInt(String(product.stock_quantity ?? 0), 10)
    const parsedCategories = Array.isArray(product.categories)
      ? product.categories
      : product.category_id
        ? [{ id: product.category_id, name: product.category_name, slug: product.category_slug }]
        : []

    let aiMetaRow: any = null
    let approvedAiLinks: any[] = []
    try {
      if (hasDatabaseUrl) {
        const seoRows = await sql`
          SELECT * FROM seo_metadata WHERE product_id = ${product.id} LIMIT 1
        `
        aiMetaRow = seoRows?.[0] || null
        const linkRows = await sql`
          SELECT target_type, target_id, target_title, target_url, anchor_text, relevance_reason
          FROM seo_internal_links
          WHERE product_id = ${product.id} AND is_approved = true
          LIMIT 8
        `
        approvedAiLinks = linkRows || []
      } else {
        const store = getInMemorySeoStore()
        aiMetaRow = store.metadata[String(product.id)] || null
        approvedAiLinks = (store.internalLinks[String(product.id)] || []).filter((l: any) => l.isApproved)
      }
    } catch {
      // Non-fatal fallback
    }

    const resolvedSeo = resolveActiveProductSeo(product, aiMetaRow, approvedAiLinks)

    const transformedProduct = {
      ...product,
      brand: "Revive Furniture",
      seo_source: resolvedSeo.seoSource,
      meta_title: resolvedSeo.seoTitle || product.meta_title || "",
      meta_description: resolvedSeo.metaDescription || product.meta_description || "",
      short_description: resolvedSeo.shortDescription || product.short_description || "",
      description: resolvedSeo.description || product.description || "",
      price: Number.parseFloat(product.price) || 0,
      compare_price: product.compare_price ? Number.parseFloat(product.compare_price) : null,
      average_rating: Number.parseFloat(product.average_rating) || 0,
      review_count: Number.parseInt(String(product.review_count ?? 0), 10) || 0,
      stock_quantity: Number.isFinite(parsedStock) ? Math.max(0, parsedStock) : 0,
      continue_selling: Boolean(product.continue_selling),
      track_quantity: product.track_quantity !== false,
      images: JSON.stringify(safeJsonArray(product.images)),
      tags: JSON.stringify(safeJsonArray(product.tags)),
      categories: parsedCategories,
      category_name: product.category_name || parsedCategories[0]?.name || null,
      category_slug: product.category_slug || parsedCategories[0]?.slug || null,
      category_id: product.category_id || parsedCategories[0]?.id || null,
      room_type: product.room_type_name || null,
      seo_data: {
        seoSource: resolvedSeo.seoSource,
        seoTitle: resolvedSeo.seoTitle,
        metaDescription: resolvedSeo.metaDescription,
        focusKeyword: resolvedSeo.focusKeyword || null,
        secondaryKeywords: resolvedSeo.secondaryKeywords,
        longTailKeywords: resolvedSeo.longTailKeywords,
        semanticKeywords: resolvedSeo.semanticKeywords,
        searchIntent: resolvedSeo.searchIntent || null,
        canonicalUrl: resolvedSeo.canonicalUrl || null,
        ogTitle: resolvedSeo.ogTitle || null,
        ogDescription: resolvedSeo.ogDescription || null,
        ogImage: resolvedSeo.ogImage || null,
        twitterTitle: resolvedSeo.twitterTitle || null,
        twitterDescription: resolvedSeo.twitterDescription || null,
        twitterImage: resolvedSeo.twitterImage || null,
        robotsIndex: resolvedSeo.robotsIndex,
        robotsFollow: resolvedSeo.robotsFollow,
        imageAltTexts: resolvedSeo.imageAltTexts,
        faqs: resolvedSeo.faqs,
        relatedSearchTerms: resolvedSeo.relatedSearchTerms,
        internalLinks: resolvedSeo.internalLinks,
      },
    }

    return NextResponse.json(
      {
        success: true,
        product: transformedProduct,
      },
      {
        headers: cacheHeaders,
      },
    )
  } catch (error) {
    console.error("Error fetching product:", error)
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Failed to fetch product",
      },
      {
        status: 500,
        headers: { "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0" },
      },
    )
  }
}

import { type NextRequest, NextResponse } from "next/server"
import { sql } from "@/lib/db"

export const revalidate = 60

const cacheHeaders = {
  "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
}

const SLUG_REGEX = /^[a-zA-Z0-9_-]{1,100}$/
const ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/
const ALLOWED_TABS = new Set(["trending", "carousel", "latest", "deals", "hot"])

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&")
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const rawPage = Number.parseInt(searchParams.get("page") || "1", 10)
    const rawLimit = Number.parseInt(searchParams.get("limit") || "1000", 10)
    const page = Number.isFinite(rawPage) ? Math.min(10000, Math.max(1, rawPage)) : 1
    const limit = Number.isFinite(rawLimit) ? Math.min(1000, Math.max(1, rawLimit)) : 1000

    const category = searchParams.get("category")?.trim() || null
    const search = searchParams.get("search")?.replace(/\0/g, "").trim() || null
    const featured = searchParams.get("featured")
    const trending = searchParams.get("trending")
    const best_seller = searchParams.get("best_seller")
    const room_type = searchParams.get("room_type")?.trim() || null
    const tab = searchParams.get("tab")?.trim() || null
    const excludeIdsParam = searchParams.get("exclude_ids")
    const excludeIds = excludeIdsParam
      ? excludeIdsParam
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 100)
      : []

    if (tab && !ALLOWED_TABS.has(tab)) {
      return NextResponse.json({ success: false, error: "Invalid tab parameter" }, { status: 400 })
    }
    if (category && category !== "all" && !SLUG_REGEX.test(category)) {
      return NextResponse.json({ success: false, error: "Invalid category parameter" }, { status: 400 })
    }
    if (room_type && !SLUG_REGEX.test(room_type)) {
      return NextResponse.json({ success: false, error: "Invalid room_type parameter" }, { status: 400 })
    }
    if (search && search.length > 200) {
      return NextResponse.json({ success: false, error: "Search query too long" }, { status: 400 })
    }
    if (excludeIds.some((id) => !ID_REGEX.test(id))) {
      return NextResponse.json({ success: false, error: "Invalid exclude_ids parameter" }, { status: 400 })
    }

    const offset = (page - 1) * limit
    const filterParams: any[] = []
    const addParam = (val: any): string => {
      filterParams.push(val)
      return `$${filterParams.length}`
    }

    let cteClause = ""
    const whereConditions = ["p.status = 'active'"]

    if (tab === "trending") {
      whereConditions.push("p.is_trending = true")
    } else if (tab === "carousel") {
      whereConditions.push("(p.is_best_seller = true OR p.is_hot_selling = true)")
    }

    if (category && category !== "all") {
      const catParam = addParam(category)
      cteClause = `
        WITH RECURSIVE target_cats AS (
          SELECT id FROM categories WHERE LOWER(slug) = LOWER(${catParam}) OR id::text = ${catParam}
          UNION ALL
          SELECT c_child.id
          FROM categories c_child
          INNER JOIN target_cats tc ON c_child.parent_id = tc.id
        )
      `
      whereConditions.push(`(
        p.category_id IN (SELECT id FROM target_cats)
        OR EXISTS (
          SELECT 1 FROM product_categories pc_f
          WHERE pc_f.product_id = p.id
            AND pc_f.category_id IN (SELECT id FROM target_cats)
        )
      )`)
    }

    if (search) {
      const likeParam = addParam(`%${escapeLikePattern(search)}%`)
      whereConditions.push(
        `(p.name ILIKE ${likeParam} ESCAPE '\\' OR COALESCE(p.description, '') ILIKE ${likeParam} ESCAPE '\\' OR COALESCE(p.short_description, '') ILIKE ${likeParam} ESCAPE '\\' OR COALESCE(p.sku, '') ILIKE ${likeParam} ESCAPE '\\')`,
      )
    }

    if (featured === "true") {
      whereConditions.push("p.is_featured = true")
    }

    if (trending === "true") {
      whereConditions.push("p.is_trending = true")
    }

    if (best_seller === "true") {
      whereConditions.push("p.is_best_seller = true")
    }

    if (room_type) {
      const roomParam = addParam(room_type)
      whereConditions.push(`rt.slug = ${roomParam}`)
    }

    if (excludeIds.length > 0) {
      const excludeParam = addParam(excludeIds)
      whereConditions.push(`NOT (p.id::text = ANY(${excludeParam}::text[]))`)
    }

    const whereClause = `WHERE ${whereConditions.join(" AND ")}`

    const countQuery = `
      ${cteClause}
      SELECT COUNT(DISTINCT p.id) as total
      FROM products p
      LEFT JOIN room_type rt ON p.room_type_id = rt.id
      ${whereClause}
    `
    const totalResult = await sql.query(countQuery, filterParams)
    const total = Number.parseInt(String(totalResult[0]?.total || "0"), 10) || 0

    const listParams = [...filterParams]
    const limitParam = `$${listParams.push(limit)}`
    const offsetParam = `$${listParams.push(offset)}`

    const productsQuery = `
      ${cteClause}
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
        p.category_id,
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
        dc.name as direct_category_name,
        dc.slug as direct_category_slug,
        rt.name as room_type_name,
        rt.slug as room_type_slug,
        rt.id as room_type_id,
        COALESCE(
          JSON_AGG(
            DISTINCT JSONB_BUILD_OBJECT(
              'id', c.id,
              'name', c.name,
              'slug', c.slug
            )
          ) FILTER (WHERE c.id IS NOT NULL),
          '[]'::json
        ) as categories
      FROM products p
      LEFT JOIN categories dc ON p.category_id = dc.id
      LEFT JOIN room_type rt ON p.room_type_id = rt.id
      LEFT JOIN product_categories pc ON p.id = pc.product_id
      LEFT JOIN categories c ON pc.category_id = c.id
      ${whereClause}
      GROUP BY p.id, dc.id, dc.name, dc.slug, rt.id, rt.name, rt.slug
      ORDER BY p.created_at DESC
      LIMIT ${limitParam} OFFSET ${offsetParam}
    `

    const products = await sql.query(productsQuery, listParams)

    const transformedProducts = products.map((product: any) => {
      const joinedCategories = Array.isArray(product.categories) ? product.categories : []
      const directName = product.direct_category_name || product.category_name || null
      const directSlug = product.direct_category_slug || product.category_slug || null
      const mergedCategories =
        joinedCategories.length > 0
          ? joinedCategories
          : product.category_id && directName
            ? [{ id: product.category_id, name: directName, slug: directSlug }]
            : []

      return {
        ...product,
        price: Number.parseFloat(product.price) || 0,
        compare_price: product.compare_price ? Number.parseFloat(product.compare_price) : null,
        average_rating: Number.parseFloat(product.average_rating) || 0,
        review_count: Number.parseInt(product.review_count, 10) || 0,
        stock_quantity: Number.parseInt(product.stock_quantity, 10) || 0,
        continue_selling: Boolean(product.continue_selling),
        track_quantity: product.track_quantity !== false,
        images: typeof product.images === "string" ? product.images : JSON.stringify(product.images || []),
        tags: typeof product.tags === "string" ? product.tags : JSON.stringify(product.tags || []),
        categories: mergedCategories,
        brand: "Revive Furniture",
        category_name: mergedCategories[0]?.name || directName,
        category_slug: mergedCategories[0]?.slug || directSlug,
        category_id: mergedCategories[0]?.id || product.category_id || null,
        room_type: product.room_type_name,
      }
    })

    const pages = Math.ceil(total / limit)

    return NextResponse.json(
      {
        success: true,
        products: transformedProducts,
        pagination: {
          page,
          limit,
          total,
          pages,
        },
      },
      { headers: cacheHeaders },
    )
  } catch (error) {
    console.error("Error in public products API:", error)
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Failed to fetch products",
      },
      { status: 500 },
    )
  }
}

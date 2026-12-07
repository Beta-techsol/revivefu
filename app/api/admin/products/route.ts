import { type NextRequest, NextResponse } from "next/server"
import { revalidatePath, unstable_noStore as noStore } from "next/cache"
import { sql } from "@/lib/db"

export const dynamic = "force-dynamic"
export const revalidate = 0

const noStoreHeaders = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
}

const ALLOWED_STATUSES = new Set(["active", "draft", "archived"])

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&")
}

export async function GET(request: NextRequest) {
  noStore()
  try {
    const { searchParams } = new URL(request.url)
    const rawPage = Number.parseInt(searchParams.get("page") || "1", 10)
    const rawLimit = Number.parseInt(searchParams.get("limit") || "12", 10)
    const page = Number.isFinite(rawPage) ? Math.max(1, rawPage) : 1
    const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, rawLimit)) : 12

    const category = (searchParams.get("category") || "").replace(/\0/g, "").trim()
    const rawSearch = (searchParams.get("search") || "").replace(/\0/g, "").trim()
    const search = rawSearch.replace(/\s+/g, " ")
    const rawStatus = (searchParams.get("status") || "").replace(/\0/g, "").trim().toLowerCase()
    const status = rawStatus && rawStatus !== "all" && ALLOWED_STATUSES.has(rawStatus) ? rawStatus : ""

    const offset = (page - 1) * limit

    const filterParams: any[] = []
    const addFilterParam = (val: any): string => {
      filterParams.push(val)
      return `$${filterParams.length}`
    }

    let cteClause = ""
    const whereConditions: string[] = []

    if (category && category !== "all") {
      const catParam = addFilterParam(category)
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

    let compactSearch = ""
    if (search) {
      const likeParam = addFilterParam(`%${escapeLikePattern(search)}%`)
      compactSearch = search.replace(/[^a-zA-Z0-9]+/g, "")
      const hasCompact = compactSearch.length >= 2
      const compactLikeParam = hasCompact ? addFilterParam(`%${escapeLikePattern(compactSearch)}%`) : null

      const searchParts = [
        `p.name ILIKE ${likeParam} ESCAPE '\\'`,
        `COALESCE(p.sku, '') ILIKE ${likeParam} ESCAPE '\\'`,
        `p.id::text ILIKE ${likeParam} ESCAPE '\\'`,
        `COALESCE(p.brand, '') ILIKE ${likeParam} ESCAPE '\\'`,
        `COALESCE(p.slug, '') ILIKE ${likeParam} ESCAPE '\\'`,
        `COALESCE(p.description, '') ILIKE ${likeParam} ESCAPE '\\'`,
        `COALESCE(p.short_description, '') ILIKE ${likeParam} ESCAPE '\\'`,
        `COALESCE(p.material, '') ILIKE ${likeParam} ESCAPE '\\'`,
        `COALESCE(p.color, '') ILIKE ${likeParam} ESCAPE '\\'`,
        `COALESCE(p.tags::text, '') ILIKE ${likeParam} ESCAPE '\\'`,
        `COALESCE(rt.name, '') ILIKE ${likeParam} ESCAPE '\\'`,
        `EXISTS (
          SELECT 1 FROM categories c_s
          WHERE c_s.id = p.category_id
            AND (c_s.name ILIKE ${likeParam} ESCAPE '\\' OR c_s.slug ILIKE ${likeParam} ESCAPE '\\')
        )`,
        `EXISTS (
          SELECT 1 FROM product_categories pc_s
          JOIN categories c_s ON pc_s.category_id = c_s.id
          WHERE pc_s.product_id = p.id
            AND (c_s.name ILIKE ${likeParam} ESCAPE '\\' OR c_s.slug ILIKE ${likeParam} ESCAPE '\\')
        )`,
      ]

      if (compactLikeParam) {
        searchParts.push(
          `REGEXP_REPLACE(COALESCE(p.sku, ''), '[^a-zA-Z0-9]+', '', 'g') ILIKE ${compactLikeParam} ESCAPE '\\'`,
          `REGEXP_REPLACE(COALESCE(p.name, ''), '[^a-zA-Z0-9]+', '', 'g') ILIKE ${compactLikeParam} ESCAPE '\\'`,
          `REGEXP_REPLACE(COALESCE(p.slug, ''), '[^a-zA-Z0-9]+', '', 'g') ILIKE ${compactLikeParam} ESCAPE '\\'`,
        )
      }

      whereConditions.push(`(${searchParts.join(" OR ")})`)
    }

    if (status) {
      const statusParam = addFilterParam(status)
      whereConditions.push(`LOWER(COALESCE(p.status, 'active')) = ${statusParam}`)
    }

    const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(" AND ")}` : ""

    const countQuery = `
      ${cteClause}
      SELECT COUNT(DISTINCT p.id)::int as total
      FROM products p
      LEFT JOIN room_type rt ON p.room_type_id = rt.id
      ${whereClause}
    `

    const totalResult = await sql.query(countQuery, filterParams)
    const total = Number.parseInt(String(totalResult[0]?.total || "0"), 10) || 0

    const listParams = [...filterParams]
    const addListParam = (val: any): string => {
      listParams.push(val)
      return `$${listParams.length}`
    }

    let orderByClause = "ORDER BY p.created_at DESC"
    if (search) {
      const exactTermParam = addListParam(search)
      const prefixLikeParam = addListParam(`${escapeLikePattern(search)}%`)
      const compactExactParam = compactSearch.length >= 2 ? addListParam(compactSearch) : null
      orderByClause = `
        ORDER BY
          CASE
            WHEN LOWER(TRIM(COALESCE(p.sku, ''))) = LOWER(${exactTermParam}) THEN 0
            WHEN p.id::text = ${exactTermParam} THEN 1
            ${compactExactParam ? `WHEN LOWER(REGEXP_REPLACE(COALESCE(p.sku, ''), '[^a-zA-Z0-9]+', '', 'g')) = LOWER(${compactExactParam}) THEN 2` : ""}
            WHEN COALESCE(p.sku, '') ILIKE ${prefixLikeParam} ESCAPE '\\' THEN 3
            WHEN p.name ILIKE ${prefixLikeParam} ESCAPE '\\' THEN 4
            ELSE 5
          END ASC,
          p.created_at DESC
      `
    }

    const limitParam = addListParam(limit)
    const offsetParam = addListParam(offset)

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
        p.color,
        p.brand,
        p.average_rating::numeric as average_rating,
        p.review_count,
        p.is_featured,
        p.is_trending,
        p.is_best_seller,
        p.is_hot_selling,
        p.is_deal_of_day,
        p.is_latest,
        p.category_id,
        p.room_type_id,
        p.created_at,
        p.updated_at,
        dc.name as direct_category_name,
        dc.slug as direct_category_slug,
        rt.name as room_type_name,
        rt.slug as room_type_slug,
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
      ${orderByClause}
      LIMIT ${limitParam} OFFSET ${offsetParam}
    `

    const products = await sql.query(productsQuery, listParams)

    const transformedProducts = products.map((product: any) => {
      const directName = product.direct_category_name || product.category_name || null
      const directSlug = product.direct_category_slug || product.category_slug || null
      const joinedCategories = Array.isArray(product.categories) ? product.categories : []
      const mergedCategories =
        joinedCategories.length > 0
          ? joinedCategories
          : product.category_id && directName
            ? [
                {
                  id: product.category_id,
                  name: directName,
                  slug: directSlug,
                },
              ]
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
        room_type_id: product.room_type_id ? Number.parseInt(product.room_type_id, 10) : null,
        images: typeof product.images === "string" ? product.images : JSON.stringify(product.images || []),
        tags: typeof product.tags === "string" ? product.tags : JSON.stringify(product.tags || []),
        categories: mergedCategories,
        category_name: mergedCategories[0]?.name || directName,
        category_slug: mergedCategories[0]?.slug || directSlug,
      }
    })

    const pages = total > 0 ? Math.ceil(total / limit) : 0

    return NextResponse.json(
      {
        success: true,
        data: transformedProducts,
        pagination: {
          page,
          limit,
          total,
          pages,
        },
      },
      { headers: noStoreHeaders },
    )
  } catch (error) {
    console.error("Error in admin products API:", error)
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Failed to fetch products",
      },
      { status: 500, headers: noStoreHeaders },
    )
  }
}

export async function POST(request: NextRequest) {
  try {
    const { ensureSeoSchema, hasDatabaseUrl } = await import("@/lib/seo/db")
    const { normalizeSeoSource, parseFaqs, parseImageAltTexts, parseInternalLinks, parseStringArray, sanitizeSlugInput } =
      await import("@/lib/seo/resolve-active-seo")
    await ensureSeoSchema()

    const body = await request.json()

    const {
      name,
      slug: rawSlug,
      description,
      short_description,
      sku,
      price,
      compare_price,
      cost,
      category_id,
      category_ids,
      room_type_id,
      stock_quantity,
      track_quantity,
      continue_selling,
      weight,
      material,
      color,
      brand,
      status,
      images,
      tags,
      is_featured,
      is_trending,
      is_best_seller,
      is_hot_selling,
      is_deal_of_day,
      is_latest,
      seo_source,
      meta_title,
      meta_description,
      focus_keyword,
      secondary_keywords,
      long_tail_keywords,
      semantic_keywords,
      search_intent,
      canonical_url,
      og_title,
      og_description,
      og_image,
      twitter_title,
      twitter_description,
      twitter_image,
      robots_index,
      robots_follow,
      image_alt_texts,
      faqs,
      related_search_terms,
      internal_links,
    } = body

    if (!name || !sku || price === undefined) {
      return NextResponse.json(
        {
          success: false,
          error: "Name, SKU, and price are required",
        },
        { status: 400 },
      )
    }

    const explicitSlugProvided = typeof rawSlug === "string" && rawSlug.trim().length > 0
    let slug = sanitizeSlugInput(explicitSlugProvided ? rawSlug : name)
    if (!slug) {
      slug = `product-${Date.now()}`
    }

    if (hasDatabaseUrl) {
      if (explicitSlugProvided) {
        const existingSlug = await sql`SELECT id FROM products WHERE LOWER(slug) = LOWER(${slug}) LIMIT 1`
        if (existingSlug && existingSlug.length > 0) {
          return NextResponse.json(
            { success: false, error: `Slug '${slug}' is already in use by another product.` },
            { status: 400, headers: noStoreHeaders },
          )
        }
      } else {
        let candidate = slug
        let suffix = 2
        while (suffix < 50) {
          const check = await sql`SELECT id FROM products WHERE LOWER(slug) = LOWER(${candidate}) LIMIT 1`
          if (!check || check.length === 0) break
          candidate = `${slug}-${suffix++}`
        }
        slug = candidate
      }
    } else {
      const allExisting = await sql`SELECT slug FROM products`
      const taken = new Set((allExisting || []).map((p: any) => String(p.slug || "").toLowerCase()))
      if (explicitSlugProvided && taken.has(slug.toLowerCase())) {
        return NextResponse.json(
          { success: false, error: `Slug '${slug}' is already in use by another product.` },
          { status: 400, headers: noStoreHeaders },
        )
      }
      if (taken.has(slug.toLowerCase())) {
        let suffix = 2
        while (taken.has(`${slug}-${suffix}`.toLowerCase())) suffix++
        slug = `${slug}-${suffix}`
      }
    }

    const categoriesToAssign: string[] = Array.isArray(category_ids)
      ? category_ids.filter(Boolean).map(String)
      : category_id
        ? [String(category_id)]
        : []
    const primaryCategoryId = category_id || categoriesToAssign[0] || null

    const cleanSeoSource = normalizeSeoSource(seo_source)
    const cleanSecondary = parseStringArray(secondary_keywords)
    const cleanLongTail = parseStringArray(long_tail_keywords)
    const cleanSemantic = parseStringArray(semantic_keywords)
    const cleanRelatedTerms = parseStringArray(related_search_terms)
    const cleanImageAlts = parseImageAltTexts(image_alt_texts)
    const cleanFaqs = parseFaqs(faqs)
    const cleanInternalLinks = parseInternalLinks(internal_links)
    const cleanRobotsIndex = robots_index !== false
    const cleanRobotsFollow = robots_follow !== false

    const result = await sql`
      INSERT INTO products (
        name, description, short_description, sku, price, compare_price, cost,
        category_id, room_type_id, stock_quantity, track_quantity, continue_selling,
        weight, material, color, brand, status, images, tags,
        is_featured, is_trending, is_best_seller, is_hot_selling, is_deal_of_day, is_latest,
        slug, seo_source, meta_title, meta_description, focus_keyword,
        secondary_keywords, long_tail_keywords, semantic_keywords, search_intent, canonical_url,
        og_title, og_description, og_image, twitter_title, twitter_description, twitter_image,
        robots_index, robots_follow, image_alt_texts, faqs, related_search_terms, internal_links
      ) VALUES (
        ${name}, ${description || ""}, ${short_description || ""}, ${sku}, ${price},
        ${compare_price || null}, ${cost || null}, ${primaryCategoryId}, ${room_type_id || null},
        ${Math.max(0, Number.parseInt(String(stock_quantity ?? 0), 10) || 0)}, ${track_quantity || false}, ${continue_selling || false},
        ${weight || null}, ${material || ""}, ${color || ""}, ${brand || ""}, ${status || "active"},
        ${JSON.stringify(images || [])}, ${JSON.stringify(tags || [])},
        ${is_featured || false}, ${is_trending || false}, ${is_best_seller || false},
        ${is_hot_selling || false}, ${is_deal_of_day || false}, ${is_latest || false},
        ${slug}, ${cleanSeoSource}, ${meta_title || ""}, ${meta_description || ""}, ${focus_keyword || ""},
        ${JSON.stringify(cleanSecondary)}, ${JSON.stringify(cleanLongTail)}, ${JSON.stringify(cleanSemantic)}, ${search_intent || ""}, ${canonical_url || ""},
        ${og_title || ""}, ${og_description || ""}, ${og_image || ""}, ${twitter_title || ""}, ${twitter_description || ""}, ${twitter_image || ""},
        ${cleanRobotsIndex}, ${cleanRobotsFollow}, ${JSON.stringify(cleanImageAlts)}, ${JSON.stringify(cleanFaqs)}, ${JSON.stringify(cleanRelatedTerms)}, ${JSON.stringify(cleanInternalLinks)}
      )
      RETURNING id, name, sku, slug
    `

    const productId = result[0].id

    if (categoriesToAssign.length > 0) {
      for (const catId of categoriesToAssign) {
        await sql`
          INSERT INTO product_categories (product_id, category_id)
          VALUES (${productId}, ${catId})
          ON CONFLICT (product_id, category_id) DO NOTHING
        `
      }
    }

    try {
      revalidatePath("/")
      revalidatePath("/shop")
      revalidatePath(`/product/${slug}`)
      revalidatePath("/sitemap.xml")
    } catch {}

    return NextResponse.json(
      {
        success: true,
        message: "Product created successfully",
        data: result[0],
      },
      { headers: noStoreHeaders },
    )
  } catch (error) {
    console.error("Error creating product:", error)
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Failed to create product",
      },
      { status: 500, headers: noStoreHeaders },
    )
  }
}

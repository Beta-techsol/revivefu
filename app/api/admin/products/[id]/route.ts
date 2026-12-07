import { type NextRequest, NextResponse } from "next/server"
import { revalidatePath, unstable_noStore as noStore } from "next/cache"
import { sql } from "@/lib/db"
import { ensureSeoSchema, getInMemorySeoStore, hasDatabaseUrl } from "@/lib/seo/db"
import {
  normalizeSeoSource,
  parseFaqs,
  parseImageAltTexts,
  parseInternalLinks,
  parseStringArray,
  sanitizeSlugInput,
} from "@/lib/seo/resolve-active-seo"

export const dynamic = "force-dynamic"
export const revalidate = 0

const noStoreHeaders = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
}

function safeParseArray(value: unknown, splitComma = false): string[] {
  if (Array.isArray(value)) return value.map(String)
  if (typeof value === "string") {
    const trimmed = value.trim()
    if (!trimmed) return []
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed)
        return Array.isArray(parsed) ? parsed.map(String) : [trimmed]
      } catch {
        return [trimmed]
      }
    }
    return splitComma ? trimmed.split(",").map((t) => t.trim()).filter(Boolean) : [trimmed]
  }
  return []
}

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  noStore()
  try {
    await ensureSeoSchema()
    const { id } = params

    const result = await sql`
      SELECT
        p.id,
        p.slug,
        p.name,
        p.description,
        p.short_description,
        p.sku,
        p.price::numeric as price,
        p.compare_price::numeric as compare_price,
        p.cost::numeric as cost,
        COALESCE(
          p.category_id,
          (
            SELECT pc.category_id
            FROM product_categories pc
            WHERE pc.product_id = p.id
            LIMIT 1
          )
        ) as category_id,
        p.room_type_id,
        p.stock_quantity,
        p.track_quantity,
        p.continue_selling,
        p.weight,
        p.material,
        p.color,
        p.brand,
        p.status,
        p.images,
        p.tags,
        p.is_featured,
        p.is_trending,
        p.is_best_seller,
        p.is_hot_selling,
        p.is_deal_of_day,
        p.is_latest,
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
        c.name as category_name,
        rt.name as room_type_name
      FROM products p
      LEFT JOIN categories c ON p.category_id = c.id
      LEFT JOIN room_type rt ON p.room_type_id = rt.id
      WHERE p.id = ${id}
    `

    if (result.length === 0) {
      return NextResponse.json({ error: "Product not found" }, { status: 404, headers: noStoreHeaders })
    }

    const product = result[0]
    const parsedStock = Number.parseInt(String(product.stock_quantity ?? 0), 10)

    let aiSeo: any = null
    try {
      if (hasDatabaseUrl) {
        const aiRows = await sql`
          SELECT * FROM seo_metadata WHERE product_id = ${product.id} LIMIT 1
        `
        const linkRows = await sql`
          SELECT target_type, target_id, target_title, target_url, anchor_text, relevance_reason, is_approved
          FROM seo_internal_links
          WHERE product_id = ${product.id}
        `
        if (aiRows && aiRows.length > 0) {
          const r = aiRows[0] as any
          aiSeo = {
            seoTitle: r.seo_title || "",
            metaDescription: r.meta_description || "",
            focusKeyword: r.focus_keyword || "",
            secondaryKeywords: parseStringArray(r.secondary_keywords),
            longTailKeywords: parseStringArray(r.long_tail_keywords),
            semanticKeywords: parseStringArray(r.semantic_keywords),
            searchIntent: r.search_intent || "",
            canonicalUrl: r.canonical_url || "",
            ogTitle: r.og_title || "",
            ogDescription: r.og_description || "",
            ogImage: r.og_image || "",
            twitterTitle: r.twitter_title || "",
            twitterDescription: r.twitter_description || "",
            twitterImage: r.twitter_image || "",
            robotsIndex: r.robots_index !== false,
            robotsFollow: r.robots_follow !== false,
            shortDescription: r.short_description || "",
            descriptionHtml: r.optimized_description || "",
            imageAltTexts: parseImageAltTexts(r.image_alt_texts),
            faqs: parseFaqs(r.faqs),
            relatedSearchTerms: parseStringArray(r.related_search_terms),
            internalLinks: parseInternalLinks(linkRows || []),
            seoScore: Number(r.seo_score) || 0,
            lastModel: r.last_model || null,
            lastOptimizedAt: r.last_optimized_at || null,
            approvedBy: r.approved_by || null,
          }
        }
      } else {
        const store = getInMemorySeoStore()
        const m = store.metadata[String(product.id)]
        const links = store.internalLinks[String(product.id)] || []
        if (m) {
          aiSeo = {
            seoTitle: m.seoTitle || "",
            metaDescription: m.metaDescription || "",
            focusKeyword: m.focusKeyword || "",
            secondaryKeywords: parseStringArray(m.secondaryKeywords),
            longTailKeywords: parseStringArray(m.longTailKeywords),
            semanticKeywords: parseStringArray(m.semanticKeywords),
            searchIntent: m.searchIntent || "",
            canonicalUrl: m.canonicalUrl || "",
            ogTitle: m.ogTitle || "",
            ogDescription: m.ogDescription || "",
            ogImage: m.ogImage || "",
            twitterTitle: m.twitterTitle || "",
            twitterDescription: m.twitterDescription || "",
            twitterImage: m.twitterImage || "",
            robotsIndex: m.robotsIndex !== false,
            robotsFollow: m.robotsFollow !== false,
            shortDescription: m.shortDescription || "",
            descriptionHtml: m.optimizedDescription || "",
            imageAltTexts: parseImageAltTexts(m.imageAltTexts),
            faqs: parseFaqs(m.faqs),
            relatedSearchTerms: parseStringArray(m.relatedSearchTerms),
            internalLinks: parseInternalLinks(links),
            seoScore: Number(m.seoScore) || 0,
            lastModel: m.lastModel || null,
            lastOptimizedAt: m.lastOptimizedAt || null,
            approvedBy: m.approvedBy || null,
          }
        }
      }
    } catch {
      // Non-fatal if AI metadata not available
    }

    const processedProduct = {
      ...product,
      price: Number.parseFloat(product.price) || 0,
      compare_price: product.compare_price ? Number.parseFloat(product.compare_price) : null,
      cost: product.cost ? Number.parseFloat(product.cost) : null,
      stock_quantity: Number.isFinite(parsedStock) ? Math.max(0, parsedStock) : 0,
      average_rating: Number.parseFloat(product.average_rating) || 0,
      review_count: Number.parseInt(String(product.review_count ?? 0), 10) || 0,
      room_type_id: product.room_type_id ? Number.parseInt(String(product.room_type_id), 10) : null,
      images: safeParseArray(product.images, false),
      tags: safeParseArray(product.tags, true),
      seo_source: normalizeSeoSource(product.seo_source),
      secondary_keywords: parseStringArray(product.secondary_keywords),
      long_tail_keywords: parseStringArray(product.long_tail_keywords),
      semantic_keywords: parseStringArray(product.semantic_keywords),
      related_search_terms: parseStringArray(product.related_search_terms),
      image_alt_texts: parseImageAltTexts(product.image_alt_texts),
      faqs: parseFaqs(product.faqs),
      internal_links: parseInternalLinks(product.internal_links),
      robots_index: product.robots_index !== false,
      robots_follow: product.robots_follow !== false,
      ai_seo: aiSeo,
      variants: [],
    }

    return NextResponse.json(
      {
        success: true,
        product: processedProduct,
      },
      { headers: noStoreHeaders },
    )
  } catch (error) {
    console.error("Error fetching product:", error)
    return NextResponse.json({ error: "Failed to fetch product" }, { status: 500, headers: noStoreHeaders })
  }
}

export async function PUT(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    await ensureSeoSchema()
    const { id } = params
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
        { error: "Name, SKU, and price are required" },
        { status: 400, headers: noStoreHeaders },
      )
    }

    const existingRows = await sql`SELECT id, slug FROM products WHERE id = ${id} LIMIT 1`
    if (!existingRows || existingRows.length === 0) {
      return NextResponse.json({ error: "Product not found" }, { status: 404, headers: noStoreHeaders })
    }
    const previousSlug = String(existingRows[0].slug || "")

    let nextSlug = previousSlug
    if (typeof rawSlug === "string" && rawSlug.trim().length > 0) {
      const cleaned = sanitizeSlugInput(rawSlug)
      if (!cleaned) {
        return NextResponse.json(
          { error: "Slug must contain letters or numbers." },
          { status: 400, headers: noStoreHeaders },
        )
      }
      if (cleaned.toLowerCase() !== previousSlug.toLowerCase()) {
        if (hasDatabaseUrl) {
          const conflict = await sql`
            SELECT id FROM products WHERE LOWER(slug) = LOWER(${cleaned}) AND id::text <> ${id} LIMIT 1
          `
          if (conflict && conflict.length > 0) {
            return NextResponse.json(
              { error: `Slug '${cleaned}' is already in use by another product.` },
              { status: 400, headers: noStoreHeaders },
            )
          }
        } else {
          const all = await sql`SELECT id, slug FROM products`
          const conflict = (all || []).some(
            (p: any) => String(p.id) !== String(id) && String(p.slug || "").toLowerCase() === cleaned.toLowerCase(),
          )
          if (conflict) {
            return NextResponse.json(
              { error: `Slug '${cleaned}' is already in use by another product.` },
              { status: 400, headers: noStoreHeaders },
            )
          }
        }
      }
      nextSlug = cleaned
    }

    const parsedStock = Math.max(0, Number.parseInt(String(stock_quantity ?? 0), 10) || 0)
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
      UPDATE products SET
        name = ${name},
        slug = ${nextSlug},
        description = ${description || ""},
        short_description = ${short_description || ""},
        sku = ${sku},
        price = ${price},
        compare_price = ${compare_price || null},
        cost = ${cost || null},
        category_id = ${category_id || null},
        room_type_id = ${room_type_id || null},
        stock_quantity = ${parsedStock},
        track_quantity = ${Boolean(track_quantity)},
        continue_selling = ${Boolean(continue_selling)},
        weight = ${weight || null},
        material = ${material || ""},
        color = ${color || ""},
        brand = ${brand || ""},
        status = ${status || "active"},
        images = ${JSON.stringify(images || [])},
        tags = ${JSON.stringify(tags || [])},
        is_featured = ${Boolean(is_featured)},
        is_trending = ${Boolean(is_trending)},
        is_best_seller = ${Boolean(is_best_seller)},
        is_hot_selling = ${Boolean(is_hot_selling)},
        is_deal_of_day = ${Boolean(is_deal_of_day)},
        is_latest = ${Boolean(is_latest)},
        seo_source = ${cleanSeoSource},
        meta_title = ${meta_title || ""},
        meta_description = ${meta_description || ""},
        focus_keyword = ${focus_keyword || ""},
        secondary_keywords = ${JSON.stringify(cleanSecondary)},
        long_tail_keywords = ${JSON.stringify(cleanLongTail)},
        semantic_keywords = ${JSON.stringify(cleanSemantic)},
        search_intent = ${search_intent || ""},
        canonical_url = ${canonical_url || ""},
        og_title = ${og_title || ""},
        og_description = ${og_description || ""},
        og_image = ${og_image || ""},
        twitter_title = ${twitter_title || ""},
        twitter_description = ${twitter_description || ""},
        twitter_image = ${twitter_image || ""},
        robots_index = ${cleanRobotsIndex},
        robots_follow = ${cleanRobotsFollow},
        image_alt_texts = ${JSON.stringify(cleanImageAlts)},
        faqs = ${JSON.stringify(cleanFaqs)},
        related_search_terms = ${JSON.stringify(cleanRelatedTerms)},
        internal_links = ${JSON.stringify(cleanInternalLinks)},
        updated_at = NOW()
      WHERE id = ${id}
      RETURNING id, slug, stock_quantity
    `

    if (!result || result.length === 0) {
      return NextResponse.json({ error: "Product not found" }, { status: 404, headers: noStoreHeaders })
    }

    const updated = result[0]

    const categoriesToSync: string[] = Array.isArray(category_ids)
      ? category_ids.filter(Boolean).map(String)
      : category_id
        ? [String(category_id)]
        : []

    if (categoriesToSync.length > 0) {
      try {
        await sql`DELETE FROM product_categories WHERE product_id = ${id}`
        for (const catId of categoriesToSync) {
          await sql`
            INSERT INTO product_categories (product_id, category_id)
            VALUES (${id}, ${catId})
            ON CONFLICT (product_id, category_id) DO NOTHING
          `
        }
      } catch (catErr) {
        console.warn("Non-fatal error syncing product_categories:", catErr)
      }
    }

    try {
      revalidatePath("/")
      revalidatePath("/shop")
      revalidatePath("/category")
      revalidatePath("/sitemap.xml")
      if (previousSlug) {
        revalidatePath(`/product/${previousSlug}`)
      }
      if (updated.slug) {
        revalidatePath(`/product/${updated.slug}`)
      }
    } catch (revalErr) {
      console.warn("Revalidation warning:", revalErr)
    }

    return NextResponse.json(
      {
        success: true,
        message: "Product updated successfully",
        product: {
          id: updated.id,
          slug: updated.slug,
          stock_quantity: Number.parseInt(String(updated.stock_quantity ?? parsedStock), 10) || 0,
        },
      },
      { headers: noStoreHeaders },
    )
  } catch (error) {
    console.error("Error updating product:", error)
    return NextResponse.json({ error: "Failed to update product" }, { status: 500, headers: noStoreHeaders })
  }
}

export async function DELETE(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const { id } = params

    const result = await sql`
      DELETE FROM products
      WHERE id = ${id}
      RETURNING id, slug
    `

    if (!result || result.length === 0) {
      return NextResponse.json({ error: "Product not found" }, { status: 404, headers: noStoreHeaders })
    }

    try {
      revalidatePath("/")
      revalidatePath("/shop")
      revalidatePath("/category")
      revalidatePath("/sitemap.xml")
      if (result[0].slug) {
        revalidatePath(`/product/${result[0].slug}`)
      }
    } catch (revalErr) {
      console.warn("Revalidation warning:", revalErr)
    }

    return NextResponse.json(
      {
        success: true,
        message: "Product deleted successfully",
      },
      { headers: noStoreHeaders },
    )
  } catch (error) {
    console.error("Error deleting product:", error)
    return NextResponse.json({ error: "Failed to delete product" }, { status: 500, headers: noStoreHeaders })
  }
}

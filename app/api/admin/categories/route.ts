import { revalidatePath, unstable_noStore as noStore } from "next/cache"
import { NextResponse } from "next/server"
import { sql } from "@/lib/db"
import { ensureSeoSchema, getInMemorySeoStore, hasDatabaseUrl } from "@/lib/seo/db"
import {
  normalizeSeoSource,
  parseFaqs,
  parseInternalLinks,
  parseStringArray,
  sanitizeSlugInput,
} from "@/lib/seo/resolve-active-seo"

export const dynamic = "force-dynamic"
export const revalidate = 0

function formatCategoryRow(c: any, aiRow?: any | null) {
  return {
    ...c,
    id: String(c.id),
    parent_id: c.parent_id ? String(c.parent_id) : null,
    is_active: c.is_active !== false,
    seo_source: normalizeSeoSource(c.seo_source),
    secondary_keywords: parseStringArray(c.secondary_keywords),
    long_tail_keywords: parseStringArray(c.long_tail_keywords),
    semantic_keywords: parseStringArray(c.semantic_keywords),
    faqs: parseFaqs(c.faqs),
    related_search_terms: parseStringArray(c.related_search_terms),
    internal_links: parseInternalLinks(c.internal_links),
    robots_index: c.robots_index !== false,
    robots_follow: c.robots_follow !== false,
    ai_seo: aiRow
      ? {
          seoTitle: aiRow.seo_title || aiRow.seoTitle || "",
          metaDescription: aiRow.meta_description || aiRow.metaDescription || "",
          focusKeyword: aiRow.focus_keyword || aiRow.focusKeyword || "",
          secondaryKeywords: parseStringArray(aiRow.secondary_keywords ?? aiRow.secondaryKeywords),
          longTailKeywords: parseStringArray(aiRow.long_tail_keywords ?? aiRow.longTailKeywords),
          semanticKeywords: parseStringArray(aiRow.semantic_keywords ?? aiRow.semanticKeywords),
          searchIntent: aiRow.search_intent || aiRow.searchIntent || "",
          shortIntro: aiRow.short_intro || aiRow.shortIntro || "",
          seoContentHtml: aiRow.seo_content_html || aiRow.seoContentHtml || "",
          faqs: parseFaqs(aiRow.faqs),
          relatedSearchTerms: parseStringArray(aiRow.related_search_terms ?? aiRow.relatedSearchTerms),
          canonicalUrl: aiRow.canonical_url || aiRow.canonicalUrl || "",
          ogTitle: aiRow.og_title || aiRow.ogTitle || "",
          ogDescription: aiRow.og_description || aiRow.ogDescription || "",
          ogImage: aiRow.og_image || aiRow.ogImage || "",
          twitterTitle: aiRow.twitter_title || aiRow.twitterTitle || "",
          twitterDescription: aiRow.twitter_description || aiRow.twitterDescription || "",
          twitterImage: aiRow.twitter_image || aiRow.twitterImage || "",
          robotsIndex: (aiRow.robots_index ?? aiRow.robotsIndex) !== false,
          robotsFollow: (aiRow.robots_follow ?? aiRow.robotsFollow) !== false,
          internalLinks: parseInternalLinks(aiRow.internal_links ?? aiRow.internalLinks),
          seoScore: Number(aiRow.seo_score ?? aiRow.seoScore) || 0,
          lastModel: aiRow.last_model || aiRow.lastModel || null,
          lastOptimizedAt: aiRow.last_optimized_at || aiRow.lastOptimizedAt || null,
        }
      : null,
  }
}

export async function GET() {
  noStore()
  try {
    await ensureSeoSchema()

    const categories = hasDatabaseUrl
      ? await sql`
          SELECT 
            c.*,
            c.id::text as id,
            c.parent_id::text as parent_id,
            (
              SELECT COUNT(DISTINCT prod.id)
              FROM products prod
              LEFT JOIN product_categories pc ON pc.product_id = prod.id
              WHERE prod.category_id = c.id OR pc.category_id = c.id
            ) as product_count
          FROM categories c
          ORDER BY c.sort_order ASC, c.name ASC
        `
      : await sql`SELECT * FROM categories`

    const aiMap = new Map<string, any>()
    if (hasDatabaseUrl) {
      try {
        const aiRows = await sql`SELECT * FROM category_seo_metadata`
        for (const r of aiRows || []) {
          aiMap.set(String(r.category_id), r)
        }
      } catch {
        // Non-fatal
      }
    } else {
      const store = getInMemorySeoStore()
      for (const [cid, val] of Object.entries(store.categoryMetadata || {})) {
        aiMap.set(String(cid), val)
      }
    }

    const formatted = (categories || []).map((c: any) => formatCategoryRow(c, aiMap.get(String(c.id)) || null))

    return NextResponse.json({
      success: true,
      data: formatted,
    })
  } catch (error: any) {
    console.error("Error fetching categories:", error)
    return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    await ensureSeoSchema()
    const body = await request.json()
    const {
      name,
      slug: rawSlug,
      description,
      image_url,
      parent_id,
      sort_order,
      is_active,
      status,
      seo_source,
      seo_title,
      meta_description,
      focus_keyword,
      secondary_keywords,
      long_tail_keywords,
      semantic_keywords,
      search_intent,
      short_intro,
      seo_content_html,
      faqs,
      related_search_terms,
      canonical_url,
      og_title,
      og_description,
      og_image,
      twitter_title,
      twitter_description,
      twitter_image,
      robots_index,
      robots_follow,
      internal_links,
    } = body

    if (!name || !String(name).trim()) {
      return NextResponse.json({ success: false, error: "Name is required" }, { status: 400 })
    }

    const explicitSlugProvided = typeof rawSlug === "string" && rawSlug.trim().length > 0
    let slug = sanitizeSlugInput(explicitSlugProvided ? rawSlug : name)
    if (!slug) {
      slug = `category-${Date.now()}`
    }

    const existingSlug = await sql`
      SELECT id FROM categories WHERE LOWER(slug) = LOWER(${slug}) LIMIT 1
    `
    if (existingSlug && existingSlug.length > 0) {
      if (explicitSlugProvided) {
        return NextResponse.json({ success: false, error: `Category slug '${slug}' already exists` }, { status: 400 })
      }
      return NextResponse.json({ success: false, error: "Category name already exists" }, { status: 400 })
    }

    const activeFlag = status !== undefined ? status === "active" : is_active !== false
    const cleanSeoSource = normalizeSeoSource(seo_source)
    const cleanSecondary = parseStringArray(secondary_keywords)
    const cleanLongTail = parseStringArray(long_tail_keywords)
    const cleanSemantic = parseStringArray(semantic_keywords)
    const cleanRelated = parseStringArray(related_search_terms)
    const cleanFaqs = parseFaqs(faqs)
    const cleanLinks = parseInternalLinks(internal_links)
    const cleanRobotsIndex = robots_index !== false
    const cleanRobotsFollow = robots_follow !== false

    const result = await sql`
      INSERT INTO categories (
        name, slug, description, image_url, parent_id, is_active, sort_order,
        seo_source, seo_title, meta_description, focus_keyword,
        secondary_keywords, long_tail_keywords, semantic_keywords, search_intent,
        short_intro, seo_content_html, faqs, related_search_terms, canonical_url,
        og_title, og_description, og_image, twitter_title, twitter_description, twitter_image,
        robots_index, robots_follow, internal_links
      )
      VALUES (
        ${String(name).trim()}, ${slug}, ${description || ""}, ${image_url || ""}, ${parent_id || null}, ${activeFlag}, ${Number(sort_order) || 0},
        ${cleanSeoSource}, ${seo_title || ""}, ${meta_description || ""}, ${focus_keyword || ""},
        ${JSON.stringify(cleanSecondary)}, ${JSON.stringify(cleanLongTail)}, ${JSON.stringify(cleanSemantic)}, ${search_intent || ""},
        ${short_intro || ""}, ${seo_content_html || ""}, ${JSON.stringify(cleanFaqs)}, ${JSON.stringify(cleanRelated)}, ${canonical_url || ""},
        ${og_title || ""}, ${og_description || ""}, ${og_image || ""}, ${twitter_title || ""}, ${twitter_description || ""}, ${twitter_image || ""},
        ${cleanRobotsIndex}, ${cleanRobotsFollow}, ${JSON.stringify(cleanLinks)}
      )
      RETURNING *
    `

    try {
      revalidatePath("/")
      revalidatePath("/shop")
      revalidatePath(`/category/${slug}`)
      revalidatePath("/sitemap.xml")
    } catch {}

    return NextResponse.json({
      success: true,
      message: "Category created successfully",
      data: formatCategoryRow(result[0], null),
    })
  } catch (error: any) {
    console.error("Error creating category:", error)
    return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  }
}

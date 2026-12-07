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

export async function GET(request: Request, { params }: { params: { id: string } }) {
  noStore()
  try {
    await ensureSeoSchema()
    const { id } = params

    const category = hasDatabaseUrl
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
          WHERE c.id = ${id}
        `
      : await sql`SELECT * FROM categories WHERE id = ${id}`

    if (!category || category.length === 0) {
      return NextResponse.json({ success: false, error: "Category not found" }, { status: 404 })
    }

    const row = category[0]
    let aiRow: any = null
    if (hasDatabaseUrl) {
      try {
        const aiRes = await sql`SELECT * FROM category_seo_metadata WHERE category_id = ${id} LIMIT 1`
        aiRow = aiRes?.[0] || null
      } catch {
        aiRow = null
      }
    } else {
      aiRow = getInMemorySeoStore().categoryMetadata?.[String(id)] || null
    }

    return NextResponse.json({
      success: true,
      data: {
        ...row,
        id: String(row.id),
        parent_id: row.parent_id ? String(row.parent_id) : null,
        seo_source: normalizeSeoSource(row.seo_source),
        secondary_keywords: parseStringArray(row.secondary_keywords),
        long_tail_keywords: parseStringArray(row.long_tail_keywords),
        semantic_keywords: parseStringArray(row.semantic_keywords),
        faqs: parseFaqs(row.faqs),
        related_search_terms: parseStringArray(row.related_search_terms),
        internal_links: parseInternalLinks(row.internal_links),
        robots_index: row.robots_index !== false,
        robots_follow: row.robots_follow !== false,
        ai_seo: aiRow,
      },
    })
  } catch (error: any) {
    console.error("Error fetching category:", error)
    return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  }
}

export async function PUT(request: Request, { params }: { params: { id: string } }) {
  try {
    await ensureSeoSchema()
    const { id } = params
    const body = await request.json()
    const {
      name,
      slug: rawSlug,
      description,
      image_url,
      parent_id,
      sort_order,
      status,
      is_active,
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

    const existingRows = await sql`SELECT id, slug FROM categories WHERE id = ${id} LIMIT 1`
    if (!existingRows || existingRows.length === 0) {
      return NextResponse.json({ success: false, error: "Category not found" }, { status: 404 })
    }
    const previousSlug = String(existingRows[0].slug || "")

    const slugInput = typeof rawSlug === "string" && rawSlug.trim().length > 0 ? rawSlug : name
    const slug = sanitizeSlugInput(slugInput)
    if (!slug) {
      return NextResponse.json({ success: false, error: "Slug must contain letters or numbers" }, { status: 400 })
    }

    if (slug.toLowerCase() !== previousSlug.toLowerCase()) {
      const existingSlug = hasDatabaseUrl
        ? await sql`SELECT id FROM categories WHERE LOWER(slug) = LOWER(${slug}) AND id::text <> ${id}`
        : await sql`SELECT id FROM categories WHERE slug = ${slug} AND id != ${id}`
      if (existingSlug && existingSlug.length > 0) {
        return NextResponse.json({ success: false, error: `Category slug '${slug}' already exists` }, { status: 400 })
      }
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
      UPDATE categories
      SET
        name = ${String(name).trim()},
        slug = ${slug},
        description = ${description || ""},
        image_url = ${image_url || ""},
        parent_id = ${parent_id || null},
        sort_order = ${Number(sort_order) || 0},
        is_active = ${activeFlag},
        seo_source = ${cleanSeoSource},
        seo_title = ${seo_title || ""},
        meta_description = ${meta_description || ""},
        focus_keyword = ${focus_keyword || ""},
        secondary_keywords = ${JSON.stringify(cleanSecondary)},
        long_tail_keywords = ${JSON.stringify(cleanLongTail)},
        semantic_keywords = ${JSON.stringify(cleanSemantic)},
        search_intent = ${search_intent || ""},
        short_intro = ${short_intro || ""},
        seo_content_html = ${seo_content_html || ""},
        faqs = ${JSON.stringify(cleanFaqs)},
        related_search_terms = ${JSON.stringify(cleanRelated)},
        canonical_url = ${canonical_url || ""},
        og_title = ${og_title || ""},
        og_description = ${og_description || ""},
        og_image = ${og_image || ""},
        twitter_title = ${twitter_title || ""},
        twitter_description = ${twitter_description || ""},
        twitter_image = ${twitter_image || ""},
        robots_index = ${cleanRobotsIndex},
        robots_follow = ${cleanRobotsFollow},
        internal_links = ${JSON.stringify(cleanLinks)},
        updated_at = NOW()
      WHERE id = ${id}
      RETURNING *
    `

    if (!result || result.length === 0) {
      return NextResponse.json({ success: false, error: "Category not found" }, { status: 404 })
    }

    try {
      revalidatePath("/")
      revalidatePath("/shop")
      if (previousSlug) revalidatePath(`/category/${previousSlug}`)
      revalidatePath(`/category/${slug}`)
      revalidatePath("/sitemap.xml")
    } catch {}

    return NextResponse.json({
      success: true,
      message: "Category updated successfully",
      data: result[0],
    })
  } catch (error: any) {
    console.error("Error updating category:", error)
    return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  }
}

export async function DELETE(request: Request, { params }: { params: { id: string } }) {
  try {
    const { id } = params

    const productsCount = hasDatabaseUrl
      ? await sql`
          SELECT COUNT(DISTINCT p.id) as count
          FROM products p
          LEFT JOIN product_categories pc ON pc.product_id = p.id
          WHERE p.category_id = ${id} OR pc.category_id = ${id}
        `
      : await sql`SELECT COUNT(*) as count FROM products WHERE category_id = ${id}`

    if (Number(productsCount[0]?.count || 0) > 0) {
      return NextResponse.json(
        { success: false, error: "Cannot delete category with associated products" },
        { status: 400 },
      )
    }

    const result = await sql`
      DELETE FROM categories WHERE id = ${id}
      RETURNING *
    `

    if (!result || result.length === 0) {
      return NextResponse.json({ success: false, error: "Category not found" }, { status: 404 })
    }

    try {
      revalidatePath("/")
      revalidatePath("/shop")
      revalidatePath("/sitemap.xml")
    } catch {}

    return NextResponse.json({
      success: true,
      message: "Category deleted successfully",
    })
  } catch (error: any) {
    console.error("Error deleting category:", error)
    return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  }
}

import { type NextRequest, NextResponse } from "next/server"
import { sql } from "@/lib/db"
import { ensureSeoSchema, getInMemorySeoStore, hasDatabaseUrl } from "@/lib/seo/db"
import { resolveActiveCategorySeo } from "@/lib/seo/resolve-active-seo"

export const revalidate = 120

const cacheHeaders = {
  "Cache-Control": "public, s-maxage=120, stale-while-revalidate=300",
}

export async function GET(request: NextRequest, { params }: { params: { slug: string } }) {
  try {
    await ensureSeoSchema()
    const { slug } = params

    const rows = hasDatabaseUrl
      ? await sql`
          SELECT * FROM categories
          WHERE LOWER(slug) = LOWER(${slug}) AND is_active = true
          LIMIT 1
        `
      : await sql`SELECT * FROM categories WHERE slug = ${slug} AND is_active = true`

    if (!rows || rows.length === 0) {
      return NextResponse.json(
        { success: false, error: "Category not found" },
        { status: 404, headers: { "Cache-Control": "no-store" } },
      )
    }

    const cat = rows[0]
    let aiRow: any = null
    try {
      if (hasDatabaseUrl) {
        const aiRes = await sql`SELECT * FROM category_seo_metadata WHERE category_id = ${cat.id} LIMIT 1`
        aiRow = aiRes?.[0] || null
      } else {
        aiRow = getInMemorySeoStore().categoryMetadata?.[String(cat.id)] || null
      }
    } catch {
      aiRow = null
    }

    const resolvedSeo = resolveActiveCategorySeo(cat, aiRow)

    return NextResponse.json(
      {
        success: true,
        category: {
          id: String(cat.id),
          name: cat.name,
          slug: cat.slug,
          description: cat.description || "",
          image_url: cat.image_url || "",
          parent_id: cat.parent_id ? String(cat.parent_id) : null,
          seo_source: resolvedSeo.seoSource,
          seo: resolvedSeo,
        },
      },
      { headers: cacheHeaders },
    )
  } catch (error: any) {
    console.error("Error fetching category by slug:", error)
    return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  }
}

import { sql } from "@/lib/db"
import { ensureSeoSchema, hasDatabaseUrl } from "@/lib/seo/db"
import { NextResponse } from "next/server"

export const revalidate = 300

const cacheHeaders = {
  "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600",
}

export async function GET() {
  try {
    await ensureSeoSchema()
    const categories = hasDatabaseUrl
      ? await sql`
          SELECT 
            c.*,
            COUNT(DISTINCT p.id) as product_count
          FROM categories c
          LEFT JOIN product_categories pc ON pc.category_id = c.id
          LEFT JOIN products p ON (c.id = p.category_id OR pc.product_id = p.id) AND p.status = 'active'
          WHERE c.is_active = true
          GROUP BY c.id
          ORDER BY c.sort_order ASC, c.name ASC
        `
      : await sql`SELECT * FROM categories WHERE is_active = true`

    return NextResponse.json(
      {
        success: true,
        categories,
      },
      { headers: cacheHeaders },
    )
  } catch (error: any) {
    console.error("Error fetching categories:", error)
    return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  }
}

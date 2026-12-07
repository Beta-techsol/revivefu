import type React from "react"
import type { Metadata } from "next"
import { sql } from "@/lib/db"
import { ensureSeoSchema, getInMemorySeoStore, hasDatabaseUrl } from "@/lib/seo/db"
import { resolveActiveCategorySeo } from "@/lib/seo/resolve-active-seo"
import { generateCategoryMetadata } from "@/lib/metadata-utils"

export const revalidate = 300

async function getCategoryForMeta(slug: string) {
  try {
    await ensureSeoSchema()
    const rows = hasDatabaseUrl
      ? await sql`
          SELECT * FROM categories
          WHERE LOWER(slug) = LOWER(${slug}) AND is_active = true
          LIMIT 1
        `
      : await sql`SELECT * FROM categories WHERE slug = ${slug} AND is_active = true`

    const category = rows && rows.length > 0 ? rows[0] : null
    if (!category) return null

    let aiRow: any = null
    if (hasDatabaseUrl) {
      try {
        const aiRes = await sql`
          SELECT * FROM category_seo_metadata
          WHERE category_id = ${category.id}
          LIMIT 1
        `
        aiRow = aiRes?.[0] || null
      } catch {
        aiRow = null
      }
    } else {
      aiRow = getInMemorySeoStore().categoryMetadata?.[String(category.id)] || null
    }

    return { category, aiRow }
  } catch (error) {
    console.error("Error fetching category for metadata:", error)
    return null
  }
}

export async function generateMetadata({ params }: { params: { slug: string } }): Promise<Metadata> {
  const data = await getCategoryForMeta(params.slug)

  if (!data) {
    return {
      title: "Category Not Found | Revive Furniture Pakistan",
      description: "The furniture category you are looking for does not exist.",
      robots: { index: false, follow: false },
    }
  }

  const { category, aiRow } = data
  const resolved = resolveActiveCategorySeo(category, aiRow)
  const combinedKws = Array.from(
    new Set(
      [
        resolved.focusKeyword,
        ...resolved.secondaryKeywords,
        ...resolved.longTailKeywords,
        ...resolved.semanticKeywords,
      ]
        .map((k) => (typeof k === "string" ? k.trim() : ""))
        .filter(Boolean),
    ),
  )

  return generateCategoryMetadata(category.name, category.slug || params.slug, {
    seoTitle: resolved.seoTitle || null,
    metaDescription: resolved.metaDescription || null,
    description: resolved.shortIntro || category.description || null,
    keywords: combinedKws.length > 0 ? combinedKws : null,
    canonicalUrl: resolved.canonicalUrl || null,
    ogTitle: resolved.ogTitle || null,
    ogDescription: resolved.ogDescription || null,
    ogImage: resolved.ogImage || null,
    twitterTitle: resolved.twitterTitle || null,
    twitterDescription: resolved.twitterDescription || null,
    twitterImage: resolved.twitterImage || null,
    robotsIndex: resolved.robotsIndex,
    robotsFollow: resolved.robotsFollow,
    image: category.image_url || null,
  })
}

export default function CategoryLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>
}

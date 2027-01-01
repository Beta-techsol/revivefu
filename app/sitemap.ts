import type { MetadataRoute } from "next"
import { sql } from "@/lib/db"
import { ensureSeoSchema, getInMemorySeoStore, hasDatabaseUrl } from "@/lib/seo/db"
import { resolveActiveCategorySeo, resolveActiveProductSeo } from "@/lib/seo/resolve-active-seo"

export const dynamic = "force-dynamic"

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = (process.env.NEXT_PUBLIC_BASE_URL || "https://revivefurniture.pk").replace(/\/$/, "")

  let productUrls: MetadataRoute.Sitemap = []
  let categoryUrls: MetadataRoute.Sitemap = []
  let blogUrls: MetadataRoute.Sitemap = []

  try {
    await ensureSeoSchema()
    const inMem = hasDatabaseUrl ? null : getInMemorySeoStore()

    // 1. Active & indexable products
    const productRows = hasDatabaseUrl
      ? await sql`SELECT p.* FROM products p WHERE p.status = 'active' ORDER BY p.updated_at DESC`
      : await sql`SELECT p.* FROM products p WHERE p.status = 'active'`

    const aiProductMap = new Map<string, any>()
    if (hasDatabaseUrl) {
      try {
        const aiRows = await sql`SELECT * FROM seo_metadata`
        for (const r of aiRows || []) {
          aiProductMap.set(String(r.product_id), r)
        }
      } catch {
        // non-fatal
      }
    } else if (inMem) {
      for (const [k, v] of Object.entries(inMem.metadata || {})) {
        aiProductMap.set(String(k), v)
      }
    }

    for (const row of productRows || []) {
      const slug = typeof row.slug === "string" ? row.slug.trim() : ""
      if (!slug) continue
      const aiRow = aiProductMap.get(String(row.id)) || null
      const resolved = resolveActiveProductSeo(row, aiRow, [])
      if (resolved.robotsIndex === false) continue

      productUrls.push({
        url: `${baseUrl}/product/${encodeURIComponent(slug)}`,
        lastModified: new Date(row.updated_at || row.created_at || Date.now()),
        changeFrequency: "weekly",
        priority: 0.7,
      })
    }

    // 2. Active, indexable, non-empty categories with clean slugs only
    const categoryRows = hasDatabaseUrl
      ? await sql`
          SELECT
            c.*,
            (
              SELECT COUNT(DISTINCT p.id)::int
              FROM products p
              LEFT JOIN product_categories pc ON pc.product_id = p.id
              WHERE p.status = 'active'
                AND (p.category_id = c.id OR pc.category_id = c.id)
            ) as active_product_count
          FROM categories c
          WHERE c.is_active = true
          ORDER BY c.sort_order ASC, c.name ASC
        `
      : await sql`SELECT * FROM categories WHERE is_active = true`

    const aiCategoryMap = new Map<string, any>()
    if (hasDatabaseUrl) {
      try {
        const aiCatRows = await sql`SELECT * FROM category_seo_metadata`
        for (const r of aiCatRows || []) {
          aiCategoryMap.set(String(r.category_id), r)
        }
      } catch {
        // non-fatal
      }
    } else if (inMem?.categoryMetadata) {
      for (const [k, v] of Object.entries(inMem.categoryMetadata)) {
        aiCategoryMap.set(String(k), v)
      }
    }

    for (const row of categoryRows || []) {
      const slug = typeof row.slug === "string" ? row.slug.trim() : ""
      if (!slug || !/^[a-z0-9-]+$/i.test(slug)) continue
      if (hasDatabaseUrl && Number(row.active_product_count ?? 0) <= 0) continue
      const aiRow = aiCategoryMap.get(String(row.id)) || null
      const resolved = resolveActiveCategorySeo(row, aiRow)
      if (resolved.robotsIndex === false) continue

      categoryUrls.push({
        url: `${baseUrl}/category/${encodeURIComponent(slug)}`,
        lastModified: new Date(row.updated_at || row.created_at || Date.now()),
        changeFrequency: "weekly",
        priority: 0.8,
      })
    }

    // 3. Published blog posts
    try {
      const blogRows = hasDatabaseUrl
        ? await sql`SELECT slug, status, updated_at, published_at, created_at FROM blog_posts WHERE status = 'published'`
        : await sql`SELECT * FROM blog_posts`

      for (const row of blogRows || []) {
        const slug = typeof row.slug === "string" ? row.slug.trim() : ""
        if (!slug) continue
        if (row.status && String(row.status).toLowerCase() !== "published") continue

        blogUrls.push({
          url: `${baseUrl}/blog/${encodeURIComponent(slug)}`,
          lastModified: new Date(row.updated_at || row.published_at || row.created_at || Date.now()),
          changeFrequency: "monthly",
          priority: 0.6,
        })
      }
    } catch {
      // blog_posts may be empty or absent in minimal environments
    }
  } catch (error) {
    console.error("Error generating dynamic sitemap:", error)
  }

  const staticPages: MetadataRoute.Sitemap = [
    {
      url: baseUrl,
      lastModified: new Date(),
      changeFrequency: "daily",
      priority: 1,
    },
    {
      url: `${baseUrl}/shop`,
      lastModified: new Date(),
      changeFrequency: "daily",
      priority: 0.9,
    },
    {
      url: `${baseUrl}/living-room`,
      lastModified: new Date(),
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      url: `${baseUrl}/bed-room`,
      lastModified: new Date(),
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      url: `${baseUrl}/home-decor`,
      lastModified: new Date(),
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      url: `${baseUrl}/office`,
      lastModified: new Date(),
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      url: `${baseUrl}/chairs-stools`,
      lastModified: new Date(),
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      url: `${baseUrl}/blog`,
      lastModified: new Date(),
      changeFrequency: "weekly",
      priority: 0.7,
    },
    {
      url: `${baseUrl}/track-order`,
      lastModified: new Date(),
      changeFrequency: "weekly",
      priority: 0.6,
    },
    {
      url: `${baseUrl}/about`,
      lastModified: new Date(),
      changeFrequency: "monthly",
      priority: 0.7,
    },
    {
      url: `${baseUrl}/contact`,
      lastModified: new Date(),
      changeFrequency: "monthly",
      priority: 0.6,
    },
    {
      url: `${baseUrl}/terms-conditions`,
      lastModified: new Date(),
      changeFrequency: "monthly",
      priority: 0.5,
    },
    {
      url: `${baseUrl}/privacy-policy`,
      lastModified: new Date(),
      changeFrequency: "monthly",
      priority: 0.5,
    },
    {
      url: `${baseUrl}/faq`,
      lastModified: new Date(),
      changeFrequency: "monthly",
      priority: 0.6,
    },
    {
      url: `${baseUrl}/returns-refunds`,
      lastModified: new Date(),
      changeFrequency: "monthly",
      priority: 0.5,
    },
  ]

  return [...staticPages, ...categoryUrls, ...productUrls, ...blogUrls]
}

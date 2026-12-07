import type React from "react"
import type { Metadata } from "next"
import { sql } from "@/lib/db"
import { ensureSeoSchema, getInMemorySeoStore, hasDatabaseUrl } from "@/lib/seo/db"
import { resolveActiveProductSeo } from "@/lib/seo/resolve-active-seo"
import { generateProductMetadata } from "@/lib/metadata-utils"

export const revalidate = 300

// Fetch product data directly from DB for metadata (cached with ISR)
async function getProduct(slug: string) {
  try {
    await ensureSeoSchema()

    const result = await sql`
      SELECT
        p.id,
        p.slug,
        p.name,
        p.description,
        p.short_description,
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
        p.price::numeric as price,
        p.images,
        COALESCE(
          c.name,
          (
            SELECT cat.name
            FROM product_categories pc
            JOIN categories cat ON pc.category_id = cat.id
            WHERE pc.product_id = p.id
            LIMIT 1
          )
        ) as category_name
      FROM products p
      LEFT JOIN categories c ON p.category_id = c.id
      WHERE p.slug = ${slug} AND p.status = 'active'
      LIMIT 1
    `

    const product = result && result.length > 0 ? result[0] : null
    if (!product) return null

    if (hasDatabaseUrl) {
      try {
        const seoRows = await sql`
          SELECT *
          FROM seo_metadata
          WHERE product_id = ${product.id}
          LIMIT 1
        `
        if (seoRows && seoRows.length > 0) {
          product.seo_meta = seoRows[0]
        }
      } catch {
        // Non-fatal fallback
      }
    } else {
      const store = getInMemorySeoStore()
      product.seo_meta = store.metadata[String(product.id)] || null
    }

    return product
  } catch (error) {
    console.error("Error fetching product for metadata:", error)
    return null
  }
}

// Extract and validate first image from product images
function getFirstImage(images: string | string[] | null | undefined): string {
  const sanitize = (val: unknown): string | null => {
    if (typeof val !== "string") return null
    const trimmed = val.trim()
    if (!trimmed) return null
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://") || trimmed.startsWith("/")) {
      return trimmed
    }
    return "/" + trimmed.replace(/^\.+\/+/, "")
  }

  try {
    if (Array.isArray(images)) {
      for (const item of images) {
        const clean = sanitize(item)
        if (clean) return clean
      }
      return "/google.jpg"
    }
    if (typeof images === "string") {
      const trimmed = images.trim()
      if (!trimmed) return "/google.jpg"
      if (trimmed.startsWith("[")) {
        const parsed = JSON.parse(trimmed)
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            const clean = sanitize(item)
            if (clean) return clean
          }
        }
      }
      return sanitize(trimmed) || "/google.jpg"
    }
    return "/google.jpg"
  } catch {
    return sanitize(images) || "/google.jpg"
  }
}

export async function generateMetadata({ params }: { params: { slug: string } }): Promise<Metadata> {
  const product = await getProduct(params.slug)

  if (!product) {
    return {
      title: "Product Not Found | Revive Furniture Pakistan",
      description: "The product you are looking for does not exist.",
      robots: { index: false, follow: false },
    }
  }

  const resolved = resolveActiveProductSeo(product, product.seo_meta || null, [])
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

  const primaryImage = getFirstImage(product.images)
  const primaryAlt =
    resolved.imageAltTexts.find((a) => a.imageUrl === primaryImage)?.altText ||
    resolved.imageAltTexts[0]?.altText ||
    null

  return generateProductMetadata({
    name: product.name || "Furniture Product",
    slug: product.slug || params.slug,
    description: resolved.description || resolved.shortDescription || product.description || product.short_description || "",
    price: Number.parseFloat(product.price) || 0,
    image: primaryImage,
    category: product.category_name || "Furniture",
    metaTitle: resolved.seoTitle || null,
    metaDescription: resolved.metaDescription || null,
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
    primaryImageAlt: primaryAlt,
  })
}

export default function ProductLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>
}

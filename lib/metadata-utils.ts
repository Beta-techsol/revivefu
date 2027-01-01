import type { Metadata } from "next"
import { seoConfig, generateMetaDescription, generateKeywordString } from "./seo-config"

export function generatePageMetadata(
  page: "home" | "shop" | "about" | "contact" | string,
  customMeta?: {
    title?: string
    description?: string
    keywords?: string[]
    image?: string
  },
): Metadata {
  const pageConfig = (seoConfig.pages as Record<string, any>)[page] || {
    title: "Revive Furniture Pakistan",
    description: "Premium furniture store in Pakistan",
    keywords: ["furniture", "Pakistan"],
  }

  const title = customMeta?.title || pageConfig.title
  const description = customMeta?.description || pageConfig.description
  const keywords = customMeta?.keywords || pageConfig.keywords
  const image = customMeta?.image || "/google.jpg"
  const cleanBase = seoConfig.baseUrl.replace(/\/$/, "")
  const pagePath = page === "home" || !page ? "/" : `/${String(page).replace(/^\/+/, "")}`
  const pageUrl = pagePath === "/" ? cleanBase : `${cleanBase}${pagePath}`

  return {
    title,
    description: generateMetaDescription(description),
    keywords: generateKeywordString(keywords),
    metadataBase: new URL(cleanBase),
    alternates: {
      canonical: pageUrl,
    },
    openGraph: {
      title,
      description: generateMetaDescription(description),
      url: pageUrl,
      siteName: seoConfig.siteName,
      images: [
        {
          url: image,
          width: 1200,
          height: 630,
          alt: title,
        },
      ],
      locale: "en_PK",
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description: generateMetaDescription(description),
      images: [image],
      creator: "@ReviveFurniturePK",
    },
  }
}

// Generate category page metadata
export function generateCategoryMetadata(
  categoryName: string,
  categorySlug: string,
  options?: {
    seoTitle?: string | null
    metaDescription?: string | null
    description?: string | null
    keywords?: string[] | null
    canonicalUrl?: string | null
    ogTitle?: string | null
    ogDescription?: string | null
    ogImage?: string | null
    twitterTitle?: string | null
    twitterDescription?: string | null
    twitterImage?: string | null
    robotsIndex?: boolean
    robotsFollow?: boolean
    image?: string | null
  },
): Metadata {
  const cleanName = categoryName.trim()
  const defaultTitle = `${cleanName} Furniture Online Pakistan | Revive Furniture`
  const defaultDescription =
    options?.description?.trim() ||
    `Browse our collection of ${cleanName} furniture in Pakistan. Quality wooden ${cleanName}, affordable prices, delivery to Lahore, Karachi, Islamabad.`

  const title = options?.seoTitle?.trim() || defaultTitle
  const description = generateMetaDescription(options?.metaDescription?.trim() || defaultDescription, 165)
  const keywords =
    options && Array.isArray(options.keywords) && options.keywords.length > 0
      ? options.keywords.filter(Boolean)
      : [
          cleanName,
          `${cleanName} furniture`,
          `${cleanName} Pakistan`,
          `${cleanName} Lahore`,
          `buy ${cleanName}`,
          "furniture online",
          "furniture Pakistan",
        ]

  const canonicalUrl = options?.canonicalUrl?.trim() || `${seoConfig.baseUrl}/category/${categorySlug}`
  const ogTitle = options?.ogTitle?.trim() || title
  const ogDescription = generateMetaDescription(options?.ogDescription?.trim() || description, 165)
  const ogImage = normalizeMetaImageUrl(options?.ogImage || options?.image)
  const twitterTitle = options?.twitterTitle?.trim() || ogTitle
  const twitterDescription = generateMetaDescription(options?.twitterDescription?.trim() || ogDescription, 165)
  const twitterImage = normalizeMetaImageUrl(options?.twitterImage || options?.ogImage || options?.image)

  return {
    title,
    description,
    keywords: generateKeywordString(keywords),
    metadataBase: new URL(seoConfig.baseUrl),
    alternates: {
      canonical: canonicalUrl,
    },
    robots: {
      index: options?.robotsIndex !== false,
      follow: options?.robotsFollow !== false,
    },
    openGraph: {
      title: ogTitle,
      description: ogDescription,
      url: canonicalUrl,
      siteName: seoConfig.siteName,
      images: [
        {
          url: ogImage,
          width: 1200,
          height: 630,
          alt: `${categoryName} | Revive Furniture Pakistan`,
        },
      ],
      locale: "en_PK",
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title: twitterTitle,
      description: twitterDescription,
      images: [twitterImage],
      creator: "@ReviveFurniturePK",
    },
  }
}

// Normalize image URL for OpenGraph/Twitter metadata
function normalizeMetaImageUrl(image?: string | null): string {
  if (!image || typeof image !== "string") return "/google.jpg"
  const trimmed = image.trim()
  if (!trimmed) return "/google.jpg"
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://") || trimmed.startsWith("/")) {
    return trimmed
  }
  return "/" + trimmed.replace(/^\.+\/+/, "")
}

// Generate product page metadata
export function generateProductMetadata(product: {
  name?: string | null
  slug: string
  description?: string | null
  price?: number | null
  image?: string | null
  category?: string | null
  metaTitle?: string | null
  metaDescription?: string | null
  keywords?: string[] | null
  canonicalUrl?: string | null
  ogTitle?: string | null
  ogDescription?: string | null
  ogImage?: string | null
  twitterTitle?: string | null
  twitterDescription?: string | null
  twitterImage?: string | null
  robotsIndex?: boolean
  robotsFollow?: boolean
  primaryImageAlt?: string | null
}): Metadata {
  const safeName = (product.name || "Furniture Product").trim()
  const safePrice = Number.isFinite(Number(product.price)) ? Number(product.price) : 0
  const rawDescription = (product.description || "").trim()
  const shortSnippet = rawDescription
    ? rawDescription.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().substring(0, 80) +
      (rawDescription.length > 80 ? "..." : "")
    : "Crafted for lasting comfort and style"
  const safeCategory = (product.category || "Furniture").trim()
  const safeImage = normalizeMetaImageUrl(product.image)

  const defaultTitle = `${safeName} Online - Rs. ${safePrice} | Revive Furniture Pakistan`
  const defaultDescription = `Buy ${safeName} online at Revive Furniture Pakistan. ${shortSnippet} Delivery across Lahore, Karachi, Islamabad.`

  const title = product.metaTitle && product.metaTitle.trim() ? product.metaTitle.trim() : defaultTitle
  const description =
    product.metaDescription && product.metaDescription.trim()
      ? generateMetaDescription(product.metaDescription.trim(), 165)
      : generateMetaDescription(defaultDescription)
  const keywords =
    Array.isArray(product.keywords) && product.keywords.length > 0
      ? product.keywords.filter(Boolean)
      : [safeName, `${safeName} Pakistan`, `buy ${safeName}`, safeCategory, `${safeCategory} Pakistan`, "furniture Pakistan"]
  const canonicalUrl =
    product.canonicalUrl && product.canonicalUrl.trim()
      ? product.canonicalUrl.trim()
      : `${seoConfig.baseUrl}/product/${product.slug}`

  const ogTitle = product.ogTitle && product.ogTitle.trim() ? product.ogTitle.trim() : title
  const ogDescription =
    product.ogDescription && product.ogDescription.trim()
      ? generateMetaDescription(product.ogDescription.trim(), 165)
      : description
  const ogImage = normalizeMetaImageUrl(product.ogImage || safeImage)

  const twitterTitle = product.twitterTitle && product.twitterTitle.trim() ? product.twitterTitle.trim() : ogTitle
  const twitterDescription =
    product.twitterDescription && product.twitterDescription.trim()
      ? generateMetaDescription(product.twitterDescription.trim(), 165)
      : ogDescription
  const twitterImage = normalizeMetaImageUrl(product.twitterImage || product.ogImage || safeImage)

  return {
    title,
    description,
    keywords: generateKeywordString(keywords),
    metadataBase: new URL(seoConfig.baseUrl),
    alternates: {
      canonical: canonicalUrl,
    },
    robots: {
      index: product.robotsIndex !== false,
      follow: product.robotsFollow !== false,
    },
    openGraph: {
      title: ogTitle,
      description: ogDescription,
      url: canonicalUrl,
      siteName: seoConfig.siteName,
      images: [
        {
          url: ogImage,
          width: 1200,
          height: 630,
          alt: product.primaryImageAlt?.trim() || safeName,
        },
      ],
      locale: "en_PK",
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title: twitterTitle,
      description: twitterDescription,
      images: [twitterImage],
      creator: "@ReviveFurniturePK",
    },
  }
}

import { buildMerchantReturnPolicy } from "@/lib/seo/technical-audit"

export const MERCHANT_CURRENCY = "PKR"
export const MERCHANT_COUNTRY = "PK"
export const MERCHANT_BRAND = "Revive Furniture"
export const MERCHANT_FEED_PATH = "/merchant-feed.xml"

export type MerchantAvailability = "in_stock" | "out_of_stock"
export type SchemaAvailability = "https://schema.org/InStock" | "https://schema.org/OutOfStock"
export type AvailabilitySource =
  | "in_stock_quantity"
  | "continue_selling_enabled"
  | "quantity_not_tracked"
  | "out_of_stock"

export interface NormalizedPricing {
  sellingPrice: number | null
  comparePrice: number | null
  currency: "PKR"
  isOnSale: boolean
  hasInvertedComparePrice: boolean
  regularPriceForFeed: number | null
  salePriceForFeed: number | null
  merchantPrice: string | null
  merchantSalePrice: string | null
}

export interface NormalizedAvailability {
  stockQuantity: number
  trackQuantity: boolean
  continueSelling: boolean
  inStock: boolean
  merchantAvailability: MerchantAvailability
  schemaAvailability: SchemaAvailability
  source: AvailabilitySource
}

export function getCanonicalBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_BASE_URL || "https://revivefurniture.pk").replace(/\/$/, "")
}

export function parseImageList(images: unknown, baseUrl = getCanonicalBaseUrl()): string[] {
  const cleanBase = baseUrl.replace(/\/$/, "")
  const rawItems: unknown[] = []

  if (Array.isArray(images)) {
    rawItems.push(...images)
  } else if (typeof images === "string") {
    const trimmed = images.trim()
    if (trimmed) {
      if (trimmed.startsWith("[")) {
        try {
          const parsed = JSON.parse(trimmed)
          if (Array.isArray(parsed)) rawItems.push(...parsed)
          else rawItems.push(trimmed)
        } catch {
          rawItems.push(trimmed)
        }
      } else {
        rawItems.push(trimmed)
      }
    }
  }

  const seen = new Set<string>()
  const resolved: string[] = []
  for (const item of rawItems) {
    if (typeof item !== "string") continue
    const trimmed = item.trim()
    if (!trimmed) continue
    if (/^data:image\//i.test(trimmed) || /^javascript:/i.test(trimmed)) continue
    let abs: string
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
      abs = trimmed
    } else if (trimmed.startsWith("/")) {
      abs = `${cleanBase}${trimmed}`
    } else {
      abs = `${cleanBase}/${trimmed.replace(/^\.+\/+/, "")}`
    }
    try {
      const parsedUrl = new URL(abs)
      if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") continue
      if (!seen.has(abs)) {
        seen.add(abs)
        resolved.push(abs)
      }
    } catch {
      continue
    }
  }
  return resolved
}

export function computeProductPricing(
  rawPrice: string | number | null | undefined,
  rawComparePrice: string | number | null | undefined,
): NormalizedPricing {
  const parsedPrice = rawPrice != null && String(rawPrice).trim() !== "" ? Number(rawPrice) : NaN
  const sellingPrice = Number.isFinite(parsedPrice) && parsedPrice > 0 ? Math.round(parsedPrice * 100) / 100 : null

  const parsedCompare =
    rawComparePrice != null && String(rawComparePrice).trim() !== "" ? Number(rawComparePrice) : NaN
  const comparePrice =
    Number.isFinite(parsedCompare) && parsedCompare > 0 ? Math.round(parsedCompare * 100) / 100 : null

  const isOnSale = sellingPrice !== null && comparePrice !== null && comparePrice > sellingPrice
  const hasInvertedComparePrice =
    sellingPrice !== null && comparePrice !== null && comparePrice <= sellingPrice

  const regularPriceForFeed = sellingPrice === null ? null : isOnSale ? comparePrice! : sellingPrice
  const salePriceForFeed = isOnSale ? sellingPrice : null

  return {
    sellingPrice,
    comparePrice,
    currency: MERCHANT_CURRENCY,
    isOnSale,
    hasInvertedComparePrice,
    regularPriceForFeed,
    salePriceForFeed,
    merchantPrice: regularPriceForFeed !== null ? `${regularPriceForFeed.toFixed(2)} ${MERCHANT_CURRENCY}` : null,
    merchantSalePrice: salePriceForFeed !== null ? `${salePriceForFeed.toFixed(2)} ${MERCHANT_CURRENCY}` : null,
  }
}

export function computeProductAvailability(input: {
  stockQuantity?: string | number | null
  continueSelling?: boolean | null
  trackQuantity?: boolean | null
}): NormalizedAvailability {
  const parsedStock = Number.parseInt(String(input.stockQuantity ?? 0), 10)
  const stockQuantity = Number.isFinite(parsedStock) ? Math.max(0, parsedStock) : 0
  const trackQuantity = input.trackQuantity !== false
  const continueSelling = Boolean(input.continueSelling)

  let source: AvailabilitySource
  let inStock: boolean
  if (!trackQuantity) {
    source = "quantity_not_tracked"
    inStock = true
  } else if (stockQuantity > 0) {
    source = "in_stock_quantity"
    inStock = true
  } else if (continueSelling) {
    source = "continue_selling_enabled"
    inStock = true
  } else {
    source = "out_of_stock"
    inStock = false
  }

  return {
    stockQuantity,
    trackQuantity,
    continueSelling,
    inStock,
    merchantAvailability: inStock ? "in_stock" : "out_of_stock",
    schemaAvailability: inStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
    source,
  }
}

export function buildMerchantProductJsonLd(input: {
  name: string
  sku?: string
  url: string
  images: string[]
  description: string
  categoryName?: string
  material?: string
  pricing: NormalizedPricing
  availability: NormalizedAvailability
  averageRating?: number
  reviewCount?: number
  baseUrl?: string
}): Record<string, unknown> {
  const cleanBase = (input.baseUrl || getCanonicalBaseUrl()).replace(/\/$/, "")
  const schema: Record<string, unknown> = {
    "@context": "https://schema.org/",
    "@type": "Product",
    name: input.name,
    ...(input.sku ? { sku: input.sku } : {}),
    url: input.url,
    image: input.images,
    description: input.description,
    brand: {
      "@type": "Brand",
      name: MERCHANT_BRAND,
    },
    ...(input.categoryName ? { category: input.categoryName } : {}),
    ...(input.material ? { material: input.material } : {}),
    offers: {
      "@type": "Offer",
      url: input.url,
      priceCurrency: input.pricing.currency,
      price: input.pricing.sellingPrice ?? 0,
      availability: input.availability.schemaAvailability,
      itemCondition: "https://schema.org/NewCondition",
      seller: {
        "@type": "Organization",
        name: MERCHANT_BRAND,
        url: cleanBase,
      },
      hasMerchantReturnPolicy: buildMerchantReturnPolicy(cleanBase),
    },
  }

  if ((input.reviewCount || 0) > 0 && (input.averageRating || 0) > 0) {
    schema.aggregateRating = {
      "@type": "AggregateRating",
      ratingValue: Number(input.averageRating).toString(),
      reviewCount: String(input.reviewCount),
      bestRating: "5",
      worstRating: "1",
    }
  }

  return schema
}

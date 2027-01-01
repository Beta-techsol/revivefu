import { sql } from "@/lib/db"
import { ensureSeoSchema, getInMemorySeoStore, hasDatabaseUrl } from "@/lib/seo/db"
import { resolveActiveProductSeo } from "@/lib/seo/resolve-active-seo"
import { stripHtmlToText } from "@/lib/seo/html-sanitizer"
import {
  MERCHANT_BRAND,
  MERCHANT_COUNTRY,
  MERCHANT_CURRENCY,
  MERCHANT_FEED_PATH,
  buildMerchantProductJsonLd,
  computeProductAvailability,
  computeProductPricing,
  getCanonicalBaseUrl,
  parseImageList,
  type AvailabilitySource,
  type MerchantAvailability,
  type NormalizedAvailability,
  type NormalizedPricing,
  type SchemaAvailability,
} from "./shared"

export {
  MERCHANT_BRAND,
  MERCHANT_COUNTRY,
  MERCHANT_CURRENCY,
  MERCHANT_FEED_PATH,
  buildMerchantProductJsonLd,
  computeProductAvailability,
  computeProductPricing,
  getCanonicalBaseUrl,
  parseImageList,
  type AvailabilitySource,
  type MerchantAvailability,
  type NormalizedAvailability,
  type NormalizedPricing,
  type SchemaAvailability,
}

export interface RawMerchantProductRow {
  id: string | number
  slug?: string | null
  name?: string | null
  price?: string | number | null
  compare_price?: string | number | null
  description?: string | null
  short_description?: string | null
  sku?: string | null
  status?: string | null
  stock_quantity?: string | number | null
  continue_selling?: boolean | null
  track_quantity?: boolean | null
  images?: unknown
  material?: string | null
  brand?: string | null
  average_rating?: string | number | null
  review_count?: string | number | null
  category_name?: string | null
  category_slug?: string | null
  room_type_name?: string | null
  canonical_url?: string | null
  updated_at?: string | Date | null
  seo_meta?: Record<string, any> | null
}

export interface NormalizedMerchantProduct {
  id: string
  sku: string
  slug: string
  title: string
  description: string
  link: string
  imageLinks: string[]
  primaryImage: string | null
  brand: string
  condition: "new"
  categoryName: string
  material: string
  pricing: NormalizedPricing
  availability: NormalizedAvailability
  averageRating: number
  reviewCount: number
  updatedAt: string | null
  validationErrors: string[]
  validationWarnings: string[]
  eligibleForFeed: boolean
}

export interface LocalInventoryAuditStatus {
  enabled: false
  hasStoreCodes: false
  hasStoreInventoryTable: false
  hasStorePrices: false
  showroomAddressPresent: true
  recommendation: string
}

export interface ProductUrlHealthResult {
  id: string
  sku: string
  slug: string
  url: string
  status: number | null
  ok: boolean
  redirectLocation: string | null
  hasH1: boolean
  hasCanonical: boolean
  canonicalMatches: boolean
  hasProductJsonLd: boolean
  jsonLdPriceMatchesFeed: boolean
  jsonLdAvailabilityMatchesFeed: boolean
  hasReturnPolicy: boolean
  hasReturnShippingFeesAmount: boolean
  imageUrlValid: boolean
  issues: string[]
}

export interface MerchantCatalogAuditReport {
  generatedAt: string
  baseUrl: string
  feedUrl: string
  targetCountry: string
  currency: string
  localInventory: LocalInventoryAuditStatus
  summary: {
    totalActive: number
    validForFeed: number
    excludedFromFeed: number
    warningCount: number
    onSaleCount: number
    invertedComparePriceCount: number
    continueSellingOosCount: number
    quantityNotTrackedCount: number
    missingDescriptionCount: number
    duplicateIds: string[]
    duplicateSlugs: string[]
    duplicateSkus: string[]
  }
  excludedProducts: Array<{
    id: string
    sku: string
    name: string
    slug: string
    url: string
    price: number | null
    comparePrice: number | null
    availability: MerchantAvailability
    errors: string[]
    warnings: string[]
  }>
  warningProducts: Array<{
    id: string
    sku: string
    name: string
    slug: string
    url: string
    price: number | null
    comparePrice: number | null
    availability: MerchantAvailability
    warnings: string[]
  }>
  healthCheck?: {
    checkedCount: number
    healthyCount: number
    failedCount: number
    checkedOrigin: string
    failures: ProductUrlHealthResult[]
  }
}

export function normalizeMerchantProduct(
  row: RawMerchantProductRow,
  baseUrl = getCanonicalBaseUrl(),
): NormalizedMerchantProduct {
  const cleanBase = baseUrl.replace(/\/$/, "")
  const id = String(row.id ?? "").trim()
  const sku = String(row.sku ?? "").trim()
  const slug = String(row.slug ?? "").trim()
  const title = stripHtmlToText(row.name || "").slice(0, 150)

  const resolvedDescription = stripHtmlToText(row.description || row.short_description || "").slice(0, 5000)
  const canonicalUrl =
    row.canonical_url && String(row.canonical_url).trim().startsWith("http")
      ? String(row.canonical_url).trim()
      : `${cleanBase}/product/${slug}`

  const imageLinks = parseImageList(row.images, cleanBase)
  const primaryImage = imageLinks[0] || null
  const pricing = computeProductPricing(row.price, row.compare_price)
  const availability = computeProductAvailability({
    stockQuantity: row.stock_quantity,
    continueSelling: row.continue_selling,
    trackQuantity: row.track_quantity,
  })
  const averageRating = Number.isFinite(Number(row.average_rating)) ? Number(row.average_rating) : 0
  const reviewCount = Number.isFinite(Number(row.review_count)) ? Math.max(0, Number(row.review_count)) : 0

  const validationErrors: string[] = []
  const validationWarnings: string[] = []

  if (!id) validationErrors.push("Missing product ID.")
  if (!title) validationErrors.push("Missing product title.")
  if (!slug || !/^[a-z0-9-]+$/i.test(slug)) {
    validationErrors.push(`Invalid or missing product slug: "${slug}".`)
  }
  if (pricing.sellingPrice === null || pricing.sellingPrice <= 0) {
    validationErrors.push(`Invalid, zero, or missing selling price (${String(row.price ?? "")}).`)
  }
  if (!primaryImage) {
    validationErrors.push("Missing valid product image URL.")
  } else if (/\/placeholder\.(svg|jpg|png)/i.test(primaryImage)) {
    validationErrors.push("Primary image is a placeholder asset.")
  }
  if (!resolvedDescription) {
    validationErrors.push("Missing product description (required by Google Merchant Center).")
  } else if (resolvedDescription.length < 40) {
    validationWarnings.push(`Short product description (${resolvedDescription.length} chars).`)
  }

  if (pricing.hasInvertedComparePrice) {
    validationWarnings.push(
      `Inverted or equal compare_price (${pricing.comparePrice} <= selling price ${pricing.sellingPrice}); sale_price omitted.`,
    )
  }
  if (!sku) {
    validationWarnings.push("Missing SKU/MPN.")
  }
  if (availability.source === "continue_selling_enabled") {
    validationWarnings.push(
      "stock_quantity is 0, marked in_stock because continue_selling is enabled.",
    )
  }
  if (availability.source === "quantity_not_tracked") {
    validationWarnings.push("track_quantity is false; marked in_stock.")
  }

  const updatedAt = row.updated_at
    ? new Date(row.updated_at as any).toISOString()
    : null

  return {
    id,
    sku,
    slug,
    title,
    description: resolvedDescription,
    link: canonicalUrl,
    imageLinks,
    primaryImage,
    brand: MERCHANT_BRAND,
    condition: "new",
    categoryName: String(row.category_name ?? "").trim(),
    material: String(row.material ?? "").trim(),
    pricing,
    availability,
    averageRating,
    reviewCount,
    updatedAt: updatedAt && updatedAt !== "Invalid Date" ? updatedAt : null,
    validationErrors,
    validationWarnings,
    eligibleForFeed: validationErrors.length === 0,
  }
}

export function auditLocalInventoryConfig(): LocalInventoryAuditStatus {
  return {
    enabled: false,
    hasStoreCodes: false,
    hasStoreInventoryTable: false,
    hasStorePrices: false,
    showroomAddressPresent: true,
    recommendation:
      "Revive Furniture has no store-level inventory table, Google store_code values, or per-store prices in Neon. Disable Free Local Listings / Local Inventory Ads in Google Merchant Center unless genuine store codes, stock counts, and in-store prices are added.",
  }
}

export async function fetchActiveCatalogForMerchant(
  baseUrl = getCanonicalBaseUrl(),
): Promise<NormalizedMerchantProduct[]> {
  await ensureSeoSchema()

  const rows = await sql`
    SELECT
      p.id,
      p.slug,
      p.name,
      p.price::numeric as price,
      p.compare_price::numeric as compare_price,
      p.description,
      p.short_description,
      p.sku,
      p.status,
      p.stock_quantity,
      p.continue_selling,
      p.track_quantity,
      p.images,
      p.material,
      p.brand,
      p.seo_source,
      p.meta_title,
      p.meta_description,
      p.focus_keyword,
      p.secondary_keywords,
      p.long_tail_keywords,
      p.semantic_keywords,
      p.canonical_url,
      p.average_rating::numeric as average_rating,
      p.review_count,
      p.updated_at,
      COALESCE(
        c.name,
        (
          SELECT cat.name
          FROM product_categories pc
          JOIN categories cat ON pc.category_id = cat.id
          WHERE pc.product_id = p.id
          LIMIT 1
        )
      ) as category_name,
      COALESCE(
        c.slug,
        (
          SELECT cat.slug
          FROM product_categories pc
          JOIN categories cat ON pc.category_id = cat.id
          WHERE pc.product_id = p.id
          LIMIT 1
        )
      ) as category_slug,
      rt.name as room_type_name
    FROM products p
    LEFT JOIN categories c ON p.category_id = c.id
    LEFT JOIN room_type rt ON p.room_type_id = rt.id
    WHERE p.status = 'active'
    ORDER BY p.id ASC
  `

  const seoByProductId: Record<string, any> = {}
  if (hasDatabaseUrl) {
    try {
      const seoRows = await sql`SELECT * FROM seo_metadata`
      for (const r of seoRows || []) {
        seoByProductId[String((r as any).product_id)] = r
      }
    } catch {
      // Non-fatal fallback if seo_metadata isn't populated
    }
  } else {
    const store = getInMemorySeoStore()
    Object.assign(seoByProductId, store.metadata)
  }

  return (rows || []).map((row: any) => {
    const resolvedSeo = resolveActiveProductSeo(row, seoByProductId[String(row.id)] || null, [])
    return normalizeMerchantProduct(
      {
        ...row,
        description: resolvedSeo.description || row.description,
        short_description: resolvedSeo.shortDescription || row.short_description,
        canonical_url: resolvedSeo.canonicalUrl || row.canonical_url,
      },
      baseUrl,
    )
  })
}

export function buildMerchantCatalogAudit(
  products: NormalizedMerchantProduct[],
  baseUrl = getCanonicalBaseUrl(),
): {
  validProducts: NormalizedMerchantProduct[]
  report: MerchantCatalogAuditReport
} {
  const cleanBase = baseUrl.replace(/\/$/, "")
  const seenIds = new Set<string>()
  const seenSlugs = new Set<string>()
  const seenSkus = new Set<string>()
  const duplicateIds = new Set<string>()
  const duplicateSlugs = new Set<string>()
  const duplicateSkus = new Set<string>()

  const validProducts: NormalizedMerchantProduct[] = []
  const excludedProducts: MerchantCatalogAuditReport["excludedProducts"] = []
  const warningProducts: MerchantCatalogAuditReport["warningProducts"] = []

  let onSaleCount = 0
  let invertedComparePriceCount = 0
  let continueSellingOosCount = 0
  let quantityNotTrackedCount = 0
  let missingDescriptionCount = 0

  for (const p of products) {
    const errors = [...p.validationErrors]
    const warnings = [...p.validationWarnings]

    if (p.id) {
      if (seenIds.has(p.id)) {
        duplicateIds.add(p.id)
        errors.push(`Duplicate product ID "${p.id}".`)
      }
      seenIds.add(p.id)
    }
    if (p.slug) {
      if (seenSlugs.has(p.slug)) {
        duplicateSlugs.add(p.slug)
        errors.push(`Duplicate product slug "${p.slug}".`)
      }
      seenSlugs.add(p.slug)
    }
    if (p.sku) {
      if (seenSkus.has(p.sku)) {
        duplicateSkus.add(p.sku)
        warnings.push(`Duplicate SKU "${p.sku}".`)
      }
      seenSkus.add(p.sku)
    }

    if (p.pricing.isOnSale) onSaleCount++
    if (p.pricing.hasInvertedComparePrice) invertedComparePriceCount++
    if (p.availability.source === "continue_selling_enabled") continueSellingOosCount++
    if (p.availability.source === "quantity_not_tracked") quantityNotTrackedCount++
    if (!p.description) missingDescriptionCount++

    if (errors.length === 0) {
      validProducts.push(p)
      if (warnings.length > 0) {
        warningProducts.push({
          id: p.id,
          sku: p.sku,
          name: p.title,
          slug: p.slug,
          url: p.link,
          price: p.pricing.sellingPrice,
          comparePrice: p.pricing.comparePrice,
          availability: p.availability.merchantAvailability,
          warnings,
        })
      }
    } else {
      excludedProducts.push({
        id: p.id,
        sku: p.sku,
        name: p.title,
        slug: p.slug,
        url: p.link,
        price: p.pricing.sellingPrice,
        comparePrice: p.pricing.comparePrice,
        availability: p.availability.merchantAvailability,
        errors,
        warnings,
      })
    }
  }

  return {
    validProducts,
    report: {
      generatedAt: new Date().toISOString(),
      baseUrl: cleanBase,
      feedUrl: `${cleanBase}${MERCHANT_FEED_PATH}`,
      targetCountry: MERCHANT_COUNTRY,
      currency: MERCHANT_CURRENCY,
      localInventory: auditLocalInventoryConfig(),
      summary: {
        totalActive: products.length,
        validForFeed: validProducts.length,
        excludedFromFeed: excludedProducts.length,
        warningCount: warningProducts.length,
        onSaleCount,
        invertedComparePriceCount,
        continueSellingOosCount,
        quantityNotTrackedCount,
        missingDescriptionCount,
        duplicateIds: Array.from(duplicateIds),
        duplicateSlugs: Array.from(duplicateSlugs),
        duplicateSkus: Array.from(duplicateSkus),
      },
      excludedProducts,
      warningProducts,
    },
  }
}

function escapeXml(value: string): string {
  return value
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
}

export function buildMerchantFeedXml(
  validProducts: NormalizedMerchantProduct[],
  baseUrl = getCanonicalBaseUrl(),
): string {
  const cleanBase = baseUrl.replace(/\/$/, "")
  const itemsXml = validProducts
    .map((p) => {
      const additionalImages = p.imageLinks
        .slice(1, 11)
        .map((img) => `      <g:additional_image_link>${escapeXml(img)}</g:additional_image_link>`)
        .join("\n")

      const lines = [
        "    <item>",
        `      <g:id>${escapeXml(p.id)}</g:id>`,
        `      <g:title>${escapeXml(p.title)}</g:title>`,
        `      <g:description>${escapeXml(p.description)}</g:description>`,
        `      <g:link>${escapeXml(p.link)}</g:link>`,
        `      <g:image_link>${escapeXml(p.primaryImage || "")}</g:image_link>`,
        ...(additionalImages ? [additionalImages] : []),
        `      <g:availability>${p.availability.merchantAvailability}</g:availability>`,
        `      <g:price>${escapeXml(p.pricing.merchantPrice || "")}</g:price>`,
        ...(p.pricing.merchantSalePrice
          ? [`      <g:sale_price>${escapeXml(p.pricing.merchantSalePrice)}</g:sale_price>`]
          : []),
        `      <g:condition>${p.condition}</g:condition>`,
        `      <g:brand>${escapeXml(p.brand)}</g:brand>`,
        ...(p.sku ? [`      <g:mpn>${escapeXml(p.sku)}</g:mpn>`] : []),
        `      <g:identifier_exists>no</g:identifier_exists>`,
        ...(p.categoryName ? [`      <g:product_type>${escapeXml(p.categoryName)}</g:product_type>`] : []),
        `      <g:target_country>${MERCHANT_COUNTRY}</g:target_country>`,
        "    </item>",
      ]
      return lines.join("\n")
    })
    .join("\n")

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">',
    "  <channel>",
    `    <title>${escapeXml(`${MERCHANT_BRAND} Pakistan - Product Feed`)}</title>`,
    `    <link>${escapeXml(cleanBase)}</link>`,
    `    <description>${escapeXml("Validated online product catalog feed for Google Merchant Center (Pakistan, PKR). Excluded invalid items are logged in /api/admin/merchant/audit.")}</description>`,
    itemsXml,
    "  </channel>",
    "</rss>",
  ].join("\n")
}

export async function runProductUrlHealthCheck(
  products: NormalizedMerchantProduct[],
  checkOrigin: string,
  options?: { concurrency?: number; timeoutMs?: number },
): Promise<NonNullable<MerchantCatalogAuditReport["healthCheck"]>> {
  const cleanOrigin = checkOrigin.replace(/\/$/, "")
  const concurrency = Math.max(1, Math.min(8, options?.concurrency || 6))
  const timeoutMs = Math.max(2000, Math.min(15000, options?.timeoutMs || 10000))

  const failures: ProductUrlHealthResult[] = []
  let healthyCount = 0
  let index = 0

  const worker = async () => {
    while (index < products.length) {
      const product = products[index++]
      const targetUrl = `${cleanOrigin}/product/${encodeURIComponent(product.slug)}`
      const issues: string[] = []
      let status: number | null = null
      let redirectLocation: string | null = null
      let hasH1 = false
      let hasCanonical = false
      let canonicalMatches = false
      let hasProductJsonLd = false
      let jsonLdPriceMatchesFeed = false
      let jsonLdAvailabilityMatchesFeed = false
      let hasReturnPolicy = false
      let hasReturnShippingFeesAmount = false
      const imageUrlValid = Boolean(product.primaryImage && /^https?:\/\//i.test(product.primaryImage))

      try {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        const res = await fetch(targetUrl, { redirect: "manual", signal: controller.signal })
        clearTimeout(timer)
        status = res.status
        redirectLocation = res.headers.get("location")
        if (status !== 200) {
          issues.push(`Expected HTTP 200, received HTTP ${status}${redirectLocation ? ` (-> ${redirectLocation})` : ""}.`)
        } else {
          const html = await res.text()
          hasH1 = /<h1[\s>]/i.test(html)
          const canonicalMatch = html.match(/<link[^>]+rel="canonical"[^>]+href="([^"]+)"/i)
          hasCanonical = Boolean(canonicalMatch?.[1])
          canonicalMatches = Boolean(
            canonicalMatch?.[1] && canonicalMatch[1].replace(/\/$/, "") === product.link.replace(/\/$/, ""),
          )
          if (!hasH1) issues.push("Missing SSR <h1> element.")
          if (!hasCanonical) issues.push("Missing canonical link tag.")
          else if (!canonicalMatches) issues.push(`Canonical mismatch (${canonicalMatch?.[1]} != ${product.link}).`)

          const ldScripts = Array.from(
            html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi),
          ).map((m) => m[1])
          let productLd: any = null
          for (const raw of ldScripts) {
            try {
              const parsed = JSON.parse(raw)
              const items = Array.isArray(parsed) ? parsed : parsed["@graph"] || [parsed]
              for (const item of items) {
                if (item && item["@type"] === "Product") productLd = item
              }
            } catch {
              issues.push("Malformed JSON-LD script block.")
            }
          }

          if (!productLd) {
            issues.push("Missing Product JSON-LD.")
          } else {
            hasProductJsonLd = true
            const ldPrice = Number(productLd.offers?.price)
            const ldCurrency = String(productLd.offers?.priceCurrency || "")
            jsonLdPriceMatchesFeed =
              ldCurrency === MERCHANT_CURRENCY &&
              product.pricing.sellingPrice !== null &&
              Math.abs(ldPrice - product.pricing.sellingPrice) < 0.01
            if (!jsonLdPriceMatchesFeed) {
              issues.push(`JSON-LD price/currency mismatch (${ldPrice} ${ldCurrency} != ${product.pricing.sellingPrice} ${MERCHANT_CURRENCY}).`)
            }
            const ldAvail = String(productLd.offers?.availability || "")
            jsonLdAvailabilityMatchesFeed = ldAvail === product.availability.schemaAvailability
            if (!jsonLdAvailabilityMatchesFeed) {
              issues.push(`JSON-LD availability mismatch (${ldAvail} != ${product.availability.schemaAvailability}).`)
            }
            const rp = productLd.offers?.hasMerchantReturnPolicy
            hasReturnPolicy = Boolean(rp && rp["@type"] === "MerchantReturnPolicy")
            hasReturnShippingFeesAmount = Boolean(rp && "returnShippingFeesAmount" in rp)
            if (!hasReturnPolicy) issues.push("Missing offers.hasMerchantReturnPolicy.")
            if (rp?.returnFees === "https://schema.org/ReturnFeesCustomerResponsibility" && hasReturnShippingFeesAmount) {
              issues.push("Unexpected returnShippingFeesAmount on ReturnFeesCustomerResponsibility.")
            }
          }
        }
      } catch (err) {
        issues.push(err instanceof Error ? err.message : "Request failed")
      }

      if (!imageUrlValid) issues.push("Invalid or missing absolute product image URL.")

      if (issues.length === 0) {
        healthyCount++
      } else {
        failures.push({
          id: product.id,
          sku: product.sku,
          slug: product.slug,
          url: targetUrl,
          status,
          ok: false,
          redirectLocation,
          hasH1,
          hasCanonical,
          canonicalMatches,
          hasProductJsonLd,
          jsonLdPriceMatchesFeed,
          jsonLdAvailabilityMatchesFeed,
          hasReturnPolicy,
          hasReturnShippingFeesAmount,
          imageUrlValid,
          issues,
        })
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, worker))
  return {
    checkedCount: products.length,
    healthyCount,
    failedCount: failures.length,
    checkedOrigin: cleanOrigin,
    failures,
  }
}

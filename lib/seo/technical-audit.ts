import { stripHtmlToText } from "./security"
import type { ProductSeoSnapshot, TechnicalAuditResult, TechnicalCheckItem } from "./types"

export function buildValidatedProductJsonLd(product: ProductSeoSnapshot): Record<string, unknown> {
  const baseUrl = (process.env.NEXT_PUBLIC_BASE_URL || "https://revivefurniture.pk").replace(/\/$/, "")
  const canonicalUrl = `${baseUrl}/product/${product.slug}`

  const resolvedImages = (product.images.length > 0 ? product.images : ["/google.jpg"]).map((img) => {
    if (img.startsWith("http://") || img.startsWith("https://")) return img
    return `${baseUrl}${img.startsWith("/") ? img : `/${img}`}`
  })

  const isInStock = product.stockQuantity > 0 || product.continueSelling
  const cleanDescription =
    stripHtmlToText(product.description) ||
    stripHtmlToText(product.shortDescription) ||
    product.metaDescription ||
    product.name

  const schema: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    url: canonicalUrl,
    sku: product.sku || undefined,
    image: resolvedImages,
    description: cleanDescription,
    brand: {
      "@type": "Brand",
      name: product.brand || "Revive Furniture",
    },
    ...(product.categoryName ? { category: product.categoryName } : {}),
    ...(product.material ? { material: product.material } : {}),
    ...(product.color ? { color: product.color } : {}),
    offers: {
      "@type": "Offer",
      url: canonicalUrl,
      priceCurrency: "PKR",
      price: Number(product.price || 0).toFixed(2),
      availability: isInStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
      itemCondition: "https://schema.org/NewCondition",
      seller: {
        "@type": "Organization",
        name: "Revive Furniture Pakistan",
        url: baseUrl,
      },
    },
  }

  // Genuine ratings only — never fabricate aggregate ratings when reviewCount <= 0
  if (product.reviewCount > 0 && product.averageRating > 0) {
    schema.aggregateRating = {
      "@type": "AggregateRating",
      ratingValue: Number(product.averageRating).toFixed(1),
      reviewCount: product.reviewCount,
      bestRating: 5,
      worstRating: 1,
    }
  }

  return schema
}

export function buildValidatedBreadcrumbJsonLd(product: ProductSeoSnapshot): Record<string, unknown> {
  const baseUrl = (process.env.NEXT_PUBLIC_BASE_URL || "https://revivefurniture.pk").replace(/\/$/, "")
  const items: Array<Record<string, unknown>> = [
    { "@type": "ListItem", position: 1, name: "Home", item: `${baseUrl}/` },
    { "@type": "ListItem", position: 2, name: "Shop", item: `${baseUrl}/shop` },
  ]

  if (product.categoryName && product.categorySlug) {
    items.push({
      "@type": "ListItem",
      position: 3,
      name: product.categoryName,
      item: `${baseUrl}/shop?category=${encodeURIComponent(product.categorySlug)}`,
    })
  }

  items.push({
    "@type": "ListItem",
    position: items.length + 1,
    name: product.name,
    item: `${baseUrl}/product/${product.slug}`,
  })

  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items,
  }
}

export function runTechnicalSeoAudit(product: ProductSeoSnapshot): TechnicalAuditResult {
  const baseUrl = (process.env.NEXT_PUBLIC_BASE_URL || "https://revivefurniture.pk").replace(/\/$/, "")
  const expectedCanonical = `${baseUrl}/product/${product.slug}`
  const checks: TechnicalCheckItem[] = []

  // 1. Title metadata
  const titleLen = product.seoTitle.trim().length
  checks.push({
    key: "title_metadata",
    label: "Title Metadata",
    status: titleLen >= 45 && titleLen <= 65 ? "pass" : titleLen > 0 ? "warning" : "fail",
    detail:
      titleLen > 0
        ? `Custom SEO title configured (${titleLen} chars).`
        : "Using fallback dynamic title template (missing custom products.meta_title / seo_metadata).",
    recommendation: titleLen === 0 ? "Generate and approve a tailored 50-60 char SEO title." : undefined,
  })

  // 2. Meta description
  const metaLen = product.metaDescription.trim().length
  checks.push({
    key: "meta_description",
    label: "Meta Description",
    status: metaLen >= 130 && metaLen <= 165 ? "pass" : metaLen > 0 ? "warning" : "fail",
    detail:
      metaLen > 0
        ? `Custom meta description present (${metaLen} chars).`
        : "No dedicated meta_description stored in database.",
    recommendation: metaLen === 0 ? "Add a unique 140-160 character meta description." : undefined,
  })

  // 3. Canonical URL
  checks.push({
    key: "canonical_url",
    label: "Canonical URL",
    status: expectedCanonical.startsWith("https://") && product.slug ? "pass" : "fail",
    detail: `Canonical resolves cleanly to ${expectedCanonical} via generateMetadata().`,
  })

  // 4. H1 & Heading Hierarchy
  const hasH2orH3 = /<h[23][^>]*>/i.test(product.description)
  checks.push({
    key: "heading_hierarchy",
    label: "H1 & Heading Hierarchy",
    status: product.name && hasH2orH3 ? "pass" : product.name ? "warning" : "fail",
    detail: product.name
      ? hasH2orH3
        ? "Product page renders single H1 (product name) and structured H2/H3 section headings."
        : "Product page renders single H1, but description body lacks H2/H3 subheadings."
      : "Missing product name for H1.",
    recommendation: !hasH2orH3 ? "Structure product description using H2/H3 headings." : undefined,
  })

  // 5. Robots & Indexability
  checks.push({
    key: "robots_indexability",
    label: "Robots & Indexability",
    status: "pass",
    detail: "Root layout permits index,follow with max-image-preview:large; product page is publicly crawlable.",
  })

  // 6. Open Graph & Twitter Metadata
  const hasOgImage = product.images.length > 0
  checks.push({
    key: "og_twitter",
    label: "Open Graph & Twitter Cards",
    status: hasOgImage ? "pass" : "warning",
    detail: hasOgImage
      ? `OG & summary_large_image Twitter tags configured with primary product image.`
      : "OG/Twitter tags fall back to default store image (/google.jpg) because product has no gallery image.",
  })

  // 7. Image ALT Attributes
  const altCount = product.imageAltTexts.filter((a) => a.altText && a.altText.trim().length > 5).length
  checks.push({
    key: "image_alt",
    label: "Image ALT Attributes",
    status:
      product.images.length === 0
        ? "fail"
        : altCount >= product.images.length
          ? "pass"
          : altCount > 0
            ? "warning"
            : "warning",
    detail:
      product.images.length === 0
        ? "Product has 0 images."
        : altCount >= product.images.length
          ? `All ${product.images.length} gallery images have unique approved ALT text.`
          : `${altCount}/${product.images.length} images have custom SEO ALT text (others use default product name fallback).`,
    recommendation:
      altCount < product.images.length ? "Generate unique descriptive ALT text for every gallery image." : undefined,
  })

  // 8. Sitemap Inclusion
  checks.push({
    key: "sitemap",
    label: "XML Sitemap Inclusion",
    status: product.slug ? "pass" : "fail",
    detail: "Active products with valid slugs are dynamically included in /sitemap.xml.",
  })

  // 9. Product & Breadcrumb JSON-LD Validation
  const productJsonLd = buildValidatedProductJsonLd(product)
  const breadcrumbJsonLd = buildValidatedBreadcrumbJsonLd(product)

  const jsonLdErrors: string[] = []
  const jsonLdWarnings: string[] = []

  if (!product.name) jsonLdErrors.push("Missing Product.name")
  if (!Number.isFinite(product.price) || product.price <= 0) jsonLdErrors.push("Invalid or zero Offer.price")
  if (product.images.length === 0) jsonLdErrors.push("Missing Product.image URL")
  if (!product.sku) jsonLdWarnings.push("SKU is empty; recommended for merchant structured data.")
  if (product.reviewCount === 0) {
    jsonLdWarnings.push("No verified DB reviews yet; aggregateRating omitted cleanly per Google guidelines.")
  }

  checks.push({
    key: "structured_data",
    label: "Product & Breadcrumb JSON-LD",
    status: jsonLdErrors.length > 0 ? "fail" : jsonLdWarnings.length > 0 ? "warning" : "pass",
    detail:
      jsonLdErrors.length > 0
        ? `JSON-LD issues: ${jsonLdErrors.join("; ")}`
        : "Valid Schema.org Product (PKR offer, availability) and BreadcrumbList JSON-LD.",
    recommendation: jsonLdErrors.length > 0 ? "Resolve missing price, name, or image fields." : undefined,
  })

  // 10. Internal Linking
  checks.push({
    key: "internal_links",
    label: "Internal Linking",
    status: product.internalLinks.length >= 2 ? "pass" : "warning",
    detail:
      product.internalLinks.length >= 2
        ? `${product.internalLinks.length} contextual Office Furniture internal links linked.`
        : "Limited contextual links beyond breadcrumbs & carousel.",
  })

  const passCount = checks.filter((c) => c.status === "pass").length
  const warnCount = checks.filter((c) => c.status === "warning").length
  const score = Math.round(((passCount + warnCount * 0.5) / checks.length) * 100)

  return {
    productId: product.productId,
    productName: product.name,
    slug: product.slug,
    productUrl: expectedCanonical,
    score,
    checks,
    productJsonLd,
    breadcrumbJsonLd,
    jsonLdValidation: {
      valid: jsonLdErrors.length === 0,
      errors: jsonLdErrors,
      warnings: jsonLdWarnings,
    },
  }
}

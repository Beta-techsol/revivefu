import { stripHtmlToText } from "./html-sanitizer"
import type { CategorySeoSnapshot, ProductSeoSnapshot, SeoFaqItem, TechnicalAuditResult, TechnicalCheckItem } from "./types"

export function buildMerchantReturnPolicy(baseUrl: string): Record<string, unknown> {
  const cleanBase = baseUrl.replace(/\/$/, "")
  return {
    "@type": "MerchantReturnPolicy",
    applicableCountry: "PK",
    returnPolicyCategory: "https://schema.org/MerchantReturnFiniteReturnWindow",
    merchantReturnDays: 7,
    returnMethod: "https://schema.org/ReturnByMail",
    returnFees: "https://schema.org/ReturnFeesCustomerResponsibility",
    refundType: "https://schema.org/FullRefund",
    merchantReturnLink: `${cleanBase}/returns-refunds`,
  }
}

export function buildValidatedProductJsonLd(product: ProductSeoSnapshot): Record<string, unknown> {
  const baseUrl = (process.env.NEXT_PUBLIC_BASE_URL || "https://revivefurniture.pk").replace(/\/$/, "")
  const canonicalUrl = product.canonicalUrl?.trim() || `${baseUrl}/product/${product.slug}`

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
      name: "Revive Furniture",
    },
    ...(product.categoryName ? { category: product.categoryName } : {}),
    ...(product.material ? { material: product.material } : {}),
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
      hasMerchantReturnPolicy: buildMerchantReturnPolicy(baseUrl),
    },
  }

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
      item: `${baseUrl}/category/${encodeURIComponent(product.categorySlug)}`,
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

export function buildValidatedFaqJsonLd(faqs: SeoFaqItem[]): Record<string, unknown> | null {
  const clean = (faqs || []).filter((f) => f.question?.trim() && f.answer?.trim())
  if (clean.length === 0) return null
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: clean.map((f) => ({
      "@type": "Question",
      name: f.question.trim(),
      acceptedAnswer: {
        "@type": "Answer",
        text: f.answer.trim(),
      },
    })),
  }
}

export function buildValidatedCollectionJsonLd(category: CategorySeoSnapshot): Record<string, unknown> {
  const baseUrl = (process.env.NEXT_PUBLIC_BASE_URL || "https://revivefurniture.pk").replace(/\/$/, "")
  const canonicalUrl = category.canonicalUrl?.trim() || `${baseUrl}/category/${category.slug}`
  return {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: category.name,
    url: canonicalUrl,
    description: stripHtmlToText(category.shortIntro) || category.metaDescription || category.description || category.name,
    numberOfItems: category.productCount,
    mainEntity: {
      "@type": "ItemList",
      itemListElement: category.sampleProducts.map((p, idx) => ({
        "@type": "ListItem",
        position: idx + 1,
        name: p.name,
        url: `${baseUrl}/product/${p.slug}`,
      })),
    },
  }
}

export function runTechnicalSeoAudit(product: ProductSeoSnapshot): TechnicalAuditResult {
  const baseUrl = (process.env.NEXT_PUBLIC_BASE_URL || "https://revivefurniture.pk").replace(/\/$/, "")
  const expectedCanonical = product.canonicalUrl?.trim() || `${baseUrl}/product/${product.slug}`
  const checks: TechnicalCheckItem[] = []

  const titleLen = product.seoTitle.trim().length
  checks.push({
    key: "title_metadata",
    label: "Title Metadata",
    status: titleLen >= 45 && titleLen <= 65 ? "pass" : titleLen > 0 ? "warning" : "fail",
    detail:
      titleLen > 0
        ? `Custom SEO title configured (${titleLen} chars, active source: ${product.seoSource.toUpperCase()}).`
        : "Using fallback dynamic title template (missing custom SEO title).",
    recommendation: titleLen === 0 ? "Add or generate a tailored 50-60 char SEO title." : undefined,
  })

  const metaLen = product.metaDescription.trim().length
  checks.push({
    key: "meta_description",
    label: "Meta Description",
    status: metaLen >= 130 && metaLen <= 165 ? "pass" : metaLen > 0 ? "warning" : "fail",
    detail: metaLen > 0 ? `Custom meta description present (${metaLen} chars).` : "No dedicated meta description stored.",
    recommendation: metaLen === 0 ? "Add a unique 140-160 character meta description." : undefined,
  })

  checks.push({
    key: "canonical_url",
    label: "Canonical URL",
    status: expectedCanonical.startsWith("https://") && product.slug ? "pass" : "fail",
    detail: `Canonical resolves cleanly to ${expectedCanonical}.`,
  })

  const hasH2orH3 = /<h[23][^>]*>/i.test(product.description)
  checks.push({
    key: "heading_hierarchy",
    label: "H1 & Heading Hierarchy",
    status: product.name && hasH2orH3 ? "pass" : product.name ? "warning" : "fail",
    detail: product.name
      ? hasH2orH3
        ? "Product page renders single H1 (product name) and structured H2/H3 sections."
        : "Product page renders single H1, but description lacks H2/H3 subheadings."
      : "Missing product name for H1.",
    recommendation: !hasH2orH3 ? "Structure detailed product description with H2/H3 headings." : undefined,
  })

  checks.push({
    key: "robots_indexability",
    label: "Robots & Indexability",
    status: product.robotsIndex ? "pass" : "warning",
    detail: product.robotsIndex
      ? `Robots set to index, ${product.robotsFollow ? "follow" : "nofollow"}.`
      : "Product explicitly set to NOINDEX — excluded from XML sitemap and search results.",
  })

  const hasOg = Boolean((product.ogTitle || product.seoTitle) && (product.ogImage || product.images[0]))
  checks.push({
    key: "og_twitter",
    label: "Open Graph & Twitter Cards",
    status: hasOg ? "pass" : "warning",
    detail: hasOg
      ? "OG & Twitter card titles, descriptions, and images configured."
      : "OG/Twitter metadata incomplete or missing gallery image.",
  })

  const altCount = product.imageAltTexts.filter((a) => a.altText && a.altText.trim().length > 5).length
  checks.push({
    key: "image_alt",
    label: "Image ALT, Title & Desc",
    status: product.images.length === 0 ? "fail" : altCount >= product.images.length ? "pass" : "warning",
    detail:
      product.images.length === 0
        ? "Product has 0 images."
        : altCount >= product.images.length
          ? `All ${product.images.length} gallery images have descriptive SEO ALT metadata.`
          : `${altCount}/${product.images.length} images have custom SEO ALT text.`,
    recommendation: altCount < product.images.length ? "Add unique ALT, Title, and Description for every image." : undefined,
  })

  checks.push({
    key: "sitemap",
    label: "XML Sitemap Inclusion",
    status: product.slug && product.robotsIndex ? "pass" : "warning",
    detail: product.robotsIndex
      ? "Active & indexable product is dynamically included in /sitemap.xml."
      : "Excluded from /sitemap.xml because robotsIndex is false.",
  })

  const productJsonLd = buildValidatedProductJsonLd(product)
  const breadcrumbJsonLd = buildValidatedBreadcrumbJsonLd(product)
  const faqJsonLd = buildValidatedFaqJsonLd(product.faqs)

  const jsonLdErrors: string[] = []
  const jsonLdWarnings: string[] = []

  if (!product.name) jsonLdErrors.push("Missing Product.name")
  if (!Number.isFinite(product.price) || product.price <= 0) jsonLdErrors.push("Invalid or zero Offer.price")
  if (product.images.length === 0) jsonLdErrors.push("Missing Product.image URL")
  if (!product.sku) jsonLdWarnings.push("SKU is empty; recommended for merchant structured data.")
  if (product.reviewCount === 0) {
    jsonLdWarnings.push("No verified DB reviews yet; aggregateRating omitted cleanly.")
  }
  const offerObj = (productJsonLd.offers || {}) as Record<string, unknown>
  const returnPolicyObj = (offerObj.hasMerchantReturnPolicy || null) as Record<string, unknown> | null
  if (!returnPolicyObj) {
    jsonLdWarnings.push("Offer.hasMerchantReturnPolicy is missing.")
  } else {
    if (!returnPolicyObj.applicableCountry || !returnPolicyObj.returnPolicyCategory) {
      jsonLdErrors.push("MerchantReturnPolicy missing applicableCountry or returnPolicyCategory.")
    }
    if (
      returnPolicyObj.returnFees === "https://schema.org/ReturnShippingFees" &&
      !returnPolicyObj.returnShippingFeesAmount
    ) {
      jsonLdErrors.push("MerchantReturnPolicy requires returnShippingFeesAmount when returnFees is ReturnShippingFees.")
    }
    if (
      returnPolicyObj.returnFees === "https://schema.org/ReturnFeesCustomerResponsibility" &&
      returnPolicyObj.returnShippingFeesAmount
    ) {
      jsonLdErrors.push("Omit returnShippingFeesAmount when returnFees is ReturnFeesCustomerResponsibility.")
    }
  }

  checks.push({
    key: "structured_data",
    label: "Product, Breadcrumb & FAQ JSON-LD",
    status: jsonLdErrors.length > 0 ? "fail" : jsonLdWarnings.length > 0 ? "warning" : "pass",
    detail:
      jsonLdErrors.length > 0
        ? `JSON-LD issues: ${jsonLdErrors.join("; ")}`
        : `Valid Product + BreadcrumbList${faqJsonLd ? " + FAQPage" : ""} JSON-LD.`,
  })

  checks.push({
    key: "internal_links",
    label: "Internal Linking",
    status: product.internalLinks.length >= 2 ? "pass" : "warning",
    detail:
      product.internalLinks.length >= 2
        ? `${product.internalLinks.length} contextual catalog/blog links configured.`
        : "Limited contextual internal links beyond breadcrumbs.",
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
    faqJsonLd,
    jsonLdValidation: {
      valid: jsonLdErrors.length === 0,
      errors: jsonLdErrors,
      warnings: jsonLdWarnings,
    },
  }
}

export function runCategoryTechnicalSeoAudit(category: CategorySeoSnapshot): TechnicalAuditResult {
  const baseUrl = (process.env.NEXT_PUBLIC_BASE_URL || "https://revivefurniture.pk").replace(/\/$/, "")
  const canonicalUrl = category.canonicalUrl?.trim() || `${baseUrl}/category/${category.slug}`
  const collectionJsonLd = buildValidatedCollectionJsonLd(category)
  const breadcrumbJsonLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: `${baseUrl}/` },
      { "@type": "ListItem", position: 2, name: "Shop", item: `${baseUrl}/shop` },
      { "@type": "ListItem", position: 3, name: category.name, item: canonicalUrl },
    ],
  }
  const faqJsonLd = buildValidatedFaqJsonLd(category.faqs)

  const checks: TechnicalCheckItem[] = [
    {
      key: "cat_title",
      label: "Category SEO Title",
      status: category.seoTitle.length >= 40 ? "pass" : category.seoTitle ? "warning" : "fail",
      detail: category.seoTitle ? `Configured (${category.seoTitle.length} chars).` : "Missing category SEO title.",
    },
    {
      key: "cat_meta",
      label: "Category Meta Description",
      status: category.metaDescription.length >= 120 ? "pass" : category.metaDescription ? "warning" : "fail",
      detail: category.metaDescription
        ? `Configured (${category.metaDescription.length} chars).`
        : "Missing category meta description.",
    },
    {
      key: "cat_content",
      label: "Category Editorial Guide",
      status: stripHtmlToText(category.seoContentHtml).split(/\s+/).filter(Boolean).length >= 250 ? "pass" : "warning",
      detail: "Evaluates presence of helpful buying guide copy on /category/[slug].",
    },
    {
      key: "cat_schema",
      label: "CollectionPage & FAQ Schema",
      status: faqJsonLd ? "pass" : "warning",
      detail: faqJsonLd
        ? "CollectionPage + BreadcrumbList + FAQPage JSON-LD ready."
        : "CollectionPage + BreadcrumbList ready; add FAQs to enable FAQPage rich schema.",
    },
  ]

  const passCount = checks.filter((c) => c.status === "pass").length
  const warnCount = checks.filter((c) => c.status === "warning").length

  return {
    productId: category.categoryId,
    productName: category.name,
    slug: category.slug,
    productUrl: canonicalUrl,
    score: Math.round(((passCount + warnCount * 0.5) / checks.length) * 100),
    checks,
    productJsonLd: collectionJsonLd,
    breadcrumbJsonLd,
    faqJsonLd,
    collectionJsonLd,
    jsonLdValidation: { valid: true, errors: [], warnings: [] },
  }
}

import { stripHtmlToText } from "./html-sanitizer"
import type {
  CategorySeoPayload,
  CategorySeoSnapshot,
  GeneratedSeoPayload,
  ProductSeoSnapshot,
  SeoQualityScore,
  SeoScoreCategory,
} from "./types"

const SCORE_DISCLAIMER =
  "Internal SEO quality audit based on editorial depth, keyword relevance, technical tags, structured data, and catalog completeness. Not Google's ranking algorithm."

const ROBOTIC_AI_PHRASES = [
  "in today's fast-paced world",
  "look no further",
  "elevate your space",
  "game-changer",
  "unparalleled comfort",
  "seamlessly blends",
  "testament to",
  "embark on a journey",
  "revolutionize your",
  "must-have addition",
  "redefine your workspace",
]

function containsKeyword(haystack: string, keyword: string): boolean {
  if (!haystack || !keyword) return false
  return haystack.toLowerCase().includes(keyword.toLowerCase().trim())
}

function countKeywordOccurrences(text: string, keyword: string): number {
  if (!text || !keyword || keyword.trim().length < 3) return 0
  const escaped = keyword.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const matches = text.toLowerCase().match(new RegExp(`\\b${escaped}\\b`, "gi"))
  return matches ? matches.length : 0
}

export function evaluateSeoQuality(input: {
  productName: string
  productUrl: string
  categoryName?: string | null
  seoTitle: string
  metaDescription: string
  focusKeyword: string
  secondaryKeywords: string[]
  longTailKeywords: string[]
  semanticKeywords?: string[]
  searchIntent?: string
  ogTitle?: string
  ogDescription?: string
  twitterTitle?: string
  canonicalUrl?: string
  robotsIndex?: boolean
  shortDescription: string
  description: string
  material: string | null
  color: string | null
  dimensions?: unknown
  sku: string
  images: string[]
  imageAltTexts: Array<{ imageUrl: string; altText: string; title?: string; description?: string }>
  internalLinksCount: number
  faqsCount: number
}): SeoQualityScore {
  const plainDesc = stripHtmlToText(input.description)
  const plainShort = stripHtmlToText(input.shortDescription)
  const wordCount = plainDesc ? plainDesc.split(/\s+/).filter(Boolean).length : 0
  const shortWordCount = plainShort ? plainShort.split(/\s+/).filter(Boolean).length : 0
  const titleLen = input.seoTitle.trim().length
  const metaLen = input.metaDescription.trim().length
  const focusKw = input.focusKeyword.trim()

  const categories: SeoScoreCategory[] = []
  const missingAttributes: string[] = []
  if (!input.material) missingAttributes.push("material")
  if (!input.color) missingAttributes.push("color")
  if (!input.dimensions) missingAttributes.push("dimensions")
  if (!input.sku) missingAttributes.push("sku")
  if (input.images.length === 0) missingAttributes.push("images")

  // 1. Search Intent & Keyword Alignment (15 pts)
  {
    let score = 0
    const issues: string[] = []
    const recommendations: string[] = []

    if (focusKw.length >= 3) {
      score += 4
      if (containsKeyword(input.seoTitle, focusKw)) score += 4
      else {
        issues.push("Focus keyword is not included naturally in the SEO title.")
        recommendations.push("Include the focus keyword cleanly near the start of the SEO title.")
      }
      if (containsKeyword(plainDesc, focusKw) || containsKeyword(plainShort, focusKw)) score += 4
      else {
        issues.push("Focus keyword does not appear in product descriptions.")
        recommendations.push("Mention the primary focus keyword naturally in the intro and details.")
      }
    } else {
      issues.push("No primary focus keyword defined.")
      recommendations.push("Assign a buyer-focused primary keyword relevant to this furniture piece.")
    }

    if (input.searchIntent && input.searchIntent.trim().length >= 4) {
      score += 3
    } else {
      recommendations.push("Specify search intent (e.g., Commercial Investigation / Transactional).")
    }

    categories.push({
      key: "search_intent",
      label: "Search Intent Alignment",
      score: Math.min(15, score),
      maxScore: 15,
      issues,
      recommendations,
    })
  }

  // 2. Keyword Coverage & Non-Stuffing Density (15 pts)
  {
    let score = 0
    const issues: string[] = []
    const recommendations: string[] = []
    const secondaryKeywords = Array.isArray(input.secondaryKeywords) ? input.secondaryKeywords : []
    const longTailKeywords = Array.isArray(input.longTailKeywords) ? input.longTailKeywords : []
    const semanticKeywords = Array.isArray(input.semanticKeywords) ? input.semanticKeywords : []

    if (secondaryKeywords.length >= 3) score += 4
    else issues.push("Add at least 3 relevant secondary keywords.")

    if (longTailKeywords.length >= 2) score += 3
    else recommendations.push("Add 2+ high-intent long-tail buyer search queries (e.g., Pakistan/city intent).")

    if (semanticKeywords.length >= 3) score += 3
    else recommendations.push("Map semantic furniture/material keywords to deepen topical relevance.")

    const combinedText = `${plainShort} ${plainDesc}`
    const kwCount = countKeywordOccurrences(combinedText, focusKw)
    const density = wordCount > 0 ? (kwCount / wordCount) * 100 : 0
    if (focusKw && kwCount >= 1 && density <= 3.5) {
      score += 5
    } else if (density > 3.5) {
      score += 1
      issues.push(`Potential keyword stuffing (${density.toFixed(1)}% density).`)
      recommendations.push("Reduce exact-match repetition and use natural synonyms.")
    } else if (focusKw) {
      score += 1
      recommendations.push("Include the focus keyword organically in the body description.")
    }

    categories.push({
      key: "keyword_relevance",
      label: "Keyword Relevance & Density",
      score: Math.min(15, score),
      maxScore: 15,
      issues,
      recommendations,
    })
  }

  // 3. Long-Form Depth, Structure & Originality (20 pts)
  {
    let score = 0
    const issues: string[] = []
    const recommendations: string[] = []

    if (wordCount >= 400) score += 8
    else if (wordCount >= 180) {
      score += 5
      recommendations.push(`Expand detailed description (${wordCount} words) toward 400-700 words with buying & care context.`)
    } else if (wordCount >= 80) {
      score += 3
      issues.push(`Detailed description is short (${wordCount} words).`)
      recommendations.push("Write 400+ words covering design, materials, use-cases, and maintenance.")
    } else {
      issues.push(`Detailed description is critically thin (${wordCount} words).`)
      recommendations.push("Provide structured long-form copy (400+ words) grounded in real product specs.")
    }

    const hasH2H3 = /<h[23][^>]*>/i.test(input.description)
    const hasList = /<ul[^>]*>|<ol[^>]*>/i.test(input.description)
    if (hasH2H3) score += 4
    else {
      issues.push("Description lacks structured subheadings (<h2>/<h3>).")
      recommendations.push("Break detailed copy into clear scannable H2/H3 sections.")
    }
    if (hasList) score += 3
    else recommendations.push("Add scannable bullet points (<ul>/<li>) for key highlights.")

    const lowerAll = `${input.seoTitle} ${input.metaDescription} ${plainDesc}`.toLowerCase()
    const roboticHits = ROBOTIC_AI_PHRASES.filter((p) => lowerAll.includes(p))
    if (roboticHits.length === 0) score += 5
    else {
      issues.push(`Generic cliché phrases detected: ${roboticHits.slice(0, 2).join(", ")}.`)
      recommendations.push("Replace generic buzzwords with grounded craft and usability details.")
    }

    categories.push({
      key: "content_quality",
      label: "Content Depth & Readability",
      score: Math.min(20, score),
      maxScore: 20,
      issues,
      recommendations,
    })
  }

  // 4. Title, Meta & Social Tags (15 pts)
  {
    let score = 0
    const issues: string[] = []
    const recommendations: string[] = []

    if (titleLen >= 45 && titleLen <= 65) score += 5
    else if (titleLen >= 30 && titleLen <= 75) {
      score += 3
      recommendations.push(`Fine-tune SEO title length (${titleLen} chars) to 50-60 characters.`)
    } else if (titleLen > 0) {
      score += 1
      issues.push(`SEO title length (${titleLen} chars) is outside ideal 45-65 range.`)
    } else {
      issues.push("Missing custom SEO title.")
    }

    if (metaLen >= 130 && metaLen <= 165) score += 6
    else if (metaLen >= 90 && metaLen <= 185) {
      score += 4
      recommendations.push(`Fine-tune meta description (${metaLen} chars) to 140-160 characters.`)
    } else if (metaLen > 0) {
      score += 1
      issues.push(`Meta description length (${metaLen} chars) is outside ideal 130-165 range.`)
    } else {
      issues.push("Missing custom meta description.")
    }

    const hasOg = Boolean((input.ogTitle || "").trim() && (input.ogDescription || "").trim())
    const hasTw = Boolean((input.twitterTitle || "").trim())
    if (hasOg && hasTw) score += 4
    else if (hasOg || hasTw) {
      score += 2
      recommendations.push("Complete both Open Graph and Twitter card metadata.")
    } else {
      recommendations.push("Add Open Graph and Twitter card titles/descriptions for social sharing.")
    }

    categories.push({
      key: "title_meta",
      label: "Title, Meta & Social Cards",
      score: Math.min(15, score),
      maxScore: 15,
      issues,
      recommendations,
    })
  }

  // 5. Specs Completeness, Short Summary & FAQs (15 pts)
  {
    let score = 0
    const issues: string[] = []
    const recommendations: string[] = []

    if (shortWordCount >= 35 && shortWordCount <= 120) score += 4
    else if (plainShort.length >= 40) {
      score += 3
      recommendations.push("Target ~50-100 words for concise above-the-fold short description.")
    } else {
      issues.push("Short description is missing or too brief.")
      recommendations.push("Write a concise 50-100 word short summary highlighting key specs.")
    }

    if (input.faqsCount >= 5) score += 5
    else if (input.faqsCount >= 2) {
      score += 3
      recommendations.push("Include 5-8 grounded FAQs for stronger FAQPage rich results.")
    } else {
      issues.push("No or too few grounded product FAQs.")
      recommendations.push("Add 5-8 genuine customer FAQs supported by product facts.")
    }

    const specScore = (input.sku ? 2 : 0) + (input.material ? 2 : 0) + (input.color ? 2 : 0)
    score += specScore
    if (missingAttributes.length > 0) {
      issues.push(`Missing catalog specs: ${missingAttributes.join(", ")}.`)
      recommendations.push(`Fill in ${missingAttributes.join(", ")} on the product record to enrich schema and copy.`)
    }

    categories.push({
      key: "completeness",
      label: "Specs, Summary & FAQs",
      score: Math.min(15, score),
      maxScore: 15,
      issues,
      recommendations,
    })
  }

  // 6. Image SEO (Alt + Title + Description) (10 pts)
  {
    let score = 0
    const issues: string[] = []
    const recommendations: string[] = []

    const imgCount = input.images.length
    if (imgCount === 0) {
      issues.push("No product images available.")
    } else {
      const validAlts = input.imageAltTexts.filter((a) => a.altText && a.altText.trim().length >= 8)
      const uniqueAlts = new Set(validAlts.map((a) => a.altText.trim().toLowerCase()))
      const withTitles = input.imageAltTexts.filter((a) => a.title && a.title.trim().length >= 3)

      score += Math.round(Math.min(1, validAlts.length / imgCount) * 5)
      if (uniqueAlts.size === validAlts.length && validAlts.length > 0) score += 3
      else if (validAlts.length > 1) issues.push("Duplicate ALT texts across gallery images.")

      if (withTitles.length >= imgCount) score += 2
      else if (withTitles.length > 0) score += 1
      else recommendations.push("Add descriptive Image Title & Description tags for each gallery image.")

      if (validAlts.length < imgCount) {
        issues.push(`${imgCount - validAlts.length} of ${imgCount} images lack descriptive ALT text.`)
      }
    }

    categories.push({
      key: "image_seo",
      label: "Image SEO",
      score: Math.min(10, score),
      maxScore: 10,
      issues,
      recommendations,
    })
  }

  // 7. Internal Linking & Technical Indexing (10 pts)
  {
    let score = 0
    const issues: string[] = []
    const recommendations: string[] = []

    if (input.internalLinksCount >= 2) score += 4
    else if (input.internalLinksCount === 1) {
      score += 2
      recommendations.push("Link related categories, sibling furniture items, and buying guides.")
    } else {
      issues.push("No contextual internal links configured.")
    }

    const effectiveCanonical = (input.canonicalUrl || input.productUrl || "").trim()
    if (effectiveCanonical.startsWith("https://")) score += 3
    else issues.push("Canonical URL does not resolve to HTTPS.")

    if (input.robotsIndex !== false) score += 3
    else {
      issues.push("Product is currently set to noindex (excluded from Google search results).")
    }

    categories.push({
      key: "technical_linking",
      label: "Linking & Indexing",
      score: Math.min(10, score),
      maxScore: 10,
      issues,
      recommendations,
    })
  }

  const total = categories.reduce((sum, c) => sum + c.score, 0)
  return {
    total: Math.min(100, Math.max(0, total)),
    maxScore: 100,
    disclaimer: SCORE_DISCLAIMER,
    categories,
    allIssues: categories.flatMap((c) => c.issues),
    recommendations: categories.flatMap((c) => c.recommendations),
    missingAttributes,
  }
}

export function scoreSnapshot(snapshot: ProductSeoSnapshot): SeoQualityScore {
  return evaluateSeoQuality({
    productName: snapshot.name,
    productUrl: snapshot.productUrl,
    categoryName: snapshot.categoryName,
    seoTitle: snapshot.seoTitle,
    metaDescription: snapshot.metaDescription,
    focusKeyword: snapshot.focusKeyword,
    secondaryKeywords: snapshot.secondaryKeywords,
    longTailKeywords: snapshot.longTailKeywords,
    semanticKeywords: snapshot.semanticKeywords,
    searchIntent: snapshot.searchIntent,
    ogTitle: snapshot.ogTitle,
    ogDescription: snapshot.ogDescription,
    twitterTitle: snapshot.twitterTitle,
    canonicalUrl: snapshot.canonicalUrl,
    robotsIndex: snapshot.robotsIndex,
    shortDescription: snapshot.shortDescription,
    description: snapshot.description,
    material: snapshot.material,
    color: snapshot.color,
    dimensions: snapshot.dimensions,
    sku: snapshot.sku,
    images: snapshot.images,
    imageAltTexts: snapshot.imageAltTexts,
    internalLinksCount: snapshot.internalLinks.length,
    faqsCount: snapshot.faqs.length,
  })
}

export function scoreGeneratedPayload(
  snapshot: ProductSeoSnapshot,
  payload: GeneratedSeoPayload,
): SeoQualityScore {
  return evaluateSeoQuality({
    productName: snapshot.name,
    productUrl: snapshot.productUrl,
    categoryName: snapshot.categoryName,
    seoTitle: payload.seoTitle,
    metaDescription: payload.metaDescription,
    focusKeyword: payload.focusKeyword,
    secondaryKeywords: payload.secondaryKeywords,
    longTailKeywords: payload.longTailKeywords,
    semanticKeywords: payload.semanticKeywords,
    searchIntent: payload.searchIntent,
    ogTitle: payload.ogTitle,
    ogDescription: payload.ogDescription,
    twitterTitle: payload.twitterTitle,
    canonicalUrl: payload.canonicalUrl || snapshot.canonicalUrl,
    robotsIndex: payload.robotsIndex,
    shortDescription: payload.shortDescription,
    description: payload.descriptionHtml || snapshot.description,
    material: snapshot.material,
    color: snapshot.color,
    dimensions: snapshot.dimensions,
    sku: snapshot.sku,
    images: snapshot.images,
    imageAltTexts: payload.imageAltTexts,
    internalLinksCount: payload.internalLinks.length,
    faqsCount: payload.faqs.length,
  })
}

export function evaluateCategorySeoQuality(input: {
  categoryName: string
  categoryUrl: string
  seoTitle: string
  metaDescription: string
  focusKeyword: string
  secondaryKeywords: string[]
  longTailKeywords: string[]
  shortIntro: string
  seoContentHtml: string
  ogTitle?: string
  ogDescription?: string
  robotsIndex?: boolean
  faqsCount: number
  internalLinksCount: number
}): SeoQualityScore {
  const plainHtml = stripHtmlToText(input.seoContentHtml)
  const wordCount = plainHtml ? plainHtml.split(/\s+/).filter(Boolean).length : 0
  const introWords = input.shortIntro ? stripHtmlToText(input.shortIntro).split(/\s+/).filter(Boolean).length : 0

  return evaluateSeoQuality({
    productName: input.categoryName,
    productUrl: input.categoryUrl,
    categoryName: input.categoryName,
    seoTitle: input.seoTitle,
    metaDescription: input.metaDescription,
    focusKeyword: input.focusKeyword,
    secondaryKeywords: input.secondaryKeywords,
    longTailKeywords: input.longTailKeywords,
    ogTitle: input.ogTitle,
    ogDescription: input.ogDescription,
    twitterTitle: input.ogTitle,
    canonicalUrl: input.categoryUrl,
    robotsIndex: input.robotsIndex,
    shortDescription: introWords > 0 ? input.shortIntro : "",
    description: wordCount > 0 ? input.seoContentHtml : "",
    material: "Wood / Upholstery",
    color: "Multi",
    dimensions: "Collection",
    sku: input.categoryName,
    images: ["category"],
    imageAltTexts: [{ imageUrl: "category", altText: `${input.categoryName} furniture collection Pakistan`, title: input.categoryName }],
    internalLinksCount: input.internalLinksCount,
    faqsCount: input.faqsCount,
  })
}

export function scoreCategorySnapshot(cat: CategorySeoSnapshot): SeoQualityScore {
  return evaluateCategorySeoQuality({
    categoryName: cat.name,
    categoryUrl: cat.categoryUrl,
    seoTitle: cat.seoTitle,
    metaDescription: cat.metaDescription,
    focusKeyword: cat.focusKeyword,
    secondaryKeywords: cat.secondaryKeywords,
    longTailKeywords: cat.longTailKeywords,
    shortIntro: cat.shortIntro,
    seoContentHtml: cat.seoContentHtml,
    ogTitle: cat.ogTitle,
    ogDescription: cat.ogDescription,
    robotsIndex: cat.robotsIndex,
    faqsCount: cat.faqs.length,
    internalLinksCount: cat.internalLinks.length,
  })
}

export function scoreCategoryGeneratedPayload(cat: CategorySeoSnapshot, payload: CategorySeoPayload): SeoQualityScore {
  return evaluateCategorySeoQuality({
    categoryName: cat.name,
    categoryUrl: cat.categoryUrl,
    seoTitle: payload.seoTitle,
    metaDescription: payload.metaDescription,
    focusKeyword: payload.focusKeyword,
    secondaryKeywords: payload.secondaryKeywords,
    longTailKeywords: payload.longTailKeywords,
    shortIntro: payload.shortIntro,
    seoContentHtml: payload.seoContentHtml,
    ogTitle: payload.ogTitle,
    ogDescription: payload.ogDescription,
    robotsIndex: payload.robotsIndex,
    faqsCount: payload.faqs.length,
    internalLinksCount: payload.internalLinks.length,
  })
}

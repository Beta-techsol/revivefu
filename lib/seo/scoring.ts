import { stripHtmlToText } from "./security"
import type {
  GeneratedSeoPayload,
  ProductSeoSnapshot,
  SeoQualityScore,
  SeoScoreCategory,
} from "./types"

const SCORE_DISCLAIMER =
  "Internal content & technical quality score based on editorial, relevance, and on-page criteria. This is not Google's ranking algorithm and does not guarantee search rankings."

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
  seoTitle: string
  metaDescription: string
  focusKeyword: string
  secondaryKeywords: string[]
  longTailKeywords: string[]
  shortDescription: string
  description: string
  material: string | null
  color: string | null
  sku: string
  images: string[]
  imageAltTexts: Array<{ imageUrl: string; altText: string }>
  internalLinksCount: number
  faqsCount: number
}): SeoQualityScore {
  const plainDesc = stripHtmlToText(input.description)
  const plainShort = stripHtmlToText(input.shortDescription)
  const wordCount = plainDesc ? plainDesc.split(/\s+/).filter(Boolean).length : 0
  const titleLen = input.seoTitle.trim().length
  const metaLen = input.metaDescription.trim().length
  const focusKw = input.focusKeyword.trim()

  const categories: SeoScoreCategory[] = []

  // 1. Search Intent Alignment (20 pts)
  {
    let score = 0
    const issues: string[] = []
    const recommendations: string[] = []

    if (focusKw.length >= 3) {
      score += 6
      if (containsKeyword(input.seoTitle, focusKw)) score += 6
      else {
        issues.push("Focus keyword does not appear naturally in SEO title.")
        recommendations.push("Include the primary keyword cleanly in the SEO title.")
      }
      if (containsKeyword(plainDesc, focusKw) || containsKeyword(plainShort, focusKw)) score += 5
      else {
        issues.push("Primary keyword is missing from product copy.")
        recommendations.push("Work the primary keyword naturally into the opening paragraph.")
      }
    } else {
      issues.push("No primary focus keyword defined.")
      recommendations.push("Assign a specific commercial-intent focus keyword for this office product.")
    }

    if (/\b(office|desk|chair|table|cabinet|workstation|ergonomic|executive|meeting|conference)\b/i.test(`${input.seoTitle} ${plainDesc}`)) {
      score += 3
    } else {
      issues.push("Commercial office furniture buyer intent terms are weak.")
    }

    categories.push({
      key: "search_intent",
      label: "Search Intent Alignment",
      score: Math.min(20, score),
      maxScore: 20,
      issues,
      recommendations,
    })
  }

  // 2. Product-Specific Content Quality (20 pts)
  {
    let score = 0
    const issues: string[] = []
    const recommendations: string[] = []

    if (wordCount >= 120) score += 8
    else if (wordCount >= 60) {
      score += 5
      recommendations.push("Expand product copy with practical workspace use-cases and build details.")
    } else {
      score += 1
      issues.push(`Product description is too thin (${wordCount} words).`)
      recommendations.push("Write at least 120 words explaining construction, comfort, and workspace fit.")
    }

    const hasHeadings = /<h[23][^>]*>/i.test(input.description)
    if (hasHeadings) score += 4
    else {
      issues.push("Description lacks structured subheadings (<h2>/<h3>).")
      recommendations.push("Organize product details with scannable headings.")
    }

    const lowerAll = `${input.seoTitle} ${input.metaDescription} ${plainDesc}`.toLowerCase()
    const roboticHits = ROBOTIC_AI_PHRASES.filter((p) => lowerAll.includes(p))
    if (roboticHits.length === 0) score += 4
    else {
      issues.push(`Generic AI phrasing detected: ${roboticHits.slice(0, 2).join(", ")}.`)
      recommendations.push("Replace generic buzzwords with specific product craft details.")
    }

    // Specific attribute grounding
    let groundedDetails = 0
    if (input.material && containsKeyword(plainDesc, input.material.split(" ")[0])) groundedDetails++
    if (input.color && containsKeyword(plainDesc, input.color.split(" ")[0])) groundedDetails++
    if (plainDesc.toLowerCase().includes(input.productName.toLowerCase().split(" ")[0] || "")) groundedDetails++
    score += Math.min(4, groundedDetails * 2)
    if (groundedDetails === 0) {
      issues.push("Copy does not reference actual product material, color, or model specifics.")
    }

    categories.push({
      key: "content_quality",
      label: "Product-Specific Content Quality",
      score: Math.min(20, score),
      maxScore: 20,
      issues,
      recommendations,
    })
  }

  // 3. Title & Meta Quality (15 pts)
  {
    let score = 0
    const issues: string[] = []
    const recommendations: string[] = []

    if (titleLen >= 45 && titleLen <= 65) score += 7
    else if (titleLen >= 30 && titleLen <= 75) {
      score += 4
      recommendations.push(`Adjust SEO title length (${titleLen} chars) closer to 50-60 characters.`)
    } else if (titleLen > 0) {
      score += 2
      issues.push(`SEO title length is suboptimal (${titleLen} characters).`)
      recommendations.push("Target 50-60 characters for clear search snippet rendering.")
    } else {
      issues.push("Missing custom SEO title.")
      recommendations.push("Add a concise, product-specific SEO title.")
    }

    if (metaLen >= 130 && metaLen <= 165) score += 8
    else if (metaLen >= 90 && metaLen <= 185) {
      score += 5
      recommendations.push(`Refine meta description length (${metaLen} chars) toward 140-160 characters.`)
    } else if (metaLen > 0) {
      score += 2
      issues.push(`Meta description length (${metaLen} chars) is outside ideal 140-160 range.`)
    } else {
      issues.push("Missing custom meta description.")
      recommendations.push("Write a unique 140-160 character meta description highlighting customer value.")
    }

    categories.push({
      key: "title_meta",
      label: "Title & Meta Quality",
      score: Math.min(15, score),
      maxScore: 15,
      issues,
      recommendations,
    })
  }

  // 4. Keyword Relevance & Natural Density (15 pts)
  {
    let score = 0
    const issues: string[] = []
    const recommendations: string[] = []

    if (input.secondaryKeywords.length >= 3) score += 5
    else {
      issues.push("Few secondary keywords mapped for semantic coverage.")
    }

    if (input.longTailKeywords.length >= 2) score += 4
    else {
      recommendations.push("Identify 2+ high-intent long-tail buyer queries.")
    }

    const combinedText = `${plainShort} ${plainDesc}`
    const kwCount = countKeywordOccurrences(combinedText, focusKw)
    const density = wordCount > 0 ? (kwCount / wordCount) * 100 : 0
    if (focusKw && kwCount >= 1 && density <= 3.5) {
      score += 6
    } else if (density > 3.5) {
      score += 1
      issues.push(`Potential keyword stuffing detected (${density.toFixed(1)}% density).`)
      recommendations.push("Reduce exact-match repetition and use natural synonyms.")
    } else if (focusKw) {
      score += 2
      recommendations.push("Mention the focus keyword naturally at least once in product text.")
    }

    categories.push({
      key: "keyword_relevance",
      label: "Keyword Relevance",
      score: Math.min(15, score),
      maxScore: 15,
      issues,
      recommendations,
    })
  }

  // 5. Content Completeness (10 pts)
  {
    let score = 0
    const issues: string[] = []
    const recommendations: string[] = []

    if (plainShort.length >= 40) score += 4
    else {
      issues.push("Short description is missing or too brief.")
      recommendations.push("Add a clear 1-2 sentence short summary for quick scanning.")
    }

    if (input.faqsCount >= 2) score += 3
    else {
      recommendations.push("Include fact-based product FAQs when supported by product specifications.")
    }

    if (input.sku && (input.material || input.color)) score += 3
    else {
      issues.push("Some product attributes (material/color/SKU) are missing in database.")
    }

    categories.push({
      key: "completeness",
      label: "Content Completeness",
      score: Math.min(10, score),
      maxScore: 10,
      issues,
      recommendations,
    })
  }

  // 6. Image SEO (10 pts)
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
      const coverageRatio = Math.min(1, validAlts.length / imgCount)
      score += Math.round(coverageRatio * 6)

      if (validAlts.length < imgCount) {
        issues.push(`${imgCount - validAlts.length} of ${imgCount} images lack descriptive ALT text.`)
        recommendations.push("Write unique descriptive ALT text for every product image.")
      }
      if (uniqueAlts.size === validAlts.length && validAlts.length > 0) {
        score += 4
      } else if (validAlts.length > 1) {
        issues.push("Duplicate ALT texts detected across product gallery images.")
      } else if (validAlts.length === 1) {
        score += 3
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

  // 7. Internal Linking & Technical Checks (10 pts)
  {
    let score = 0
    const issues: string[] = []
    const recommendations: string[] = []

    if (input.internalLinksCount >= 2) score += 5
    else if (input.internalLinksCount === 1) {
      score += 3
      recommendations.push("Add relevant Office Furniture category, sibling product, and guide links.")
    } else {
      issues.push("No structured internal links mapped for this product.")
      recommendations.push("Suggest 2-4 relevant Office Furniture internal links.")
    }

    if (input.productUrl.startsWith("https://")) score += 3
    if (input.metaDescription.trim().length > 0 && input.seoTitle.trim().length > 0) score += 2

    categories.push({
      key: "technical_linking",
      label: "Internal Linking & Technical",
      score: Math.min(10, score),
      maxScore: 10,
      issues,
      recommendations,
    })
  }

  const total = categories.reduce((sum, c) => sum + c.score, 0)
  const allIssues = categories.flatMap((c) => c.issues)
  const recommendations = categories.flatMap((c) => c.recommendations)

  return {
    total: Math.min(100, Math.max(0, total)),
    maxScore: 100,
    disclaimer: SCORE_DISCLAIMER,
    categories,
    allIssues,
    recommendations,
  }
}

export function scoreSnapshot(snapshot: ProductSeoSnapshot): SeoQualityScore {
  return evaluateSeoQuality({
    productName: snapshot.name,
    productUrl: snapshot.productUrl,
    seoTitle: snapshot.seoTitle,
    metaDescription: snapshot.metaDescription,
    focusKeyword: snapshot.focusKeyword,
    secondaryKeywords: snapshot.secondaryKeywords,
    longTailKeywords: snapshot.longTailKeywords,
    shortDescription: snapshot.shortDescription,
    description: snapshot.description,
    material: snapshot.material,
    color: snapshot.color,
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
    seoTitle: payload.seoTitle,
    metaDescription: payload.metaDescription,
    focusKeyword: payload.focusKeyword,
    secondaryKeywords: payload.secondaryKeywords,
    longTailKeywords: payload.longTailKeywords,
    shortDescription: payload.shortDescription,
    description: payload.descriptionHtml || snapshot.description,
    material: snapshot.material,
    color: snapshot.color,
    sku: snapshot.sku,
    images: snapshot.images,
    imageAltTexts: payload.imageAltTexts,
    internalLinksCount: payload.internalLinks.length,
    faqsCount: payload.faqs.length,
  })
}

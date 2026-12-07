import type { SeoFaqItem, SeoImageAltText, SeoInternalLinkSuggestion, SeoSource } from "./types"

function parseJsonValue<T>(val: unknown, fallback: T): T {
  if (val === null || val === undefined) return fallback
  if (typeof val === "object") return val as T
  if (typeof val === "string") {
    const trimmed = val.trim()
    if (!trimmed) return fallback
    try {
      return JSON.parse(trimmed) as T
    } catch {
      return fallback
    }
  }
  return fallback
}

export function parseStringArray(val: unknown): string[] {
  if (Array.isArray(val)) {
    return val.map((item) => String(item || "").trim()).filter(Boolean)
  }
  if (typeof val === "string") {
    const trimmed = val.trim()
    if (!trimmed) return []
    if (trimmed.startsWith("[")) {
      const parsed = parseJsonValue<unknown[]>(trimmed, [])
      return Array.isArray(parsed) ? parsed.map((i) => String(i || "").trim()).filter(Boolean) : []
    }
    return trimmed
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  }
  return []
}

export function parseImageAltTexts(val: unknown): SeoImageAltText[] {
  const arr = parseJsonValue<unknown[]>(val, [])
  if (!Array.isArray(arr)) return []
  return arr
    .map((item: any) => {
      if (!item || typeof item !== "object") return null
      const imageUrl = typeof item.imageUrl === "string" ? item.imageUrl.trim() : ""
      const altText = typeof item.altText === "string" ? item.altText.trim() : ""
      const title = typeof item.title === "string" ? item.title.trim() : ""
      const description = typeof item.description === "string" ? item.description.trim() : ""
      if (!imageUrl && !altText) return null
      return {
        imageUrl,
        altText,
        ...(title ? { title } : {}),
        ...(description ? { description } : {}),
      }
    })
    .filter((item): item is SeoImageAltText => item !== null)
}

export function parseFaqs(val: unknown): SeoFaqItem[] {
  const arr = parseJsonValue<unknown[]>(val, [])
  if (!Array.isArray(arr)) return []
  return arr
    .map((item: any) => {
      if (!item || typeof item !== "object") return null
      const question = typeof item.question === "string" ? item.question.trim() : ""
      const answer = typeof item.answer === "string" ? item.answer.trim() : ""
      if (!question || !answer) return null
      return { question, answer }
    })
    .filter((item): item is SeoFaqItem => item !== null)
}

export function parseInternalLinks(val: unknown): SeoInternalLinkSuggestion[] {
  const arr = parseJsonValue<unknown[]>(val, [])
  if (!Array.isArray(arr)) return []
  return arr
    .map((item: any) => {
      if (!item || typeof item !== "object") return null
      const targetUrl = typeof item.targetUrl === "string" ? item.targetUrl.trim() : typeof item.target_url === "string" ? item.target_url.trim() : ""
      const anchorText = typeof item.anchorText === "string" ? item.anchorText.trim() : typeof item.anchor_text === "string" ? item.anchor_text.trim() : ""
      const targetTitle = typeof item.targetTitle === "string" ? item.targetTitle.trim() : typeof item.target_title === "string" ? item.target_title.trim() : ""
      const rawType = String(item.targetType || item.target_type || "product").toLowerCase()
      const targetType: "category" | "product" | "blog" =
        rawType === "category" || rawType === "blog" ? rawType : "product"
      const targetId = String(item.targetId || item.target_id || "")
      const relevanceReason = String(item.relevanceReason || item.relevance_reason || "")
      if (!targetUrl || !anchorText) return null
      return {
        targetType,
        targetId,
        targetTitle: targetTitle || anchorText,
        targetUrl,
        anchorText,
        relevanceReason,
      }
    })
    .filter((item): item is SeoInternalLinkSuggestion => item !== null)
}

export function sanitizeSlugInput(raw: string): string {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
}

export function normalizeSeoSource(val: unknown): SeoSource {
  return String(val || "").toLowerCase() === "ai" ? "ai" : "manual"
}

function nonEmpty(val: unknown): string {
  return typeof val === "string" ? val.trim() : ""
}

export interface ResolvedProductSeo {
  seoSource: SeoSource
  hasAiSeo: boolean
  seoTitle: string
  metaDescription: string
  focusKeyword: string
  secondaryKeywords: string[]
  longTailKeywords: string[]
  semanticKeywords: string[]
  searchIntent: string
  canonicalUrl: string
  ogTitle: string
  ogDescription: string
  ogImage: string
  twitterTitle: string
  twitterDescription: string
  twitterImage: string
  robotsIndex: boolean
  robotsFollow: boolean
  shortDescription: string
  description: string
  imageAltTexts: SeoImageAltText[]
  faqs: SeoFaqItem[]
  relatedSearchTerms: string[]
  internalLinks: SeoInternalLinkSuggestion[]
}

export function resolveActiveProductSeo(
  productRow: any,
  aiMetaRow?: any | null,
  approvedAiLinks: any[] = [],
): ResolvedProductSeo {
  const source = normalizeSeoSource(productRow?.seo_source)
  const hasAiSeo = Boolean(
    aiMetaRow &&
      (nonEmpty(aiMetaRow.seo_title || aiMetaRow.seoTitle) ||
        nonEmpty(aiMetaRow.meta_description || aiMetaRow.metaDescription) ||
        nonEmpty(aiMetaRow.optimized_description || aiMetaRow.optimizedDescription)),
  )

  const manualTitle = nonEmpty(productRow?.meta_title)
  const manualMeta = nonEmpty(productRow?.meta_description)
  const manualFocus = nonEmpty(productRow?.focus_keyword)
  const manualSecondary = parseStringArray(productRow?.secondary_keywords)
  const manualLongTail = parseStringArray(productRow?.long_tail_keywords)
  const manualSemantic = parseStringArray(productRow?.semantic_keywords)
  const manualIntent = nonEmpty(productRow?.search_intent)
  const manualCanonical = nonEmpty(productRow?.canonical_url)
  const manualOgTitle = nonEmpty(productRow?.og_title)
  const manualOgDesc = nonEmpty(productRow?.og_description)
  const manualOgImg = nonEmpty(productRow?.og_image)
  const manualTwTitle = nonEmpty(productRow?.twitter_title)
  const manualTwDesc = nonEmpty(productRow?.twitter_description)
  const manualTwImg = nonEmpty(productRow?.twitter_image)
  const manualRobotsIndex = productRow?.robots_index !== false
  const manualRobotsFollow = productRow?.robots_follow !== false
  const manualShort = nonEmpty(productRow?.short_description)
  const manualDesc = nonEmpty(productRow?.description)
  const manualAlts = parseImageAltTexts(productRow?.image_alt_texts)
  const manualFaqs = parseFaqs(productRow?.faqs)
  const manualRelated = parseStringArray(productRow?.related_search_terms)
  const manualLinks = parseInternalLinks(productRow?.internal_links)

  if (source === "ai" && hasAiSeo && aiMetaRow) {
    const aiTitle = nonEmpty(aiMetaRow.seo_title || aiMetaRow.seoTitle)
    const aiMeta = nonEmpty(aiMetaRow.meta_description || aiMetaRow.metaDescription)
    const aiFocus = nonEmpty(aiMetaRow.focus_keyword || aiMetaRow.focusKeyword)
    const aiSecondary = parseStringArray(aiMetaRow.secondary_keywords ?? aiMetaRow.secondaryKeywords)
    const aiLongTail = parseStringArray(aiMetaRow.long_tail_keywords ?? aiMetaRow.longTailKeywords)
    const aiSemantic = parseStringArray(aiMetaRow.semantic_keywords ?? aiMetaRow.semanticKeywords)
    const aiIntent = nonEmpty(aiMetaRow.search_intent || aiMetaRow.searchIntent)
    const aiCanonical = nonEmpty(aiMetaRow.canonical_url || aiMetaRow.canonicalUrl)
    const aiOgTitle = nonEmpty(aiMetaRow.og_title || aiMetaRow.ogTitle)
    const aiOgDesc = nonEmpty(aiMetaRow.og_description || aiMetaRow.ogDescription)
    const aiOgImg = nonEmpty(aiMetaRow.og_image || aiMetaRow.ogImage)
    const aiTwTitle = nonEmpty(aiMetaRow.twitter_title || aiMetaRow.twitterTitle)
    const aiTwDesc = nonEmpty(aiMetaRow.twitter_description || aiMetaRow.twitterDescription)
    const aiTwImg = nonEmpty(aiMetaRow.twitter_image || aiMetaRow.twitterImage)
    const aiRobotsIndex =
      aiMetaRow.robots_index !== undefined
        ? aiMetaRow.robots_index !== false
        : aiMetaRow.robotsIndex !== undefined
          ? aiMetaRow.robotsIndex !== false
          : manualRobotsIndex
    const aiRobotsFollow =
      aiMetaRow.robots_follow !== undefined
        ? aiMetaRow.robots_follow !== false
        : aiMetaRow.robotsFollow !== undefined
          ? aiMetaRow.robotsFollow !== false
          : manualRobotsFollow
    const aiShort = nonEmpty(aiMetaRow.short_description || aiMetaRow.shortDescription)
    const aiDesc = nonEmpty(aiMetaRow.optimized_description || aiMetaRow.optimizedDescription)
    const aiAlts = parseImageAltTexts(aiMetaRow.image_alt_texts ?? aiMetaRow.imageAltTexts)
    const aiFaqs = parseFaqs(aiMetaRow.faqs)
    const aiRelated = parseStringArray(aiMetaRow.related_search_terms ?? aiMetaRow.relatedSearchTerms)
    const aiLinks = parseInternalLinks(approvedAiLinks)

    return {
      seoSource: "ai",
      hasAiSeo: true,
      seoTitle: aiTitle || manualTitle,
      metaDescription: aiMeta || manualMeta,
      focusKeyword: aiFocus || manualFocus,
      secondaryKeywords: aiSecondary.length > 0 ? aiSecondary : manualSecondary,
      longTailKeywords: aiLongTail.length > 0 ? aiLongTail : manualLongTail,
      semanticKeywords: aiSemantic.length > 0 ? aiSemantic : manualSemantic,
      searchIntent: aiIntent || manualIntent,
      canonicalUrl: aiCanonical || manualCanonical,
      ogTitle: aiOgTitle || manualOgTitle || aiTitle || manualTitle,
      ogDescription: aiOgDesc || manualOgDesc || aiMeta || manualMeta,
      ogImage: aiOgImg || manualOgImg,
      twitterTitle: aiTwTitle || manualTwTitle || aiOgTitle || aiTitle || manualTitle,
      twitterDescription: aiTwDesc || manualTwDesc || aiOgDesc || aiMeta || manualMeta,
      twitterImage: aiTwImg || manualTwImg || aiOgImg || manualOgImg,
      robotsIndex: aiRobotsIndex,
      robotsFollow: aiRobotsFollow,
      shortDescription: aiShort || manualShort,
      description: aiDesc || manualDesc,
      imageAltTexts: aiAlts.length > 0 ? aiAlts : manualAlts,
      faqs: aiFaqs.length > 0 ? aiFaqs : manualFaqs,
      relatedSearchTerms: aiRelated.length > 0 ? aiRelated : manualRelated,
      internalLinks: aiLinks.length > 0 ? aiLinks : manualLinks,
    }
  }

  return {
    seoSource: source,
    hasAiSeo,
    seoTitle: manualTitle,
    metaDescription: manualMeta,
    focusKeyword: manualFocus,
    secondaryKeywords: manualSecondary,
    longTailKeywords: manualLongTail,
    semanticKeywords: manualSemantic,
    searchIntent: manualIntent,
    canonicalUrl: manualCanonical,
    ogTitle: manualOgTitle || manualTitle,
    ogDescription: manualOgDesc || manualMeta,
    ogImage: manualOgImg,
    twitterTitle: manualTwTitle || manualOgTitle || manualTitle,
    twitterDescription: manualTwDesc || manualOgDesc || manualMeta,
    twitterImage: manualTwImg || manualOgImg,
    robotsIndex: manualRobotsIndex,
    robotsFollow: manualRobotsFollow,
    shortDescription: manualShort,
    description: manualDesc,
    imageAltTexts: manualAlts,
    faqs: manualFaqs,
    relatedSearchTerms: manualRelated,
    internalLinks: manualLinks,
  }
}

export interface ResolvedCategorySeo {
  seoSource: SeoSource
  hasAiSeo: boolean
  seoTitle: string
  metaDescription: string
  focusKeyword: string
  secondaryKeywords: string[]
  longTailKeywords: string[]
  semanticKeywords: string[]
  searchIntent: string
  shortIntro: string
  seoContentHtml: string
  faqs: SeoFaqItem[]
  relatedSearchTerms: string[]
  canonicalUrl: string
  ogTitle: string
  ogDescription: string
  ogImage: string
  twitterTitle: string
  twitterDescription: string
  twitterImage: string
  robotsIndex: boolean
  robotsFollow: boolean
  internalLinks: SeoInternalLinkSuggestion[]
}

export function resolveActiveCategorySeo(
  categoryRow: any,
  aiCategoryRow?: any | null,
): ResolvedCategorySeo {
  const source = normalizeSeoSource(categoryRow?.seo_source)
  const hasAiSeo = Boolean(
    aiCategoryRow &&
      (nonEmpty(aiCategoryRow.seo_title || aiCategoryRow.seoTitle) ||
        nonEmpty(aiCategoryRow.meta_description || aiCategoryRow.metaDescription) ||
        nonEmpty(aiCategoryRow.seo_content_html || aiCategoryRow.seoContentHtml)),
  )

  const manualTitle = nonEmpty(categoryRow?.seo_title)
  const manualMeta = nonEmpty(categoryRow?.meta_description)
  const manualFocus = nonEmpty(categoryRow?.focus_keyword)
  const manualSecondary = parseStringArray(categoryRow?.secondary_keywords)
  const manualLongTail = parseStringArray(categoryRow?.long_tail_keywords)
  const manualSemantic = parseStringArray(categoryRow?.semantic_keywords)
  const manualIntent = nonEmpty(categoryRow?.search_intent)
  const manualIntro = nonEmpty(categoryRow?.short_intro) || nonEmpty(categoryRow?.description)
  const manualHtml = nonEmpty(categoryRow?.seo_content_html)
  const manualFaqs = parseFaqs(categoryRow?.faqs)
  const manualRelated = parseStringArray(categoryRow?.related_search_terms)
  const manualCanonical = nonEmpty(categoryRow?.canonical_url)
  const manualOgTitle = nonEmpty(categoryRow?.og_title)
  const manualOgDesc = nonEmpty(categoryRow?.og_description)
  const manualOgImg = nonEmpty(categoryRow?.og_image)
  const manualTwTitle = nonEmpty(categoryRow?.twitter_title)
  const manualTwDesc = nonEmpty(categoryRow?.twitter_description)
  const manualTwImg = nonEmpty(categoryRow?.twitter_image)
  const manualRobotsIndex = categoryRow?.robots_index !== false
  const manualRobotsFollow = categoryRow?.robots_follow !== false
  const manualLinks = parseInternalLinks(categoryRow?.internal_links)

  if (source === "ai" && hasAiSeo && aiCategoryRow) {
    const aiTitle = nonEmpty(aiCategoryRow.seo_title || aiCategoryRow.seoTitle)
    const aiMeta = nonEmpty(aiCategoryRow.meta_description || aiCategoryRow.metaDescription)
    const aiFocus = nonEmpty(aiCategoryRow.focus_keyword || aiCategoryRow.focusKeyword)
    const aiSecondary = parseStringArray(aiCategoryRow.secondary_keywords ?? aiCategoryRow.secondaryKeywords)
    const aiLongTail = parseStringArray(aiCategoryRow.long_tail_keywords ?? aiCategoryRow.longTailKeywords)
    const aiSemantic = parseStringArray(aiCategoryRow.semantic_keywords ?? aiCategoryRow.semanticKeywords)
    const aiIntent = nonEmpty(aiCategoryRow.search_intent || aiCategoryRow.searchIntent)
    const aiIntro = nonEmpty(aiCategoryRow.short_intro || aiCategoryRow.shortIntro)
    const aiHtml = nonEmpty(aiCategoryRow.seo_content_html || aiCategoryRow.seoContentHtml)
    const aiFaqs = parseFaqs(aiCategoryRow.faqs)
    const aiRelated = parseStringArray(aiCategoryRow.related_search_terms ?? aiCategoryRow.relatedSearchTerms)
    const aiCanonical = nonEmpty(aiCategoryRow.canonical_url || aiCategoryRow.canonicalUrl)
    const aiOgTitle = nonEmpty(aiCategoryRow.og_title || aiCategoryRow.ogTitle)
    const aiOgDesc = nonEmpty(aiCategoryRow.og_description || aiCategoryRow.ogDescription)
    const aiOgImg = nonEmpty(aiCategoryRow.og_image || aiCategoryRow.ogImage)
    const aiTwTitle = nonEmpty(aiCategoryRow.twitter_title || aiCategoryRow.twitterTitle)
    const aiTwDesc = nonEmpty(aiCategoryRow.twitter_description || aiCategoryRow.twitterDescription)
    const aiTwImg = nonEmpty(aiCategoryRow.twitter_image || aiCategoryRow.twitterImage)
    const aiRobotsIndex =
      aiCategoryRow.robots_index !== undefined
        ? aiCategoryRow.robots_index !== false
        : aiCategoryRow.robotsIndex !== undefined
          ? aiCategoryRow.robotsIndex !== false
          : manualRobotsIndex
    const aiRobotsFollow =
      aiCategoryRow.robots_follow !== undefined
        ? aiCategoryRow.robots_follow !== false
        : aiCategoryRow.robotsFollow !== undefined
          ? aiCategoryRow.robotsFollow !== false
          : manualRobotsFollow
    const aiLinks = parseInternalLinks(aiCategoryRow.internal_links ?? aiCategoryRow.internalLinks)

    return {
      seoSource: "ai",
      hasAiSeo: true,
      seoTitle: aiTitle || manualTitle,
      metaDescription: aiMeta || manualMeta,
      focusKeyword: aiFocus || manualFocus,
      secondaryKeywords: aiSecondary.length > 0 ? aiSecondary : manualSecondary,
      longTailKeywords: aiLongTail.length > 0 ? aiLongTail : manualLongTail,
      semanticKeywords: aiSemantic.length > 0 ? aiSemantic : manualSemantic,
      searchIntent: aiIntent || manualIntent,
      shortIntro: aiIntro || manualIntro,
      seoContentHtml: aiHtml || manualHtml,
      faqs: aiFaqs.length > 0 ? aiFaqs : manualFaqs,
      relatedSearchTerms: aiRelated.length > 0 ? aiRelated : manualRelated,
      canonicalUrl: aiCanonical || manualCanonical,
      ogTitle: aiOgTitle || manualOgTitle || aiTitle || manualTitle,
      ogDescription: aiOgDesc || manualOgDesc || aiMeta || manualMeta,
      ogImage: aiOgImg || manualOgImg,
      twitterTitle: aiTwTitle || manualTwTitle || aiOgTitle || aiTitle || manualTitle,
      twitterDescription: aiTwDesc || manualTwDesc || aiOgDesc || aiMeta || manualMeta,
      twitterImage: aiTwImg || manualTwImg || aiOgImg || manualOgImg,
      robotsIndex: aiRobotsIndex,
      robotsFollow: aiRobotsFollow,
      internalLinks: aiLinks.length > 0 ? aiLinks : manualLinks,
    }
  }

  return {
    seoSource: source,
    hasAiSeo,
    seoTitle: manualTitle,
    metaDescription: manualMeta,
    focusKeyword: manualFocus,
    secondaryKeywords: manualSecondary,
    longTailKeywords: manualLongTail,
    semanticKeywords: manualSemantic,
    searchIntent: manualIntent,
    shortIntro: manualIntro,
    seoContentHtml: manualHtml,
    faqs: manualFaqs,
    relatedSearchTerms: manualRelated,
    canonicalUrl: manualCanonical,
    ogTitle: manualOgTitle || manualTitle,
    ogDescription: manualOgDesc || manualMeta,
    ogImage: manualOgImg,
    twitterTitle: manualTwTitle || manualOgTitle || manualTitle,
    twitterDescription: manualTwDesc || manualOgDesc || manualMeta,
    twitterImage: manualTwImg || manualOgImg,
    robotsIndex: manualRobotsIndex,
    robotsFollow: manualRobotsFollow,
    internalLinks: manualLinks,
  }
}

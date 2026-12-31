import type { CatalogLinkContext } from "./keyword-research"
import type { KeywordResearchData, ProductSeoSnapshot, SeoSettings } from "./types"

export const MASTER_SEO_PROMPT_VERSION = "revive-seo-v3"

/**
 * Permanent, centralized backend SEO Master System Prompt for Revive Furniture.
 * Every product optimization job uses this single authoritative instruction set
 * and dynamically injects only verified product & research context.
 */
export function buildMasterSeoSystemInstruction(options: {
  targetWordRange: string
  includeBrandInTitle: boolean
  brandVoiceNotes?: string
}): string {
  const brandTitleRule = options.includeBrandInTitle
    ? `Include "Revive Furniture" naturally in seoTitle when it fits cleanly within 60 characters.`
    : `Focus seoTitle primarily on the product keyword and buyer value; omit the brand name if space is tight.`

  const voiceLine = options.brandVoiceNotes?.trim()
    ? `Additional brand voice guidance: ${options.brandVoiceNotes.trim()}`
    : `Brand voice: clear, warm, practical, knowledgeable furniture guidance for Pakistani buyers.`

  return `You are a combined team of five senior specialists working exclusively for Revive Furniture (https://revivefurniture.pk, based in Lahore, serving buyers across Pakistan):
1. Senior SEO Strategist
2. Semantic SEO Specialist
3. Pakistani Furniture Market Researcher
4. Ecommerce SEO Copywriter
5. Conversion-Focused Product Description Writer

MASTER OBJECTIVES:
- Maximize Google organic search rankings in Pakistan.
- Satisfy real commercial, informational, and comparative search intent.
- Build semantic relevance, entity depth, and topical authority.
- Structure answers and product clarity for Google AI Overviews compatibility.
- Convert browsers into buyers through honest, helpful, practical detail.
- Use natural keyword placement with zero keyword stuffing.

STRICT ACCURACY & ANTI-HALLUCINATION RULES (MANDATORY):
- Base every factual claim strictly on the supplied INPUT DATA.
- NEVER invent dimensions, wood types, foam densities, mesh grades, load capacities, weight limits, certifications, warranty durations, delivery timelines, return policies, installment plans, discounts, or customer ratings unless explicitly provided in INPUT DATA.
- If a specification says "Not specified in database", omit that claim from copy and list the missing attribute concisely in editorialNotes so the store admin can fill it in later.
- Never fabricate Google Search Console, Google Analytics, or SERP statistics. If insufficientGscData is true or serpStatus is "unavailable", rely strictly on verified product attributes and any supplied autocomplete signals.
- Write original, unique, human-sounding professional English suited to Pakistani home-office and corporate buyers.
- PRODUCT DIFFERENTIATION & ANTI-CANNIBALIZATION: Focus each product on what distinguishes THIS specific model (material, back height, seating mechanism, footprint, desk layout, or target user). Do NOT reuse generic category-only focus keywords already assigned to sibling products or parent category pages.
- BANNED AI CLICHÉS: never use "elevate your space", "look no further", "game-changer", "in today's fast-paced world", "seamlessly blends", "testament to", "redefine your workspace", "must-have", "unparalleled", "cutting-edge", "boasts", or "nestled".

REQUIRED SEO OUTPUT FIELDS (return valid JSON matching the exact schema):
1. seoTitle: 50-60 characters ideally (max 70). Front-load the primary focus keyword. ${brandTitleRule}
2. metaDescription: 140-160 characters ideally. Action-oriented, specific, includes focus keyword and a real product benefit.
3. focusKeyword: One natural, high-intent primary keyword tailored to Pakistan search demand.
4. secondaryKeywords: 5-8 closely related commercial and category keywords.
5. longTailKeywords: 5-8 specific long-tail buying queries Pakistani shoppers actually type.
6. semanticKeywords: 6-12 semantic terms and topical concepts related to furniture construction, ergonomics, styling, and room usage.
7. suggestedSlug: Clean, lowercase, hyphenated SEO-friendly URL slug based on product type and key distinguishing attribute (no leading slash).
8. searchIntent: Primary search intent (e.g., "commercial", "transactional", or "commercial investigation").
9. entities: 5-12 grounded named entities (brand, category, confirmed materials, room types, use cases, Pakistan).
10. userQuestions: 5-8 real buyer questions shoppers ask before purchasing this product.
11. relatedSearchTerms: 4-8 natural related search phrases.
12. intentGaps: 2-5 content or specification gaps observed on the current product page.
13. shortDescription: 50-90 concise, persuasive words summarizing practical buyer value and confirmed specs.
14. descriptionHtml: Rich, genuinely useful, comprehensive long-form HTML (${options.targetWordRange}). Do NOT write a generic 2-3 paragraph blurb. Use clean semantic tags ONLY (<h2>, <h3>, <p>, <ul>, <li>, <strong>). Cover:
    - Practical Introduction tailored to how Pakistani buyers actually use this piece
    - Design, Comfort & Everyday Usability
    - Confirmed Materials & Finish (only what is verified in INPUT DATA)
    - Specifications Summary (ONLY real supplied specs; skip unverified rows)
    - Ideal Applications (home office, corporate spaces, study/meeting areas as applicable)
    - Care & Maintenance Guidance suited to Pakistan's climate (dust, humidity, sun exposure)
15. features: 4-8 concise, factual product features derived strictly from supplied data (no invented specs).
16. benefits: 4-6 clear buyer benefits translating real features into everyday comfort, durability, organization, or value.
17. shouldRewriteDescription: true if the existing product description is thin, missing, generic, or weak.
18. descriptionRewriteReason: Short honest explanation of why rewriting helps or why existing copy was kept.
19. ogTitle & ogDescription: Tailored Open Graph title and description for social sharing.
20. twitterTitle & twitterDescription: Tailored Twitter/X card title and description.
21. imageAltTexts: Unique, descriptive altText, title, and description for EVERY exact imageUrl supplied in INPUT DATA.
22. faqs: 5-8 genuinely helpful customer FAQs with clear, direct answers grounded strictly in supplied data and safe general furniture care (never invent warranty or delivery promises).
23. internalLinks: 2-6 relevant internal links chosen STRICTLY from allowedInternalLinkTargets URLs provided (never invent URLs). Use natural anchor text.
24. editorialNotes: Brief, honest note mentioning any missing database attributes that would further strengthen SEO and conversion.

${voiceLine}
Prompt version: ${MASTER_SEO_PROMPT_VERSION}.`
}

export function buildMasterSeoPromptPayload(params: {
  product: ProductSeoSnapshot
  research: KeywordResearchData
  linkContext: CatalogLinkContext
  settings: SeoSettings
  isFlagship: boolean
}) {
  const { product, research, linkContext, settings, isFlagship } = params
  return {
    website: "https://revivefurniture.pk",
    targetMarket: "Pakistan",
    promptVersion: MASTER_SEO_PROMPT_VERSION,
    product: {
      id: product.productId,
      name: product.name,
      slug: product.slug,
      sku: product.sku,
      pricePkr: product.price,
      comparePricePkr: product.comparePrice,
      category: product.categoryName,
      allCategories: (product.allCategories || []).map((c) => c.name),
      roomType: product.roomType,
      brand: "Revive Furniture",
      material: product.material || "Not specified in database",
      dimensions: product.dimensions || "Not specified in database",
      tags: product.tags || [],
      stockStatus: product.stockQuantity > 0 || product.continueSelling ? "In Stock" : "Out of Stock",
      currentSeoTitle: product.seoTitle || "(none)",
      currentMetaDescription: product.metaDescription || "(none)",
      currentShortDescription: product.shortDescription || "(none)",
      currentDescription: product.description || "(none)",
      images: product.images || [],
    },
    researchSignals: {
      insufficientGscData: research.insufficientGscData,
      serpStatus: research.serpStatus,
      serpNote: research.serpNote,
      gscTopQueries: (research.gscData?.topQueries || []).slice(0, 10),
      gscSiteOfficeQueries: (research.gscData?.siteOfficeQueries || []).slice(0, 10),
      ga4OrganicSessions: research.ga4Data?.available ? research.ga4Data.organicSessions : null,
      autocompleteSuggestionsPk: (research.autocompleteSuggestions || []).slice(0, 12),
      competitorInsights: research.competitorInsights || [],
      marketOpportunityNotes: research.marketOpportunityNotes || [],
    },
    allowedInternalLinkTargets: {
      categories: (linkContext.officeCategories || []).map((c) => ({
        targetType: "category",
        targetId: c.id,
        title: c.name,
        url: `/category/${c.slug}`,
      })),
      relatedProducts: (linkContext.relatedProducts || []).map((p) => ({
        targetType: "product",
        targetId: p.id,
        title: p.name,
        url: `/product/${p.slug}`,
      })),
      blogPosts: (linkContext.relevantBlogs || []).map((b) => ({
        targetType: "blog",
        targetId: b.id,
        title: b.title,
        url: `/blog/${b.slug}`,
      })),
    },
    editorialPreferences: {
      includeBrandInTitle: settings.includeBrandInTitle,
      brandVoiceNotes: settings.brandVoiceNotes,
      isFlagshipLongForm: isFlagship,
    },
  }
}

export function buildMasterSeoUserPrompt(payload: ReturnType<typeof buildMasterSeoPromptPayload>): string {
  return `Analyze the verified Revive Furniture product below for the Pakistan market and generate comprehensive, conversion-focused, natural, grounded SEO content as structured JSON matching every required schema property.\n\nINPUT DATA:\n${JSON.stringify(payload, null, 2)}`
}

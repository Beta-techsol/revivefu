import { GoogleGenAI, Type } from "@google/genai"
import { z } from "zod"
import { redactErrorMessage, sanitizeInternalPath, sanitizePlainText, sanitizeSeoHtml } from "./security"
import type { CatalogLinkContext } from "./keyword-research"
import type { GeneratedSeoPayload, KeywordResearchData, ProductSeoSnapshot, SeoSettings } from "./types"

export interface GeminiModelOption {
  id: string
  displayName: string
  freeTierEligible: boolean
  recommended?: boolean
  note: string
}

export const CURATED_FREE_TIER_MODELS: GeminiModelOption[] = [
  {
    id: "gemini-4-hydrogen",
    displayName: "Gemini 4 Hydrogen (Fast & Free-Tier Eligible)",
    freeTierEligible: true,
    recommended: true,
    note: "Recommended free-tier model for structured SEO analysis and natural product copywriting.",
  },
  {
    id: "gemini-3.1-flash-lite",
    displayName: "Gemini 3.1 Flash Lite (Lightweight Free-Tier)",
    freeTierEligible: true,
    note: "Lower-latency lightweight free-tier fallback for high-quota conservation.",
  },
]

const DEPRECATED_MODELS = new Set([
  "gemini-1.5-flash",
  "gemini-1.5-pro",
  "gemini-pro",
  "gemini-2.0-flash",
  "gemini-2.0-pro",
  "gemini-2.0-flash-thinking",
])

const PAID_ONLY_MODELS = new Set([
  "gemini-4-carbon",
  "gemini-4-neon",
  "gemini-4-argon",
  "gemini-3-pro-image",
  "gemini-nano-banana-2.1",
  "gemini-3.1-flash-lite-image",
  "gemini-omni-1.2-flash",
  "genie-4",
  "lyria-3-clip-preview",
  "lyria-3-pro-preview",
])

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim()
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY environment variable is not configured.")
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  })
}

export function isAllowedGeminiModel(modelId: string): { allowed: boolean; reason?: string } {
  const clean = modelId.replace(/^models\//, "").trim()
  if (!clean) return { allowed: false, reason: "Model ID cannot be empty." }
  if (DEPRECATED_MODELS.has(clean)) {
    return { allowed: false, reason: `Model '${clean}' is deprecated and unsupported.` }
  }
  if (PAID_ONLY_MODELS.has(clean)) {
    return {
      allowed: false,
      reason: `Model '${clean}' requires a paid billing key. Choose a free-tier eligible model such as gemini-4-hydrogen or gemini-3.1-flash-lite.`,
    }
  }
  return { allowed: true }
}

/**
 * Verifies live model availability from the Gemini API while filtering out deprecated or paid-only models
 * to keep operation aligned with free-tier usage.
 */
export async function listVerifiedGeminiModels(): Promise<{
  configured: boolean
  models: GeminiModelOption[]
  verificationNote: string
}> {
  if (!process.env.GEMINI_API_KEY?.trim()) {
    return {
      configured: false,
      models: CURATED_FREE_TIER_MODELS,
      verificationNote: "GEMINI_API_KEY is not configured yet. Showing free-tier eligible defaults.",
    }
  }

  try {
    const ai = getGeminiClient()
    const pager = await ai.models.list({ config: { pageSize: 30 } })
    const availableIds = new Set<string>()
    for await (const m of pager) {
      const rawName = String(m.name || "").replace(/^models\//, "")
      if (rawName) availableIds.add(rawName)
    }

    const verifiedCurated = CURATED_FREE_TIER_MODELS.map((opt) => ({
      ...opt,
      note: availableIds.has(opt.id)
        ? `${opt.note} (Verified available via Gemini API)`
        : opt.note,
    }))

    return {
      configured: true,
      models: verifiedCurated,
      verificationNote: `Verified against live Gemini API (${availableIds.size} models inspected).`,
    }
  } catch (err) {
    return {
      configured: true,
      models: CURATED_FREE_TIER_MODELS,
      verificationNote: `Could not query live model catalog (${redactErrorMessage(err)}); using curated free-tier models.`,
    }
  }
}

const generatedPayloadSchema = z.object({
  seoTitle: z.string().min(10).max(120),
  metaDescription: z.string().min(40).max(260),
  focusKeyword: z.string().min(2).max(100),
  secondaryKeywords: z.array(z.string().min(2).max(100)).min(2).max(10),
  longTailKeywords: z.array(z.string().min(3).max(140)).min(2).max(10),
  semanticKeywords: z.array(z.string().min(2).max(100)).min(2).max(12),
  searchIntent: z.string().min(3).max(120),
  entities: z.array(z.string().min(2).max(100)).min(1).max(15),
  userQuestions: z.array(z.string().min(5).max(200)).max(8),
  intentGaps: z.array(z.string().min(4).max(220)).max(8),
  shortDescription: z.string().min(20).max(400),
  descriptionHtml: z.string().min(40).max(8000),
  shouldRewriteDescription: z.boolean(),
  descriptionRewriteReason: z.string().min(3).max(400),
  imageAltTexts: z
    .array(
      z.object({
        imageUrl: z.string().min(1),
        altText: z.string().min(5).max(160),
      }),
    )
    .max(20),
  faqs: z
    .array(
      z.object({
        question: z.string().min(5).max(220),
        answer: z.string().min(10).max(600),
      }),
    )
    .max(6),
  internalLinks: z
    .array(
      z.object({
        targetType: z.enum(["category", "product", "blog"]),
        targetId: z.string(),
        targetTitle: z.string().min(2).max(200),
        targetUrl: z.string().min(1).max(300),
        anchorText: z.string().min(2).max(140),
        relevanceReason: z.string().min(3).max(300),
      }),
    )
    .max(8),
  editorialNotes: z.string().min(3).max(600),
})

export async function generateProductSeoWithGemini(params: {
  product: ProductSeoSnapshot
  research: KeywordResearchData
  linkContext: CatalogLinkContext
  settings: SeoSettings
}): Promise<{ payload: GeneratedSeoPayload; modelUsed: string }> {
  const { product, research, linkContext, settings } = params

  const modelCheck = isAllowedGeminiModel(settings.geminiModel)
  const modelToUse = modelCheck.allowed ? settings.geminiModel.replace(/^models\//, "") : "gemini-4-hydrogen"

  const ai = getGeminiClient()

  const validTargetUrls = new Set<string>([
    ...linkContext.officeCategories.map((c) => `/shop?category=${c.slug}`),
    ...linkContext.relatedProducts.map((p) => `/product/${p.slug}`),
    ...linkContext.relevantBlogs.map((b) => `/blog/${b.slug}`),
  ])

  const systemInstruction = `You are a senior Pakistani ecommerce SEO strategist and human furniture copywriter for Revive Furniture (revivefurniture.pk, based in Lahore, delivering across Pakistan).

STRICT WRITING & ACCURACY RULES:
1. Write like an experienced human furniture specialist — natural, warm, practical, varied sentence lengths, and clear structure.
2. NEVER use robotic AI clichés ("elevate your space", "look no further", "game-changer", "in today's fast-paced world", "seamlessly blends", "testament to", "redefine your workspace", "must-have").
3. NEVER invent facts, dimensions, wood species, warranties, return policies, shipping fees, customer reviews, or discounts not present in the provided product record.
4. If an attribute (like dimensions or material) is null/empty, do not fabricate it; focus on what IS known from the product details.
5. Do not stuff keywords. Target SEO title ~50-60 characters and Meta description ~140-160 characters.
6. Only rewrite descriptionHtml when meaningful improvement is needed; preserve all factual specs and format cleanly using <h2>, <h3>, <p>, <ul>, <li>, <strong>.
7. Generate unique, natural ALT text for each exact imageUrl provided in the input list (do not alter or drop image URLs).
8. Only generate FAQs directly supported by the provided product facts (never invent delivery days or warranty claims).
9. Only choose internalLinks from the exact verified catalog/blog candidates supplied in the prompt.`

  const promptPayload = {
    product: {
      name: product.name,
      slug: product.slug,
      sku: product.sku,
      pricePkr: product.price,
      comparePricePkr: product.comparePrice,
      category: product.categoryName,
      allCategories: product.allCategories.map((c) => c.name),
      brand: product.brand || "Revive Furniture",
      material: product.material || "Not specified in database",
      color: product.color || "Not specified in database",
      dimensions: product.dimensions || "Not specified in database",
      stockStatus: product.stockQuantity > 0 || product.continueSelling ? "In Stock" : "Out of Stock",
      currentSeoTitle: product.seoTitle || "(none)",
      currentMetaDescription: product.metaDescription || "(none)",
      currentShortDescription: product.shortDescription || "(none)",
      currentDescription: product.description || "(none)",
      images: product.images,
    },
    researchSignals: {
      insufficientGscData: research.insufficientGscData,
      gscTopQueries: research.gscData.topQueries.slice(0, 10),
      gscSiteOfficeQueries: research.gscData.siteOfficeQueries.slice(0, 10),
      ga4OrganicSessions: research.ga4Data.available ? research.ga4Data.organicSessions : null,
      autocompleteSuggestionsPk: research.autocompleteSuggestions.slice(0, 12),
    },
    allowedInternalLinkTargets: {
      categories: linkContext.officeCategories.map((c) => ({
        targetType: "category",
        targetId: c.id,
        title: c.name,
        url: `/shop?category=${c.slug}`,
      })),
      relatedProducts: linkContext.relatedProducts.map((p) => ({
        targetType: "product",
        targetId: p.id,
        title: p.name,
        url: `/product/${p.slug}`,
      })),
      blogPosts: linkContext.relevantBlogs.map((b) => ({
        targetType: "blog",
        targetId: b.id,
        title: b.title,
        url: `/blog/${b.slug}`,
      })),
    },
    editorialPreferences: {
      includeBrandInTitle: settings.includeBrandInTitle,
      brandVoiceNotes: settings.brandVoiceNotes,
    },
  }

  let responseText: string | undefined
  try {
    const response = await ai.models.generateContent({
      model: modelToUse,
      contents: `Analyze this Office Furniture product and produce comprehensive, natural SEO research and improvements as structured JSON.\n\nINPUT DATA:\n${JSON.stringify(promptPayload, null, 2)}`,
      config: {
        systemInstruction,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            seoTitle: { type: Type.STRING, description: "Natural SEO title targeting 50-60 characters." },
            metaDescription: { type: Type.STRING, description: "Compelling unique meta description targeting 140-160 characters." },
            focusKeyword: { type: Type.STRING },
            secondaryKeywords: { type: Type.ARRAY, items: { type: Type.STRING } },
            longTailKeywords: { type: Type.ARRAY, items: { type: Type.STRING } },
            semanticKeywords: { type: Type.ARRAY, items: { type: Type.STRING } },
            searchIntent: { type: Type.STRING },
            entities: { type: Type.ARRAY, items: { type: Type.STRING } },
            userQuestions: { type: Type.ARRAY, items: { type: Type.STRING } },
            intentGaps: { type: Type.ARRAY, items: { type: Type.STRING } },
            shortDescription: { type: Type.STRING, description: "Plain text concise 1-2 sentence product summary." },
            descriptionHtml: { type: Type.STRING, description: "Sanitizable HTML using h2, h3, p, ul, li, strong." },
            shouldRewriteDescription: { type: Type.BOOLEAN },
            descriptionRewriteReason: { type: Type.STRING },
            imageAltTexts: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  imageUrl: { type: Type.STRING },
                  altText: { type: Type.STRING },
                },
                required: ["imageUrl", "altText"],
              },
            },
            faqs: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  question: { type: Type.STRING },
                  answer: { type: Type.STRING },
                },
                required: ["question", "answer"],
              },
            },
            internalLinks: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  targetType: { type: Type.STRING },
                  targetId: { type: Type.STRING },
                  targetTitle: { type: Type.STRING },
                  targetUrl: { type: Type.STRING },
                  anchorText: { type: Type.STRING },
                  relevanceReason: { type: Type.STRING },
                },
                required: ["targetType", "targetId", "targetTitle", "targetUrl", "anchorText", "relevanceReason"],
              },
            },
            editorialNotes: { type: Type.STRING },
          },
          required: [
            "seoTitle",
            "metaDescription",
            "focusKeyword",
            "secondaryKeywords",
            "longTailKeywords",
            "semanticKeywords",
            "searchIntent",
            "entities",
            "userQuestions",
            "intentGaps",
            "shortDescription",
            "descriptionHtml",
            "shouldRewriteDescription",
            "descriptionRewriteReason",
            "imageAltTexts",
            "faqs",
            "internalLinks",
            "editorialNotes",
          ],
        },
      },
    })
    responseText = response.text
  } catch (err: any) {
    const rawMsg = redactErrorMessage(err)
    if (/429|RESOURCE_EXHAUSTED|quota/i.test(rawMsg)) {
      throw new Error(`Gemini API free-tier quota or rate limit reached (${modelToUse}). Please retry later or switch to gemini-3.1-flash-lite in Settings.`)
    }
    if (/403|PERMISSION_DENIED|API_KEY_INVALID/i.test(rawMsg)) {
      throw new Error("Gemini API authentication failed. Please verify GEMINI_API_KEY in Settings -> Secrets.")
    }
    if (/404|NOT_FOUND/i.test(rawMsg)) {
      throw new Error(`Selected Gemini model '${modelToUse}' is unavailable. Update your model in Gemini API Settings.`)
    }
    throw new Error(`Gemini generation failed: ${rawMsg}`)
  }

  if (!responseText || !responseText.trim()) {
    throw new Error("Gemini returned an empty response.")
  }

  let parsedRaw: unknown
  try {
    parsedRaw = JSON.parse(responseText.trim())
  } catch {
    throw new Error("Gemini returned malformed JSON. No changes were saved.")
  }

  const validated = generatedPayloadSchema.safeParse(parsedRaw)
  if (!validated.success) {
    throw new Error(`AI output failed schema validation: ${validated.error.issues[0]?.message || "invalid structure"}`)
  }

  const data = validated.data

  // Align imageAltTexts strictly to actual existing product image URLs (never change URLs)
  const altByUrl = new Map(data.imageAltTexts.map((item) => [item.imageUrl.trim(), sanitizePlainText(item.altText, 160)]))
  const normalizedAlts = product.images.map((imgUrl, idx) => ({
    imageUrl: imgUrl,
    altText:
      altByUrl.get(imgUrl) ||
      sanitizePlainText(data.imageAltTexts[idx]?.altText, 160) ||
      `${product.name} - View ${idx + 1}`,
  }))

  // Filter internalLinks strictly to verified catalog URLs (anti-hallucination / anti-open-redirect)
  const verifiedLinks = data.internalLinks
    .map((lnk) => {
      const cleanPath = sanitizeInternalPath(lnk.targetUrl)
      if (!cleanPath || !validTargetUrls.has(cleanPath)) return null
      return {
        targetType: lnk.targetType,
        targetId: sanitizePlainText(lnk.targetId, 100),
        targetTitle: sanitizePlainText(lnk.targetTitle, 180),
        targetUrl: cleanPath,
        anchorText: sanitizePlainText(lnk.anchorText, 120),
        relevanceReason: sanitizePlainText(lnk.relevanceReason, 280),
      }
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)

  const sanitizedPayload: GeneratedSeoPayload = {
    seoTitle: sanitizePlainText(data.seoTitle, 120),
    metaDescription: sanitizePlainText(data.metaDescription, 240),
    focusKeyword: sanitizePlainText(data.focusKeyword, 100),
    secondaryKeywords: Array.from(new Set(data.secondaryKeywords.map((k) => sanitizePlainText(k, 90)).filter(Boolean))),
    longTailKeywords: Array.from(new Set(data.longTailKeywords.map((k) => sanitizePlainText(k, 120)).filter(Boolean))),
    semanticKeywords: Array.from(new Set(data.semanticKeywords.map((k) => sanitizePlainText(k, 90)).filter(Boolean))),
    searchIntent: sanitizePlainText(data.searchIntent, 120),
    entities: Array.from(new Set(data.entities.map((e) => sanitizePlainText(e, 90)).filter(Boolean))),
    userQuestions: data.userQuestions.map((q) => sanitizePlainText(q, 200)).filter(Boolean),
    intentGaps: data.intentGaps.map((g) => sanitizePlainText(g, 200)).filter(Boolean),
    shortDescription: sanitizePlainText(data.shortDescription, 360),
    descriptionHtml: sanitizeSeoHtml(data.descriptionHtml),
    shouldRewriteDescription: Boolean(data.shouldRewriteDescription),
    descriptionRewriteReason: sanitizePlainText(data.descriptionRewriteReason, 350),
    imageAltTexts: normalizedAlts,
    faqs: data.faqs.map((f) => ({
      question: sanitizePlainText(f.question, 200),
      answer: sanitizePlainText(f.answer, 550),
    })),
    internalLinks: verifiedLinks,
    editorialNotes: sanitizePlainText(data.editorialNotes, 500),
  }

  return { payload: sanitizedPayload, modelUsed: modelToUse }
}

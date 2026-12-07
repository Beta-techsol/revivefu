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

export type GeminiErrorCode =
  | "GEMINI_QUOTA_429"
  | "GEMINI_AUTH"
  | "GEMINI_MODEL_UNAVAILABLE"
  | "GEMINI_TIMEOUT"
  | "GEMINI_INVALID_JSON"
  | "GEMINI_SCHEMA_VALIDATION"
  | "GEMINI_ERROR"

export class GeminiStageError extends Error {
  code: GeminiErrorCode
  failedBeforeApiCall: boolean
  constructor(message: string, code: GeminiErrorCode, failedBeforeApiCall = false) {
    super(message)
    this.name = "GeminiStageError"
    this.code = code
    this.failedBeforeApiCall = failedBeforeApiCall
  }
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim()
  if (!apiKey) {
    throw new GeminiStageError(
      "GEMINI_API_KEY environment variable is not configured.",
      "GEMINI_AUTH",
      true,
    )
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

function truncateAtWord(text: string, maxLen: number): string {
  const clean = text.trim()
  if (clean.length <= maxLen) return clean
  const sliced = clean.slice(0, maxLen)
  const lastSpace = sliced.lastIndexOf(" ")
  if (lastSpace > Math.floor(maxLen * 0.6)) {
    return sliced.slice(0, lastSpace).trim()
  }
  return sliced.trim()
}

const generatedPayloadSchema = z.object({
  seoTitle: z.string().trim().min(5).max(300),
  metaDescription: z.string().trim().min(20).max(600),
  focusKeyword: z.string().trim().min(2).max(200),
  secondaryKeywords: z.array(z.string().trim().min(1).max(200)).min(1).max(15),
  longTailKeywords: z.array(z.string().trim().min(2).max(250)).min(1).max(15),
  semanticKeywords: z.array(z.string().trim().min(1).max(200)).min(1).max(20),
  searchIntent: z.string().trim().min(2).max(400),
  entities: z.array(z.string().trim().min(1).max(200)).min(1).max(20),
  userQuestions: z.array(z.string().trim().min(3).max(400)).max(12),
  intentGaps: z.array(z.string().trim().min(3).max(400)).max(12),
  shortDescription: z.string().trim().min(10).max(800),
  descriptionHtml: z.string().trim().max(15000),
  shouldRewriteDescription: z.boolean(),
  descriptionRewriteReason: z.string().trim().min(2).max(800),
  imageAltTexts: z
    .array(
      z.object({
        imageUrl: z.string().trim().min(1),
        altText: z.string().trim().min(3).max(300),
      }),
    )
    .max(30),
  faqs: z
    .array(
      z.object({
        question: z.string().trim().min(3).max(400),
        answer: z.string().trim().min(5).max(1200),
      }),
    )
    .max(10),
  internalLinks: z
    .array(
      z.object({
        targetType: z.preprocess(
          (v) => (typeof v === "string" ? v.trim().toLowerCase() : v),
          z.enum(["category", "product", "blog"]),
        ),
        targetId: z.string().trim(),
        targetTitle: z.string().trim().min(1).max(300),
        targetUrl: z.string().trim().min(1).max(500),
        anchorText: z.string().trim().min(1).max(250),
        relevanceReason: z.string().trim().min(2).max(500),
      }),
    )
    .max(12),
  editorialNotes: z.string().trim().min(2).max(1200),
})

export interface GeminiGenerationHooks {
  onPromptPrepared?: (modelToUse: string) => Promise<void> | void
  onRequestSent?: (modelToUse: string) => Promise<void> | void
  onResponseReceived?: () => Promise<void> | void
  onValidating?: () => Promise<void> | void
}

export async function generateProductSeoWithGemini(params: {
  product: ProductSeoSnapshot
  research: KeywordResearchData
  linkContext: CatalogLinkContext
  settings: SeoSettings
  timeoutMs?: number
  hooks?: GeminiGenerationHooks
}): Promise<{ payload: GeneratedSeoPayload; modelUsed: string }> {
  const { product, research, linkContext, settings, hooks } = params

  const modelCheck = isAllowedGeminiModel(settings.geminiModel)
  const modelToUse = modelCheck.allowed ? settings.geminiModel.replace(/^models\//, "") : "gemini-4-hydrogen"
  const timeoutMs = Math.max(
    8000,
    params.timeoutMs ?? (Number(process.env.GEMINI_REQUEST_TIMEOUT_MS) || 38000),
  )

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

  await hooks?.onPromptPrepared?.(modelToUse)

  let responseText: string | undefined
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined
  try {
    await hooks?.onRequestSent?.(modelToUse)
    const generatePromise = ai.models.generateContent({
      model: modelToUse,
      contents: `Analyze this Office Furniture product and produce comprehensive, natural SEO research and improvements as structured JSON.\n\nINPUT DATA:\n${JSON.stringify(promptPayload, null, 2)}`,
      config: {
        systemInstruction,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            seoTitle: { type: Type.STRING, description: "Natural SEO title targeting 50-65 characters (strictly <= 90 chars)." },
            metaDescription: { type: Type.STRING, description: "Compelling unique meta description targeting 140-160 characters." },
            focusKeyword: { type: Type.STRING, description: "Single primary focus keyword phrase (2-6 words, <= 80 chars)." },
            secondaryKeywords: { type: Type.ARRAY, items: { type: Type.STRING } },
            longTailKeywords: { type: Type.ARRAY, items: { type: Type.STRING } },
            semanticKeywords: { type: Type.ARRAY, items: { type: Type.STRING } },
            searchIntent: { type: Type.STRING, description: "Concise search intent label (e.g. 'Commercial Investigation / Transactional', <= 80 chars)." },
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

    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutHandle = setTimeout(() => {
        reject(
          new GeminiStageError(
            `Gemini API did not respond within ${Math.round(timeoutMs / 1000)}s. Safe to retry without consuming today's slot.`,
            "GEMINI_TIMEOUT",
            false,
          ),
        )
      }, timeoutMs)
    })

    const response = await Promise.race([generatePromise, timeoutPromise])
    responseText = response.text
  } catch (err: any) {
    if (err instanceof GeminiStageError) {
      throw err
    }
    const rawMsg = redactErrorMessage(err)
    if (/429|RESOURCE_EXHAUSTED|quota/i.test(rawMsg)) {
      throw new GeminiStageError(
        `Gemini API free-tier quota or rate limit reached (${modelToUse}). Please retry later or switch to gemini-3.1-flash-lite in Integrations & Config.`,
        "GEMINI_QUOTA_429",
        false,
      )
    }
    if (/403|PERMISSION_DENIED|API_KEY_INVALID/i.test(rawMsg)) {
      throw new GeminiStageError(
        "Gemini API authentication failed. Please verify GEMINI_API_KEY in your environment variables.",
        "GEMINI_AUTH",
        false,
      )
    }
    if (/404|NOT_FOUND/i.test(rawMsg)) {
      throw new GeminiStageError(
        `Selected Gemini model '${modelToUse}' is unavailable. Update your model in Integrations & Config.`,
        "GEMINI_MODEL_UNAVAILABLE",
        false,
      )
    }
    throw new GeminiStageError(`Gemini generation failed: ${rawMsg}`, "GEMINI_ERROR", false)
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle)
  }

  await hooks?.onResponseReceived?.()

  if (!responseText || !responseText.trim()) {
    throw new GeminiStageError("Gemini returned an empty response.", "GEMINI_INVALID_JSON", false)
  }

  const cleanJsonText = responseText
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim()

  let parsedRaw: unknown
  try {
    parsedRaw = JSON.parse(cleanJsonText)
  } catch {
    throw new GeminiStageError(
      "Gemini returned malformed JSON. No changes were saved and today's slot was not consumed.",
      "GEMINI_INVALID_JSON",
      false,
    )
  }

  await hooks?.onValidating?.()

  const validated = generatedPayloadSchema.safeParse(parsedRaw)
  if (!validated.success) {
    const firstIssue = validated.error.issues[0]
    const issuePath = firstIssue?.path?.length ? `${firstIssue.path.join(".")}: ` : ""
    throw new GeminiStageError(
      `AI output failed schema validation: ${issuePath}${firstIssue?.message || "invalid structure"}`,
      "GEMINI_SCHEMA_VALIDATION",
      false,
    )
  }

  const data = validated.data

  // Align imageAltTexts strictly to actual existing product image URLs (never change URLs)
  const altByUrl = new Map(
    data.imageAltTexts.map((item) => [item.imageUrl.trim(), truncateAtWord(sanitizePlainText(item.altText, 240), 155)]),
  )
  const normalizedAlts = product.images.map((imgUrl, idx) => ({
    imageUrl: imgUrl,
    altText:
      altByUrl.get(imgUrl) ||
      truncateAtWord(sanitizePlainText(data.imageAltTexts[idx]?.altText, 240), 155) ||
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
        targetTitle: truncateAtWord(sanitizePlainText(lnk.targetTitle, 240), 180),
        targetUrl: cleanPath,
        anchorText: truncateAtWord(sanitizePlainText(lnk.anchorText, 200), 120),
        relevanceReason: truncateAtWord(sanitizePlainText(lnk.relevanceReason, 400), 280),
      }
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .slice(0, 8)

  const sanitizedPayload: GeneratedSeoPayload = {
    seoTitle: truncateAtWord(sanitizePlainText(data.seoTitle, 240), 115),
    metaDescription: truncateAtWord(sanitizePlainText(data.metaDescription, 400), 240),
    focusKeyword: truncateAtWord(sanitizePlainText(data.focusKeyword, 180), 100),
    secondaryKeywords: Array.from(
      new Set(data.secondaryKeywords.map((k) => truncateAtWord(sanitizePlainText(k, 160), 90)).filter(Boolean)),
    ).slice(0, 10),
    longTailKeywords: Array.from(
      new Set(data.longTailKeywords.map((k) => truncateAtWord(sanitizePlainText(k, 200), 120)).filter(Boolean)),
    ).slice(0, 10),
    semanticKeywords: Array.from(
      new Set(data.semanticKeywords.map((k) => truncateAtWord(sanitizePlainText(k, 160), 90)).filter(Boolean)),
    ).slice(0, 12),
    searchIntent: truncateAtWord(sanitizePlainText(data.searchIntent, 200), 98),
    entities: Array.from(
      new Set(data.entities.map((e) => truncateAtWord(sanitizePlainText(e, 160), 90)).filter(Boolean)),
    ).slice(0, 15),
    userQuestions: data.userQuestions.map((q) => truncateAtWord(sanitizePlainText(q, 300), 200)).filter(Boolean).slice(0, 8),
    intentGaps: data.intentGaps.map((g) => truncateAtWord(sanitizePlainText(g, 300), 200)).filter(Boolean).slice(0, 8),
    shortDescription: truncateAtWord(sanitizePlainText(data.shortDescription, 600), 360),
    descriptionHtml: sanitizeSeoHtml(data.descriptionHtml),
    shouldRewriteDescription: Boolean(data.shouldRewriteDescription),
    descriptionRewriteReason: truncateAtWord(sanitizePlainText(data.descriptionRewriteReason, 500), 350),
    imageAltTexts: normalizedAlts,
    faqs: data.faqs
      .map((f) => ({
        question: truncateAtWord(sanitizePlainText(f.question, 300), 200),
        answer: truncateAtWord(sanitizePlainText(f.answer, 800), 550),
      }))
      .slice(0, 6),
    internalLinks: verifiedLinks,
    editorialNotes: truncateAtWord(sanitizePlainText(data.editorialNotes, 800), 500),
  }

  return { payload: sanitizedPayload, modelUsed: modelToUse }
}

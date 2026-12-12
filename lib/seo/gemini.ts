import { GoogleGenAI, Type } from "@google/genai"
import { z } from "zod"
import { redactErrorMessage, sanitizeInternalPath, sanitizePlainText, sanitizeSeoHtml } from "./security"
import { SEO_FIELD_LIMITS } from "./validation"
import type { CatalogLinkContext } from "./keyword-research"
import type {
  CategorySeoPayload,
  CategorySeoSnapshot,
  GeneratedSeoPayload,
  KeywordResearchData,
  ProductSeoSnapshot,
  SeoSettings,
} from "./types"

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
  seoTitle: z.string().trim().min(5).max(SEO_FIELD_LIMITS.seoTitle),
  metaDescription: z.string().trim().min(20).max(SEO_FIELD_LIMITS.metaDescription),
  focusKeyword: z.string().trim().min(2).max(SEO_FIELD_LIMITS.focusKeyword),
  secondaryKeywords: z.array(z.string().trim().min(1).max(SEO_FIELD_LIMITS.secondaryKeywordItem)).min(1).max(15),
  longTailKeywords: z.array(z.string().trim().min(2).max(SEO_FIELD_LIMITS.longTailKeywordItem)).min(1).max(15),
  semanticKeywords: z.array(z.string().trim().min(1).max(SEO_FIELD_LIMITS.semanticKeywordItem)).min(1).max(20),
  searchIntent: z.string().trim().min(2).max(SEO_FIELD_LIMITS.searchIntent),
  entities: z.array(z.string().trim().min(1).max(SEO_FIELD_LIMITS.entityItem)).min(1).max(25),
  userQuestions: z.array(z.string().trim().min(3).max(SEO_FIELD_LIMITS.userQuestionItem)).max(12),
  relatedSearchTerms: z.array(z.string().trim().min(2).max(SEO_FIELD_LIMITS.relatedSearchTermItem)).max(12).optional().default([]),
  intentGaps: z.array(z.string().trim().min(3).max(SEO_FIELD_LIMITS.intentGapItem)).max(12),
  shortDescription: z.string().trim().min(15).max(SEO_FIELD_LIMITS.shortDescription),
  descriptionHtml: z.string().trim().max(SEO_FIELD_LIMITS.descriptionHtml),
  shouldRewriteDescription: z.boolean(),
  descriptionRewriteReason: z.string().trim().min(2).max(SEO_FIELD_LIMITS.descriptionRewriteReason),
  ogTitle: z.string().trim().max(SEO_FIELD_LIMITS.ogTitle).optional().default(""),
  ogDescription: z.string().trim().max(SEO_FIELD_LIMITS.ogDescription).optional().default(""),
  twitterTitle: z.string().trim().max(SEO_FIELD_LIMITS.twitterTitle).optional().default(""),
  twitterDescription: z.string().trim().max(SEO_FIELD_LIMITS.twitterDescription).optional().default(""),
  imageAltTexts: z
    .array(
      z.object({
        imageUrl: z.string().trim().min(1),
        altText: z.string().trim().min(3).max(SEO_FIELD_LIMITS.imageAltText),
        title: z.string().trim().max(SEO_FIELD_LIMITS.imageTitle).optional().default(""),
        description: z.string().trim().max(SEO_FIELD_LIMITS.imageDescription).optional().default(""),
      }),
    )
    .max(30),
  faqs: z
    .array(
      z.object({
        question: z.string().trim().min(3).max(SEO_FIELD_LIMITS.faqQuestion),
        answer: z.string().trim().min(5).max(SEO_FIELD_LIMITS.faqAnswer),
      }),
    )
    .max(12),
  internalLinks: z
    .array(
      z.object({
        targetType: z.preprocess(
          (v) => (typeof v === "string" ? v.trim().toLowerCase() : v),
          z.enum(["category", "product", "blog"]),
        ),
        targetId: z.string().trim().max(SEO_FIELD_LIMITS.targetId),
        targetTitle: z.string().trim().min(1).max(SEO_FIELD_LIMITS.targetTitle),
        targetUrl: z.string().trim().min(1).max(SEO_FIELD_LIMITS.targetUrl),
        anchorText: z.string().trim().min(1).max(SEO_FIELD_LIMITS.anchorText),
        relevanceReason: z.string().trim().min(2).max(SEO_FIELD_LIMITS.relevanceReason),
      }),
    )
    .max(12),
  editorialNotes: z.string().trim().min(2).max(SEO_FIELD_LIMITS.editorialNotes),
})

const categoryPayloadSchema = z.object({
  seoTitle: z.string().trim().min(5).max(SEO_FIELD_LIMITS.seoTitle),
  metaDescription: z.string().trim().min(20).max(SEO_FIELD_LIMITS.metaDescription),
  focusKeyword: z.string().trim().min(2).max(SEO_FIELD_LIMITS.focusKeyword),
  secondaryKeywords: z.array(z.string().trim().min(1).max(SEO_FIELD_LIMITS.secondaryKeywordItem)).min(1).max(15),
  longTailKeywords: z.array(z.string().trim().min(2).max(SEO_FIELD_LIMITS.longTailKeywordItem)).min(1).max(15),
  semanticKeywords: z.array(z.string().trim().min(1).max(SEO_FIELD_LIMITS.semanticKeywordItem)).min(1).max(20),
  searchIntent: z.string().trim().min(2).max(SEO_FIELD_LIMITS.searchIntent),
  shortIntro: z.string().trim().min(20).max(SEO_FIELD_LIMITS.shortIntro),
  seoContentHtml: z.string().trim().max(SEO_FIELD_LIMITS.seoContentHtml),
  ogTitle: z.string().trim().max(SEO_FIELD_LIMITS.ogTitle).optional().default(""),
  ogDescription: z.string().trim().max(SEO_FIELD_LIMITS.ogDescription).optional().default(""),
  twitterTitle: z.string().trim().max(SEO_FIELD_LIMITS.twitterTitle).optional().default(""),
  twitterDescription: z.string().trim().max(SEO_FIELD_LIMITS.twitterDescription).optional().default(""),
  relatedSearchTerms: z.array(z.string().trim().min(2).max(SEO_FIELD_LIMITS.relatedSearchTermItem)).max(12).optional().default([]),
  faqs: z
    .array(
      z.object({
        question: z.string().trim().min(3).max(SEO_FIELD_LIMITS.faqQuestion),
        answer: z.string().trim().min(5).max(SEO_FIELD_LIMITS.faqAnswer),
      }),
    )
    .max(12),
  internalLinks: z
    .array(
      z.object({
        targetType: z.preprocess(
          (v) => (typeof v === "string" ? v.trim().toLowerCase() : v),
          z.enum(["category", "product", "blog"]),
        ),
        targetId: z.string().trim().max(SEO_FIELD_LIMITS.targetId),
        targetTitle: z.string().trim().min(1).max(SEO_FIELD_LIMITS.targetTitle),
        targetUrl: z.string().trim().min(1).max(SEO_FIELD_LIMITS.targetUrl),
        anchorText: z.string().trim().min(1).max(SEO_FIELD_LIMITS.anchorText),
        relevanceReason: z.string().trim().min(2).max(SEO_FIELD_LIMITS.relevanceReason),
      }),
    )
    .max(12),
  editorialNotes: z.string().trim().min(2).max(SEO_FIELD_LIMITS.editorialNotes),
})

export interface GeminiGenerationHooks {
  onPromptPrepared?: (modelToUse: string) => Promise<void> | void
  onRequestSent?: (modelToUse: string) => Promise<void> | void
  onResponseReceived?: () => Promise<void> | void
  onValidating?: () => Promise<void> | void
}

function handleGeminiCallError(err: unknown, modelToUse: string): never {
  if (err instanceof GeminiStageError) {
    throw err
  }
  const rawMsg = redactErrorMessage(err)
  if (/429|RESOURCE_EXHAUSTED|quota/i.test(rawMsg)) {
    throw new GeminiStageError(
      `Gemini API free-tier quota or rate limit reached (${modelToUse}). Safe to retry later or switch to gemini-3.1-flash-lite in Integrations & Config.`,
      "GEMINI_QUOTA_429",
      false,
    )
  }
  if (/403|PERMISSION_DENIED|API_KEY_INVALID/i.test(rawMsg)) {
    throw new GeminiStageError(
      "Gemini API authentication failed. Verify GEMINI_API_KEY in environment variables.",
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
    ...linkContext.officeCategories.map((c) => `/category/${c.slug}`),
    ...linkContext.officeCategories.map((c) => `/shop?category=${c.slug}`),
    ...linkContext.relatedProducts.map((p) => `/product/${p.slug}`),
    ...linkContext.relevantBlogs.map((b) => `/blog/${b.slug}`),
  ])

  const isFlagship =
    Number(product.price || 0) >= 75000 &&
    Boolean(product.material || product.color || product.dimensions)
  const targetWordRange = isFlagship ? "650-950 words" : "420-680 words"

  const systemInstruction = `You are a senior Pakistani ecommerce SEO strategist and human furniture specialist for Revive Furniture (revivefurniture.pk, based in Lahore, delivering across Pakistan).

STRICT ACCURACY & HUMAN WRITING RULES:
1. Write natural, practical, warm furniture copy with varied sentence structure.
2. NEVER use robotic AI clichés ("elevate your space", "look no further", "game-changer", "in today's fast-paced world", "seamlessly blends", "testament to", "redefine your workspace", "must-have").
3. STRICT ANTI-HALLUCINATION: NEVER invent dimensions, wood types, materials, colors, load capacity, warranty years, delivery timelines, return policies, or star ratings unless explicitly present in the INPUT DATA. If a spec says "Not specified in database", omit that detail cleanly and note the missing database attribute in editorialNotes.
4. Target SEO title ~50-60 characters and Meta description ~140-160 characters; craft tailored Open Graph and Twitter titles/descriptions.
5. shortDescription: write ~50-90 concise words summarizing real buyer benefits and known specs.
6. descriptionHtml: write rich, scannable long-form copy (${targetWordRange}) using <h2>, <h3>, <p>, <ul>, <li>, <strong> covering Introduction, Design & Comfort, Confirmed Materials & Finish, Ideal Home/Office Applications in Pakistan, and Care Guidance (include Specifications section ONLY with real supplied specs).
7. Generate 5-8 genuine customer FAQs strictly grounded in supplied specs and general furniture care (never invent warranty or shipping promises).
8. Generate unique, descriptive Image ALT Text, Image Title, and Image Description for EVERY exact imageUrl supplied.
9. Choose internalLinks strictly from the exact verified allowedInternalLinkTargets URLs provided (categories use /category/<slug>, products /product/<slug>, blogs /blog/<slug>).`

  const promptPayload = {
    product: {
      name: product.name,
      slug: product.slug,
      sku: product.sku,
      pricePkr: product.price,
      comparePricePkr: product.comparePrice,
      category: product.categoryName,
      allCategories: product.allCategories.map((c) => c.name),
      roomType: product.roomType,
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
      serpStatus: research.serpStatus,
      serpNote: research.serpNote,
      gscTopQueries: research.gscData.topQueries.slice(0, 10),
      gscSiteOfficeQueries: research.gscData.siteOfficeQueries.slice(0, 10),
      ga4OrganicSessions: research.ga4Data.available ? research.ga4Data.organicSessions : null,
      autocompleteSuggestionsPk: research.autocompleteSuggestions.slice(0, 12),
      competitorInsights: research.competitorInsights,
      marketOpportunityNotes: research.marketOpportunityNotes,
    },
    allowedInternalLinkTargets: {
      categories: linkContext.officeCategories.map((c) => ({
        targetType: "category",
        targetId: c.id,
        title: c.name,
        url: `/category/${c.slug}`,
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
      isFlagshipLongForm: isFlagship,
    },
  }

  await hooks?.onPromptPrepared?.(modelToUse)

  let responseText: string | undefined
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined
  try {
    await hooks?.onRequestSent?.(modelToUse)
    const generatePromise = ai.models.generateContent({
      model: modelToUse,
      contents: `Analyze this furniture product for the Pakistan market and produce comprehensive, grounded SEO metadata, social tags, long-form copy, image SEO, FAQs, and verified internal links as structured JSON.\n\nINPUT DATA:\n${JSON.stringify(promptPayload, null, 2)}`,
      config: {
        systemInstruction,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            seoTitle: { type: Type.STRING },
            metaDescription: { type: Type.STRING },
            focusKeyword: { type: Type.STRING },
            secondaryKeywords: { type: Type.ARRAY, items: { type: Type.STRING } },
            longTailKeywords: { type: Type.ARRAY, items: { type: Type.STRING } },
            semanticKeywords: { type: Type.ARRAY, items: { type: Type.STRING } },
            searchIntent: { type: Type.STRING },
            entities: { type: Type.ARRAY, items: { type: Type.STRING } },
            userQuestions: { type: Type.ARRAY, items: { type: Type.STRING } },
            relatedSearchTerms: { type: Type.ARRAY, items: { type: Type.STRING } },
            intentGaps: { type: Type.ARRAY, items: { type: Type.STRING } },
            shortDescription: { type: Type.STRING },
            descriptionHtml: { type: Type.STRING },
            shouldRewriteDescription: { type: Type.BOOLEAN },
            descriptionRewriteReason: { type: Type.STRING },
            ogTitle: { type: Type.STRING },
            ogDescription: { type: Type.STRING },
            twitterTitle: { type: Type.STRING },
            twitterDescription: { type: Type.STRING },
            imageAltTexts: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  imageUrl: { type: Type.STRING },
                  altText: { type: Type.STRING },
                  title: { type: Type.STRING },
                  description: { type: Type.STRING },
                },
                required: ["imageUrl", "altText", "title", "description"],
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
            "relatedSearchTerms",
            "intentGaps",
            "shortDescription",
            "descriptionHtml",
            "shouldRewriteDescription",
            "descriptionRewriteReason",
            "ogTitle",
            "ogDescription",
            "twitterTitle",
            "twitterDescription",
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
            `Gemini API did not respond within ${Math.round(timeoutMs / 1000)}s. Safe to retry from checkpoint.`,
            "GEMINI_TIMEOUT",
            false,
          ),
        )
      }, timeoutMs)
    })

    const response = await Promise.race([generatePromise, timeoutPromise])
    responseText = response.text
  } catch (err: any) {
    handleGeminiCallError(err, modelToUse)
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

  const altByUrl = new Map(
    data.imageAltTexts.map((item) => [
      item.imageUrl.trim(),
      {
        altText: sanitizePlainText(item.altText, SEO_FIELD_LIMITS.imageAltText),
        title: sanitizePlainText(item.title, SEO_FIELD_LIMITS.imageTitle),
        description: sanitizePlainText(item.description, SEO_FIELD_LIMITS.imageDescription),
      },
    ]),
  )
  const normalizedAlts = product.images.map((imgUrl, idx) => {
    const matched = altByUrl.get(imgUrl)
    const positional = data.imageAltTexts[idx]
    return {
      imageUrl: imgUrl,
      altText:
        matched?.altText ||
        sanitizePlainText(positional?.altText, SEO_FIELD_LIMITS.imageAltText) ||
        `${product.name} - View ${idx + 1}`,
      title:
        matched?.title ||
        sanitizePlainText(positional?.title, SEO_FIELD_LIMITS.imageTitle) ||
        `${product.name} Image ${idx + 1}`,
      description:
        matched?.description ||
        sanitizePlainText(positional?.description, SEO_FIELD_LIMITS.imageDescription) ||
        `${product.name} photo from Revive Furniture Pakistan.`,
    }
  })

  const verifiedLinks = data.internalLinks
    .map((lnk) => {
      const cleanPath = sanitizeInternalPath(lnk.targetUrl)
      if (!cleanPath || !validTargetUrls.has(cleanPath)) return null
      return {
        targetType: lnk.targetType,
        targetId: sanitizePlainText(lnk.targetId, SEO_FIELD_LIMITS.targetId),
        targetTitle: sanitizePlainText(lnk.targetTitle, SEO_FIELD_LIMITS.targetTitle),
        targetUrl: cleanPath,
        anchorText: sanitizePlainText(lnk.anchorText, SEO_FIELD_LIMITS.anchorText),
        relevanceReason: sanitizePlainText(lnk.relevanceReason, SEO_FIELD_LIMITS.relevanceReason),
      }
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .slice(0, 8)

  const finalTitle = sanitizePlainText(data.seoTitle, SEO_FIELD_LIMITS.seoTitle)
  const finalMeta = sanitizePlainText(data.metaDescription, SEO_FIELD_LIMITS.metaDescription)
  const baseUrl = (process.env.NEXT_PUBLIC_BASE_URL || "https://revivefurniture.pk").replace(/\/$/, "")

  const sanitizedPayload: GeneratedSeoPayload = {
    seoTitle: finalTitle,
    metaDescription: finalMeta,
    focusKeyword: sanitizePlainText(data.focusKeyword, SEO_FIELD_LIMITS.focusKeyword),
    secondaryKeywords: Array.from(
      new Set(
        data.secondaryKeywords
          .map((k) => sanitizePlainText(k, SEO_FIELD_LIMITS.secondaryKeywordItem))
          .filter(Boolean),
      ),
    ).slice(0, 10),
    longTailKeywords: Array.from(
      new Set(
        data.longTailKeywords
          .map((k) => sanitizePlainText(k, SEO_FIELD_LIMITS.longTailKeywordItem))
          .filter(Boolean),
      ),
    ).slice(0, 10),
    semanticKeywords: Array.from(
      new Set(
        data.semanticKeywords
          .map((k) => sanitizePlainText(k, SEO_FIELD_LIMITS.semanticKeywordItem))
          .filter(Boolean),
      ),
    ).slice(0, 12),
    searchIntent: sanitizePlainText(data.searchIntent, SEO_FIELD_LIMITS.searchIntent),
    entities: Array.from(
      new Set(data.entities.map((e) => sanitizePlainText(e, SEO_FIELD_LIMITS.entityItem)).filter(Boolean)),
    ).slice(0, 15),
    userQuestions: data.userQuestions
      .map((q) => sanitizePlainText(q, SEO_FIELD_LIMITS.userQuestionItem))
      .filter(Boolean)
      .slice(0, 8),
    relatedSearchTerms: Array.from(
      new Set(
        (data.relatedSearchTerms?.length ? data.relatedSearchTerms : data.userQuestions)
          .map((q) => sanitizePlainText(q, SEO_FIELD_LIMITS.relatedSearchTermItem))
          .filter(Boolean),
      ),
    ).slice(0, 10),
    intentGaps: data.intentGaps
      .map((g) => sanitizePlainText(g, SEO_FIELD_LIMITS.intentGapItem))
      .filter(Boolean)
      .slice(0, 8),
    shortDescription: sanitizePlainText(data.shortDescription, SEO_FIELD_LIMITS.shortDescription),
    descriptionHtml: sanitizeSeoHtml(data.descriptionHtml),
    shouldRewriteDescription: Boolean(data.shouldRewriteDescription),
    descriptionRewriteReason: sanitizePlainText(
      data.descriptionRewriteReason,
      SEO_FIELD_LIMITS.descriptionRewriteReason,
    ),
    ogTitle: sanitizePlainText(data.ogTitle, SEO_FIELD_LIMITS.ogTitle) || finalTitle,
    ogDescription: sanitizePlainText(data.ogDescription, SEO_FIELD_LIMITS.ogDescription) || finalMeta,
    ogImage: product.images[0] || "",
    twitterTitle: sanitizePlainText(data.twitterTitle, SEO_FIELD_LIMITS.twitterTitle) || finalTitle,
    twitterDescription: sanitizePlainText(data.twitterDescription, SEO_FIELD_LIMITS.twitterDescription) || finalMeta,
    twitterImage: product.images[0] || "",
    canonicalUrl: `${baseUrl}/product/${product.slug}`,
    robotsIndex: product.robotsIndex !== false,
    robotsFollow: product.robotsFollow !== false,
    imageAltTexts: normalizedAlts,
    faqs: data.faqs
      .map((f) => ({
        question: sanitizePlainText(f.question, SEO_FIELD_LIMITS.faqQuestion),
        answer: sanitizePlainText(f.answer, SEO_FIELD_LIMITS.faqAnswer),
      }))
      .filter((f) => f.question && f.answer)
      .slice(0, 10),
    internalLinks: verifiedLinks,
    editorialNotes: sanitizePlainText(data.editorialNotes, SEO_FIELD_LIMITS.editorialNotes),
  }

  return { payload: sanitizedPayload, modelUsed: modelToUse }
}

export async function generateCategorySeoWithGemini(params: {
  category: CategorySeoSnapshot
  linkContext: CatalogLinkContext
  settings: SeoSettings
  timeoutMs?: number
}): Promise<{ payload: CategorySeoPayload; modelUsed: string }> {
  const { category, linkContext, settings } = params
  const modelCheck = isAllowedGeminiModel(settings.geminiModel)
  const modelToUse = modelCheck.allowed ? settings.geminiModel.replace(/^models\//, "") : "gemini-4-hydrogen"
  const timeoutMs = Math.max(8000, params.timeoutMs ?? 38000)
  const ai = getGeminiClient()

  const validTargetUrls = new Set<string>([
    ...linkContext.officeCategories.map((c) => `/category/${c.slug}`),
    ...linkContext.relatedProducts.map((p) => `/product/${p.slug}`),
    ...linkContext.relevantBlogs.map((b) => `/blog/${b.slug}`),
  ])

  const systemInstruction = `You are a senior Pakistani ecommerce SEO strategist for Revive Furniture (revivefurniture.pk).
Write natural, helpful furniture category SEO copy grounded STRICTLY in the supplied category info and active products list.
NEVER invent prices, materials, warranties, or shipping promises not present in the input. Avoid AI clichés.`

  const promptPayload = {
    category: {
      name: category.name,
      slug: category.slug,
      description: category.description,
      productCount: category.productCount,
      sampleProducts: category.sampleProducts,
    },
    allowedInternalLinkTargets: {
      siblingCategories: linkContext.officeCategories.map((c) => ({
        targetType: "category",
        targetId: c.id,
        title: c.name,
        url: `/category/${c.slug}`,
      })),
      productsInCategory: linkContext.relatedProducts.map((p) => ({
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
      brandVoiceNotes: settings.brandVoiceNotes,
    },
  }

  let responseText: string | undefined
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined
  try {
    const generatePromise = ai.models.generateContent({
      model: modelToUse,
      contents: `Generate complete Category SEO metadata, intro copy (100-150 words), detailed category buying guide HTML (400-650 words using h2/h3/p/ul/li/strong), 5-8 FAQs, OG/Twitter tags, and verified internal links for this category.\n\nINPUT DATA:\n${JSON.stringify(promptPayload, null, 2)}`,
      config: {
        systemInstruction,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            seoTitle: { type: Type.STRING },
            metaDescription: { type: Type.STRING },
            focusKeyword: { type: Type.STRING },
            secondaryKeywords: { type: Type.ARRAY, items: { type: Type.STRING } },
            longTailKeywords: { type: Type.ARRAY, items: { type: Type.STRING } },
            semanticKeywords: { type: Type.ARRAY, items: { type: Type.STRING } },
            searchIntent: { type: Type.STRING },
            shortIntro: { type: Type.STRING },
            seoContentHtml: { type: Type.STRING },
            ogTitle: { type: Type.STRING },
            ogDescription: { type: Type.STRING },
            twitterTitle: { type: Type.STRING },
            twitterDescription: { type: Type.STRING },
            relatedSearchTerms: { type: Type.ARRAY, items: { type: Type.STRING } },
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
            "shortIntro",
            "seoContentHtml",
            "ogTitle",
            "ogDescription",
            "twitterTitle",
            "twitterDescription",
            "relatedSearchTerms",
            "faqs",
            "internalLinks",
            "editorialNotes",
          ],
        },
      },
    })

    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutHandle = setTimeout(() => {
        reject(new GeminiStageError(`Gemini timed out after ${Math.round(timeoutMs / 1000)}s.`, "GEMINI_TIMEOUT", false))
      }, timeoutMs)
    })

    const resp = await Promise.race([generatePromise, timeoutPromise])
    responseText = resp.text
  } catch (err) {
    handleGeminiCallError(err, modelToUse)
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle)
  }

  if (!responseText?.trim()) {
    throw new GeminiStageError("Gemini returned an empty response.", "GEMINI_INVALID_JSON", false)
  }

  let parsedRaw: unknown
  try {
    parsedRaw = JSON.parse(responseText.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim())
  } catch {
    throw new GeminiStageError("Gemini returned malformed JSON.", "GEMINI_INVALID_JSON", false)
  }

  const validated = categoryPayloadSchema.safeParse(parsedRaw)
  if (!validated.success) {
    const firstIssue = validated.error.issues[0]
    throw new GeminiStageError(
      `Category AI output failed schema validation: ${firstIssue?.path?.join(".") || ""}: ${firstIssue?.message || "invalid structure"}`,
      "GEMINI_SCHEMA_VALIDATION",
      false,
    )
  }

  const data = validated.data
  const verifiedLinks = data.internalLinks
    .map((lnk) => {
      const cleanPath = sanitizeInternalPath(lnk.targetUrl)
      if (!cleanPath || !validTargetUrls.has(cleanPath)) return null
      return {
        targetType: lnk.targetType,
        targetId: sanitizePlainText(lnk.targetId, SEO_FIELD_LIMITS.targetId),
        targetTitle: sanitizePlainText(lnk.targetTitle, SEO_FIELD_LIMITS.targetTitle),
        targetUrl: cleanPath,
        anchorText: sanitizePlainText(lnk.anchorText, SEO_FIELD_LIMITS.anchorText),
        relevanceReason: sanitizePlainText(lnk.relevanceReason, SEO_FIELD_LIMITS.relevanceReason),
      }
    })
    .filter((i): i is NonNullable<typeof i> => i !== null)
    .slice(0, 8)

  const seoTitle = sanitizePlainText(data.seoTitle, SEO_FIELD_LIMITS.seoTitle)
  const metaDescription = sanitizePlainText(data.metaDescription, SEO_FIELD_LIMITS.metaDescription)

  return {
    modelUsed: modelToUse,
    payload: {
      seoTitle,
      metaDescription,
      focusKeyword: sanitizePlainText(data.focusKeyword, SEO_FIELD_LIMITS.focusKeyword),
      secondaryKeywords: data.secondaryKeywords
        .map((k) => sanitizePlainText(k, SEO_FIELD_LIMITS.secondaryKeywordItem))
        .filter(Boolean)
        .slice(0, 10),
      longTailKeywords: data.longTailKeywords
        .map((k) => sanitizePlainText(k, SEO_FIELD_LIMITS.longTailKeywordItem))
        .filter(Boolean)
        .slice(0, 10),
      semanticKeywords: data.semanticKeywords
        .map((k) => sanitizePlainText(k, SEO_FIELD_LIMITS.semanticKeywordItem))
        .filter(Boolean)
        .slice(0, 12),
      searchIntent: sanitizePlainText(data.searchIntent, SEO_FIELD_LIMITS.searchIntent),
      shortIntro: sanitizePlainText(data.shortIntro, SEO_FIELD_LIMITS.shortIntro),
      seoContentHtml: sanitizeSeoHtml(data.seoContentHtml),
      ogTitle: sanitizePlainText(data.ogTitle, SEO_FIELD_LIMITS.ogTitle) || seoTitle,
      ogDescription: sanitizePlainText(data.ogDescription, SEO_FIELD_LIMITS.ogDescription) || metaDescription,
      twitterTitle: sanitizePlainText(data.twitterTitle, SEO_FIELD_LIMITS.twitterTitle) || seoTitle,
      twitterDescription: sanitizePlainText(data.twitterDescription, SEO_FIELD_LIMITS.twitterDescription) || metaDescription,
      robotsIndex: category.robotsIndex !== false,
      robotsFollow: category.robotsFollow !== false,
      relatedSearchTerms: (data.relatedSearchTerms || [])
        .map((t) => sanitizePlainText(t, SEO_FIELD_LIMITS.relatedSearchTermItem))
        .filter(Boolean)
        .slice(0, 10),
      faqs: data.faqs
        .map((f) => ({
          question: sanitizePlainText(f.question, SEO_FIELD_LIMITS.faqQuestion),
          answer: sanitizePlainText(f.answer, SEO_FIELD_LIMITS.faqAnswer),
        }))
        .filter((f) => f.question && f.answer)
        .slice(0, 10),
      internalLinks: verifiedLinks,
      editorialNotes: sanitizePlainText(data.editorialNotes, SEO_FIELD_LIMITS.editorialNotes),
    },
  }
}

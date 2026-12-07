import { GoogleGenAI, Type } from "@google/genai"
import { z } from "zod"
import { redactErrorMessage, sanitizeInternalPath, sanitizePlainText, sanitizeSeoHtml } from "./security"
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
  entities: z.array(z.string().trim().min(1).max(200)).min(1).max(25),
  userQuestions: z.array(z.string().trim().min(3).max(400)).max(12),
  relatedSearchTerms: z.array(z.string().trim().min(2).max(250)).max(12).optional().default([]),
  intentGaps: z.array(z.string().trim().min(3).max(400)).max(12),
  shortDescription: z.string().trim().min(15).max(1400),
  descriptionHtml: z.string().trim().max(30000),
  shouldRewriteDescription: z.boolean(),
  descriptionRewriteReason: z.string().trim().min(2).max(1000),
  ogTitle: z.string().trim().max(300).optional().default(""),
  ogDescription: z.string().trim().max(600).optional().default(""),
  twitterTitle: z.string().trim().max(300).optional().default(""),
  twitterDescription: z.string().trim().max(600).optional().default(""),
  imageAltTexts: z
    .array(
      z.object({
        imageUrl: z.string().trim().min(1),
        altText: z.string().trim().min(3).max(350),
        title: z.string().trim().max(250).optional().default(""),
        description: z.string().trim().max(500).optional().default(""),
      }),
    )
    .max(30),
  faqs: z
    .array(
      z.object({
        question: z.string().trim().min(3).max(450),
        answer: z.string().trim().min(5).max(1500),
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
        targetId: z.string().trim(),
        targetTitle: z.string().trim().min(1).max(300),
        targetUrl: z.string().trim().min(1).max(500),
        anchorText: z.string().trim().min(1).max(250),
        relevanceReason: z.string().trim().min(2).max(500),
      }),
    )
    .max(12),
  editorialNotes: z.string().trim().min(2).max(1500),
})

const categoryPayloadSchema = z.object({
  seoTitle: z.string().trim().min(5).max(300),
  metaDescription: z.string().trim().min(20).max(600),
  focusKeyword: z.string().trim().min(2).max(200),
  secondaryKeywords: z.array(z.string().trim().min(1).max(200)).min(1).max(15),
  longTailKeywords: z.array(z.string().trim().min(2).max(250)).min(1).max(15),
  semanticKeywords: z.array(z.string().trim().min(1).max(200)).min(1).max(20),
  searchIntent: z.string().trim().min(2).max(400),
  shortIntro: z.string().trim().min(20).max(1600),
  seoContentHtml: z.string().trim().max(30000),
  ogTitle: z.string().trim().max(300).optional().default(""),
  ogDescription: z.string().trim().max(600).optional().default(""),
  twitterTitle: z.string().trim().max(300).optional().default(""),
  twitterDescription: z.string().trim().max(600).optional().default(""),
  relatedSearchTerms: z.array(z.string().trim().min(2).max(250)).max(12).optional().default([]),
  faqs: z
    .array(
      z.object({
        question: z.string().trim().min(3).max(450),
        answer: z.string().trim().min(5).max(1500),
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
        targetId: z.string().trim(),
        targetTitle: z.string().trim().min(1).max(300),
        targetUrl: z.string().trim().min(1).max(500),
        anchorText: z.string().trim().min(1).max(250),
        relevanceReason: z.string().trim().min(2).max(500),
      }),
    )
    .max(12),
  editorialNotes: z.string().trim().min(2).max(1500),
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
        altText: truncateAtWord(sanitizePlainText(item.altText, 240), 155),
        title: truncateAtWord(sanitizePlainText(item.title, 180), 110),
        description: truncateAtWord(sanitizePlainText(item.description, 320), 220),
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
        truncateAtWord(sanitizePlainText(positional?.altText, 240), 155) ||
        `${product.name} - View ${idx + 1}`,
      title:
        matched?.title ||
        truncateAtWord(sanitizePlainText(positional?.title, 180), 110) ||
        `${product.name} Image ${idx + 1}`,
      description:
        matched?.description ||
        truncateAtWord(sanitizePlainText(positional?.description, 320), 220) ||
        `${product.name} photo from Revive Furniture Pakistan.`,
    }
  })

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

  const finalTitle = truncateAtWord(sanitizePlainText(data.seoTitle, 240), 115)
  const finalMeta = truncateAtWord(sanitizePlainText(data.metaDescription, 400), 240)
  const baseUrl = (process.env.NEXT_PUBLIC_BASE_URL || "https://revivefurniture.pk").replace(/\/$/, "")

  const sanitizedPayload: GeneratedSeoPayload = {
    seoTitle: finalTitle,
    metaDescription: finalMeta,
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
    searchIntent: truncateAtWord(sanitizePlainText(data.searchIntent, 200), 120),
    entities: Array.from(
      new Set(data.entities.map((e) => truncateAtWord(sanitizePlainText(e, 160), 90)).filter(Boolean)),
    ).slice(0, 15),
    userQuestions: data.userQuestions.map((q) => truncateAtWord(sanitizePlainText(q, 300), 200)).filter(Boolean).slice(0, 8),
    relatedSearchTerms: Array.from(
      new Set(
        (data.relatedSearchTerms?.length ? data.relatedSearchTerms : data.userQuestions)
          .map((q) => truncateAtWord(sanitizePlainText(q, 240), 160))
          .filter(Boolean),
      ),
    ).slice(0, 10),
    intentGaps: data.intentGaps.map((g) => truncateAtWord(sanitizePlainText(g, 300), 200)).filter(Boolean).slice(0, 8),
    shortDescription: truncateAtWord(sanitizePlainText(data.shortDescription, 900), 750),
    descriptionHtml: sanitizeSeoHtml(data.descriptionHtml),
    shouldRewriteDescription: Boolean(data.shouldRewriteDescription),
    descriptionRewriteReason: truncateAtWord(sanitizePlainText(data.descriptionRewriteReason, 500), 350),
    ogTitle: truncateAtWord(sanitizePlainText(data.ogTitle, 240), 115) || finalTitle,
    ogDescription: truncateAtWord(sanitizePlainText(data.ogDescription, 400), 240) || finalMeta,
    ogImage: product.images[0] || "",
    twitterTitle: truncateAtWord(sanitizePlainText(data.twitterTitle, 240), 115) || finalTitle,
    twitterDescription: truncateAtWord(sanitizePlainText(data.twitterDescription, 400), 240) || finalMeta,
    twitterImage: product.images[0] || "",
    canonicalUrl: `${baseUrl}/product/${product.slug}`,
    robotsIndex: product.robotsIndex !== false,
    robotsFollow: product.robotsFollow !== false,
    imageAltTexts: normalizedAlts,
    faqs: data.faqs
      .map((f) => ({
        question: truncateAtWord(sanitizePlainText(f.question, 300), 220),
        answer: truncateAtWord(sanitizePlainText(f.answer, 900), 650),
      }))
      .slice(0, 8),
    internalLinks: verifiedLinks,
    editorialNotes: truncateAtWord(sanitizePlainText(data.editorialNotes, 900), 600),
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
        targetId: sanitizePlainText(lnk.targetId, 100),
        targetTitle: truncateAtWord(sanitizePlainText(lnk.targetTitle, 240), 180),
        targetUrl: cleanPath,
        anchorText: truncateAtWord(sanitizePlainText(lnk.anchorText, 200), 120),
        relevanceReason: truncateAtWord(sanitizePlainText(lnk.relevanceReason, 400), 280),
      }
    })
    .filter((i): i is NonNullable<typeof i> => i !== null)
    .slice(0, 8)

  const seoTitle = truncateAtWord(sanitizePlainText(data.seoTitle, 240), 115)
  const metaDescription = truncateAtWord(sanitizePlainText(data.metaDescription, 400), 240)

  return {
    modelUsed: modelToUse,
    payload: {
      seoTitle,
      metaDescription,
      focusKeyword: truncateAtWord(sanitizePlainText(data.focusKeyword, 180), 100),
      secondaryKeywords: data.secondaryKeywords.map((k) => sanitizePlainText(k, 90)).filter(Boolean).slice(0, 10),
      longTailKeywords: data.longTailKeywords.map((k) => sanitizePlainText(k, 120)).filter(Boolean).slice(0, 10),
      semanticKeywords: data.semanticKeywords.map((k) => sanitizePlainText(k, 90)).filter(Boolean).slice(0, 12),
      searchIntent: truncateAtWord(sanitizePlainText(data.searchIntent, 200), 120),
      shortIntro: truncateAtWord(sanitizePlainText(data.shortIntro, 1200), 1000),
      seoContentHtml: sanitizeSeoHtml(data.seoContentHtml),
      ogTitle: truncateAtWord(sanitizePlainText(data.ogTitle, 240), 115) || seoTitle,
      ogDescription: truncateAtWord(sanitizePlainText(data.ogDescription, 400), 240) || metaDescription,
      twitterTitle: truncateAtWord(sanitizePlainText(data.twitterTitle, 240), 115) || seoTitle,
      twitterDescription: truncateAtWord(sanitizePlainText(data.twitterDescription, 400), 240) || metaDescription,
      robotsIndex: category.robotsIndex !== false,
      robotsFollow: category.robotsFollow !== false,
      relatedSearchTerms: (data.relatedSearchTerms || []).map((t) => sanitizePlainText(t, 160)).filter(Boolean).slice(0, 10),
      faqs: data.faqs
        .map((f) => ({
          question: truncateAtWord(sanitizePlainText(f.question, 300), 220),
          answer: truncateAtWord(sanitizePlainText(f.answer, 900), 650),
        }))
        .slice(0, 8),
      internalLinks: verifiedLinks,
      editorialNotes: truncateAtWord(sanitizePlainText(data.editorialNotes, 900), 600),
    },
  }
}

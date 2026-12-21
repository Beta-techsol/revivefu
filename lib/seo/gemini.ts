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

export type GeminiModelTier = "free_tier" | "paid_only" | "restricted"

export interface GeminiModelOption {
  id: string
  displayName: string
  freeTierEligible: boolean
  tier: GeminiModelTier
  availability: "available" | "restricted" | "unavailable" | "unknown"
  recommended?: boolean
  supportsGenerateContent: boolean
  inputTokenLimit?: number | null
  outputTokenLimit?: number | null
  note: string
}

export const CURATED_FREE_TIER_MODELS: GeminiModelOption[] = [
  {
    id: "gemini-4-hydrogen",
    displayName: "Gemini 4 Hydrogen",
    freeTierEligible: true,
    tier: "free_tier",
    availability: "unknown",
    recommended: true,
    supportsGenerateContent: true,
    note: "Recommended free-tier model for structured SEO analysis and natural product copywriting.",
  },
  {
    id: "gemini-3.5-flash-lite",
    displayName: "Gemini 3.5 Flash Lite",
    freeTierEligible: true,
    tier: "free_tier",
    availability: "unknown",
    recommended: true,
    supportsGenerateContent: true,
    note: "Fast, reliable lightweight free-tier model ideal for high-availability fallback.",
  },
  {
    id: "gemini-4-helium",
    displayName: "Gemini 4 Helium",
    freeTierEligible: true,
    tier: "free_tier",
    availability: "unknown",
    supportsGenerateContent: true,
    note: "Fast free-tier compatible Gemini 4 Flash model for structured JSON SEO generation.",
  },
  {
    id: "gemini-helium",
    displayName: "Gemini Helium",
    freeTierEligible: true,
    tier: "free_tier",
    availability: "unknown",
    supportsGenerateContent: true,
    note: "General-purpose free-tier Flash model for balanced SEO metadata and copywriting.",
  },
  {
    id: "gemini-3.5-flash",
    displayName: "Gemini 3.5 Flash",
    freeTierEligible: true,
    tier: "free_tier",
    availability: "unknown",
    supportsGenerateContent: true,
    note: "Balanced free-tier Flash model suitable for structured SEO generation.",
  },
  {
    id: "gemini-3.1-flash-lite",
    displayName: "Gemini 3.1 Flash Lite",
    freeTierEligible: true,
    tier: "free_tier",
    availability: "unknown",
    supportsGenerateContent: true,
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

const RESTRICTED_LEGACY_MODELS = new Set([
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.5-pro",
])

const PAID_ONLY_MODELS = new Set([
  "gemini-4-carbon",
  "gemini-4-neon",
  "gemini-4-argon",
  "gemini-3-pro-image",
  "gemini-nano-banana-2.1",
  "gemini-nano-banana-3",
  "gemini-3.1-flash-image",
  "gemini-3.1-flash-lite-image",
  "gemini-2.5-flash-image",
  "gemini-omni-1.2-flash",
  "gemini-omni-flash-preview",
  "genie-4",
  "lyria-4",
  "lyria-3.5",
  "lyria-3-clip-preview",
  "lyria-3-pro-preview",
])

const NON_TEXT_SEO_MODEL_REGEX =
  /(imagen|veo|lyria|embedding|embed|aqa|tts|audio|live|robotics|computer-use|image|omni|genie|banana|deep-research|decision|antigravity|medgemma|shieldgemma)/i

const FREE_TIER_FALLBACK_PRIORITY = [
  "gemini-3.5-flash-lite",
  "gemini-4-helium",
  "gemini-helium",
  "gemini-4-hydrogen",
  "gemini-3.5-flash",
  "gemini-3.1-flash-lite",
  "gemini-3.6-flash",
  "gemini-3.7-flash",
  "gemini-3.8-flash",
  "gemma-4-26b-a4b-it",
  "gemma-4-31b-it",
]

interface CachedModelCatalog {
  models: GeminiModelOption[]
  verificationNote: string
  fetchedAt: number
  liveCount: number
}

const MODEL_CATALOG_TTL_MS = 10 * 60 * 1000
const globalForGemini = globalThis as unknown as {
  __reviveGeminiModelCatalog?: CachedModelCatalog
}

export type GeminiErrorCode =
  | "GEMINI_UNAVAILABLE_503"
  | "GEMINI_SERVER_500"
  | "GEMINI_QUOTA_429"
  | "GEMINI_AUTH"
  | "GEMINI_MODEL_UNAVAILABLE"
  | "GEMINI_TIMEOUT"
  | "GEMINI_INVALID_JSON"
  | "GEMINI_SCHEMA_VALIDATION"
  | "GEMINI_ERROR"

export interface GeminiAttemptRecord {
  model: string
  attempt: number
  status: "succeeded" | "failed"
  errorCode?: string
  errorMessage?: string
  durationMs: number
  timestamp: string
}

export class GeminiStageError extends Error {
  code: GeminiErrorCode
  failedBeforeApiCall: boolean
  httpStatus?: number
  retryable: boolean
  fallbackEligible: boolean
  triedModels: GeminiAttemptRecord[]
  fallbackActivated: boolean
  fallbackReason: string | null

  constructor(
    message: string,
    code: GeminiErrorCode,
    failedBeforeApiCall = false,
    opts?: {
      httpStatus?: number
      retryable?: boolean
      fallbackEligible?: boolean
      triedModels?: GeminiAttemptRecord[]
      fallbackActivated?: boolean
      fallbackReason?: string | null
    },
  ) {
    super(message)
    this.name = "GeminiStageError"
    this.code = code
    this.failedBeforeApiCall = failedBeforeApiCall
    this.httpStatus = opts?.httpStatus
    this.retryable = opts?.retryable ?? false
    this.fallbackEligible = opts?.fallbackEligible ?? false
    this.triedModels = opts?.triedModels || []
    this.fallbackActivated = opts?.fallbackActivated ?? false
    this.fallbackReason = opts?.fallbackReason ?? null
  }
}

function normalizeModelId(id: string): string {
  return id.replace(/^models\//, "").trim()
}

function classifyModelTier(id: string): {
  tier: GeminiModelTier
  freeTierEligible: boolean
  availability: "available" | "restricted" | "unavailable" | "unknown"
  note: string
} {
  if (RESTRICTED_LEGACY_MODELS.has(id) || /^gemini-2\.5-/i.test(id)) {
    return {
      tier: "restricted",
      freeTierEligible: false,
      availability: "restricted",
      note: "Legacy Gemini 2.5 model — restricted for new API keys. Excluded from automatic fallback.",
    }
  }
  if (PAID_ONLY_MODELS.has(id) || /-pro$/i.test(id) || /carbon|neon|argon/i.test(id)) {
    return {
      tier: "paid_only",
      freeTierEligible: false,
      availability: "available",
      note: "Paid-tier model (may require billing). Excluded from automatic free-tier fallback.",
    }
  }
  const curated = CURATED_FREE_TIER_MODELS.find((c) => c.id === id)
  if (curated) {
    return {
      tier: "free_tier",
      freeTierEligible: true,
      availability: "available",
      note: curated.note,
    }
  }
  if (/^gemini-.*(flash|hydrogen|helium)|^gemma-4-/i.test(id)) {
    return {
      tier: "free_tier",
      freeTierEligible: true,
      availability: "available",
      note: "Free-tier compatible text generation model discovered from the Gemini API.",
    }
  }
  return {
    tier: "paid_only",
    freeTierEligible: false,
    availability: "unknown",
    note: "Model discovered from Gemini API (billing/quota eligibility may vary by account).",
  }
}

function sortDiscoveredModels(models: GeminiModelOption[]): GeminiModelOption[] {
  const tierOrder: Record<GeminiModelTier, number> = {
    free_tier: 0,
    restricted: 1,
    paid_only: 2,
  }
  return [...models].sort((a, b) => {
    if (tierOrder[a.tier] !== tierOrder[b.tier]) return tierOrder[a.tier] - tierOrder[b.tier]
    const ai = FREE_TIER_FALLBACK_PRIORITY.indexOf(a.id)
    const bi = FREE_TIER_FALLBACK_PRIORITY.indexOf(b.id)
    if (ai !== -1 && bi !== -1) return ai - bi
    if (ai !== -1) return -1
    if (bi !== -1) return 1
    return a.id.localeCompare(b.id)
  })
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim()
  if (!apiKey) {
    throw new GeminiStageError(
      "GEMINI_API_KEY environment variable is not configured.",
      "GEMINI_AUTH",
      true,
      { retryable: false, fallbackEligible: false },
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
  const clean = normalizeModelId(modelId)
  if (!clean) return { allowed: false, reason: "Model ID cannot be empty." }
  if (DEPRECATED_MODELS.has(clean)) {
    return { allowed: false, reason: `Model '${clean}' is deprecated and unsupported.` }
  }
  if (NON_TEXT_SEO_MODEL_REGEX.test(clean)) {
    return { allowed: false, reason: `Model '${clean}' is not a text SEO generation model.` }
  }
  if (RESTRICTED_LEGACY_MODELS.has(clean)) {
    return {
      allowed: false,
      reason: `Model '${clean}' is restricted for newer API keys. Choose an active free-tier model such as gemini-3.5-flash-lite or gemini-4-hydrogen.`,
    }
  }
  if (PAID_ONLY_MODELS.has(clean)) {
    return {
      allowed: false,
      reason: `Model '${clean}' requires a paid billing key. Choose a free-tier eligible model such as gemini-4-hydrogen, gemini-3.5-flash-lite, or gemini-4-helium.`,
    }
  }
  return { allowed: true }
}

export async function listVerifiedGeminiModels(options?: { refresh?: boolean }): Promise<{
  configured: boolean
  models: GeminiModelOption[]
  verificationNote: string
  fromCache?: boolean
  lastFetchedAt?: string | null
  counts: { freeTier: number; paidOnly: number; restricted: number }
}> {
  const refresh = Boolean(options?.refresh)
  const cached = globalForGemini.__reviveGeminiModelCatalog

  if (!process.env.GEMINI_API_KEY?.trim()) {
    const models = sortDiscoveredModels(CURATED_FREE_TIER_MODELS)
    return {
      configured: false,
      models,
      verificationNote: "GEMINI_API_KEY is not configured yet. Showing free-tier eligible defaults.",
      fromCache: false,
      lastFetchedAt: null,
      counts: {
        freeTier: models.filter((m) => m.tier === "free_tier").length,
        paidOnly: models.filter((m) => m.tier === "paid_only").length,
        restricted: models.filter((m) => m.tier === "restricted").length,
      },
    }
  }

  if (!refresh && cached && Date.now() - cached.fetchedAt < MODEL_CATALOG_TTL_MS) {
    return {
      configured: true,
      models: cached.models,
      verificationNote: cached.verificationNote,
      fromCache: true,
      lastFetchedAt: new Date(cached.fetchedAt).toISOString(),
      counts: {
        freeTier: cached.models.filter((m) => m.tier === "free_tier").length,
        paidOnly: cached.models.filter((m) => m.tier === "paid_only").length,
        restricted: cached.models.filter((m) => m.tier === "restricted").length,
      },
    }
  }

  try {
    const ai = getGeminiClient()
    const pager = await ai.models.list({ config: { pageSize: 100 } })
    const discovered: GeminiModelOption[] = []
    const seen = new Set<string>()
    let totalInspected = 0

    for await (const m of pager) {
      totalInspected++
      const id = normalizeModelId(String(m.name || ""))
      if (!id || seen.has(id)) continue

      const actions = Array.isArray((m as any).supportedActions)
        ? (m as any).supportedActions.map((a: unknown) => String(a))
        : []
      const supportsGenerateContent = actions.length === 0 ? true : actions.includes("generateContent")
      if (!supportsGenerateContent) continue
      if (DEPRECATED_MODELS.has(id)) continue
      if (NON_TEXT_SEO_MODEL_REGEX.test(id)) continue

      seen.add(id)
      const tierMeta = classifyModelTier(id)
      const curated = CURATED_FREE_TIER_MODELS.find((c) => c.id === id)
      const rawDisplay = String((m as any).displayName || "").trim()
      const displayName = rawDisplay || curated?.displayName || id

      discovered.push({
        id,
        displayName,
        freeTierEligible: tierMeta.freeTierEligible,
        tier: tierMeta.tier,
        availability: tierMeta.availability,
        recommended: id === "gemini-4-hydrogen" || id === "gemini-3.5-flash-lite",
        supportsGenerateContent: true,
        inputTokenLimit: Number((m as any).inputTokenLimit) || null,
        outputTokenLimit: Number((m as any).outputTokenLimit) || null,
        note:
          tierMeta.tier === "free_tier"
            ? `${tierMeta.note} (Listed by live Gemini API)`
            : tierMeta.note,
      })
    }

    const sorted = sortDiscoveredModels(discovered)
    if (sorted.length === 0) {
      throw new Error("Gemini API returned no compatible generateContent text models.")
    }

    const freeCount = sorted.filter((m) => m.tier === "free_tier").length
    const paidCount = sorted.filter((m) => m.tier === "paid_only").length
    const restrictedCount = sorted.filter((m) => m.tier === "restricted").length
    const note = `Loaded ${sorted.length} compatible generateContent model(s) from live Gemini API (${totalInspected} total inspected: ${freeCount} free-tier eligible, ${restrictedCount} restricted/legacy, ${paidCount} paid-tier).`

    globalForGemini.__reviveGeminiModelCatalog = {
      models: sorted,
      verificationNote: note,
      fetchedAt: Date.now(),
      liveCount: totalInspected,
    }

    return {
      configured: true,
      models: sorted,
      verificationNote: note,
      fromCache: false,
      lastFetchedAt: new Date().toISOString(),
      counts: { freeTier: freeCount, paidOnly: paidCount, restricted: restrictedCount },
    }
  } catch (err) {
    if (cached && cached.models.length > 0) {
      return {
        configured: true,
        models: cached.models,
        verificationNote: `Live model refresh failed (${redactErrorMessage(err)}); retaining last fetched list of ${cached.models.length} models.`,
        fromCache: true,
        lastFetchedAt: new Date(cached.fetchedAt).toISOString(),
        counts: {
          freeTier: cached.models.filter((m) => m.tier === "free_tier").length,
          paidOnly: cached.models.filter((m) => m.tier === "paid_only").length,
          restricted: cached.models.filter((m) => m.tier === "restricted").length,
        },
      }
    }

    const fallbackModels = sortDiscoveredModels(CURATED_FREE_TIER_MODELS)
    return {
      configured: true,
      models: fallbackModels,
      verificationNote: `Could not query live model catalog (${redactErrorMessage(err)}); showing default free-tier eligible models.`,
      fromCache: false,
      lastFetchedAt: null,
      counts: {
        freeTier: fallbackModels.filter((m) => m.tier === "free_tier").length,
        paidOnly: fallbackModels.filter((m) => m.tier === "paid_only").length,
        restricted: fallbackModels.filter((m) => m.tier === "restricted").length,
      },
    }
  }
}

export function buildModelFallbackChain(primaryModel: string, maxModels = 5): string[] {
  const cleanPrimary = normalizeModelId(primaryModel)
  const check = isAllowedGeminiModel(cleanPrimary)
  const start = check.allowed ? cleanPrimary : "gemini-4-hydrogen"

  const dynamicFreeIds = (globalForGemini.__reviveGeminiModelCatalog?.models || [])
    .filter((m) => m.tier === "free_tier" && m.supportsGenerateContent && !NON_TEXT_SEO_MODEL_REGEX.test(m.id))
    .map((m) => m.id)

  const ordered: string[] = []
  const pushUnique = (id: string) => {
    const c = normalizeModelId(id)
    if (!c || ordered.includes(c)) return
    if (DEPRECATED_MODELS.has(c) || RESTRICTED_LEGACY_MODELS.has(c) || PAID_ONLY_MODELS.has(c)) return
    if (NON_TEXT_SEO_MODEL_REGEX.test(c)) return
    ordered.push(c)
  }

  pushUnique(start)
  for (const id of FREE_TIER_FALLBACK_PRIORITY) {
    if (dynamicFreeIds.length > 0 && !dynamicFreeIds.includes(id)) continue
    pushUnique(id)
  }
  for (const id of dynamicFreeIds) {
    pushUnique(id)
  }
  if (ordered.length < 3) {
    for (const id of FREE_TIER_FALLBACK_PRIORITY) {
      pushUnique(id)
    }
  }

  return ordered.slice(0, Math.max(1, maxModels))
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
  onRequestSent?: (modelToUse: string, attempt: number, maxAttempts: number) => Promise<void> | void
  onRetry?: (info: {
    model: string
    attempt: number
    maxAttempts: number
    delayMs: number
    reason: string
    errorCode: GeminiErrorCode
  }) => Promise<void> | void
  onFallback?: (info: {
    fromModel: string
    toModel: string
    attempt: number
    maxAttempts: number
    reason: string
    errorCode: GeminiErrorCode
  }) => Promise<void> | void
  onAttemptFailed?: (record: GeminiAttemptRecord) => Promise<void> | void
  onResponseReceived?: (modelUsed: string) => Promise<void> | void
  onValidating?: (modelUsed: string) => Promise<void> | void
}

function classifyGeminiError(err: unknown, modelToUse: string): GeminiStageError {
  if (err instanceof GeminiStageError) {
    return err
  }
  const anyErr = err as { status?: number; code?: number; message?: string } | undefined
  const statusNum = Number(anyErr?.status || anyErr?.code || 0) || undefined
  const rawMsg = redactErrorMessage(err)

  if (statusNum === 401 || /401|UNAUTHENTICATED|API_KEY_INVALID|invalid api key/i.test(rawMsg)) {
    return new GeminiStageError(
      "Gemini API authentication failed. Verify GEMINI_API_KEY in environment variables.",
      "GEMINI_AUTH",
      false,
      { httpStatus: 401, retryable: false, fallbackEligible: false },
    )
  }
  if (statusNum === 403 || /403|PERMISSION_DENIED/i.test(rawMsg)) {
    return new GeminiStageError(
      "Gemini API authentication failed (permission denied). Verify GEMINI_API_KEY in environment variables.",
      "GEMINI_AUTH",
      false,
      { httpStatus: 403, retryable: false, fallbackEligible: false },
    )
  }
  if (statusNum === 503 || /503|UNAVAILABLE|high demand|overloaded|try again later/i.test(rawMsg)) {
    return new GeminiStageError(
      `Model '${modelToUse}' is temporarily unavailable due to high demand (503).`,
      "GEMINI_UNAVAILABLE_503",
      false,
      { httpStatus: 503, retryable: true, fallbackEligible: true },
    )
  }
  if (statusNum === 429 || /429|RESOURCE_EXHAUSTED|quota|rate limit/i.test(rawMsg)) {
    return new GeminiStageError(
      `Gemini API quota or rate limit reached for '${modelToUse}' (429).`,
      "GEMINI_QUOTA_429",
      false,
      { httpStatus: 429, retryable: true, fallbackEligible: true },
    )
  }
  if (
    statusNum === 500 ||
    statusNum === 502 ||
    statusNum === 504 ||
    /\b(500|502|504)\b|INTERNAL|BAD_GATEWAY|DEADLINE_EXCEEDED/i.test(rawMsg)
  ) {
    return new GeminiStageError(
      `Gemini temporary server error on '${modelToUse}' (${statusNum || "5xx"}).`,
      "GEMINI_SERVER_500",
      false,
      { httpStatus: statusNum || 500, retryable: true, fallbackEligible: true },
    )
  }
  if (statusNum === 404 || /404|NOT_FOUND|no longer available/i.test(rawMsg)) {
    return new GeminiStageError(
      `Gemini model '${modelToUse}' is unavailable or not supported on this API key (404).`,
      "GEMINI_MODEL_UNAVAILABLE",
      false,
      { httpStatus: 404, retryable: false, fallbackEligible: true },
    )
  }
  if (/timeout|timed out|abort/i.test(rawMsg)) {
    return new GeminiStageError(
      `Gemini model '${modelToUse}' timed out waiting for a response.`,
      "GEMINI_TIMEOUT",
      false,
      { retryable: false, fallbackEligible: true },
    )
  }
  return new GeminiStageError(
    `Gemini generation failed on '${modelToUse}': ${rawMsg}`,
    "GEMINI_ERROR",
    false,
    { httpStatus: statusNum, retryable: true, fallbackEligible: true },
  )
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)))
}

function computeBackoffWithJitter(retryIndex: number, maxAllowedMs: number): number {
  const base = 650 * Math.pow(2, retryIndex)
  const jitter = Math.floor(Math.random() * 450)
  return Math.min(maxAllowedMs, base + jitter)
}

async function executeGeminiJsonWithFallback<T>(params: {
  ai: GoogleGenAI
  primaryModel: string
  contents: string
  systemInstruction: string
  responseSchema: Record<string, unknown>
  validator: (parsedRaw: unknown) => { success: true; data: T } | { success: false; errorMessage: string }
  timeoutMs: number
  hooks?: GeminiGenerationHooks
  allowSchemaFallback?: boolean
  fallbackModelsOverride?: string[]
}): Promise<{
  data: T
  modelUsed: string
  triedModels: GeminiAttemptRecord[]
  fallbackActivated: boolean
  fallbackReason: string | null
  attemptsCount: number
}> {
  const { ai, primaryModel, contents, systemInstruction, responseSchema, validator, hooks } = params
  const deadlineAt = Date.now() + Math.max(8000, params.timeoutMs)

  const chain = params.fallbackModelsOverride?.length
    ? params.fallbackModelsOverride.map(normalizeModelId).filter(Boolean)
    : buildModelFallbackChain(primaryModel, 5)

  const maxTotalAttempts = Math.min(6, Math.max(chain.length, 4))
  const triedModels: GeminiAttemptRecord[] = []
  let totalAttempts = 0
  let fallbackActivated = false
  let fallbackReason: string | null = null
  let lastError: GeminiStageError | null = null

  for (let mIdx = 0; mIdx < chain.length; mIdx++) {
    const model = chain[mIdx]
    const isGemma = /^gemma-/i.test(model)
    const maxAttemptsForThisModel = mIdx === 0 ? 2 : 1

    for (let localAttempt = 0; localAttempt < maxAttemptsForThisModel; localAttempt++) {
      if (totalAttempts >= maxTotalAttempts) break

      const remainingMs = deadlineAt - Date.now()
      if (remainingMs < 4000) {
        lastError =
          lastError ||
          new GeminiStageError(
            "Gemini execution budget reached before receiving a valid response. Safe to retry.",
            "GEMINI_TIMEOUT",
            false,
          )
        break
      }

      if (mIdx > 0 && localAttempt === 0) {
        fallbackActivated = true
        const prevModel = chain[mIdx - 1]
        const reason = lastError?.message || `Switching from ${prevModel} to ${model}.`
        fallbackReason = reason
        await hooks?.onFallback?.({
          fromModel: prevModel,
          toModel: model,
          attempt: totalAttempts + 1,
          maxAttempts: maxTotalAttempts,
          reason,
          errorCode: lastError?.code || "GEMINI_UNAVAILABLE_503",
        })
      }

      totalAttempts++
      const attemptStart = Date.now()
      const modelsLeft = Math.max(1, chain.length - mIdx)
      const fairShare = Math.floor(remainingMs / Math.min(modelsLeft, 2))
      const perAttemptTimeoutMs = Math.max(4500, Math.min(20000, fairShare, remainingMs - 1000))

      await hooks?.onRequestSent?.(model, totalAttempts, maxTotalAttempts)

      let timeoutHandle: ReturnType<typeof setTimeout> | undefined
      try {
        const generateConfig: Record<string, unknown> = {
          systemInstruction,
          responseMimeType: "application/json",
        }
        if (!isGemma || params.allowSchemaFallback === false) {
          generateConfig.responseSchema = responseSchema
        }

        const effectiveContents = isGemma
          ? `${contents}\n\nIMPORTANT: Return ONLY a single valid JSON object matching every required key in the schema above, with no markdown fences or extra text.`
          : contents

        const generatePromise = ai.models.generateContent({
          model,
          contents: effectiveContents,
          config: generateConfig,
        })

        const timeoutPromise = new Promise<never>((_, reject) => {
          timeoutHandle = setTimeout(() => {
            reject(
              new GeminiStageError(
                `Gemini model '${model}' did not respond within ${Math.round(perAttemptTimeoutMs / 1000)}s.`,
                "GEMINI_TIMEOUT",
                false,
                { retryable: false, fallbackEligible: true },
              ),
            )
          }, perAttemptTimeoutMs)
        })

        const response = await Promise.race([generatePromise, timeoutPromise])
        const responseText = response.text
        await hooks?.onResponseReceived?.(model)

        if (!responseText || !responseText.trim()) {
          throw new GeminiStageError(
            `Gemini model '${model}' returned an empty response.`,
            "GEMINI_INVALID_JSON",
            false,
            { retryable: true, fallbackEligible: true },
          )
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
            `Gemini model '${model}' returned malformed JSON.`,
            "GEMINI_INVALID_JSON",
            false,
            { retryable: true, fallbackEligible: true },
          )
        }

        await hooks?.onValidating?.(model)

        const validated = validator(parsedRaw)
        if (!validated.success) {
          throw new GeminiStageError(
            `AI output failed schema validation: ${validated.errorMessage}`,
            "GEMINI_SCHEMA_VALIDATION",
            false,
            { retryable: false, fallbackEligible: true },
          )
        }

        triedModels.push({
          model,
          attempt: totalAttempts,
          status: "succeeded",
          durationMs: Math.max(1, Date.now() - attemptStart),
          timestamp: new Date().toISOString(),
        })

        return {
          data: validated.data,
          modelUsed: model,
          triedModels,
          fallbackActivated,
          fallbackReason,
          attemptsCount: totalAttempts,
        }
      } catch (rawErr) {
        const classified = classifyGeminiError(rawErr, model)
        lastError = classified
        const record: GeminiAttemptRecord = {
          model,
          attempt: totalAttempts,
          status: "failed",
          errorCode: classified.code,
          errorMessage: classified.message,
          durationMs: Math.max(1, Date.now() - attemptStart),
          timestamp: new Date().toISOString(),
        }
        triedModels.push(record)
        await hooks?.onAttemptFailed?.(record)

        if (classified.code === "GEMINI_AUTH") {
          throw new GeminiStageError(classified.message, "GEMINI_AUTH", false, {
            httpStatus: classified.httpStatus,
            triedModels,
            fallbackActivated,
            fallbackReason,
          })
        }

        const canRetrySameModel =
          classified.retryable &&
          localAttempt + 1 < maxAttemptsForThisModel &&
          totalAttempts < maxTotalAttempts &&
          deadlineAt - Date.now() > 6000

        if (canRetrySameModel) {
          const delayMs = computeBackoffWithJitter(localAttempt, Math.min(2500, deadlineAt - Date.now() - 4500))
          await hooks?.onRetry?.({
            model,
            attempt: totalAttempts + 1,
            maxAttempts: maxTotalAttempts,
            delayMs,
            reason: classified.message,
            errorCode: classified.code,
          })
          await sleep(delayMs)
          continue
        }

        if (!classified.fallbackEligible) {
          throw new GeminiStageError(classified.message, classified.code, false, {
            httpStatus: classified.httpStatus,
            triedModels,
            fallbackActivated,
            fallbackReason,
          })
        }
        break
      } finally {
        if (timeoutHandle) clearTimeout(timeoutHandle)
      }
    }
  }

  const finalCode: GeminiErrorCode = lastError?.code || "GEMINI_UNAVAILABLE_503"
  const modelsSummary = Array.from(new Set(triedModels.map((t) => t.model))).join(", ")
  const finalMessage =
    finalCode === "GEMINI_UNAVAILABLE_503"
      ? `All attempted Gemini models (${modelsSummary || primaryModel}) are temporarily unavailable due to high demand (503). Today's slot was NOT consumed — please try again shortly or choose another model.`
      : lastError?.message || `Gemini generation failed across attempted models (${modelsSummary}).`

  throw new GeminiStageError(finalMessage, finalCode, false, {
    httpStatus: lastError?.httpStatus,
    triedModels,
    fallbackActivated,
    fallbackReason,
  })
}

export async function generateProductSeoWithGemini(params: {
  product: ProductSeoSnapshot
  research: KeywordResearchData
  linkContext: CatalogLinkContext
  settings: SeoSettings
  timeoutMs?: number
  hooks?: GeminiGenerationHooks
  fallbackModelsOverride?: string[]
}): Promise<{
  payload: GeneratedSeoPayload
  modelUsed: string
  triedModels: GeminiAttemptRecord[]
  fallbackActivated: boolean
  fallbackReason: string | null
  attemptsCount: number
}> {
  const { product, research, linkContext, settings, hooks } = params

  const modelCheck = isAllowedGeminiModel(settings.geminiModel)
  const modelToUse = modelCheck.allowed ? normalizeModelId(settings.geminiModel) : "gemini-4-hydrogen"
  const timeoutMs = Math.max(
    10000,
    params.timeoutMs ?? (Number(process.env.GEMINI_REQUEST_TIMEOUT_MS) || 46000),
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

  const productSchema = {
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
  }

  const execRes = await executeGeminiJsonWithFallback({
    ai,
    primaryModel: modelToUse,
    contents: `Analyze this furniture product for the Pakistan market and produce comprehensive, grounded SEO metadata, social tags, long-form copy, image SEO, FAQs, and verified internal links as structured JSON.\n\nINPUT DATA:\n${JSON.stringify(promptPayload, null, 2)}`,
    systemInstruction,
    responseSchema: productSchema,
    validator: (parsedRaw) => {
      const validated = generatedPayloadSchema.safeParse(parsedRaw)
      if (!validated.success) {
        const firstIssue = validated.error.issues[0]
        const issuePath = firstIssue?.path?.length ? `${firstIssue.path.join(".")}: ` : ""
        return { success: false, errorMessage: `${issuePath}${firstIssue?.message || "invalid structure"}` }
      }
      return { success: true, data: validated.data }
    },
    timeoutMs,
    hooks,
    fallbackModelsOverride: params.fallbackModelsOverride,
  })

  const data = execRes.data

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

  return {
    payload: sanitizedPayload,
    modelUsed: execRes.modelUsed,
    triedModels: execRes.triedModels,
    fallbackActivated: execRes.fallbackActivated,
    fallbackReason: execRes.fallbackReason,
    attemptsCount: execRes.attemptsCount,
  }
}

export async function generateCategorySeoWithGemini(params: {
  category: CategorySeoSnapshot
  linkContext: CatalogLinkContext
  settings: SeoSettings
  timeoutMs?: number
  hooks?: GeminiGenerationHooks
  fallbackModelsOverride?: string[]
}): Promise<{
  payload: CategorySeoPayload
  modelUsed: string
  triedModels: GeminiAttemptRecord[]
  fallbackActivated: boolean
  fallbackReason: string | null
  attemptsCount: number
}> {
  const { category, linkContext, settings, hooks } = params
  const modelCheck = isAllowedGeminiModel(settings.geminiModel)
  const modelToUse = modelCheck.allowed ? normalizeModelId(settings.geminiModel) : "gemini-4-hydrogen"
  const timeoutMs = Math.max(10000, params.timeoutMs ?? 46000)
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

  const categorySchema = {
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
  }

  const execRes = await executeGeminiJsonWithFallback({
    ai,
    primaryModel: modelToUse,
    contents: `Generate complete Category SEO metadata, intro copy (100-150 words), detailed category buying guide HTML (400-650 words using h2/h3/p/ul/li/strong), 5-8 FAQs, OG/Twitter tags, and verified internal links for this category.\n\nINPUT DATA:\n${JSON.stringify(promptPayload, null, 2)}`,
    systemInstruction,
    responseSchema: categorySchema,
    validator: (parsedRaw) => {
      const validated = categoryPayloadSchema.safeParse(parsedRaw)
      if (!validated.success) {
        const firstIssue = validated.error.issues[0]
        return {
          success: false,
          errorMessage: `${firstIssue?.path?.join(".") || ""}: ${firstIssue?.message || "invalid structure"}`,
        }
      }
      return { success: true, data: validated.data }
    },
    timeoutMs,
    hooks,
    fallbackModelsOverride: params.fallbackModelsOverride,
  })

  const data = execRes.data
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
    modelUsed: execRes.modelUsed,
    triedModels: execRes.triedModels,
    fallbackActivated: execRes.fallbackActivated,
    fallbackReason: execRes.fallbackReason,
    attemptsCount: execRes.attemptsCount,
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

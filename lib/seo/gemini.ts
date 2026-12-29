import { GoogleGenAI } from "@google/genai"
import { z } from "zod"
import { getModelHealthMap, recordModelAttemptOutcome } from "./db"
import {
  buildMasterSeoPromptPayload,
  buildMasterSeoSystemInstruction,
  buildMasterSeoUserPrompt,
} from "./master-prompt"
import { redactErrorMessage, sanitizeInternalPath, sanitizePlainText, sanitizeSeoHtml } from "./security"
import { SEO_FIELD_LIMITS } from "./validation"
import type { CatalogLinkContext } from "./keyword-research"
import type {
  CategorySeoPayload,
  CategorySeoSnapshot,
  GeminiModelHealthRecord,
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
    availability: "available",
    recommended: true,
    supportsGenerateContent: true,
    note: "Recommended capable model for rich long-form SEO research & copywriting (live-verified ~10s full payload; auto-cooldown protects against demand spikes).",
  },
  {
    id: "gemini-helium",
    displayName: "Gemini Helium",
    freeTierEligible: true,
    tier: "free_tier",
    availability: "available",
    supportsGenerateContent: true,
    note: "Capable balanced free-tier model for structured SEO generation (live-verified with thinking_level: low).",
  },
  {
    id: "gemini-4-helium",
    displayName: "Gemini 4 Helium",
    freeTierEligible: true,
    tier: "free_tier",
    availability: "unknown",
    supportsGenerateContent: true,
    note: "Capable Gemini 4 model for structured SEO generation (may experience intermittent high-latency spikes).",
  },
  {
    id: "gemini-3.5-flash",
    displayName: "Gemini 3.5 Flash",
    freeTierEligible: true,
    tier: "free_tier",
    availability: "unknown",
    supportsGenerateContent: true,
    note: "Balanced free-tier Flash model for structured SEO copywriting.",
  },
  {
    id: "gemini-3.5-flash-lite",
    displayName: "Gemini 3.5 Flash Lite",
    freeTierEligible: true,
    tier: "free_tier",
    availability: "available",
    supportsGenerateContent: true,
    note: "High-availability fast Lite fallback (live-verified <1s TTFB; used automatically when capable models cool down).",
  },
  {
    id: "gemini-3.1-flash-lite",
    displayName: "Gemini 3.1 Flash Lite",
    freeTierEligible: true,
    tier: "free_tier",
    availability: "available",
    supportsGenerateContent: true,
    note: "Secondary fast Lite fallback for maximum uptime during peak Gemini demand.",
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

// Capable models prioritized for SEO research & long-form copy; fast Lite models strictly serve as reliable fallback.
const CAPABLE_PRIORITY_MODELS = [
  "gemini-4-hydrogen",
  "gemini-helium",
  "gemini-4-helium",
  "gemini-3.5-flash",
]

const LITE_FALLBACK_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
]

const FREE_TIER_FALLBACK_PRIORITY = [
  ...CAPABLE_PRIORITY_MODELS,
  ...LITE_FALLBACK_MODELS,
]

export function getModelCapabilityTier(model: string): "capable" | "lite" {
  const normalized = normalizeModelId(model)
  return /flash-lite|-lite$/i.test(normalized) ? "lite" : "capable"
}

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

export function buildModelFallbackChain(primaryModel: string, maxModels = 4): string[] {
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
  // Always try at most one capable peer before dropping to fast Lite fallback
  for (const id of CAPABLE_PRIORITY_MODELS) {
    if (dynamicFreeIds.length > 0 && !dynamicFreeIds.includes(id)) continue
    pushUnique(id)
    if (ordered.length >= 2 && getModelCapabilityTier(start) === "capable") break
  }
  for (const id of LITE_FALLBACK_MODELS) {
    if (dynamicFreeIds.length > 0 && !dynamicFreeIds.includes(id)) continue
    pushUnique(id)
  }
  if (ordered.length < 3) {
    for (const id of FREE_TIER_FALLBACK_PRIORITY) {
      pushUnique(id)
    }
  }

  return ordered.slice(0, Math.max(1, maxModels))
}

export interface SmartModelExecutionPlan {
  models: string[]
  skippedCooldownModels: Array<{ model: string; reason: string; cooldownUntil: string }>
  fallbackPreSelectedReason: string | null
}

export function buildSmartModelExecutionPlan(params: {
  primaryModel: string
  healthMap: Record<string, GeminiModelHealthRecord>
  maxModels?: number
  fallbackModelsOverride?: string[]
}): SmartModelExecutionPlan {
  const maxModels = Math.max(1, params.maxModels ?? 3)
  if (params.fallbackModelsOverride?.length) {
    return {
      models: params.fallbackModelsOverride.map(normalizeModelId).filter(Boolean).slice(0, 5),
      skippedCooldownModels: [],
      fallbackPreSelectedReason: null,
    }
  }

  const baseChain = buildModelFallbackChain(params.primaryModel, 6)
  // Also guarantee both reliable Lite models are available as safety net
  for (const lite of LITE_FALLBACK_MODELS) {
    if (!baseChain.includes(lite)) baseChain.push(lite)
  }

  const nowMs = Date.now()
  const skippedCooldownModels: Array<{ model: string; reason: string; cooldownUntil: string }> = []
  const healthyCapable: string[] = []
  const healthyLite: string[] = []
  const cleanPrimary = normalizeModelId(params.primaryModel)

  for (const m of baseChain) {
    const health = params.healthMap[m]
    const cooldownMs = health?.cooldownUntil ? new Date(health.cooldownUntil).getTime() : 0
    if (cooldownMs > nowMs) {
      skippedCooldownModels.push({
        model: m,
        reason: health?.lastErrorCode || "RECENT_FAILURE",
        cooldownUntil: health!.cooldownUntil!,
      })
      continue
    }
    if (getModelCapabilityTier(m) === "lite") healthyLite.push(m)
    else healthyCapable.push(m)
  }

  const scoreForSort = (m: string) => {
    const h = params.healthMap[m]
    const isPrimary = m === cleanPrimary ? 1000 : 0
    const rate = h?.successRate ?? 75 // neutral prior for untested models
    const latencyBonus = h?.avgLatencyMs ? Math.max(0, 200 - Math.round(h.avgLatencyMs / 250)) : 50
    return isPrimary + rate * 2 + latencyBonus
  }

  healthyCapable.sort((a, b) => scoreForSort(b) - scoreForSort(a))
  healthyLite.sort((a, b) => scoreForSort(b) - scoreForSort(a))

  const finalModels: string[] = []
  const primaryIsHealthy =
    healthyCapable.includes(cleanPrimary) || healthyLite.includes(cleanPrimary)

  if (primaryIsHealthy) {
    finalModels.push(cleanPrimary)
  }

  if (getModelCapabilityTier(cleanPrimary) === "lite") {
    // Respect explicit Lite choice: try healthy Lite models first, then capable models if needed
    for (const m of [...healthyLite, ...healthyCapable]) {
      if (!finalModels.includes(m)) finalModels.push(m)
    }
  } else {
    // Capable primary: try primary first (already added if healthy), then 1 other healthy capable model
    // ONLY if primary was skipped in cooldown; otherwise pivot straight to fast Lite fallbacks so
    // a single stalled capable model never burns the entire serverless timeout window!
    if (!primaryIsHealthy) {
      for (const m of healthyCapable.slice(0, 1)) {
        if (!finalModels.includes(m)) finalModels.push(m)
      }
    }
    for (const m of healthyLite.slice(0, 2)) {
      if (!finalModels.includes(m)) finalModels.push(m)
    }
    for (const m of healthyCapable) {
      if (!finalModels.includes(m)) finalModels.push(m)
    }
  }

  // Never deadlock if every model happens to be in cooldown simultaneously:
  // pick the soonest-to-expire model plus gemini-3.5-flash-lite as recovery probe.
  if (finalModels.length === 0) {
    const sortedByExpiry = [...baseChain].sort((a, b) => {
      const aExp = params.healthMap[a]?.cooldownUntil ? new Date(params.healthMap[a].cooldownUntil!).getTime() : 0
      const bExp = params.healthMap[b]?.cooldownUntil ? new Date(params.healthMap[b].cooldownUntil!).getTime() : 0
      return aExp - bExp
    })
    finalModels.push(sortedByExpiry[0] || "gemini-3.5-flash-lite")
    if (!finalModels.includes("gemini-3.5-flash-lite")) finalModels.push("gemini-3.5-flash-lite")
  } else if (
    !finalModels.some((m) => getModelCapabilityTier(m) === "lite") &&
    finalModels.length < maxModels
  ) {
    finalModels.push("gemini-3.5-flash-lite")
  }

  const trimmed = finalModels.slice(0, maxModels)
  const primarySkipped = skippedCooldownModels.find((s) => s.model === cleanPrimary)
  const fallbackPreSelectedReason = primarySkipped
    ? `Skipped ${cleanPrimary} (cooling down after ${primarySkipped.reason}); starting directly with healthy model ${trimmed[0]}.`
    : null

  return {
    models: trimmed,
    skippedCooldownModels,
    fallbackPreSelectedReason,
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
  suggestedSlug: z.string().trim().max(220).optional().default(""),
  features: z.array(z.string().trim().min(2).max(300)).max(12).optional().default([]),
  benefits: z.array(z.string().trim().min(2).max(350)).max(10).optional().default([]),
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

export interface GeminiContentDelta {
  model: string
  activeField: string | null
  partialPayload: Partial<GeneratedSeoPayload>
  charsReceived: number
  elapsedMs: number
}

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
  onSkippedCooldown?: (info: { skippedModels: Array<{ model: string; reason: string; cooldownUntil: string }>; reason: string | null }) => Promise<void> | void
  onContentDelta?: (delta: GeminiContentDelta) => Promise<void> | void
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

function decodeJsonStringFragment(fragment: string): string {
  let out = ""
  for (let i = 0; i < fragment.length; i++) {
    const ch = fragment[i]
    if (ch !== "\\") {
      out += ch
      continue
    }
    if (i + 1 >= fragment.length) break
    const next = fragment[i + 1]
    if (next === '"') {
      out += '"'
      i++
    } else if (next === "\\") {
      out += "\\"
      i++
    } else if (next === "/") {
      out += "/"
      i++
    } else if (next === "n") {
      out += "\n"
      i++
    } else if (next === "r") {
      out += "\r"
      i++
    } else if (next === "t") {
      out += "\t"
      i++
    } else if (next === "b") {
      out += "\b"
      i++
    } else if (next === "f") {
      out += "\f"
      i++
    } else if (next === "u") {
      const hex = fragment.slice(i + 2, i + 6)
      if (/^[0-9a-fA-F]{4}$/.test(hex)) {
        out += String.fromCharCode(parseInt(hex, 16))
        i += 5
      } else {
        break
      }
    } else {
      out += next
      i++
    }
  }
  return out
}

const STREAM_STRING_FIELDS = [
  "seoTitle",
  "metaDescription",
  "focusKeyword",
  "suggestedSlug",
  "searchIntent",
  "shortDescription",
  "descriptionHtml",
  "descriptionRewriteReason",
  "ogTitle",
  "ogDescription",
  "twitterTitle",
  "twitterDescription",
  "editorialNotes",
] as const

const STREAM_STRING_ARRAY_FIELDS = [
  "secondaryKeywords",
  "longTailKeywords",
  "semanticKeywords",
  "entities",
  "userQuestions",
  "relatedSearchTerms",
  "intentGaps",
  "features",
  "benefits",
] as const

function extractRawJsonStringField(
  rawText: string,
  field: string,
): { value: string; complete: boolean } | null {
  const keyNeedle = `"${field}"`
  let searchFrom = 0
  while (searchFrom < rawText.length) {
    const idx = rawText.indexOf(keyNeedle, searchFrom)
    if (idx === -1) return null
    let cursor = idx + keyNeedle.length
    while (cursor < rawText.length && /\s/.test(rawText[cursor])) cursor++
    if (rawText[cursor] !== ":") {
      searchFrom = idx + keyNeedle.length
      continue
    }
    cursor++
    while (cursor < rawText.length && /\s/.test(rawText[cursor])) cursor++
    if (rawText[cursor] !== '"') return null
    cursor++
    let i = cursor
    let escaped = false
    while (i < rawText.length) {
      const ch = rawText[i]
      if (escaped) {
        escaped = false
      } else if (ch === "\\") {
        escaped = true
      } else if (ch === '"') {
        return {
          value: decodeJsonStringFragment(rawText.slice(cursor, i)),
          complete: true,
        }
      }
      i++
    }
    return {
      value: decodeJsonStringFragment(rawText.slice(cursor)),
      complete: false,
    }
  }
  return null
}

function extractRawJsonStringArrayField(rawText: string, field: string): { items: string[]; complete: boolean } | null {
  const keyNeedle = `"${field}"`
  const idx = rawText.indexOf(keyNeedle)
  if (idx === -1) return null
  let cursor = idx + keyNeedle.length
  while (cursor < rawText.length && /\s/.test(rawText[cursor])) cursor++
  if (rawText[cursor] !== ":") return null
  cursor++
  while (cursor < rawText.length && /\s/.test(rawText[cursor])) cursor++
  if (rawText[cursor] !== "[") return null
  cursor++

  const items: string[] = []
  let i = cursor
  let complete = false
  while (i < rawText.length) {
    while (i < rawText.length && /[\s,]/.test(rawText[i])) i++
    if (i >= rawText.length) break
    if (rawText[i] === "]") {
      complete = true
      break
    }
    if (rawText[i] !== '"') break
    i++
    const start = i
    let escaped = false
    let closed = false
    while (i < rawText.length) {
      const ch = rawText[i]
      if (escaped) {
        escaped = false
      } else if (ch === "\\") {
        escaped = true
      } else if (ch === '"') {
        const val = decodeJsonStringFragment(rawText.slice(start, i)).trim()
        if (val) items.push(val)
        i++
        closed = true
        break
      }
      i++
    }
    if (!closed) {
      const partial = decodeJsonStringFragment(rawText.slice(start)).trim()
      if (partial) items.push(partial)
      break
    }
  }
  return items.length > 0 || complete ? { items, complete } : null
}

function extractRawJsonObjectArrayField<T>(rawText: string, field: string): { items: T[]; complete: boolean } | null {
  const keyNeedle = `"${field}"`
  const idx = rawText.indexOf(keyNeedle)
  if (idx === -1) return null
  let cursor = idx + keyNeedle.length
  while (cursor < rawText.length && /\s/.test(rawText[cursor])) cursor++
  if (rawText[cursor] !== ":") return null
  cursor++
  while (cursor < rawText.length && /\s/.test(rawText[cursor])) cursor++
  if (rawText[cursor] !== "[") return null
  cursor++

  const items: T[] = []
  let i = cursor
  let complete = false
  while (i < rawText.length) {
    while (i < rawText.length && /[\s,]/.test(rawText[i])) i++
    if (i >= rawText.length) break
    if (rawText[i] === "]") {
      complete = true
      break
    }
    if (rawText[i] !== "{") break
    const objStart = i
    let depth = 0
    let inStr = false
    let escaped = false
    let closed = false
    while (i < rawText.length) {
      const ch = rawText[i]
      if (inStr) {
        if (escaped) escaped = false
        else if (ch === "\\") escaped = true
        else if (ch === '"') inStr = false
      } else {
        if (ch === '"') inStr = true
        else if (ch === "{") depth++
        else if (ch === "}") {
          depth--
          if (depth === 0) {
            const snippet = rawText.slice(objStart, i + 1)
            try {
              items.push(JSON.parse(snippet) as T)
            } catch {
              // ignore incomplete object
            }
            i++
            closed = true
            break
          }
        }
      }
      i++
    }
    if (!closed) break
  }
  return items.length > 0 || complete ? { items, complete } : null
}

export function extractPartialSeoJson(rawText: string): {
  partialPayload: Partial<GeneratedSeoPayload>
  activeField: string | null
} {
  const partial: Partial<GeneratedSeoPayload> = {}
  let activeField: string | null = null

  for (const field of STREAM_STRING_FIELDS) {
    const res = extractRawJsonStringField(rawText, field)
    if (res) {
      if (field === "descriptionHtml") {
        partial[field] = res.complete ? sanitizeSeoHtml(res.value) : res.value
      } else {
        ;(partial as Record<string, unknown>)[field] = res.value
      }
      if (!res.complete) activeField = field
    }
  }

  for (const field of STREAM_STRING_ARRAY_FIELDS) {
    const res = extractRawJsonStringArrayField(rawText, field)
    if (res) {
      ;(partial as Record<string, unknown>)[field] = res.items
      if (!res.complete && !activeField) activeField = field
    }
  }

  const faqsRes = extractRawJsonObjectArrayField<{ question?: string; answer?: string }>(rawText, "faqs")
  if (faqsRes && faqsRes.items.length > 0) {
    partial.faqs = faqsRes.items
      .filter((f) => typeof f.question === "string" && typeof f.answer === "string")
      .map((f) => ({ question: String(f.question), answer: String(f.answer) }))
    if (!faqsRes.complete && !activeField) activeField = "faqs"
  }

  const altsRes = extractRawJsonObjectArrayField<{
    imageUrl?: string
    altText?: string
    title?: string
    description?: string
  }>(rawText, "imageAltTexts")
  if (altsRes && altsRes.items.length > 0) {
    partial.imageAltTexts = altsRes.items
      .filter((a) => typeof a.imageUrl === "string" && typeof a.altText === "string")
      .map((a) => ({
        imageUrl: String(a.imageUrl),
        altText: String(a.altText),
        title: typeof a.title === "string" ? a.title : "",
        description: typeof a.description === "string" ? a.description : "",
      }))
    if (!altsRes.complete && !activeField) activeField = "imageAltTexts"
  }

  const linksRes = extractRawJsonObjectArrayField<{
    targetType?: "category" | "product" | "blog"
    targetId?: string
    targetTitle?: string
    targetUrl?: string
    anchorText?: string
    relevanceReason?: string
  }>(rawText, "internalLinks")
  if (linksRes && linksRes.items.length > 0) {
    partial.internalLinks = linksRes.items
      .filter((l) => typeof l.targetUrl === "string" && typeof l.anchorText === "string")
      .map((l) => ({
        targetType: l.targetType === "category" || l.targetType === "blog" ? l.targetType : "product",
        targetId: String(l.targetId || ""),
        targetTitle: String(l.targetTitle || l.anchorText || ""),
        targetUrl: String(l.targetUrl || ""),
        anchorText: String(l.anchorText || ""),
        relevanceReason: String(l.relevanceReason || ""),
      }))
    if (!linksRes.complete && !activeField) activeField = "internalLinks"
  }

  if (!activeField && rawText.length > 0) {
    const keyMatches = Array.from(rawText.matchAll(/"([a-zA-Z0-9_]+)"\s*:/g))
    if (keyMatches.length > 0) {
      activeField = keyMatches[keyMatches.length - 1][1]
    }
  }

  return { partialPayload: partial, activeField }
}

function getGenerationConfigForModel(model: string): Record<string, unknown> | undefined {
  const normalized = normalizeModelId(model)
  // Live-verified: Lite models are fastest (<1s TTFB) with thinking_level omitted.
  if (/flash-lite|-lite$/i.test(normalized)) {
    return undefined
  }
  // Live-verified: gemini-4-hydrogen & gemini-helium work reliably with thinking_level: "low".
  if (
    normalized === "gemini-4-helium" ||
    normalized === "gemini-4-hydrogen" ||
    normalized === "gemini-helium" ||
    normalized === "gemini-3.5-flash" ||
    /^gemini-3\.[678]-flash$/i.test(normalized)
  ) {
    return { thinking_level: "low" }
  }
  return undefined
}

function repairAndParseJson(rawText: string): { ok: true; value: unknown } | { ok: false } {
  const stripped = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim()

  if (!stripped) return { ok: false }

  try {
    return { ok: true, value: JSON.parse(stripped) }
  } catch {
    // Attempt safe structural repair: extract outermost {...} and remove trailing commas before } or ]
  }

  const firstBrace = stripped.indexOf("{")
  const lastBrace = stripped.lastIndexOf("}")
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const candidate = stripped
      .slice(firstBrace, lastBrace + 1)
      .replace(/,\s*([}\]])/g, "$1")
    try {
      return { ok: true, value: JSON.parse(candidate) }
    } catch {
      return { ok: false }
    }
  }
  return { ok: false }
}

function coerceStringArray(val: unknown, maxLen: number, maxItems: number, minItemLen = 1): string[] {
  if (!Array.isArray(val)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of val) {
    if (typeof item !== "string") continue
    const clean = item.trim().slice(0, maxLen)
    if (clean.length < minItemLen) continue
    const key = clean.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(clean)
    if (out.length >= maxItems) break
  }
  return out
}

/**
 * Normalizes optional/slightly-off Gemini output fields BEFORE Zod validation
 * so valuable AI-generated SEO content is never discarded due to missing optional keys
 * or minor formatting variance.
 */
function normalizeProductPayloadRaw(
  raw: unknown,
  product: ProductSeoSnapshot,
  research: KeywordResearchData,
): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw
  const obj = { ...(raw as Record<string, unknown>) }
  const str = (v: unknown, fallback: string, max: number) => {
    const s = typeof v === "string" ? v.trim() : ""
    return (s || fallback).slice(0, max)
  }

  const fallbackFocus = research.focusKeyword || product.focusKeyword || product.name
  const fallbackTitle = `${product.name} | Revive Furniture Pakistan`.slice(0, SEO_FIELD_LIMITS.seoTitle)
  const fallbackMeta = `Shop ${product.name} online at Revive Furniture Pakistan. Explore specifications, pricing, and delivery options.`.slice(
    0,
    SEO_FIELD_LIMITS.metaDescription,
  )

  obj.seoTitle = str(obj.seoTitle, fallbackTitle, SEO_FIELD_LIMITS.seoTitle)
  obj.metaDescription = str(obj.metaDescription, fallbackMeta, SEO_FIELD_LIMITS.metaDescription)
  obj.focusKeyword = str(obj.focusKeyword, fallbackFocus, SEO_FIELD_LIMITS.focusKeyword)
  obj.searchIntent = str(obj.searchIntent, research.searchIntent || "commercial investigation", SEO_FIELD_LIMITS.searchIntent)
  obj.shortDescription = str(
    obj.shortDescription,
    product.shortDescription || obj.metaDescription as string,
    SEO_FIELD_LIMITS.shortDescription,
  )
  obj.descriptionHtml = typeof obj.descriptionHtml === "string" ? obj.descriptionHtml.trim().slice(0, SEO_FIELD_LIMITS.descriptionHtml) : ""
  obj.shouldRewriteDescription = typeof obj.shouldRewriteDescription === "boolean" ? obj.shouldRewriteDescription : Boolean((obj.descriptionHtml as string).length > 100)
  obj.descriptionRewriteReason = str(
    obj.descriptionRewriteReason,
    "Generated grounded SEO-focused copy tailored to Pakistani buyers.",
    SEO_FIELD_LIMITS.descriptionRewriteReason,
  )
  obj.suggestedSlug = typeof obj.suggestedSlug === "string" ? obj.suggestedSlug.trim().slice(0, 220) : product.slug
  obj.ogTitle = str(obj.ogTitle, obj.seoTitle as string, SEO_FIELD_LIMITS.ogTitle)
  obj.ogDescription = str(obj.ogDescription, obj.metaDescription as string, SEO_FIELD_LIMITS.ogDescription)
  obj.twitterTitle = str(obj.twitterTitle, obj.seoTitle as string, SEO_FIELD_LIMITS.twitterTitle)
  obj.twitterDescription = str(obj.twitterDescription, obj.metaDescription as string, SEO_FIELD_LIMITS.twitterDescription)
  obj.editorialNotes = str(
    obj.editorialNotes,
    "Grounded in supplied product specifications and Pakistan search intent.",
    SEO_FIELD_LIMITS.editorialNotes,
  )

  const sec = coerceStringArray(obj.secondaryKeywords, SEO_FIELD_LIMITS.secondaryKeywordItem, 15)
  obj.secondaryKeywords = sec.length > 0 ? sec : [obj.focusKeyword as string]

  const lt = coerceStringArray(obj.longTailKeywords, SEO_FIELD_LIMITS.longTailKeywordItem, 15, 2)
  obj.longTailKeywords = lt.length > 0 ? lt : [`${obj.focusKeyword as string} in Pakistan`.slice(0, SEO_FIELD_LIMITS.longTailKeywordItem)]

  const sem = coerceStringArray(obj.semanticKeywords, SEO_FIELD_LIMITS.semanticKeywordItem, 20)
  obj.semanticKeywords = sem.length > 0 ? sem : [product.categoryName || "office furniture"]

  const ents = coerceStringArray(obj.entities, SEO_FIELD_LIMITS.entityItem, 25)
  obj.entities = ents.length > 0 ? ents : [product.name, "Revive Furniture Pakistan"]

  obj.userQuestions = coerceStringArray(obj.userQuestions, SEO_FIELD_LIMITS.userQuestionItem, 12, 3)
  obj.relatedSearchTerms = coerceStringArray(obj.relatedSearchTerms, SEO_FIELD_LIMITS.relatedSearchTermItem, 12, 2)
  obj.intentGaps = coerceStringArray(obj.intentGaps, SEO_FIELD_LIMITS.intentGapItem, 12, 3)
  obj.features = coerceStringArray(obj.features, 300, 12, 2)
  obj.benefits = coerceStringArray(obj.benefits, 350, 10, 2)

  obj.imageAltTexts = Array.isArray(obj.imageAltTexts)
    ? obj.imageAltTexts
        .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === "object"))
        .map((it, idx) => ({
          imageUrl: typeof it.imageUrl === "string" && it.imageUrl.trim() ? it.imageUrl.trim() : product.images[idx] || "",
          altText: str(it.altText, `${product.name} - View ${idx + 1}`, SEO_FIELD_LIMITS.imageAltText),
          title: typeof it.title === "string" ? it.title.trim().slice(0, SEO_FIELD_LIMITS.imageTitle) : "",
          description: typeof it.description === "string" ? it.description.trim().slice(0, SEO_FIELD_LIMITS.imageDescription) : "",
        }))
        .filter((it) => it.imageUrl.length > 0 && it.altText.length >= 3)
        .slice(0, 30)
    : []

  obj.faqs = Array.isArray(obj.faqs)
    ? obj.faqs
        .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === "object"))
        .map((it) => ({
          question: typeof it.question === "string" ? it.question.trim().slice(0, SEO_FIELD_LIMITS.faqQuestion) : "",
          answer: typeof it.answer === "string" ? it.answer.trim().slice(0, SEO_FIELD_LIMITS.faqAnswer) : "",
        }))
        .filter((it) => it.question.length >= 3 && it.answer.length >= 5)
        .slice(0, 12)
    : []

  obj.internalLinks = Array.isArray(obj.internalLinks)
    ? obj.internalLinks
        .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === "object"))
        .map((it) => {
          const rawType = typeof it.targetType === "string" ? it.targetType.trim().toLowerCase() : "category"
          const targetType = rawType === "product" || rawType === "blog" || rawType === "category" ? rawType : "category"
          return {
            targetType,
            targetId: typeof it.targetId === "string" ? it.targetId.trim().slice(0, SEO_FIELD_LIMITS.targetId) : "",
            targetTitle: typeof it.targetTitle === "string" ? it.targetTitle.trim().slice(0, SEO_FIELD_LIMITS.targetTitle) : "",
            targetUrl: typeof it.targetUrl === "string" ? it.targetUrl.trim().slice(0, SEO_FIELD_LIMITS.targetUrl) : "",
            anchorText: typeof it.anchorText === "string" ? it.anchorText.trim().slice(0, SEO_FIELD_LIMITS.anchorText) : "",
            relevanceReason: str(it.relevanceReason, "Related Revive Furniture page.", SEO_FIELD_LIMITS.relevanceReason),
          }
        })
        .filter((it) => it.targetTitle.length >= 1 && it.targetUrl.length >= 1 && it.anchorText.length >= 1)
        .slice(0, 12)
    : []

  return obj
}

function isUserAbort(signal?: AbortSignal): boolean {
  return Boolean(signal?.aborted)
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
  enablePartialStream?: boolean
  abortSignal?: AbortSignal
  recordHealth?: boolean
}): Promise<{
  data: T
  modelUsed: string
  triedModels: GeminiAttemptRecord[]
  fallbackActivated: boolean
  fallbackReason: string | null
  attemptsCount: number
  skippedCooldownModels: string[]
}> {
  const { ai, primaryModel, contents, systemInstruction, responseSchema, validator, hooks, abortSignal } = params
  const shouldRecordHealth = params.recordHealth !== false
  const configuredBudgetMs = Math.max(25000, params.timeoutMs)
  const deadlineAt = Date.now() + configuredBudgetMs

  const envFirstTokenMs = Number(process.env.GEMINI_FIRST_TOKEN_TIMEOUT_MS) || 0
  const envIdleChunkMs = Number(process.env.GEMINI_IDLE_CHUNK_TIMEOUT_MS) || 0
  const envHardAttemptMs = Number(process.env.GEMINI_ATTEMPT_TIMEOUT_MS) || 0

  const healthMap = shouldRecordHealth ? await getModelHealthMap() : {}
  const plan = buildSmartModelExecutionPlan({
    primaryModel,
    healthMap,
    maxModels: 3,
    fallbackModelsOverride: params.fallbackModelsOverride,
  })
  const chain = plan.models
  const skippedCooldownNames = plan.skippedCooldownModels.map((s) => s.model)

  if (plan.skippedCooldownModels.length > 0) {
    await hooks?.onSkippedCooldown?.({
      skippedModels: plan.skippedCooldownModels,
      reason: plan.fallbackPreSelectedReason,
    })
  }

  // Strictly bound total attempts so we never spiral into 10+ attempts!
  const maxTotalAttempts = Math.min(4, Math.max(chain.length, 2) + (params.fallbackModelsOverride ? 1 : 0))
  const triedModels: GeminiAttemptRecord[] = []
  let totalAttempts = 0
  let fallbackActivated = Boolean(plan.fallbackPreSelectedReason)
  let fallbackReason: string | null = plan.fallbackPreSelectedReason
  let lastError: GeminiStageError | null = null

  for (let mIdx = 0; mIdx < chain.length; mIdx++) {
    if (isUserAbort(abortSignal)) {
      throw new GeminiStageError("Generation paused by admin.", "GEMINI_TIMEOUT", false, {
        retryable: false,
        fallbackEligible: false,
        triedModels,
        fallbackActivated,
        fallbackReason,
      })
    }

    const model = chain[mIdx]
    const tier = getModelCapabilityTier(model)
    // Never hammer a timed-out/failing model repeatedly; allow max 1 quick retry ONLY for transient 500/empty when plenty of budget remains.
    const maxAttemptsForThisModel = mIdx === 0 && tier === "lite" ? 2 : 1

    for (let localAttempt = 0; localAttempt < maxAttemptsForThisModel; localAttempt++) {
      if (isUserAbort(abortSignal)) {
        throw new GeminiStageError("Generation paused by admin.", "GEMINI_TIMEOUT", false, {
          retryable: false,
          fallbackEligible: false,
          triedModels,
          fallbackActivated,
          fallbackReason,
        })
      }
      if (totalAttempts >= maxTotalAttempts) break

      const remainingMs = deadlineAt - Date.now()
      // Never start a model attempt with less than 10s remaining — avoids choking healthy models.
      if (remainingMs < 10000) {
        lastError =
          lastError ||
          new GeminiStageError(
            "Insufficient time budget remaining for another Gemini attempt. Safe to retry.",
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
      const hasFallbackAfter = mIdx + 1 < chain.length
      // Reserve time for the fallback model if a capable primary stalls!
      const capableTtfbCap = hasFallbackAfter ? Math.min(18000, Math.floor(remainingMs * 0.45)) : 22000
      const liteTtfbCap = hasFallbackAfter ? 14000 : 18000
      const firstTokenTimeoutMs = Math.max(
        8000,
        Math.min(
          remainingMs - 2000,
          envFirstTokenMs > 0 ? envFirstTokenMs : tier === "capable" ? capableTtfbCap : liteTtfbCap,
        ),
      )
      const idleChunkTimeoutMs = envIdleChunkMs > 0 ? envIdleChunkMs : 15000
      const hardAttemptTimeoutMs = Math.max(
        10000,
        Math.min(
          remainingMs - 1000,
          envHardAttemptMs > 0 ? envHardAttemptMs : tier === "capable" ? (hasFallbackAfter ? 30000 : 45000) : 32000,
        ),
      )

      await hooks?.onRequestSent?.(model, totalAttempts, maxTotalAttempts)

      const attemptController = new AbortController()
      const forwardAbort = () => attemptController.abort(abortSignal?.reason || new Error("paused"))
      if (abortSignal) {
        if (abortSignal.aborted) forwardAbort()
        else abortSignal.addEventListener("abort", forwardAbort, { once: true })
      }

      let timeoutReason: "ttfb" | "idle" | "hard" | null = null
      let firstTokenTimer: ReturnType<typeof setTimeout> | undefined
      let idleTimer: ReturnType<typeof setTimeout> | undefined
      let hardTimer: ReturnType<typeof setTimeout> | undefined

      const clearAllTimers = () => {
        if (firstTokenTimer) {
          clearTimeout(firstTokenTimer)
          firstTokenTimer = undefined
        }
        if (idleTimer) {
          clearTimeout(idleTimer)
          idleTimer = undefined
        }
        if (hardTimer) {
          clearTimeout(hardTimer)
          hardTimer = undefined
        }
      }

      const armIdleTimer = () => {
        if (idleTimer) clearTimeout(idleTimer)
        idleTimer = setTimeout(() => {
          timeoutReason = "idle"
          attemptController.abort(new Error("idle_timeout"))
        }, idleChunkTimeoutMs)
      }

      let rawText = ""
      let receivedAnyChunk = false
      let lastDeltaEmitAt = 0

      try {
        const useStrictSchema = !/^gemma-/i.test(model) || params.allowSchemaFallback === false
        const responseFormat: Record<string, unknown> = useStrictSchema
          ? {
              type: "text",
              mime_type: "application/json",
              schema: responseSchema,
            }
          : {
              type: "text",
              mime_type: "application/json",
            }

        const effectiveContents = useStrictSchema
          ? contents
          : `${contents}\n\nIMPORTANT: Return ONLY a single valid JSON object matching every required key, with no markdown fences or extra text.`

        const generationConfig = getGenerationConfigForModel(model)

        firstTokenTimer = setTimeout(() => {
          timeoutReason = "ttfb"
          attemptController.abort(new Error("ttfb_timeout"))
        }, firstTokenTimeoutMs)

        hardTimer = setTimeout(() => {
          timeoutReason = "hard"
          attemptController.abort(new Error("hard_timeout"))
        }, hardAttemptTimeoutMs)

        const streamPromise = ai.interactions.create(
          {
            model,
            input: effectiveContents,
            system_instruction: systemInstruction,
            response_format: responseFormat as never,
            ...(generationConfig ? { generation_config: generationConfig as never } : {}),
            stream: true,
            store: false,
          } as never,
          { signal: attemptController.signal } as never,
        )

        const stream = (await streamPromise) as unknown as AsyncIterable<Record<string, unknown>>

        for await (const event of stream) {
          if (isUserAbort(abortSignal)) {
            throw new GeminiStageError("Generation paused by admin.", "GEMINI_TIMEOUT", false, {
              retryable: false,
              fallbackEligible: false,
            })
          }

          const eventType = typeof event?.event_type === "string" ? event.event_type : ""
          if (eventType === "error") {
            const errObj = event?.error as { message?: string; status?: number; code?: number } | undefined
            const e = new Error(errObj?.message || "Gemini stream reported an error.") as Error & {
              status?: number
              code?: number
            }
            if (errObj?.status) e.status = errObj.status
            if (errObj?.code) e.code = errObj.code
            throw e
          }

          const delta = event?.delta as { type?: string; text?: string } | undefined
          if (
            (eventType === "step.delta" || eventType === "content.delta") &&
            delta?.type === "text" &&
            typeof delta.text === "string" &&
            delta.text.length > 0
          ) {
            if (!receivedAnyChunk) {
              receivedAnyChunk = true
              if (firstTokenTimer) {
                clearTimeout(firstTokenTimer)
                firstTokenTimer = undefined
              }
            }
            armIdleTimer()
            rawText += delta.text

            const now = Date.now()
            if (params.enablePartialStream && hooks?.onContentDelta && now - lastDeltaEmitAt >= 150) {
              lastDeltaEmitAt = now
              const extracted = extractPartialSeoJson(rawText)
              await hooks.onContentDelta({
                model,
                activeField: extracted.activeField,
                partialPayload: extracted.partialPayload,
                charsReceived: rawText.length,
                elapsedMs: Math.max(1, now - attemptStart),
              })
            }
          }
        }

        clearAllTimers()

        if (params.enablePartialStream && hooks?.onContentDelta && rawText.length > 0) {
          const extracted = extractPartialSeoJson(rawText)
          await hooks.onContentDelta({
            model,
            activeField: null,
            partialPayload: extracted.partialPayload,
            charsReceived: rawText.length,
            elapsedMs: Math.max(1, Date.now() - attemptStart),
          })
        }

        await hooks?.onResponseReceived?.(model)

        if (!rawText || !rawText.trim()) {
          throw new GeminiStageError(
            `Gemini model '${model}' returned an empty response.`,
            "GEMINI_INVALID_JSON",
            false,
            { retryable: true, fallbackEligible: true },
          )
        }

        const repaired = repairAndParseJson(rawText)
        if (!repaired.ok) {
          throw new GeminiStageError(
            `Gemini model '${model}' returned malformed JSON.`,
            "GEMINI_INVALID_JSON",
            false,
            { retryable: true, fallbackEligible: true },
          )
        }
        const parsedRaw = repaired.value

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

        const successLatencyMs = Math.max(1, Date.now() - attemptStart)
        if (shouldRecordHealth) {
          await recordModelAttemptOutcome({
            model,
            tier,
            success: true,
            latencyMs: successLatencyMs,
          })
        }

        triedModels.push({
          model,
          attempt: totalAttempts,
          status: "succeeded",
          durationMs: successLatencyMs,
          timestamp: new Date().toISOString(),
        })

        return {
          data: validated.data,
          modelUsed: model,
          triedModels,
          fallbackActivated,
          fallbackReason,
          attemptsCount: totalAttempts,
          skippedCooldownModels: skippedCooldownNames,
        }
      } catch (rawErr) {
        clearAllTimers()

        if (isUserAbort(abortSignal)) {
          throw new GeminiStageError("Generation paused by admin.", "GEMINI_TIMEOUT", false, {
            retryable: false,
            fallbackEligible: false,
            triedModels,
            fallbackActivated,
            fallbackReason,
          })
        }

        let classified: GeminiStageError
        if (timeoutReason === "ttfb") {
          classified = new GeminiStageError(
            `Gemini model '${model}' did not start streaming within ${Math.round(firstTokenTimeoutMs / 1000)}s.`,
            "GEMINI_TIMEOUT",
            false,
            { retryable: false, fallbackEligible: true },
          )
        } else if (timeoutReason === "idle") {
          classified = new GeminiStageError(
            `Gemini model '${model}' stopped streaming for ${Math.round(idleChunkTimeoutMs / 1000)}s.`,
            "GEMINI_TIMEOUT",
            false,
            { retryable: false, fallbackEligible: true },
          )
        } else if (timeoutReason === "hard") {
          classified = new GeminiStageError(
            `Gemini model '${model}' exceeded the ${Math.round(hardAttemptTimeoutMs / 1000)}s generation window.`,
            "GEMINI_TIMEOUT",
            false,
            { retryable: false, fallbackEligible: true },
          )
        } else {
          classified = classifyGeminiError(rawErr, model)
        }

        const failLatencyMs = Math.max(1, Date.now() - attemptStart)
        if (shouldRecordHealth && classified.code !== "GEMINI_AUTH") {
          await recordModelAttemptOutcome({
            model,
            tier,
            success: false,
            latencyMs: failLatencyMs,
            errorCode: classified.code,
            errorMessage: classified.message,
          })
        }

        lastError = classified
        const record: GeminiAttemptRecord = {
          model,
          attempt: totalAttempts,
          status: "failed",
          errorCode: classified.code,
          errorMessage: classified.message,
          durationMs: failLatencyMs,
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
          deadlineAt - Date.now() > 14000

        if (canRetrySameModel) {
          const delayMs = computeBackoffWithJitter(localAttempt, Math.min(2500, deadlineAt - Date.now() - 11000))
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
        clearAllTimers()
        if (abortSignal) {
          abortSignal.removeEventListener("abort", forwardAbort)
        }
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
  abortSignal?: AbortSignal
  clientOverride?: GoogleGenAI
  recordHealth?: boolean
}): Promise<{
  payload: GeneratedSeoPayload
  modelUsed: string
  triedModels: GeminiAttemptRecord[]
  fallbackActivated: boolean
  fallbackReason: string | null
  attemptsCount: number
  skippedCooldownModels: string[]
}> {
  const { product, research, linkContext, settings, hooks, abortSignal } = params

  const modelCheck = isAllowedGeminiModel(settings.geminiModel)
  const modelToUse = modelCheck.allowed ? normalizeModelId(settings.geminiModel) : "gemini-4-hydrogen"
  const timeoutMs = Math.max(
    25000,
    params.timeoutMs ?? (Number(process.env.GEMINI_REQUEST_TIMEOUT_MS) || 55000),
  )

  const ai = params.clientOverride || getGeminiClient()

  const validTargetUrls = new Set<string>([
    ...linkContext.officeCategories.map((c) => `/category/${c.slug}`),
    ...linkContext.officeCategories.map((c) => `/shop?category=${c.slug}`),
    ...linkContext.relatedProducts.map((p) => `/product/${p.slug}`),
    ...linkContext.relevantBlogs.map((b) => `/blog/${b.slug}`),
  ])

  const isFlagship =
    Number(product.price || 0) >= 75000 &&
    Boolean(product.material || product.color || product.dimensions)
  const targetWordRange = isFlagship ? "650-950 words" : "450-720 words"

  const systemInstruction = buildMasterSeoSystemInstruction({
    targetWordRange,
    includeBrandInTitle: settings.includeBrandInTitle,
    brandVoiceNotes: settings.brandVoiceNotes,
  })

  const promptPayload = buildMasterSeoPromptPayload({
    product,
    research,
    linkContext,
    settings,
    isFlagship,
  })

  await hooks?.onPromptPrepared?.(modelToUse)

  const productSchema = {
    type: "object",
    properties: {
      seoTitle: { type: "string" },
      metaDescription: { type: "string" },
      focusKeyword: { type: "string" },
      secondaryKeywords: { type: "array", items: { type: "string" } },
      longTailKeywords: { type: "array", items: { type: "string" } },
      semanticKeywords: { type: "array", items: { type: "string" } },
      suggestedSlug: { type: "string" },
      searchIntent: { type: "string" },
      entities: { type: "array", items: { type: "string" } },
      userQuestions: { type: "array", items: { type: "string" } },
      relatedSearchTerms: { type: "array", items: { type: "string" } },
      intentGaps: { type: "array", items: { type: "string" } },
      shortDescription: { type: "string" },
      descriptionHtml: { type: "string" },
      features: { type: "array", items: { type: "string" } },
      benefits: { type: "array", items: { type: "string" } },
      shouldRewriteDescription: { type: "boolean" },
      descriptionRewriteReason: { type: "string" },
      ogTitle: { type: "string" },
      ogDescription: { type: "string" },
      twitterTitle: { type: "string" },
      twitterDescription: { type: "string" },
      imageAltTexts: {
        type: "array",
        items: {
          type: "object",
          properties: {
            imageUrl: { type: "string" },
            altText: { type: "string" },
            title: { type: "string" },
            description: { type: "string" },
          },
          required: ["imageUrl", "altText", "title", "description"],
        },
      },
      faqs: {
        type: "array",
        items: {
          type: "object",
          properties: {
            question: { type: "string" },
            answer: { type: "string" },
          },
          required: ["question", "answer"],
        },
      },
      internalLinks: {
        type: "array",
        items: {
          type: "object",
          properties: {
            targetType: { type: "string" },
            targetId: { type: "string" },
            targetTitle: { type: "string" },
            targetUrl: { type: "string" },
            anchorText: { type: "string" },
            relevanceReason: { type: "string" },
          },
          required: ["targetType", "targetId", "targetTitle", "targetUrl", "anchorText", "relevanceReason"],
        },
      },
      editorialNotes: { type: "string" },
    },
    required: [
      "seoTitle",
      "metaDescription",
      "focusKeyword",
      "secondaryKeywords",
      "longTailKeywords",
      "semanticKeywords",
      "suggestedSlug",
      "searchIntent",
      "entities",
      "userQuestions",
      "relatedSearchTerms",
      "intentGaps",
      "shortDescription",
      "descriptionHtml",
      "features",
      "benefits",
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
    contents: buildMasterSeoUserPrompt(promptPayload),
    systemInstruction,
    responseSchema: productSchema,
    validator: (parsedRaw) => {
      const normalized = normalizeProductPayloadRaw(parsedRaw, product, research)
      const validated = generatedPayloadSchema.safeParse(normalized)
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
    enablePartialStream: true,
    abortSignal,
    recordHealth: params.recordHealth,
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
  const cleanSuggestedSlug = sanitizePlainText(data.suggestedSlug || "", 200)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")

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
    suggestedSlug: cleanSuggestedSlug || product.slug,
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
    features: (data.features || []).map((f) => sanitizePlainText(f, 280)).filter(Boolean).slice(0, 10),
    benefits: (data.benefits || []).map((b) => sanitizePlainText(b, 320)).filter(Boolean).slice(0, 8),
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
    skippedCooldownModels: execRes.skippedCooldownModels,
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
  const modelToUse = modelCheck.allowed ? normalizeModelId(settings.geminiModel) : "gemini-3.5-flash-lite"
  const timeoutMs = Math.max(25000, params.timeoutMs ?? 55000)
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
    type: "object",
    properties: {
      seoTitle: { type: "string" },
      metaDescription: { type: "string" },
      focusKeyword: { type: "string" },
      secondaryKeywords: { type: "array", items: { type: "string" } },
      longTailKeywords: { type: "array", items: { type: "string" } },
      semanticKeywords: { type: "array", items: { type: "string" } },
      searchIntent: { type: "string" },
      shortIntro: { type: "string" },
      seoContentHtml: { type: "string" },
      ogTitle: { type: "string" },
      ogDescription: { type: "string" },
      twitterTitle: { type: "string" },
      twitterDescription: { type: "string" },
      relatedSearchTerms: { type: "array", items: { type: "string" } },
      faqs: {
        type: "array",
        items: {
          type: "object",
          properties: {
            question: { type: "string" },
            answer: { type: "string" },
          },
          required: ["question", "answer"],
        },
      },
      internalLinks: {
        type: "array",
        items: {
          type: "object",
          properties: {
            targetType: { type: "string" },
            targetId: { type: "string" },
            targetTitle: { type: "string" },
            targetUrl: { type: "string" },
            anchorText: { type: "string" },
            relevanceReason: { type: "string" },
          },
          required: ["targetType", "targetId", "targetTitle", "targetUrl", "anchorText", "relevanceReason"],
        },
      },
      editorialNotes: { type: "string" },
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

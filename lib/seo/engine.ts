import { revalidatePath } from "next/cache"
import { sql } from "@/lib/db"
import { getEligibleTargetProducts, isProductEligibleForTargetCategories } from "./categories"
import {
  buildIntegrationSummary,
  ensureSeoSchema,
  generateUuid,
  getInMemorySeoStore,
  getPakistanDateString,
  getSeoSettings,
  hasDatabaseUrl,
  safeJsonParse,
} from "./db"
import { GeminiStageError, generateProductSeoWithGemini } from "./gemini"
import { getIntegrationRow } from "./google-oauth"
import { fetchCatalogLinkContext, gatherProductResearchWithMeta } from "./keyword-research"
import { scoreGeneratedPayload, scoreSnapshot } from "./scoring"
import { redactErrorMessage, sanitizeInternalPath, sanitizePlainText, sanitizeSeoHtml } from "./security"
import { runTechnicalSeoAudit } from "./technical-audit"
import type {
  DailyRunRecord,
  GeneratedSeoPayload,
  IntegrationStatus,
  OptimizationHistoryRecord,
  ProductSeoSnapshot,
  RunProgressState,
  RunTelemetry,
  SeoQualityScore,
  SeoSettings,
  SeoStageKey,
  SeoStageRecord,
} from "./types"

export class SeoRunExecutionError extends Error {
  errorCode: string
  failedStage: SeoStageKey
  safeToRetry: boolean
  progressState: RunProgressState
  statusCode: number

  constructor(
    message: string,
    opts: {
      errorCode: string
      failedStage: SeoStageKey
      safeToRetry: boolean
      progressState: RunProgressState
      statusCode?: number
    },
  ) {
    super(message)
    this.name = "SeoRunExecutionError"
    this.errorCode = opts.errorCode
    this.failedStage = opts.failedStage
    this.safeToRetry = opts.safeToRetry
    this.progressState = opts.progressState
    this.statusCode = opts.statusCode ?? 400
  }
}

const STAGE_DEFINITIONS: Array<{ key: SeoStageKey; stepNumber: number; label: string }> = [
  { key: "initializing", stepNumber: 1, label: "Initializing SEO Engine" },
  { key: "selecting_product", stepNumber: 2, label: "Selecting Office Furniture Product" },
  { key: "analyzing_product", stepNumber: 3, label: "Analyzing Product Data" },
  { key: "fetching_research", stepNumber: 4, label: "Fetching SEO Research" },
  { key: "gemini_processing", stepNumber: 5, label: "Gemini AI Processing" },
  { key: "preparing_preview", stepNumber: 6, label: "Preparing SEO Preview" },
  { key: "finalizing_draft", stepNumber: 7, label: "Finalizing Draft" },
]

function createInitialProgressState(geminiModel: string, startedAtIso: string): RunProgressState {
  const stages: SeoStageRecord[] = STAGE_DEFINITIONS.map((def) => ({
    key: def.key,
    stepNumber: def.stepNumber,
    label: def.label,
    status: "pending",
    message: "Waiting to start...",
    substeps: [],
    startedAt: null,
    completedAt: null,
    durationMs: null,
  }))

  const telemetry: RunTelemetry = {
    geminiCalled: false,
    geminiModel,
    geminiStatus: "not_called",
    gscStatus: "not_checked",
    ga4Status: "not_checked",
    autocompleteRequestsMade: 0,
    autocompleteSuggestionsCount: 0,
    internalLinkCandidatesCount: 0,
    failedBeforeGemini: null,
    totalDurationMs: null,
  }

  return {
    runId: null,
    overallStatus: "processing",
    currentStage: "initializing",
    startedAt: startedAtIso,
    updatedAt: startedAtIso,
    completedAt: null,
    failedStage: null,
    errorCode: null,
    errorMessage: null,
    safeToRetry: true,
    stages,
    telemetry,
  }
}

function setStageState(
  state: RunProgressState,
  key: SeoStageKey,
  patch: Partial<Omit<SeoStageRecord, "key" | "stepNumber" | "label">>,
) {
  const now = new Date().toISOString()
  state.currentStage = key
  state.updatedAt = now
  const stage = state.stages.find((s) => s.key === key)
  if (!stage) return

  if (patch.status === "in_progress" && !stage.startedAt) {
    stage.startedAt = now
  }
  if ((patch.status === "completed" || patch.status === "failed" || patch.status === "skipped") && !stage.completedAt) {
    stage.completedAt = now
    if (stage.startedAt) {
      stage.durationMs = Math.max(1, new Date(stage.completedAt).getTime() - new Date(stage.startedAt).getTime())
    }
  }
  Object.assign(stage, patch)
}

async function persistRunProgress(state: RunProgressState): Promise<void> {
  state.updatedAt = new Date().toISOString()
  if (!state.runId) return

  if (hasDatabaseUrl) {
    try {
      await sql`
        UPDATE seo_daily_runs
        SET current_stage = ${state.currentStage},
            progress_state = ${JSON.stringify(state)}::jsonb,
            updated_at = NOW()
        WHERE id = ${state.runId}
      `
    } catch {
      // Progress persistence must never crash the main pipeline
    }
  } else {
    const store = getInMemorySeoStore()
    const idx = store.dailyRuns.findIndex((r) => r.id === state.runId)
    if (idx !== -1) {
      store.dailyRuns[idx] = {
        ...store.dailyRuns[idx],
        currentStage: state.currentStage,
        progressState: JSON.parse(JSON.stringify(state)),
      }
    }
  }
}

function mapDbRunRow(row: any): DailyRunRecord {
  const beforeSnapshot = safeJsonParse<ProductSeoSnapshot>(row.before_snapshot, {} as ProductSeoSnapshot)
  const generatedPayload = safeJsonParse<GeneratedSeoPayload | null>(row.generated_payload, null)
  const validationReport = safeJsonParse<any>(row.validation_report, {})
  const rawProgress = safeJsonParse<RunProgressState | Record<string, never> | null>(row.progress_state, null)
  const progressState =
    rawProgress && typeof rawProgress === "object" && "stages" in rawProgress && Array.isArray(rawProgress.stages)
      ? (rawProgress as RunProgressState)
      : null
  return {
    id: String(row.id),
    runDate:
      row.run_date instanceof Date
        ? row.run_date.toISOString().split("T")[0]
        : String(row.run_date || "").slice(0, 10),
    productId: String(row.product_id),
    status: row.status,
    currentStage: (row.current_stage as SeoStageKey | null) || progressState?.currentStage || null,
    progressState,
    selectionReason: row.selection_reason || null,
    aiProvider: row.ai_provider || "google-gemini",
    aiModel: row.ai_model || "gemini-4-hydrogen",
    gscUsed: Boolean(row.gsc_used),
    ga4Used: Boolean(row.ga4_used),
    beforeSnapshot,
    generatedPayload,
    scoreBefore: Number(row.score_before) || 0,
    scoreAfter: Number(row.score_after) || 0,
    scoreBeforeBreakdown: validationReport?.scoreBeforeBreakdown || null,
    scoreAfterBreakdown: validationReport?.scoreAfterBreakdown || null,
    technicalAudit: validationReport?.technicalAudit || null,
    research: validationReport?.research || null,
    errorMessage: row.error_message || null,
    initiatedBy: row.initiated_by || null,
    approvedBy: row.approved_by || null,
    startedAt: row.started_at ? new Date(row.started_at).toISOString() : new Date().toISOString(),
    completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null,
    approvedAt: row.approved_at ? new Date(row.approved_at).toISOString() : null,
  }
}

async function getProductOptimizationTimestamps(): Promise<Record<string, string>> {
  await ensureSeoSchema()
  const map: Record<string, string> = {}

  if (!hasDatabaseUrl) {
    const store = getInMemorySeoStore()
    for (const [pid, meta] of Object.entries(store.metadata)) {
      if (meta?.lastOptimizedAt) map[pid] = meta.lastOptimizedAt
    }
    return map
  }

  const rows = await sql`
    SELECT product_id::text as product_id, last_optimized_at
    FROM seo_metadata
    WHERE last_optimized_at IS NOT NULL
  `
  for (const r of rows || []) {
    map[String(r.product_id)] = new Date(r.last_optimized_at).toISOString()
  }
  return map
}

async function overlayInMemoryMetadata(products: ProductSeoSnapshot[]): Promise<ProductSeoSnapshot[]> {
  if (hasDatabaseUrl) return products
  const store = getInMemorySeoStore()
  return products.map((p) => {
    const m = store.metadata[p.productId]
    const links = store.internalLinks[p.productId] || []
    if (!m && links.length === 0) return p
    return {
      ...p,
      seoTitle: m?.seoTitle ?? p.seoTitle,
      metaDescription: m?.metaDescription ?? p.metaDescription,
      focusKeyword: m?.focusKeyword ?? p.focusKeyword,
      secondaryKeywords: m?.secondaryKeywords ?? p.secondaryKeywords,
      longTailKeywords: m?.longTailKeywords ?? p.longTailKeywords,
      shortDescription: m?.shortDescription ?? p.shortDescription,
      description: m?.optimizedDescription ?? p.description,
      imageAltTexts: m?.imageAltTexts ?? p.imageAltTexts,
      faqs: m?.faqs ?? p.faqs,
      internalLinks: links.filter((l) => l.isApproved),
    }
  })
}

export async function getIntegrationsSummary(): Promise<IntegrationStatus[]> {
  const settings = await getSeoSettings()
  const gscRow = await getIntegrationRow("gsc")
  const ga4Row = await getIntegrationRow("ga4")
  return buildIntegrationSummary(settings.geminiModel, gscRow, ga4Row)
}

export async function releaseStaleProcessingRuns(todayDate?: string): Promise<void> {
  const dateStr = todayDate || getPakistanDateString()
  if (hasDatabaseUrl) {
    const staleRows = await sql`
      SELECT id, progress_state, current_stage
      FROM seo_daily_runs
      WHERE run_date = ${dateStr}::date
        AND status = 'processing'
        AND started_at < NOW() - INTERVAL '3 minutes'
    `
    for (const row of staleRows || []) {
      const existingProgress = safeJsonParse<RunProgressState | null>(row.progress_state, null)
      const staleStage = (row.current_stage as SeoStageKey) || existingProgress?.currentStage || "gemini_processing"
      const timeoutMsg = "Previous optimization timed out before completion; safely released for retry."
      let updatedProgress = existingProgress
      if (updatedProgress && Array.isArray(updatedProgress.stages)) {
        const now = new Date().toISOString()
        updatedProgress.overallStatus = "failed"
        updatedProgress.failedStage = staleStage
        updatedProgress.errorCode = "RUN_TIMEOUT"
        updatedProgress.errorMessage = timeoutMsg
        updatedProgress.safeToRetry = true
        updatedProgress.completedAt = now
        updatedProgress.updatedAt = now
        updatedProgress.telemetry.totalDurationMs = Math.max(
          1,
          new Date(now).getTime() - new Date(updatedProgress.startedAt).getTime(),
        )
        updatedProgress.telemetry.failedBeforeGemini = !updatedProgress.telemetry.geminiCalled
        setStageState(updatedProgress, staleStage, {
          status: "failed",
          message: timeoutMsg,
        })
      }
      await sql`
        UPDATE seo_daily_runs
        SET status = 'failed',
            error_message = ${timeoutMsg},
            progress_state = ${JSON.stringify(updatedProgress || {})}::jsonb,
            completed_at = NOW(),
            updated_at = NOW()
        WHERE id = ${row.id}
      `
    }
  } else {
    const store = getInMemorySeoStore()
    for (const r of store.dailyRuns) {
      if (
        r.runDate === dateStr &&
        r.status === "processing" &&
        Date.now() - new Date(r.startedAt).getTime() > 3 * 60 * 1000
      ) {
        const now = new Date().toISOString()
        const timeoutMsg = "Previous optimization timed out before completion; safely released for retry."
        r.status = "failed"
        r.errorMessage = timeoutMsg
        r.completedAt = now
        if (r.progressState) {
          const staleStage = r.progressState.currentStage || "gemini_processing"
          r.progressState.overallStatus = "failed"
          r.progressState.failedStage = staleStage
          r.progressState.errorCode = "RUN_TIMEOUT"
          r.progressState.errorMessage = timeoutMsg
          r.progressState.safeToRetry = true
          r.progressState.completedAt = now
          r.progressState.updatedAt = now
          setStageState(r.progressState, staleStage, { status: "failed", message: timeoutMsg })
        }
      }
    }
  }
}

export async function getDailyRunStatusByIdOrDate(runId?: string | null): Promise<{
  todayDate: string
  run: DailyRunRecord | null
}> {
  await ensureSeoSchema()
  const todayDate = getPakistanDateString()
  await releaseStaleProcessingRuns(todayDate)

  if (runId && /^[0-9a-f-]{16,64}$/i.test(runId.trim())) {
    if (!hasDatabaseUrl) {
      const match = getInMemorySeoStore().dailyRuns.find((r) => r.id === runId.trim()) || null
      if (match) return { todayDate, run: match }
    } else {
      const rows = await sql`SELECT * FROM seo_daily_runs WHERE id = ${runId.trim()} LIMIT 1`
      if (rows && rows.length > 0) {
        return { todayDate, run: mapDbRunRow(rows[0]) }
      }
    }
  }

  const todayRun = await getTodayRun(todayDate)
  return { todayDate, run: todayRun }
}

export async function getTodayRun(todayDate?: string): Promise<DailyRunRecord | null> {
  await ensureSeoSchema()
  const dateStr = todayDate || getPakistanDateString()

  if (!hasDatabaseUrl) {
    const store = getInMemorySeoStore()
    const active = store.dailyRuns.find(
      (r) => r.runDate === dateStr && ["processing", "awaiting_approval", "approved"].includes(r.status),
    )
    if (active) return active
    const latest = store.dailyRuns.filter((r) => r.runDate === dateStr).slice(-1)[0]
    return latest || null
  }

  const rows = await sql`
    SELECT *
    FROM seo_daily_runs
    WHERE run_date = ${dateStr}::date
    ORDER BY
      CASE status
        WHEN 'approved' THEN 1
        WHEN 'awaiting_approval' THEN 2
        WHEN 'processing' THEN 3
        ELSE 4
      END ASC,
      started_at DESC
    LIMIT 1
  `
  return rows && rows.length > 0 ? mapDbRunRow(rows[0]) : null
}

/**
 * Selects the single highest-priority Office Furniture product using the strict ranking priority:
 * 1. Missing SEO title
 * 2. Missing meta description
 * 3. Duplicate metadata
 * 4. Weak or incomplete SEO
 * 5. Never previously optimized by this engine
 */
export function selectNextEligibleProduct(
  products: ProductSeoSnapshot[],
  optimizedAtMap: Record<string, string>,
  settings: SeoSettings,
  explicitProductId?: string | null,
): { product: ProductSeoSnapshot; reason: string } | null {
  if (products.length === 0) return null

  if (explicitProductId) {
    const match = products.find((p) => p.productId === explicitProductId)
    if (match) {
      return { product: match, reason: "Explicitly selected by admin for re-optimization." }
    }
  }

  // Detect duplicate titles & descriptions across eligible catalog
  const titleCounts = new Map<string, number>()
  const descCounts = new Map<string, number>()
  for (const p of products) {
    const t = p.seoTitle.trim().toLowerCase()
    const d = p.metaDescription.trim().toLowerCase()
    if (t) titleCounts.set(t, (titleCounts.get(t) || 0) + 1)
    if (d) descCounts.set(d, (descCounts.get(d) || 0) + 1)
  }

  const nowMs = Date.now()
  const cooldownMs = settings.reoptimizeAfterDays * 24 * 60 * 60 * 1000

  const unoptimized = products.filter((p) => !optimizedAtMap[p.productId])
  const pool =
    unoptimized.length > 0
      ? unoptimized
      : products.filter((p) => {
          const ts = optimizedAtMap[p.productId]
          return !ts || nowMs - new Date(ts).getTime() >= cooldownMs
        })

  if (pool.length === 0) {
    return null
  }

  const scoredPool = pool.map((p) => {
    const missingTitle = !p.seoTitle.trim()
    const missingMeta = !p.metaDescription.trim()
    const tKey = p.seoTitle.trim().toLowerCase()
    const dKey = p.metaDescription.trim().toLowerCase()
    const duplicateMeta = Boolean((tKey && (titleCounts.get(tKey) || 0) > 1) || (dKey && (descCounts.get(dKey) || 0) > 1))
    const quality = scoreSnapshot(p)
    const weakSeo = quality.total < 70
    const neverOptimized = !optimizedAtMap[p.productId]

    let priorityTier = 5
    let reason = "Previously unoptimized Office Furniture product."

    if (missingTitle) {
      priorityTier = 1
      reason = "Priority 1: Missing custom SEO title."
    } else if (missingMeta) {
      priorityTier = 2
      reason = "Priority 2: Missing meta description."
    } else if (duplicateMeta) {
      priorityTier = 3
      reason = "Priority 3: Duplicate SEO title or meta description detected."
    } else if (weakSeo) {
      priorityTier = 4
      reason = `Priority 4: Weak or incomplete SEO score (${quality.total}/100).`
    } else if (neverOptimized) {
      priorityTier = 5
      reason = "Priority 5: Not yet optimized by Revive AI SEO Center."
    }

    return { product: p, priorityTier, score: quality.total, reason }
  })

  scoredPool.sort((a, b) => {
    if (a.priorityTier !== b.priorityTier) return a.priorityTier - b.priorityTier
    if (a.score !== b.score) return a.score - b.score
    return a.product.name.localeCompare(b.product.name)
  })

  const chosen = scoredPool[0]
  return { product: chosen.product, reason: chosen.reason }
}

export async function getSeoDashboardOverview() {
  await ensureSeoSchema()
  const settings = await getSeoSettings()
  const { resolution, products: rawProducts } = await getEligibleTargetProducts(settings)
  const products = await overlayInMemoryMetadata(rawProducts)
  const optimizedMap = await getProductOptimizationTimestamps()
  const todayDate = getPakistanDateString()
  const todayRun = await getTodayRun(todayDate)
  const integrations = await getIntegrationsSummary()
  const history = await getOptimizationHistory(10)

  const optimizedCount = products.filter((p) => Boolean(optimizedMap[p.productId])).length
  const remainingCount = Math.max(0, products.length - optimizedCount)
  const nextCandidate = selectNextEligibleProduct(products, optimizedMap, settings)

  const lastApproved = history.find((h) => h.approvalStatus === "approved") || null

  return {
    todayDate,
    timezone: "Asia/Karachi",
    alreadyCompletedToday: todayRun?.status === "approved",
    todayRun,
    counts: {
      totalEligible: products.length,
      optimized: optimizedCount,
      remaining: remainingCount,
    },
    categoryTree: {
      roots: resolution.rootCategories,
      included: resolution.includedCategories,
      excludedCount: resolution.excludedCategoryIds.length,
    },
    nextCandidate: nextCandidate
      ? {
          productId: nextCandidate.product.productId,
          name: nextCandidate.product.name,
          slug: nextCandidate.product.slug,
          categoryName: nextCandidate.product.categoryName,
          reason: nextCandidate.reason,
          currentScore: scoreSnapshot(nextCandidate.product).total,
        }
      : null,
    lastOptimizedProduct: lastApproved,
    recentHistory: history,
    integrations,
    settings,
  }
}

export async function runDailySeoOptimization(params: {
  adminEmail: string
  reoptimizeProductId?: string | null
  timeoutMs?: number
}): Promise<{
  status: "completed_today" | "awaiting_approval" | "in_progress" | "no_eligible_products"
  message: string
  run?: DailyRunRecord
  progressState?: RunProgressState
}> {
  const startMs = Date.now()
  const startedAtIso = new Date(startMs).toISOString()

  await ensureSeoSchema()
  const settings = await getSeoSettings()
  const todayDate = getPakistanDateString()

  const progressState = createInitialProgressState(settings.geminiModel, startedAtIso)
  setStageState(progressState, "initializing", {
    status: "in_progress",
    message: "Validating admin session, database connection & daily optimization lock...",
    substeps: [
      "Admin session verified",
      hasDatabaseUrl ? "Connected to PostgreSQL database" : "Using local preview store",
      `Checking optimization lock for ${todayDate} (Asia/Karachi)`,
    ],
  })

  // Clear stale processing locks older than 3 minutes so failed/timed-out requests do not block retries
  await releaseStaleProcessingRuns(todayDate)

  // Check existing today state before acquiring lock
  const existingToday = await getTodayRun(todayDate)
  if (existingToday) {
    if (existingToday.status === "approved") {
      return {
        status: "completed_today",
        message: "Today's SEO optimization has already been completed.",
        run: existingToday,
        progressState: existingToday.progressState || undefined,
      }
    }
    if (existingToday.status === "awaiting_approval") {
      return {
        status: "awaiting_approval",
        message: "Today's candidate has already been analyzed and is awaiting your approval.",
        run: existingToday,
        progressState: existingToday.progressState || undefined,
      }
    }
    if (existingToday.status === "processing") {
      return {
        status: "in_progress",
        message: "An optimization run is already in progress for today. Tracking live progress...",
        run: existingToday,
        progressState: existingToday.progressState || undefined,
      }
    }
  }

  setStageState(progressState, "initializing", {
    status: "completed",
    message: "Engine initialized. Daily slot available.",
    substeps: [
      "Admin request validated",
      hasDatabaseUrl ? "PostgreSQL connection healthy" : "Preview database ready",
      "Daily PKT slot confirmed open",
    ],
  })

  // Stage 2: Selecting Office Furniture Product
  setStageState(progressState, "selecting_product", {
    status: "in_progress",
    message: "Scanning Office Furniture categories and checking product eligibility...",
    substeps: ["Loading active Office Furniture category tree"],
  })

  let resolution: Awaited<ReturnType<typeof getEligibleTargetProducts>>["resolution"]
  let selection: { product: ProductSeoSnapshot; reason: string } | null = null

  try {
    const eligibleRes = await getEligibleTargetProducts(settings)
    resolution = eligibleRes.resolution
    const products = await overlayInMemoryMetadata(eligibleRes.products)
    const optimizedMap = await getProductOptimizationTimestamps()

    if (params.reoptimizeProductId) {
      const eligibilityCheck = await isProductEligibleForTargetCategories(params.reoptimizeProductId, settings)
      if (!eligibilityCheck.eligible) {
        throw new Error(eligibilityCheck.reason || "Selected product is not eligible.")
      }
    }

    selection = selectNextEligibleProduct(products, optimizedMap, settings, params.reoptimizeProductId)
    if (!selection) {
      const noProdMsg =
        products.length === 0
          ? "No active Office Furniture products were found in the target category tree."
          : "All eligible Office Furniture products have already been optimized recently. Use Re-optimize if you want to refresh a specific product."
      setStageState(progressState, "selecting_product", {
        status: "failed",
        message: noProdMsg,
      })
      progressState.overallStatus = "failed"
      progressState.failedStage = "selecting_product"
      progressState.errorCode = "NO_ELIGIBLE_PRODUCTS"
      progressState.errorMessage = noProdMsg
      progressState.safeToRetry = false
      progressState.telemetry.failedBeforeGemini = true
      progressState.completedAt = new Date().toISOString()
      progressState.telemetry.totalDurationMs = Date.now() - startMs

      return {
        status: "no_eligible_products",
        message: noProdMsg,
        progressState,
      }
    }
  } catch (err) {
    const msg = redactErrorMessage(err)
    setStageState(progressState, "selecting_product", {
      status: "failed",
      message: msg,
    })
    progressState.overallStatus = "failed"
    progressState.failedStage = "selecting_product"
    progressState.errorCode = "PRODUCT_SELECTION_ERROR"
    progressState.errorMessage = msg
    progressState.safeToRetry = true
    progressState.telemetry.failedBeforeGemini = true
    progressState.completedAt = new Date().toISOString()
    progressState.telemetry.totalDurationMs = Date.now() - startMs
    throw new SeoRunExecutionError(msg, {
      errorCode: "PRODUCT_SELECTION_ERROR",
      failedStage: "selecting_product",
      safeToRetry: true,
      progressState,
    })
  }

  const product = selection.product
  const runId = generateUuid()
  progressState.runId = runId

  setStageState(progressState, "selecting_product", {
    status: "completed",
    message: `Selected "${product.name}" for optimization.`,
    substeps: [
      `Product: ${product.name} (${product.categoryName || "Office Furniture"})`,
      selection.reason,
      `Assigned run ID: ${runId.slice(0, 8)}…`,
    ],
  })

  // Move to Stage 3 and acquire atomic daily concurrency lock in DB
  setStageState(progressState, "analyzing_product", {
    status: "in_progress",
    message: `Inspecting metadata, attributes, and ${product.images.length} image(s) for ${product.name}...`,
    substeps: ["Reading product title, short description & body copy"],
  })

  if (hasDatabaseUrl) {
    try {
      await sql`
        INSERT INTO seo_daily_runs (
          id, run_date, product_id, status, selection_reason, ai_provider, ai_model,
          before_snapshot, current_stage, progress_state, initiated_by, started_at
        ) VALUES (
          ${runId}, ${todayDate}::date, ${product.productId}, 'processing',
          ${selection.reason}, 'google-gemini', ${settings.geminiModel},
          ${JSON.stringify(product)}::jsonb, ${progressState.currentStage},
          ${JSON.stringify(progressState)}::jsonb, ${params.adminEmail}, NOW()
        )
      `
    } catch (lockErr: any) {
      if (lockErr?.code === "23505") {
        const current = await getTodayRun(todayDate)
        return {
          status: current?.status === "approved" ? "completed_today" : "in_progress",
          message:
            current?.status === "approved"
              ? "Today's SEO optimization has already been completed."
              : "Another tab or request already started today's SEO optimization.",
          run: current || undefined,
          progressState: current?.progressState || undefined,
        }
      }
      throw lockErr
    }
  } else {
    const store = getInMemorySeoStore()
    const conflict = store.dailyRuns.find(
      (r) => r.runDate === todayDate && ["processing", "awaiting_approval", "approved"].includes(r.status),
    )
    if (conflict) {
      return {
        status: conflict.status === "approved" ? "completed_today" : "in_progress",
        message: "Another request already started today's SEO optimization.",
        run: conflict,
        progressState: conflict.progressState || undefined,
      }
    }
    store.dailyRuns.push({
      id: runId,
      runDate: todayDate,
      productId: product.productId,
      status: "processing",
      currentStage: progressState.currentStage,
      progressState: JSON.parse(JSON.stringify(progressState)),
      selectionReason: selection.reason,
      aiProvider: "google-gemini",
      aiModel: settings.geminiModel,
      gscUsed: false,
      ga4Used: false,
      beforeSnapshot: product,
      generatedPayload: null,
      scoreBefore: 0,
      scoreAfter: 0,
      errorMessage: null,
      initiatedBy: params.adminEmail,
      approvedBy: null,
      startedAt: startedAtIso,
      completedAt: null,
      approvedAt: null,
    })
  }

  try {
    // Stage 3: Analyzing Product Data
    const scoreBeforeObj: SeoQualityScore = scoreSnapshot(product)
    const technicalAudit = runTechnicalSeoAudit(product)

    setStageState(progressState, "analyzing_product", {
      status: "completed",
      message: `Product context verified (baseline score: ${scoreBeforeObj.total}/100).`,
      substeps: [
        `Title length: ${product.seoTitle ? `${product.seoTitle.length} chars` : "not set"}`,
        `Meta description: ${product.metaDescription ? `${product.metaDescription.length} chars` : "not set"}`,
        `Verified ${product.images.length} image URL(s) and ${product.allCategories.length} category tag(s)`,
        `Baseline technical SEO check: ${technicalAudit.score}/100`,
      ],
    })

    // Stage 4: Fetching SEO Research (GSC, GA4, Autocomplete, Internal Links)
    progressState.telemetry.gscStatus = "checking"
    progressState.telemetry.ga4Status = "checking"
    setStageState(progressState, "fetching_research", {
      status: "in_progress",
      message: "Checking cached Search Console data, GA4 metrics, Google Autocomplete & catalog links...",
      substeps: [
        "Checking cached keyword research in database",
        "Checking Google Search Console & GA4 signals",
        "Querying Google Autocomplete (PK) & verified catalog links",
      ],
    })
    await persistRunProgress(progressState)

    const [researchMeta, linkContext] = await Promise.all([
      gatherProductResearchWithMeta(product, false),
      fetchCatalogLinkContext(product, resolution.includedCategories),
    ])
    const research = researchMeta.research

    const gscReason = research.gscData.reason || ""
    const ga4Reason = research.ga4Data.reason || ""
    progressState.telemetry.gscStatus = researchMeta.fromCache
      ? research.gscData.available
        ? "cached"
        : "unavailable"
      : research.gscData.available
        ? "live"
        : /request failed|error|401|403|429|quota|token|auth/i.test(gscReason)
          ? "error"
          : "unavailable"

    progressState.telemetry.ga4Status = researchMeta.fromCache
      ? research.ga4Data.available
        ? "cached"
        : "skipped"
      : research.ga4Data.available
        ? "live"
        : /error|401|403|429|quota|token|auth/i.test(ga4Reason)
          ? "error"
          : "skipped"

    progressState.telemetry.autocompleteRequestsMade = researchMeta.autocompleteRequestsMade
    progressState.telemetry.autocompleteSuggestionsCount = research.autocompleteSuggestions.length
    progressState.telemetry.internalLinkCandidatesCount =
      linkContext.officeCategories.length + linkContext.relatedProducts.length + linkContext.relevantBlogs.length

    const gscSummary =
      progressState.telemetry.gscStatus === "cached"
        ? "Using cached Search Console research."
        : progressState.telemetry.gscStatus === "live"
          ? `Fetched live GSC signals (${research.gscData.topQueries.length} product queries).`
          : progressState.telemetry.gscStatus === "error"
            ? `Search Console unavailable (${gscReason.slice(0, 90)}); continuing with catalog & PK signals.`
            : "Search Console not connected; skipping GSC queries."

    const ga4Summary =
      progressState.telemetry.ga4Status === "cached"
        ? "Using cached GA4 landing metrics."
        : progressState.telemetry.ga4Status === "live"
          ? `Fetched GA4 organic metrics (${research.ga4Data.organicSessions} sessions).`
          : progressState.telemetry.ga4Status === "error"
            ? `GA4 check returned an error (${ga4Reason.slice(0, 90)}); skipping GA4.`
            : "Google Analytics is not connected; skipping GA4 metrics."

    setStageState(progressState, "fetching_research", {
      status: "completed",
      message: researchMeta.fromCache
        ? "Loaded cached SEO research & prepared verified internal link candidates."
        : `${gscSummary} ${ga4Summary}`,
      substeps: [
        gscSummary,
        ga4Summary,
        researchMeta.fromCache
          ? `Reused ${research.autocompleteSuggestions.length} cached Autocomplete suggestion(s) (0 external requests)`
          : `Google Autocomplete (PK): ${research.autocompleteSuggestions.length} suggestion(s) from ${researchMeta.autocompleteRequestsMade} request(s)`,
        `Verified ${progressState.telemetry.internalLinkCandidatesCount} internal linking target(s)`,
      ],
    })

    // Stage 5: Gemini AI Processing
    progressState.telemetry.geminiStatus = "preparing"
    setStageState(progressState, "gemini_processing", {
      status: "in_progress",
      message: `Preparing structured SEO prompt for ${settings.geminiModel}...`,
      substeps: ["Building grounded product specification & keyword prompt"],
    })
    await persistRunProgress(progressState)

    const elapsedSoFar = Date.now() - startMs
    const remainingBudgetMs = params.timeoutMs
      ? Math.max(10000, params.timeoutMs - elapsedSoFar - 3000)
      : undefined

    const { payload, modelUsed } = await generateProductSeoWithGemini({
      product,
      research,
      linkContext,
      settings,
      timeoutMs: remainingBudgetMs,
      hooks: {
        onPromptPrepared: async (model) => {
          progressState.telemetry.geminiModel = model
          progressState.telemetry.geminiStatus = "preparing"
          setStageState(progressState, "gemini_processing", {
            status: "in_progress",
            message: `Prompt ready. Sending generation request to ${model}...`,
            substeps: [`Target model: ${model}`, "Sending structured SEO generation request"],
          })
          await persistRunProgress(progressState)
        },
        onRequestSent: async (model) => {
          progressState.telemetry.geminiCalled = true
          progressState.telemetry.geminiModel = model
          progressState.telemetry.geminiStatus = "waiting_response"
          setStageState(progressState, "gemini_processing", {
            status: "in_progress",
            message: `Waiting for Gemini AI (${model}) response...`,
            substeps: [
              `Request sent to ${model}`,
              "Awaiting structured JSON response from Gemini API...",
            ],
          })
          await persistRunProgress(progressState)
        },
        onResponseReceived: async () => {
          progressState.telemetry.geminiStatus = "validating"
          setStageState(progressState, "gemini_processing", {
            status: "in_progress",
            message: "Gemini response received. Parsing JSON...",
            substeps: ["Gemini API response received", "Parsing JSON structure"],
          })
          await persistRunProgress(progressState)
        },
        onValidating: async () => {
          setStageState(progressState, "gemini_processing", {
            status: "in_progress",
            message: "Checking SEO title limits, schema validation & HTML sanitization...",
            substeps: [
              "Gemini response parsed cleanly",
              "Checking SEO title & meta character limits",
              "Verifying catalog internal links & sanitizing HTML",
            ],
          })
          await persistRunProgress(progressState)
        },
      },
    })

    progressState.telemetry.geminiStatus = "succeeded"
    progressState.telemetry.geminiModel = modelUsed
    setStageState(progressState, "gemini_processing", {
      status: "completed",
      message: `Gemini AI (${modelUsed}) output validated cleanly.`,
      substeps: [
        `Model used: ${modelUsed}`,
        "JSON schema & character limits verified",
        `Verified ${payload.internalLinks.length} internal link(s), ${payload.faqs.length} FAQ(s), ${payload.imageAltTexts.length} image ALT(s)`,
      ],
    })

    // Stage 6: Preparing SEO Preview
    setStageState(progressState, "preparing_preview", {
      status: "in_progress",
      message: "Preparing Before vs After comparison and calculating projected SEO score...",
      substeps: ["Preparing metadata, descriptions, keywords, image ALTs & FAQs"],
    })
    await persistRunProgress(progressState)

    const scoreAfterObj: SeoQualityScore = scoreGeneratedPayload(product, payload)
    const validationReport = {
      scoreBeforeBreakdown: scoreBeforeObj,
      scoreAfterBreakdown: scoreAfterObj,
      technicalAudit,
      research,
    }

    setStageState(progressState, "preparing_preview", {
      status: "completed",
      message: `SEO preview prepared (Score ${scoreBeforeObj.total} → ${scoreAfterObj.total}/100).`,
      substeps: [
        `SEO title prepared (${payload.seoTitle.length} chars)`,
        `Meta description prepared (${payload.metaDescription.length} chars)`,
        `Calculated Before (${scoreBeforeObj.total}/100) vs After (${scoreAfterObj.total}/100) quality score`,
      ],
    })

    // Stage 7: Finalizing Draft
    setStageState(progressState, "finalizing_draft", {
      status: "in_progress",
      message: "Saving draft as awaiting approval (no live product changes made yet)...",
      substeps: ["Saving awaiting_approval draft to database"],
    })

    const gscUsed = research.gscData.available
    const ga4Used = research.ga4Data.available
    const completedIso = new Date().toISOString()
    progressState.overallStatus = "awaiting_approval"
    progressState.completedAt = completedIso
    progressState.telemetry.totalDurationMs = Math.max(1, Date.now() - startMs)
    progressState.telemetry.failedBeforeGemini = null
    setStageState(progressState, "finalizing_draft", {
      status: "completed",
      message: "SEO draft saved as awaiting approval and ready for review.",
      substeps: [
        "Draft persisted with status: awaiting_approval",
        "Live product table remains untouched until you click APPROVE & SAVE",
      ],
    })

    if (hasDatabaseUrl) {
      await sql`
        UPDATE seo_daily_runs SET
          status = 'awaiting_approval',
          ai_model = ${modelUsed},
          gsc_used = ${gscUsed},
          ga4_used = ${ga4Used},
          generated_payload = ${JSON.stringify(payload)}::jsonb,
          validation_report = ${JSON.stringify(validationReport)}::jsonb,
          current_stage = ${progressState.currentStage},
          progress_state = ${JSON.stringify(progressState)}::jsonb,
          score_before = ${scoreBeforeObj.total},
          score_after = ${scoreAfterObj.total},
          completed_at = NOW(),
          updated_at = NOW()
        WHERE id = ${runId}
      `
    } else {
      const store = getInMemorySeoStore()
      const idx = store.dailyRuns.findIndex((r) => r.id === runId)
      if (idx !== -1) {
        store.dailyRuns[idx] = {
          ...store.dailyRuns[idx],
          status: "awaiting_approval",
          currentStage: progressState.currentStage,
          progressState: JSON.parse(JSON.stringify(progressState)),
          aiModel: modelUsed,
          gscUsed,
          ga4Used,
          generatedPayload: payload,
          scoreBefore: scoreBeforeObj.total,
          scoreAfter: scoreAfterObj.total,
          scoreBeforeBreakdown: scoreBeforeObj,
          scoreAfterBreakdown: scoreAfterObj,
          technicalAudit,
          research,
          completedAt: completedIso,
        }
      }
    }

    const completedRun = await getTodayRun(todayDate)
    return {
      status: "awaiting_approval",
      message: `SEO analysis completed for ${product.name}. Review Before vs After and approve to publish.`,
      run: completedRun!,
      progressState,
    }
  } catch (err) {
    const msg = redactErrorMessage(err)
    const failedStage = progressState.currentStage || "gemini_processing"
    let errorCode = "PIPELINE_ERROR"
    let safeToRetry = true

    if (err instanceof GeminiStageError) {
      errorCode = err.code
      safeToRetry = err.code !== "GEMINI_AUTH"
      if (err.code === "GEMINI_QUOTA_429") progressState.telemetry.geminiStatus = "quota_exceeded"
      else if (err.code === "GEMINI_AUTH") progressState.telemetry.geminiStatus = "auth_error"
      else if (err.code === "GEMINI_INVALID_JSON") progressState.telemetry.geminiStatus = "invalid_json"
      else if (err.code === "GEMINI_SCHEMA_VALIDATION") progressState.telemetry.geminiStatus = "validation_failed"
      else if (err.code === "GEMINI_TIMEOUT") progressState.telemetry.geminiStatus = "timeout"
      else progressState.telemetry.geminiStatus = "failed"
    }

    const failedIso = new Date().toISOString()
    progressState.overallStatus = "failed"
    progressState.failedStage = failedStage
    progressState.errorCode = errorCode
    progressState.errorMessage = msg
    progressState.safeToRetry = safeToRetry
    progressState.completedAt = failedIso
    progressState.telemetry.failedBeforeGemini = !progressState.telemetry.geminiCalled
    progressState.telemetry.totalDurationMs = Math.max(1, Date.now() - startMs)

    setStageState(progressState, failedStage, {
      status: "failed",
      message: msg,
    })

    if (hasDatabaseUrl) {
      await sql`
        UPDATE seo_daily_runs SET
          status = 'failed',
          error_message = ${msg},
          current_stage = ${failedStage},
          progress_state = ${JSON.stringify(progressState)}::jsonb,
          completed_at = NOW(),
          updated_at = NOW()
        WHERE id = ${runId}
      `
    } else {
      const store = getInMemorySeoStore()
      const idx = store.dailyRuns.findIndex((r) => r.id === runId)
      if (idx !== -1) {
        store.dailyRuns[idx].status = "failed"
        store.dailyRuns[idx].errorMessage = msg
        store.dailyRuns[idx].currentStage = failedStage
        store.dailyRuns[idx].progressState = JSON.parse(JSON.stringify(progressState))
        store.dailyRuns[idx].completedAt = failedIso
      }
    }

    throw new SeoRunExecutionError(msg, {
      errorCode,
      failedStage,
      safeToRetry,
      progressState,
      statusCode: errorCode === "GEMINI_QUOTA_429" ? 429 : errorCode === "GEMINI_TIMEOUT" ? 504 : 400,
    })
  }
}

export async function regenerateDailyRun(runId: string, adminEmail: string): Promise<DailyRunRecord> {
  await ensureSeoSchema()
  const settings = await getSeoSettings()

  let run: DailyRunRecord | null = null
  if (hasDatabaseUrl) {
    const rows = await sql`SELECT * FROM seo_daily_runs WHERE id = ${runId} LIMIT 1`
    if (rows && rows.length > 0) run = mapDbRunRow(rows[0])
  } else {
    run = getInMemorySeoStore().dailyRuns.find((r) => r.id === runId) || null
  }

  if (!run) throw new Error("Daily SEO run not found.")
  if (run.status !== "awaiting_approval") {
    throw new Error("Only a run awaiting approval can be regenerated.")
  }

  const eligibility = await isProductEligibleForTargetCategories(run.productId, settings)
  if (!eligibility.eligible || !eligibility.product) {
    throw new Error(eligibility.reason || "Product is no longer eligible.")
  }

  const { resolution } = await getEligibleTargetProducts(settings)
  const product = run.beforeSnapshot
  const { research } = await gatherProductResearchWithMeta(product, false)
  const linkContext = await fetchCatalogLinkContext(product, resolution.includedCategories)
  const { payload, modelUsed } = await generateProductSeoWithGemini({
    product,
    research,
    linkContext,
    settings,
  })

  const scoreBeforeObj = scoreSnapshot(product)
  const scoreAfterObj = scoreGeneratedPayload(product, payload)
  const technicalAudit = runTechnicalSeoAudit(product)
  const validationReport = {
    scoreBeforeBreakdown: scoreBeforeObj,
    scoreAfterBreakdown: scoreAfterObj,
    technicalAudit,
    research,
  }

  if (hasDatabaseUrl) {
    await sql`
      UPDATE seo_daily_runs SET
        ai_model = ${modelUsed},
        generated_payload = ${JSON.stringify(payload)}::jsonb,
        validation_report = ${JSON.stringify(validationReport)}::jsonb,
        score_before = ${scoreBeforeObj.total},
        score_after = ${scoreAfterObj.total},
        initiated_by = ${adminEmail},
        updated_at = NOW()
      WHERE id = ${runId}
    `
    const refreshed = await sql`SELECT * FROM seo_daily_runs WHERE id = ${runId} LIMIT 1`
    return mapDbRunRow(refreshed[0])
  } else {
    const store = getInMemorySeoStore()
    const idx = store.dailyRuns.findIndex((r) => r.id === runId)
    store.dailyRuns[idx] = {
      ...store.dailyRuns[idx],
      aiModel: modelUsed,
      generatedPayload: payload,
      scoreBefore: scoreBeforeObj.total,
      scoreAfter: scoreAfterObj.total,
      scoreBeforeBreakdown: scoreBeforeObj,
      scoreAfterBreakdown: scoreAfterObj,
      technicalAudit,
      research,
    }
    return store.dailyRuns[idx]
  }
}

export async function approveAndSaveDailyRun(params: {
  runId: string
  adminId: string
  adminEmail: string
  edits?: Partial<{
    seoTitle: string
    metaDescription: string
    focusKeyword: string
    secondaryKeywords: string[]
    longTailKeywords: string[]
    shortDescription: string
    descriptionHtml: string
    applyDescription: boolean
    imageAltTexts: Array<{ imageUrl: string; altText: string }>
    faqs: Array<{ question: string; answer: string }>
  }>
}): Promise<{ run: DailyRunRecord; historyId: string }> {
  await ensureSeoSchema()
  const settings = await getSeoSettings()

  let run: DailyRunRecord | null = null
  if (hasDatabaseUrl) {
    const rows = await sql`SELECT * FROM seo_daily_runs WHERE id = ${params.runId} LIMIT 1`
    if (rows && rows.length > 0) run = mapDbRunRow(rows[0])
  } else {
    run = getInMemorySeoStore().dailyRuns.find((r) => r.id === params.runId) || null
  }

  if (!run) throw new Error("Daily SEO run not found.")
  if (run.status === "approved") {
    throw new Error("This SEO optimization has already been approved and saved.")
  }
  if (run.status !== "awaiting_approval" || !run.generatedPayload) {
    throw new Error("This SEO run does not have an unapproved draft ready to save.")
  }

  // Always re-verify category eligibility server-side before modifying any product
  const eligibility = await isProductEligibleForTargetCategories(run.productId, settings)
  if (!eligibility.eligible || !eligibility.product) {
    throw new Error(eligibility.reason || "Target product failed Office Furniture eligibility verification.")
  }

  const basePayload = run.generatedPayload
  const edits = params.edits || {}

  const finalTitle = sanitizePlainText(edits.seoTitle ?? basePayload.seoTitle, 140)
  const finalMetaDesc = sanitizePlainText(edits.metaDescription ?? basePayload.metaDescription, 280)
  const finalFocusKw = sanitizePlainText(edits.focusKeyword ?? basePayload.focusKeyword, 120)
  const finalSecondary = (edits.secondaryKeywords ?? basePayload.secondaryKeywords)
    .map((k) => sanitizePlainText(k, 90))
    .filter(Boolean)
  const finalLongTail = (edits.longTailKeywords ?? basePayload.longTailKeywords)
    .map((k) => sanitizePlainText(k, 130))
    .filter(Boolean)
  const finalShortDesc = sanitizePlainText(edits.shortDescription ?? basePayload.shortDescription, 400)
  const shouldApplyDesc = edits.applyDescription ?? basePayload.shouldRewriteDescription
  const finalDescription = shouldApplyDesc
    ? sanitizeSeoHtml(edits.descriptionHtml ?? basePayload.descriptionHtml) || run.beforeSnapshot.description
    : run.beforeSnapshot.description

  const altSource = Array.isArray(edits.imageAltTexts) ? edits.imageAltTexts : basePayload.imageAltTexts
  const finalImageAlts = run.beforeSnapshot.images.map((imgUrl, idx) => {
    const matched = altSource.find((a) => a.imageUrl === imgUrl) || altSource[idx]
    return {
      imageUrl: imgUrl,
      altText: sanitizePlainText(matched?.altText, 160) || `${run!.beforeSnapshot.name} - View ${idx + 1}`,
    }
  })

  const finalFaqs = (Array.isArray(edits.faqs) ? edits.faqs : basePayload.faqs)
    .map((f) => ({
      question: sanitizePlainText(f.question, 220),
      answer: sanitizePlainText(f.answer, 600),
    }))
    .filter((f) => f.question && f.answer)

  const finalPayload: GeneratedSeoPayload = {
    ...basePayload,
    seoTitle: finalTitle,
    metaDescription: finalMetaDesc,
    focusKeyword: finalFocusKw,
    secondaryKeywords: finalSecondary,
    longTailKeywords: finalLongTail,
    shortDescription: finalShortDesc,
    descriptionHtml: finalDescription,
    imageAltTexts: finalImageAlts,
    faqs: finalFaqs,
  }

  const finalScoreAfter = scoreGeneratedPayload(run.beforeSnapshot, finalPayload)
  const baseUrl = (process.env.NEXT_PUBLIC_BASE_URL || "https://revivefurniture.pk").replace(/\/$/, "")
  const canonicalUrl = `${baseUrl}/product/${run.beforeSnapshot.slug}`
  const historyId = generateUuid()

  const previousFields = {
    seoTitle: run.beforeSnapshot.seoTitle,
    metaDescription: run.beforeSnapshot.metaDescription,
    focusKeyword: run.beforeSnapshot.focusKeyword,
    secondaryKeywords: run.beforeSnapshot.secondaryKeywords,
    longTailKeywords: run.beforeSnapshot.longTailKeywords,
    shortDescription: run.beforeSnapshot.shortDescription,
    description: run.beforeSnapshot.description,
    imageAltTexts: run.beforeSnapshot.imageAltTexts,
    faqs: run.beforeSnapshot.faqs,
  }

  const newFields = {
    seoTitle: finalTitle,
    metaDescription: finalMetaDesc,
    focusKeyword: finalFocusKw,
    secondaryKeywords: finalSecondary,
    longTailKeywords: finalLongTail,
    shortDescription: finalShortDesc,
    description: finalDescription,
    imageAltTexts: finalImageAlts,
    faqs: finalFaqs,
  }

  if (hasDatabaseUrl) {
    // Update only approved SEO & copy columns — never mutate slug, id, price, images, or inventory
    await sql`
      UPDATE products SET
        meta_title = ${finalTitle},
        meta_description = ${finalMetaDesc},
        short_description = ${finalShortDesc},
        description = ${finalDescription},
        updated_at = NOW()
      WHERE id = ${run.productId}
    `

    const updatedSnapshotForAudit: ProductSeoSnapshot = {
      ...run.beforeSnapshot,
      ...newFields,
      internalLinks: basePayload.internalLinks,
    }
    const postAudit = runTechnicalSeoAudit(updatedSnapshotForAudit)

    await sql`
      INSERT INTO seo_metadata (
        product_id, seo_title, meta_description, focus_keyword,
        secondary_keywords, long_tail_keywords, semantic_keywords,
        short_description, optimized_description, image_alt_texts, faqs,
        canonical_url, search_intent, seo_score, score_breakdown, technical_audit,
        last_run_id, last_model, last_optimized_at, approved_by, updated_at
      ) VALUES (
        ${run.productId}, ${finalTitle}, ${finalMetaDesc}, ${finalFocusKw},
        ${JSON.stringify(finalSecondary)}::jsonb, ${JSON.stringify(finalLongTail)}::jsonb, ${JSON.stringify(basePayload.semanticKeywords)}::jsonb,
        ${finalShortDesc}, ${finalDescription}, ${JSON.stringify(finalImageAlts)}::jsonb, ${JSON.stringify(finalFaqs)}::jsonb,
        ${canonicalUrl}, ${basePayload.searchIntent}, ${finalScoreAfter.total}, ${JSON.stringify(finalScoreAfter)}::jsonb, ${JSON.stringify(postAudit)}::jsonb,
        ${run.id}, ${run.aiModel}, NOW(), ${params.adminEmail}, NOW()
      )
      ON CONFLICT (product_id) DO UPDATE SET
        seo_title = EXCLUDED.seo_title,
        meta_description = EXCLUDED.meta_description,
        focus_keyword = EXCLUDED.focus_keyword,
        secondary_keywords = EXCLUDED.secondary_keywords,
        long_tail_keywords = EXCLUDED.long_tail_keywords,
        semantic_keywords = EXCLUDED.semantic_keywords,
        short_description = EXCLUDED.short_description,
        optimized_description = EXCLUDED.optimized_description,
        image_alt_texts = EXCLUDED.image_alt_texts,
        faqs = EXCLUDED.faqs,
        canonical_url = EXCLUDED.canonical_url,
        search_intent = EXCLUDED.search_intent,
        seo_score = EXCLUDED.seo_score,
        score_breakdown = EXCLUDED.score_breakdown,
        technical_audit = EXCLUDED.technical_audit,
        last_run_id = EXCLUDED.last_run_id,
        last_model = EXCLUDED.last_model,
        last_optimized_at = NOW(),
        approved_by = EXCLUDED.approved_by,
        updated_at = NOW()
    `

    await sql`DELETE FROM seo_internal_links WHERE product_id = ${run.productId}`
    for (const lnk of basePayload.internalLinks) {
      const cleanUrl = sanitizeInternalPath(lnk.targetUrl)
      if (!cleanUrl) continue
      await sql`
        INSERT INTO seo_internal_links (
          product_id, run_id, target_type, target_id, target_title, target_url, anchor_text, relevance_reason, is_approved
        ) VALUES (
          ${run.productId}, ${run.id}, ${lnk.targetType}, ${lnk.targetId},
          ${lnk.targetTitle}, ${cleanUrl}, ${lnk.anchorText}, ${lnk.relevanceReason}, true
        )
      `
    }

    await sql`
      INSERT INTO seo_optimization_history (
        id, product_id, run_id, previous_fields, new_fields, generated_keywords,
        score_before, score_after, ai_provider, ai_model, approval_status, admin_id, admin_email, notes
      ) VALUES (
        ${historyId}, ${run.productId}, ${run.id},
        ${JSON.stringify(previousFields)}::jsonb,
        ${JSON.stringify(newFields)}::jsonb,
        ${JSON.stringify({
          focusKeyword: finalFocusKw,
          secondaryKeywords: finalSecondary,
          longTailKeywords: finalLongTail,
          semanticKeywords: basePayload.semanticKeywords,
        })}::jsonb,
        ${run.scoreBefore}, ${finalScoreAfter.total},
        ${run.aiProvider}, ${run.aiModel}, 'approved',
        ${params.adminId}, ${params.adminEmail}, ${basePayload.editorialNotes}
      )
    `

    await sql`
      UPDATE seo_daily_runs SET
        status = 'approved',
        generated_payload = ${JSON.stringify(finalPayload)}::jsonb,
        score_after = ${finalScoreAfter.total},
        approved_by = ${params.adminEmail},
        approved_at = NOW(),
        updated_at = NOW()
      WHERE id = ${run.id}
    `
  } else {
    // Update mock DB product record without touching slug/images/inventory
    await sql`
      UPDATE products SET
        meta_title = ${finalTitle},
        meta_description = ${finalMetaDesc},
        short_description = ${finalShortDesc},
        description = ${finalDescription}
      WHERE id = ${run.productId}
    `
    const store = getInMemorySeoStore()
    store.metadata[run.productId] = {
      productId: run.productId,
      seoTitle: finalTitle,
      metaDescription: finalMetaDesc,
      focusKeyword: finalFocusKw,
      secondaryKeywords: finalSecondary,
      longTailKeywords: finalLongTail,
      semanticKeywords: basePayload.semanticKeywords,
      shortDescription: finalShortDesc,
      optimizedDescription: finalDescription,
      imageAltTexts: finalImageAlts,
      faqs: finalFaqs,
      canonicalUrl,
      seoScore: finalScoreAfter.total,
      lastRunId: run.id,
      lastModel: run.aiModel,
      lastOptimizedAt: new Date().toISOString(),
      approvedBy: params.adminEmail,
    }
    store.internalLinks[run.productId] = basePayload.internalLinks.map((lnk) => ({
      ...lnk,
      runId: run!.id,
      isApproved: true,
    }))
    store.history.unshift({
      id: historyId,
      productId: run.productId,
      productName: run.beforeSnapshot.name,
      productSlug: run.beforeSnapshot.slug,
      runId: run.id,
      previousFields,
      newFields,
      generatedKeywords: {
        focusKeyword: finalFocusKw,
        secondaryKeywords: finalSecondary,
        longTailKeywords: finalLongTail,
        semanticKeywords: basePayload.semanticKeywords,
      },
      scoreBefore: run.scoreBefore,
      scoreAfter: finalScoreAfter.total,
      aiProvider: run.aiProvider,
      aiModel: run.aiModel,
      approvalStatus: "approved",
      restoredFromId: null,
      adminId: params.adminId,
      adminEmail: params.adminEmail,
      notes: basePayload.editorialNotes,
      createdAt: new Date().toISOString(),
    })
    const idx = store.dailyRuns.findIndex((r) => r.id === run!.id)
    if (idx !== -1) {
      store.dailyRuns[idx] = {
        ...store.dailyRuns[idx],
        status: "approved",
        generatedPayload: finalPayload,
        scoreAfter: finalScoreAfter.total,
        scoreAfterBreakdown: finalScoreAfter,
        approvedBy: params.adminEmail,
        approvedAt: new Date().toISOString(),
      }
    }
  }

  try {
    revalidatePath(`/product/${run.beforeSnapshot.slug}`)
    revalidatePath("/shop")
    revalidatePath("/office")
    revalidatePath("/sitemap.xml")
  } catch {
    // Safe if revalidation context unavailable
  }

  const updatedRun = await getTodayRun(run.runDate)
  return { run: updatedRun || run, historyId }
}

export async function rejectDailyRun(params: {
  runId: string
  adminId: string
  adminEmail: string
  reason?: string
}): Promise<void> {
  await ensureSeoSchema()
  let run: DailyRunRecord | null = null
  if (hasDatabaseUrl) {
    const rows = await sql`SELECT * FROM seo_daily_runs WHERE id = ${params.runId} LIMIT 1`
    if (rows && rows.length > 0) run = mapDbRunRow(rows[0])
  } else {
    run = getInMemorySeoStore().dailyRuns.find((r) => r.id === params.runId) || null
  }

  if (!run) throw new Error("Daily SEO run not found.")
  if (run.status !== "awaiting_approval") {
    throw new Error("Only a pending run awaiting approval can be rejected.")
  }

  const note = sanitizePlainText(params.reason || "Rejected by admin before publishing.", 400)

  if (hasDatabaseUrl) {
    await sql`
      UPDATE seo_daily_runs SET
        status = 'rejected',
        error_message = ${note},
        updated_at = NOW()
      WHERE id = ${run.id}
    `
    await sql`
      INSERT INTO seo_optimization_history (
        id, product_id, run_id, previous_fields, new_fields, generated_keywords,
        score_before, score_after, ai_provider, ai_model, approval_status, admin_id, admin_email, notes
      ) VALUES (
        ${generateUuid()}, ${run.productId}, ${run.id},
        ${JSON.stringify({ seoTitle: run.beforeSnapshot.seoTitle, metaDescription: run.beforeSnapshot.metaDescription })}::jsonb,
        ${JSON.stringify({ seoTitle: run.generatedPayload?.seoTitle || "", metaDescription: run.generatedPayload?.metaDescription || "" })}::jsonb,
        ${JSON.stringify({ focusKeyword: run.generatedPayload?.focusKeyword || "" })}::jsonb,
        ${run.scoreBefore}, ${run.scoreAfter},
        ${run.aiProvider}, ${run.aiModel}, 'rejected',
        ${params.adminId}, ${params.adminEmail}, ${note}
      )
    `
  } else {
    const store = getInMemorySeoStore()
    const idx = store.dailyRuns.findIndex((r) => r.id === run!.id)
    if (idx !== -1) {
      store.dailyRuns[idx].status = "rejected"
      store.dailyRuns[idx].errorMessage = note
    }
    store.history.unshift({
      id: generateUuid(),
      productId: run.productId,
      productName: run.beforeSnapshot.name,
      productSlug: run.beforeSnapshot.slug,
      runId: run.id,
      previousFields: {
        seoTitle: run.beforeSnapshot.seoTitle,
        metaDescription: run.beforeSnapshot.metaDescription,
      },
      newFields: {
        seoTitle: run.generatedPayload?.seoTitle || "",
        metaDescription: run.generatedPayload?.metaDescription || "",
      },
      generatedKeywords: {
        focusKeyword: run.generatedPayload?.focusKeyword || "",
      },
      scoreBefore: run.scoreBefore,
      scoreAfter: run.scoreAfter,
      aiProvider: run.aiProvider,
      aiModel: run.aiModel,
      approvalStatus: "rejected",
      restoredFromId: null,
      adminId: params.adminId,
      adminEmail: params.adminEmail,
      notes: note,
      createdAt: new Date().toISOString(),
    })
  }
}

export async function getOptimizationHistory(limit = 50): Promise<OptimizationHistoryRecord[]> {
  await ensureSeoSchema()
  const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50))

  if (!hasDatabaseUrl) {
    return getInMemorySeoStore().history.slice(0, safeLimit)
  }

  const rows = await sql`
    SELECT
      h.*,
      p.name as product_name,
      p.slug as product_slug
    FROM seo_optimization_history h
    LEFT JOIN products p ON h.product_id = p.id
    ORDER BY h.created_at DESC
    LIMIT ${safeLimit}
  `

  return (rows || []).map((r: any) => ({
    id: String(r.id),
    productId: String(r.product_id),
    productName: r.product_name || "Unknown Product",
    productSlug: r.product_slug || "",
    runId: r.run_id ? String(r.run_id) : null,
    previousFields: safeJsonParse(r.previous_fields, {}),
    newFields: safeJsonParse(r.new_fields, {}),
    generatedKeywords: safeJsonParse(r.generated_keywords, {}),
    scoreBefore: Number(r.score_before) || 0,
    scoreAfter: Number(r.score_after) || 0,
    aiProvider: r.ai_provider || "google-gemini",
    aiModel: r.ai_model || "gemini-4-hydrogen",
    approvalStatus: r.approval_status,
    restoredFromId: r.restored_from_id ? String(r.restored_from_id) : null,
    adminId: r.admin_id || null,
    adminEmail: r.admin_email || null,
    notes: r.notes || null,
    createdAt: new Date(r.created_at).toISOString(),
  }))
}

export async function restoreHistoryRecord(params: {
  historyId: string
  adminId: string
  adminEmail: string
}): Promise<{ productId: string; productSlug: string; newHistoryId: string }> {
  await ensureSeoSchema()
  let record: OptimizationHistoryRecord | null = null

  if (hasDatabaseUrl) {
    const rows = await sql`
      SELECT h.*, p.slug as product_slug, p.name as product_name
      FROM seo_optimization_history h
      JOIN products p ON h.product_id = p.id
      WHERE h.id = ${params.historyId}
      LIMIT 1
    `
    if (rows && rows.length > 0) {
      const r = rows[0] as any
      record = {
        id: String(r.id),
        productId: String(r.product_id),
        productName: r.product_name,
        productSlug: r.product_slug,
        runId: r.run_id ? String(r.run_id) : null,
        previousFields: safeJsonParse(r.previous_fields, {}),
        newFields: safeJsonParse(r.new_fields, {}),
        generatedKeywords: safeJsonParse(r.generated_keywords, {}),
        scoreBefore: Number(r.score_before) || 0,
        scoreAfter: Number(r.score_after) || 0,
        aiProvider: r.ai_provider,
        aiModel: r.ai_model,
        approvalStatus: r.approval_status,
        restoredFromId: r.restored_from_id,
        adminId: r.admin_id,
        adminEmail: r.admin_email,
        notes: r.notes,
        createdAt: new Date(r.created_at).toISOString(),
      }
    }
  } else {
    record = getInMemorySeoStore().history.find((h) => h.id === params.historyId) || null
  }

  if (!record) {
    throw new Error("Optimization history record not found.")
  }

  const prev = record.previousFields || {}
  const restoredTitle = sanitizePlainText(prev.seoTitle || "", 140)
  const restoredMeta = sanitizePlainText(prev.metaDescription || "", 280)
  const restoredShort = sanitizePlainText(prev.shortDescription || "", 400)
  const restoredDesc = typeof prev.description === "string" ? prev.description : ""
  const restoredFocus = sanitizePlainText(prev.focusKeyword || "", 120)
  const restoredSecondary = Array.isArray(prev.secondaryKeywords) ? prev.secondaryKeywords : []
  const restoredLongTail = Array.isArray(prev.longTailKeywords) ? prev.longTailKeywords : []
  const restoredAlts = Array.isArray(prev.imageAltTexts) ? prev.imageAltTexts : []
  const restoredFaqs = Array.isArray(prev.faqs) ? prev.faqs : []

  const newHistoryId = generateUuid()

  if (hasDatabaseUrl) {
    // Restore previous SEO fields WITHOUT altering slug or image URLs
    await sql`
      UPDATE products SET
        meta_title = ${restoredTitle},
        meta_description = ${restoredMeta},
        short_description = ${restoredShort},
        description = ${restoredDesc},
        updated_at = NOW()
      WHERE id = ${record.productId}
    `

    await sql`
      UPDATE seo_metadata SET
        seo_title = ${restoredTitle},
        meta_description = ${restoredMeta},
        focus_keyword = ${restoredFocus},
        secondary_keywords = ${JSON.stringify(restoredSecondary)}::jsonb,
        long_tail_keywords = ${JSON.stringify(restoredLongTail)}::jsonb,
        short_description = ${restoredShort},
        optimized_description = ${restoredDesc},
        image_alt_texts = ${JSON.stringify(restoredAlts)}::jsonb,
        faqs = ${JSON.stringify(restoredFaqs)}::jsonb,
        seo_score = ${record.scoreBefore},
        updated_at = NOW()
      WHERE product_id = ${record.productId}
    `

    await sql`
      INSERT INTO seo_optimization_history (
        id, product_id, run_id, previous_fields, new_fields, generated_keywords,
        score_before, score_after, ai_provider, ai_model, approval_status, restored_from_id,
        admin_id, admin_email, notes
      ) VALUES (
        ${newHistoryId}, ${record.productId}, ${record.runId},
        ${JSON.stringify(record.newFields)}::jsonb,
        ${JSON.stringify(record.previousFields)}::jsonb,
        ${JSON.stringify(record.generatedKeywords)}::jsonb,
        ${record.scoreAfter}, ${record.scoreBefore},
        'manual-restore', 'restore', 'restored', ${record.id},
        ${params.adminId}, ${params.adminEmail},
        ${`Restored previous SEO values from optimization ${record.id.slice(0, 8)}`}
      )
    `
  } else {
    await sql`
      UPDATE products SET
        meta_title = ${restoredTitle},
        meta_description = ${restoredMeta},
        short_description = ${restoredShort},
        description = ${restoredDesc}
      WHERE id = ${record.productId}
    `
    const store = getInMemorySeoStore()
    store.metadata[record.productId] = {
      ...(store.metadata[record.productId] || {}),
      seoTitle: restoredTitle,
      metaDescription: restoredMeta,
      focusKeyword: restoredFocus,
      secondaryKeywords: restoredSecondary,
      longTailKeywords: restoredLongTail,
      shortDescription: restoredShort,
      optimizedDescription: restoredDesc,
      imageAltTexts: restoredAlts,
      faqs: restoredFaqs,
      seoScore: record.scoreBefore,
    }
    store.history.unshift({
      id: newHistoryId,
      productId: record.productId,
      productName: record.productName,
      productSlug: record.productSlug,
      runId: record.runId,
      previousFields: record.newFields,
      newFields: record.previousFields,
      generatedKeywords: record.generatedKeywords,
      scoreBefore: record.scoreAfter,
      scoreAfter: record.scoreBefore,
      aiProvider: "manual-restore",
      aiModel: "restore",
      approvalStatus: "restored",
      restoredFromId: record.id,
      adminId: params.adminId,
      adminEmail: params.adminEmail,
      notes: `Restored previous SEO values from optimization ${record.id.slice(0, 8)}`,
      createdAt: new Date().toISOString(),
    })
  }

  if (record.productSlug) {
    try {
      revalidatePath(`/product/${record.productSlug}`)
      revalidatePath("/shop")
    } catch {
      // Safe fallback
    }
  }

  return {
    productId: record.productId,
    productSlug: record.productSlug || "",
    newHistoryId,
  }
}

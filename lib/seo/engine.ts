import { revalidatePath } from "next/cache"
import { sql } from "@/lib/db"
import { getCommercialPriorityTier } from "@/lib/product-catalog-standards"
import { getEligibleTargetProducts, isProductEligibleForTargetCategories } from "./categories"
import {
  buildIntegrationSummary,
  ensureSeoSchema,
  generateUuid,
  getInMemorySeoStore,
  getPakistanDateString,
  getSeoSettings,
  hasDatabaseUrl,
  listModelHealthRecords,
  safeJsonParse,
} from "./db"
import { GeminiStageError, generateProductSeoWithGemini } from "./gemini"
import { getIntegrationRow } from "./google-oauth"
import { fetchCatalogLinkContext, gatherProductResearchWithMeta } from "./keyword-research"
import { scoreGeneratedPayload, scoreSnapshot } from "./scoring"
import { redactErrorMessage, sanitizeInternalPath, sanitizePlainText, sanitizeSeoHtml } from "./security"
import { runTechnicalSeoAudit } from "./technical-audit"
import {
  executeWithDiagnostics,
  extractSeoErrorDetails,
  SEO_FIELD_LIMITS,
  SeoPersistenceValidationError,
} from "./validation"
import type {
  ActivationMode,
  DailyRunRecord,
  GeneratedSeoPayload,
  IntegrationStatus,
  OptimizationHistoryRecord,
  ProductSeoSnapshot,
  RunProgressState,
  RunStageCheckpoint,
  RunTelemetry,
  SeoErrorDetails,
  SeoExecutionPhase,
  SeoPreviewStatus,
  SeoQualityScore,
  SeoSettings,
  SeoStageKey,
  SeoStageRecord,
  SeoStreamMessage,
} from "./types"

export class SeoRunExecutionError extends Error {
  errorCode: string
  failedStage: SeoStageKey
  safeToRetry: boolean
  progressState: RunProgressState
  statusCode: number
  errorDetails?: SeoErrorDetails | null

  constructor(
    message: string,
    opts: {
      errorCode: string
      failedStage: SeoStageKey
      safeToRetry: boolean
      progressState: RunProgressState
      statusCode?: number
      errorDetails?: SeoErrorDetails | null
    },
  ) {
    super(message)
    this.name = "SeoRunExecutionError"
    this.errorCode = opts.errorCode
    this.failedStage = opts.failedStage
    this.safeToRetry = opts.safeToRetry
    this.progressState = opts.progressState
    this.statusCode = opts.statusCode ?? 400
    this.errorDetails = opts.errorDetails ?? null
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
    errorDetails: null,
    safeToRetry: true,
    stages,
    telemetry,
    streamLog: [],
    partialPayload: null,
    streamingField: null,
    streamCharsReceived: 0,
  }
}

function appendStreamLog(
  state: RunProgressState,
  stage: SeoStageKey,
  message: string,
  role: SeoStreamMessage["role"] = "assistant",
): SeoStreamMessage {
  const entry: SeoStreamMessage = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    role,
    stage,
    message,
    timestamp: new Date().toISOString(),
  }
  const existing = Array.isArray(state.streamLog) ? state.streamLog : []
  // Deduplicate identical consecutive messages so retries/polls stay tidy
  const last = existing[existing.length - 1]
  if (last && last.message === message && last.stage === stage) {
    return last
  }
  state.streamLog = [...existing, entry].slice(-40)
  return entry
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

function getCompletedStageKeys(state: RunProgressState | null | undefined): SeoStageKey[] {
  if (!state || !Array.isArray(state.stages)) return []
  return state.stages
    .filter((s) => s.status === "completed" || s.status === "skipped")
    .map((s) => s.key)
}

function deriveRecoveryMetadata(opts: {
  status: DailyRunRecord["status"]
  progressState: RunProgressState | null
  checkpoint: RunStageCheckpoint | null
  generatedPayload: GeneratedSeoPayload | null
  previewStatus?: SeoPreviewStatus | null
  generatedAt?: string | null
  attemptsCount?: number
  lastCheckpointAt?: string | null
}): {
  completedStages: SeoStageKey[]
  previewStatus: SeoPreviewStatus
  generatedContentPreserved: boolean
  nextActionMode: NonNullable<RunProgressState["nextActionMode"]>
  nextActionLabel: string
} {
  const hasSavedContent = Boolean(opts.generatedPayload || opts.checkpoint?.geminiStage?.payload)
  const hasResearch = Boolean(opts.checkpoint?.researchStage?.research)
  const completedStages = getCompletedStageKeys(opts.progressState)
  const previewStatus: SeoPreviewStatus =
    opts.previewStatus === "ready" || (opts.status === "awaiting_approval" && hasSavedContent) || opts.status === "approved"
      ? "ready"
      : opts.previewStatus === "failed"
        ? "failed"
        : "pending"

  let nextActionMode: NonNullable<RunProgressState["nextActionMode"]> = "start"
  let nextActionLabel = "Start Today's SEO"

  if (opts.status === "approved") {
    nextActionMode = "completed"
    nextActionLabel = "View Today's Result"
  } else if (opts.status === "awaiting_approval" && hasSavedContent) {
    nextActionMode = "review"
    nextActionLabel = "Review & Save SEO"
  } else if (hasSavedContent && previewStatus !== "ready") {
    nextActionMode = "retry_preview"
    nextActionLabel = "Retry Preview Preparation (0 AI Calls)"
  } else if (opts.status === "failed" && hasResearch) {
    nextActionMode = "resume_generate"
    nextActionLabel = "Resume AI Generation (Skip Research)"
  } else if (opts.status === "failed") {
    nextActionMode = "resume_prepare"
    nextActionLabel = "Resume From Checkpoint"
  }

  return {
    completedStages,
    previewStatus,
    generatedContentPreserved: hasSavedContent,
    nextActionMode,
    nextActionLabel,
  }
}

function syncProgressRecoveryFields(
  state: RunProgressState,
  opts: {
    status?: DailyRunRecord["status"]
    checkpoint?: RunStageCheckpoint | null
    generatedPayload?: GeneratedSeoPayload | null
    previewStatus?: SeoPreviewStatus
    generatedAt?: string | null
    attemptsCount?: number
  },
) {
  const recovery = deriveRecoveryMetadata({
    status: opts.status || state.overallStatus,
    progressState: state,
    checkpoint: opts.checkpoint || null,
    generatedPayload: opts.generatedPayload || opts.checkpoint?.geminiStage?.payload || null,
    previewStatus: opts.previewStatus ?? state.previewStatus ?? "pending",
    generatedAt: opts.generatedAt ?? state.generatedAt ?? null,
    attemptsCount: opts.attemptsCount ?? state.attemptsCount ?? 0,
  })
  state.completedStages = recovery.completedStages
  state.previewStatus = recovery.previewStatus
  state.generatedContentPreserved = recovery.generatedContentPreserved
  state.nextActionMode = recovery.nextActionMode
  state.nextActionLabel = recovery.nextActionLabel
  if (opts.generatedAt) state.generatedAt = opts.generatedAt
  if (typeof opts.attemptsCount === "number") state.attemptsCount = opts.attemptsCount
  state.lastCheckpointAt = new Date().toISOString()
}

async function runDbWriteWithRetry<T>(fn: () => Promise<T>, label: string, maxRetries = 3): Promise<T> {
  let lastErr: unknown
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await fn()
    } catch (err) {
      lastErr = err
      const msg = err instanceof Error ? err.message : String(err)
      const transient = /timeout|connection|ECONNRESET|ETIMEDOUT|57P01|08006|08001|fetch failed|temporarily/i.test(msg)
      if (!transient || attempt === maxRetries) break
      const delayMs = 250 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 150)
      await new Promise((r) => setTimeout(r, delayMs))
    }
  }
  const reason = redactErrorMessage(lastErr)
  throw new Error(`${label} failed after retries: ${reason}`)
}

async function persistRunProgress(
  state: RunProgressState,
  checkpoint?: RunStageCheckpoint,
  opts?: { strict?: boolean; previewStatus?: SeoPreviewStatus; generatedPayload?: GeneratedSeoPayload | null; modelUsed?: string; generatedAt?: string | null; attemptsCount?: number },
): Promise<void> {
  state.updatedAt = new Date().toISOString()
  syncProgressRecoveryFields(state, {
    checkpoint,
    generatedPayload: opts?.generatedPayload ?? null,
    previewStatus: opts?.previewStatus,
    generatedAt: opts?.generatedAt,
    attemptsCount: opts?.attemptsCount,
  })
  if (!state.runId) return

  const doPersist = async () => {
    if (hasDatabaseUrl) {
      if (opts?.generatedPayload) {
        await sql`
          UPDATE seo_daily_runs
          SET current_stage = ${state.currentStage},
              progress_state = ${JSON.stringify(state)}::jsonb,
              stage_checkpoint = ${JSON.stringify(checkpoint || {})}::jsonb,
              generated_payload = ${JSON.stringify(opts.generatedPayload)}::jsonb,
              ai_model = COALESCE(${opts.modelUsed || null}, ai_model),
              preview_status = ${state.previewStatus || "pending"},
              completed_stages = ${JSON.stringify(state.completedStages || [])}::jsonb,
              generated_at = COALESCE(${opts.generatedAt || null}::timestamp, generated_at),
              attempts_count = GREATEST(attempts_count, ${opts.attemptsCount ?? state.attemptsCount ?? 0}),
              last_checkpoint_at = NOW(),
              updated_at = NOW()
          WHERE id = ${state.runId}
        `
      } else if (checkpoint) {
        await sql`
          UPDATE seo_daily_runs
          SET current_stage = ${state.currentStage},
              progress_state = ${JSON.stringify(state)}::jsonb,
              stage_checkpoint = ${JSON.stringify(checkpoint)}::jsonb,
              preview_status = ${state.previewStatus || "pending"},
              completed_stages = ${JSON.stringify(state.completedStages || [])}::jsonb,
              attempts_count = GREATEST(attempts_count, ${opts?.attemptsCount ?? state.attemptsCount ?? 0}),
              last_checkpoint_at = NOW(),
              updated_at = NOW()
          WHERE id = ${state.runId}
        `
      } else {
        await sql`
          UPDATE seo_daily_runs
          SET current_stage = ${state.currentStage},
              progress_state = ${JSON.stringify(state)}::jsonb,
              preview_status = ${state.previewStatus || "pending"},
              completed_stages = ${JSON.stringify(state.completedStages || [])}::jsonb,
              updated_at = NOW()
          WHERE id = ${state.runId}
        `
      }
    } else {
      const store = getInMemorySeoStore()
      const idx = store.dailyRuns.findIndex((r) => r.id === state.runId)
      if (idx !== -1) {
        const nowIso = new Date().toISOString()
        store.dailyRuns[idx] = {
          ...store.dailyRuns[idx],
          currentStage: state.currentStage,
          progressState: JSON.parse(JSON.stringify(state)),
          completedStages: state.completedStages,
          previewStatus: state.previewStatus,
          generatedContentPreserved: state.generatedContentPreserved,
          lastCheckpointAt: nowIso,
          updatedAt: nowIso,
          ...(checkpoint ? { stageCheckpoint: JSON.parse(JSON.stringify(checkpoint)) } : {}),
          ...(opts?.generatedPayload ? { generatedPayload: JSON.parse(JSON.stringify(opts.generatedPayload)) } : {}),
          ...(opts?.modelUsed ? { aiModel: opts.modelUsed } : {}),
          ...(opts?.generatedAt ? { generatedAt: opts.generatedAt } : {}),
          ...(typeof opts?.attemptsCount === "number"
            ? { attemptsCount: Math.max(store.dailyRuns[idx].attemptsCount || 0, opts.attemptsCount) }
            : {}),
        }
      }
    }
  }

  if (opts?.strict) {
    await runDbWriteWithRetry(doPersist, "Checkpoint persistence", 3)
  } else {
    try {
      await doPersist()
    } catch {
      // Non-critical streaming delta persistence must not abort the active stream
    }
  }
}

function mapDbRunRow(row: any): DailyRunRecord {
  const beforeSnapshot = safeJsonParse<ProductSeoSnapshot>(row.before_snapshot, {} as ProductSeoSnapshot)
  const generatedPayload = safeJsonParse<GeneratedSeoPayload | null>(row.generated_payload, null)
  const validationReport = safeJsonParse<any>(row.validation_report, {})
  const rawProgress = safeJsonParse<RunProgressState | Record<string, never> | null>(row.progress_state, null)
  const stageCheckpoint = safeJsonParse<RunStageCheckpoint | null>(row.stage_checkpoint, null)
  const rawCompleted = safeJsonParse<SeoStageKey[]>(row.completed_stages, [])
  const progressState =
    rawProgress && typeof rawProgress === "object" && "stages" in rawProgress && Array.isArray(rawProgress.stages)
      ? (rawProgress as RunProgressState)
      : null

  const effectivePayload = generatedPayload || stageCheckpoint?.geminiStage?.payload || null
  const generatedAt = row.generated_at
    ? new Date(row.generated_at).toISOString()
    : stageCheckpoint?.geminiStage?.generatedAt || progressState?.generatedAt || null
  const attemptsCount = Number(row.attempts_count) || progressState?.attemptsCount || progressState?.telemetry?.geminiAttempt || 0
  const lastCheckpointAt = row.last_checkpoint_at
    ? new Date(row.last_checkpoint_at).toISOString()
    : progressState?.lastCheckpointAt || null

  const recovery = deriveRecoveryMetadata({
    status: row.status,
    progressState,
    checkpoint: stageCheckpoint,
    generatedPayload: effectivePayload,
    previewStatus: (row.preview_status as SeoPreviewStatus | null) || progressState?.previewStatus || null,
    generatedAt,
    attemptsCount,
    lastCheckpointAt,
  })

  if (progressState) {
    progressState.completedStages =
      recovery.completedStages.length > 0 ? recovery.completedStages : Array.isArray(rawCompleted) ? rawCompleted : []
    progressState.previewStatus = recovery.previewStatus
    progressState.generatedContentPreserved = recovery.generatedContentPreserved
    progressState.generatedAt = generatedAt
    progressState.attemptsCount = attemptsCount
    progressState.lastCheckpointAt = lastCheckpointAt
    progressState.nextActionMode = recovery.nextActionMode
    progressState.nextActionLabel = recovery.nextActionLabel
  }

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
    stageCheckpoint,
    completedStages:
      recovery.completedStages.length > 0 ? recovery.completedStages : Array.isArray(rawCompleted) ? rawCompleted : [],
    previewStatus: recovery.previewStatus,
    generatedAt,
    attemptsCount,
    lastCheckpointAt,
    generatedContentPreserved: recovery.generatedContentPreserved,
    selectionReason: row.selection_reason || null,
    aiProvider: row.ai_provider || "google-gemini",
    aiModel: row.ai_model || "gemini-4-hydrogen",
    gscUsed: Boolean(row.gsc_used),
    ga4Used: Boolean(row.ga4_used),
    beforeSnapshot,
    generatedPayload: effectivePayload,
    scoreBefore: Number(row.score_before) || 0,
    scoreAfter: Number(row.score_after) || 0,
    scoreBeforeBreakdown: validationReport?.scoreBeforeBreakdown || null,
    scoreAfterBreakdown: validationReport?.scoreAfterBreakdown || null,
    technicalAudit: validationReport?.technicalAudit || null,
    research: validationReport?.research || stageCheckpoint?.researchStage?.research || null,
    errorMessage: row.error_message || null,
    initiatedBy: row.initiated_by || null,
    approvedBy: row.approved_by || null,
    startedAt: row.started_at ? new Date(row.started_at).toISOString() : new Date().toISOString(),
    completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null,
    approvedAt: row.approved_at ? new Date(row.approved_at).toISOString() : null,
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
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
  const STALE_MS = 2.5 * 60 * 1000

  if (hasDatabaseUrl) {
    // Heartbeat-aware: check updated_at (not started_at!) so active streaming runs are never prematurely aborted.
    const staleRows = await sql`
      SELECT id, progress_state, current_stage, generated_payload, stage_checkpoint, preview_status, completed_stages
      FROM seo_daily_runs
      WHERE run_date = ${dateStr}::date
        AND status = 'processing'
        AND COALESCE(updated_at, started_at) < NOW() - INTERVAL '150 seconds'
    `
    for (const row of staleRows || []) {
      const existingProgress = safeJsonParse<RunProgressState | null>(row.progress_state, null)
      const checkpoint = safeJsonParse<RunStageCheckpoint | null>(row.stage_checkpoint, null)
      const savedPayload =
        safeJsonParse<GeneratedSeoPayload | null>(row.generated_payload, null) ||
        checkpoint?.geminiStage?.payload ||
        null
      const hasGeneratedContent = Boolean(savedPayload)
      const hasResearch = Boolean(checkpoint?.researchStage?.research)
      const staleStage: SeoStageKey = hasGeneratedContent
        ? "preparing_preview"
        : (row.current_stage as SeoStageKey) || existingProgress?.currentStage || "gemini_processing"

      const errorCode = hasGeneratedContent ? "PREVIEW_RETRY_READY" : "RUN_TIMEOUT"
      const timeoutMsg = hasGeneratedContent
        ? "AI SEO content is safely preserved, but preview preparation stopped before finishing. Click Retry Preview Preparation to rebuild the preview with 0 AI calls."
        : hasResearch
          ? "Previous AI generation timed out before finishing, but your research checkpoint is preserved. Click Resume to skip research and continue."
          : "Previous optimization timed out before completion; safely released for retry. Today's slot was NOT consumed."

      const now = new Date().toISOString()
      let updatedProgress = existingProgress
      if (updatedProgress && Array.isArray(updatedProgress.stages)) {
        updatedProgress.overallStatus = "failed"
        updatedProgress.failedStage = staleStage
        updatedProgress.errorCode = errorCode
        updatedProgress.errorMessage = timeoutMsg
        updatedProgress.safeToRetry = true
        updatedProgress.completedAt = now
        updatedProgress.updatedAt = now
        updatedProgress.telemetry.totalDurationMs = Math.max(
          1,
          new Date(now).getTime() - new Date(updatedProgress.startedAt).getTime(),
        )
        updatedProgress.telemetry.failedBeforeGemini = !updatedProgress.telemetry.geminiCalled && !hasGeneratedContent
        if (hasGeneratedContent) {
          setStageState(updatedProgress, "gemini_processing", {
            status: "completed",
            message: "Generated AI content safely preserved in database.",
          })
        }
        setStageState(updatedProgress, staleStage, {
          status: "failed",
          message: timeoutMsg,
        })
        syncProgressRecoveryFields(updatedProgress, {
          status: "failed",
          checkpoint,
          generatedPayload: savedPayload,
          previewStatus: hasGeneratedContent ? "failed" : "pending",
        })
      }

      const nextPreviewStatus: SeoPreviewStatus = hasGeneratedContent ? "failed" : "pending"
      await sql`
        UPDATE seo_daily_runs
        SET status = 'failed',
            current_stage = ${staleStage},
            preview_status = ${nextPreviewStatus},
            generated_payload = COALESCE(generated_payload, ${savedPayload ? JSON.stringify(savedPayload) : null}::jsonb),
            error_message = ${timeoutMsg},
            progress_state = ${JSON.stringify(updatedProgress || {})}::jsonb,
            completed_stages = ${JSON.stringify(updatedProgress?.completedStages || [])}::jsonb,
            completed_at = NOW(),
            updated_at = NOW()
        WHERE id = ${row.id}
      `
    }
  } else {
    const store = getInMemorySeoStore()
    for (const r of store.dailyRuns) {
      const heartbeatRef = r.updatedAt || r.progressState?.updatedAt || r.startedAt
      if (
        r.runDate === dateStr &&
        r.status === "processing" &&
        Date.now() - new Date(heartbeatRef).getTime() > STALE_MS
      ) {
        const now = new Date().toISOString()
        const savedPayload = r.generatedPayload || r.stageCheckpoint?.geminiStage?.payload || null
        const hasGeneratedContent = Boolean(savedPayload)
        const hasResearch = Boolean(r.stageCheckpoint?.researchStage?.research)
        const staleStage: SeoStageKey = hasGeneratedContent
          ? "preparing_preview"
          : r.progressState?.currentStage || "gemini_processing"
        const errorCode = hasGeneratedContent ? "PREVIEW_RETRY_READY" : "RUN_TIMEOUT"
        const timeoutMsg = hasGeneratedContent
          ? "AI SEO content is safely preserved, but preview preparation stopped before finishing. Click Retry Preview Preparation to rebuild the preview with 0 AI calls."
          : hasResearch
            ? "Previous AI generation timed out before finishing, but your research checkpoint is preserved. Click Resume to skip research and continue."
            : "Previous optimization timed out before completion; safely released for retry. Today's slot was NOT consumed."

        r.status = "failed"
        r.currentStage = staleStage
        r.previewStatus = hasGeneratedContent ? "failed" : "pending"
        r.generatedPayload = savedPayload
        r.generatedContentPreserved = hasGeneratedContent
        r.errorMessage = timeoutMsg
        r.completedAt = now
        r.updatedAt = now
        if (r.progressState) {
          r.progressState.overallStatus = "failed"
          r.progressState.failedStage = staleStage
          r.progressState.errorCode = errorCode
          r.progressState.errorMessage = timeoutMsg
          r.progressState.safeToRetry = true
          r.progressState.completedAt = now
          r.progressState.updatedAt = now
          if (hasGeneratedContent) {
            setStageState(r.progressState, "gemini_processing", {
              status: "completed",
              message: "Generated AI content safely preserved in database.",
            })
          }
          setStageState(r.progressState, staleStage, { status: "failed", message: timeoutMsg })
          syncProgressRecoveryFields(r.progressState, {
            status: "failed",
            checkpoint: r.stageCheckpoint,
            generatedPayload: savedPayload,
            previewStatus: r.previewStatus,
          })
          r.completedStages = r.progressState.completedStages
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

  // Detect duplicate titles, descriptions & cannibalized focus keywords across eligible catalog
  const titleCounts = new Map<string, number>()
  const descCounts = new Map<string, number>()
  const focusKwCounts = new Map<string, number>()
  for (const p of products) {
    const t = p.seoTitle.trim().toLowerCase()
    const d = p.metaDescription.trim().toLowerCase()
    const fk = p.focusKeyword.trim().toLowerCase().replace(/[^a-z0-9\s]+/g, " ").replace(/\s+/g, " ").trim()
    if (t) titleCounts.set(t, (titleCounts.get(t) || 0) + 1)
    if (d) descCounts.set(d, (descCounts.get(d) || 0) + 1)
    if (fk && fk.length >= 4) focusKwCounts.set(fk, (focusKwCounts.get(fk) || 0) + 1)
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
    const fkKey = p.focusKeyword.trim().toLowerCase().replace(/[^a-z0-9\s]+/g, " ").replace(/\s+/g, " ").trim()
    const duplicateMeta = Boolean((tKey && (titleCounts.get(tKey) || 0) > 1) || (dKey && (descCounts.get(dKey) || 0) > 1))
    const cannibalizedKw = Boolean(fkKey && (focusKwCounts.get(fkKey) || 0) > 1)
    const quality = scoreSnapshot(p)
    const weakSeo = quality.total < 70
    const neverOptimized = !optimizedAtMap[p.productId]

    const commercialTier = getCommercialPriorityTier({
      name: p.name,
      slug: p.slug,
      sku: p.sku,
      categoryName: p.categoryName,
      categorySlug: p.categorySlug,
      allCategories: p.allCategories,
    })

    let priorityTier = 7
    let reason = "Previously unoptimized Office Furniture product."

    if (commercialTier >= 3 && (missingTitle || missingMeta || duplicateMeta || weakSeo || cannibalizedKw || neverOptimized)) {
      priorityTier = 1
      reason = "Priority 1: Commercial flagship hero product (IRB-1 to IRB-7 executive table / chair)."
    } else if (cannibalizedKw) {
      priorityTier = 2
      reason = `Priority 2: Shares focus keyword "${p.focusKeyword}" with another product (cannibalization risk).`
    } else if (commercialTier >= 2 && (missingTitle || missingMeta || duplicateMeta || weakSeo || neverOptimized)) {
      priorityTier = 2
      reason = "Priority 2: Commercial priority product (executive table / manager chair)."
    } else if (missingTitle) {
      priorityTier = 3
      reason = "Priority 3: Missing custom SEO title."
    } else if (missingMeta) {
      priorityTier = 4
      reason = "Priority 4: Missing meta description."
    } else if (duplicateMeta) {
      priorityTier = 5
      reason = "Priority 5: Duplicate SEO title or meta description detected."
    } else if (weakSeo) {
      priorityTier = 6
      reason = `Priority 6: Weak or incomplete SEO score (${quality.total}/100).`
    } else if (neverOptimized) {
      priorityTier = 7
      reason = "Priority 7: Not yet optimized by Revive AI SEO Center."
    }

    return { product: p, priorityTier, commercialTier, score: quality.total, reason }
  })

  scoredPool.sort((a, b) => {
    if (a.priorityTier !== b.priorityTier) return a.priorityTier - b.priorityTier
    if (b.commercialTier !== a.commercialTier) return b.commercialTier - a.commercialTier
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
      ? (() => {
          const p = nextCandidate.product
          const score = scoreSnapshot(p).total
          const lastOpt = optimizedMap[p.productId] || null
          const seoStatus =
            !p.seoTitle.trim() && !p.metaDescription.trim()
              ? "Missing SEO"
              : !p.seoTitle.trim()
                ? "Missing Title"
                : !p.metaDescription.trim()
                  ? "Missing Meta"
                  : score < 70
                    ? "Needs Optimization"
                    : lastOpt
                      ? "Optimized"
                      : "Pending Review"
          const descRaw = (p.shortDescription || p.description || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
          return {
            productId: p.productId,
            name: p.name,
            slug: p.slug,
            sku: p.sku || null,
            imageUrl: p.images?.[0] || null,
            price: p.price,
            material: p.material || null,
            dimensions: p.dimensions || null,
            categoryName: p.categoryName,
            reason: nextCandidate.reason,
            currentScore: score,
            lastOptimizedAt: lastOpt,
            seoStatus,
            seoSource: p.seoSource,
            descriptionPreview: descRaw.slice(0, 180),
          }
        })()
      : null,
    lastOptimizedProduct: lastApproved,
    recentHistory: history,
    integrations,
    settings,
    modelHealth: await listModelHealthRecords(),
  }
}

export interface SeoStreamCallbackEvent {
  type: "stage" | "delta" | "log"
  payload: unknown
}

async function getRunRowById(runId: string): Promise<DailyRunRecord | null> {
  if (!hasDatabaseUrl) {
    return getInMemorySeoStore().dailyRuns.find((r) => r.id === runId) || null
  }
  const rows = await sql`SELECT * FROM seo_daily_runs WHERE id = ${runId} LIMIT 1`
  return rows && rows.length > 0 ? mapDbRunRow(rows[0]) : null
}

function normalizePayloadForPreview(product: ProductSeoSnapshot, raw: GeneratedSeoPayload): GeneratedSeoPayload {
  const safeArr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])
  const fallbackTitle = raw.seoTitle?.trim() || `${product.name} | Revive Furniture Pakistan`
  const fallbackMeta = raw.metaDescription?.trim() || product.shortDescription || `Shop ${product.name} at Revive Furniture Pakistan.`
  return {
    ...raw,
    seoTitle: fallbackTitle,
    metaDescription: fallbackMeta,
    focusKeyword: raw.focusKeyword?.trim() || product.focusKeyword || product.name,
    secondaryKeywords: safeArr<string>(raw.secondaryKeywords),
    longTailKeywords: safeArr<string>(raw.longTailKeywords),
    semanticKeywords: safeArr<string>(raw.semanticKeywords),
    searchIntent: raw.searchIntent?.trim() || "commercial investigation",
    entities: safeArr<string>(raw.entities),
    userQuestions: safeArr<string>(raw.userQuestions),
    relatedSearchTerms: safeArr<string>(raw.relatedSearchTerms),
    intentGaps: safeArr<string>(raw.intentGaps),
    shortDescription: raw.shortDescription?.trim() || fallbackMeta,
    descriptionHtml: typeof raw.descriptionHtml === "string" ? raw.descriptionHtml : "",
    shouldRewriteDescription: Boolean(raw.shouldRewriteDescription),
    descriptionRewriteReason: raw.descriptionRewriteReason?.trim() || "SEO preview built from preserved AI output.",
    suggestedSlug: raw.suggestedSlug?.trim() || product.slug,
    features: safeArr<string>(raw.features),
    benefits: safeArr<string>(raw.benefits),
    ogTitle: raw.ogTitle?.trim() || fallbackTitle,
    ogDescription: raw.ogDescription?.trim() || fallbackMeta,
    twitterTitle: raw.twitterTitle?.trim() || fallbackTitle,
    twitterDescription: raw.twitterDescription?.trim() || fallbackMeta,
    robotsIndex: raw.robotsIndex !== false,
    robotsFollow: raw.robotsFollow !== false,
    imageAltTexts: safeArr(raw.imageAltTexts),
    faqs: safeArr(raw.faqs),
    internalLinks: safeArr(raw.internalLinks),
    editorialNotes: raw.editorialNotes?.trim() || "Generated by Revive AI SEO Center.",
  }
}

/**
 * Pure local, deterministic Stage 6 & 7 finalizer.
 * NEVER calls Gemini, GSC, GA4, or external research APIs.
 * Reads preserved generated_payload (or checkpoint.geminiStage.payload) and
 * atomically prepares & saves the Before vs After preview.
 */
export async function finalizePreviewFromSavedRun(params: {
  runId: string
  emitEvent?: (type: SeoStreamCallbackEvent["type"], payload: unknown) => void
  onScore?: (product: ProductSeoSnapshot, payload: GeneratedSeoPayload) => SeoQualityScore
}): Promise<{
  status: "awaiting_approval"
  message: string
  run: DailyRunRecord
  progressState: RunProgressState
}> {
  await ensureSeoSchema()
  const run = await getRunRowById(params.runId)
  if (!run) {
    throw new Error("SEO run not found for preview preparation.")
  }

  const product = run.beforeSnapshot
  const checkpoint: RunStageCheckpoint = run.stageCheckpoint ? JSON.parse(JSON.stringify(run.stageCheckpoint)) : {}
  const rawPayload = run.generatedPayload || checkpoint.geminiStage?.payload || null
  if (!rawPayload) {
    const emptyState = run.progressState || createInitialProgressState(run.aiModel, run.startedAt)
    emptyState.runId = run.id
    emptyState.overallStatus = "failed"
    emptyState.failedStage = "gemini_processing"
    emptyState.errorCode = "NO_GENERATED_CONTENT"
    emptyState.errorMessage = "No generated AI content is available yet for this run. Run AI generation first."
    syncProgressRecoveryFields(emptyState, { status: "failed", checkpoint, previewStatus: "pending" })
    throw new SeoRunExecutionError(emptyState.errorMessage, {
      errorCode: "NO_GENERATED_CONTENT",
      failedStage: "gemini_processing",
      safeToRetry: true,
      progressState: emptyState,
      statusCode: 400,
    })
  }

  const startMs = Date.now()
  const modelUsed = checkpoint.geminiStage?.modelUsed || run.aiModel || "gemini-4-hydrogen"
  const progressState: RunProgressState = run.progressState
    ? JSON.parse(JSON.stringify(run.progressState))
    : createInitialProgressState(modelUsed, run.startedAt)

  progressState.runId = run.id
  progressState.overallStatus = "processing"
  progressState.errorCode = null
  progressState.errorMessage = null
  progressState.errorDetails = null
  progressState.failedStage = null
  progressState.telemetry.previewAttempts = (progressState.telemetry.previewAttempts || 0) + 1
  progressState.telemetry.geminiModel = modelUsed
  progressState.telemetry.geminiStatus = "succeeded"

  // Ensure Stages 1-5 remain marked completed — NEVER reset completed stages!
  for (const key of ["initializing", "selecting_product", "analyzing_product", "fetching_research", "gemini_processing"] as SeoStageKey[]) {
    const st = progressState.stages.find((s) => s.key === key)
    if (st && st.status !== "completed") {
      setStageState(progressState, key, {
        status: "completed",
        message: key === "gemini_processing" ? `Preserved AI content ready (${modelUsed}, 0 extra AI calls).` : "Restored from checkpoint.",
      })
    }
  }

  setStageState(progressState, "preparing_preview", {
    status: "in_progress",
    completedAt: null,
    message: "Preparing Before vs After SEO preview locally (0 AI calls)...",
    substeps: ["Normalizing optional SEO fields", "Computing projected SEO score & technical audit"],
  })
  params.emitEvent?.("stage", progressState)

  try {
    const safePayload = normalizePayloadForPreview(product, rawPayload)
    const scoreBeforeObj: SeoQualityScore = checkpoint.analyzedProduct?.scoreBeforeObj || scoreSnapshot(product)
    const technicalAudit = checkpoint.analyzedProduct?.technicalAudit || runTechnicalSeoAudit(product)
    const research = checkpoint.researchStage?.research || run.research || null
    const scorer = params.onScore || scoreGeneratedPayload
    const scoreAfterObj: SeoQualityScore = scorer(product, safePayload)

    const validationReport = {
      scoreBeforeBreakdown: scoreBeforeObj,
      scoreAfterBreakdown: scoreAfterObj,
      technicalAudit,
      research,
    }

    setStageState(progressState, "preparing_preview", {
      status: "completed",
      message: `SEO preview prepared locally (Score ${scoreBeforeObj.total} → ${scoreAfterObj.total}/100, 0 AI calls).`,
      substeps: [
        `SEO title prepared (${safePayload.seoTitle.length} chars)`,
        `Meta description prepared (${safePayload.metaDescription.length} chars)`,
        `Before (${scoreBeforeObj.total}/100) vs After (${scoreAfterObj.total}/100)`,
        `FAQs: ${safePayload.faqs.length} · Images: ${safePayload.imageAltTexts.length} · Links: ${safePayload.internalLinks.length}`,
      ],
    })

    setStageState(progressState, "finalizing_draft", {
      status: "in_progress",
      completedAt: null,
      message: "Saving awaiting_approval draft to database (manual SEO remains untouched)...",
      substeps: ["Persisting preview report & preserving AI output"],
    })

    const gscUsed = Boolean(research?.gscData?.available)
    const ga4Used = Boolean(research?.ga4Data?.available)
    const completedIso = new Date().toISOString()
    progressState.overallStatus = "awaiting_approval"
    progressState.completedAt = completedIso
    progressState.partialPayload = safePayload
    progressState.streamingField = null
    progressState.telemetry.totalDurationMs = Math.max(
      progressState.telemetry.totalDurationMs || 0,
      Math.max(1, Date.now() - new Date(progressState.startedAt).getTime()),
    )
    progressState.telemetry.failedBeforeGemini = null
    setStageState(progressState, "finalizing_draft", {
      status: "completed",
      message: "AI SEO draft saved as awaiting approval. Manual SEO remains preserved.",
      substeps: [
        "Draft persisted with status: awaiting_approval",
        "Manual SEO fields on product are preserved until you review & activate",
      ],
    })
    syncProgressRecoveryFields(progressState, {
      status: "awaiting_approval",
      checkpoint,
      generatedPayload: safePayload,
      previewStatus: "ready",
      generatedAt: run.generatedAt || checkpoint.geminiStage?.generatedAt || completedIso,
      attemptsCount: run.attemptsCount || progressState.attemptsCount || 0,
    })

    params.emitEvent?.(
      "log",
      appendStreamLog(
        progressState,
        "finalizing_draft",
        `Preview ready! SEO score projected from ${scoreBeforeObj.total}/100 to ${scoreAfterObj.total}/100. Review the content below and click Save SEO when ready.`,
      ),
    )
    params.emitEvent?.("stage", progressState)

    await runDbWriteWithRetry(async () => {
      if (hasDatabaseUrl) {
        await sql`
          UPDATE seo_daily_runs SET
            status = 'awaiting_approval',
            ai_model = ${modelUsed},
            gsc_used = ${gscUsed},
            ga4_used = ${ga4Used},
            generated_payload = ${JSON.stringify(safePayload)}::jsonb,
            validation_report = ${JSON.stringify(validationReport)}::jsonb,
            current_stage = ${progressState.currentStage},
            preview_status = 'ready',
            progress_state = ${JSON.stringify(progressState)}::jsonb,
            stage_checkpoint = ${JSON.stringify(checkpoint)}::jsonb,
            completed_stages = ${JSON.stringify(progressState.completedStages || [])}::jsonb,
            score_before = ${scoreBeforeObj.total},
            score_after = ${scoreAfterObj.total},
            error_message = NULL,
            completed_at = NOW(),
            last_checkpoint_at = NOW(),
            updated_at = NOW()
          WHERE id = ${run.id}
        `
      } else {
        const store = getInMemorySeoStore()
        const idx = store.dailyRuns.findIndex((r) => r.id === run.id)
        if (idx !== -1) {
          store.dailyRuns[idx] = {
            ...store.dailyRuns[idx],
            status: "awaiting_approval",
            currentStage: progressState.currentStage,
            previewStatus: "ready",
            generatedContentPreserved: true,
            completedStages: progressState.completedStages,
            progressState: JSON.parse(JSON.stringify(progressState)),
            stageCheckpoint: JSON.parse(JSON.stringify(checkpoint)),
            aiModel: modelUsed,
            gscUsed,
            ga4Used,
            generatedPayload: safePayload,
            scoreBefore: scoreBeforeObj.total,
            scoreAfter: scoreAfterObj.total,
            scoreBeforeBreakdown: scoreBeforeObj,
            scoreAfterBreakdown: scoreAfterObj,
            technicalAudit,
            research: research || undefined,
            errorMessage: null,
            completedAt: completedIso,
            lastCheckpointAt: completedIso,
            updatedAt: completedIso,
          }
        }
      }
    }, "Saving SEO preview draft", 3)

    const completedRun = (await getRunRowById(run.id))!
    return {
      status: "awaiting_approval",
      message: `AI SEO analysis completed for ${product.name}. Review Before vs After and choose whether to save draft or activate AI SEO.`,
      run: completedRun,
      progressState,
    }
  } catch (err) {
    const rawMsg = redactErrorMessage(err)
    const msg = `AI content IS safely preserved in the database, but preview preparation failed: ${rawMsg}. Retry Preview Preparation (0 AI calls).`
    const nowIso = new Date().toISOString()
    progressState.overallStatus = "failed"
    progressState.failedStage = "preparing_preview"
    progressState.errorCode = "PREVIEW_RETRY_READY"
    progressState.errorMessage = msg
    progressState.safeToRetry = true
    progressState.completedAt = nowIso
    progressState.updatedAt = nowIso
    progressState.telemetry.totalDurationMs = Math.max(
      progressState.telemetry.totalDurationMs || 0,
      Math.max(1, Date.now() - startMs),
    )
    setStageState(progressState, "preparing_preview", {
      status: "failed",
      message: msg,
    })
    syncProgressRecoveryFields(progressState, {
      status: "failed",
      checkpoint,
      generatedPayload: rawPayload,
      previewStatus: "failed",
      generatedAt: run.generatedAt || checkpoint.geminiStage?.generatedAt || null,
      attemptsCount: run.attemptsCount || 0,
    })
    params.emitEvent?.("log", appendStreamLog(progressState, "preparing_preview", msg))
    params.emitEvent?.("stage", progressState)

    // Best-effort status persist while keeping generated_payload untouched!
    try {
      if (hasDatabaseUrl) {
        await sql`
          UPDATE seo_daily_runs SET
            status = 'failed',
            current_stage = 'preparing_preview',
            preview_status = 'failed',
            error_message = ${msg},
            progress_state = ${JSON.stringify(progressState)}::jsonb,
            completed_stages = ${JSON.stringify(progressState.completedStages || [])}::jsonb,
            completed_at = NOW(),
            updated_at = NOW()
          WHERE id = ${run.id}
        `
      } else {
        const store = getInMemorySeoStore()
        const idx = store.dailyRuns.findIndex((r) => r.id === run.id)
        if (idx !== -1) {
          store.dailyRuns[idx].status = "failed"
          store.dailyRuns[idx].currentStage = "preparing_preview"
          store.dailyRuns[idx].previewStatus = "failed"
          store.dailyRuns[idx].generatedContentPreserved = true
          store.dailyRuns[idx].errorMessage = msg
          store.dailyRuns[idx].progressState = JSON.parse(JSON.stringify(progressState))
          store.dailyRuns[idx].completedStages = progressState.completedStages
          store.dailyRuns[idx].completedAt = nowIso
          store.dailyRuns[idx].updatedAt = nowIso
        }
      }
    } catch {
      // Never hide the original preview failure
    }

    throw new SeoRunExecutionError(msg, {
      errorCode: "PREVIEW_RETRY_READY",
      failedStage: "preparing_preview",
      safeToRetry: true,
      progressState,
      statusCode: 500,
    })
  }
}

export async function retryPreviewOnly(runId: string) {
  return finalizePreviewFromSavedRun({ runId })
}

export async function runDailySeoOptimization(params: {
  adminEmail: string
  reoptimizeProductId?: string | null
  retryRunId?: string | null
  phase?: SeoExecutionPhase
  timeoutMs?: number
  abortSignal?: AbortSignal
  onEvent?: (event: SeoStreamCallbackEvent) => void
  forceRegenerate?: boolean
}): Promise<{
  status: "completed_today" | "awaiting_approval" | "in_progress" | "no_eligible_products" | "prepared" | "generated"
  message: string
  run?: DailyRunRecord
  progressState?: RunProgressState
}> {
  const phase: SeoExecutionPhase = params.phase || "auto"
  const emitEvent = (type: SeoStreamCallbackEvent["type"], payload: unknown) => {
    try {
      params.onEvent?.({ type, payload })
    } catch {
      // Event stream listeners must never break the SEO pipeline
    }
  }
  const startMs = Date.now()
  const startedAtIso = new Date(startMs).toISOString()

  await ensureSeoSchema()
  const settings = await getSeoSettings()
  const todayDate = getPakistanDateString()

  await releaseStaleProcessingRuns(todayDate)

  // Dedicated Stage 6-7 Preview-Only phase — ZERO Gemini calls, ZERO research calls!
  if (phase === "preview") {
    const targetId = params.retryRunId || (await getTodayRun(todayDate))?.id
    if (!targetId) {
      throw new Error("No SEO run found to prepare preview for.")
    }
    return finalizePreviewFromSavedRun({ runId: targetId, emitEvent })
  }

  // Check existing today state before acquiring lock (or resuming a failed run)
  const existingToday = await getTodayRun(todayDate)
  if (existingToday && !params.retryRunId) {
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
      // Allow phase="generate" to continue the SAME prepared run seamlessly
      const isPreparedContinuation =
        phase === "generate" &&
        Boolean(existingToday.stageCheckpoint?.researchStage?.research) &&
        !existingToday.generatedPayload
      if (!isPreparedContinuation) {
        return {
          status: "in_progress",
          message: "An optimization run is already in progress for today. Tracking live progress...",
          run: existingToday,
          progressState: existingToday.progressState || undefined,
        }
      }
    }
  }

  let checkpoint: RunStageCheckpoint = {}
  let resumingRun: DailyRunRecord | null = null
  if (params.retryRunId) {
    resumingRun = await getRunRowById(params.retryRunId)
    if (
      resumingRun &&
      ["failed", "processing"].includes(resumingRun.status) &&
      resumingRun.beforeSnapshot?.productId
    ) {
      checkpoint = resumingRun.stageCheckpoint ? JSON.parse(JSON.stringify(resumingRun.stageCheckpoint)) : {}
    } else {
      resumingRun = null
    }
  } else if (
    existingToday &&
    (existingToday.status === "failed" ||
      (phase === "generate" && existingToday.status === "processing")) &&
    existingToday.beforeSnapshot?.productId
  ) {
    // Automatically reuse saved checkpoint if retrying same failed run today (or continuing a prepared run)
    const sameTarget =
      !params.reoptimizeProductId || String(params.reoptimizeProductId) === String(existingToday.productId)
    if (sameTarget) {
      resumingRun = existingToday
      checkpoint = existingToday.stageCheckpoint ? JSON.parse(JSON.stringify(existingToday.stageCheckpoint)) : {}
    }
  }

  // Shortcut: if generated AI content already exists on the resumed run and we're NOT explicitly forcing regeneration,
  // NEVER call Gemini again — rebuild preview locally immediately!
  const preservedExistingPayload =
    !params.forceRegenerate &&
    resumingRun &&
    (resumingRun.generatedPayload || checkpoint.geminiStage?.payload)
  if (preservedExistingPayload && (phase === "auto" || phase === "generate")) {
    if (phase === "generate") {
      return {
        status: "generated",
        message: "AI SEO content is already preserved in database (0 extra AI calls). Ready for preview preparation.",
        run: resumingRun!,
        progressState: resumingRun!.progressState || undefined,
      }
    }
    return finalizePreviewFromSavedRun({ runId: resumingRun!.id, emitEvent })
  }

  const progressState =
    resumingRun?.progressState && Array.isArray(resumingRun.progressState.stages) && phase === "generate"
      ? (JSON.parse(JSON.stringify(resumingRun.progressState)) as RunProgressState)
      : createInitialProgressState(settings.geminiModel, startedAtIso)
  progressState.overallStatus = "processing"
  progressState.errorCode = null
  progressState.errorMessage = null
  progressState.errorDetails = null
  if (resumingRun?.progressState?.failedStage) {
    progressState.telemetry.resumedFromStage = resumingRun.progressState.failedStage
  }

  setStageState(progressState, "initializing", {
    status: "in_progress",
    message: resumingRun
      ? `Resuming failed run from checkpoint (skipped already completed stages)...`
      : "Validating admin session, database connection & daily optimization lock...",
    substeps: [
      "Admin session verified",
      hasDatabaseUrl ? "Connected to PostgreSQL database" : "Using local preview store",
      `Checking optimization lock for ${todayDate} (Asia/Karachi)`,
    ],
  })
  emitEvent(
    "log",
    appendStreamLog(
      progressState,
      "initializing",
      resumingRun
        ? "Resuming today's run from your last verified checkpoint — no completed work is repeated."
        : `Checking today's Pakistan Standard Time slot (${todayDate}) and initializing the SEO writer...`,
    ),
  )
  emitEvent("stage", progressState)

  setStageState(progressState, "initializing", {
    status: "completed",
    message: resumingRun ? "Checkpoint loaded; resuming safely." : "Engine initialized. Daily slot available.",
    substeps: [
      "Admin request validated",
      hasDatabaseUrl ? "PostgreSQL connection healthy" : "Preview database ready",
      "Daily PKT slot confirmed open",
    ],
  })
  emitEvent("stage", progressState)

  let resolution: Awaited<ReturnType<typeof getEligibleTargetProducts>>["resolution"]
  let product: ProductSeoSnapshot
  let selectionReason: string
  let runId: string

  setStageState(progressState, "selecting_product", {
    status: "in_progress",
    message: "Scanning Office Furniture categories and checking product eligibility...",
    substeps: ["Loading active Office Furniture category tree"],
  })

  try {
    const [eligibleRes, optimizedMap] = await Promise.all([
      getEligibleTargetProducts(settings),
      resumingRun ? Promise.resolve({} as Record<string, string>) : getProductOptimizationTimestamps(),
    ])
    resolution = eligibleRes.resolution

    if (resumingRun) {
      product = resumingRun.beforeSnapshot
      selectionReason = resumingRun.selectionReason || "Resumed from failed stage checkpoint."
      runId = resumingRun.id
    } else {
      const products = await overlayInMemoryMetadata(eligibleRes.products)

      if (params.reoptimizeProductId) {
        const eligibilityCheck = await isProductEligibleForTargetCategories(params.reoptimizeProductId, settings)
        if (!eligibilityCheck.eligible) {
          throw new Error(eligibilityCheck.reason || "Selected product is not eligible.")
        }
      }

      const selection = selectNextEligibleProduct(products, optimizedMap, settings, params.reoptimizeProductId)
      if (!selection) {
        const noProdMsg =
          products.length === 0
            ? "No active Office Furniture products were found in the target category tree."
            : "All eligible Office Furniture products have already been optimized recently. Use Re-optimize if you want to refresh a specific product."
        setStageState(progressState, "selecting_product", { status: "failed", message: noProdMsg })
        progressState.overallStatus = "failed"
        progressState.failedStage = "selecting_product"
        progressState.errorCode = "NO_ELIGIBLE_PRODUCTS"
        progressState.errorMessage = noProdMsg
        progressState.safeToRetry = false
        progressState.telemetry.failedBeforeGemini = true
        progressState.completedAt = new Date().toISOString()
        progressState.telemetry.totalDurationMs = Date.now() - startMs
        return { status: "no_eligible_products", message: noProdMsg, progressState }
      }
      product = selection.product
      selectionReason = selection.reason
      runId = generateUuid()
    }
  } catch (err) {
    const msg = redactErrorMessage(err)
    setStageState(progressState, "selecting_product", { status: "failed", message: msg })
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

  progressState.runId = runId
  setStageState(progressState, "selecting_product", {
    status: "completed",
    message: `Selected "${product.name}" for optimization.`,
    substeps: [
      `Product: ${product.name} (${product.categoryName || "Office Furniture"})`,
      selectionReason,
      `Run ID: ${runId.slice(0, 8)}…`,
    ],
  })
  emitEvent(
    "log",
    appendStreamLog(
      progressState,
      "selecting_product",
      `Today's selected product is ${product.name}${product.sku ? ` (SKU: ${product.sku})` : ""}. ${selectionReason}`,
    ),
  )
  emitEvent("stage", progressState)

  if (hasDatabaseUrl) {
    try {
      if (resumingRun) {
        await sql`
          UPDATE seo_daily_runs
          SET status = 'processing',
              error_message = NULL,
              ai_model = ${settings.geminiModel},
              current_stage = 'analyzing_product',
              progress_state = ${JSON.stringify(progressState)}::jsonb,
              started_at = NOW(),
              completed_at = NULL,
              updated_at = NOW()
          WHERE id = ${runId}
        `
      } else {
        await executeWithDiagnostics(
          "seo_daily_runs",
          [
            {
              field: "selectionReason",
              column: "selection_reason",
              value: selectionReason,
              maxLength: SEO_FIELD_LIMITS.selectionReason,
            },
            {
              field: "aiModel",
              column: "ai_model",
              value: settings.geminiModel,
              maxLength: SEO_FIELD_LIMITS.aiModel,
            },
            {
              field: "initiatedBy",
              column: "initiated_by",
              value: params.adminEmail,
              maxLength: SEO_FIELD_LIMITS.adminIdentifier,
            },
          ],
          async () => {
            await sql`
              INSERT INTO seo_daily_runs (
                id, run_date, product_id, status, selection_reason, ai_provider, ai_model,
                before_snapshot, current_stage, progress_state, stage_checkpoint, initiated_by, started_at
              ) VALUES (
                ${runId}, ${todayDate}::date, ${product.productId}, 'processing',
                ${selectionReason}, 'google-gemini', ${settings.geminiModel},
                ${JSON.stringify(product)}::jsonb, 'analyzing_product',
                ${JSON.stringify(progressState)}::jsonb, '{}'::jsonb, ${params.adminEmail}, NOW()
              )
            `
          },
          hasDatabaseUrl,
        )
      }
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
    if (resumingRun) {
      const idx = store.dailyRuns.findIndex((r) => r.id === runId)
      if (idx !== -1) {
        store.dailyRuns[idx].status = "processing"
        store.dailyRuns[idx].errorMessage = null
        store.dailyRuns[idx].updatedAt = new Date().toISOString()
        store.dailyRuns[idx].progressState = JSON.parse(JSON.stringify(progressState))
      }
    } else {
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
        stageCheckpoint: {},
        selectionReason,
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
  }

  try {
    // Stage 3: Analyzing Product Data (Checkpoint-aware)
    let scoreBeforeObj: SeoQualityScore
    let technicalAudit: ReturnType<typeof runTechnicalSeoAudit>
    if (checkpoint.analyzedProduct?.scoreBeforeObj && checkpoint.analyzedProduct?.technicalAudit) {
      scoreBeforeObj = checkpoint.analyzedProduct.scoreBeforeObj
      technicalAudit = checkpoint.analyzedProduct.technicalAudit
      setStageState(progressState, "analyzing_product", {
        status: "completed",
        message: `Restored product analysis from checkpoint (baseline: ${scoreBeforeObj.total}/100).`,
        substeps: ["Reused Stage 3 baseline snapshot & technical audit checkpoint"],
      })
    } else {
      setStageState(progressState, "analyzing_product", {
        status: "in_progress",
        message: `Inspecting metadata, specs, and ${product.images.length} image(s) for ${product.name}...`,
        substeps: ["Reading manual vs AI SEO source, specs & technical tags"],
      })
      scoreBeforeObj = scoreSnapshot(product)
      technicalAudit = runTechnicalSeoAudit(product)
      checkpoint.analyzedProduct = { scoreBeforeObj, technicalAudit }
      setStageState(progressState, "analyzing_product", {
        status: "completed",
        message: `Product context verified (baseline score: ${scoreBeforeObj.total}/100).`,
        substeps: [
          `Active SEO source: ${product.seoSource.toUpperCase()}`,
          `Title: ${product.seoTitle ? `${product.seoTitle.length} chars` : "not set"}`,
          `Meta description: ${product.metaDescription ? `${product.metaDescription.length} chars` : "not set"}`,
          `Baseline technical SEO check: ${technicalAudit.score}/100`,
        ],
      })
      emitEvent(
        "log",
        appendStreamLog(
          progressState,
          "analyzing_product",
          `Analyzed ${product.images.length} product image(s), specs, and existing metadata. Baseline SEO score: ${scoreBeforeObj.total}/100 (technical readiness: ${technicalAudit.score}/100).`,
        ),
      )
      emitEvent("stage", progressState)
      await persistRunProgress(progressState, checkpoint)
    }

    // Stage 4: Fetching SEO Research (Checkpoint-aware)
    let research: NonNullable<RunStageCheckpoint["researchStage"]>["research"]
    let linkContext: NonNullable<RunStageCheckpoint["researchStage"]>["linkContext"]
    let fromCache = false

    if (checkpoint.researchStage?.research && checkpoint.researchStage?.linkContext) {
      research = checkpoint.researchStage.research
      linkContext = checkpoint.researchStage.linkContext
      fromCache = true
      progressState.telemetry.gscStatus = research.gscData.available ? "cached" : "unavailable"
      progressState.telemetry.ga4Status = research.ga4Data.available ? "cached" : "skipped"
      progressState.telemetry.serpStatus = research.serpStatus
      progressState.telemetry.autocompleteSuggestionsCount = research.autocompleteSuggestions.length
      progressState.telemetry.internalLinkCandidatesCount =
        linkContext.officeCategories.length + linkContext.relatedProducts.length + linkContext.relevantBlogs.length
      setStageState(progressState, "fetching_research", {
        status: "completed",
        message: "Restored SEO research & internal link candidates from saved checkpoint.",
        substeps: [
          "Skipped external GSC/GA4/Autocomplete fetches (reused checkpoint)",
          `SERP status: ${research.serpStatus}`,
        ],
      })
    } else {
      progressState.telemetry.gscStatus = "checking"
      progressState.telemetry.ga4Status = "checking"
      setStageState(progressState, "fetching_research", {
        status: "in_progress",
        message: "Checking Search Console, GA4, Google Autocomplete (PK), SERP & catalog links...",
        substeps: [
          "Checking cached keyword research",
          "Checking Google Search Console & GA4 signals",
          "Querying Google Autocomplete (PK) & SERP availability",
        ],
      })
      await persistRunProgress(progressState, checkpoint)

      const [researchMeta, fetchedLinkContext] = await Promise.all([
        gatherProductResearchWithMeta(product, false),
        fetchCatalogLinkContext(product, resolution.includedCategories),
      ])
      research = researchMeta.research
      linkContext = fetchedLinkContext
      fromCache = researchMeta.fromCache
      checkpoint.researchStage = {
        research,
        linkContext,
        fromCache,
        autocompleteRequestsMade: researchMeta.autocompleteRequestsMade,
      }

      const gscReason = research.gscData.reason || ""
      const ga4Reason = research.ga4Data.reason || ""
      progressState.telemetry.gscStatus = fromCache
        ? research.gscData.available
          ? "cached"
          : "unavailable"
        : research.gscData.available
          ? "live"
          : /request failed|error|401|403|429|quota|token|auth/i.test(gscReason)
            ? "error"
            : "unavailable"
      progressState.telemetry.ga4Status = fromCache
        ? research.ga4Data.available
          ? "cached"
          : "skipped"
        : research.ga4Data.available
          ? "live"
          : /error|401|403|429|quota|token|auth/i.test(ga4Reason)
            ? "error"
            : "skipped"
      progressState.telemetry.serpStatus = research.serpStatus
      progressState.telemetry.autocompleteRequestsMade = researchMeta.autocompleteRequestsMade
      progressState.telemetry.autocompleteSuggestionsCount = research.autocompleteSuggestions.length
      progressState.telemetry.internalLinkCandidatesCount =
        linkContext.officeCategories.length + linkContext.relatedProducts.length + linkContext.relevantBlogs.length

      setStageState(progressState, "fetching_research", {
        status: "completed",
        message: fromCache
          ? "Loaded cached SEO research & prepared internal link candidates."
          : `Research collected (GSC: ${progressState.telemetry.gscStatus}, GA4: ${progressState.telemetry.ga4Status}, SERP: ${research.serpStatus}).`,
        substeps: [
          `GSC status: ${progressState.telemetry.gscStatus}`,
          `GA4 status: ${progressState.telemetry.ga4Status}`,
          `SERP status: ${research.serpStatus} — ${research.serpNote.slice(0, 110)}`,
          `Verified ${progressState.telemetry.internalLinkCandidatesCount} internal linking target(s)`,
        ],
      })
      emitEvent(
        "log",
        appendStreamLog(
          progressState,
          "fetching_research",
          `Research ready — GSC: ${progressState.telemetry.gscStatus}, GA4: ${progressState.telemetry.ga4Status}, ${research.autocompleteSuggestions.length} Pakistan autocomplete signal(s), and ${progressState.telemetry.internalLinkCandidatesCount} verified internal link candidate(s). Primary seed keyword: "${research.focusKeyword}".`,
        ),
      )
      await persistRunProgress(progressState, checkpoint, { strict: true })
    }

    // If caller requested ONLY Phase 1 (prepare), return immediately so Stage 5 gets its own fresh serverless timeout window!
    if (phase === "prepare") {
      syncProgressRecoveryFields(progressState, { status: "processing", checkpoint, previewStatus: "pending" })
      emitEvent("stage", progressState)
      const preparedRun = (await getRunRowById(runId))!
      return {
        status: "prepared",
        message: `Prepared product analysis and research checkpoint for ${product.name}.`,
        run: preparedRun,
        progressState,
      }
    }

    // Stage 5: Gemini AI Processing (Checkpoint-aware)
    let payload: GeneratedSeoPayload
    let modelUsed: string

    if (checkpoint.geminiStage?.payload && checkpoint.geminiStage?.modelUsed) {
      payload = checkpoint.geminiStage.payload
      modelUsed = checkpoint.geminiStage.modelUsed
      progressState.telemetry.geminiCalled = false
      progressState.telemetry.geminiModel = modelUsed
      progressState.telemetry.geminiStatus = "succeeded"
      setStageState(progressState, "gemini_processing", {
        status: "completed",
        message: `Restored Gemini (${modelUsed}) generated SEO payload from checkpoint (0 credits consumed).`,
        substeps: ["Reused previously validated Gemini output without re-calling API"],
      })
    } else {
      progressState.telemetry.geminiPrimaryModel = settings.geminiModel
      progressState.telemetry.geminiModel = settings.geminiModel
      progressState.telemetry.geminiAttempt = 0
      progressState.telemetry.geminiMaxAttempts = 6
      progressState.telemetry.geminiFallbackActivated = false
      progressState.telemetry.geminiFallbackReason = null
      progressState.telemetry.geminiTriedModels = []
      progressState.telemetry.geminiStatus = "preparing"
      setStageState(progressState, "gemini_processing", {
        status: "in_progress",
        message: `Preparing structured SEO prompt for ${settings.geminiModel}...`,
        substeps: ["Building grounded product specification & keyword prompt"],
      })
      await persistRunProgress(progressState, checkpoint)

      const geminiBudgetMs = params.timeoutMs
        ? Math.max(25000, params.timeoutMs - 4000)
        : Number(process.env.GEMINI_REQUEST_TIMEOUT_MS) || 55000
      let lastDeltaPersistAt = 0

      const genRes = await generateProductSeoWithGemini({
        product,
        research,
        linkContext,
        settings,
        timeoutMs: geminiBudgetMs,
        abortSignal: params.abortSignal,
        hooks: {
          onPromptPrepared: async (model) => {
            progressState.telemetry.geminiPrimaryModel = model
            progressState.telemetry.geminiModel = model
            progressState.telemetry.geminiStatus = "preparing"
            setStageState(progressState, "gemini_processing", {
              status: "in_progress",
              message: `Prompt ready. Connecting to ${model} for live streaming...`,
              substeps: [`Primary model: ${model}`, "Master SEO prompt loaded (revive-seo-v3)"],
            })
            emitEvent(
              "log",
              appendStreamLog(
                progressState,
                "gemini_processing",
                `Writing grounded Pakistan-market SEO content with ${model}. Streaming output live as each section is drafted...`,
              ),
            )
            emitEvent("stage", progressState)
            await persistRunProgress(progressState, checkpoint)
          },
          onRequestSent: async (model, attempt, maxAttempts) => {
            progressState.telemetry.geminiCalled = true
            progressState.telemetry.geminiModel = model
            progressState.telemetry.geminiAttempt = attempt
            progressState.telemetry.geminiMaxAttempts = maxAttempts
            progressState.telemetry.geminiStatus = progressState.telemetry.geminiFallbackActivated
              ? "fallback_active"
              : "waiting_response"
            setStageState(progressState, "gemini_processing", {
              status: "in_progress",
              message: progressState.telemetry.geminiFallbackActivated
                ? `Fallback active — streaming from ${model} (attempt ${attempt}/${maxAttempts})...`
                : `Connected to Gemini AI (${model}, attempt ${attempt}/${maxAttempts}). Awaiting first tokens...`,
              substeps: [
                `Active model: ${model} (attempt ${attempt}/${maxAttempts})`,
                progressState.telemetry.geminiFallbackActivated
                  ? `Fallback reason: ${progressState.telemetry.geminiFallbackReason || "Primary model unavailable"}`
                  : "Streaming structured SEO fields in real time...",
              ],
            })
            emitEvent("stage", progressState)
            await persistRunProgress(progressState, checkpoint)
          },
          onContentDelta: async (delta) => {
            progressState.partialPayload = delta.partialPayload
            progressState.streamingField = delta.activeField
            progressState.streamCharsReceived = delta.charsReceived
            progressState.telemetry.geminiStatus = "waiting_response"
            const fieldLabel = delta.activeField ? delta.activeField.replace(/([A-Z])/g, " $1").toLowerCase() : "content"
            setStageState(progressState, "gemini_processing", {
              status: "in_progress",
              message: delta.activeField
                ? `Writing ${fieldLabel} live with ${delta.model} (${delta.charsReceived.toLocaleString()} chars)...`
                : `Drafting structured SEO response (${delta.charsReceived.toLocaleString()} chars)...`,
              substeps: [
                `Streaming from ${delta.model}`,
                `Received ${delta.charsReceived.toLocaleString()} characters in ${(delta.elapsedMs / 1000).toFixed(1)}s`,
              ],
            })
            emitEvent("delta", {
              model: delta.model,
              activeField: delta.activeField,
              partialPayload: delta.partialPayload,
              charsReceived: delta.charsReceived,
              elapsedMs: delta.elapsedMs,
            })
            const now = Date.now()
            if (now - lastDeltaPersistAt >= 1500) {
              lastDeltaPersistAt = now
              await persistRunProgress(progressState, checkpoint)
            }
          },
          onRetry: async (info) => {
            progressState.telemetry.geminiStatus = "retrying"
            progressState.telemetry.geminiModel = info.model
            progressState.telemetry.geminiAttempt = info.attempt
            progressState.telemetry.geminiMaxAttempts = info.maxAttempts
            setStageState(progressState, "gemini_processing", {
              status: "in_progress",
              message: `Temporary error on ${info.model} (${info.errorCode}). Retrying in ${Math.round(info.delayMs / 1000)}s...`,
              substeps: [
                `Model ${info.model} attempt ${info.attempt}/${info.maxAttempts} failed: ${info.reason.slice(0, 120)}`,
                `Exponential backoff wait: ${(info.delayMs / 1000).toFixed(1)}s before next attempt`,
              ],
            })
            emitEvent(
              "log",
              appendStreamLog(
                progressState,
                "gemini_processing",
                `${info.model} reported a temporary issue (${info.errorCode}). Retrying automatically in ${Math.round(info.delayMs / 1000)}s...`,
              ),
            )
            emitEvent("stage", progressState)
            await persistRunProgress(progressState, checkpoint)
          },
          onFallback: async (info) => {
            progressState.telemetry.geminiStatus = "fallback_active"
            progressState.telemetry.geminiModel = info.toModel
            progressState.telemetry.geminiAttempt = info.attempt
            progressState.telemetry.geminiMaxAttempts = info.maxAttempts
            progressState.telemetry.geminiFallbackActivated = true
            progressState.telemetry.geminiFallbackReason = `${info.fromModel} failed (${info.errorCode}): ${info.reason.slice(0, 140)}`
            setStageState(progressState, "gemini_processing", {
              status: "in_progress",
              message: `Switching from ${info.fromModel} to fallback model ${info.toModel}...`,
              substeps: [
                `Fallback triggered (${info.errorCode})`,
                `Switching to free-tier compatible model: ${info.toModel}`,
              ],
            })
            emitEvent(
              "log",
              appendStreamLog(
                progressState,
                "gemini_processing",
                `Switching from ${info.fromModel} to ${info.toModel} automatically (${info.errorCode}). Your generation continues seamlessly.`,
              ),
            )
            emitEvent("stage", progressState)
            await persistRunProgress(progressState, checkpoint)
          },
          onAttemptFailed: async (record) => {
            const list = progressState.telemetry.geminiTriedModels || []
            progressState.telemetry.geminiTriedModels = [...list, record]
            await persistRunProgress(progressState, checkpoint)
          },
          onSkippedCooldown: async (info) => {
            progressState.telemetry.skippedCooldownModels = info.skippedModels.map((s) => s.model)
            if (info.reason) {
              progressState.telemetry.geminiFallbackActivated = true
              progressState.telemetry.geminiFallbackReason = info.reason
              emitEvent(
                "log",
                appendStreamLog(progressState, "gemini_processing", info.reason),
              )
            }
            emitEvent("stage", progressState)
            await persistRunProgress(progressState, checkpoint)
          },
          onResponseReceived: async (model) => {
            progressState.telemetry.geminiModel = model
            progressState.telemetry.geminiStatus = "validating"
            progressState.streamingField = null
            setStageState(progressState, "gemini_processing", {
              status: "in_progress",
              message: `Gemini finished streaming from ${model}. Parsing & validating JSON...`,
              substeps: [`Stream complete from ${model}`, "Parsing structured SEO payload"],
            })
            emitEvent("stage", progressState)
            await persistRunProgress(progressState, checkpoint)
          },
          onValidating: async (model) => {
            progressState.telemetry.geminiModel = model
            setStageState(progressState, "gemini_processing", {
              status: "in_progress",
              message: "Validating SEO schema, OG/Twitter tags, internal links & HTML...",
              substeps: ["Checking character ranges, FAQ count & HTML sanitization"],
            })
            emitEvent(
              "log",
              appendStreamLog(
                progressState,
                "gemini_processing",
                "Validating schema, verifying internal links against your catalog, and sanitizing product HTML...",
              ),
            )
            emitEvent("stage", progressState)
            await persistRunProgress(progressState, checkpoint)
          },
        },
      })

      payload = genRes.payload
      modelUsed = genRes.modelUsed
      const generatedAtIso = new Date().toISOString()
      checkpoint.geminiStage = {
        payload,
        modelUsed,
        generatedAt: generatedAtIso,
        attemptsCount: genRes.attemptsCount,
        fallbackActivated: genRes.fallbackActivated,
        fallbackReason: genRes.fallbackReason,
      }
      progressState.partialPayload = payload
      progressState.streamingField = null
      progressState.generatedAt = generatedAtIso
      progressState.attemptsCount = (resumingRun?.attemptsCount || 0) + genRes.attemptsCount
      progressState.generatedContentPreserved = true
      progressState.telemetry.geminiStatus = "succeeded"
      progressState.telemetry.geminiModel = modelUsed
      progressState.telemetry.geminiAttempt = genRes.attemptsCount
      progressState.telemetry.geminiFallbackActivated = genRes.fallbackActivated
      progressState.telemetry.geminiFallbackReason = genRes.fallbackReason
      progressState.telemetry.geminiTriedModels = genRes.triedModels
      progressState.telemetry.skippedCooldownModels = genRes.skippedCooldownModels
      setStageState(progressState, "gemini_processing", {
        status: "completed",
        message: genRes.fallbackActivated
          ? `Gemini AI (${modelUsed}, fallback after ${genRes.attemptsCount} attempt(s)) output saved durably.`
          : `Gemini AI (${modelUsed}) output saved durably.`,
        substeps: [
          `Model used: ${modelUsed}${genRes.fallbackActivated ? ` (primary: ${settings.geminiModel})` : ""}`,
          `Attempts completed: ${genRes.attemptsCount}`,
          "Generated content durably persisted before preview preparation",
          `Verified ${payload.internalLinks.length} internal link(s), ${payload.faqs.length} FAQ(s), ${payload.imageAltTexts.length} image(s)`,
        ],
      })
      emitEvent(
        "log",
        appendStreamLog(
          progressState,
          "gemini_processing",
          `Focus keyword selected: "${payload.focusKeyword}". Generated ${payload.faqs.length} FAQ(s), ${payload.imageAltTexts.length} image alt text(s), and ${payload.internalLinks.length} verified internal link(s) using ${modelUsed}. Content safely saved before preview build.`,
        ),
      )
      emitEvent("stage", progressState)

      // CRITICAL DURABILITY GUARANTEE:
      // Persist generated_payload + stage_checkpoint.geminiStage with 3x retry BEFORE Stage 6 starts!
      // If DB write fails, throw immediately so we never lose successful AI output silently.
      await persistRunProgress(progressState, checkpoint, {
        strict: true,
        previewStatus: "pending",
        generatedPayload: payload,
        modelUsed,
        generatedAt: generatedAtIso,
        attemptsCount: progressState.attemptsCount,
      })
    }

    // If caller requested ONLY Phase 2 (generate), return immediately so Stage 6-7 runs independently!
    if (phase === "generate") {
      const savedRun = (await getRunRowById(runId))!
      return {
        status: "generated",
        message: `AI SEO content generated and durably saved using ${modelUsed}. Preparing preview next...`,
        run: savedRun,
        progressState,
      }
    }

    // Stage 6 & 7: Independently reliable local preview preparation & finalization
    return await finalizePreviewFromSavedRun({ runId, emitEvent })
  } catch (err) {
    if (err instanceof SeoRunExecutionError) {
      throw err
    }

    const msg = err instanceof SeoPersistenceValidationError ? err.message : redactErrorMessage(err)
    const failedStage = progressState.currentStage || "gemini_processing"
    let errorCode = "PIPELINE_ERROR"
    let safeToRetry = true
    const errorDetails = extractSeoErrorDetails(err)

    if (err instanceof SeoPersistenceValidationError) {
      errorCode = err.errorCode
      safeToRetry = true
    } else if (err instanceof GeminiStageError) {
      errorCode = err.code
      safeToRetry = err.code !== "GEMINI_AUTH"
      if (err.triedModels && err.triedModels.length > 0) {
        progressState.telemetry.geminiTriedModels = err.triedModels
        progressState.telemetry.geminiAttempt = err.triedModels.length
      }
      if (err.fallbackActivated) {
        progressState.telemetry.geminiFallbackActivated = true
        progressState.telemetry.geminiFallbackReason = err.fallbackReason
      }
      if (err.code === "GEMINI_UNAVAILABLE_503") progressState.telemetry.geminiStatus = "service_unavailable"
      else if (err.code === "GEMINI_QUOTA_429") progressState.telemetry.geminiStatus = "quota_exceeded"
      else if (err.code === "GEMINI_AUTH") progressState.telemetry.geminiStatus = "auth_error"
      else if (err.code === "GEMINI_INVALID_JSON") progressState.telemetry.geminiStatus = "invalid_json"
      else if (err.code === "GEMINI_SCHEMA_VALIDATION") progressState.telemetry.geminiStatus = "validation_failed"
      else if (err.code === "GEMINI_TIMEOUT") progressState.telemetry.geminiStatus = "timeout"
      else progressState.telemetry.geminiStatus = "failed"
    }

    const hasSavedContent = Boolean(checkpoint.geminiStage?.payload)
    const failedIso = new Date().toISOString()
    progressState.overallStatus = "failed"
    progressState.failedStage = failedStage
    progressState.errorCode = errorCode
    progressState.errorMessage = msg
    progressState.errorDetails = errorDetails
    progressState.safeToRetry = safeToRetry
    progressState.completedAt = failedIso
    progressState.telemetry.failedBeforeGemini = !progressState.telemetry.geminiCalled && !hasSavedContent
    progressState.telemetry.totalDurationMs = Math.max(1, Date.now() - startMs)

    setStageState(progressState, failedStage, {
      status: "failed",
      message: msg,
    })
    syncProgressRecoveryFields(progressState, {
      status: "failed",
      checkpoint,
      generatedPayload: checkpoint.geminiStage?.payload || null,
      previewStatus: hasSavedContent ? "failed" : "pending",
      attemptsCount: progressState.attemptsCount ?? progressState.telemetry.geminiAttempt ?? 0,
    })
    emitEvent("log", appendStreamLog(progressState, failedStage, msg))
    emitEvent("stage", progressState)

    if (hasDatabaseUrl) {
      await sql`
        UPDATE seo_daily_runs SET
          status = 'failed',
          error_message = ${msg},
          current_stage = ${failedStage},
          preview_status = ${progressState.previewStatus || "pending"},
          progress_state = ${JSON.stringify(progressState)}::jsonb,
          stage_checkpoint = ${JSON.stringify(checkpoint)}::jsonb,
          completed_stages = ${JSON.stringify(progressState.completedStages || [])}::jsonb,
          attempts_count = GREATEST(attempts_count, ${progressState.attemptsCount ?? 0}),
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
        store.dailyRuns[idx].previewStatus = progressState.previewStatus
        store.dailyRuns[idx].generatedContentPreserved = hasSavedContent
        store.dailyRuns[idx].completedStages = progressState.completedStages
        store.dailyRuns[idx].stageCheckpoint = JSON.parse(JSON.stringify(checkpoint))
        store.dailyRuns[idx].progressState = JSON.parse(JSON.stringify(progressState))
        store.dailyRuns[idx].completedAt = failedIso
        store.dailyRuns[idx].updatedAt = failedIso
      }
    }

    const httpStatus =
      errorCode === "GEMINI_QUOTA_429"
        ? 429
        : errorCode === "GEMINI_TIMEOUT"
          ? 504
          : errorCode === "GEMINI_UNAVAILABLE_503" || errorCode === "GEMINI_SERVER_500"
            ? 503
            : 400

    throw new SeoRunExecutionError(msg, {
      errorCode,
      failedStage,
      safeToRetry,
      progressState,
      statusCode: httpStatus,
      errorDetails,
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
  activationMode?: ActivationMode
  edits?: Partial<{
    seoTitle: string
    metaDescription: string
    focusKeyword: string
    secondaryKeywords: string[]
    longTailKeywords: string[]
    semanticKeywords: string[]
    searchIntent: string
    ogTitle: string
    ogDescription: string
    twitterTitle: string
    twitterDescription: string
    robotsIndex: boolean
    robotsFollow: boolean
    relatedSearchTerms: string[]
    shortDescription: string
    descriptionHtml: string
    applyDescription: boolean
    imageAltTexts: Array<{ imageUrl: string; altText: string; title?: string; description?: string }>
    faqs: Array<{ question: string; answer: string }>
  }>
}): Promise<{ run: DailyRunRecord; historyId: string; activated: boolean }> {
  await ensureSeoSchema()
  const settings = await getSeoSettings()
  const activationMode: ActivationMode = params.activationMode === "activate_ai" ? "activate_ai" : "save_ai_only"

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

  const eligibility = await isProductEligibleForTargetCategories(run.productId, settings)
  if (!eligibility.eligible || !eligibility.product) {
    throw new Error(eligibility.reason || "Target product failed Office Furniture eligibility verification.")
  }

  const basePayload = run.generatedPayload
  const edits = params.edits || {}

  const finalTitle = sanitizePlainText(edits.seoTitle ?? basePayload.seoTitle, SEO_FIELD_LIMITS.seoTitle)
  const finalMetaDesc = sanitizePlainText(edits.metaDescription ?? basePayload.metaDescription, SEO_FIELD_LIMITS.metaDescription)
  const finalFocusKw = sanitizePlainText(edits.focusKeyword ?? basePayload.focusKeyword, SEO_FIELD_LIMITS.focusKeyword)
  const finalSecondary = (edits.secondaryKeywords ?? basePayload.secondaryKeywords)
    .map((k) => sanitizePlainText(k, SEO_FIELD_LIMITS.secondaryKeywordItem))
    .filter(Boolean)
  const finalLongTail = (edits.longTailKeywords ?? basePayload.longTailKeywords)
    .map((k) => sanitizePlainText(k, SEO_FIELD_LIMITS.longTailKeywordItem))
    .filter(Boolean)
  const finalSemantic = (edits.semanticKeywords ?? basePayload.semanticKeywords)
    .map((k) => sanitizePlainText(k, SEO_FIELD_LIMITS.semanticKeywordItem))
    .filter(Boolean)
  const finalSearchIntent = sanitizePlainText(edits.searchIntent ?? basePayload.searchIntent, SEO_FIELD_LIMITS.searchIntent)
  const finalOgTitle = sanitizePlainText(edits.ogTitle ?? basePayload.ogTitle ?? finalTitle, SEO_FIELD_LIMITS.ogTitle)
  const finalOgDesc = sanitizePlainText(edits.ogDescription ?? basePayload.ogDescription ?? finalMetaDesc, SEO_FIELD_LIMITS.ogDescription)
  const finalTwTitle = sanitizePlainText(edits.twitterTitle ?? basePayload.twitterTitle ?? finalOgTitle, SEO_FIELD_LIMITS.twitterTitle)
  const finalTwDesc = sanitizePlainText(edits.twitterDescription ?? basePayload.twitterDescription ?? finalOgDesc, SEO_FIELD_LIMITS.twitterDescription)
  const finalRobotsIndex = edits.robotsIndex !== undefined ? Boolean(edits.robotsIndex) : basePayload.robotsIndex !== false
  const finalRobotsFollow = edits.robotsFollow !== undefined ? Boolean(edits.robotsFollow) : basePayload.robotsFollow !== false
  const finalRelatedTerms = (edits.relatedSearchTerms ?? basePayload.relatedSearchTerms ?? basePayload.userQuestions)
    .map((t) => sanitizePlainText(t, SEO_FIELD_LIMITS.relatedSearchTermItem))
    .filter(Boolean)
  const finalShortDesc = sanitizePlainText(edits.shortDescription ?? basePayload.shortDescription, SEO_FIELD_LIMITS.shortDescription)
  const shouldApplyDesc = edits.applyDescription ?? basePayload.shouldRewriteDescription
  const finalDescription = shouldApplyDesc
    ? sanitizeSeoHtml(edits.descriptionHtml ?? basePayload.descriptionHtml) || run.beforeSnapshot.description
    : run.beforeSnapshot.description

  const altSource = Array.isArray(edits.imageAltTexts) ? edits.imageAltTexts : basePayload.imageAltTexts
  const finalImageAlts = run.beforeSnapshot.images.map((imgUrl, idx) => {
    const matched = altSource.find((a) => a.imageUrl === imgUrl) || altSource[idx]
    return {
      imageUrl: imgUrl,
      altText: sanitizePlainText(matched?.altText, SEO_FIELD_LIMITS.imageAltText) || `${run!.beforeSnapshot.name} - View ${idx + 1}`,
      title: sanitizePlainText(matched?.title, SEO_FIELD_LIMITS.imageTitle) || `${run!.beforeSnapshot.name} Image ${idx + 1}`,
      description: sanitizePlainText(matched?.description, SEO_FIELD_LIMITS.imageDescription) || "",
    }
  })

  const finalFaqs = (Array.isArray(edits.faqs) ? edits.faqs : basePayload.faqs)
    .map((f) => ({
      question: sanitizePlainText(f.question, SEO_FIELD_LIMITS.faqQuestion),
      answer: sanitizePlainText(f.answer, SEO_FIELD_LIMITS.faqAnswer),
    }))
    .filter((f) => f.question && f.answer)

  const baseUrl = (process.env.NEXT_PUBLIC_BASE_URL || "https://revivefurniture.pk").replace(/\/$/, "")
  const canonicalUrl = basePayload.canonicalUrl || `${baseUrl}/product/${run.beforeSnapshot.slug}`

  const finalPayload: GeneratedSeoPayload = {
    ...basePayload,
    seoTitle: finalTitle,
    metaDescription: finalMetaDesc,
    focusKeyword: finalFocusKw,
    secondaryKeywords: finalSecondary,
    longTailKeywords: finalLongTail,
    semanticKeywords: finalSemantic,
    searchIntent: finalSearchIntent,
    ogTitle: finalOgTitle,
    ogDescription: finalOgDesc,
    twitterTitle: finalTwTitle,
    twitterDescription: finalTwDesc,
    robotsIndex: finalRobotsIndex,
    robotsFollow: finalRobotsFollow,
    relatedSearchTerms: finalRelatedTerms,
    shortDescription: finalShortDesc,
    descriptionHtml: finalDescription,
    imageAltTexts: finalImageAlts,
    faqs: finalFaqs,
    canonicalUrl,
  }

  const finalScoreAfter = scoreGeneratedPayload(run.beforeSnapshot, finalPayload)
  const historyId = generateUuid()

  const previousFields = {
    seoSource: run.beforeSnapshot.seoSource,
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
    seoSource: activationMode === "activate_ai" ? ("ai" as const) : run.beforeSnapshot.seoSource,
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
    // REQUIREMENT #11: NEVER overwrite manual SEO columns on `products`.
    // AI SEO is stored cleanly in `seo_metadata` + `seo_internal_links`.
    // Only flip `products.seo_source = 'ai'` when explicitly activated by admin.
    if (activationMode === "activate_ai") {
      await sql`
        UPDATE products SET
          seo_source = 'ai',
          updated_at = NOW()
        WHERE id = ${run.productId}
      `
    }

    const updatedSnapshotForAudit: ProductSeoSnapshot = {
      ...run.beforeSnapshot,
      ...newFields,
      internalLinks: basePayload.internalLinks,
    }
    const postAudit = runTechnicalSeoAudit(updatedSnapshotForAudit)

    await executeWithDiagnostics(
      "seo_metadata",
      [
        { field: "seoTitle", column: "seo_title", value: finalTitle, maxLength: SEO_FIELD_LIMITS.seoTitle },
        { field: "metaDescription", column: "meta_description", value: finalMetaDesc, maxLength: SEO_FIELD_LIMITS.metaDescription },
        { field: "focusKeyword", column: "focus_keyword", value: finalFocusKw, maxLength: SEO_FIELD_LIMITS.focusKeyword },
        { field: "shortDescription", column: "short_description", value: finalShortDesc, maxLength: SEO_FIELD_LIMITS.shortDescription },
        { field: "canonicalUrl", column: "canonical_url", value: canonicalUrl, maxLength: SEO_FIELD_LIMITS.canonicalUrl },
        { field: "searchIntent", column: "search_intent", value: finalSearchIntent, maxLength: SEO_FIELD_LIMITS.searchIntent },
        { field: "ogTitle", column: "og_title", value: finalOgTitle, maxLength: SEO_FIELD_LIMITS.ogTitle },
        { field: "ogDescription", column: "og_description", value: finalOgDesc, maxLength: SEO_FIELD_LIMITS.ogDescription },
        { field: "twitterTitle", column: "twitter_title", value: finalTwTitle, maxLength: SEO_FIELD_LIMITS.twitterTitle },
        { field: "twitterDescription", column: "twitter_description", value: finalTwDesc, maxLength: SEO_FIELD_LIMITS.twitterDescription },
        { field: "aiModel", column: "last_model", value: run.aiModel, maxLength: SEO_FIELD_LIMITS.aiModel },
        { field: "approvedBy", column: "approved_by", value: params.adminEmail, maxLength: SEO_FIELD_LIMITS.adminIdentifier },
      ],
      async () => {
        await sql`
          INSERT INTO seo_metadata (
            product_id, seo_title, meta_description, focus_keyword,
            secondary_keywords, long_tail_keywords, semantic_keywords,
            short_description, optimized_description, image_alt_texts, faqs,
            canonical_url, search_intent, og_title, og_description, og_image,
            twitter_title, twitter_description, twitter_image, robots_index, robots_follow,
            related_search_terms, seo_score, score_breakdown, technical_audit,
            last_run_id, last_model, last_optimized_at, approved_by, updated_at
          ) VALUES (
            ${run!.productId}, ${finalTitle}, ${finalMetaDesc}, ${finalFocusKw},
            ${JSON.stringify(finalSecondary)}::jsonb, ${JSON.stringify(finalLongTail)}::jsonb, ${JSON.stringify(finalSemantic)}::jsonb,
            ${finalShortDesc}, ${finalDescription}, ${JSON.stringify(finalImageAlts)}::jsonb, ${JSON.stringify(finalFaqs)}::jsonb,
            ${canonicalUrl}, ${finalSearchIntent}, ${finalOgTitle}, ${finalOgDesc}, ${run!.beforeSnapshot.images[0] || ""},
            ${finalTwTitle}, ${finalTwDesc}, ${run!.beforeSnapshot.images[0] || ""}, ${finalRobotsIndex}, ${finalRobotsFollow},
            ${JSON.stringify(finalRelatedTerms)}::jsonb, ${finalScoreAfter.total}, ${JSON.stringify(finalScoreAfter)}::jsonb, ${JSON.stringify(postAudit)}::jsonb,
            ${run!.id}, ${run!.aiModel}, NOW(), ${params.adminEmail}, NOW()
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
            og_title = EXCLUDED.og_title,
            og_description = EXCLUDED.og_description,
            og_image = EXCLUDED.og_image,
            twitter_title = EXCLUDED.twitter_title,
            twitter_description = EXCLUDED.twitter_description,
            twitter_image = EXCLUDED.twitter_image,
            robots_index = EXCLUDED.robots_index,
            robots_follow = EXCLUDED.robots_follow,
            related_search_terms = EXCLUDED.related_search_terms,
            seo_score = EXCLUDED.seo_score,
            score_breakdown = EXCLUDED.score_breakdown,
            technical_audit = EXCLUDED.technical_audit,
            last_run_id = EXCLUDED.last_run_id,
            last_model = EXCLUDED.last_model,
            last_optimized_at = NOW(),
            approved_by = EXCLUDED.approved_by,
            updated_at = NOW()
        `
      },
      hasDatabaseUrl,
    )

    await sql`DELETE FROM seo_internal_links WHERE product_id = ${run.productId}`
    for (const lnk of basePayload.internalLinks) {
      const cleanUrl = sanitizeInternalPath(lnk.targetUrl)
      if (!cleanUrl) continue
      await executeWithDiagnostics(
        "seo_internal_links",
        [
          { field: "targetId", column: "target_id", value: lnk.targetId, maxLength: SEO_FIELD_LIMITS.targetId },
          { field: "targetTitle", column: "target_title", value: lnk.targetTitle, maxLength: SEO_FIELD_LIMITS.targetTitle },
          { field: "targetUrl", column: "target_url", value: cleanUrl, maxLength: SEO_FIELD_LIMITS.targetUrl },
          { field: "anchorText", column: "anchor_text", value: lnk.anchorText, maxLength: SEO_FIELD_LIMITS.anchorText },
          { field: "relevanceReason", column: "relevance_reason", value: lnk.relevanceReason, maxLength: SEO_FIELD_LIMITS.relevanceReason },
        ],
        async () => {
          await sql`
            INSERT INTO seo_internal_links (
              product_id, run_id, target_type, target_id, target_title, target_url, anchor_text, relevance_reason, is_approved
            ) VALUES (
              ${run!.productId}, ${run!.id}, ${lnk.targetType}, ${lnk.targetId},
              ${lnk.targetTitle}, ${cleanUrl}, ${lnk.anchorText}, ${lnk.relevanceReason}, true
            )
          `
        },
        hasDatabaseUrl,
      )
    }

    await executeWithDiagnostics(
      "seo_optimization_history",
      [
        { field: "aiModel", column: "ai_model", value: run.aiModel, maxLength: SEO_FIELD_LIMITS.aiModel },
        { field: "adminEmail", column: "admin_email", value: params.adminEmail, maxLength: SEO_FIELD_LIMITS.adminIdentifier },
      ],
      async () => {
        await sql`
          INSERT INTO seo_optimization_history (
            id, product_id, run_id, previous_fields, new_fields, generated_keywords,
            score_before, score_after, ai_provider, ai_model, approval_status, admin_id, admin_email, notes
          ) VALUES (
            ${historyId}, ${run!.productId}, ${run!.id},
            ${JSON.stringify(previousFields)}::jsonb,
            ${JSON.stringify(newFields)}::jsonb,
            ${JSON.stringify({
              focusKeyword: finalFocusKw,
              secondaryKeywords: finalSecondary,
              longTailKeywords: finalLongTail,
              semanticKeywords: finalSemantic,
            })}::jsonb,
            ${run!.scoreBefore}, ${finalScoreAfter.total},
            ${run!.aiProvider}, ${run!.aiModel}, 'approved',
            ${params.adminId}, ${params.adminEmail},
            ${`${activationMode === "activate_ai" ? "[Activated AI SEO]" : "[Saved AI Draft Only — Manual SEO Preserved]"} ${basePayload.editorialNotes}`}
          )
        `
      },
      hasDatabaseUrl,
    )

    await executeWithDiagnostics(
      "seo_daily_runs",
      [
        { field: "approvedBy", column: "approved_by", value: params.adminEmail, maxLength: SEO_FIELD_LIMITS.adminIdentifier },
      ],
      async () => {
        await sql`
          UPDATE seo_daily_runs SET
            status = 'approved',
            generated_payload = ${JSON.stringify(finalPayload)}::jsonb,
            score_after = ${finalScoreAfter.total},
            approved_by = ${params.adminEmail},
            approved_at = NOW(),
            updated_at = NOW()
          WHERE id = ${run!.id}
        `
      },
      hasDatabaseUrl,
    )
  } else {
    if (activationMode === "activate_ai") {
      await sql`
        UPDATE products SET
          seo_source = 'ai'
        WHERE id = ${run.productId}
      `
    }
    const store = getInMemorySeoStore()
    store.metadata[run.productId] = {
      productId: run.productId,
      seoTitle: finalTitle,
      metaDescription: finalMetaDesc,
      focusKeyword: finalFocusKw,
      secondaryKeywords: finalSecondary,
      longTailKeywords: finalLongTail,
      semanticKeywords: finalSemantic,
      searchIntent: finalSearchIntent,
      ogTitle: finalOgTitle,
      ogDescription: finalOgDesc,
      ogImage: run.beforeSnapshot.images[0] || "",
      twitterTitle: finalTwTitle,
      twitterDescription: finalTwDesc,
      twitterImage: run.beforeSnapshot.images[0] || "",
      robotsIndex: finalRobotsIndex,
      robotsFollow: finalRobotsFollow,
      relatedSearchTerms: finalRelatedTerms,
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
        semanticKeywords: finalSemantic,
      },
      scoreBefore: run.scoreBefore,
      scoreAfter: finalScoreAfter.total,
      aiProvider: run.aiProvider,
      aiModel: run.aiModel,
      approvalStatus: "approved",
      restoredFromId: null,
      adminId: params.adminId,
      adminEmail: params.adminEmail,
      notes: `${activationMode === "activate_ai" ? "[Activated AI SEO]" : "[Saved AI Draft Only — Manual SEO Preserved]"} ${basePayload.editorialNotes}`,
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
  } catch {}

  const updatedRun = await getTodayRun(run.runDate)
  return { run: updatedRun || run, historyId, activated: activationMode === "activate_ai" }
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
  const restoredTitle = sanitizePlainText(prev.seoTitle || "", SEO_FIELD_LIMITS.seoTitle)
  const restoredMeta = sanitizePlainText(prev.metaDescription || "", SEO_FIELD_LIMITS.metaDescription)
  const restoredShort = sanitizePlainText(prev.shortDescription || "", SEO_FIELD_LIMITS.shortDescription)
  const restoredDesc = typeof prev.description === "string" ? prev.description : ""
  const restoredFocus = sanitizePlainText(prev.focusKeyword || "", SEO_FIELD_LIMITS.focusKeyword)
  const restoredSecondary = Array.isArray(prev.secondaryKeywords) ? prev.secondaryKeywords : []
  const restoredLongTail = Array.isArray(prev.longTailKeywords) ? prev.longTailKeywords : []
  const restoredAlts = Array.isArray(prev.imageAltTexts) ? prev.imageAltTexts : []
  const restoredFaqs = Array.isArray(prev.faqs) ? prev.faqs : []
  const restoredSource = prev.seoSource === "ai" ? "ai" : "manual"

  const newHistoryId = generateUuid()

  if (hasDatabaseUrl) {
    // Restore seo_source cleanly without erasing manual product copy
    await sql`
      UPDATE products SET
        seo_source = ${restoredSource},
        updated_at = NOW()
      WHERE id = ${record.productId}
    `

    await executeWithDiagnostics(
      "seo_metadata",
      [
        { field: "seoTitle", column: "seo_title", value: restoredTitle, maxLength: SEO_FIELD_LIMITS.seoTitle },
        { field: "metaDescription", column: "meta_description", value: restoredMeta, maxLength: SEO_FIELD_LIMITS.metaDescription },
        { field: "focusKeyword", column: "focus_keyword", value: restoredFocus, maxLength: SEO_FIELD_LIMITS.focusKeyword },
        { field: "shortDescription", column: "short_description", value: restoredShort, maxLength: SEO_FIELD_LIMITS.shortDescription },
      ],
      async () => {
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
            seo_score = ${record!.scoreBefore},
            updated_at = NOW()
          WHERE product_id = ${record!.productId}
        `
      },
      hasDatabaseUrl,
    )

    await executeWithDiagnostics(
      "seo_optimization_history",
      [
        { field: "adminEmail", column: "admin_email", value: params.adminEmail, maxLength: SEO_FIELD_LIMITS.adminIdentifier },
      ],
      async () => {
        await sql`
          INSERT INTO seo_optimization_history (
            id, product_id, run_id, previous_fields, new_fields, generated_keywords,
            score_before, score_after, ai_provider, ai_model, approval_status, restored_from_id,
            admin_id, admin_email, notes
          ) VALUES (
            ${newHistoryId}, ${record!.productId}, ${record!.runId},
            ${JSON.stringify(record!.newFields)}::jsonb,
            ${JSON.stringify(record!.previousFields)}::jsonb,
            ${JSON.stringify(record!.generatedKeywords)}::jsonb,
            ${record!.scoreAfter}, ${record!.scoreBefore},
            'manual-restore', 'restore', 'restored', ${record!.id},
            ${params.adminId}, ${params.adminEmail},
            ${`Restored previous SEO values & active source (${restoredSource}) from optimization ${record!.id.slice(0, 8)}`}
          )
        `
      },
      hasDatabaseUrl,
    )
  } else {
    await sql`
      UPDATE products SET
        seo_source = ${restoredSource}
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
      notes: `Restored previous SEO values & active source (${restoredSource}) from optimization ${record.id.slice(0, 8)}`,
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

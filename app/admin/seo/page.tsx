"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  FolderTree,
  History,
  LayoutDashboard,
  Loader2,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
} from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import BeforeAfterReview from "@/components/admin/seo/before-after-review"
import CategorySeoPanel from "@/components/admin/seo/category-seo-panel"
import HistoryRestorePanel from "@/components/admin/seo/history-restore-panel"
import IntegrationsSettingsPanel from "@/components/admin/seo/integrations-settings-panel"
import KeywordResearchPanel from "@/components/admin/seo/keyword-research-panel"
import SeoOverviewPanel, { type OverviewData } from "@/components/admin/seo/seo-overview-panel"
import SeoPerformancePanel from "@/components/admin/seo/seo-performance-panel"
import SeoProgressTracker from "@/components/admin/seo/seo-progress-tracker"
import TechnicalAuditPanel from "@/components/admin/seo/technical-audit-panel"
import type {
  ActivationMode,
  GeneratedSeoPayload,
  OptimizationHistoryRecord,
  RunProgressState,
  SeoErrorDetails,
  SeoStageKey,
  SeoStreamMessage,
} from "@/lib/seo/types"

const STAGE_TEMPLATE: Array<{ key: SeoStageKey; stepNumber: number; label: string }> = [
  { key: "initializing", stepNumber: 1, label: "Initializing SEO Engine" },
  { key: "selecting_product", stepNumber: 2, label: "Selecting Office Furniture Product" },
  { key: "analyzing_product", stepNumber: 3, label: "Analyzing Product Data" },
  { key: "fetching_research", stepNumber: 4, label: "Fetching SEO Research" },
  { key: "gemini_processing", stepNumber: 5, label: "Gemini AI Processing" },
  { key: "preparing_preview", stepNumber: 6, label: "Preparing SEO Preview" },
  { key: "finalizing_draft", stepNumber: 7, label: "Finalizing Draft" },
]

function createClientBootstrapProgress(geminiModel: string): RunProgressState {
  const now = new Date().toISOString()
  return {
    runId: null,
    overallStatus: "processing",
    currentStage: "initializing",
    startedAt: now,
    updatedAt: now,
    completedAt: null,
    failedStage: null,
    errorCode: null,
    errorMessage: null,
    errorDetails: null,
    safeToRetry: true,
    stages: STAGE_TEMPLATE.map((def, idx) => ({
      key: def.key,
      stepNumber: def.stepNumber,
      label: def.label,
      status: idx === 0 ? "in_progress" : "pending",
      message:
        idx === 0
          ? "Validating admin request, database connection & daily optimization limit..."
          : "Waiting for previous stage...",
      substeps: idx === 0 ? ["Submitting request to SEO engine"] : [],
      startedAt: idx === 0 ? now : null,
      completedAt: null,
      durationMs: null,
    })),
    telemetry: {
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
    },
  }
}

function buildClientFailureFallback(
  prev: RunProgressState | null,
  geminiModel: string,
  errorCode: string,
  errorMessage: string,
  failedStage: SeoStageKey = "initializing",
  safeToRetry = true,
  errorDetails: SeoErrorDetails | null = null,
): RunProgressState {
  const base: RunProgressState = prev
    ? JSON.parse(JSON.stringify(prev))
    : createClientBootstrapProgress(geminiModel)
  const now = new Date().toISOString()
  const active = base.stages.find((s) => s.status === "in_progress")?.key || failedStage
  base.overallStatus = "failed"
  base.currentStage = active
  base.failedStage = active
  base.errorCode = errorCode
  base.errorMessage = errorMessage
  base.errorDetails = errorDetails
  base.safeToRetry = safeToRetry
  base.completedAt = now
  base.updatedAt = now
  base.telemetry.failedBeforeGemini = !base.telemetry.geminiCalled
  base.telemetry.totalDurationMs = Math.max(1, new Date(now).getTime() - new Date(base.startedAt).getTime())
  const st = base.stages.find((s) => s.key === active)
  if (st) {
    st.status = "failed"
    st.message = errorMessage
    st.completedAt = now
  }
  return base
}

export default function AdminSeoPage() {
  const [activeTab, setActiveTab] = useState("overview")
  const [loading, setLoading] = useState(true)
  const [overview, setOverview] = useState<OverviewData | null>(null)
  const [history, setHistory] = useState<OptimizationHistoryRecord[]>([])
  const [eligibleProducts, setEligibleProducts] = useState<
    Array<{ productId: string; name: string; categoryName: string | null }>
  >([])

  const [runningDaily, setRunningDaily] = useState(false)
  const [paused, setPaused] = useState(false)
  const [checkingStatus, setCheckingStatus] = useState(false)
  const [liveProgress, setLiveProgress] = useState<RunProgressState | null>(null)
  const [liveStreamLog, setLiveStreamLog] = useState<SeoStreamMessage[]>([])
  const [livePartialPayload, setLivePartialPayload] = useState<Partial<GeneratedSeoPayload> | null>(null)
  const [streamingField, setStreamingField] = useState<string | null>(null)
  const [streamCharsReceived, setStreamCharsReceived] = useState(0)
  const [liveProductMeta, setLiveProductMeta] = useState<{ name?: string | null; slug?: string | null } | null>(null)
  const [trackerVisible, setTrackerVisible] = useState(false)

  const [busyAction, setBusyAction] = useState<"approve" | "reject" | "regenerate" | null>(null)
  const [restoringId, setRestoringId] = useState<string | null>(null)
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null)
  const [bannerError, setBannerError] = useState<string | null>(null)
  const [bannerErrorDetails, setBannerErrorDetails] = useState<SeoErrorDetails | null>(null)

  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const pollingInFlightRef = useRef(false)
  const activeRunIdRef = useRef<string | null>(null)
  const lastOverrideIdRef = useRef<string | null>(null)
  const autoSwitchOnFinishRef = useRef(false)
  const streamAbortRef = useRef<AbortController | null>(null)
  const pausedByUserRef = useRef(false)

  const clearBanners = () => {
    setBannerSuccess(null)
    setBannerError(null)
    setBannerErrorDetails(null)
  }

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current)
      pollTimerRef.current = null
    }
    pollingInFlightRef.current = false
  }, [])

  useEffect(() => {
    return () => {
      stopPolling()
      streamAbortRef.current?.abort()
    }
  }, [stopPolling])

  const loadDashboardData = useCallback(async (opts?: { skipProgressAttach?: boolean }) => {
    try {
      const [ovRes, histRes, resRes] = await Promise.all([
        fetch("/api/admin/seo/overview", { credentials: "include", cache: "no-store" }),
        fetch("/api/admin/seo/history?limit=50", { credentials: "include", cache: "no-store" }),
        fetch("/api/admin/seo/research", { credentials: "include", cache: "no-store" }),
      ])

      const ovJson = await ovRes.json()
      const histJson = await histRes.json()
      const resJson = await resRes.json()

      if (!ovRes.ok || !ovJson.success) {
        setBannerError(ovJson.error || "Failed to load Revive AI SEO Center.")
        return null
      }

      const ovData: OverviewData = ovJson.data
      setOverview(ovData)
      if (histRes.ok && histJson.success) {
        setHistory(histJson.history || [])
      }
      if (resRes.ok && resJson.success) {
        setEligibleProducts(resJson.data?.eligibleProducts || [])
      }

      if (!opts?.skipProgressAttach && ovData.todayRun) {
        if (ovData.todayRun.progressState?.streamLog?.length) {
          setLiveStreamLog(ovData.todayRun.progressState.streamLog)
        }
        if (ovData.todayRun.generatedPayload) {
          setLivePartialPayload(ovData.todayRun.generatedPayload)
        } else if (ovData.todayRun.progressState?.partialPayload) {
          setLivePartialPayload(ovData.todayRun.progressState.partialPayload)
        }
        if (ovData.todayRun.status === "processing") {
          activeRunIdRef.current = ovData.todayRun.id
          setLiveProductMeta({
            name: ovData.todayRun.beforeSnapshot?.name || null,
            slug: ovData.todayRun.beforeSnapshot?.slug || null,
          })
          if (ovData.todayRun.progressState) {
            setLiveProgress(ovData.todayRun.progressState)
            setStreamingField(ovData.todayRun.progressState.streamingField || null)
            setStreamCharsReceived(ovData.todayRun.progressState.streamCharsReceived || 0)
          }
          setTrackerVisible(true)
          setRunningDaily(true)
          autoSwitchOnFinishRef.current = false
        } else if (ovData.todayRun.status === "failed" && ovData.todayRun.progressState) {
          activeRunIdRef.current = ovData.todayRun.id
          setLiveProductMeta({
            name: ovData.todayRun.beforeSnapshot?.name || null,
            slug: ovData.todayRun.beforeSnapshot?.slug || null,
          })
          setLiveProgress(ovData.todayRun.progressState)
          setTrackerVisible(true)
        }
      }

      return ovData
    } catch {
      setBannerError("Network error loading Revive AI SEO Center.")
      return null
    } finally {
      setLoading(false)
    }
  }, [])

  const pollRunStatusOnce = useCallback(async (): Promise<{
    found: boolean
    status: string | null
    run: any
  }> => {
    if (pollingInFlightRef.current) {
      return { found: false, status: null, run: null }
    }
    pollingInFlightRef.current = true
    try {
      const query = activeRunIdRef.current ? `?runId=${encodeURIComponent(activeRunIdRef.current)}` : ""
      const res = await fetch(`/api/admin/seo/status${query}`, {
        credentials: "include",
        cache: "no-store",
      })
      if (!res.ok) {
        return { found: false, status: null, run: null }
      }
      const json = await res.json()
      const run = json?.run || null
      if (!run) {
        return { found: false, status: null, run: null }
      }

      if (run.id) {
        activeRunIdRef.current = run.id
      }
      if (run.productName || run.productSlug) {
        setLiveProductMeta({ name: run.productName || null, slug: run.productSlug || null })
      }
      if (run.progressState) {
        setLiveProgress(run.progressState)
      }
      if (Array.isArray(run.streamLog) && run.streamLog.length > 0) {
        setLiveStreamLog(run.streamLog)
      }
      if (run.generatedPayload) {
        setLivePartialPayload(run.generatedPayload)
      } else if (run.partialPayload) {
        setLivePartialPayload(run.partialPayload)
      }
      setStreamingField(run.streamingField || null)
      setStreamCharsReceived(Number(run.streamCharsReceived) || 0)

      if (run.status === "awaiting_approval") {
        stopPolling()
        setRunningDaily(false)
        setStreamingField(null)
        await loadDashboardData({ skipProgressAttach: true })
        if (autoSwitchOnFinishRef.current) {
          autoSwitchOnFinishRef.current = false
          setBannerSuccess(`SEO content ready for ${run.productName || "product"}. Review and click Save SEO when ready.`)
        }
      } else if (run.status === "approved" || run.status === "rejected") {
        stopPolling()
        setRunningDaily(false)
        setStreamingField(null)
        autoSwitchOnFinishRef.current = false
        await loadDashboardData({ skipProgressAttach: true })
      } else if (run.status === "failed") {
        stopPolling()
        setRunningDaily(false)
        setStreamingField(null)
        autoSwitchOnFinishRef.current = false
        if (!pausedByUserRef.current) {
          setBannerError(run.errorMessage || "SEO run failed.")
          setBannerErrorDetails(run.errorDetails || run.progressState?.errorDetails || null)
        }
        await loadDashboardData({ skipProgressAttach: true })
      }

      return { found: true, status: run.status, run }
    } catch {
      return { found: false, status: null, run: null }
    } finally {
      pollingInFlightRef.current = false
    }
  }, [loadDashboardData, stopPolling])

  const startPolling = useCallback(
    (initialRunId?: string | null) => {
      stopPolling()
      if (initialRunId) {
        activeRunIdRef.current = initialRunId
      }
      pollTimerRef.current = setInterval(() => {
        void pollRunStatusOnce()
      }, 3500)
    },
    [pollRunStatusOnce, stopPolling],
  )

  useEffect(() => {
    void (async () => {
      const ov = await loadDashboardData()
      if (ov?.todayRun?.status === "processing") {
        startPolling(ov.todayRun.id)
      }
    })()
  }, [loadDashboardData, startPolling])

  const handleCheckLiveStatus = async () => {
    setCheckingStatus(true)
    try {
      const checked = await pollRunStatusOnce()
      if (checked.status === "processing") {
        setRunningDaily(true)
        setTrackerVisible(true)
        startPolling(checked.run?.id)
      }
    } finally {
      setCheckingStatus(false)
    }
  }

  const handlePause = useCallback(() => {
    pausedByUserRef.current = true
    setPaused(true)
    streamAbortRef.current?.abort()
    streamAbortRef.current = null
    stopPolling()
    setRunningDaily(false)
    setStreamingField(null)
  }, [stopPolling])

  const runPreviewPhase = async (targetRunId: string, modelName: string): Promise<boolean> => {
    try {
      const res = await fetch("/api/admin/seo/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ runId: targetRunId }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        const errMsg =
          json.error ||
          "AI content is preserved in the database, but preview preparation failed. Click Retry Preview Preparation (0 AI calls)."
        setRunningDaily(false)
        setStreamingField(null)
        setBannerError(errMsg)
        if (json.progressState) {
          setLiveProgress(json.progressState)
        } else {
          setLiveProgress((prev) =>
            buildClientFailureFallback(prev, modelName, json.errorCode || "PREVIEW_RETRY_READY", errMsg, "preparing_preview", true),
          )
        }
        await loadDashboardData({ skipProgressAttach: true })
        return false
      }

      stopPolling()
      setRunningDaily(false)
      setStreamingField(null)
      if (json.run?.beforeSnapshot) {
        setLiveProductMeta({
          name: json.run.beforeSnapshot.name || null,
          slug: json.run.beforeSnapshot.slug || null,
        })
      }
      if (json.run?.generatedPayload) {
        setLivePartialPayload(json.run.generatedPayload)
      }
      if (json.progressState || json.run?.progressState) {
        const ps = json.progressState || json.run.progressState
        setLiveProgress(ps)
        if (Array.isArray(ps?.streamLog)) setLiveStreamLog(ps.streamLog)
      }
      setBannerSuccess(json.message || "SEO draft ready! Review the generated content below and click Save SEO.")
      await loadDashboardData({ skipProgressAttach: true })
      return true
    } catch {
      const errMsg =
        "Network interruption while preparing preview. Your AI content is safely preserved — click Retry Preview Preparation (0 AI calls)."
      setRunningDaily(false)
      setStreamingField(null)
      setBannerError(errMsg)
      await loadDashboardData({ skipProgressAttach: true })
      return false
    }
  }

  const handleRunTodaySeo = async (reoptimizeProductId?: string | null, retryRunId?: string | null) => {
    if (runningDaily) return
    clearBanners()
    pausedByUserRef.current = false
    setPaused(false)
    lastOverrideIdRef.current = reoptimizeProductId || null
    autoSwitchOnFinishRef.current = true
    activeRunIdRef.current = retryRunId || null

    const modelName = overview?.settings?.geminiModel || "gemini-4-hydrogen"
    const matchingRun =
      (retryRunId && overview?.todayRun?.id === retryRunId ? overview.todayRun : null) ||
      (!reoptimizeProductId && overview?.todayRun?.status === "failed" ? overview.todayRun : null)

    const hasPreservedContent = Boolean(
      matchingRun &&
        (matchingRun.generatedContentPreserved ||
          matchingRun.generatedPayload ||
          matchingRun.stageCheckpoint?.geminiStage?.payload) &&
        matchingRun.previewStatus !== "ready",
    )

    // SHORTCUT: If AI content is already preserved on this run, ONLY run local preview preparation (0 AI calls!).
    if (hasPreservedContent && matchingRun?.id) {
      activeRunIdRef.current = matchingRun.id
      setTrackerVisible(true)
      setRunningDaily(true)
      if (matchingRun.progressState) setLiveProgress(matchingRun.progressState)
      if (matchingRun.generatedPayload) setLivePartialPayload(matchingRun.generatedPayload)
      await runPreviewPhase(matchingRun.id, modelName)
      return
    }

    const hasResearchCheckpoint = Boolean(matchingRun?.stageCheckpoint?.researchStage?.research)
    const bootstrap = matchingRun?.progressState
      ? (JSON.parse(JSON.stringify(matchingRun.progressState)) as RunProgressState)
      : createClientBootstrapProgress(modelName)
    bootstrap.overallStatus = "processing"
    bootstrap.errorCode = null
    bootstrap.errorMessage = null
    setLiveProgress(bootstrap)
    if (!matchingRun) {
      setLiveStreamLog([])
      setLivePartialPayload(null)
    }
    setStreamingField(null)
    setStreamCharsReceived(0)
    setLiveProductMeta(
      matchingRun?.beforeSnapshot
        ? { name: matchingRun.beforeSnapshot.name, slug: matchingRun.beforeSnapshot.slug }
        : overview?.nextCandidate && !reoptimizeProductId
          ? { name: overview.nextCandidate.name, slug: overview.nextCandidate.slug }
          : null,
    )
    setTrackerVisible(true)
    setRunningDaily(true)

    let targetRunId: string | null = matchingRun?.id || retryRunId || null

    // PHASE 1: Prepare (Stages 1–4) — skipped if research checkpoint already exists!
    if (!hasResearchCheckpoint) {
      try {
        const prepRes = await fetch("/api/admin/seo/prepare", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            reoptimizeProductId: reoptimizeProductId || null,
            retryRunId: targetRunId,
          }),
        })
        const prepJson = await prepRes.json().catch(() => ({}))

        if (prepRes.status === 409 && prepJson.status === "in_progress") {
          const existingRun = prepJson.run
          if (existingRun?.id) activeRunIdRef.current = existingRun.id
          if (prepJson.progressState || existingRun?.progressState) {
            setLiveProgress(prepJson.progressState || existingRun.progressState)
          }
          startPolling(existingRun?.id || null)
          return
        }

        if (!prepRes.ok || !prepJson.success) {
          const errMsg =
            prepJson.error ||
            (prepRes.status === 504
              ? "Server gateway timed out (HTTP 504) while preparing SEO research and database checks. Today's daily slot remains available — please retry once."
              : `Failed to prepare SEO optimization (HTTP ${prepRes.status}).`)
          setRunningDaily(false)
          setBannerError(errMsg)
          setLiveProgress(
            prepJson.progressState ||
              buildClientFailureFallback(
                bootstrap,
                modelName,
                prepJson.errorCode || (prepRes.status === 504 ? "PREPARE_TIMEOUT_504" : "PREPARE_ERROR"),
                errMsg,
                prepRes.status === 504 ? "fetching_research" : "selecting_product",
                true,
              ),
          )
          await loadDashboardData({ skipProgressAttach: true })
          return
        }

        if (prepJson.status === "completed_today" || prepJson.status === "awaiting_approval") {
          setRunningDaily(false)
          if (prepJson.progressState) setLiveProgress(prepJson.progressState)
          setBannerSuccess(prepJson.message)
          await loadDashboardData({ skipProgressAttach: true })
          return
        }

        if (prepJson.status === "no_eligible_products") {
          setRunningDaily(false)
          if (prepJson.progressState) setLiveProgress(prepJson.progressState)
          setBannerError(prepJson.message)
          return
        }

        targetRunId = prepJson.run?.id || targetRunId
        activeRunIdRef.current = targetRunId
        if (prepJson.run?.beforeSnapshot) {
          setLiveProductMeta({
            name: prepJson.run.beforeSnapshot.name || null,
            slug: prepJson.run.beforeSnapshot.slug || null,
          })
        }
        if (prepJson.progressState) {
          setLiveProgress(prepJson.progressState)
          if (Array.isArray(prepJson.progressState.streamLog)) {
            setLiveStreamLog(prepJson.progressState.streamLog)
          }
        }
      } catch {
        setRunningDaily(false)
        const errMsg = "Network error preparing product analysis and research checkpoint. Safe to retry."
        setBannerError(errMsg)
        setLiveProgress((prev) =>
          buildClientFailureFallback(prev, modelName, "PREPARE_NETWORK_ERROR", errMsg, "fetching_research", true),
        )
        return
      }
    }

    if (pausedByUserRef.current) {
      setRunningDaily(false)
      return
    }

    // PHASE 2: Generate (Stage 5 SSE streaming with immediate durable save of generated_payload)
    const controller = new AbortController()
    streamAbortRef.current = controller
    const clientTimeout = setTimeout(() => controller.abort(new Error("client_timeout")), 62000)

    let receivedTerminalEvent = false
    let generatedReadyForPreview = false

    try {
      const res = await fetch("/api/admin/seo/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        signal: controller.signal,
        body: JSON.stringify({
          reoptimizeProductId: reoptimizeProductId || null,
          retryRunId: targetRunId,
          phase: "generate",
        }),
      })

      if (!res.ok || !res.body) {
        let json: any = {}
        try {
          json = await res.json()
        } catch {
          json = {}
        }
        const errMsg = json.error || `Failed to start streaming SEO writer (HTTP ${res.status}).`
        setRunningDaily(false)
        setBannerError(errMsg)
        setLiveProgress((prev) =>
          buildClientFailureFallback(prev, modelName, json.errorCode || "STREAM_ERROR", errMsg, "gemini_processing", true),
        )
        return
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ""

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })

        let sepIndex: number
        while ((sepIndex = buffer.indexOf("\n\n")) !== -1) {
          const rawBlock = buffer.slice(0, sepIndex)
          buffer = buffer.slice(sepIndex + 2)

          if (!rawBlock.trim() || rawBlock.startsWith(":")) continue

          let eventName = "message"
          const dataLines: string[] = []
          for (const line of rawBlock.split("\n")) {
            if (line.startsWith("event:")) {
              eventName = line.slice(6).trim()
            } else if (line.startsWith("data:")) {
              dataLines.push(line.slice(5).trim())
            }
          }
          if (dataLines.length === 0) continue

          let payload: any
          try {
            payload = JSON.parse(dataLines.join("\n"))
          } catch {
            continue
          }

          if (eventName === "stage") {
            const pState = payload as RunProgressState
            setLiveProgress(pState)
            if (pState.runId) {
              activeRunIdRef.current = pState.runId
              targetRunId = pState.runId
            }
            if (Array.isArray(pState.streamLog) && pState.streamLog.length > 0) {
              setLiveStreamLog(pState.streamLog)
            }
          } else if (eventName === "log") {
            const entry = payload as SeoStreamMessage
            if (entry?.id && entry?.message) {
              setLiveStreamLog((prev) => {
                if (prev.some((m) => m.id === entry.id || (m.message === entry.message && m.stage === entry.stage))) {
                  return prev
                }
                return [...prev, entry].slice(-40)
              })
            }
          } else if (eventName === "delta") {
            if (payload?.partialPayload) {
              setLivePartialPayload(payload.partialPayload)
            }
            setStreamingField(payload?.activeField || null)
            setStreamCharsReceived(Number(payload?.charsReceived) || 0)
          } else if (eventName === "complete") {
            receivedTerminalEvent = true
            setStreamingField(null)

            if (payload.status === "in_progress") {
              const existingRun = payload.run
              if (existingRun?.id) activeRunIdRef.current = existingRun.id
              if (payload.progressState || existingRun?.progressState) {
                setLiveProgress(payload.progressState || existingRun.progressState)
              }
              setRunningDaily(true)
              startPolling(existingRun?.id || null)
              return
            }

            if (payload.run?.id) {
              targetRunId = payload.run.id
              activeRunIdRef.current = payload.run.id
            }
            if (payload.run?.generatedPayload) {
              setLivePartialPayload(payload.run.generatedPayload)
            }
            if (payload.progressState || payload.run?.progressState) {
              const ps = payload.progressState || payload.run.progressState
              setLiveProgress(ps)
              if (Array.isArray(ps?.streamLog)) setLiveStreamLog(ps.streamLog)
            }

            if (payload.status === "generated" && targetRunId) {
              generatedReadyForPreview = true
            } else {
              stopPolling()
              setRunningDaily(false)
              if (payload.status === "no_eligible_products") {
                setBannerError(payload.message)
              } else {
                setBannerSuccess(payload.message || "SEO draft ready! Review the generated content below and click Save SEO.")
              }
              await loadDashboardData({ skipProgressAttach: true })
            }
          } else if (eventName === "error") {
            receivedTerminalEvent = true
            stopPolling()
            setRunningDaily(false)
            setStreamingField(null)
            const errMsg = payload.error || "Failed to generate SEO content."
            const details: SeoErrorDetails | null = payload.errorDetails || payload.progressState?.errorDetails || null
            if (!pausedByUserRef.current) {
              setBannerError(errMsg)
              setBannerErrorDetails(details)
            }
            if (payload.progressState) {
              setLiveProgress({
                ...payload.progressState,
                errorDetails: payload.progressState.errorDetails || details,
              })
              if (Array.isArray(payload.progressState.streamLog)) {
                setLiveStreamLog(payload.progressState.streamLog)
              }
            } else {
              setLiveProgress((prev) =>
                buildClientFailureFallback(
                  prev,
                  modelName,
                  payload.errorCode || "PIPELINE_ERROR",
                  errMsg,
                  payload.failedStage || "gemini_processing",
                  payload.safeToRetry !== false,
                  details,
                ),
              )
            }
            await loadDashboardData({ skipProgressAttach: true })
          }
        }
      }

      if (generatedReadyForPreview && targetRunId && !pausedByUserRef.current) {
        // PHASE 3: Pure local deterministic Stage 6–7 preview preparation (0 AI calls!)
        await runPreviewPhase(targetRunId, modelName)
        return
      }

      if (!receivedTerminalEvent && !pausedByUserRef.current) {
        const checked = await pollRunStatusOnce()
        if (checked.run?.hasDraftPayload && checked.run?.previewStatus !== "ready" && checked.run?.id) {
          await runPreviewPhase(checked.run.id, modelName)
          return
        }
        if (checked.status === "processing") {
          setRunningDaily(true)
          startPolling(checked.run?.id)
          return
        }
        setRunningDaily(false)
        setStreamingField(null)
      }
    } catch (err: any) {
      if (pausedByUserRef.current) {
        setRunningDaily(false)
        setStreamingField(null)
        return
      }

      const checked = await pollRunStatusOnce()
      if (checked.run?.hasDraftPayload && checked.run?.previewStatus !== "ready" && checked.run?.id) {
        await runPreviewPhase(checked.run.id, modelName)
        return
      }
      if (checked.status === "processing") {
        setRunningDaily(true)
        startPolling(checked.run?.id)
        return
      }
      if (checked.status === "awaiting_approval" || checked.status === "failed") {
        return
      }

      stopPolling()
      setRunningDaily(false)
      setStreamingField(null)
      const isTimeout = err?.name === "AbortError"
      const fallbackMsg = isTimeout
        ? "Stream stayed open past 62s. Click Check Live Status to confirm whether AI content was saved before retrying."
        : "Connection interrupted while streaming SEO content. Check live status or resume safely."
      setBannerError(fallbackMsg)
      setLiveProgress((prev) =>
        buildClientFailureFallback(prev, modelName, "NETWORK_OR_TIMEOUT", fallbackMsg, "gemini_processing", true),
      )
    } finally {
      clearTimeout(clientTimeout)
      if (streamAbortRef.current === controller) {
        streamAbortRef.current = null
      }
    }
  }

  const handleApprove = async (edits?: any, activationMode: ActivationMode = "activate_ai") => {
    if (!overview?.todayRun?.id) return
    clearBanners()
    setBusyAction("approve")
    try {
      const res = await fetch("/api/admin/seo/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          runId: overview.todayRun.id,
          activationMode,
          edits,
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        setBannerError(json.error || "Failed to approve and save SEO updates.")
        setBannerErrorDetails(json.errorDetails || null)
        return
      }
      setBannerSuccess(json.message || "Approved and saved SEO improvements to database.")
      setTrackerVisible(false)
      await loadDashboardData({ skipProgressAttach: true })
    } catch {
      setBannerError("Network error saving approved SEO updates.")
    } finally {
      setBusyAction(null)
    }
  }

  const handleReject = async (reason: string) => {
    if (!overview?.todayRun?.id) return
    clearBanners()
    setBusyAction("reject")
    try {
      const res = await fetch("/api/admin/seo/reject", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          runId: overview.todayRun.id,
          reason,
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        setBannerError(json.error || "Failed to reject SEO draft.")
        return
      }
      setBannerSuccess(json.message || "Draft rejected without modifying product records.")
      setTrackerVisible(false)
      await loadDashboardData({ skipProgressAttach: true })
      setActiveTab("overview")
    } catch {
      setBannerError("Network error rejecting SEO draft.")
    } finally {
      setBusyAction(null)
    }
  }

  const handleRegenerate = async () => {
    if (!overview?.todayRun?.id) return
    clearBanners()
    setBusyAction("regenerate")
    try {
      const res = await fetch("/api/admin/seo/regenerate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ runId: overview.todayRun.id }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        setBannerError(json.error || "Failed to regenerate SEO proposal.")
        setBannerErrorDetails(json.errorDetails || null)
        return
      }
      setBannerSuccess(json.message || "Generated a fresh SEO proposal.")
      await loadDashboardData({ skipProgressAttach: true })
    } catch {
      setBannerError("Network error regenerating SEO proposal.")
    } finally {
      setBusyAction(null)
    }
  }

  const handleRestoreHistory = async (historyId: string) => {
    clearBanners()
    setRestoringId(historyId)
    try {
      const res = await fetch("/api/admin/seo/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ historyId }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        setBannerError(json.error || "Failed to restore previous SEO values.")
        setBannerErrorDetails(json.errorDetails || null)
        return
      }
      setBannerSuccess(json.message || "Previous SEO values restored.")
      await loadDashboardData({ skipProgressAttach: true })
    } catch {
      setBannerError("Network error restoring previous SEO values.")
    } finally {
      setRestoringId(null)
    }
  }

  if (loading && !overview) {
    return (
      <div className="p-8 flex items-center justify-center min-h-[420px]">
        <div className="flex items-center gap-2 text-gray-600">
          <Loader2 className="w-5 h-5 animate-spin text-[#C53D39]" />
          <span>Loading REVIVE AI SEO CENTER...</span>
        </div>
      </div>
    )
  }

  const hideOverviewFailedBanner = Boolean(trackerVisible && liveProgress?.overallStatus === "failed")

  return (
    <div className="p-6 lg:p-8 max-w-7xl mx-auto space-y-6">
      {/* Page Title Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl lg:text-3xl font-bold font-montserrat tracking-tight bg-gradient-to-r from-[#C53D39] to-[#F1BA69] bg-clip-text text-transparent">
            REVIVE AI SEO CENTER
          </h1>
          <p className="text-sm text-gray-600 font-poppins mt-1">
            Daily Office Furniture SEO Optimization, Search Signal Research, Technical Audit &amp; Safe Rollback
          </p>
        </div>
        <div className="flex items-center gap-2">
          {liveProgress && !trackerVisible && (
            <Button variant="outline" size="sm" onClick={() => setTrackerVisible(true)}>
              Show Last Run Progress
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => void loadDashboardData()}
            disabled={loading || runningDaily}
          >
            <RefreshCw className={`w-4 h-4 mr-1.5 ${loading ? "animate-spin" : ""}`} />
            Refresh Center
          </Button>
        </div>
      </div>

      {/* Feedback Alerts */}
      {bannerSuccess && (
        <Alert className="bg-emerald-50 border-emerald-200 text-emerald-900">
          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          <AlertDescription>{bannerSuccess}</AlertDescription>
        </Alert>
      )}
      {bannerError && !hideOverviewFailedBanner && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription className="space-y-2">
            <p className="font-medium">{bannerError}</p>
            {bannerErrorDetails && (
              <div className="rounded-md bg-white/80 border border-red-200 p-2.5 text-xs text-red-950 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">
                <div>
                  <span className="font-semibold">Failed field:</span>{" "}
                  <span className="font-mono">{bannerErrorDetails.field}</span>
                  {bannerErrorDetails.column && (
                    <span className="text-red-700 font-mono"> ({bannerErrorDetails.column})</span>
                  )}
                </div>
                <div>
                  <span className="font-semibold">Database table:</span>{" "}
                  <span className="font-mono">{bannerErrorDetails.table}</span>
                </div>
                <div>
                  <span className="font-semibold">Maximum allowed length:</span>{" "}
                  <span className="tabular-nums">
                    {bannerErrorDetails.maxLength !== null ? `${bannerErrorDetails.maxLength} chars` : "Unknown"}
                  </span>
                </div>
                <div>
                  <span className="font-semibold">Actual received length:</span>{" "}
                  <span className="tabular-nums">
                    {bannerErrorDetails.actualLength !== null ? `${bannerErrorDetails.actualLength} chars` : "Unknown"}
                  </span>
                </div>
                <div className="sm:col-span-2 pt-0.5">
                  <span className="font-semibold">Suggested action:</span> {bannerErrorDetails.suggestedAction}
                </div>
              </div>
            )}
          </AlertDescription>
        </Alert>
      )}

      {/* Live 7-Stage SEO Progress Tracker */}
      {trackerVisible && liveProgress && (
        <SeoProgressTracker
          progress={liveProgress}
          productName={liveProductMeta?.name}
          productSlug={liveProductMeta?.slug}
          checkingStatus={checkingStatus}
          onRetry={(retryRunId) => void handleRunTodaySeo(lastOverrideIdRef.current, retryRunId)}
          onCheckStatus={() => void handleCheckLiveStatus()}
          onOpenReview={() => {
            setActiveTab("optimizer")
            setTrackerVisible(false)
          }}
          onDismiss={() => setTrackerVisible(false)}
        />
      )}

      {/* Multi-Section Navigation Tabs (Sections 1-9) */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
        <TabsList className="flex flex-wrap h-auto gap-1 bg-white border border-gray-200 p-1.5 rounded-lg">
          <TabsTrigger value="overview" className="text-xs sm:text-sm gap-1.5">
            <LayoutDashboard className="w-4 h-4" />
            SEO Overview
          </TabsTrigger>
          <TabsTrigger value="optimizer" className="text-xs sm:text-sm gap-1.5">
            <Sparkles className="w-4 h-4" />
            Daily SEO Optimizer
            {overview?.todayRun?.status === "awaiting_approval" && (
              <span className="ml-1 w-2 h-2 rounded-full bg-amber-500 inline-block" />
            )}
          </TabsTrigger>
          <TabsTrigger value="categories" className="text-xs sm:text-sm gap-1.5">
            <FolderTree className="w-4 h-4" />
            Category SEO
          </TabsTrigger>
          <TabsTrigger value="history" className="text-xs sm:text-sm gap-1.5">
            <History className="w-4 h-4" />
            Product SEO History
          </TabsTrigger>
          <TabsTrigger value="research" className="text-xs sm:text-sm gap-1.5">
            <Search className="w-4 h-4" />
            Keyword Research
          </TabsTrigger>
          <TabsTrigger value="performance" className="text-xs sm:text-sm gap-1.5">
            <BarChart3 className="w-4 h-4" />
            SEO Performance
          </TabsTrigger>
          <TabsTrigger value="audit" className="text-xs sm:text-sm gap-1.5">
            <ShieldCheck className="w-4 h-4" />
            Technical SEO Audit
          </TabsTrigger>
          <TabsTrigger value="settings" className="text-xs sm:text-sm gap-1.5">
            <Settings className="w-4 h-4" />
            Integrations &amp; Config
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          {overview && (
            <SeoOverviewPanel
              overview={overview}
              eligibleProducts={eligibleProducts}
              running={runningDaily}
              paused={paused}
              busyAction={busyAction}
              liveProgress={liveProgress}
              liveStreamLog={liveStreamLog}
              livePartialPayload={livePartialPayload}
              streamingField={streamingField}
              streamCharsReceived={streamCharsReceived}
              onRunTodaySeo={handleRunTodaySeo}
              onPause={handlePause}
              onRegenerate={() => void handleRegenerate()}
              onSaveSeo={() => void handleApprove(undefined, "activate_ai")}
              onOpenReviewTab={() => setActiveTab("optimizer")}
              onOpenHistoryTab={() => setActiveTab("history")}
              onOpenIntegrationsTab={() => setActiveTab("settings")}
            />
          )}
        </TabsContent>

        <TabsContent value="optimizer">
          <BeforeAfterReview
            run={overview?.todayRun || null}
            busyAction={busyAction}
            running={runningDaily}
            onApprove={handleApprove}
            onReject={handleReject}
            onRegenerate={handleRegenerate}
            onTriggerRun={() => handleRunTodaySeo(null)}
          />
        </TabsContent>

        <TabsContent value="categories">
          <CategorySeoPanel
            onSuccess={(msg) => {
              setBannerError(null)
              setBannerErrorDetails(null)
              setBannerSuccess(msg)
            }}
            onError={(msg, details) => {
              setBannerSuccess(null)
              setBannerError(msg)
              setBannerErrorDetails(details || null)
            }}
          />
        </TabsContent>

        <TabsContent value="history">
          <HistoryRestorePanel
            history={history}
            restoringId={restoringId}
            onRestore={handleRestoreHistory}
          />
        </TabsContent>

        <TabsContent value="research">
          <KeywordResearchPanel onError={(msg) => setBannerError(msg)} />
        </TabsContent>

        <TabsContent value="performance">
          <SeoPerformancePanel
            onOptimizeProduct={(productId) => {
              setActiveTab("overview")
              void handleRunTodaySeo(productId)
            }}
            onError={(msg) => setBannerError(msg)}
          />
        </TabsContent>

        <TabsContent value="audit">
          <TechnicalAuditPanel onError={(msg) => setBannerError(msg)} />
        </TabsContent>

        <TabsContent value="settings">
          <IntegrationsSettingsPanel
            onSuccess={(msg) => {
              setBannerError(null)
              setBannerSuccess(msg)
            }}
            onError={(msg) => {
              setBannerSuccess(null)
              setBannerError(msg)
            }}
            onOverviewRefresh={() => loadDashboardData().then(() => undefined)}
          />
        </TabsContent>
      </Tabs>
    </div>
  )
}

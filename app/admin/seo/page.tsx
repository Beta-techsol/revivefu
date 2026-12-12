"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import {
  AlertCircle,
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
import SeoProgressTracker from "@/components/admin/seo/seo-progress-tracker"
import TechnicalAuditPanel from "@/components/admin/seo/technical-audit-panel"
import type {
  ActivationMode,
  OptimizationHistoryRecord,
  RunProgressState,
  SeoErrorDetails,
  SeoStageKey,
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
  const [checkingStatus, setCheckingStatus] = useState(false)
  const [liveProgress, setLiveProgress] = useState<RunProgressState | null>(null)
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

      if (!opts?.skipProgressAttach && ovData.todayRun?.status === "processing") {
        activeRunIdRef.current = ovData.todayRun.id
        setLiveProductMeta({
          name: ovData.todayRun.beforeSnapshot?.name || null,
          slug: ovData.todayRun.beforeSnapshot?.slug || null,
        })
        if (ovData.todayRun.progressState) {
          setLiveProgress(ovData.todayRun.progressState)
        }
        setTrackerVisible(true)
        setRunningDaily(true)
        autoSwitchOnFinishRef.current = true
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

      if (run.status === "awaiting_approval") {
        stopPolling()
        setRunningDaily(false)
        await loadDashboardData({ skipProgressAttach: true })
        if (autoSwitchOnFinishRef.current) {
          autoSwitchOnFinishRef.current = false
          setBannerSuccess(`SEO analysis completed for ${run.productName || "product"}. Review Before vs After below.`)
          setActiveTab("optimizer")
        }
      } else if (run.status === "approved" || run.status === "rejected") {
        stopPolling()
        setRunningDaily(false)
        autoSwitchOnFinishRef.current = false
        await loadDashboardData({ skipProgressAttach: true })
      } else if (run.status === "failed") {
        stopPolling()
        setRunningDaily(false)
        autoSwitchOnFinishRef.current = false
        setBannerError(run.errorMessage || "SEO run failed.")
        setBannerErrorDetails(run.errorDetails || run.progressState?.errorDetails || null)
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

  const handleRunTodaySeo = async (reoptimizeProductId?: string | null, retryRunId?: string | null) => {
    if (runningDaily) return
    clearBanners()
    lastOverrideIdRef.current = reoptimizeProductId || null
    autoSwitchOnFinishRef.current = true
    activeRunIdRef.current = retryRunId || null

    const modelName = overview?.settings?.geminiModel || "gemini-4-hydrogen"
    const bootstrap = createClientBootstrapProgress(modelName)
    setLiveProgress(bootstrap)
    setLiveProductMeta(
      overview?.nextCandidate && !reoptimizeProductId
        ? { name: overview.nextCandidate.name, slug: overview.nextCandidate.slug }
        : null,
    )
    setTrackerVisible(true)
    setRunningDaily(true)

    // Poll DB state every 3.5s while POST executes so all 7 backend stages appear live
    startPolling(retryRunId || null)

    const controller = new AbortController()
    const clientTimeout = setTimeout(() => controller.abort(), 58000)

    try {
      const res = await fetch("/api/admin/seo/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        signal: controller.signal,
        body: JSON.stringify({
          reoptimizeProductId: reoptimizeProductId || null,
          retryRunId: retryRunId || null,
        }),
      })
      const json = await res.json()

      // Case 1: Another tab or request already holds today's processing lock -> attach & keep polling
      if (res.status === 409 || json.status === "in_progress") {
        const existingRun = json.run
        if (existingRun?.id) activeRunIdRef.current = existingRun.id
        if (existingRun?.beforeSnapshot) {
          setLiveProductMeta({
            name: existingRun.beforeSnapshot.name || null,
            slug: existingRun.beforeSnapshot.slug || null,
          })
        }
        if (json.progressState || existingRun?.progressState) {
          setLiveProgress(json.progressState || existingRun.progressState)
        }
        startPolling(existingRun?.id || null)
        return
      }

      // Case 2: Error returned by backend (400 / 429 / 500 / 504)
      if (!res.ok || !json.success) {
        stopPolling()
        setRunningDaily(false)
        autoSwitchOnFinishRef.current = false
        const errMsg = json.error || "Failed to run daily SEO optimization."
        const details: SeoErrorDetails | null = json.errorDetails || json.progressState?.errorDetails || null
        setBannerError(errMsg)
        setBannerErrorDetails(details)
        if (json.progressState) {
          setLiveProgress({
            ...json.progressState,
            errorDetails: json.progressState.errorDetails || details,
          })
        } else {
          setLiveProgress((prev) =>
            buildClientFailureFallback(
              prev,
              modelName,
              json.errorCode || "PIPELINE_ERROR",
              errMsg,
              json.failedStage || "initializing",
              json.safeToRetry !== false,
              details,
            ),
          )
        }
        await loadDashboardData({ skipProgressAttach: true })
        return
      }

      // Case 3: Success or non-error terminal status
      stopPolling()
      setRunningDaily(false)
      if (json.run?.beforeSnapshot) {
        setLiveProductMeta({
          name: json.run.beforeSnapshot.name || null,
          slug: json.run.beforeSnapshot.slug || null,
        })
      }
      if (json.progressState || json.run?.progressState) {
        setLiveProgress(json.progressState || json.run.progressState)
      }

      if (json.status === "no_eligible_products") {
        autoSwitchOnFinishRef.current = false
        setBannerError(json.message)
      } else {
        setBannerSuccess(json.message || "SEO optimization draft ready for review.")
        if (json.run?.generatedPayload) {
          setActiveTab("optimizer")
        }
      }
      await loadDashboardData({ skipProgressAttach: true })
    } catch (err: any) {
      // Network interruption or client timeout: check live backend status BEFORE assuming failure or allowing retry!
      const isTimeout = err?.name === "AbortError"
      const checked = await pollRunStatusOnce()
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
      autoSwitchOnFinishRef.current = false
      const fallbackMsg = isTimeout
        ? "Request timed out after 58s waiting for the server. Click Check Live Status to verify whether the draft finished before retrying."
        : "Network interruption while contacting the SEO engine. Check live status before retrying."
      setBannerError(fallbackMsg)
      setLiveProgress((prev) =>
        buildClientFailureFallback(prev, modelName, "NETWORK_OR_TIMEOUT", fallbackMsg, "gemini_processing", true),
      )
    } finally {
      clearTimeout(clientTimeout)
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
              hideFailedBanner={hideOverviewFailedBanner}
              onRunTodaySeo={handleRunTodaySeo}
              onOpenReviewTab={() => setActiveTab("optimizer")}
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

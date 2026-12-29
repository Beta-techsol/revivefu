"use client"

import { useEffect, useState } from "react"
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Clock,
  Cpu,
  Database,
  Loader2,
  RefreshCw,
  Search,
  SkipForward,
  Sparkles,
  X,
  XCircle,
} from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import type { RunProgressState, SeoStageKey, SeoStageStatus } from "@/lib/seo/types"

interface SeoProgressTrackerProps {
  progress: RunProgressState
  productName?: string | null
  productSlug?: string | null
  checkingStatus?: boolean
  onRetry?: (retryRunId?: string | null) => void
  onCheckStatus?: () => void
  onOpenReview?: () => void
  onDismiss?: () => void
}

function formatTime(iso: string | null | undefined): string {
  if (!iso) return "—"
  try {
    return new Date(iso).toLocaleTimeString("en-PK", {
      timeZone: "Asia/Karachi",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
  } catch {
    return "—"
  }
}

function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—"
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

function getStageStatusBadge(status: SeoStageStatus) {
  switch (status) {
    case "completed":
      return (
        <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-50 text-[11px] font-medium">
          Completed
        </Badge>
      )
    case "in_progress":
      return (
        <Badge className="bg-[#C53D39]/10 text-[#C53D39] border-[#C53D39]/30 hover:bg-[#C53D39]/10 text-[11px] font-semibold">
          In Progress
        </Badge>
      )
    case "failed":
      return (
        <Badge className="bg-red-50 text-red-700 border-red-200 hover:bg-red-50 text-[11px] font-semibold">
          Failed
        </Badge>
      )
    case "skipped":
      return (
        <Badge className="bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-100 text-[11px]">
          Skipped
        </Badge>
      )
    default:
      return (
        <Badge variant="outline" className="text-gray-400 border-gray-200 text-[11px] font-normal">
          Pending
        </Badge>
      )
  }
}

function getStageIcon(status: SeoStageStatus) {
  switch (status) {
    case "completed":
      return <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
    case "in_progress":
      return <Loader2 className="w-5 h-5 text-[#C53D39] animate-spin shrink-0" />
    case "failed":
      return <XCircle className="w-5 h-5 text-red-600 shrink-0" />
    case "skipped":
      return <SkipForward className="w-4 h-4 text-slate-500 shrink-0" />
    default:
      return <Circle className="w-4 h-4 text-gray-300 shrink-0" />
  }
}

function formatGeminiStatusLabel(status: RunProgressState["telemetry"]["geminiStatus"]): string {
  switch (status) {
    case "not_called":
      return "Not Called"
    case "preparing":
      return "Preparing Prompt"
    case "waiting_response":
      return "Waiting for Gemini API"
    case "retrying":
      return "Retrying (Temporary Error)"
    case "fallback_active":
      return "Fallback Model Active"
    case "validating":
      return "Validating JSON Output"
    case "succeeded":
      return "Succeeded"
    case "service_unavailable":
      return "Service Unavailable (503)"
    case "quota_exceeded":
      return "Quota / Rate Limit (429)"
    case "auth_error":
      return "API Key / Auth Error"
    case "invalid_json":
      return "Invalid JSON Output"
    case "validation_failed":
      return "Schema Validation Failed"
    case "timeout":
      return "Timed Out"
    case "failed":
      return "Request Failed"
  }
}

function formatGscLabel(status: RunProgressState["telemetry"]["gscStatus"]): string {
  switch (status) {
    case "live":
      return "Yes (Live API)"
    case "cached":
      return "Cached"
    case "checking":
      return "Checking..."
    case "error":
      return "API Error (Continued)"
    case "unavailable":
      return "No (Not Connected)"
    default:
      return "Not Checked"
  }
}

function formatGa4Label(status: RunProgressState["telemetry"]["ga4Status"]): string {
  switch (status) {
    case "live":
      return "Yes (Live API)"
    case "cached":
      return "Cached"
    case "checking":
      return "Checking..."
    case "error":
      return "API Error (Skipped)"
    case "skipped":
      return "Skipped (Not Connected)"
    default:
      return "Not Checked"
  }
}

function getFailureGuidance(errorCode: string | null, failedStage: SeoStageKey | null): string {
  switch (errorCode) {
    case "GEMINI_UNAVAILABLE_503":
      return "All attempted free-tier Gemini models reported temporary high demand (503 UNAVAILABLE) even after automatic retries and model fallback. No changes were saved and today's optimization slot remains open — wait a couple of minutes and retry."
    case "GEMINI_SERVER_500":
      return "Gemini returned temporary internal server errors (5xx) across retry and fallback attempts. No product data was modified and today's slot was preserved — safe to retry shortly."
    case "GEMINI_MODEL_UNAVAILABLE":
      return "The configured Gemini model (and fallback candidate) was unavailable or unsupported for this API key. Refresh the model list in Integrations & Config and select a free-tier eligible model."
    case "GEMINI_QUOTA_429":
      return "Gemini API free-tier quota or per-minute rate limit was hit across attempted models. Wait 1–2 minutes before retrying, or switch to gemini-3.5-flash-lite in Integrations & Config."
    case "GEMINI_INVALID_JSON":
      return "Gemini returned an incomplete or non-JSON response. No product data was changed and today's optimization slot was not consumed — safe to retry."
    case "GEMINI_SCHEMA_VALIDATION":
      return "Gemini's output did not match all required SEO schema fields or limits. No database records were modified — safe to retry."
    case "PREVIEW_RETRY_READY":
      return "Your AI-generated SEO content IS safely saved in the database. Preview preparation stopped before finishing — click Retry Preview Preparation to finish locally with 0 extra AI calls."
    case "GEMINI_TIMEOUT":
    case "RUN_TIMEOUT":
      return "The AI request exceeded the serverless timeout window. Today's slot was safely released so you can retry cleanly."
    case "GEMINI_AUTH":
      return "GEMINI_API_KEY is missing or rejected by Google AI. Verify your environment variable on Vercel before retrying."
    case "NETWORK_OR_TIMEOUT":
      return "The browser lost connection or timed out waiting for the response. Click Check Live Status first to confirm whether the server finished before retrying."
    case "NO_ELIGIBLE_PRODUCTS":
      return "No active Office Furniture products matched the optimization queue criteria."
    case "SEO_FIELD_LENGTH_EXCEEDED":
    case "DB_VALUE_TOO_LONG":
      return "A field exceeded its database or validation limit. Review the diagnostic details below and either widen the column or shorten the field before retrying."
    default:
      return failedStage
        ? `Optimization stopped at stage "${failedStage.replace(/_/g, " ")}" before saving any changes. Today's daily slot remains available.`
        : "Optimization did not complete. No live product records were modified."
  }
}

export default function SeoProgressTracker({
  progress,
  productName,
  productSlug,
  checkingStatus = false,
  onRetry,
  onCheckStatus,
  onOpenReview,
  onDismiss,
}: SeoProgressTrackerProps) {
  const [showTechDetails, setShowTechDetails] = useState(false)
  const [elapsedMs, setElapsedMs] = useState<number>(() => {
    if (progress.telemetry.totalDurationMs) return progress.telemetry.totalDurationMs
    return Math.max(0, Date.now() - new Date(progress.startedAt).getTime())
  })

  const isRunning = progress.overallStatus === "processing"
  const isSuccess = progress.overallStatus === "awaiting_approval" || progress.overallStatus === "approved"
  const isFailed = progress.overallStatus === "failed"

  // Live elapsed timer runs ONLY while backend status === "processing"
  useEffect(() => {
    if (!isRunning) {
      if (progress.telemetry.totalDurationMs !== null) {
        setElapsedMs(progress.telemetry.totalDurationMs)
      } else if (progress.completedAt) {
        setElapsedMs(Math.max(0, new Date(progress.completedAt).getTime() - new Date(progress.startedAt).getTime()))
      }
      return
    }

    const update = () => {
      setElapsedMs(Math.max(0, Date.now() - new Date(progress.startedAt).getTime()))
    }
    update()
    const timer = setInterval(update, 500)
    return () => clearInterval(timer)
  }, [isRunning, progress.startedAt, progress.completedAt, progress.telemetry.totalDurationMs])

  const completedStagesCount = progress.stages.filter(
    (s) => s.status === "completed" || s.status === "skipped",
  ).length
  const totalStages = progress.stages.length
  const realProgressPercent = Math.round((completedStagesCount / Math.max(1, totalStages)) * 100)
  const activeStage = progress.stages.find((s) => s.status === "in_progress")

  return (
    <Card className="border-gray-200 shadow-md overflow-hidden bg-white">
      <div
        className={`h-1.5 ${
          isFailed
            ? "bg-red-500"
            : isSuccess
              ? "bg-emerald-500"
              : "bg-gradient-to-r from-[#C53D39] via-[#e27b4b] to-[#F1BA69]"
        }`}
      />
      <CardHeader className="pb-4 border-b border-gray-100">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              {isRunning ? (
                <Badge className="bg-[#C53D39]/10 text-[#C53D39] border-[#C53D39]/25 hover:bg-[#C53D39]/10">
                  <Loader2 className="w-3 h-3 mr-1 animate-spin" />
                  Live Processing
                </Badge>
              ) : isSuccess ? (
                <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 hover:bg-emerald-100">
                  <CheckCircle2 className="w-3 h-3 mr-1" />
                  Draft Ready for Review
                </Badge>
              ) : (
                <Badge variant="destructive">
                  <AlertCircle className="w-3 h-3 mr-1" />
                  {progress.generatedContentPreserved
                    ? "Preview Retry Ready — AI Content Saved"
                    : "Run Failed — Slot Preserved"}
                </Badge>
              )}

              {progress.generatedContentPreserved && !isSuccess && (
                <Badge className="bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-50 text-[11px]">
                  <CheckCircle2 className="w-3 h-3 mr-1" />
                  AI Content Preserved
                </Badge>
              )}

              <span className="text-xs text-gray-500 tabular-nums">
                Started: {formatTime(progress.startedAt)} PKT
              </span>
              <span className="text-gray-300">·</span>
              <span className="text-xs font-medium text-gray-700 tabular-nums inline-flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-gray-400" />
                Elapsed: {formatDuration(elapsedMs)}
              </span>
            </div>

            <CardTitle className="text-lg font-montserrat text-gray-900">
              {productName ? `SEO Pipeline: ${productName}` : "Live SEO Optimization Pipeline"}
            </CardTitle>
            <CardDescription className="text-xs text-gray-600">
              {isRunning && activeStage
                ? `Step ${activeStage.stepNumber} of ${totalStages}: ${activeStage.message}`
                : isSuccess
                  ? "All backend stages completed cleanly. Review the Before vs After proposal before publishing."
                  : progress.errorMessage || "Execution stopped before publishing any changes."}
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isSuccess && onOpenReview && (
              <Button
                size="sm"
                onClick={onOpenReview}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
              >
                Open Before vs After Review
                <ArrowRight className="w-4 h-4 ml-1.5" />
              </Button>
            )}
            {isFailed && onCheckStatus && (
              <Button variant="outline" size="sm" onClick={onCheckStatus} disabled={checkingStatus}>
                {checkingStatus ? (
                  <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
                )}
                Check Live Status
              </Button>
            )}
            {isFailed && progress.safeToRetry && onRetry && (
              <Button
                size="sm"
                onClick={() => onRetry(progress.runId)}
                disabled={checkingStatus}
                className="bg-[#C53D39] hover:bg-[#b0322e] text-white font-semibold"
              >
                <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
                {progress.nextActionLabel ||
                  (progress.generatedContentPreserved
                    ? "Retry Preview Preparation (0 AI Calls)"
                    : progress.runId
                      ? "Resume From Checkpoint"
                      : "Retry Safely")}
              </Button>
            )}
            {!isRunning && onDismiss && (
              <Button variant="ghost" size="sm" onClick={onDismiss} aria-label="Close progress panel">
                <X className="w-4 h-4" />
              </Button>
            )}
          </div>
        </div>

        {/* Real Stage Completion Bar (never fake percentage ticking) */}
        <div className="mt-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-gray-700">
              Completed {completedStagesCount} of {totalStages} real backend stages
            </span>
            <span className="tabular-nums text-gray-500 font-medium">{realProgressPercent}%</span>
          </div>
          <div className="w-full h-2 rounded-full bg-gray-100 overflow-hidden">
            <div
              className={`h-full transition-all duration-300 rounded-full ${
                isFailed ? "bg-red-500" : isSuccess ? "bg-emerald-500" : "bg-[#C53D39]"
              }`}
              style={{ width: `${realProgressPercent}%` }}
            />
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-5 space-y-5">
        {/* Slow response reassurance */}
        {isRunning && elapsedMs >= 18000 && (
          <Alert className="bg-amber-50 border-amber-200 text-amber-900">
            <Clock className="h-4 w-4 text-amber-600" />
            <AlertTitle className="text-xs font-semibold">Still Processing — Automatic Retry &amp; Fallback Active</AlertTitle>
            <AlertDescription className="text-xs text-amber-800">
              {progress.telemetry.geminiStatus === "retrying"
                ? `Temporary Gemini error detected — backing off and retrying (${progress.telemetry.geminiModel}, attempt ${progress.telemetry.geminiAttempt || 1}/${progress.telemetry.geminiMaxAttempts || 6})...`
                : progress.telemetry.geminiStatus === "fallback_active"
                  ? `Primary model was unavailable — automatically switched to ${progress.telemetry.geminiModel}.`
                  : progress.telemetry.geminiStatus === "waiting_response"
                    ? "Gemini AI is generating structured SEO content. If a model reports high demand (503), the engine automatically retries and falls back across free-tier models."
                    : "Research or database checks are taking slightly longer than usual. Please avoid opening duplicate runs."}
            </AlertDescription>
          </Alert>
        )}

        {/* Actionable Error Explanation (retains timeline below!) */}
        {isFailed && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle className="text-sm font-semibold">
              Failed at Stage{" "}
              {progress.stages.find((s) => s.key === progress.failedStage)?.stepNumber || "—"}:{" "}
              {progress.stages.find((s) => s.key === progress.failedStage)?.label || "Processing"}
            </AlertTitle>
            <AlertDescription className="text-xs space-y-2 mt-1">
              <p className="font-medium">{progress.errorMessage}</p>
              {progress.errorDetails ? (
                <div className="rounded-md bg-white/80 border border-red-200 p-2.5 text-red-950 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">
                  <div>
                    <span className="font-semibold">Failed field:</span>{" "}
                    <span className="font-mono">{progress.errorDetails.field}</span>
                    {progress.errorDetails.column && (
                      <span className="text-red-700 font-mono"> ({progress.errorDetails.column})</span>
                    )}
                  </div>
                  <div>
                    <span className="font-semibold">Database table:</span>{" "}
                    <span className="font-mono">{progress.errorDetails.table}</span>
                  </div>
                  <div>
                    <span className="font-semibold">Maximum allowed length:</span>{" "}
                    <span className="tabular-nums">
                      {progress.errorDetails.maxLength !== null ? `${progress.errorDetails.maxLength} chars` : "Unknown"}
                    </span>
                  </div>
                  <div>
                    <span className="font-semibold">Actual received length:</span>{" "}
                    <span className="tabular-nums">
                      {progress.errorDetails.actualLength !== null ? `${progress.errorDetails.actualLength} chars` : "Unknown"}
                    </span>
                  </div>
                  <div className="sm:col-span-2 pt-0.5">
                    <span className="font-semibold">Suggested action:</span> {progress.errorDetails.suggestedAction}
                  </div>
                </div>
              ) : (
                <p className="opacity-90">{getFailureGuidance(progress.errorCode, progress.failedStage)}</p>
              )}
              {progress.telemetry.skippedCooldownModels && progress.telemetry.skippedCooldownModels.length > 0 && (
                <p className="opacity-90">
                  Circuit breaker skipped cooling-down model(s):{" "}
                  <span className="font-mono">{progress.telemetry.skippedCooldownModels.join(", ")}</span>
                </p>
              )}
            </AlertDescription>
          </Alert>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Numbered 7-Stage Pipeline Timeline */}
          <div className="lg:col-span-2 space-y-2.5">
            {progress.stages.map((stage) => {
              const isActive = stage.status === "in_progress"
              const isStageFailed = stage.status === "failed"
              const isDone = stage.status === "completed"

              return (
                <div
                  key={stage.key}
                  className={`rounded-lg border p-3.5 transition-colors ${
                    isStageFailed
                      ? "border-red-200 bg-red-50/50"
                      : isActive
                        ? "border-[#C53D39]/40 bg-[#C53D39]/[0.03] shadow-sm"
                        : isDone
                          ? "border-emerald-200/80 bg-emerald-50/30"
                          : "border-gray-200 bg-gray-50/50"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="mt-0.5">{getStageIcon(stage.status)}</div>
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold text-gray-400 tabular-nums">
                            0{stage.stepNumber}
                          </span>
                          <h4
                            className={`text-sm font-semibold font-montserrat ${
                              isStageFailed
                                ? "text-red-900"
                                : isActive
                                  ? "text-gray-900"
                                  : isDone
                                    ? "text-gray-900"
                                    : "text-gray-500"
                            }`}
                          >
                            {stage.label}
                          </h4>
                          {getStageStatusBadge(stage.status)}
                        </div>
                        <p
                          className={`text-xs leading-relaxed ${
                            isStageFailed
                              ? "text-red-800 font-medium"
                              : isActive
                                ? "text-gray-800"
                                : isDone
                                  ? "text-gray-700"
                                  : "text-gray-400"
                          }`}
                        >
                          {stage.message}
                        </p>
                        {stage.substeps && stage.substeps.length > 0 && (
                          <ul className="pt-1 space-y-0.5 text-[11px] text-gray-600">
                            {stage.substeps.map((sub, i) => (
                              <li key={i} className="flex items-start gap-1.5">
                                <span className="text-gray-400 mt-0.5">•</span>
                                <span>{sub}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>

                    <div className="text-right shrink-0 text-[11px] text-gray-500 tabular-nums space-y-0.5">
                      {stage.completedAt ? (
                        <>
                          <div>{formatTime(stage.completedAt)}</div>
                          {stage.durationMs !== null && (
                            <div className="text-gray-400">{formatDuration(stage.durationMs)}</div>
                          )}
                        </>
                      ) : stage.startedAt ? (
                        <div className="text-[#C53D39] font-medium">Started {formatTime(stage.startedAt)}</div>
                      ) : (
                        <div>—</div>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>

          {/* API Usage & Transparency Panel */}
          <div className="space-y-4">
            <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-[#C53D39]" />
                <h4 className="text-xs font-bold uppercase tracking-wider text-gray-700">
                  API Usage &amp; Transparency
                </h4>
              </div>
              <p className="text-[11px] text-gray-500 leading-snug">
                Exact runtime telemetry recorded by the server (no estimated token counts or fabricated usage).
              </p>

              <dl className="space-y-2 text-xs pt-1 border-t border-gray-200">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-gray-600 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-gray-400" />
                    Gemini API Called
                  </dt>
                  <dd
                    className={`font-semibold ${
                      progress.telemetry.geminiCalled ? "text-gray-900" : "text-gray-500"
                    }`}
                  >
                    {progress.telemetry.geminiCalled ? "Yes" : "No"}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <dt className="text-gray-600">
                    {progress.telemetry.geminiFallbackActivated ? "Final Model Used" : "Gemini Model"}
                  </dt>
                  <dd className="font-mono text-[11px] text-gray-900 text-right">{progress.telemetry.geminiModel}</dd>
                </div>

                {progress.telemetry.geminiPrimaryModel &&
                  progress.telemetry.geminiPrimaryModel !== progress.telemetry.geminiModel && (
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-gray-600">Primary Model</dt>
                      <dd className="font-mono text-[11px] text-gray-500 text-right">
                        {progress.telemetry.geminiPrimaryModel}
                      </dd>
                    </div>
                  )}

                {typeof progress.telemetry.geminiAttempt === "number" && progress.telemetry.geminiAttempt > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-gray-600">Retry Attempt</dt>
                    <dd className="font-semibold tabular-nums text-gray-900">
                      {progress.telemetry.geminiAttempt} / {progress.telemetry.geminiMaxAttempts || 6}
                    </dd>
                  </div>
                )}

                {progress.telemetry.geminiFallbackActivated && (
                  <div className="rounded-md bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[11px] text-amber-900 space-y-0.5">
                    <div className="font-semibold">Fallback Activated</div>
                    {progress.telemetry.geminiFallbackReason && (
                      <div className="text-amber-800 leading-snug">{progress.telemetry.geminiFallbackReason}</div>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2">
                  <dt className="text-gray-600">Gemini Status</dt>
                  <dd
                    className={`font-medium text-right ${
                      progress.telemetry.geminiStatus === "succeeded"
                        ? "text-emerald-700"
                        : progress.telemetry.geminiStatus === "retrying" ||
                            progress.telemetry.geminiStatus === "fallback_active"
                          ? "text-amber-700"
                          : progress.telemetry.geminiStatus === "waiting_response" ||
                              progress.telemetry.geminiStatus === "validating"
                            ? "text-[#C53D39]"
                            : [
                                  "service_unavailable",
                                  "quota_exceeded",
                                  "auth_error",
                                  "invalid_json",
                                  "validation_failed",
                                  "timeout",
                                  "failed",
                                ].includes(progress.telemetry.geminiStatus)
                              ? "text-red-700"
                              : "text-gray-600"
                    }`}
                  >
                    {formatGeminiStatusLabel(progress.telemetry.geminiStatus)}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-gray-200">
                  <dt className="text-gray-600 flex items-center gap-1.5">
                    <Search className="w-3.5 h-3.5 text-gray-400" />
                    Search Console
                  </dt>
                  <dd className="font-medium text-gray-800 text-right">
                    {formatGscLabel(progress.telemetry.gscStatus)}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <dt className="text-gray-600">GA4 Metrics</dt>
                  <dd className="font-medium text-gray-800 text-right">
                    {formatGa4Label(progress.telemetry.ga4Status)}
                  </dd>
                </div>

                {progress.telemetry.serpStatus && (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-gray-600">SERP Signals</dt>
                    <dd className="font-medium text-gray-800 text-right">
                      {progress.telemetry.serpStatus === "available" ? "Live (Serper)" : "Unavailable (Honest)"}
                    </dd>
                  </div>
                )}

                {progress.telemetry.resumedFromStage && (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-gray-600">Checkpoint Resume</dt>
                    <dd className="font-medium text-emerald-700 text-right">
                      From {progress.telemetry.resumedFromStage}
                    </dd>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2">
                  <dt className="text-gray-600">Autocomplete Calls</dt>
                  <dd className="font-semibold tabular-nums text-gray-900">
                    {progress.telemetry.autocompleteRequestsMade}
                    {progress.telemetry.autocompleteSuggestionsCount > 0 && (
                      <span className="font-normal text-gray-500">
                        {" "}
                        ({progress.telemetry.autocompleteSuggestionsCount} terms)
                      </span>
                    )}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-gray-200">
                  <dt className="text-gray-600 flex items-center gap-1.5">
                    <Database className="w-3.5 h-3.5 text-gray-400" />
                    Total Duration
                  </dt>
                  <dd className="font-semibold tabular-nums text-gray-900">
                    {formatDuration(progress.telemetry.totalDurationMs ?? elapsedMs)}
                  </dd>
                </div>

                {isFailed && progress.telemetry.failedBeforeGemini !== null && (
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <dt className="text-gray-600">Failure Point</dt>
                    <dd className="font-semibold text-red-700 text-right">
                      {progress.telemetry.failedBeforeGemini
                        ? "Before Gemini API call"
                        : "After Gemini API call"}
                    </dd>
                  </div>
                )}
              </dl>
            </div>

            {/* Expandable Technical Details */}
            <div className="rounded-lg border border-gray-200 bg-white">
              <button
                type="button"
                onClick={() => setShowTechDetails((v) => !v)}
                className="w-full flex items-center justify-between px-3.5 py-2.5 text-xs font-medium text-gray-700 hover:bg-gray-50 transition-colors"
              >
                <span>Technical Details (Debugging)</span>
                {showTechDetails ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>
              {showTechDetails && (
                <div className="px-3.5 pb-3.5 pt-2 border-t border-gray-100 text-[11px] font-mono text-gray-600 space-y-1.5 break-all">
                  <div>runId: {progress.runId || "(not created yet)"}</div>
                  <div>status: {progress.overallStatus}</div>
                  <div>currentStage: {progress.currentStage}</div>
                  {productSlug && <div>slug: /product/{productSlug}</div>}
                  {progress.errorCode && <div>errorCode: {progress.errorCode}</div>}
                  {progress.telemetry.geminiPrimaryModel && (
                    <div>geminiPrimaryModel: {progress.telemetry.geminiPrimaryModel}</div>
                  )}
                  <div>geminiFinalModel: {progress.telemetry.geminiModel}</div>
                  <div>geminiFallbackActivated: {String(Boolean(progress.telemetry.geminiFallbackActivated))}</div>
                  {progress.telemetry.geminiTriedModels && progress.telemetry.geminiTriedModels.length > 0 && (
                    <div className="pt-1 border-t border-gray-100 space-y-1">
                      <div className="font-semibold text-gray-700">
                        Attempted Models ({progress.telemetry.geminiTriedModels.length}):
                      </div>
                      {progress.telemetry.geminiTriedModels.map((rec, i) => (
                        <div key={`${rec.model}-${rec.attempt}-${i}`} className="text-[10px] leading-snug">
                          #{rec.attempt} {rec.model} → {rec.status}
                          {rec.errorCode ? ` (${rec.errorCode})` : ""} · {formatDuration(rec.durationMs)}
                          {rec.errorMessage ? ` — ${rec.errorMessage.slice(0, 110)}` : ""}
                        </div>
                      ))}
                    </div>
                  )}
                  <div>updatedAt: {progress.updatedAt}</div>
                  <div>safeToRetry: {String(progress.safeToRetry)}</div>
                </div>
              )}
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

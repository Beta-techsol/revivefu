"use client"

import AiSeoWriter, { type NextCandidateCardData } from "./ai-seo-writer"
import { Layers, ShieldCheck, Sparkles } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import type { CategoryNode } from "@/lib/seo/categories"
import type {
  DailyRunRecord,
  GeneratedSeoPayload,
  IntegrationStatus,
  OptimizationHistoryRecord,
  RunProgressState,
  SeoSettings,
  SeoStreamMessage,
} from "@/lib/seo/types"

export interface OverviewData {
  todayDate: string
  timezone: string
  alreadyCompletedToday: boolean
  todayRun: DailyRunRecord | null
  counts: {
    totalEligible: number
    optimized: number
    remaining: number
  }
  categoryTree: {
    roots: CategoryNode[]
    included: CategoryNode[]
    excludedCount: number
  }
  nextCandidate: NextCandidateCardData | null
  lastOptimizedProduct: OptimizationHistoryRecord | null
  recentHistory: OptimizationHistoryRecord[]
  integrations: IntegrationStatus[]
  settings: SeoSettings
}

interface SeoOverviewPanelProps {
  overview: OverviewData
  eligibleProducts: Array<{ productId: string; name: string; categoryName: string | null }>
  running: boolean
  paused: boolean
  busyAction: "approve" | "reject" | "regenerate" | null
  liveProgress: RunProgressState | null
  liveStreamLog: SeoStreamMessage[]
  livePartialPayload: Partial<GeneratedSeoPayload> | null
  streamingField: string | null
  streamCharsReceived: number
  onRunTodaySeo: (reoptimizeProductId?: string | null, retryRunId?: string | null) => Promise<void>
  onPause: () => void
  onRegenerate: () => void
  onSaveSeo: () => void
  onOpenReviewTab: () => void
  onOpenHistoryTab: () => void
  onOpenIntegrationsTab: () => void
}

export default function SeoOverviewPanel({
  overview,
  eligibleProducts,
  running,
  paused,
  busyAction,
  liveProgress,
  liveStreamLog,
  livePartialPayload,
  streamingField,
  streamCharsReceived,
  onRunTodaySeo,
  onPause,
  onRegenerate,
  onSaveSeo,
  onOpenReviewTab,
  onOpenHistoryTab,
  onOpenIntegrationsTab,
}: SeoOverviewPanelProps) {
  const geminiIntegration = overview.integrations.find((i) => i.provider === "gemini")
  const gscIntegration = overview.integrations.find((i) => i.provider === "gsc")
  const ga4Integration = overview.integrations.find((i) => i.provider === "ga4")
  const connectedCount = overview.integrations.filter(
    (i) => i.connected && (!i.connectionState || i.connectionState === "connected"),
  ).length

  const renderGoogleReadiness = (integration?: IntegrationStatus) => {
    switch (integration?.connectionState) {
      case "connected":
        return <span className="text-emerald-700 font-semibold">Connected</span>
      case "refreshing":
        return <span className="text-blue-700 font-medium">Refreshing</span>
      case "reconnection_required":
        return <span className="text-red-600 font-semibold">Reconnect</span>
      case "permission_error":
        return <span className="text-amber-700 font-semibold">Permission Err</span>
      case "temporarily_unavailable":
        return <span className="text-amber-700 font-medium">Unavailable</span>
      case "configuration_missing":
        return <span className="text-gray-600 font-medium">Not Set Up</span>
      default:
        return (
          <span className={integration?.connected ? "text-emerald-700 font-semibold" : "text-amber-700 font-medium"}>
            {integration?.connected ? "Connected" : "Optional"}
          </span>
        )
    }
  }

  return (
    <div className="space-y-6">
      {/* Conversational Today's AI SEO Writer */}
      <AiSeoWriter
        todayDate={overview.todayDate}
        timezone={overview.timezone}
        geminiModel={overview.settings.geminiModel}
        alreadyCompletedToday={overview.alreadyCompletedToday}
        todayRun={overview.todayRun}
        nextCandidate={overview.nextCandidate}
        eligibleProducts={eligibleProducts}
        liveProgress={liveProgress}
        liveStreamLog={liveStreamLog}
        livePartialPayload={livePartialPayload}
        streamingField={streamingField}
        streamCharsReceived={streamCharsReceived}
        running={running}
        paused={paused}
        busyAction={busyAction}
        onStartTodaySeo={(reoptId, retryId) => void onRunTodaySeo(reoptId, retryId)}
        onPause={onPause}
        onRegenerate={onRegenerate}
        onSaveSeo={onSaveSeo}
        onOpenReviewTab={onOpenReviewTab}
        onOpenHistoryTab={onOpenHistoryTab}
      />

      {/* KPI Summary Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="border-gray-200 shadow-sm">
          <CardContent className="p-5">
            <p className="text-xs font-medium uppercase tracking-wider text-gray-500">Eligible Office Products</p>
            <p className="text-2xl font-bold text-gray-900 mt-1 tabular-nums">{overview.counts.totalEligible}</p>
            <p className="text-xs text-gray-500 mt-1">
              Across {overview.categoryTree.included.length} active Office categories
            </p>
          </CardContent>
        </Card>

        <Card className="border-gray-200 shadow-sm">
          <CardContent className="p-5">
            <p className="text-xs font-medium uppercase tracking-wider text-gray-500">Optimized Products</p>
            <p className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">{overview.counts.optimized}</p>
            <p className="text-xs text-gray-500 mt-1">Approved &amp; saved in database</p>
          </CardContent>
        </Card>

        <Card className="border-gray-200 shadow-sm">
          <CardContent className="p-5">
            <p className="text-xs font-medium uppercase tracking-wider text-gray-500">Remaining Queue</p>
            <p className="text-2xl font-bold text-[#C53D39] mt-1 tabular-nums">{overview.counts.remaining}</p>
            <p className="text-xs text-gray-500 mt-1">Office products awaiting first pass</p>
          </CardContent>
        </Card>

        <Card className="border-gray-200 shadow-sm">
          <CardContent className="p-5">
            <p className="text-xs font-medium uppercase tracking-wider text-gray-500">Connected Services</p>
            <p className="text-2xl font-bold text-gray-900 mt-1 tabular-nums">{connectedCount} / 3</p>
            <button
              type="button"
              onClick={onOpenIntegrationsTab}
              className="text-xs text-[#C53D39] hover:underline mt-1 font-medium"
            >
              Manage Gemini, GSC &amp; GA4 →
            </button>
          </CardContent>
        </Card>
      </div>

      {/* Category Scope & Queue Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="border-gray-200 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-montserrat flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#C53D39]" />
              Next Eligible Product Candidate
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {overview.nextCandidate ? (
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-gray-900">{overview.nextCandidate.name}</p>
                    <p className="text-xs text-gray-500 mt-0.5">
                      {overview.nextCandidate.categoryName || "Office Furniture"} · /product/{overview.nextCandidate.slug}
                    </p>
                  </div>
                  <Badge variant="outline" className="tabular-nums shrink-0">
                    Current Score: {overview.nextCandidate.currentScore}/100
                  </Badge>
                </div>
                <p className="text-sm text-gray-700 bg-gray-50 border border-gray-100 rounded-md px-3 py-2">
                  {overview.nextCandidate.reason}
                </p>
              </div>
            ) : (
              <p className="text-sm text-gray-500">
                No queued Office Furniture products pending right now. You can select any product manually above to re-optimize.
              </p>
            )}

            {overview.lastOptimizedProduct && (
              <div className="pt-3 border-t border-gray-100">
                <p className="text-xs font-medium uppercase tracking-wider text-gray-500 mb-1">Last Optimized Product</p>
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium text-gray-800">{overview.lastOptimizedProduct.productName}</span>
                  <span className="tabular-nums text-emerald-700 font-semibold">
                    {overview.lastOptimizedProduct.scoreBefore} → {overview.lastOptimizedProduct.scoreAfter}/100
                  </span>
                </div>
                <p className="text-xs text-gray-500 mt-0.5">
                  Approved by {overview.lastOptimizedProduct.adminEmail || "Admin"} ·{" "}
                  {new Date(overview.lastOptimizedProduct.createdAt).toLocaleString("en-PK", {
                    timeZone: "Asia/Karachi",
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="border-gray-200 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-montserrat flex items-center gap-2">
              <Layers className="w-4 h-4 text-[#C53D39]" />
              Office Furniture Scope &amp; API Status
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-gray-500 mb-1.5">
                Included Categories ({overview.categoryTree.included.length}) · Excluded Non-Office ({overview.categoryTree.excludedCount})
              </p>
              {overview.categoryTree.included.length > 0 ? (
                <p className="text-sm text-gray-700 leading-relaxed">
                  {overview.categoryTree.included.map((c) => c.name).join(" · ")}
                </p>
              ) : (
                <p className="text-sm text-red-600">
                  No active Office Furniture categories detected. Adjust target categories in SEO Configuration.
                </p>
              )}
            </div>

            <div className="pt-3 border-t border-gray-100 space-y-2">
              <p className="text-xs font-medium uppercase tracking-wider text-gray-500">Live Integration Readiness</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                <div className="flex items-center justify-between border border-gray-200 rounded-md px-3 py-2">
                  <span className="font-medium text-gray-700">Gemini AI</span>
                  <span className={geminiIntegration?.connected ? "text-emerald-700 font-semibold" : "text-red-600 font-semibold"}>
                    {geminiIntegration?.connected ? "Ready" : "Missing Key"}
                  </span>
                </div>
                <div className="flex items-center justify-between border border-gray-200 rounded-md px-3 py-2">
                  <span className="font-medium text-gray-700">Search Console</span>
                  {renderGoogleReadiness(gscIntegration)}
                </div>
                <div className="flex items-center justify-between border border-gray-200 rounded-md px-3 py-2">
                  <span className="font-medium text-gray-700">Analytics 4</span>
                  {renderGoogleReadiness(ga4Integration)}
                </div>
              </div>
              {!geminiIntegration?.connected && (
                <p className="text-xs text-gray-500 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-gray-400" />
                  Set <code className="bg-gray-100 px-1 rounded">GEMINI_API_KEY</code> in server environment variables to run optimizations.
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

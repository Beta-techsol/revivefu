"use client"

import { useState } from "react"
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { CategoryNode } from "@/lib/seo/categories"
import type { DailyRunRecord, IntegrationStatus, OptimizationHistoryRecord, SeoSettings } from "@/lib/seo/types"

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
  nextCandidate: {
    productId: string
    name: string
    slug: string
    categoryName: string | null
    reason: string
    currentScore: number
  } | null
  lastOptimizedProduct: OptimizationHistoryRecord | null
  recentHistory: OptimizationHistoryRecord[]
  integrations: IntegrationStatus[]
  settings: SeoSettings
}

interface SeoOverviewPanelProps {
  overview: OverviewData
  eligibleProducts: Array<{ productId: string; name: string; categoryName: string | null }>
  running: boolean
  hideFailedBanner?: boolean
  onRunTodaySeo: (reoptimizeProductId?: string | null) => Promise<void>
  onOpenReviewTab: () => void
  onOpenIntegrationsTab: () => void
}

export default function SeoOverviewPanel({
  overview,
  eligibleProducts,
  running,
  hideFailedBanner = false,
  onRunTodaySeo,
  onOpenReviewTab,
  onOpenIntegrationsTab,
}: SeoOverviewPanelProps) {
  const [selectedOverrideId, setSelectedOverrideId] = useState<string>("auto")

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

  const isAwaitingApproval = overview.todayRun?.status === "awaiting_approval"
  const isProcessing = overview.todayRun?.status === "processing" || running
  const canTriggerRun = !overview.alreadyCompletedToday && !isAwaitingApproval && !isProcessing

  return (
    <div className="space-y-6">
      {/* Daily Action Banner */}
      <Card className="border-gray-200 shadow-sm overflow-hidden">
        <div className="h-1 bg-gradient-to-r from-[#C53D39] to-[#F1BA69]" />
        <CardHeader className="pb-4">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500">
                <span className="font-medium text-gray-700">Pakistan Date: {overview.todayDate}</span>
                <span>·</span>
                <span>Timezone: {overview.timezone}</span>
                <span>·</span>
                <span>Model: {overview.settings.geminiModel}</span>
              </div>
              <CardTitle className="text-xl font-montserrat text-gray-900">
                Daily Office Furniture SEO Optimizer
              </CardTitle>
              <CardDescription className="text-gray-600">
                Selects one eligible Office Furniture product per Pakistan day, analyzes search signals with Gemini AI, and requires your approval before saving.
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              {isAwaitingApproval ? (
                <Button
                  onClick={onOpenReviewTab}
                  className="bg-[#C53D39] hover:bg-[#b0322e] text-white font-semibold px-6"
                >
                  Review Before vs After Draft
                  <ArrowRight className="w-4 h-4 ml-2" />
                </Button>
              ) : (
                <Button
                  onClick={() => onRunTodaySeo(selectedOverrideId === "auto" ? null : selectedOverrideId)}
                  disabled={!canTriggerRun}
                  className="bg-gradient-to-r from-[#C53D39] to-[#d95b38] hover:opacity-95 text-white font-semibold px-6 shadow-sm"
                >
                  {isProcessing ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      Analyzing Product &amp; Generating SEO...
                    </>
                  ) : (
                    <>
                      <Play className="w-4 h-4 mr-2 fill-current" />
                      RUN TODAY&apos;S SEO
                    </>
                  )}
                </Button>
              )}
            </div>
          </div>
        </CardHeader>

        <CardContent className="pt-0 space-y-4">
          {overview.alreadyCompletedToday && (
            <Alert className="bg-emerald-50 border-emerald-200 text-emerald-900">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              <AlertTitle>Today&apos;s SEO optimization has already been completed.</AlertTitle>
              <AlertDescription className="text-emerald-800 flex flex-wrap items-center justify-between gap-2">
                <span>
                  {overview.todayRun?.beforeSnapshot?.name
                    ? `Approved optimization for "${overview.todayRun.beforeSnapshot.name}" (${overview.todayRun.scoreBefore} → ${overview.todayRun.scoreAfter}/100). Next slot opens at midnight PKT.`
                    : "One product has already been optimized and approved for today's Pakistan calendar date."}
                </span>
                <Button variant="outline" size="sm" onClick={onOpenReviewTab} className="bg-white border-emerald-300 text-emerald-900">
                  View Today&apos;s Result
                </Button>
              </AlertDescription>
            </Alert>
          )}

          {isAwaitingApproval && overview.todayRun && (
            <Alert className="bg-amber-50 border-amber-200 text-amber-900">
              <Clock className="h-4 w-4 text-amber-600" />
              <AlertTitle>Pending Approval — No Database Changes Made Yet</AlertTitle>
              <AlertDescription className="text-amber-800">
                Draft SEO improvements are ready for <strong>{overview.todayRun.beforeSnapshot?.name}</strong> (Score{" "}
                <span className="tabular-nums font-semibold">{overview.todayRun.scoreBefore}</span> →{" "}
                <span className="tabular-nums font-semibold">{overview.todayRun.scoreAfter}/100</span>). Review, edit, approve, regenerate, or reject in the Daily Optimizer tab.
              </AlertDescription>
            </Alert>
          )}

          {!hideFailedBanner && overview.todayRun?.status === "failed" && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertTitle>Previous Run Failed — Safe to Retry</AlertTitle>
              <AlertDescription>
                {overview.todayRun.errorMessage || "An error occurred before generating a draft."} Today&apos;s optimization slot was not consumed.
              </AlertDescription>
            </Alert>
          )}

          {overview.todayRun?.status === "rejected" && (
            <Alert className="bg-gray-50 border-gray-200 text-gray-800">
              <RefreshCw className="h-4 w-4 text-gray-600" />
              <AlertTitle>Earlier Draft Was Rejected</AlertTitle>
              <AlertDescription>
                No product records were changed. You can click <strong>RUN TODAY&apos;S SEO</strong> again to run a fresh candidate.
              </AlertDescription>
            </Alert>
          )}

          {canTriggerRun && eligibleProducts.length > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-2 border-t border-gray-100">
              <span className="text-xs font-medium text-gray-600 shrink-0">Candidate Selection:</span>
              <Select value={selectedOverrideId} onValueChange={setSelectedOverrideId}>
                <SelectTrigger className="w-full sm:w-[380px] h-9 text-xs bg-white">
                  <SelectValue placeholder="Auto-select highest priority product" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">
                    Auto-select highest priority Office Furniture product (Recommended)
                  </SelectItem>
                  {eligibleProducts.map((p) => (
                    <SelectItem key={p.productId} value={p.productId}>
                      Re-optimize: {p.name} {p.categoryName ? `(${p.categoryName})` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </CardContent>
      </Card>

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

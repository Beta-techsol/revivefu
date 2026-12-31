"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  ExternalLink,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  TrendingUp,
} from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"

interface GscPeriodSummary {
  startDate: string
  endDate: string
  clicks: number
  impressions: number
  ctr: number
  position: number | null
  queries: Array<{ query: string; clicks: number; impressions: number; ctr: number; position: number }>
}

interface PerformanceApiData {
  generatedAt: string
  gsc: {
    available: boolean
    reason?: string
    siteUrl: string
    last28d: GscPeriodSummary | null
    prev28d: GscPeriodSummary | null
    last90d: GscPeriodSummary | null
  }
  ga4: {
    available: boolean
    reason?: string
    propertyId: string | null
    last28d: {
      sessions: number
      users: number
      conversions: number
      pageViews: number
      topLandingPages: Array<{ path: string; sessions: number; conversions: number }>
    } | null
    prev28d: {
      sessions: number
      users: number
      conversions: number
      pageViews: number
    } | null
  }
  summary: {
    totalTrackedProducts: number
    optimizedCount: number
    cannibalizationCount: number
    noindexCount: number
    highOpportunityCount: number
  }
  cannibalizationConflicts: Array<{
    keyword: string
    severity: "high" | "medium"
    urls: Array<{ type: "product" | "category"; id: string; name: string; url: string; seoTitle: string }>
    recommendation: string
  }>
  priorityQueue: Array<{
    productId: string
    name: string
    slug: string
    productUrl: string
    categoryName: string | null
    priorityTier: number
    priorityLabel: string
    reason: string
    seoScore: number
    gscImpressions28d: number | null
    gscClicks28d: number | null
    gscPosition28d: number | null
    gscCtr28d: number | null
    cannibalizationKeyword: string | null
  }>
  trackerRows: Array<{
    productId: string
    name: string
    slug: string
    productUrl: string
    targetKeyword: string
    seoSource: "ai" | "manual"
    seoScore: number
    robotsIndex: boolean
    inSitemap: boolean
    lastOptimizedAt: string | null
    daysSinceOptimization: number | null
    indexingStatus: "indexable" | "noindex" | "awaiting_crawl_window"
    prevPosition: number | null
    currentPosition: number | null
    positionDelta: number | null
    prevImpressions: number | null
    currentImpressions: number | null
    prevClicks: number | null
    currentClicks: number | null
    prevCtr: number | null
    currentCtr: number | null
    ctrDelta: number | null
    cannibalizationFlag: boolean
    recommendation: string
  }>
}

function formatDelta(current: number | null | undefined, prev: number | null | undefined, suffix = "") {
  if (current === null || current === undefined || prev === null || prev === undefined) return null
  const diff = Number((current - prev).toFixed(2))
  if (diff === 0) return <span className="text-xs text-gray-500">0{suffix} vs prev 28d</span>
  const positive = diff > 0
  return (
    <span className={`inline-flex items-center text-xs font-medium ${positive ? "text-emerald-700" : "text-red-600"}`}>
      {positive ? <ArrowUpRight className="w-3.5 h-3.5 mr-0.5" /> : <ArrowDownRight className="w-3.5 h-3.5 mr-0.5" />}
      {positive ? "+" : ""}
      {diff}
      {suffix} vs prev 28d
    </span>
  )
}

interface SeoPerformancePanelProps {
  onOptimizeProduct?: (productId: string) => void
  onError?: (msg: string) => void
}

export default function SeoPerformancePanel({ onOptimizeProduct, onError }: SeoPerformancePanelProps) {
  const [data, setData] = useState<PerformanceApiData | null>(null)
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [filterMode, setFilterMode] = useState<"all" | "opportunities" | "cannibalization" | "optimized">("all")

  const loadPerformance = async () => {
    setLoading(true)
    try {
      const res = await fetch("/api/admin/seo/performance", { credentials: "include", cache: "no-store" })
      const json = await res.json()
      if (!res.ok || !json.success) {
        onError?.(json.error || "Failed to load SEO performance data.")
        return
      }
      setData(json.data)
    } catch {
      onError?.("Network error loading SEO performance report.")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadPerformance()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const filteredRows = useMemo(() => {
    const rows = data?.trackerRows || []
    const q = search.trim().toLowerCase()
    return rows.filter((r) => {
      if (filterMode === "cannibalization" && !r.cannibalizationFlag) return false
      if (filterMode === "optimized" && !r.lastOptimizedAt) return false
      if (filterMode === "opportunities") {
        const hasOpp =
          r.cannibalizationFlag ||
          (r.currentImpressions !== null && r.currentImpressions >= 10 && r.currentPosition !== null && r.currentPosition >= 5 && r.currentPosition <= 30) ||
          (r.currentImpressions !== null && r.currentImpressions >= 20 && r.currentCtr !== null && r.currentCtr < 2) ||
          r.seoScore < 70
        if (!hasOpp) return false
      }
      if (!q) return true
      return (
        r.name.toLowerCase().includes(q) ||
        r.slug.toLowerCase().includes(q) ||
        r.targetKeyword.toLowerCase().includes(q) ||
        r.recommendation.toLowerCase().includes(q)
      )
    })
  }, [data?.trackerRows, search, filterMode])

  if (loading && !data) {
    return (
      <div className="py-12 flex items-center justify-center gap-2 text-sm text-gray-500">
        <Loader2 className="w-4 h-4 animate-spin text-[#C53D39]" />
        Loading Search Console, Analytics &amp; strategy insights...
      </div>
    )
  }

  if (!data) return null

  const gsc28 = data.gsc.last28d
  const gscPrev = data.gsc.prev28d
  const gsc90 = data.gsc.last90d
  const ga4Cur = data.ga4.last28d
  const ga4Prev = data.ga4.prev28d

  return (
    <div className="space-y-6">
      {/* Header & Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold font-montserrat text-gray-900">SEO Performance &amp; Priority Strategy</h2>
          <p className="text-xs text-gray-600">
            Actual Google Search Console &amp; GA4 comparisons paired with cannibalization alerts and ROI-ranked optimization priorities.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void loadPerformance()} disabled={loading}>
          <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} />
          Refresh Metrics
        </Button>
      </div>

      {/* Honest Data Availability Notices */}
      {!data.gsc.available && (
        <Alert className="bg-amber-50 border-amber-200 text-amber-950">
          <AlertTriangle className="h-4 w-4 text-amber-700" />
          <AlertTitle className="text-xs font-semibold">Live Search Console Ranking Data Unavailable</AlertTitle>
          <AlertDescription className="text-xs mt-1">
            {data.gsc.reason || "Connect Google Search Console in Integrations & Config to see real clicks, impressions, positions, and CTR changes."} No estimated ranking figures are fabricated here.
          </AlertDescription>
        </Alert>
      )}

      {!data.ga4.available && (
        <Alert className="bg-blue-50/70 border-blue-200 text-blue-950">
          <TrendingUp className="h-4 w-4 text-blue-700" />
          <AlertTitle className="text-xs font-semibold">GA4 Organic Sessions Unavailable</AlertTitle>
          <AlertDescription className="text-xs mt-1">
            {data.ga4.reason || "Connect Google Analytics 4 in Integrations & Config and configure NEXT_PUBLIC_GA_MEASUREMENT_ID on the storefront to measure organic sessions and purchase conversions."}
          </AlertDescription>
        </Alert>
      )}

      {/* Site-Wide Period Comparison Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="border-gray-200">
          <CardHeader className="pb-2">
            <CardDescription className="text-xs">Organic Clicks (Last 28d)</CardDescription>
            <CardTitle className="text-2xl font-bold tabular-nums">
              {data.gsc.available && gsc28 ? gsc28.clicks.toLocaleString() : "—"}
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0 space-y-1">
            {formatDelta(gsc28?.clicks, gscPrev?.clicks)}
            {gsc90 && <p className="text-[11px] text-gray-500">90d total: {gsc90.clicks.toLocaleString()}</p>}
          </CardContent>
        </Card>

        <Card className="border-gray-200">
          <CardHeader className="pb-2">
            <CardDescription className="text-xs">Impressions (Last 28d)</CardDescription>
            <CardTitle className="text-2xl font-bold tabular-nums">
              {data.gsc.available && gsc28 ? gsc28.impressions.toLocaleString() : "—"}
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0 space-y-1">
            {formatDelta(gsc28?.impressions, gscPrev?.impressions)}
            {gsc90 && <p className="text-[11px] text-gray-500">90d total: {gsc90.impressions.toLocaleString()}</p>}
          </CardContent>
        </Card>

        <Card className="border-gray-200">
          <CardHeader className="pb-2">
            <CardDescription className="text-xs">Avg CTR &amp; Position (28d)</CardDescription>
            <CardTitle className="text-2xl font-bold tabular-nums">
              {data.gsc.available && gsc28 ? `${gsc28.ctr}%` : "—"}
              {data.gsc.available && gsc28?.position !== null && gsc28?.position !== undefined && (
                <span className="text-sm font-medium text-gray-500 ml-2">#{gsc28.position}</span>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0 space-y-1">
            {formatDelta(gsc28?.ctr, gscPrev?.ctr, "%")}
            {gsc90 && gsc90.position !== null && (
              <p className="text-[11px] text-gray-500">90d avg pos: #{gsc90.position}</p>
            )}
          </CardContent>
        </Card>

        <Card className="border-gray-200">
          <CardHeader className="pb-2">
            <CardDescription className="text-xs">Organic Sessions (GA4 28d)</CardDescription>
            <CardTitle className="text-2xl font-bold tabular-nums">
              {data.ga4.available && ga4Cur ? ga4Cur.sessions.toLocaleString() : "—"}
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0 space-y-1">
            {formatDelta(ga4Cur?.sessions, ga4Prev?.sessions)}
            {data.ga4.available && ga4Cur && (
              <p className="text-[11px] text-gray-500">Conversions (28d): {ga4Cur.conversions}</p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Priority Optimization Queue */}
      <Card className="border-gray-200">
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-montserrat flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#C53D39]" />
            Strategic Priority Queue (Top Opportunities)
          </CardTitle>
          <CardDescription className="text-xs">
            Prioritizes striking-distance pages (pos 5–30), low-CTR pages, keyword cannibalization conflicts, and missing/duplicate metadata over random selection.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {data.priorityQueue.length === 0 ? (
            <p className="text-xs text-gray-500 py-4">No eligible products currently outside cooldown.</p>
          ) : (
            <div className="overflow-x-auto border border-gray-200 rounded-md">
              <table className="w-full text-xs text-left">
                <thead className="bg-gray-50 text-gray-600 border-b border-gray-200">
                  <tr>
                    <th className="px-3 py-2 font-medium">Product</th>
                    <th className="px-3 py-2 font-medium">Priority</th>
                    <th className="px-3 py-2 font-medium">Why Optimize Now</th>
                    <th className="px-3 py-2 font-medium">Audit</th>
                    <th className="px-3 py-2 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white">
                  {data.priorityQueue.slice(0, 10).map((item) => (
                    <tr key={item.productId}>
                      <td className="px-3 py-2">
                        <div className="font-medium text-gray-900">{item.name}</div>
                        <div className="text-[11px] text-gray-500">{item.categoryName || "Office Furniture"}</div>
                      </td>
                      <td className="px-3 py-2">
                        <Badge
                          variant="outline"
                          className={
                            item.priorityTier <= 2
                              ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                              : item.priorityTier === 3
                                ? "bg-red-50 text-red-700 border-red-200"
                                : "bg-amber-50 text-amber-800 border-amber-200"
                          }
                        >
                          {item.priorityLabel}
                        </Badge>
                      </td>
                      <td className="px-3 py-2 text-gray-600 max-w-xs">{item.reason}</td>
                      <td className="px-3 py-2 tabular-nums text-gray-700">{item.seoScore}/100</td>
                      <td className="px-3 py-2 text-right">
                        {onOptimizeProduct && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-[11px] border-[#C53D39]/40 text-[#C53D39] hover:bg-[#C53D39]/5"
                            onClick={() => onOptimizeProduct(item.productId)}
                          >
                            Optimize
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Keyword Cannibalization Conflicts */}
      {data.cannibalizationConflicts.length > 0 && (
        <Card className="border-red-200 bg-red-50/20">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-montserrat flex items-center gap-2 text-red-900">
              <AlertTriangle className="w-4 h-4 text-red-600" />
              Keyword Cannibalization Detected ({data.cannibalizationConflicts.length})
            </CardTitle>
            <CardDescription className="text-xs text-red-800/80">
              Multiple pages are competing for the exact same primary focus keyword, splitting Google ranking signals.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {data.cannibalizationConflicts.slice(0, 12).map((c) => (
              <div key={c.keyword} className="bg-white border border-red-200 rounded-md p-3 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-gray-900">Keyword: &ldquo;{c.keyword}&rdquo;</span>
                  <Badge variant="outline" className={c.severity === "high" ? "bg-red-50 text-red-700 border-red-200" : "bg-amber-50 text-amber-800 border-amber-200"}>
                    {c.severity.toUpperCase()} ({c.urls.length} pages)
                  </Badge>
                </div>
                <div className="flex flex-wrap gap-2 text-[11px]">
                  {c.urls.map((u) => (
                    <Link key={`${u.type}-${u.id}`} href={u.url} target="_blank" className="text-[#C53D39] hover:underline bg-gray-50 px-1.5 py-0.5 rounded border border-gray-200">
                      [{u.type}] {u.name}
                    </Link>
                  ))}
                </div>
                <p className="text-[11px] text-gray-600">{c.recommendation}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Per-Product SEO Performance Tracker */}
      <Card className="border-gray-200">
        <CardHeader className="pb-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base font-montserrat">Product SEO Performance Tracker</CardTitle>
              <CardDescription className="text-xs">
                Allow at least 21–28 days after optimization for Google recrawl before evaluating ranking impact.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-gray-400" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter product or keyword..."
                  className="h-8 pl-8 text-xs w-52"
                />
              </div>
              <div className="flex gap-1">
                {(["all", "opportunities", "cannibalization", "optimized"] as const).map((m) => (
                  <Button
                    key={m}
                    size="sm"
                    variant={filterMode === m ? "default" : "outline"}
                    onClick={() => setFilterMode(m)}
                    className={`h-8 text-[11px] capitalize ${filterMode === m ? "bg-[#C53D39] hover:bg-[#b0322e] text-white" : ""}`}
                  >
                    {m}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto border border-gray-200 rounded-md">
            <table className="w-full text-xs text-left">
              <thead className="bg-gray-50 text-gray-600 border-b border-gray-200">
                <tr>
                  <th className="px-3 py-2 font-medium">Product &amp; URL</th>
                  <th className="px-3 py-2 font-medium">Target Keyword</th>
                  <th className="px-3 py-2 font-medium">Pos (Prev → Cur)</th>
                  <th className="px-3 py-2 font-medium">Impr (Prev → Cur)</th>
                  <th className="px-3 py-2 font-medium">Clicks / CTR Δ</th>
                  <th className="px-3 py-2 font-medium">Last Opt / Status</th>
                  <th className="px-3 py-2 font-medium">Recommendation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 bg-white">
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-6 text-center text-gray-500">
                      No products match the current filter.
                    </td>
                  </tr>
                ) : (
                  filteredRows.slice(0, 60).map((r) => (
                    <tr key={r.productId}>
                      <td className="px-3 py-2">
                        <div className="font-medium text-gray-900">{r.name}</div>
                        <Link
                          href={r.productUrl}
                          target="_blank"
                          className="text-[11px] text-[#C53D39] hover:underline inline-flex items-center gap-0.5"
                        >
                          {r.productUrl}
                          <ExternalLink className="w-2.5 h-2.5" />
                        </Link>
                      </td>
                      <td className="px-3 py-2">
                        <div className="text-gray-800">{r.targetKeyword}</div>
                        {r.cannibalizationFlag && (
                          <span className="text-[10px] font-medium text-red-600">Cannibalized</span>
                        )}
                      </td>
                      <td className="px-3 py-2 tabular-nums text-gray-700">
                        {r.prevPosition ?? "—"} → {r.currentPosition ?? "—"}
                        {r.positionDelta !== null && (
                          <span className={`ml-1 text-[10px] font-semibold ${r.positionDelta > 0 ? "text-emerald-700" : r.positionDelta < 0 ? "text-red-600" : "text-gray-400"}`}>
                            ({r.positionDelta > 0 ? "+" : ""}
                            {r.positionDelta})
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 tabular-nums text-gray-700">
                        {r.prevImpressions ?? "—"} → {r.currentImpressions ?? "—"}
                      </td>
                      <td className="px-3 py-2 tabular-nums text-gray-700">
                        {r.prevClicks ?? "—"} → {r.currentClicks ?? "—"}
                        {r.ctrDelta !== null && (
                          <div className={`text-[10px] ${r.ctrDelta > 0 ? "text-emerald-700" : r.ctrDelta < 0 ? "text-red-600" : "text-gray-500"}`}>
                            CTR {r.ctrDelta > 0 ? "+" : ""}
                            {r.ctrDelta}%
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <div className="text-[11px] text-gray-700">
                          {r.lastOptimizedAt ? new Date(r.lastOptimizedAt).toLocaleDateString("en-PK") : "Never"}
                        </div>
                        <Badge
                          variant="outline"
                          className={
                            r.indexingStatus === "noindex"
                              ? "bg-red-50 text-red-700 border-red-200 text-[10px]"
                              : r.indexingStatus === "awaiting_crawl_window"
                                ? "bg-amber-50 text-amber-800 border-amber-200 text-[10px]"
                                : "bg-emerald-50 text-emerald-800 border-emerald-200 text-[10px]"
                          }
                        >
                          {r.indexingStatus === "noindex"
                            ? "Noindex"
                            : r.indexingStatus === "awaiting_crawl_window"
                              ? `Crawl wait (${r.daysSinceOptimization}d)`
                              : "Indexable"}
                        </Badge>
                      </td>
                      <td className="px-3 py-2 text-[11px] text-gray-600 max-w-[230px]">{r.recommendation}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

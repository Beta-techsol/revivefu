"use client"

import { useEffect, useState } from "react"
import { AlertCircle, BarChart3, Globe, Loader2, RefreshCw, Search } from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { KeywordResearchData } from "@/lib/seo/types"

interface EligibleSummary {
  productId: string
  name: string
  slug: string
  sku: string
  categoryName: string | null
  focusKeyword: string
}

interface KeywordResearchPanelProps {
  onError: (msg: string) => void
}

export default function KeywordResearchPanel({ onError }: KeywordResearchPanelProps) {
  const [products, setProducts] = useState<EligibleSummary[]>([])
  const [selectedId, setSelectedId] = useState<string>("")
  const [research, setResearch] = useState<KeywordResearchData | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  const loadResearch = async (productId?: string) => {
    setLoading(true)
    try {
      const qs = productId ? `?productId=${encodeURIComponent(productId)}` : ""
      const res = await fetch(`/api/admin/seo/research${qs}`, { credentials: "include" })
      const json = await res.json()
      if (!res.ok || !json.success) {
        onError(json.error || "Failed to load keyword research")
        return
      }
      const list: EligibleSummary[] = json.data.eligibleProducts || []
      setProducts(list)
      if (!productId && json.data.selectedProduct?.productId) {
        setSelectedId(json.data.selectedProduct.productId)
      }
      setResearch(json.data.research || null)
    } catch {
      onError("Network error loading keyword research.")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadResearch()
  }, [])

  const handleProductChange = (newId: string) => {
    setSelectedId(newId)
    loadResearch(newId)
  }

  const handleRefreshResearch = async () => {
    if (!selectedId) return
    setRefreshing(true)
    try {
      const res = await fetch("/api/admin/seo/research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ productId: selectedId, forceRefresh: true }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        onError(json.error || "Failed to refresh research signals")
        return
      }
      setResearch(json.data.research || null)
    } catch {
      onError("Network error refreshing research signals.")
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <div className="space-y-6">
      <Card className="border-gray-200 shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <CardTitle className="text-base font-montserrat flex items-center gap-2">
                <Search className="w-4 h-4 text-[#C53D39]" />
                Office Furniture Keyword &amp; Search Signal Research
              </CardTitle>
              <CardDescription>
                Combines real Google Search Console queries, GA4 organic landing metrics, and live Pakistan Google Autocomplete suggestions — zero fabricated volumes.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={selectedId} onValueChange={handleProductChange} disabled={products.length === 0}>
                <SelectTrigger className="w-[260px] h-9 text-xs bg-white">
                  <SelectValue placeholder="Select Office product" />
                </SelectTrigger>
                <SelectContent>
                  {products.map((p) => (
                    <SelectItem key={p.productId} value={p.productId}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                size="sm"
                onClick={handleRefreshResearch}
                disabled={!selectedId || refreshing}
                className="bg-[#C53D39] hover:bg-[#b0322e] text-white"
              >
                {refreshing ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <RefreshCw className="w-4 h-4 mr-1.5" />}
                Fetch Live Signals
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent>
          {loading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-sm text-gray-500">
              <Loader2 className="w-4 h-4 animate-spin text-[#C53D39]" />
              Loading cached research...
            </div>
          ) : !research ? (
            <div className="py-10 text-center space-y-3">
              <p className="text-sm text-gray-600">
                No cached research stored yet for this product. Click <strong>Fetch Live Signals</strong> to query Google Autocomplete (PK), GSC, and GA4.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Data sources & freshness */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500 pb-3 border-b border-gray-100">
                <div>
                  <strong>Sources:</strong> {research.dataSources.join(" · ")}
                </div>
                <div className="tabular-nums">
                  Cached: {new Date(research.cachedAt).toLocaleString("en-PK", { timeZone: "Asia/Karachi", dateStyle: "short", timeStyle: "short" })}
                </div>
              </div>

              {research.insufficientGscData && (
                <Alert className="bg-amber-50 border-amber-200 text-amber-900">
                  <AlertCircle className="h-4 w-4 text-amber-600" />
                  <AlertTitle className="text-xs font-semibold">Search Console Notice</AlertTitle>
                  <AlertDescription className="text-xs">
                    {research.gscData.reason ||
                      "Google Search Console returned insufficient impressions (<5) or is not connected yet. Metrics below reflect verified data only."}
                  </AlertDescription>
                </Alert>
              )}

              {/* GSC & GA4 Metrics */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="border border-gray-200 rounded-lg p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-gray-500 flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5 text-[#C53D39]" />
                      Google Search Console (Last 90 Days)
                    </h4>
                    <Badge variant="outline" className="text-[11px]">
                      {research.gscData.available ? "Connected" : "Not Connected"}
                    </Badge>
                  </div>
                  <div className="grid grid-cols-4 gap-2 text-center pt-1">
                    <div className="bg-gray-50 rounded p-2">
                      <p className="text-[11px] text-gray-500">Clicks</p>
                      <p className="text-base font-bold tabular-nums text-gray-900">{research.gscData.pageMetrics.clicks}</p>
                    </div>
                    <div className="bg-gray-50 rounded p-2">
                      <p className="text-[11px] text-gray-500">Impr.</p>
                      <p className="text-base font-bold tabular-nums text-gray-900">{research.gscData.pageMetrics.impressions}</p>
                    </div>
                    <div className="bg-gray-50 rounded p-2">
                      <p className="text-[11px] text-gray-500">CTR</p>
                      <p className="text-base font-bold tabular-nums text-gray-900">{research.gscData.pageMetrics.ctr}%</p>
                    </div>
                    <div className="bg-gray-50 rounded p-2">
                      <p className="text-[11px] text-gray-500">Avg Pos.</p>
                      <p className="text-base font-bold tabular-nums text-gray-900">
                        {research.gscData.pageMetrics.position ?? "—"}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="border border-gray-200 rounded-lg p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-gray-500 flex items-center gap-1.5">
                      <BarChart3 className="w-3.5 h-3.5 text-[#C53D39]" />
                      Google Analytics 4 Organic Search (90 Days)
                    </h4>
                    <Badge variant="outline" className="text-[11px]">
                      {research.ga4Data.available ? "Connected" : "Not Connected"}
                    </Badge>
                  </div>
                  <div className="grid grid-cols-4 gap-2 text-center pt-1">
                    <div className="bg-gray-50 rounded p-2">
                      <p className="text-[11px] text-gray-500">Sessions</p>
                      <p className="text-base font-bold tabular-nums text-gray-900">{research.ga4Data.organicSessions}</p>
                    </div>
                    <div className="bg-gray-50 rounded p-2">
                      <p className="text-[11px] text-gray-500">Users</p>
                      <p className="text-base font-bold tabular-nums text-gray-900">{research.ga4Data.organicUsers}</p>
                    </div>
                    <div className="bg-gray-50 rounded p-2">
                      <p className="text-[11px] text-gray-500">Engaged %</p>
                      <p className="text-base font-bold tabular-nums text-gray-900">
                        {research.ga4Data.engagementRate !== null ? `${research.ga4Data.engagementRate}%` : "—"}
                      </p>
                    </div>
                    <div className="bg-gray-50 rounded p-2">
                      <p className="text-[11px] text-gray-500">Conversions</p>
                      <p className="text-base font-bold tabular-nums text-gray-900">{research.ga4Data.conversions}</p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Google Autocomplete (PK) Suggestions */}
              <div className="border border-gray-200 rounded-lg p-4 space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                  Live Google Autocomplete Suggestions (Pakistan · gl=pk)
                </h4>
                {research.autocompleteSuggestions.length > 0 ? (
                  <p className="text-sm text-gray-800 leading-relaxed">
                    {research.autocompleteSuggestions.join(" · ")}
                  </p>
                ) : (
                  <p className="text-xs text-gray-500">No autocomplete phrases returned during the last check.</p>
                )}
              </div>

              {/* SERP Availability & Market Opportunity Notes */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="border border-gray-200 rounded-lg p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                      SERP Competitor Insights
                    </h4>
                    <Badge variant="outline" className="text-[11px]">
                      {research.serpStatus === "available" ? "Live SERP" : "SERP Unavailable"}
                    </Badge>
                  </div>
                  <p className="text-xs text-gray-600">{research.serpNote}</p>
                  {research.competitorInsights?.length > 0 && (
                    <ul className="text-xs text-gray-800 space-y-1 pt-1">
                      {research.competitorInsights.map((ins, i) => (
                        <li key={i}>• {ins}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="border border-gray-200 rounded-lg p-4 space-y-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                    Furniture Taxonomy &amp; Content Notes
                  </h4>
                  {research.marketOpportunityNotes?.length > 0 ? (
                    <ul className="text-xs text-gray-700 space-y-1">
                      {research.marketOpportunityNotes.map((note, i) => (
                        <li key={i}>• {note}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-gray-500">Standard catalog entity attributes loaded.</p>
                  )}
                </div>
              </div>

              {/* Actual GSC Query Table */}
              {research.gscData.topQueries.length > 0 && (
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-gray-500 mb-2">
                    Actual Search Queries for This Product URL
                  </h4>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Query</TableHead>
                        <TableHead className="text-right">Clicks</TableHead>
                        <TableHead className="text-right">Impressions</TableHead>
                        <TableHead className="text-right">CTR</TableHead>
                        <TableHead className="text-right">Position</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {research.gscData.topQueries.map((q, i) => (
                        <TableRow key={i}>
                          <TableCell className="font-medium text-xs">{q.query}</TableCell>
                          <TableCell className="text-right tabular-nums text-xs">{q.clicks}</TableCell>
                          <TableCell className="text-right tabular-nums text-xs">{q.impressions}</TableCell>
                          <TableCell className="text-right tabular-nums text-xs">{q.ctr}%</TableCell>
                          <TableCell className="text-right tabular-nums text-xs">{q.position}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}

              {research.gscData.siteOfficeQueries.length > 0 && (
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-gray-500 mb-2">
                    Site-Wide &ldquo;Office&rdquo; Queries (GSC Discovery)
                  </h4>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Query</TableHead>
                        <TableHead className="text-right">Clicks</TableHead>
                        <TableHead className="text-right">Impressions</TableHead>
                        <TableHead className="text-right">Position</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {research.gscData.siteOfficeQueries.slice(0, 12).map((q, i) => (
                        <TableRow key={i}>
                          <TableCell className="font-medium text-xs">{q.query}</TableCell>
                          <TableCell className="text-right tabular-nums text-xs">{q.clicks}</TableCell>
                          <TableCell className="text-right tabular-nums text-xs">{q.impressions}</TableCell>
                          <TableCell className="text-right tabular-nums text-xs">{q.position}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

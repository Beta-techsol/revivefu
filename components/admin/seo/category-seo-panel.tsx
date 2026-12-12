"use client"

import { useCallback, useEffect, useState } from "react"
import {
  Check,
  ExternalLink,
  FolderTree,
  Loader2,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { sanitizeSeoHtmlSafe } from "@/lib/seo/html-sanitizer"
import type {
  ActivationMode,
  CategorySeoRunRecord,
  CategorySeoSnapshot,
  SeoErrorDetails,
  SeoQualityScore,
} from "@/lib/seo/types"

type EnrichedCategory = CategorySeoSnapshot & {
  seoScore: number
  scoreBreakdown: SeoQualityScore
  hasAiDraft: boolean
  latestRun: CategorySeoRunRecord | null
}

interface CategorySeoPanelProps {
  onSuccess: (msg: string) => void
  onError: (msg: string, details?: SeoErrorDetails | null) => void
}

export default function CategorySeoPanel({ onSuccess, onError }: CategorySeoPanelProps) {
  const [loading, setLoading] = useState(true)
  const [categories, setCategories] = useState<EnrichedCategory[]>([])
  const [activeRun, setActiveRun] = useState<CategorySeoRunRecord | null>(null)
  const [runningCategoryId, setRunningCategoryId] = useState<string | null>(null)
  const [busyDecision, setBusyDecision] = useState(false)

  // Editable overrides for active review run
  const [editTitle, setEditTitle] = useState("")
  const [editMeta, setEditMeta] = useState("")
  const [editFocus, setEditFocus] = useState("")
  const [editIntro, setEditIntro] = useState("")
  const [editHtml, setEditHtml] = useState("")

  const loadOverview = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch("/api/admin/seo/categories/overview", { credentials: "include", cache: "no-store" })
      const json = await res.json()
      if (!res.ok || !json.success) {
        onError(json.error || "Failed to load Category SEO overview.", json.errorDetails || null)
        return
      }
      setCategories(json.categories || [])
      const pending = Array.isArray(json.pendingRuns) && json.pendingRuns.length > 0 ? json.pendingRuns[0] : null
      if (pending) {
        setActiveRun(pending)
        hydrateEdits(pending)
      }
    } catch {
      onError("Network error loading Category SEO overview.")
    } finally {
      setLoading(false)
    }
  }, [onError])

  useEffect(() => {
    void loadOverview()
  }, [loadOverview])

  const hydrateEdits = (run: CategorySeoRunRecord) => {
    const p = run.generatedPayload
    if (!p) return
    setEditTitle(p.seoTitle || "")
    setEditMeta(p.metaDescription || "")
    setEditFocus(p.focusKeyword || "")
    setEditIntro(p.shortIntro || "")
    setEditHtml(p.seoContentHtml || "")
  }

  const handleGenerate = async (categoryId: string) => {
    setRunningCategoryId(categoryId)
    try {
      const res = await fetch("/api/admin/seo/categories/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ categoryId }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        onError(json.error || "Failed to generate Category AI SEO.", json.errorDetails || null)
        return
      }
      setActiveRun(json.run)
      hydrateEdits(json.run)
      onSuccess(json.message || "Generated Category AI SEO draft for review.")
      await loadOverview()
    } catch {
      onError("Network error running Category AI SEO.")
    } finally {
      setRunningCategoryId(null)
    }
  }

  const handleDecision = async (action: "approve" | "reject", mode: ActivationMode = "activate_ai") => {
    if (!activeRun) return
    setBusyDecision(true)
    try {
      const endpoint =
        action === "approve" ? "/api/admin/seo/categories/approve" : "/api/admin/seo/categories/reject"
      const body =
        action === "approve"
          ? {
              runId: activeRun.id,
              activationMode: mode,
              edits: {
                seoTitle: editTitle,
                metaDescription: editMeta,
                focusKeyword: editFocus,
                shortIntro: editIntro,
                seoContentHtml: editHtml,
              },
            }
          : { runId: activeRun.id, reason: "Rejected by admin in Category SEO tab." }

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        onError(json.error || `Failed to ${action} category SEO run.`, json.errorDetails || null)
        return
      }
      onSuccess(json.message || `Category SEO ${action}d.`)
      setActiveRun(null)
      await loadOverview()
    } catch {
      onError(`Network error during category SEO ${action}.`)
    } finally {
      setBusyDecision(false)
    }
  }

  return (
    <div className="space-y-6">
      {activeRun?.generatedPayload && (
        <Card className="border-amber-200 bg-amber-50/20 shadow-sm">
          <CardHeader className="pb-3 border-b border-amber-100">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <CardTitle className="text-base font-montserrat">
                    Category AI SEO Review: {activeRun.beforeSnapshot.name}
                  </CardTitle>
                  <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 tabular-nums">
                    Score: {activeRun.scoreBefore} → {activeRun.scoreAfter}/100
                  </Badge>
                </div>
                <CardDescription className="text-xs mt-1">
                  Manual category SEO on <code className="bg-white px-1 rounded">/category/{activeRun.beforeSnapshot.slug}</code> is preserved unless you choose &ldquo;Approve &amp; Activate AI SEO&rdquo;.
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void handleDecision("reject")}
                  disabled={busyDecision}
                  className="text-red-600 border-red-200 hover:bg-red-50"
                >
                  <X className="w-4 h-4 mr-1" />
                  Reject
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void handleDecision("approve", "save_ai_only")}
                  disabled={busyDecision}
                >
                  Save AI Draft Only
                </Button>
                <Button
                  size="sm"
                  onClick={() => void handleDecision("approve", "activate_ai")}
                  disabled={busyDecision}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white"
                >
                  {busyDecision ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Check className="w-4 h-4 mr-1" />}
                  Approve &amp; Activate AI SEO
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-4 space-y-4 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label className="text-xs font-semibold">AI SEO Title ({editTitle.length} chars)</Label>
                <Input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} className="mt-1 bg-white" />
              </div>
              <div>
                <Label className="text-xs font-semibold">Focus Keyword</Label>
                <Input value={editFocus} onChange={(e) => setEditFocus(e.target.value)} className="mt-1 bg-white" />
              </div>
            </div>

            <div>
              <Label className="text-xs font-semibold">AI Meta Description ({editMeta.length} chars)</Label>
              <Textarea
                value={editMeta}
                onChange={(e) => setEditMeta(e.target.value)}
                rows={2}
                className="mt-1 bg-white"
              />
            </div>

            <div>
              <Label className="text-xs font-semibold">Category Short Intro</Label>
              <Textarea
                value={editIntro}
                onChange={(e) => setEditIntro(e.target.value)}
                rows={2}
                className="mt-1 bg-white"
              />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div>
                <Label className="text-xs font-semibold">Buying Guide HTML (Editable)</Label>
                <Textarea
                  value={editHtml}
                  onChange={(e) => setEditHtml(e.target.value)}
                  rows={8}
                  className="mt-1 bg-white font-mono text-xs"
                />
              </div>
              <div>
                <Label className="text-xs font-semibold">Rendered Preview</Label>
                <div
                  className="mt-1 p-3 rounded-md border border-gray-200 bg-white max-h-[210px] overflow-y-auto prose prose-sm max-w-none"
                  dangerouslySetInnerHTML={{ __html: sanitizeSeoHtmlSafe(editHtml) }}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-amber-100">
              <div>
                <p className="font-semibold text-gray-700 mb-1">
                  Generated FAQs ({activeRun.generatedPayload.faqs.length})
                </p>
                <ul className="space-y-1 text-gray-600">
                  {activeRun.generatedPayload.faqs.map((f, i) => (
                    <li key={i}>
                      <strong>Q:</strong> {f.question}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="font-semibold text-gray-700 mb-1">
                  Verified Internal Links ({activeRun.generatedPayload.internalLinks.length})
                </p>
                <ul className="space-y-1 text-gray-600 font-mono text-[11px]">
                  {activeRun.generatedPayload.internalLinks.map((lnk, i) => (
                    <li key={i}>
                      {lnk.targetUrl} — &ldquo;{lnk.anchorText}&rdquo;
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      <Card className="border-gray-200 shadow-sm">
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <div>
            <CardTitle className="text-base font-montserrat flex items-center gap-2">
              <FolderTree className="w-4 h-4 text-[#C53D39]" />
              Category-Level SEO Management &amp; AI Optimization
            </CardTitle>
            <CardDescription className="text-xs mt-1">
              Optimize category pages (`/category/[slug]`) with buying guides, FAQs, OG/Twitter tags, and CollectionPage schema while keeping Manual SEO safe.
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={() => void loadOverview()} disabled={loading}>
            <RefreshCw className={`w-4 h-4 mr-1.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </CardHeader>

        <CardContent>
          {loading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-sm text-gray-500">
              <Loader2 className="w-4 h-4 animate-spin text-[#C53D39]" />
              Loading category SEO scores...
            </div>
          ) : categories.length === 0 ? (
            <p className="text-sm text-gray-500 py-8 text-center">No active categories found.</p>
          ) : (
            <div className="divide-y divide-gray-100 border border-gray-200 rounded-lg overflow-hidden">
              {categories.map((cat) => {
                const isRunningThis = runningCategoryId === cat.categoryId
                const pendingLatest = cat.latestRun?.status === "awaiting_approval" ? cat.latestRun : null
                return (
                  <div
                    key={cat.categoryId}
                    className="p-4 bg-white flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-gray-50/50"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-sm text-gray-900">{cat.name}</span>
                        <Badge
                          variant="outline"
                          className={`text-[11px] ${
                            cat.seoScore >= 75
                              ? "border-emerald-300 text-emerald-700 bg-emerald-50"
                              : cat.seoScore >= 50
                                ? "border-amber-300 text-amber-700 bg-amber-50"
                                : "border-red-300 text-red-700 bg-red-50"
                          }`}
                        >
                          {cat.seoScore}/100
                        </Badge>
                        <Badge variant="outline" className="text-[11px] uppercase">
                          Source: {cat.seoSource}
                        </Badge>
                        {cat.hasAiDraft && (
                          <Badge className="bg-amber-100 text-amber-900 border-amber-200 text-[10px]">
                            AI Stored
                          </Badge>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-xs text-gray-500">
                        <a
                          href={`/category/${cat.slug}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[#C53D39] hover:underline inline-flex items-center gap-1 font-mono"
                        >
                          /category/{cat.slug}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                        <span>· {cat.productCount} products</span>
                        <span>· FAQs: {cat.faqs.length}</span>
                        <span>· Guide: {cat.seoContentHtml ? "Yes" : "None"}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {pendingLatest && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setActiveRun(pendingLatest)
                            hydrateEdits(pendingLatest)
                          }}
                          className="text-xs border-amber-300 text-amber-900 bg-amber-50"
                        >
                          Review Pending Draft
                        </Button>
                      )}
                      <Button
                        size="sm"
                        onClick={() => void handleGenerate(cat.categoryId)}
                        disabled={runningCategoryId !== null}
                        className="bg-[#C53D39] hover:bg-[#b0322e] text-white text-xs"
                      >
                        {isRunningThis ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                            Generating...
                          </>
                        ) : (
                          <>
                            <Sparkles className="w-3.5 h-3.5 mr-1.5" />
                            Generate AI SEO
                          </>
                        )}
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

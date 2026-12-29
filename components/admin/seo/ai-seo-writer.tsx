"use client"

import React, { useMemo, useState } from "react"
import {
  AlertCircle,
  ArrowRight,
  Bot,
  CheckCircle2,
  Clock,
  FileText,
  History,
  Image as ImageIcon,
  Link2,
  Loader2,
  MessageSquare,
  Package,
  Pause,
  Play,
  RefreshCw,
  Save,
  Sparkles,
  Tag,
} from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type {
  DailyRunRecord,
  GeneratedSeoPayload,
  RunProgressState,
  SeoStreamMessage,
} from "@/lib/seo/types"

export interface NextCandidateCardData {
  productId: string
  name: string
  slug: string
  sku?: string | null
  imageUrl?: string | null
  price?: number
  material?: string | null
  color?: string | null
  dimensions?: unknown
  categoryName: string | null
  reason: string
  currentScore: number
  lastOptimizedAt?: string | null
  seoStatus?: string
  seoSource?: string
  descriptionPreview?: string
}

interface AiSeoWriterProps {
  todayDate: string
  timezone: string
  geminiModel: string
  alreadyCompletedToday: boolean
  todayRun: DailyRunRecord | null
  nextCandidate: NextCandidateCardData | null
  eligibleProducts: Array<{ productId: string; name: string; categoryName: string | null }>
  liveProgress: RunProgressState | null
  liveStreamLog: SeoStreamMessage[]
  livePartialPayload: Partial<GeneratedSeoPayload> | null
  streamingField: string | null
  streamCharsReceived: number
  running: boolean
  paused: boolean
  busyAction: "approve" | "reject" | "regenerate" | null
  onStartTodaySeo: (reoptimizeProductId?: string | null, retryRunId?: string | null) => void
  onPause: () => void
  onRegenerate: () => void
  onSaveSeo: () => void
  onOpenReviewTab: () => void
  onOpenHistoryTab: () => void
}

function formatFieldLabel(field: string | null): string {
  if (!field) return "SEO content"
  const map: Record<string, string> = {
    seoTitle: "SEO title",
    metaDescription: "meta description",
    focusKeyword: "focus keyword",
    secondaryKeywords: "secondary keywords",
    longTailKeywords: "long-tail keywords",
    semanticKeywords: "semantic keywords",
    suggestedSlug: "URL slug",
    shortDescription: "short description",
    descriptionHtml: "full product description",
    features: "product features",
    benefits: "buyer benefits",
    faqs: "customer FAQs",
    imageAltTexts: "image alt texts",
    internalLinks: "internal links",
    ogTitle: "Open Graph tags",
    ogDescription: "Open Graph tags",
    twitterTitle: "Twitter tags",
    twitterDescription: "Twitter tags",
    editorialNotes: "editorial notes",
  }
  return map[field] || field.replace(/([A-Z])/g, " $1").toLowerCase()
}

function formatDimensions(dim: unknown): string | null {
  if (!dim) return null
  if (typeof dim === "string") return dim.trim() || null
  if (typeof dim === "object") {
    const entries = Object.entries(dim as Record<string, unknown>).filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== "")
    if (entries.length === 0) return null
    return entries.map(([k, v]) => `${k}: ${String(v)}`).join(" × ")
  }
  return null
}

/**
 * Safely renders simple semantic HTML (h2, h3, p, ul, ol, li, strong, em, br)
 * into React nodes without dangerouslySetInnerHTML so incomplete streaming tags
 * and untrusted markup can never corrupt or inject into the admin DOM.
 */
function SafeSeoHtmlPreview({ html }: { html: string }) {
  const blocks = useMemo(() => {
    const cleaned = html
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<iframe[\s\S]*?<\/iframe>/gi, "")

    const items: Array<{ type: "h2" | "h3" | "p" | "ul"; text?: string; list?: string[] }> = []
    const tokenRegex = /<(h2|h3|p|li)(?:\s[^>]*)?>([\s\S]*?)(?:<\/\1>|$)/gi
    let match: RegExpExecArray | null
    let pendingList: string[] = []

    const flushList = () => {
      if (pendingList.length > 0) {
        items.push({ type: "ul", list: pendingList })
        pendingList = []
      }
    }

    const stripTags = (s: string) =>
      s
        .replace(/<br\s*\/?>/gi, " ")
        .replace(/<[^>]+>/g, "")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, " ")
        .trim()

    while ((match = tokenRegex.exec(cleaned)) !== null) {
      const tag = match[1].toLowerCase()
      const text = stripTags(match[2])
      if (!text) continue
      if (tag === "li") {
        pendingList.push(text)
      } else {
        flushList()
        items.push({ type: tag as "h2" | "h3" | "p", text })
      }
    }
    flushList()

    if (items.length === 0) {
      const plain = stripTags(cleaned)
      if (plain) items.push({ type: "p", text: plain })
    }
    return items
  }, [html])

  return (
    <div className="space-y-3 text-sm leading-relaxed text-gray-700">
      {blocks.map((block, idx) => {
        if (block.type === "h2") {
          return (
            <h3 key={idx} className="text-base font-semibold text-gray-900 pt-2 first:pt-0">
              {block.text}
            </h3>
          )
        }
        if (block.type === "h3") {
          return (
            <h4 key={idx} className="text-sm font-semibold text-gray-800 pt-1">
              {block.text}
            </h4>
          )
        }
        if (block.type === "ul" && block.list) {
          return (
            <ul key={idx} className="list-disc pl-5 space-y-1 text-gray-700">
              {block.list.map((li, i) => (
                <li key={i}>{li}</li>
              ))}
            </ul>
          )
        }
        return <p key={idx}>{block.text}</p>
      })}
    </div>
  )
}

export default function AiSeoWriter({
  todayDate,
  timezone,
  geminiModel,
  alreadyCompletedToday,
  todayRun,
  nextCandidate,
  eligibleProducts,
  liveProgress,
  liveStreamLog,
  livePartialPayload,
  streamingField,
  streamCharsReceived,
  running,
  paused,
  busyAction,
  onStartTodaySeo,
  onPause,
  onRegenerate,
  onSaveSeo,
  onOpenReviewTab,
  onOpenHistoryTab,
}: AiSeoWriterProps) {
  const [selectedOverrideId, setSelectedOverrideId] = useState<string>("auto")

  const isAwaitingApproval = todayRun?.status === "awaiting_approval"
  const isFailed = !running && (todayRun?.status === "failed" || liveProgress?.overallStatus === "failed")
  const activePayload: Partial<GeneratedSeoPayload> | null =
    livePartialPayload && Object.keys(livePartialPayload).length > 0
      ? livePartialPayload
      : todayRun?.generatedPayload || liveProgress?.partialPayload || null

  const messages: SeoStreamMessage[] =
    liveStreamLog.length > 0 ? liveStreamLog : liveProgress?.streamLog || todayRun?.progressState?.streamLog || []

  // Show the actual active product for today's run if one exists, otherwise the auto-selected next candidate.
  const displayProduct = todayRun?.beforeSnapshot?.productId
    ? {
        name: todayRun.beforeSnapshot.name,
        slug: todayRun.beforeSnapshot.slug,
        sku: todayRun.beforeSnapshot.sku || null,
        imageUrl: todayRun.beforeSnapshot.images?.[0] || null,
        price: todayRun.beforeSnapshot.price,
        categoryName: todayRun.beforeSnapshot.categoryName,
        currentScore: todayRun.scoreBefore || nextCandidate?.currentScore || 0,
        lastOptimizedAt: nextCandidate?.productId === todayRun.productId ? nextCandidate?.lastOptimizedAt || null : null,
        seoStatus: alreadyCompletedToday
          ? "Approved Today"
          : isAwaitingApproval
            ? "Draft Ready"
            : running
              ? "Writing SEO..."
              : isFailed
                ? "Retry Needed"
                : nextCandidate?.seoStatus || "Needs Optimization",
        reason: todayRun.selectionReason || nextCandidate?.reason || "Selected automatically for today's PKT slot.",
        material: todayRun.beforeSnapshot.material,
        color: todayRun.beforeSnapshot.color,
        dimensions: todayRun.beforeSnapshot.dimensions,
      }
    : nextCandidate
      ? {
          name: nextCandidate.name,
          slug: nextCandidate.slug,
          sku: nextCandidate.sku || null,
          imageUrl: nextCandidate.imageUrl || null,
          price: nextCandidate.price,
          categoryName: nextCandidate.categoryName,
          currentScore: nextCandidate.currentScore,
          lastOptimizedAt: nextCandidate.lastOptimizedAt || null,
          seoStatus: nextCandidate.seoStatus || "Needs Optimization",
          reason: nextCandidate.reason,
          material: nextCandidate.material,
          color: nextCandidate.color,
          dimensions: nextCandidate.dimensions,
        }
      : null

  const canStart = !alreadyCompletedToday && !isAwaitingApproval && !running
  const activeModelName = liveProgress?.telemetry?.geminiModel || todayRun?.aiModel || geminiModel
  const dimText = formatDimensions(displayProduct?.dimensions)
  const retryTargetId = todayRun?.status === "failed" ? todayRun.id : liveProgress?.runId || null
  const contentPreserved = Boolean(
    todayRun?.generatedContentPreserved ||
      todayRun?.generatedPayload ||
      todayRun?.stageCheckpoint?.geminiStage?.payload ||
      liveProgress?.generatedContentPreserved,
  )
  const retryButtonLabel =
    todayRun?.progressState?.nextActionLabel ||
    liveProgress?.nextActionLabel ||
    (contentPreserved ? "Retry Preview Preparation (0 AI Calls)" : "Resume From Checkpoint")
  const fallbackReason =
    liveProgress?.telemetry?.geminiFallbackReason ||
    todayRun?.progressState?.telemetry?.geminiFallbackReason ||
    null
  const hasAnyContent = Boolean(
    activePayload &&
      (activePayload.seoTitle ||
        activePayload.metaDescription ||
        activePayload.focusKeyword ||
        activePayload.shortDescription ||
        activePayload.descriptionHtml ||
        (activePayload.faqs && activePayload.faqs.length > 0)),
  )

  return (
    <div className="space-y-4">
      {/* Main Conversational AI SEO Writer Shell */}
      <Card className="border-gray-200 shadow-sm overflow-hidden">
        <div className="h-1 bg-gradient-to-r from-[#C53D39] to-[#F1BA69]" />

        {/* Header: Today's AI SEO Writer + Actions */}
        <CardHeader className="pb-4 border-b border-gray-100 bg-white">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#C53D39] to-[#e07a3d] text-white flex items-center justify-center shrink-0 shadow-sm">
                <Bot className="w-5 h-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-bold font-montserrat text-gray-900">Today&apos;s AI SEO Writer</h2>
                  <Badge variant="outline" className="text-[11px] font-medium border-gray-200 text-gray-600">
                    {todayDate} · {timezone}
                  </Badge>
                  <Badge variant="outline" className="text-[11px] font-medium border-gray-200 text-gray-600">
                    {activeModelName}
                  </Badge>
                </div>
                <p className="text-sm text-gray-600 mt-0.5">
                  Automatically selects one Office Furniture product daily, writes grounded Pakistan-market SEO live, and waits for your approval before saving.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {running ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={onPause}
                  className="border-amber-300 text-amber-900 hover:bg-amber-50"
                >
                  <Pause className="w-4 h-4 mr-1.5" />
                  Pause
                </Button>
              ) : isAwaitingApproval ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={onRegenerate}
                    disabled={busyAction !== null}
                    className="border-gray-200"
                  >
                    {busyAction === "regenerate" ? (
                      <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-4 h-4 mr-1.5" />
                    )}
                    Regenerate Content
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={onOpenReviewTab}
                    className="border-gray-200"
                  >
                    View Generated Content
                  </Button>
                  <Button
                    type="button"
                    onClick={onSaveSeo}
                    disabled={busyAction !== null}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                  >
                    {busyAction === "approve" ? (
                      <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                    ) : (
                      <Save className="w-4 h-4 mr-1.5" />
                    )}
                    Save SEO
                  </Button>
                </>
              ) : isFailed ? (
                <Button
                  type="button"
                  onClick={() => onStartTodaySeo(selectedOverrideId === "auto" ? null : selectedOverrideId, retryTargetId)}
                  className="bg-gradient-to-r from-[#C53D39] to-[#d95b38] hover:opacity-95 text-white font-semibold shadow-sm"
                >
                  <RefreshCw className="w-4 h-4 mr-1.5" />
                  {retryButtonLabel}
                </Button>
              ) : alreadyCompletedToday ? (
                <Button
                  type="button"
                  onClick={onOpenReviewTab}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                >
                  View Today&apos;s Result
                  <ArrowRight className="w-4 h-4 ml-1.5" />
                </Button>
              ) : (
                <Button
                  type="button"
                  onClick={() => onStartTodaySeo(selectedOverrideId === "auto" ? null : selectedOverrideId, null)}
                  disabled={!canStart}
                  className="bg-gradient-to-r from-[#C53D39] to-[#d95b38] hover:opacity-95 text-white font-semibold px-5 shadow-sm"
                >
                  <Play className="w-4 h-4 mr-1.5 fill-current" />
                  Start Today&apos;s SEO
                </Button>
              )}

              <Button type="button" variant="ghost" size="sm" onClick={onOpenHistoryTab} className="text-gray-600">
                <History className="w-4 h-4 mr-1.5" />
                View Previous History
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-5 space-y-5 bg-gray-50/40">
          {/* Selected Product Card (Prominent at Top of Writer) */}
          {displayProduct ? (
            <div className="bg-white border border-gray-200 rounded-xl p-4 flex flex-col md:flex-row gap-4 items-start shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <div className="w-20 h-20 rounded-lg border border-gray-200 bg-gray-50 overflow-hidden shrink-0 flex items-center justify-center">
                {displayProduct.imageUrl ? (
                  <img
                    src={displayProduct.imageUrl}
                    alt={displayProduct.name}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Package className="w-7 h-7 text-gray-300" />
                )}
              </div>

              <div className="flex-1 min-w-0 space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#C53D39]">
                      Today&apos;s Selected Product
                    </p>
                    <h3 className="text-base font-bold text-gray-900 truncate">{displayProduct.name}</h3>
                    <p className="text-xs text-gray-500 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span>{displayProduct.categoryName || "Office Furniture"}</span>
                      {displayProduct.sku && (
                        <>
                          <span>·</span>
                          <span className="font-mono text-gray-700">SKU: {displayProduct.sku}</span>
                        </>
                      )}
                      {typeof displayProduct.price === "number" && displayProduct.price > 0 && (
                        <>
                          <span>·</span>
                          <span className="tabular-nums">PKR {displayProduct.price.toLocaleString("en-PK")}</span>
                        </>
                      )}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Badge
                      className={
                        alreadyCompletedToday
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-50"
                          : isAwaitingApproval
                            ? "bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-50"
                            : running
                              ? "bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-50"
                              : isFailed
                                ? "bg-red-50 text-red-700 border-red-200 hover:bg-red-50"
                                : "bg-gray-100 text-gray-700 border-gray-200 hover:bg-gray-100"
                      }
                      variant="outline"
                    >
                      {running && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}
                      {displayProduct.seoStatus}
                    </Badge>
                    <Badge variant="outline" className="tabular-nums border-gray-200 text-gray-700">
                      SEO Score: {displayProduct.currentScore}/100
                      {todayRun && todayRun.scoreAfter > 0 && (
                        <span className="text-emerald-700 font-semibold ml-1">→ {todayRun.scoreAfter}</span>
                      )}
                    </Badge>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600 pt-1">
                  <span>
                    <strong className="font-medium text-gray-800">Selection:</strong> {displayProduct.reason}
                  </span>
                  <span>
                    <strong className="font-medium text-gray-800">Last optimized:</strong>{" "}
                    {displayProduct.lastOptimizedAt
                      ? new Date(displayProduct.lastOptimizedAt).toLocaleDateString("en-PK", {
                          timeZone: "Asia/Karachi",
                          dateStyle: "medium",
                        })
                      : "Never"}
                  </span>
                  {displayProduct.material && (
                    <span>
                      <strong className="font-medium text-gray-800">Material:</strong> {displayProduct.material}
                    </span>
                  )}
                  {dimText && (
                    <span>
                      <strong className="font-medium text-gray-800">Size:</strong> {dimText}
                    </span>
                  )}
                </div>

                {canStart && eligibleProducts.length > 0 && (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-2 border-t border-gray-100">
                    <span className="text-xs text-gray-500 shrink-0">Override product:</span>
                    <Select value={selectedOverrideId} onValueChange={setSelectedOverrideId}>
                      <SelectTrigger className="w-full sm:w-[340px] h-8 text-xs bg-white">
                        <SelectValue placeholder="Auto-select highest priority product" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="auto">Auto-select highest priority (Recommended)</SelectItem>
                        {eligibleProducts.map((p) => (
                          <SelectItem key={p.productId} value={p.productId}>
                            {p.name} {p.categoryName ? `(${p.categoryName})` : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <Alert className="bg-white border-gray-200">
              <Package className="h-4 w-4 text-gray-500" />
              <AlertTitle>No Eligible Products Queued</AlertTitle>
              <AlertDescription className="text-gray-600">
                All active Office Furniture products are currently up to date. Adjust target categories in Integrations &amp; Config if needed.
              </AlertDescription>
            </Alert>
          )}

          {/* Status Banners */}
          {paused && !running && (
            <Alert className="bg-amber-50 border-amber-200 text-amber-900">
              <Pause className="h-4 w-4 text-amber-700" />
              <AlertTitle>Generation Paused</AlertTitle>
              <AlertDescription className="text-amber-800">
                Streaming was stopped at your request. Today&apos;s optimization slot was not consumed — click{" "}
                <strong>Start Today&apos;s SEO</strong> or <strong>Retry Failed Stage</strong> whenever you&apos;re ready.
              </AlertDescription>
            </Alert>
          )}

          {alreadyCompletedToday && (
            <Alert className="bg-emerald-50 border-emerald-200 text-emerald-900">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              <AlertTitle>Today&apos;s SEO Optimization Approved &amp; Saved</AlertTitle>
              <AlertDescription className="text-emerald-800">
                {todayRun?.beforeSnapshot?.name
                  ? `Completed for "${todayRun.beforeSnapshot.name}" (${todayRun.scoreBefore} → ${todayRun.scoreAfter}/100). The next daily slot opens at midnight PKT.`
                  : "One product has been optimized for today's Pakistan calendar date."}
              </AlertDescription>
            </Alert>
          )}

          {isAwaitingApproval && (
            <Alert className="bg-amber-50 border-amber-200 text-amber-900">
              <Clock className="h-4 w-4 text-amber-600" />
              <AlertTitle>Draft Ready for Review — Manual SEO Preserved Until You Save</AlertTitle>
              <AlertDescription className="text-amber-800">
                Review the written content below. Click <strong>Save SEO</strong> to approve, or{" "}
                <strong>View Generated Content</strong> to edit individual fields before saving.
              </AlertDescription>
            </Alert>
          )}

          {isFailed && !paused && (
            <Alert variant={contentPreserved ? "default" : "destructive"} className={contentPreserved ? "bg-amber-50 border-amber-300 text-amber-950" : undefined}>
              <AlertCircle className={`h-4 w-4 ${contentPreserved ? "text-amber-700" : ""}`} />
              <AlertTitle>
                {contentPreserved
                  ? "AI Content Preserved — Ready to Finish Preview (0 Extra AI Calls)"
                  : "Generation Stopped — Safe to Resume"}
              </AlertTitle>
              <AlertDescription className="space-y-1">
                <p>
                  {todayRun?.errorMessage || liveProgress?.errorMessage || "An error occurred before finishing."}{" "}
                  Today&apos;s optimization slot was NOT consumed.
                </p>
                {fallbackReason && (
                  <p className="text-xs opacity-90">
                    <strong>Fallback note:</strong> {fallbackReason}
                  </p>
                )}
              </AlertDescription>
            </Alert>
          )}

          {/* Conversational Stream Feed (Real Backend Messages Only) */}
          {messages.length > 0 && (
            <div className="bg-white border border-gray-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between text-xs text-gray-500 pb-2 border-b border-gray-100">
                <span className="font-semibold text-gray-700 flex items-center gap-1.5">
                  <MessageSquare className="w-3.5 h-3.5 text-[#C53D39]" />
                  Live Writer Updates
                </span>
                {running && (
                  <span className="flex items-center gap-1.5 text-blue-700 font-medium">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Writing {formatFieldLabel(streamingField)}
                    {streamCharsReceived > 0 ? ` · ${streamCharsReceived.toLocaleString()} chars` : ""}
                  </span>
                )}
              </div>

              <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                {messages.map((m) => (
                  <div key={m.id} className="flex items-start gap-2.5 text-sm">
                    <div className="w-6 h-6 rounded-full bg-gray-100 border border-gray-200 flex items-center justify-center shrink-0 mt-0.5">
                      <Sparkles className="w-3 h-3 text-[#C53D39]" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-gray-800 leading-snug">{m.message}</p>
                      <p className="text-[11px] text-gray-400 mt-0.5">
                        {new Date(m.timestamp).toLocaleTimeString("en-PK", {
                          timeZone: "Asia/Karachi",
                          hour: "2-digit",
                          minute: "2-digit",
                          second: "2-digit",
                        })}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Progressive Live Content Preview */}
          {hasAnyContent && activePayload && (
            <div className="bg-white border border-gray-200 rounded-xl divide-y divide-gray-100 overflow-hidden">
              <div className="px-5 py-3 bg-gray-50 flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-gray-900 flex items-center gap-2">
                  <FileText className="w-4 h-4 text-[#C53D39]" />
                  Generated SEO Content
                  {running && (
                    <span className="text-xs font-normal text-blue-700 animate-pulse">
                      (streaming live...)
                    </span>
                  )}
                </span>
                {activePayload.suggestedSlug && (
                  <span className="text-xs font-mono text-gray-500">
                    /product/{activePayload.suggestedSlug}
                  </span>
                )}
              </div>

              {/* Meta Title & Meta Description */}
              <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase tracking-wider text-gray-500">SEO Title</span>
                    {activePayload.seoTitle && (
                      <span className="text-[11px] tabular-nums text-gray-500">
                        {activePayload.seoTitle.length} / 60 chars
                      </span>
                    )}
                  </div>
                  <p className="text-sm font-semibold text-blue-800 leading-snug">
                    {activePayload.seoTitle || "Drafting SEO title..."}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase tracking-wider text-gray-500">Focus Keyword</span>
                    {activePayload.searchIntent && (
                      <span className="text-[11px] text-gray-500 capitalize">{activePayload.searchIntent}</span>
                    )}
                  </div>
                  <p className="text-sm font-medium text-gray-900">
                    {activePayload.focusKeyword || "Identifying focus keyword..."}
                  </p>
                </div>

                <div className="lg:col-span-2 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase tracking-wider text-gray-500">Meta Description</span>
                    {activePayload.metaDescription && (
                      <span className="text-[11px] tabular-nums text-gray-500">
                        {activePayload.metaDescription.length} / 160 chars
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-gray-700 leading-relaxed">
                    {activePayload.metaDescription || "Writing meta description..."}
                  </p>
                </div>
              </div>

              {/* Keyword Clusters */}
              {((activePayload.secondaryKeywords?.length || 0) > 0 ||
                (activePayload.longTailKeywords?.length || 0) > 0 ||
                (activePayload.semanticKeywords?.length || 0) > 0) && (
                <div className="p-5 grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-gray-500 mb-2 flex items-center gap-1">
                      <Tag className="w-3 h-3" /> Secondary Keywords
                    </p>
                    <p className="text-xs text-gray-700 leading-relaxed">
                      {(activePayload.secondaryKeywords || []).join(" · ") || "—"}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-gray-500 mb-2">
                      Long-Tail Queries
                    </p>
                    <ul className="text-xs text-gray-700 space-y-1">
                      {(activePayload.longTailKeywords || []).slice(0, 6).map((k, i) => (
                        <li key={i}>• {k}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-gray-500 mb-2">
                      Semantic Terms
                    </p>
                    <p className="text-xs text-gray-700 leading-relaxed">
                      {(activePayload.semanticKeywords || []).join(" · ") || "—"}
                    </p>
                  </div>
                </div>
              )}

              {/* Short Description & Full Description HTML */}
              {(activePayload.shortDescription || activePayload.descriptionHtml) && (
                <div className="p-5 space-y-4">
                  {activePayload.shortDescription && (
                    <div className="space-y-1">
                      <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">Short Description</p>
                      <p className="text-sm text-gray-800 leading-relaxed">{activePayload.shortDescription}</p>
                    </div>
                  )}

                  {activePayload.descriptionHtml && (
                    <div className="space-y-2 pt-3 border-t border-gray-100">
                      <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                        Full Optimized Product Description
                      </p>
                      <div className="rounded-lg bg-gray-50/70 border border-gray-100 p-4">
                        <SafeSeoHtmlPreview html={activePayload.descriptionHtml} />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Features & Benefits */}
              {((activePayload.features?.length || 0) > 0 || (activePayload.benefits?.length || 0) > 0) && (
                <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-5">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-gray-500 mb-2">Key Features</p>
                    <ul className="list-disc pl-5 text-sm text-gray-700 space-y-1">
                      {(activePayload.features || []).map((f, i) => (
                        <li key={i}>{f}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-gray-500 mb-2">Buyer Benefits</p>
                    <ul className="list-disc pl-5 text-sm text-gray-700 space-y-1">
                      {(activePayload.benefits || []).map((b, i) => (
                        <li key={i}>{b}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}

              {/* FAQs */}
              {activePayload.faqs && activePayload.faqs.length > 0 && (
                <div className="p-5 space-y-3">
                  <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                    Generated FAQs ({activePayload.faqs.length})
                  </p>
                  <div className="space-y-2.5">
                    {activePayload.faqs.map((faq, i) => (
                      <div key={i} className="rounded-lg border border-gray-100 bg-gray-50/60 p-3">
                        <p className="text-sm font-semibold text-gray-900">{faq.question}</p>
                        <p className="text-sm text-gray-700 mt-1">{faq.answer}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Image SEO & Verified Internal Links */}
              {((activePayload.imageAltTexts?.length || 0) > 0 || (activePayload.internalLinks?.length || 0) > 0) && (
                <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-5">
                  {activePayload.imageAltTexts && activePayload.imageAltTexts.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wider text-gray-500 flex items-center gap-1.5">
                        <ImageIcon className="w-3.5 h-3.5" /> Image Alt Texts ({activePayload.imageAltTexts.length})
                      </p>
                      <div className="space-y-2">
                        {activePayload.imageAltTexts.map((img, i) => (
                          <div key={i} className="text-xs border border-gray-100 rounded-md p-2.5 bg-gray-50/50">
                            <p className="font-medium text-gray-800">{img.altText}</p>
                            {img.title && <p className="text-gray-500 mt-0.5">Title: {img.title}</p>}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {activePayload.internalLinks && activePayload.internalLinks.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wider text-gray-500 flex items-center gap-1.5">
                        <Link2 className="w-3.5 h-3.5" /> Verified Internal Links ({activePayload.internalLinks.length})
                      </p>
                      <div className="space-y-2">
                        {activePayload.internalLinks.map((lnk, i) => (
                          <div key={i} className="text-xs border border-gray-100 rounded-md p-2.5 bg-gray-50/50">
                            <p className="font-medium text-gray-900">
                              {lnk.anchorText}{" "}
                              <span className="font-mono text-gray-500 font-normal">→ {lnk.targetUrl}</span>
                            </p>
                            {lnk.relevanceReason && <p className="text-gray-500 mt-0.5">{lnk.relevanceReason}</p>}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Social Preview & Editorial Notes */}
              {(activePayload.ogTitle || activePayload.editorialNotes) && (
                <div className="p-5 bg-gray-50/50 grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                  {activePayload.ogTitle && (
                    <div className="space-y-1">
                      <p className="font-semibold uppercase tracking-wider text-gray-500">Open Graph &amp; Twitter</p>
                      <p className="text-gray-800 font-medium">{activePayload.ogTitle}</p>
                      <p className="text-gray-600">{activePayload.ogDescription}</p>
                    </div>
                  )}
                  {activePayload.editorialNotes && (
                    <div className="space-y-1">
                      <p className="font-semibold uppercase tracking-wider text-gray-500">Editorial Notes</p>
                      <p className="text-gray-700 leading-relaxed">{activePayload.editorialNotes}</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Idle Prompt State */}
          {!running && !hasAnyContent && messages.length === 0 && displayProduct && (
            <div className="bg-white border border-dashed border-gray-200 rounded-xl p-6 text-center space-y-2">
              <p className="text-sm font-medium text-gray-800">
                Ready to write Pakistan-market SEO content for <strong>{displayProduct.name}</strong>
              </p>
              <p className="text-xs text-gray-500 max-w-xl mx-auto">
                Click <strong>Start Today&apos;s SEO</strong> to stream the SEO title, meta description, keywords, short description, full HTML product copy, features, benefits, FAQs, image alt texts, and verified internal links directly in real time.
              </p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

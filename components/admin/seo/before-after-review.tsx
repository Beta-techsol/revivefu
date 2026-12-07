"use client"

import { useEffect, useState } from "react"
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Edit3,
  ExternalLink,
  Link2,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { sanitizeSeoHtmlSafe } from "@/lib/seo/html-sanitizer"
import type { ActivationMode, DailyRunRecord, SeoImageAltText, SeoQualityScore } from "@/lib/seo/types"

interface BeforeAfterReviewProps {
  run: DailyRunRecord | null
  busyAction: "approve" | "reject" | "regenerate" | null
  running?: boolean
  onApprove: (
    edits?: {
      seoTitle: string
      metaDescription: string
      focusKeyword: string
      secondaryKeywords: string[]
      longTailKeywords: string[]
      semanticKeywords: string[]
      searchIntent: string
      shortDescription: string
      descriptionHtml: string
      applyDescription: boolean
      ogTitle: string
      ogDescription: string
      twitterTitle: string
      twitterDescription: string
      robotsIndex: boolean
      robotsFollow: boolean
      relatedSearchTerms: string[]
      imageAltTexts: SeoImageAltText[]
      faqs: Array<{ question: string; answer: string }>
    },
    activationMode?: ActivationMode,
  ) => Promise<void>
  onReject: (reason: string) => Promise<void>
  onRegenerate: () => Promise<void>
  onTriggerRun: () => Promise<void>
}

function ScoreBreakdownCard({
  title,
  scoreObj,
  fallbackTotal,
}: {
  title: string
  scoreObj?: SeoQualityScore | null
  fallbackTotal: number
}) {
  const total = scoreObj?.total ?? fallbackTotal
  return (
    <div className="border border-gray-200 rounded-lg p-4 bg-white space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wider text-gray-500">{title}</span>
        <span className="text-xl font-bold tabular-nums text-gray-900">{total} / 100</span>
      </div>
      {scoreObj?.categories && (
        <div className="space-y-1.5">
          {scoreObj.categories.map((cat) => (
            <div key={cat.key} className="flex items-center justify-between text-xs">
              <span className="text-gray-600">{cat.label}</span>
              <span className="tabular-nums font-medium text-gray-800">
                {cat.score}/{cat.maxScore}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export default function BeforeAfterReview({
  run,
  busyAction,
  running = false,
  onApprove,
  onReject,
  onRegenerate,
  onTriggerRun,
}: BeforeAfterReviewProps) {
  const [editMode, setEditMode] = useState(false)
  const [showRawHtml, setShowRawHtml] = useState(false)
  const [rejectReason, setRejectReason] = useState("")
  const [showRejectBox, setShowRejectBox] = useState(false)

  // Editable draft state
  const [seoTitle, setSeoTitle] = useState("")
  const [metaDescription, setMetaDescription] = useState("")
  const [focusKeyword, setFocusKeyword] = useState("")
  const [secondaryText, setSecondaryText] = useState("")
  const [longTailText, setLongTailText] = useState("")
  const [semanticText, setSemanticText] = useState("")
  const [searchIntent, setSearchIntent] = useState("")
  const [shortDescription, setShortDescription] = useState("")
  const [descriptionHtml, setDescriptionHtml] = useState("")
  const [applyDescription, setApplyDescription] = useState(true)
  const [ogTitle, setOgTitle] = useState("")
  const [ogDescription, setOgDescription] = useState("")
  const [twitterTitle, setTwitterTitle] = useState("")
  const [twitterDescription, setTwitterDescription] = useState("")
  const [robotsIndex, setRobotsIndex] = useState(true)
  const [robotsFollow, setRobotsFollow] = useState(true)
  const [relatedSearchText, setRelatedSearchText] = useState("")
  const [imageAltTexts, setImageAltTexts] = useState<SeoImageAltText[]>([])
  const [faqs, setFaqs] = useState<Array<{ question: string; answer: string }>>([])

  useEffect(() => {
    if (!run?.generatedPayload) return
    const p = run.generatedPayload
    setSeoTitle(p.seoTitle || "")
    setMetaDescription(p.metaDescription || "")
    setFocusKeyword(p.focusKeyword || "")
    setSecondaryText((p.secondaryKeywords || []).join(", "))
    setLongTailText((p.longTailKeywords || []).join(", "))
    setSemanticText((p.semanticKeywords || []).join(", "))
    setSearchIntent(p.searchIntent || "")
    setShortDescription(p.shortDescription || "")
    setDescriptionHtml(p.descriptionHtml || "")
    setApplyDescription(Boolean(p.shouldRewriteDescription))
    setOgTitle(p.ogTitle || p.seoTitle || "")
    setOgDescription(p.ogDescription || p.metaDescription || "")
    setTwitterTitle(p.twitterTitle || p.seoTitle || "")
    setTwitterDescription(p.twitterDescription || p.metaDescription || "")
    setRobotsIndex(p.robotsIndex !== false)
    setRobotsFollow(p.robotsFollow !== false)
    setRelatedSearchText((p.relatedSearchTerms || []).join(", "))
    setImageAltTexts(p.imageAltTexts || [])
    setFaqs(p.faqs || [])
    setEditMode(false)
    setShowRejectBox(false)
  }, [run?.id, run?.generatedPayload])

  if (!run || !run.generatedPayload) {
    return (
      <Card className="border-gray-200 shadow-sm">
        <CardContent className="py-12 text-center space-y-4">
          <Sparkles className="w-10 h-10 text-gray-300 mx-auto" />
          <div className="space-y-1 max-w-md mx-auto">
            <h3 className="text-base font-semibold text-gray-900">No Active Draft to Review</h3>
            <p className="text-sm text-gray-600">
              Click <strong>RUN TODAY&apos;S SEO</strong> to analyze the next eligible Office Furniture product and inspect the Before vs After proposal here before anything is saved.
            </p>
          </div>
          <Button
            onClick={onTriggerRun}
            disabled={busyAction !== null || running}
            className="bg-[#C53D39] hover:bg-[#b0322e] text-white"
          >
            {running ? (
              <>
                <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                Running Today&apos;s SEO...
              </>
            ) : (
              "Run Today's SEO Now"
            )}
          </Button>
        </CardContent>
      </Card>
    )
  }

  const before = run.beforeSnapshot
  const after = run.generatedPayload
  const isEditable = run.status === "awaiting_approval"
  const scoreDelta = run.scoreAfter - run.scoreBefore

  const handleSaveApproved = (mode: ActivationMode) => {
    if (!editMode) {
      onApprove(undefined, mode)
      return
    }
    onApprove(
      {
        seoTitle,
        metaDescription,
        focusKeyword,
        secondaryKeywords: secondaryText
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        longTailKeywords: longTailText
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        semanticKeywords: semanticText
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        searchIntent,
        shortDescription,
        descriptionHtml,
        applyDescription,
        ogTitle,
        ogDescription,
        twitterTitle,
        twitterDescription,
        robotsIndex,
        robotsFollow,
        relatedSearchTerms: relatedSearchText
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        imageAltTexts,
        faqs: faqs.filter((f) => f.question.trim() && f.answer.trim()),
      },
      mode,
    )
  }

  const titleCharCount = (editMode ? seoTitle : after.seoTitle).length
  const metaCharCount = (editMode ? metaDescription : after.metaDescription).length

  return (
    <div className="space-y-6">
      {/* Selected Product Header */}
      <Card className="border-gray-200 shadow-sm">
        <CardContent className="p-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-start gap-4">
              {before.images?.[0] && (
                <img
                  src={before.images[0]}
                  alt={before.name}
                  className="w-16 h-16 rounded-lg object-cover border border-gray-200 shrink-0 bg-gray-50"
                />
              )}
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-bold text-gray-900 font-montserrat">{before.name}</h2>
                  <Badge
                    variant={run.status === "approved" ? "default" : "outline"}
                    className={
                      run.status === "approved"
                        ? "bg-emerald-600 text-white"
                        : run.status === "awaiting_approval"
                          ? "border-amber-400 text-amber-800 bg-amber-50"
                          : "border-gray-300 text-gray-700"
                    }
                  >
                    {run.status === "awaiting_approval"
                      ? "Awaiting Approval"
                      : run.status === "approved"
                        ? "Approved & Live"
                        : run.status}
                  </Badge>
                </div>
                <p className="text-xs text-gray-500">
                  SKU: {before.sku || "N/A"} · Category: {before.categoryName || "Office Furniture"} · Model: {run.aiModel} ·{" "}
                  GSC: {run.gscUsed ? "Used" : "Unavailable"} · GA4: {run.ga4Used ? "Used" : "Unavailable"}
                </p>
                <div className="flex items-center gap-3 text-xs">
                  <a
                    href={`/product/${before.slug}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#C53D39] hover:underline inline-flex items-center gap-1"
                  >
                    /product/{before.slug}
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  {run.selectionReason && <span className="text-gray-500">· {run.selectionReason}</span>}
                </div>
              </div>
            </div>

            {isEditable && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setEditMode((v) => !v)}
                  disabled={busyAction !== null}
                >
                  <Edit3 className="w-4 h-4 mr-1.5" />
                  {editMode ? "Preview Mode" : "EDIT BEFORE SAVING"}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onRegenerate}
                  disabled={busyAction !== null}
                >
                  {busyAction === "regenerate" ? (
                    <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-4 h-4 mr-1.5" />
                  )}
                  REGENERATE
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowRejectBox((v) => !v)}
                  disabled={busyAction !== null}
                  className="text-red-600 border-red-200 hover:bg-red-50"
                >
                  <X className="w-4 h-4 mr-1.5" />
                  REJECT
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleSaveApproved("save_ai_only")}
                  disabled={busyAction !== null}
                  title="Saves AI SEO draft without switching product off Manual SEO"
                >
                  Save AI Draft Only
                </Button>
                <Button
                  size="sm"
                  onClick={() => handleSaveApproved("activate_ai")}
                  disabled={busyAction !== null}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                >
                  {busyAction === "approve" ? (
                    <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                  ) : (
                    <Check className="w-4 h-4 mr-1.5" />
                  )}
                  APPROVE &amp; ACTIVATE AI SEO
                </Button>
              </div>
            )}
          </div>

          {showRejectBox && isEditable && (
            <div className="mt-4 pt-4 border-t border-gray-200 flex flex-col sm:flex-row gap-3">
              <Input
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Optional note for rejecting this draft (no database fields will be changed)..."
                className="flex-1"
              />
              <Button
                variant="destructive"
                size="sm"
                disabled={busyAction !== null}
                onClick={() => onReject(rejectReason)}
              >
                {busyAction === "reject" ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : null}
                Confirm Reject
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* SEO Score Before vs After */}
      <Card className="border-gray-200 shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base font-montserrat">SEO Quality Score Breakdown</CardTitle>
              <CardDescription className="text-xs mt-0.5">
                {run.scoreAfterBreakdown?.disclaimer ||
                  "Internal completeness & best-practice check (not a Google ranking guarantee)."}
              </CardDescription>
            </div>
            <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 tabular-nums text-sm px-3 py-1">
              {scoreDelta >= 0 ? `+${scoreDelta}` : scoreDelta} pts improvement
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <ScoreBreakdownCard title="Before Optimization" scoreObj={run.scoreBeforeBreakdown} fallbackTotal={run.scoreBefore} />
            <ScoreBreakdownCard title="After Proposal" scoreObj={run.scoreAfterBreakdown} fallbackTotal={run.scoreAfter} />
          </div>

          {run.scoreAfterBreakdown?.allIssues && run.scoreAfterBreakdown.allIssues.length > 0 && (
            <Alert className="bg-amber-50 border-amber-200 text-amber-900">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              <AlertTitle className="text-xs font-semibold uppercase tracking-wider">Remaining Validation Notices</AlertTitle>
              <AlertDescription className="text-xs mt-1 space-y-1">
                {run.scoreAfterBreakdown.allIssues.map((iss, idx) => (
                  <p key={idx}>• {iss}</p>
                ))}
              </AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>

      {/* Side-by-Side Before vs After Comparison */}
      <Card className="border-gray-200 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-montserrat">Before vs After Metadata &amp; Copy Comparison</CardTitle>
          <CardDescription>
            Slug (<code className="text-xs bg-gray-100 px-1 rounded">{before.slug}</code>), price, and image URLs are locked and preserved unchanged.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {/* SEO Title */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pb-5 border-b border-gray-100">
            <div>
              <Label className="text-xs uppercase tracking-wider text-gray-500">
                Before — SEO Title ({before.seoTitle.length} chars)
              </Label>
              <div className="mt-1.5 p-3 rounded-md border border-gray-200 bg-gray-50 text-sm text-gray-700 min-h-[46px]">
                {before.seoTitle || <span className="italic text-gray-400">(Not set — using fallback template)</span>}
              </div>
            </div>
            <div>
              <div className="flex items-center justify-between">
                <Label className="text-xs uppercase tracking-wider text-emerald-700 font-semibold">
                  After — Proposed SEO Title
                </Label>
                <span
                  className={`text-xs tabular-nums font-medium ${
                    titleCharCount >= 45 && titleCharCount <= 65 ? "text-emerald-700" : "text-amber-700"
                  }`}
                >
                  {titleCharCount} chars (target 50–60)
                </span>
              </div>
              {editMode ? (
                <Input value={seoTitle} onChange={(e) => setSeoTitle(e.target.value)} className="mt-1.5" maxLength={120} />
              ) : (
                <div className="mt-1.5 p-3 rounded-md border border-emerald-200 bg-emerald-50/40 text-sm text-gray-900 font-medium min-h-[46px]">
                  {after.seoTitle}
                </div>
              )}
            </div>
          </div>

          {/* Meta Description */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pb-5 border-b border-gray-100">
            <div>
              <Label className="text-xs uppercase tracking-wider text-gray-500">
                Before — Meta Description ({before.metaDescription.length} chars)
              </Label>
              <div className="mt-1.5 p-3 rounded-md border border-gray-200 bg-gray-50 text-sm text-gray-700 min-h-[76px]">
                {before.metaDescription || <span className="italic text-gray-400">(Not set)</span>}
              </div>
            </div>
            <div>
              <div className="flex items-center justify-between">
                <Label className="text-xs uppercase tracking-wider text-emerald-700 font-semibold">
                  After — Proposed Meta Description
                </Label>
                <span
                  className={`text-xs tabular-nums font-medium ${
                    metaCharCount >= 130 && metaCharCount <= 165 ? "text-emerald-700" : "text-amber-700"
                  }`}
                >
                  {metaCharCount} chars (target 140–160)
                </span>
              </div>
              {editMode ? (
                <Textarea
                  value={metaDescription}
                  onChange={(e) => setMetaDescription(e.target.value)}
                  rows={3}
                  className="mt-1.5"
                  maxLength={240}
                />
              ) : (
                <div className="mt-1.5 p-3 rounded-md border border-emerald-200 bg-emerald-50/40 text-sm text-gray-900 min-h-[76px]">
                  {after.metaDescription}
                </div>
              )}
            </div>
          </div>

          {/* Focus & Secondary Keywords */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pb-5 border-b border-gray-100">
            <div className="space-y-3">
              <div>
                <Label className="text-xs uppercase tracking-wider text-gray-500">Before — Focus Keyword</Label>
                <div className="mt-1 p-2.5 rounded-md border border-gray-200 bg-gray-50 text-sm text-gray-700">
                  {before.focusKeyword || <span className="italic text-gray-400">(None recorded)</span>}
                </div>
              </div>
              <div>
                <Label className="text-xs uppercase tracking-wider text-gray-500">Before — Secondary Keywords</Label>
                <div className="mt-1 p-2.5 rounded-md border border-gray-200 bg-gray-50 text-xs text-gray-600">
                  {before.secondaryKeywords?.length ? before.secondaryKeywords.join(", ") : "(None)"}
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <Label className="text-xs uppercase tracking-wider text-emerald-700 font-semibold">
                  After — Focus Keyword · Intent: {after.searchIntent}
                </Label>
                {editMode ? (
                  <Input value={focusKeyword} onChange={(e) => setFocusKeyword(e.target.value)} className="mt-1" />
                ) : (
                  <div className="mt-1 p-2.5 rounded-md border border-emerald-200 bg-emerald-50/40 text-sm font-medium text-gray-900">
                    {after.focusKeyword}
                  </div>
                )}
              </div>
              <div>
                <Label className="text-xs uppercase tracking-wider text-emerald-700 font-semibold">
                  After — Secondary Keywords
                </Label>
                {editMode ? (
                  <Input
                    value={secondaryText}
                    onChange={(e) => setSecondaryText(e.target.value)}
                    placeholder="Comma-separated keywords"
                    className="mt-1"
                  />
                ) : (
                  <div className="mt-1 p-2.5 rounded-md border border-emerald-200 bg-emerald-50/40 text-xs text-gray-800">
                    {after.secondaryKeywords.join(" · ")}
                  </div>
                )}
              </div>
              <div>
                <Label className="text-xs uppercase tracking-wider text-gray-500">Long-Tail &amp; Semantic Keywords</Label>
                {editMode ? (
                  <div className="space-y-1.5 mt-1">
                    <Input
                      value={longTailText}
                      onChange={(e) => setLongTailText(e.target.value)}
                      placeholder="Comma-separated long-tail phrases"
                    />
                    <Input
                      value={semanticText}
                      onChange={(e) => setSemanticText(e.target.value)}
                      placeholder="Comma-separated semantic keywords"
                    />
                  </div>
                ) : (
                  <p className="mt-1 text-xs text-gray-700 leading-relaxed">
                    <strong>Long-tail:</strong> {after.longTailKeywords.join(" · ")}
                    <br />
                    <strong>Semantic:</strong> {after.semanticKeywords.join(" · ")}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Open Graph & Twitter Tags */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pb-5 border-b border-gray-100">
            <div className="space-y-2">
              <Label className="text-xs uppercase tracking-wider text-gray-500">
                Before — Social Tags (OG / Twitter)
              </Label>
              <div className="p-3 rounded-md border border-gray-200 bg-gray-50 text-xs text-gray-700 space-y-1">
                <div>
                  <strong>OG Title:</strong> {before.ogTitle || "(Not set)"}
                </div>
                <div>
                  <strong>OG Desc:</strong> {before.ogDescription || "(Not set)"}
                </div>
                <div>
                  <strong>Twitter Title:</strong> {before.twitterTitle || "(Not set)"}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-xs uppercase tracking-wider text-emerald-700 font-semibold">
                After — Proposed Open Graph &amp; Twitter Cards
              </Label>
              {editMode ? (
                <div className="space-y-2 p-3 rounded-md border border-emerald-200 bg-emerald-50/20">
                  <Input
                    value={ogTitle}
                    onChange={(e) => setOgTitle(e.target.value)}
                    placeholder="OG Title"
                    className="h-8 text-xs bg-white"
                  />
                  <Textarea
                    value={ogDescription}
                    onChange={(e) => setOgDescription(e.target.value)}
                    placeholder="OG Description"
                    rows={2}
                    className="text-xs bg-white"
                  />
                  <Input
                    value={twitterTitle}
                    onChange={(e) => setTwitterTitle(e.target.value)}
                    placeholder="Twitter Title"
                    className="h-8 text-xs bg-white"
                  />
                  <Textarea
                    value={twitterDescription}
                    onChange={(e) => setTwitterDescription(e.target.value)}
                    placeholder="Twitter Description"
                    rows={2}
                    className="text-xs bg-white"
                  />
                </div>
              ) : (
                <div className="p-3 rounded-md border border-emerald-200 bg-emerald-50/40 text-xs text-gray-800 space-y-1">
                  <div>
                    <strong>OG Title:</strong> {after.ogTitle || after.seoTitle}
                  </div>
                  <div>
                    <strong>OG Desc:</strong> {after.ogDescription || after.metaDescription}
                  </div>
                  <div>
                    <strong>Twitter Title:</strong> {after.twitterTitle || after.seoTitle}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Short Description */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pb-5 border-b border-gray-100">
            <div>
              <Label className="text-xs uppercase tracking-wider text-gray-500">Before — Short Description</Label>
              <div className="mt-1.5 p-3 rounded-md border border-gray-200 bg-gray-50 text-sm text-gray-700 min-h-[76px]">
                {before.shortDescription || <span className="italic text-gray-400">(Empty)</span>}
              </div>
            </div>
            <div>
              <Label className="text-xs uppercase tracking-wider text-emerald-700 font-semibold">
                After — Short Description
              </Label>
              {editMode ? (
                <Textarea
                  value={shortDescription}
                  onChange={(e) => setShortDescription(e.target.value)}
                  rows={3}
                  className="mt-1.5"
                />
              ) : (
                <div className="mt-1.5 p-3 rounded-md border border-emerald-200 bg-emerald-50/40 text-sm text-gray-900 min-h-[76px]">
                  {after.shortDescription}
                </div>
              )}
            </div>
          </div>

          {/* Full Description */}
          <div className="space-y-3 pb-5 border-b border-gray-100">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <Label className="text-xs uppercase tracking-wider text-gray-700 font-semibold">
                  Product Description ({after.shouldRewriteDescription ? "Rewrite Recommended" : "Optional Enhancement"})
                </Label>
                <p className="text-xs text-gray-500 mt-0.5">{after.descriptionRewriteReason}</p>
              </div>
              <div className="flex items-center gap-4">
                {editMode && (
                  <div className="flex items-center gap-2">
                    <Switch checked={applyDescription} onCheckedChange={setApplyDescription} id="apply-desc" />
                    <Label htmlFor="apply-desc" className="text-xs">
                      Apply new description on save
                    </Label>
                  </div>
                )}
                <Button variant="outline" size="sm" onClick={() => setShowRawHtml((v) => !v)} className="h-7 text-xs">
                  {showRawHtml ? "Formatted Preview" : "Inspect HTML"}
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="border border-gray-200 rounded-md p-3 bg-gray-50 max-h-72 overflow-y-auto text-sm text-gray-700">
                <p className="text-[11px] uppercase tracking-wider text-gray-400 mb-2">Before</p>
                {before.description ? (
                  showRawHtml ? (
                    <pre className="text-xs whitespace-pre-wrap font-mono">{before.description}</pre>
                  ) : (
                    <div
                      className="prose prose-sm max-w-none [&_h2]:text-base [&_h2]:font-bold [&_h3]:text-sm [&_h3]:font-semibold"
                      dangerouslySetInnerHTML={{ __html: sanitizeSeoHtmlSafe(before.description) }}
                    />
                  )
                ) : (
                  <span className="italic text-gray-400">(Empty description)</span>
                )}
              </div>

              <div className="border border-emerald-200 rounded-md p-3 bg-emerald-50/30 max-h-72 overflow-y-auto text-sm text-gray-900">
                <p className="text-[11px] uppercase tracking-wider text-emerald-700 font-semibold mb-2">After</p>
                {editMode ? (
                  <Textarea
                    value={descriptionHtml}
                    onChange={(e) => setDescriptionHtml(e.target.value)}
                    rows={10}
                    className="font-mono text-xs bg-white"
                  />
                ) : showRawHtml ? (
                  <pre className="text-xs whitespace-pre-wrap font-mono">{after.descriptionHtml}</pre>
                ) : (
                  <div
                    className="prose prose-sm max-w-none [&_h2]:text-base [&_h2]:font-bold [&_h3]:text-sm [&_h3]:font-semibold"
                    dangerouslySetInnerHTML={{ __html: sanitizeSeoHtmlSafe(after.descriptionHtml) }}
                  />
                )}
              </div>
            </div>
          </div>

          {/* Image ALT Texts */}
          <div className="space-y-3 pb-5 border-b border-gray-100">
            <Label className="text-xs uppercase tracking-wider text-gray-700 font-semibold">
              Image ALT Texts (Image URLs Preserved Unchanged)
            </Label>
            {after.imageAltTexts.length > 0 ? (
              <div className="space-y-2">
                {(editMode ? imageAltTexts : after.imageAltTexts).map((item, idx) => {
                  const prevAlt = before.imageAltTexts?.[idx]?.altText || "(Default product name fallback)"
                  return (
                    <div
                      key={`${item.imageUrl}-${idx}`}
                      className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center border border-gray-200 rounded-md p-2.5 text-xs"
                    >
                      <div className="lg:col-span-2 flex items-center gap-2">
                        <img
                          src={item.imageUrl}
                          alt={`Product view ${idx + 1}`}
                          className="w-10 h-10 rounded object-cover border border-gray-200 bg-gray-50"
                        />
                        <span className="font-medium text-gray-500">Image #{idx + 1}</span>
                      </div>
                      <div className="lg:col-span-5 text-gray-600">
                        <span className="text-[11px] text-gray-400 block">Before</span>
                        {prevAlt}
                      </div>
                      <div className="lg:col-span-5">
                        <span className="text-[11px] text-emerald-700 font-semibold block">After ALT, Title &amp; Description</span>
                        {editMode ? (
                          <div className="space-y-1 mt-0.5">
                            <Input
                              value={item.altText}
                              onChange={(e) => {
                                const next = [...imageAltTexts]
                                next[idx] = { ...next[idx], altText: e.target.value }
                                setImageAltTexts(next)
                              }}
                              placeholder="ALT Text"
                              className="h-8 text-xs"
                            />
                            <Input
                              value={item.title || ""}
                              onChange={(e) => {
                                const next = [...imageAltTexts]
                                next[idx] = { ...next[idx], title: e.target.value }
                                setImageAltTexts(next)
                              }}
                              placeholder="Image Title"
                              className="h-7 text-xs"
                            />
                            <Input
                              value={item.description || ""}
                              onChange={(e) => {
                                const next = [...imageAltTexts]
                                next[idx] = { ...next[idx], description: e.target.value }
                                setImageAltTexts(next)
                              }}
                              placeholder="Image Caption / Description"
                              className="h-7 text-xs"
                            />
                          </div>
                        ) : (
                          <div className="space-y-0.5">
                            <span className="text-gray-900 font-medium block">{item.altText}</span>
                            {item.title && <span className="text-[11px] text-gray-600 block">Title: {item.title}</span>}
                            {item.description && (
                              <span className="text-[11px] text-gray-500 block">{item.description}</span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
              <p className="text-xs text-gray-500">No product gallery images registered.</p>
            )}
          </div>

          {/* Product FAQs */}
          <div className="space-y-3">
            <Label className="text-xs uppercase tracking-wider text-gray-700 font-semibold">
              Factual Product FAQs ({(editMode ? faqs : after.faqs).length})
            </Label>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="border border-gray-200 rounded-md p-3 bg-gray-50 space-y-2 text-xs">
                <p className="text-[11px] uppercase tracking-wider text-gray-400">Before</p>
                {before.faqs && before.faqs.length > 0 ? (
                  before.faqs.map((f, i) => (
                    <div key={i} className="pb-2 border-b border-gray-200 last:border-0">
                      <p className="font-semibold text-gray-800">{f.question}</p>
                      <p className="text-gray-600 mt-0.5">{f.answer}</p>
                    </div>
                  ))
                ) : (
                  <span className="italic text-gray-400">(No structured FAQs saved yet)</span>
                )}
              </div>

              <div className="border border-emerald-200 rounded-md p-3 bg-emerald-50/30 space-y-2 text-xs">
                <p className="text-[11px] uppercase tracking-wider text-emerald-700 font-semibold">After</p>
                {(editMode ? faqs : after.faqs).map((f, i) =>
                  editMode ? (
                    <div key={i} className="space-y-1.5 pb-2 border-b border-emerald-200/70">
                      <Input
                        value={f.question}
                        onChange={(e) => {
                          const next = [...faqs]
                          next[i] = { ...next[i], question: e.target.value }
                          setFaqs(next)
                        }}
                        className="h-8 text-xs bg-white"
                      />
                      <Textarea
                        value={f.answer}
                        onChange={(e) => {
                          const next = [...faqs]
                          next[i] = { ...next[i], answer: e.target.value }
                          setFaqs(next)
                        }}
                        rows={2}
                        className="text-xs bg-white"
                      />
                    </div>
                  ) : (
                    <div key={i} className="pb-2 border-b border-emerald-200/60 last:border-0">
                      <p className="font-semibold text-gray-900">{f.question}</p>
                      <p className="text-gray-700 mt-0.5">{f.answer}</p>
                    </div>
                  ),
                )}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Separate Internal Linking Suggestions Card */}
      <Card className="border-gray-200 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-montserrat flex items-center gap-2">
            <Link2 className="w-4 h-4 text-[#C53D39]" />
            Verified Internal Linking Suggestions ({after.internalLinks.length})
          </CardTitle>
          <CardDescription>
            Every target URL is validated against active Office Furniture categories, products, and published blog guides — no broken or fabricated links.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {after.internalLinks.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {after.internalLinks.map((lnk, idx) => (
                <div key={`${lnk.targetUrl}-${idx}`} className="border border-gray-200 rounded-md p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="outline" className="uppercase text-[10px]">
                      {lnk.targetType}
                    </Badge>
                    <a
                      href={lnk.targetUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[#C53D39] hover:underline font-mono truncate"
                    >
                      {lnk.targetUrl}
                    </a>
                  </div>
                  <p className="font-semibold text-gray-900">Anchor: &ldquo;{lnk.anchorText}&rdquo;</p>
                  <p className="text-gray-600">{lnk.relevanceReason}</p>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-gray-500">No contextual internal links were added for this draft.</p>
          )}

          {after.editorialNotes && (
            <div className="mt-4 pt-3 border-t border-gray-100 text-xs text-gray-600 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold text-gray-800">Editorial Notes: </span>
                {after.editorialNotes}
              </div>
            </div>
          )}

          {run.research?.insufficientGscData && (
            <div className="mt-2 text-xs text-amber-700 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Search Console had fewer than 5 product impressions or was unconfigured; keywords were grounded on Pakistan Autocomplete and product specifications without inventing volumes.
              </span>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

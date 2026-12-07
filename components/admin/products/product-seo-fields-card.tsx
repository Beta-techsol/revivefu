"use client"

import { useMemo, useState } from "react"
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  Globe,
  Image as ImageIcon,
  Link2,
  Plus,
  Search,
  Share2,
  Sparkles,
  Trash2,
} from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { evaluateSeoQuality } from "@/lib/seo/scoring"
import {
  buildValidatedBreadcrumbJsonLd,
  buildValidatedFaqJsonLd,
  buildValidatedProductJsonLd,
} from "@/lib/seo/technical-audit"
import type {
  ProductSeoSnapshot,
  SeoFaqItem,
  SeoImageAltText,
  SeoInternalLinkSuggestion,
  SeoSource,
} from "@/lib/seo/types"

export interface ProductSeoFormState {
  slug: string
  seo_source: SeoSource
  meta_title: string
  meta_description: string
  focus_keyword: string
  secondary_keywords: string[]
  long_tail_keywords: string[]
  semantic_keywords: string[]
  search_intent: string
  canonical_url: string
  og_title: string
  og_description: string
  og_image: string
  twitter_title: string
  twitter_description: string
  twitter_image: string
  robots_index: boolean
  robots_follow: boolean
  image_alt_texts: SeoImageAltText[]
  faqs: SeoFaqItem[]
  related_search_terms: string[]
  internal_links: SeoInternalLinkSuggestion[]
}

export interface StoredAiSeoSummary {
  seoTitle: string
  metaDescription: string
  focusKeyword: string
  secondaryKeywords: string[]
  longTailKeywords: string[]
  semanticKeywords: string[]
  searchIntent: string
  canonicalUrl: string
  ogTitle: string
  ogDescription: string
  ogImage: string
  twitterTitle: string
  twitterDescription: string
  twitterImage: string
  robotsIndex: boolean
  robotsFollow: boolean
  shortDescription: string
  descriptionHtml: string
  imageAltTexts: SeoImageAltText[]
  faqs: SeoFaqItem[]
  relatedSearchTerms: string[]
  internalLinks: SeoInternalLinkSuggestion[]
  seoScore?: number
  lastModel?: string | null
  lastOptimizedAt?: string | null
}

export function createEmptyProductSeoFormState(): ProductSeoFormState {
  return {
    slug: "",
    seo_source: "manual",
    meta_title: "",
    meta_description: "",
    focus_keyword: "",
    secondary_keywords: [],
    long_tail_keywords: [],
    semantic_keywords: [],
    search_intent: "Commercial Investigation",
    canonical_url: "",
    og_title: "",
    og_description: "",
    og_image: "",
    twitter_title: "",
    twitter_description: "",
    twitter_image: "",
    robots_index: true,
    robots_follow: true,
    image_alt_texts: [],
    faqs: [],
    related_search_terms: [],
    internal_links: [],
  }
}

export function slugifyProductLabel(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

interface KeywordListInputProps {
  label: string
  placeholder: string
  items: string[]
  onChange: (next: string[]) => void
  helperText?: string
}

function KeywordListInput({ label, placeholder, items, onChange, helperText }: KeywordListInputProps) {
  const [draft, setDraft] = useState("")

  const commitDraft = () => {
    const incoming = draft
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
    if (incoming.length === 0) return
    const merged = Array.from(new Set([...items, ...incoming]))
    onChange(merged)
    setDraft("")
  }

  return (
    <div className="space-y-2">
      <Label className="font-poppins text-xs font-medium text-gray-700">{label}</Label>
      <div className="flex gap-2">
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault()
              commitDraft()
            }
          }}
          placeholder={placeholder}
          className="text-sm font-poppins"
        />
        <Button type="button" variant="outline" size="sm" onClick={commitDraft} className="shrink-0">
          Add
        </Button>
      </div>
      {helperText && <p className="text-[11px] text-gray-500">{helperText}</p>}
      {items.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {items.map((item) => (
            <span
              key={item}
              className="inline-flex items-center gap-1 rounded bg-gray-100 border border-gray-200 px-2 py-0.5 text-xs text-gray-800"
            >
              {item}
              <button
                type="button"
                onClick={() => onChange(items.filter((k) => k !== item))}
                className="text-gray-500 hover:text-red-600 ml-0.5"
                aria-label={`Remove ${item}`}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

interface ProductSeoFieldsCardProps {
  value: ProductSeoFormState
  onChange: (next: ProductSeoFormState) => void
  productName: string
  productPrice: string | number
  shortDescription: string
  description: string
  sku: string
  material: string
  color: string
  brand: string
  categoryName?: string
  categorySlug?: string
  images: string[]
  aiSeo?: StoredAiSeoSummary | null
  isEditMode?: boolean
  onCopyAiDescriptions?: (shortDesc: string, fullHtml: string) => void
}

export default function ProductSeoFieldsCard({
  value,
  onChange,
  productName,
  productPrice,
  shortDescription,
  description,
  sku,
  material,
  color,
  brand,
  categoryName,
  categorySlug,
  images,
  aiSeo,
  isEditMode = false,
  onCopyAiDescriptions,
}: ProductSeoFieldsCardProps) {
  const [showBreakdown, setShowBreakdown] = useState(false)
  const [showAiCompare, setShowAiCompare] = useState(false)
  const [slugTouched, setSlugTouched] = useState(false)

  const baseUrl = "https://revivefurniture.pk"
  const effectiveSlug = useMemo(() => {
    const clean = slugifyProductLabel(value.slug || productName || "product-slug")
    return clean || "product-slug"
  }, [value.slug, productName])

  const effectiveCanonical = value.canonical_url.trim() || `${baseUrl}/product/${effectiveSlug}`

  const updateField = <K extends keyof ProductSeoFormState>(key: K, fieldVal: ProductSeoFormState[K]) => {
    onChange({ ...value, [key]: fieldVal })
  }

  // Merge product images[] with image_alt_texts entries seamlessly
  const mergedImageSeo: SeoImageAltText[] = useMemo(() => {
    const byUrl = new Map<string, SeoImageAltText>()
    for (const item of value.image_alt_texts || []) {
      if (item?.imageUrl) byUrl.set(item.imageUrl, item)
    }
    return images.map((url, idx) => {
      const existing = byUrl.get(url) || value.image_alt_texts?.[idx]
      return {
        imageUrl: url,
        altText: existing?.altText || "",
        title: existing?.title || "",
        description: existing?.description || "",
      }
    })
  }, [images, value.image_alt_texts])

  const updateImageSeo = (index: number, patch: Partial<SeoImageAltText>) => {
    const next = [...mergedImageSeo]
    next[index] = { ...next[index], ...patch }
    updateField("image_alt_texts", next)
  }

  // Instant client-side live SEO quality score (ZERO Gemini API calls)
  const liveScore = useMemo(() => {
    const effectiveTitle =
      value.seo_source === "ai" && aiSeo?.seoTitle ? aiSeo.seoTitle : value.meta_title
    const effectiveMeta =
      value.seo_source === "ai" && aiSeo?.metaDescription ? aiSeo.metaDescription : value.meta_description
    const effectiveFocus =
      value.seo_source === "ai" && aiSeo?.focusKeyword ? aiSeo.focusKeyword : value.focus_keyword
    const effectiveShort =
      value.seo_source === "ai" && aiSeo?.shortDescription ? aiSeo.shortDescription : shortDescription
    const effectiveDesc =
      value.seo_source === "ai" && aiSeo?.descriptionHtml ? aiSeo.descriptionHtml : description
    const effectiveAlts =
      value.seo_source === "ai" && aiSeo?.imageAltTexts?.length ? aiSeo.imageAltTexts : mergedImageSeo
    const effectiveFaqs = value.seo_source === "ai" && aiSeo?.faqs?.length ? aiSeo.faqs : value.faqs
    const effectiveLinks =
      value.seo_source === "ai" && aiSeo?.internalLinks?.length ? aiSeo.internalLinks : value.internal_links

    return evaluateSeoQuality({
      productName: productName || "Product",
      productUrl: `${baseUrl}/product/${effectiveSlug}`,
      categoryName: categoryName || null,
      seoTitle: effectiveTitle,
      metaDescription: effectiveMeta,
      focusKeyword: effectiveFocus,
      secondaryKeywords:
        value.seo_source === "ai" && aiSeo?.secondaryKeywords?.length
          ? aiSeo.secondaryKeywords
          : value.secondary_keywords,
      longTailKeywords:
        value.seo_source === "ai" && aiSeo?.longTailKeywords?.length
          ? aiSeo.longTailKeywords
          : value.long_tail_keywords,
      semanticKeywords:
        value.seo_source === "ai" && aiSeo?.semanticKeywords?.length
          ? aiSeo.semanticKeywords
          : value.semantic_keywords,
      searchIntent:
        value.seo_source === "ai" && aiSeo?.searchIntent ? aiSeo.searchIntent : value.search_intent,
      ogTitle: value.seo_source === "ai" && aiSeo?.ogTitle ? aiSeo.ogTitle : value.og_title || effectiveTitle,
      ogDescription:
        value.seo_source === "ai" && aiSeo?.ogDescription
          ? aiSeo.ogDescription
          : value.og_description || effectiveMeta,
      twitterTitle:
        value.seo_source === "ai" && aiSeo?.twitterTitle
          ? aiSeo.twitterTitle
          : value.twitter_title || effectiveTitle,
      canonicalUrl: effectiveCanonical,
      robotsIndex: value.robots_index,
      shortDescription: effectiveShort,
      description: effectiveDesc,
      material: material || null,
      color: color || null,
      dimensions: undefined,
      sku: sku || "",
      images,
      imageAltTexts: effectiveAlts,
      internalLinksCount: effectiveLinks.length,
      faqsCount: effectiveFaqs.length,
    })
  }, [value, aiSeo, productName, shortDescription, description, material, color, sku, images, mergedImageSeo, categoryName, effectiveSlug, effectiveCanonical])

  // Live Schema Preview Objects
  const schemaPreview = useMemo(() => {
    const parsedPrice = Number.parseFloat(String(productPrice || 0)) || 0
    const snap: ProductSeoSnapshot = {
      productId: "preview",
      slug: effectiveSlug,
      name: productName || "Untitled Product",
      sku: sku || "",
      price: parsedPrice,
      comparePrice: null,
      categoryId: null,
      categoryName: categoryName || null,
      categorySlug: categorySlug || null,
      allCategories: [],
      roomType: null,
      brand: brand || "Revive Furniture",
      material: material || null,
      color: color || null,
      dimensions: null,
      stockQuantity: 1,
      continueSelling: true,
      images,
      tags: [],
      averageRating: 0,
      reviewCount: 0,
      productUrl: `${baseUrl}/product/${effectiveSlug}`,
      seoSource: value.seo_source,
      seoTitle: value.meta_title,
      metaDescription: value.meta_description,
      focusKeyword: value.focus_keyword,
      secondaryKeywords: value.secondary_keywords,
      longTailKeywords: value.long_tail_keywords,
      semanticKeywords: value.semantic_keywords,
      searchIntent: value.search_intent,
      canonicalUrl: effectiveCanonical,
      ogTitle: value.og_title,
      ogDescription: value.og_description,
      ogImage: value.og_image || images[0] || "",
      twitterTitle: value.twitter_title,
      twitterDescription: value.twitter_description,
      twitterImage: value.twitter_image || images[0] || "",
      robotsIndex: value.robots_index,
      robotsFollow: value.robots_follow,
      shortDescription,
      description,
      imageAltTexts: mergedImageSeo,
      faqs: value.faqs,
      relatedSearchTerms: value.related_search_terms,
      internalLinks: value.internal_links,
    }

    return {
      product: buildValidatedProductJsonLd(snap),
      breadcrumb: buildValidatedBreadcrumbJsonLd(snap),
      faq: buildValidatedFaqJsonLd(value.faqs),
    }
  }, [value, productName, productPrice, sku, categoryName, categorySlug, brand, material, color, images, shortDescription, description, mergedImageSeo, effectiveSlug, effectiveCanonical])

  const handleCopyAiToManual = () => {
    if (!aiSeo) return
    onChange({
      ...value,
      meta_title: aiSeo.seoTitle || value.meta_title,
      meta_description: aiSeo.metaDescription || value.meta_description,
      focus_keyword: aiSeo.focusKeyword || value.focus_keyword,
      secondary_keywords: aiSeo.secondaryKeywords?.length ? aiSeo.secondaryKeywords : value.secondary_keywords,
      long_tail_keywords: aiSeo.longTailKeywords?.length ? aiSeo.longTailKeywords : value.long_tail_keywords,
      semantic_keywords: aiSeo.semanticKeywords?.length ? aiSeo.semanticKeywords : value.semantic_keywords,
      search_intent: aiSeo.searchIntent || value.search_intent,
      og_title: aiSeo.ogTitle || value.og_title,
      og_description: aiSeo.ogDescription || value.og_description,
      og_image: aiSeo.ogImage || value.og_image,
      twitter_title: aiSeo.twitterTitle || value.twitter_title,
      twitter_description: aiSeo.twitterDescription || value.twitter_description,
      twitter_image: aiSeo.twitterImage || value.twitter_image,
      robots_index: aiSeo.robotsIndex,
      robots_follow: aiSeo.robotsFollow,
      image_alt_texts: aiSeo.imageAltTexts?.length ? aiSeo.imageAltTexts : value.image_alt_texts,
      faqs: aiSeo.faqs?.length ? aiSeo.faqs : value.faqs,
      related_search_terms: aiSeo.relatedSearchTerms?.length ? aiSeo.relatedSearchTerms : value.related_search_terms,
      internal_links: aiSeo.internalLinks?.length ? aiSeo.internalLinks : value.internal_links,
    })
    if (onCopyAiDescriptions && (aiSeo.shortDescription || aiSeo.descriptionHtml)) {
      onCopyAiDescriptions(aiSeo.shortDescription, aiSeo.descriptionHtml)
    }
  }

  const titleLen = value.meta_title.trim().length
  const metaLen = value.meta_description.trim().length
  const scoreBadgeColor =
    liveScore.total >= 80
      ? "bg-emerald-100 text-emerald-800 border-emerald-200"
      : liveScore.total >= 55
        ? "bg-amber-100 text-amber-800 border-amber-200"
        : "bg-red-100 text-red-800 border-red-200"

  return (
    <Card className="bg-white shadow-sm border border-gray-200">
      <CardHeader className="border-b border-gray-100 pb-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="font-montserrat flex items-center gap-2 text-lg">
              <Globe className="w-5 h-5 text-[#C53D39]" />
              Complete SEO, Social, Image &amp; Schema Control
            </CardTitle>
            <CardDescription className="text-xs font-poppins mt-1">
              Manage search metadata, editable slug, Open Graph / Twitter tags, image SEO, FAQs, and internal links. Manual SEO is never overwritten by AI runs.
            </CardDescription>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Badge className={`${scoreBadgeColor} px-3 py-1 text-xs font-semibold tabular-nums`}>
              SEO Score: {liveScore.total}/100
            </Badge>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowBreakdown((v) => !v)}
              className="h-8 text-xs"
            >
              {showBreakdown ? "Hide Audit" : "Audit Details"}
              {showBreakdown ? <ChevronUp className="w-3.5 h-3.5 ml-1" /> : <ChevronDown className="w-3.5 h-3.5 ml-1" />}
            </Button>
          </div>
        </div>

        {/* Active SEO Source Selector + AI SEO Comparison */}
        <div className="mt-4 pt-3 border-t border-gray-100 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Label className="text-xs font-semibold uppercase tracking-wider text-gray-600">
              Active Storefront SEO Source:
            </Label>
            <Select
              value={value.seo_source}
              onValueChange={(val: SeoSource) => updateField("seo_source", val)}
            >
              <SelectTrigger className="w-[210px] h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="manual">Manual SEO (This Form)</SelectItem>
                <SelectItem value="ai">
                  AI SEO {aiSeo ? "(Ready)" : "(No AI Draft Yet)"}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          {isEditMode && aiSeo && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowAiCompare((v) => !v)}
                className="h-8 text-xs border-amber-300 bg-amber-50/70 text-amber-900 hover:bg-amber-100"
              >
                <Sparkles className="w-3.5 h-3.5 mr-1.5 text-amber-600" />
                {showAiCompare ? "Hide Stored AI SEO" : `Inspect Stored AI SEO (${aiSeo.seoScore ?? "—"} pts)`}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleCopyAiToManual}
                className="h-8 text-xs"
              >
                <Copy className="w-3.5 h-3.5 mr-1.5" />
                Copy AI SEO to Manual Fields
              </Button>
            </div>
          )}
        </div>

        {showAiCompare && aiSeo && (
          <div className="mt-3 p-3.5 rounded-lg border border-amber-200 bg-amber-50/40 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-amber-900 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                Stored AI SEO Draft ({aiSeo.lastModel || "Gemini AI"})
              </span>
              {aiSeo.lastOptimizedAt && (
                <span className="text-amber-800/80">
                  Updated {new Date(aiSeo.lastOptimizedAt).toLocaleDateString()}
                </span>
              )}
            </div>
            <p>
              <strong>AI SEO Title:</strong> {aiSeo.seoTitle || "—"}
            </p>
            <p>
              <strong>AI Meta Desc:</strong> {aiSeo.metaDescription || "—"}
            </p>
            <p>
              <strong>AI Focus Keyword:</strong> {aiSeo.focusKeyword || "—"} ·{" "}
              <strong>FAQs:</strong> {aiSeo.faqs?.length || 0} ·{" "}
              <strong>Internal Links:</strong> {aiSeo.internalLinks?.length || 0}
            </p>
            <p className="text-[11px] text-amber-800">
              Switching &ldquo;Active Storefront SEO Source&rdquo; to <strong>AI SEO</strong> serves this generated SEO live while leaving all manual inputs below untouched.
            </p>
          </div>
        )}

        {showBreakdown && (
          <div className="mt-4 p-4 rounded-lg border border-gray-200 bg-gray-50/70 space-y-3 text-xs">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              {liveScore.categories.map((cat) => (
                <div key={cat.key} className="bg-white border border-gray-200 rounded p-2.5">
                  <div className="text-gray-500 text-[11px]">{cat.label}</div>
                  <div className="text-sm font-bold text-gray-900 tabular-nums mt-0.5">
                    {cat.score} / {cat.maxScore}
                  </div>
                </div>
              ))}
            </div>

            {liveScore.missingAttributes && liveScore.missingAttributes.length > 0 && (
              <Alert className="bg-amber-50 border-amber-200 text-amber-900 py-2">
                <AlertTriangle className="h-4 w-4 text-amber-600" />
                <AlertTitle className="text-xs font-semibold">
                  Missing Catalog Attributes: {liveScore.missingAttributes.join(", ")}
                </AlertTitle>
                <AlertDescription className="text-[11px]">
                  Filling material, color, and SKU above improves storefront clarity and SEO completeness without hallucinating specs.
                </AlertDescription>
              </Alert>
            )}

            {liveScore.allIssues.length > 0 ? (
              <div className="space-y-1">
                <p className="font-semibold text-gray-700">Actionable SEO Improvements:</p>
                {liveScore.allIssues.slice(0, 6).map((issue, idx) => (
                  <p key={idx} className="text-gray-600">
                    • {issue}
                  </p>
                ))}
              </div>
            ) : (
              <p className="text-emerald-700 font-medium flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                All core on-page SEO checks pass!
              </p>
            )}
          </div>
        )}
      </CardHeader>

      <CardContent className="pt-5">
        <Tabs defaultValue="basic" className="space-y-5">
          <TabsList className="flex flex-wrap h-auto gap-1 bg-gray-100 p-1 rounded-lg">
            <TabsTrigger value="basic" className="text-xs gap-1.5">
              <Search className="w-3.5 h-3.5" />
              Basic SEO &amp; Slug
            </TabsTrigger>
            <TabsTrigger value="social" className="text-xs gap-1.5">
              <Share2 className="w-3.5 h-3.5" />
              Social &amp; Robots
            </TabsTrigger>
            <TabsTrigger value="images" className="text-xs gap-1.5">
              <ImageIcon className="w-3.5 h-3.5" />
              Image SEO ({images.length})
            </TabsTrigger>
            <TabsTrigger value="faqs" className="text-xs gap-1.5">
              <Link2 className="w-3.5 h-3.5" />
              FAQs &amp; Links ({value.faqs.length})
            </TabsTrigger>
            <TabsTrigger value="preview" className="text-xs gap-1.5">
              <Eye className="w-3.5 h-3.5" />
              SERP &amp; Schema
            </TabsTrigger>
          </TabsList>

          {/* TAB 1: BASIC SEO & EDITABLE SLUG */}
          <TabsContent value="basic" className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <Label htmlFor="seo-meta-title" className="font-poppins text-xs font-medium">
                    SEO Title
                  </Label>
                  <span
                    className={`text-[11px] tabular-nums font-medium ${
                      titleLen >= 45 && titleLen <= 65 ? "text-emerald-700" : "text-amber-700"
                    }`}
                  >
                    {titleLen} / 60 chars
                  </span>
                </div>
                <Input
                  id="seo-meta-title"
                  value={value.meta_title}
                  onChange={(e) => updateField("meta_title", e.target.value)}
                  placeholder="e.g., Executive Mesh Office Chair Price in Pakistan | Revive Furniture"
                  maxLength={140}
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <Label htmlFor="seo-slug" className="font-poppins text-xs font-medium">
                    Editable URL Slug
                  </Label>
                  <button
                    type="button"
                    onClick={() => {
                      setSlugTouched(true)
                      updateField("slug", slugifyProductLabel(productName))
                    }}
                    className="text-[11px] text-[#C53D39] hover:underline"
                  >
                    Generate from Name
                  </button>
                </div>
                <Input
                  id="seo-slug"
                  value={value.slug}
                  onChange={(e) => {
                    setSlugTouched(true)
                    updateField("slug", e.target.value.toLowerCase().replace(/\s+/g, "-"))
                  }}
                  placeholder={slugifyProductLabel(productName) || "e.g., executive-mesh-chair"}
                />
                <p className="text-[11px] text-gray-500 mt-1 font-mono truncate">
                  URL: {baseUrl}/product/{slugTouched || value.slug ? effectiveSlug : slugifyProductLabel(productName) || "<slug>"}
                </p>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <Label htmlFor="seo-meta-description" className="font-poppins text-xs font-medium">
                  Meta Description
                </Label>
                <span
                  className={`text-[11px] tabular-nums font-medium ${
                    metaLen >= 130 && metaLen <= 165 ? "text-emerald-700" : "text-amber-700"
                  }`}
                >
                  {metaLen} / 160 chars
                </span>
              </div>
              <Textarea
                id="seo-meta-description"
                value={value.meta_description}
                onChange={(e) => updateField("meta_description", e.target.value)}
                placeholder="Write a clear 140–160 character summary mentioning actual materials, use-case, and Pakistan delivery..."
                rows={3}
                maxLength={280}
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="seo-focus-kw" className="font-poppins text-xs font-medium">
                  Focus Keyword
                </Label>
                <Input
                  id="seo-focus-kw"
                  value={value.focus_keyword}
                  onChange={(e) => updateField("focus_keyword", e.target.value)}
                  placeholder="e.g., executive office chair Pakistan"
                  className="mt-1"
                />
              </div>

              <div>
                <Label htmlFor="seo-intent" className="font-poppins text-xs font-medium">
                  Search Intent
                </Label>
                <Select
                  value={
                    [
                      "Transactional",
                      "Commercial Investigation",
                      "Informational",
                      "Navigational",
                    ].includes(value.search_intent)
                      ? value.search_intent
                      : "Custom"
                  }
                  onValueChange={(v) => {
                    if (v !== "Custom") updateField("search_intent", v)
                  }}
                >
                  <SelectTrigger className="mt-1">
                    <SelectValue placeholder="Select search intent" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Transactional">Transactional (Ready to Buy)</SelectItem>
                    <SelectItem value="Commercial Investigation">Commercial Investigation (Compare/Price)</SelectItem>
                    <SelectItem value="Informational">Informational (Buying Guide/Specs)</SelectItem>
                    <SelectItem value="Navigational">Navigational (Brand / Model)</SelectItem>
                    <SelectItem value="Custom">Custom Intent</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <KeywordListInput
                label="Secondary Keywords"
                placeholder="Type keyword & press Enter or comma..."
                items={value.secondary_keywords}
                onChange={(next) => updateField("secondary_keywords", next)}
              />
              <KeywordListInput
                label="Long-Tail Keywords"
                placeholder="e.g., ergonomic high back chair Lahore..."
                items={value.long_tail_keywords}
                onChange={(next) => updateField("long_tail_keywords", next)}
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <KeywordListInput
                label="Semantic / LSI Keywords"
                placeholder="e.g., lumbar support, breathable mesh, hydraulic..."
                items={value.semantic_keywords}
                onChange={(next) => updateField("semantic_keywords", next)}
              />
              <div>
                <Label htmlFor="seo-canonical" className="font-poppins text-xs font-medium">
                  Canonical URL (Optional Override)
                </Label>
                <Input
                  id="seo-canonical"
                  value={value.canonical_url}
                  onChange={(e) => updateField("canonical_url", e.target.value)}
                  placeholder={`${baseUrl}/product/${effectiveSlug}`}
                  className="mt-1 font-mono text-xs"
                />
                <p className="text-[11px] text-gray-500 mt-1">
                  Leave blank to automatically canonicalize to {baseUrl}/product/{effectiveSlug}
                </p>
              </div>
            </div>
          </TabsContent>

          {/* TAB 2: ADVANCED SOCIAL & ROBOTS */}
          <TabsContent value="social" className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="border border-gray-200 rounded-lg p-4 space-y-3 bg-gray-50/40">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-gray-700">
                  Open Graph (Facebook / WhatsApp / LinkedIn)
                </h4>
                <div>
                  <Label className="text-xs">OG Title</Label>
                  <Input
                    value={value.og_title}
                    onChange={(e) => updateField("og_title", e.target.value)}
                    placeholder={value.meta_title || productName || "Defaults to SEO Title"}
                    className="mt-1 bg-white"
                  />
                </div>
                <div>
                  <Label className="text-xs">OG Description</Label>
                  <Textarea
                    value={value.og_description}
                    onChange={(e) => updateField("og_description", e.target.value)}
                    placeholder={value.meta_description || "Defaults to Meta Description"}
                    rows={2}
                    className="mt-1 bg-white"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between">
                    <Label className="text-xs">OG Image URL</Label>
                    {images[0] && (
                      <button
                        type="button"
                        onClick={() => updateField("og_image", images[0])}
                        className="text-[11px] text-[#C53D39] hover:underline"
                      >
                        Use Primary Image
                      </button>
                    )}
                  </div>
                  <Input
                    value={value.og_image}
                    onChange={(e) => updateField("og_image", e.target.value)}
                    placeholder={images[0] || "https://revivefurniture.pk/..."}
                    className="mt-1 bg-white font-mono text-xs"
                  />
                </div>
              </div>

              <div className="border border-gray-200 rounded-lg p-4 space-y-3 bg-gray-50/40">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-gray-700">
                  Twitter / X Card
                </h4>
                <div>
                  <Label className="text-xs">Twitter Title</Label>
                  <Input
                    value={value.twitter_title}
                    onChange={(e) => updateField("twitter_title", e.target.value)}
                    placeholder={value.meta_title || productName || "Defaults to SEO Title"}
                    className="mt-1 bg-white"
                  />
                </div>
                <div>
                  <Label className="text-xs">Twitter Description</Label>
                  <Textarea
                    value={value.twitter_description}
                    onChange={(e) => updateField("twitter_description", e.target.value)}
                    placeholder={value.meta_description || "Defaults to Meta Description"}
                    rows={2}
                    className="mt-1 bg-white"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between">
                    <Label className="text-xs">Twitter Image URL</Label>
                    {images[0] && (
                      <button
                        type="button"
                        onClick={() => updateField("twitter_image", images[0])}
                        className="text-[11px] text-[#C53D39] hover:underline"
                      >
                        Use Primary Image
                      </button>
                    )}
                  </div>
                  <Input
                    value={value.twitter_image}
                    onChange={(e) => updateField("twitter_image", e.target.value)}
                    placeholder={images[0] || "https://revivefurniture.pk/..."}
                    className="mt-1 bg-white font-mono text-xs"
                  />
                </div>
              </div>
            </div>

            <div className="border border-gray-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white">
              <div className="flex items-center gap-3">
                <Switch
                  id="robots-index"
                  checked={value.robots_index}
                  onCheckedChange={(checked) => updateField("robots_index", checked)}
                />
                <div>
                  <Label htmlFor="robots-index" className="text-xs font-semibold">
                    Allow Search Engine Indexing (index)
                  </Label>
                  <p className="text-[11px] text-gray-500">
                    When disabled (`noindex`), product is excluded from `/sitemap.xml` and Google indexing.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <Switch
                  id="robots-follow"
                  checked={value.robots_follow}
                  onCheckedChange={(checked) => updateField("robots_follow", checked)}
                />
                <div>
                  <Label htmlFor="robots-follow" className="text-xs font-semibold">
                    Follow Links (follow)
                  </Label>
                  <p className="text-[11px] text-gray-500">
                    Allows search crawlers to follow product page links.
                  </p>
                </div>
              </div>
            </div>
          </TabsContent>

          {/* TAB 3: IMAGE SEO */}
          <TabsContent value="images" className="space-y-4">
            {images.length === 0 ? (
              <div className="border border-dashed border-gray-300 rounded-lg p-8 text-center text-sm text-gray-500">
                Upload product images in the &ldquo;Product Images&rdquo; card above to configure per-image ALT Text, Title, and Description.
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between">
                  <p className="text-xs text-gray-600">
                    Search engines inspect image <code className="bg-gray-100 px-1 rounded">alt</code> and <code className="bg-gray-100 px-1 rounded">title</code> attributes. Describe the actual visible product accurately.
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const filled = mergedImageSeo.map((item, idx) => ({
                        ...item,
                        altText: item.altText || `${productName || "Revive Furniture"} - View ${idx + 1}`,
                        title: item.title || `${productName || "Revive Furniture"} Image ${idx + 1}`,
                      }))
                      updateField("image_alt_texts", filled)
                    }}
                    className="text-xs h-7 shrink-0"
                  >
                    Fill Empty ALT/Title
                  </Button>
                </div>

                <div className="space-y-3">
                  {mergedImageSeo.map((item, idx) => (
                    <div
                      key={`${item.imageUrl}-${idx}`}
                      className="grid grid-cols-1 md:grid-cols-12 gap-3 p-3 rounded-lg border border-gray-200 bg-gray-50/40 items-start"
                    >
                      <div className="md:col-span-2 flex md:flex-col items-center gap-2">
                        <img
                          src={item.imageUrl}
                          alt={item.altText || `Product view ${idx + 1}`}
                          className="w-16 h-16 rounded object-cover border border-gray-200 bg-white"
                        />
                        <span className="text-[11px] font-medium text-gray-500">Image #{idx + 1}</span>
                      </div>
                      <div className="md:col-span-5 space-y-1.5">
                        <Label className="text-[11px] text-gray-600">ALT Text (Required for Image SEO)</Label>
                        <Input
                          value={item.altText}
                          onChange={(e) => updateImageSeo(idx, { altText: e.target.value })}
                          placeholder={`${productName || "Product"} ${color ? `in ${color}` : ""} - View ${idx + 1}`}
                          className="h-8 text-xs bg-white"
                        />
                        <Label className="text-[11px] text-gray-600 block pt-1">Image Title Attribute</Label>
                        <Input
                          value={item.title || ""}
                          onChange={(e) => updateImageSeo(idx, { title: e.target.value })}
                          placeholder={`${productName || "Product"} Title`}
                          className="h-8 text-xs bg-white"
                        />
                      </div>
                      <div className="md:col-span-5 space-y-1.5">
                        <Label className="text-[11px] text-gray-600">Image Caption / Description</Label>
                        <Textarea
                          value={item.description || ""}
                          onChange={(e) => updateImageSeo(idx, { description: e.target.value })}
                          placeholder="Short factual description of what this angle/detail shows..."
                          rows={3}
                          className="text-xs bg-white"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </TabsContent>

          {/* TAB 4: RELATED SEARCH TERMS, FAQS & INTERNAL LINKS */}
          <TabsContent value="faqs" className="space-y-6">
            <KeywordListInput
              label="Related Search Terms / Buyer Questions"
              placeholder="e.g., office chair price in lahore, ergonomic mesh chair dimensions..."
              items={value.related_search_terms}
              onChange={(next) => updateField("related_search_terms", next)}
            />

            {/* FAQ Builder */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-gray-700">
                    Product FAQs (Generates FAQPage JSON-LD)
                  </h4>
                  <p className="text-[11px] text-gray-500">
                    Displayed cleanly in Product Tabs and emitted as structured FAQPage schema when present.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => updateField("faqs", [...value.faqs, { question: "", answer: "" }])}
                  className="h-8 text-xs"
                >
                  <Plus className="w-3.5 h-3.5 mr-1" />
                  Add FAQ
                </Button>
              </div>

              {value.faqs.length === 0 ? (
                <p className="text-xs text-gray-500 border border-dashed border-gray-200 rounded-md p-4 text-center">
                  No FAQs added yet. Add 3–6 helpful buyer questions &amp; answers grounded in real product specs.
                </p>
              ) : (
                <div className="space-y-3">
                  {value.faqs.map((faq, idx) => (
                    <div key={idx} className="border border-gray-200 rounded-lg p-3 space-y-2 bg-gray-50/40">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-gray-500">FAQ #{idx + 1}</span>
                        <button
                          type="button"
                          onClick={() => updateField("faqs", value.faqs.filter((_, i) => i !== idx))}
                          className="text-xs text-red-600 hover:underline flex items-center gap-1"
                        >
                          <Trash2 className="w-3 h-3" />
                          Remove
                        </button>
                      </div>
                      <Input
                        value={faq.question}
                        onChange={(e) => {
                          const next = [...value.faqs]
                          next[idx] = { ...next[idx], question: e.target.value }
                          updateField("faqs", next)
                        }}
                        placeholder="Question (e.g., Is this chair suitable for 8+ hour office work?)"
                        className="text-xs bg-white"
                      />
                      <Textarea
                        value={faq.answer}
                        onChange={(e) => {
                          const next = [...value.faqs]
                          next[idx] = { ...next[idx], answer: e.target.value }
                          updateField("faqs", next)
                        }}
                        placeholder="Factual answer grounded in material, dimensions, and catalog specs..."
                        rows={2}
                        className="text-xs bg-white"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Internal Links Builder */}
            <div className="space-y-3 pt-4 border-t border-gray-100">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-gray-700">
                    Internal Links (Categories, Related Products, Blogs)
                  </h4>
                  <p className="text-[11px] text-gray-500">
                    Use relative paths like <code className="bg-gray-100 px-1 rounded">/category/office-chairs</code> or{" "}
                    <code className="bg-gray-100 px-1 rounded">/blog/...</code>
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    updateField("internal_links", [
                      ...value.internal_links,
                      {
                        targetType: "category",
                        targetId: "",
                        targetTitle: "",
                        targetUrl: "/category/",
                        anchorText: "",
                        relevanceReason: "Manual editorial link",
                      },
                    ])
                  }
                  className="h-8 text-xs"
                >
                  <Plus className="w-3.5 h-3.5 mr-1" />
                  Add Link
                </Button>
              </div>

              {value.internal_links.length > 0 && (
                <div className="space-y-2">
                  {value.internal_links.map((lnk, idx) => (
                    <div key={idx} className="grid grid-cols-1 md:grid-cols-12 gap-2 p-3 border border-gray-200 rounded-lg bg-gray-50/40 items-center">
                      <div className="md:col-span-2">
                        <Select
                          value={lnk.targetType}
                          onValueChange={(v: "category" | "product" | "blog") => {
                            const next = [...value.internal_links]
                            next[idx] = { ...next[idx], targetType: v }
                            updateField("internal_links", next)
                          }}
                        >
                          <SelectTrigger className="h-8 text-xs bg-white">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="category">Category</SelectItem>
                            <SelectItem value="product">Product</SelectItem>
                            <SelectItem value="blog">Blog</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="md:col-span-4">
                        <Input
                          value={lnk.anchorText}
                          onChange={(e) => {
                            const next = [...value.internal_links]
                            next[idx] = { ...next[idx], anchorText: e.target.value }
                            updateField("internal_links", next)
                          }}
                          placeholder="Anchor text"
                          className="h-8 text-xs bg-white"
                        />
                      </div>
                      <div className="md:col-span-5">
                        <Input
                          value={lnk.targetUrl}
                          onChange={(e) => {
                            const next = [...value.internal_links]
                            next[idx] = { ...next[idx], targetUrl: e.target.value }
                            updateField("internal_links", next)
                          }}
                          placeholder="/category/office-chairs"
                          className="h-8 text-xs bg-white font-mono"
                        />
                      </div>
                      <div className="md:col-span-1 flex justify-end">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            updateField("internal_links", value.internal_links.filter((_, i) => i !== idx))
                          }
                          className="h-8 w-8 p-0 text-red-600 hover:bg-red-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </TabsContent>

          {/* TAB 5: GOOGLE SERP & SCHEMA PREVIEW */}
          <TabsContent value="preview" className="space-y-5">
            <div className="border border-gray-200 rounded-lg p-4 bg-white space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                Google Search Snippet Preview
              </p>
              <div className="max-w-2xl space-y-1 pt-1">
                <div className="text-xs text-gray-600 font-poppins truncate">
                  {baseUrl} › product › {effectiveSlug}
                </div>
                <div className="text-lg text-[#1a0dab] font-medium leading-snug line-clamp-1">
                  {value.meta_title.trim() || `${productName || "Product Name"} | Revive Furniture`}
                </div>
                <div className="text-xs text-gray-600 leading-relaxed line-clamp-2">
                  {value.meta_description.trim() ||
                    shortDescription ||
                    "Add a compelling 140–160 character meta description to control how this product appears on Google."}
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-gray-700">
                JSON-LD Structured Data Preview (Product + BreadcrumbList{schemaPreview.faq ? " + FAQPage" : ""})
              </p>
              <pre className="p-3 rounded-lg border border-gray-200 bg-gray-900 text-gray-100 text-[11px] overflow-x-auto max-h-72 font-mono">
                {JSON.stringify(
                  schemaPreview.faq
                    ? [schemaPreview.product, schemaPreview.breadcrumb, schemaPreview.faq]
                    : [schemaPreview.product, schemaPreview.breadcrumb],
                  null,
                  2,
                )}
              </pre>
            </div>
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  )
}

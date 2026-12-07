"use client"

import { useMemo, useState } from "react"
import { Copy, Image as ImageIcon, Plus, Sparkles, Trash2, Upload, X } from "lucide-react"
import Image from "next/image"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { evaluateCategorySeoQuality } from "@/lib/seo/scoring"
import type { SeoFaqItem, SeoInternalLinkSuggestion, SeoSource } from "@/lib/seo/types"

export interface CategoryFormState {
  name: string
  slug: string
  description: string
  image_url: string
  parent_id: string
  sort_order: number
  is_active: boolean
  seo_source: SeoSource
  seo_title: string
  meta_description: string
  focus_keyword: string
  secondary_keywords: string
  long_tail_keywords: string
  semantic_keywords: string
  search_intent: string
  short_intro: string
  seo_content_html: string
  faqs: SeoFaqItem[]
  related_search_terms: string
  canonical_url: string
  og_title: string
  og_description: string
  og_image: string
  twitter_title: string
  twitter_description: string
  twitter_image: string
  robots_index: boolean
  robots_follow: boolean
  internal_links: SeoInternalLinkSuggestion[]
}

export function createEmptyCategoryFormState(): CategoryFormState {
  return {
    name: "",
    slug: "",
    description: "",
    image_url: "",
    parent_id: "",
    sort_order: 0,
    is_active: true,
    seo_source: "manual",
    seo_title: "",
    meta_description: "",
    focus_keyword: "",
    secondary_keywords: "",
    long_tail_keywords: "",
    semantic_keywords: "",
    search_intent: "Commercial Investigation",
    short_intro: "",
    seo_content_html: "",
    faqs: [],
    related_search_terms: "",
    canonical_url: "",
    og_title: "",
    og_description: "",
    og_image: "",
    twitter_title: "",
    twitter_description: "",
    twitter_image: "",
    robots_index: true,
    robots_follow: true,
    internal_links: [],
  }
}

export function splitCommaKeywords(input: string): string[] {
  return input
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
}

function slugifyCat(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

interface CategoryFormTabsProps {
  formData: CategoryFormState
  setFormData: React.Dispatch<React.SetStateAction<CategoryFormState>>
  allCategories: Array<{ id: string; name: string }>
  currentCategoryId?: string
  uploadingImage: boolean
  onImageUpload: (e: React.ChangeEvent<HTMLInputElement>) => void
  aiSeo?: any | null
  mode: "add" | "edit"
}

export default function CategoryFormTabs({
  formData,
  setFormData,
  allCategories,
  currentCategoryId,
  uploadingImage,
  onImageUpload,
  aiSeo,
  mode,
}: CategoryFormTabsProps) {
  const [showAiPreview, setShowAiPreview] = useState(false)
  const effectiveSlug = slugifyCat(formData.slug || formData.name || "category") || "category"
  const categoryUrl = `https://revivefurniture.pk/category/${effectiveSlug}`

  const liveScore = useMemo(() => {
    const isAi = formData.seo_source === "ai" && aiSeo
    return evaluateCategorySeoQuality({
      categoryName: formData.name || "Category",
      categoryUrl,
      seoTitle: isAi ? aiSeo.seoTitle || "" : formData.seo_title,
      metaDescription: isAi ? aiSeo.metaDescription || "" : formData.meta_description,
      focusKeyword: isAi ? aiSeo.focusKeyword || "" : formData.focus_keyword,
      secondaryKeywords: isAi ? aiSeo.secondaryKeywords || [] : splitCommaKeywords(formData.secondary_keywords),
      longTailKeywords: isAi ? aiSeo.longTailKeywords || [] : splitCommaKeywords(formData.long_tail_keywords),
      shortIntro: isAi ? aiSeo.shortIntro || "" : formData.short_intro,
      seoContentHtml: isAi ? aiSeo.seoContentHtml || "" : formData.seo_content_html,
      ogTitle: isAi ? aiSeo.ogTitle || "" : formData.og_title || formData.seo_title,
      ogDescription: isAi ? aiSeo.ogDescription || "" : formData.og_description || formData.meta_description,
      robotsIndex: formData.robots_index,
      faqsCount: isAi ? (aiSeo.faqs || []).length : formData.faqs.length,
      internalLinksCount: isAi ? (aiSeo.internalLinks || []).length : formData.internal_links.length,
    })
  }, [formData, aiSeo, categoryUrl])

  const copyAiIntoManual = () => {
    if (!aiSeo) return
    setFormData((prev) => ({
      ...prev,
      seo_title: aiSeo.seoTitle || prev.seo_title,
      meta_description: aiSeo.metaDescription || prev.meta_description,
      focus_keyword: aiSeo.focusKeyword || prev.focus_keyword,
      secondary_keywords: (aiSeo.secondaryKeywords || []).join(", "),
      long_tail_keywords: (aiSeo.longTailKeywords || []).join(", "),
      semantic_keywords: (aiSeo.semanticKeywords || []).join(", "),
      search_intent: aiSeo.searchIntent || prev.search_intent,
      short_intro: aiSeo.shortIntro || prev.short_intro,
      seo_content_html: aiSeo.seoContentHtml || prev.seo_content_html,
      faqs: Array.isArray(aiSeo.faqs) ? aiSeo.faqs : prev.faqs,
      related_search_terms: (aiSeo.relatedSearchTerms || []).join(", "),
      og_title: aiSeo.ogTitle || prev.og_title,
      og_description: aiSeo.ogDescription || prev.og_description,
      twitter_title: aiSeo.twitterTitle || prev.twitter_title,
      twitter_description: aiSeo.twitterDescription || prev.twitter_description,
      internal_links: Array.isArray(aiSeo.internalLinks) ? aiSeo.internalLinks : prev.internal_links,
    }))
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-gray-100">
        <div className="flex items-center gap-2">
          <Label className="text-xs font-semibold text-gray-600">Active SEO Source:</Label>
          <Select
            value={formData.seo_source}
            onValueChange={(val: SeoSource) => setFormData((prev) => ({ ...prev, seo_source: val }))}
          >
            <SelectTrigger className="w-[180px] h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="manual">Manual SEO</SelectItem>
              <SelectItem value="ai">AI SEO {aiSeo ? "(Ready)" : "(None yet)"}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-2">
          <Badge
            className={`text-xs tabular-nums ${
              liveScore.total >= 75
                ? "bg-emerald-100 text-emerald-800"
                : liveScore.total >= 50
                  ? "bg-amber-100 text-amber-800"
                  : "bg-red-100 text-red-800"
            }`}
          >
            Category SEO: {liveScore.total}/100
          </Badge>
          {mode === "edit" && aiSeo && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={copyAiIntoManual}
              className="h-7 text-xs"
            >
              <Copy className="w-3 h-3 mr-1" />
              Copy AI to Manual
            </Button>
          )}
        </div>
      </div>

      {mode === "edit" && aiSeo && (
        <div className="rounded-md border border-amber-200 bg-amber-50/50 px-3 py-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-medium text-amber-900 flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 text-amber-600" />
              Stored AI Category SEO ({aiSeo.seoScore ?? "—"} pts)
            </span>
            <button
              type="button"
              onClick={() => setShowAiPreview((v) => !v)}
              className="text-amber-800 hover:underline font-medium"
            >
              {showAiPreview ? "Hide" : "Inspect"}
            </button>
          </div>
          {showAiPreview && (
            <div className="mt-2 space-y-1 text-amber-900/90">
              <p>
                <strong>AI Title:</strong> {aiSeo.seoTitle}
              </p>
              <p>
                <strong>AI Meta:</strong> {aiSeo.metaDescription}
              </p>
              <p>
                <strong>Focus KW:</strong> {aiSeo.focusKeyword} · <strong>FAQs:</strong> {aiSeo.faqs?.length || 0}
              </p>
            </div>
          )}
        </div>
      )}

      <Tabs defaultValue="general" className="space-y-4">
        <TabsList className="grid grid-cols-3 h-auto p-1 bg-gray-100">
          <TabsTrigger value="general" className="text-xs">
            General &amp; Media
          </TabsTrigger>
          <TabsTrigger value="seo" className="text-xs">
            SEO &amp; Social
          </TabsTrigger>
          <TabsTrigger value="guide" className="text-xs">
            Guide, FAQs &amp; Links
          </TabsTrigger>
        </TabsList>

        <TabsContent value="general" className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label className="font-poppins text-xs">Category Name *</Label>
              <Input
                value={formData.name}
                onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))}
                placeholder="Enter category name"
                className="mt-1"
              />
            </div>
            <div>
              <div className="flex items-center justify-between">
                <Label className="font-poppins text-xs">Editable Slug</Label>
                <button
                  type="button"
                  onClick={() => setFormData((prev) => ({ ...prev, slug: slugifyCat(prev.name) }))}
                  className="text-[11px] text-[#C53D39] hover:underline"
                >
                  From Name
                </button>
              </div>
              <Input
                value={formData.slug}
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    slug: e.target.value.toLowerCase().replace(/\s+/g, "-"),
                  }))
                }
                placeholder={slugifyCat(formData.name) || "office-chairs"}
                className="mt-1"
              />
              <p className="text-[10px] text-gray-500 font-mono truncate mt-0.5">{categoryUrl}</p>
            </div>
          </div>

          <div>
            <Label className="font-poppins text-xs">Short Category Description</Label>
            <Textarea
              value={formData.description}
              onChange={(e) => setFormData((prev) => ({ ...prev, description: e.target.value }))}
              placeholder="Enter category description"
              rows={2}
              className="mt-1"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
            <div>
              <Label className="font-poppins text-xs">Parent Category</Label>
              <Select
                value={formData.parent_id || "none"}
                onValueChange={(v) => setFormData((prev) => ({ ...prev, parent_id: v === "none" ? "" : v }))}
              >
                <SelectTrigger className="mt-1 h-9 text-xs">
                  <SelectValue placeholder="None (Top-level)" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None (Top-level)</SelectItem>
                  {allCategories
                    .filter((c) => c.id !== currentCategoryId)
                    .map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label className="font-poppins text-xs">Sort Order</Label>
              <Input
                type="number"
                value={formData.sort_order}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, sort_order: Number.parseInt(e.target.value, 10) || 0 }))
                }
                className="mt-1 h-9"
              />
            </div>

            <div className="flex items-center gap-2 pt-5">
              <Switch
                checked={formData.is_active}
                onCheckedChange={(checked) => setFormData((prev) => ({ ...prev, is_active: checked }))}
              />
              <Label className="text-xs">Active on Storefront</Label>
            </div>
          </div>

          <div>
            <Label className="font-poppins text-xs">Category Image</Label>
            <div className="mt-1">
              {formData.image_url ? (
                <div className="relative">
                  <Image
                    src={formData.image_url}
                    alt="Category preview"
                    width={300}
                    height={140}
                    className="w-full h-32 object-cover rounded-lg border"
                  />
                  <button
                    type="button"
                    onClick={() => setFormData((prev) => ({ ...prev, image_url: "" }))}
                    className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full w-6 h-6 flex items-center justify-center hover:bg-red-600"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <div className="border-2 border-dashed border-gray-300 rounded-lg p-4 text-center">
                  <Upload className="w-6 h-6 text-gray-400 mx-auto mb-1.5" />
                  <input
                    type="file"
                    accept="image/*"
                    onChange={onImageUpload}
                    className="hidden"
                    id={`cat-img-upload-${mode}`}
                    disabled={uploadingImage}
                  />
                  <Button asChild variant="outline" size="sm" disabled={uploadingImage}>
                    <label htmlFor={`cat-img-upload-${mode}`} className="cursor-pointer">
                      {uploadingImage ? "Uploading..." : "Choose Category Image"}
                    </label>
                  </Button>
                </div>
              )}
            </div>
          </div>
        </TabsContent>

        <TabsContent value="seo" className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label className="text-xs">SEO Title ({formData.seo_title.length}/60)</Label>
              <Input
                value={formData.seo_title}
                onChange={(e) => setFormData((prev) => ({ ...prev, seo_title: e.target.value }))}
                placeholder="e.g., Buy Office Chairs in Pakistan | Revive Furniture"
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-xs">Focus Keyword</Label>
              <Input
                value={formData.focus_keyword}
                onChange={(e) => setFormData((prev) => ({ ...prev, focus_keyword: e.target.value }))}
                placeholder="e.g., office chairs Pakistan"
                className="mt-1"
              />
            </div>
          </div>

          <div>
            <Label className="text-xs">Meta Description ({formData.meta_description.length}/160)</Label>
            <Textarea
              value={formData.meta_description}
              onChange={(e) => setFormData((prev) => ({ ...prev, meta_description: e.target.value }))}
              rows={2}
              placeholder="Concise 140–160 char category meta description..."
              className="mt-1"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label className="text-xs">Secondary Keywords (comma-separated)</Label>
              <Input
                value={formData.secondary_keywords}
                onChange={(e) => setFormData((prev) => ({ ...prev, secondary_keywords: e.target.value }))}
                placeholder="ergonomic chairs, mesh chairs, office seating"
                className="mt-1 text-xs"
              />
            </div>
            <div>
              <Label className="text-xs">Long-Tail Keywords (comma-separated)</Label>
              <Input
                value={formData.long_tail_keywords}
                onChange={(e) => setFormData((prev) => ({ ...prev, long_tail_keywords: e.target.value }))}
                placeholder="office chairs price in Lahore, ergonomic study chair"
                className="mt-1 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label className="text-xs">Semantic Keywords (comma-separated)</Label>
              <Input
                value={formData.semantic_keywords}
                onChange={(e) => setFormData((prev) => ({ ...prev, semantic_keywords: e.target.value }))}
                className="mt-1 text-xs"
              />
            </div>
            <div>
              <Label className="text-xs">Canonical URL Override</Label>
              <Input
                value={formData.canonical_url}
                onChange={(e) => setFormData((prev) => ({ ...prev, canonical_url: e.target.value }))}
                placeholder={categoryUrl}
                className="mt-1 text-xs font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <Label className="text-xs">Open Graph Title</Label>
              <Input
                value={formData.og_title}
                onChange={(e) => setFormData((prev) => ({ ...prev, og_title: e.target.value }))}
                placeholder="Defaults to SEO Title"
                className="mt-1 text-xs"
              />
            </div>
            <div>
              <Label className="text-xs">Twitter Title</Label>
              <Input
                value={formData.twitter_title}
                onChange={(e) => setFormData((prev) => ({ ...prev, twitter_title: e.target.value }))}
                placeholder="Defaults to SEO Title"
                className="mt-1 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label className="text-xs">Open Graph Description</Label>
              <Textarea
                value={formData.og_description}
                onChange={(e) => setFormData((prev) => ({ ...prev, og_description: e.target.value }))}
                rows={2}
                className="mt-1 text-xs"
              />
            </div>
            <div>
              <Label className="text-xs">Twitter Description</Label>
              <Textarea
                value={formData.twitter_description}
                onChange={(e) => setFormData((prev) => ({ ...prev, twitter_description: e.target.value }))}
                rows={2}
                className="mt-1 text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 pt-1">
            <div className="flex items-center gap-2">
              <Switch
                checked={formData.robots_index}
                onCheckedChange={(c) => setFormData((prev) => ({ ...prev, robots_index: c }))}
              />
              <Label className="text-xs">Robots Index (Sitemap &amp; Google)</Label>
            </div>
            <div className="flex items-center gap-2">
              <Switch
                checked={formData.robots_follow}
                onCheckedChange={(c) => setFormData((prev) => ({ ...prev, robots_follow: c }))}
              />
              <Label className="text-xs">Robots Follow</Label>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="guide" className="space-y-4">
          <div>
            <Label className="text-xs">Storefront Category Short Intro (100–150 words recommended)</Label>
            <Textarea
              value={formData.short_intro}
              onChange={(e) => setFormData((prev) => ({ ...prev, short_intro: e.target.value }))}
              rows={2}
              placeholder="Helpful concise introduction shown at the top of the category page..."
              className="mt-1 text-xs"
            />
          </div>

          <div>
            <Label className="text-xs">Detailed Category Buying Guide HTML (h2/h3/p/ul/li)</Label>
            <Textarea
              value={formData.seo_content_html}
              onChange={(e) => setFormData((prev) => ({ ...prev, seo_content_html: e.target.value }))}
              rows={6}
              placeholder="<h2>Choosing the Right Furniture for Your Space</h2><p>...</p>"
              className="mt-1 text-xs font-mono"
            />
          </div>

          <div>
            <Label className="text-xs">Related Search Terms (comma-separated)</Label>
            <Input
              value={formData.related_search_terms}
              onChange={(e) => setFormData((prev) => ({ ...prev, related_search_terms: e.target.value }))}
              className="mt-1 text-xs"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-semibold">Category FAQs ({formData.faqs.length})</Label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setFormData((prev) => ({ ...prev, faqs: [...prev.faqs, { question: "", answer: "" }] }))
                }
                className="h-7 text-xs"
              >
                <Plus className="w-3 h-3 mr-1" />
                Add FAQ
              </Button>
            </div>
            {formData.faqs.map((f, idx) => (
              <div key={idx} className="border rounded p-2.5 space-y-1.5 bg-gray-50/50">
                <div className="flex justify-between items-center">
                  <span className="text-[11px] font-medium text-gray-500">FAQ #{idx + 1}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setFormData((prev) => ({ ...prev, faqs: prev.faqs.filter((_, i) => i !== idx) }))
                    }
                    className="text-red-600 text-[11px]"
                  >
                    Remove
                  </button>
                </div>
                <Input
                  value={f.question}
                  onChange={(e) => {
                    const next = [...formData.faqs]
                    next[idx] = { ...next[idx], question: e.target.value }
                    setFormData((prev) => ({ ...prev, faqs: next }))
                  }}
                  placeholder="Question"
                  className="h-8 text-xs bg-white"
                />
                <Textarea
                  value={f.answer}
                  onChange={(e) => {
                    const next = [...formData.faqs]
                    next[idx] = { ...next[idx], answer: e.target.value }
                    setFormData((prev) => ({ ...prev, faqs: next }))
                  }}
                  placeholder="Answer"
                  rows={2}
                  className="text-xs bg-white"
                />
              </div>
            ))}
          </div>

          <div className="space-y-2 pt-2 border-t">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-semibold">Internal Links ({formData.internal_links.length})</Label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setFormData((prev) => ({
                    ...prev,
                    internal_links: [
                      ...prev.internal_links,
                      {
                        targetType: "product",
                        targetId: "",
                        targetTitle: "",
                        targetUrl: "/product/",
                        anchorText: "",
                        relevanceReason: "Category cross-link",
                      },
                    ],
                  }))
                }
                className="h-7 text-xs"
              >
                <Plus className="w-3 h-3 mr-1" />
                Add Link
              </Button>
            </div>
            {formData.internal_links.map((lnk, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                <Input
                  className="col-span-5 h-8 text-xs"
                  placeholder="Anchor text"
                  value={lnk.anchorText}
                  onChange={(e) => {
                    const next = [...formData.internal_links]
                    next[idx] = { ...next[idx], anchorText: e.target.value }
                    setFormData((prev) => ({ ...prev, internal_links: next }))
                  }}
                />
                <Input
                  className="col-span-6 h-8 text-xs font-mono"
                  placeholder="/product/..."
                  value={lnk.targetUrl}
                  onChange={(e) => {
                    const next = [...formData.internal_links]
                    next[idx] = { ...next[idx], targetUrl: e.target.value }
                    setFormData((prev) => ({ ...prev, internal_links: next }))
                  }}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="col-span-1 h-8 p-0 text-red-600"
                  onClick={() =>
                    setFormData((prev) => ({
                      ...prev,
                      internal_links: prev.internal_links.filter((_, i) => i !== idx),
                    }))
                  }
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
              </div>
            ))}
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}

import { getCommercialPriorityTier } from "@/lib/product-catalog-standards"
import type { GscPagePeriodMetrics, GscPerformanceReport } from "./gsc"
import { scoreSnapshot } from "./scoring"
import type { CategorySeoSnapshot, ProductSeoSnapshot, SeoSettings } from "./types"

export interface CannibalizationConflict {
  keyword: string
  severity: "high" | "medium"
  urls: Array<{
    type: "product" | "category"
    id: string
    name: string
    url: string
    seoTitle: string
  }>
  recommendation: string
}

export interface PriorityQueueItem {
  productId: string
  name: string
  slug: string
  productUrl: string
  categoryName: string | null
  priorityTier: number
  commercialTier?: number
  priorityLabel: string
  reason: string
  seoScore: number
  gscImpressions28d: number | null
  gscClicks28d: number | null
  gscPosition28d: number | null
  gscCtr28d: number | null
  cannibalizationKeyword: string | null
}

export interface PerformanceTrackerRow {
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
}

function normalizeKw(raw: string | null | undefined): string {
  return String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

function normalizeUrlPath(raw: string): string {
  try {
    if (raw.startsWith("http://") || raw.startsWith("https://")) {
      return new URL(raw).pathname.replace(/\/+$/, "").toLowerCase() || "/"
    }
  } catch {
    // fallback
  }
  return (raw.startsWith("/") ? raw : `/${raw}`).replace(/\/+$/, "").toLowerCase() || "/"
}

/**
 * Detects keyword cannibalization where multiple products or categories target
 * the exact same normalized focus keyword.
 */
export function detectKeywordCannibalization(
  products: ProductSeoSnapshot[],
  categories: CategorySeoSnapshot[] = [],
): CannibalizationConflict[] {
  const bucket = new Map<
    string,
    Array<{ type: "product" | "category"; id: string; name: string; url: string; seoTitle: string }>
  >()

  for (const p of products) {
    const kw = normalizeKw(p.focusKeyword)
    if (!kw || kw.length < 4) continue
    const list = bucket.get(kw) || []
    list.push({
      type: "product",
      id: p.productId,
      name: p.name,
      url: `/product/${p.slug}`,
      seoTitle: p.seoTitle || p.name,
    })
    bucket.set(kw, list)
  }

  for (const c of categories) {
    const kw = normalizeKw(c.focusKeyword)
    if (!kw || kw.length < 4) continue
    const list = bucket.get(kw) || []
    list.push({
      type: "category",
      id: c.categoryId,
      name: c.name,
      url: `/category/${c.slug}`,
      seoTitle: c.seoTitle || c.name,
    })
    bucket.set(kw, list)
  }

  const conflicts: CannibalizationConflict[] = []
  for (const [keyword, urls] of bucket.entries()) {
    if (urls.length < 2) continue
    const hasCategoryCollision = urls.some((u) => u.type === "category") && urls.some((u) => u.type === "product")
    conflicts.push({
      keyword,
      severity: hasCategoryCollision || urls.length >= 3 ? "high" : "medium",
      urls,
      recommendation: hasCategoryCollision
        ? `Keep the broad commercial keyword "${keyword}" on the category landing page and narrow each product page to a model-, material-, or feature-specific long-tail keyword.`
        : `Differentiate these ${urls.length} product pages by assigning unique model/material/use-case focus keywords instead of competing on "${keyword}".`,
    })
  }

  conflicts.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === "high" ? -1 : 1
    return b.urls.length - a.urls.length
  })

  return conflicts
}

function buildGscPathMap(pages: GscPagePeriodMetrics[] | undefined): Map<string, GscPagePeriodMetrics> {
  const map = new Map<string, GscPagePeriodMetrics>()
  for (const row of pages || []) {
    const path = normalizeUrlPath(row.page)
    const prev = map.get(path)
    if (!prev) {
      map.set(path, { ...row })
    } else {
      const totalImp = prev.impressions + row.impressions
      const weightedPos =
        totalImp > 0
          ? (prev.position * prev.impressions + row.position * row.impressions) / totalImp
          : prev.position
      map.set(path, {
        page: prev.page,
        clicks: prev.clicks + row.clicks,
        impressions: totalImp,
        ctr: totalImp > 0 ? Number((((prev.clicks + row.clicks) / totalImp) * 100).toFixed(2)) : 0,
        position: Number(weightedPos.toFixed(1)),
      })
    }
  }
  return map
}

/**
 * Ranks eligible products strategically using real Search Console opportunity signals
 * when available, falling back cleanly to metadata & cannibalization audits.
 */
export function buildPriorityQueue(
  products: ProductSeoSnapshot[],
  optimizedAtMap: Record<string, string>,
  settings: SeoSettings,
  gscReport: GscPerformanceReport | null,
  conflicts: CannibalizationConflict[] = [],
): PriorityQueueItem[] {
  const gsc28Map = buildGscPathMap(gscReport?.last28d?.pages)
  const conflictByProduct = new Map<string, string>()
  for (const c of conflicts) {
    for (const u of c.urls) {
      if (u.type === "product" && !conflictByProduct.has(u.id)) {
        conflictByProduct.set(u.id, c.keyword)
      }
    }
  }

  const titleCounts = new Map<string, number>()
  const descCounts = new Map<string, number>()
  for (const p of products) {
    const t = p.seoTitle.trim().toLowerCase()
    const d = p.metaDescription.trim().toLowerCase()
    if (t) titleCounts.set(t, (titleCounts.get(t) || 0) + 1)
    if (d) descCounts.set(d, (descCounts.get(d) || 0) + 1)
  }

  const nowMs = Date.now()
  const cooldownMs = Math.max(1, settings.reoptimizeAfterDays || 90) * 24 * 60 * 60 * 1000

  const items: PriorityQueueItem[] = products
    .filter((p) => {
      const ts = optimizedAtMap[p.productId]
      return !ts || nowMs - new Date(ts).getTime() >= cooldownMs
    })
    .map((p) => {
      const gsc = gscReport?.available ? gsc28Map.get(normalizeUrlPath(`/product/${p.slug}`)) : undefined
      const imp = gsc ? gsc.impressions : null
      const clicks = gsc ? gsc.clicks : null
      const pos = gsc ? gsc.position : null
      const ctr = gsc ? gsc.ctr : null
      const score = scoreSnapshot(p).total
      const conflictKw = conflictByProduct.get(p.productId) || null
      const missingTitle = !p.seoTitle.trim()
      const missingMeta = !p.metaDescription.trim()
      const duplicateMeta = Boolean(
        (p.seoTitle.trim() && (titleCounts.get(p.seoTitle.trim().toLowerCase()) || 0) > 1) ||
          (p.metaDescription.trim() && (descCounts.get(p.metaDescription.trim().toLowerCase()) || 0) > 1),
      )

      const commercialTier = getCommercialPriorityTier({
        name: p.name,
        slug: p.slug,
        sku: p.sku,
        categoryName: p.categoryName,
        categorySlug: p.categorySlug,
        allCategories: p.allCategories,
      })

      let priorityTier = 7
      let priorityLabel = "Catalog Backlog"
      let reason = "Eligible product awaiting initial SEO optimization."

      if (imp !== null && imp >= 10 && pos !== null && pos >= 5 && pos <= 30) {
        priorityTier = 1
        priorityLabel = "Striking Distance (Pos 5–30)"
        reason = `${imp} impressions at avg position ${pos} — high-ROI push toward top results.`
      } else if (imp !== null && imp >= 20 && ctr !== null && ctr < 2.0) {
        priorityTier = 2
        priorityLabel = "High Impressions, Low CTR"
        reason = `${imp} impressions with only ${ctr}% CTR — rewrite title & meta description for clicks.`
      } else if (commercialTier >= 2) {
        priorityTier = 3
        priorityLabel = "Commercial Priority (IRB / Executive / Manager)"
        reason =
          commercialTier >= 3
            ? "Hero commercial executive product (IRB-1 to IRB-7) prioritized ahead of general backlog."
            : "Commercial priority office table or manager chair prioritized ahead of general backlog."
      } else if (conflictKw) {
        priorityTier = 3
        priorityLabel = "Keyword Cannibalization"
        reason = `Competes with another page on "${conflictKw}" — assign a unique long-tail focus keyword.`
      } else if (missingTitle) {
        priorityTier = 4
        priorityLabel = "Missing SEO Title"
        reason = "No custom SEO title configured; falls back to generic template."
      } else if (missingMeta) {
        priorityTier = 5
        priorityLabel = "Missing Meta Description"
        reason = "No custom meta description configured."
      } else if (duplicateMeta) {
        priorityTier = 5
        priorityLabel = "Duplicate Metadata"
        reason = "Shares an identical SEO title or meta description with another product."
      } else if (score < 70) {
        priorityTier = 6
        priorityLabel = "Weak Content Score"
        reason = `Current editorial & technical audit score is ${score}/100.`
      }

      return {
        productId: p.productId,
        name: p.name,
        slug: p.slug,
        productUrl: `/product/${p.slug}`,
        categoryName: p.categoryName,
        priorityTier,
        commercialTier,
        priorityLabel,
        reason,
        seoScore: score,
        gscImpressions28d: imp,
        gscClicks28d: clicks,
        gscPosition28d: pos,
        gscCtr28d: ctr,
        cannibalizationKeyword: conflictKw,
      }
    })

  items.sort((a, b) => {
    if (a.priorityTier !== b.priorityTier) return a.priorityTier - b.priorityTier
    if ((b.commercialTier || 0) !== (a.commercialTier || 0)) {
      return (b.commercialTier || 0) - (a.commercialTier || 0)
    }
    if ((b.gscImpressions28d || 0) !== (a.gscImpressions28d || 0)) {
      return (b.gscImpressions28d || 0) - (a.gscImpressions28d || 0)
    }
    if (a.seoScore !== b.seoScore) return a.seoScore - b.seoScore
    return a.name.localeCompare(b.name)
  })

  return items
}

export function buildPerformanceTrackerRows(
  products: ProductSeoSnapshot[],
  optimizedAtMap: Record<string, string>,
  gscReport: GscPerformanceReport | null,
  conflicts: CannibalizationConflict[],
): PerformanceTrackerRow[] {
  const curMap = buildGscPathMap(gscReport?.last28d?.pages)
  const prevMap = buildGscPathMap(gscReport?.prev28d?.pages)
  const conflictProductIds = new Set<string>()
  for (const c of conflicts) {
    for (const u of c.urls) {
      if (u.type === "product") conflictProductIds.add(u.id)
    }
  }

  const nowMs = Date.now()
  const rows: PerformanceTrackerRow[] = products.map((p) => {
    const path = normalizeUrlPath(`/product/${p.slug}`)
    const cur = gscReport?.available ? curMap.get(path) : undefined
    const prev = gscReport?.available ? prevMap.get(path) : undefined
    const lastOpt = optimizedAtMap[p.productId] || null
    const daysSince = lastOpt ? Math.max(0, Math.floor((nowMs - new Date(lastOpt).getTime()) / (24 * 60 * 60 * 1000))) : null
    const score = scoreSnapshot(p).total
    const cannibalizationFlag = conflictProductIds.has(p.productId)

    const indexingStatus: PerformanceTrackerRow["indexingStatus"] =
      p.robotsIndex === false
        ? "noindex"
        : daysSince !== null && daysSince < 21
          ? "awaiting_crawl_window"
          : "indexable"

    const positionDelta =
      cur && prev ? Number((prev.position - cur.position).toFixed(1)) : null // positive = moved UP in Google!
    const ctrDelta =
      cur && prev ? Number((cur.ctr - prev.ctr).toFixed(2)) : null

    let recommendation = "Collect 28 days of Search Console data before making further changes."
    if (p.robotsIndex === false) {
      recommendation = "Product is set to noindex — enable indexing if it should rank in Google."
    } else if (cannibalizationFlag) {
      recommendation = "Differentiate focus keyword to eliminate cannibalization with sibling pages."
    } else if (daysSince !== null && daysSince < 21) {
      recommendation = `Wait for recrawl window (${21 - daysSince}d left) before judging ranking impact.`
    } else if (cur && cur.impressions >= 20 && cur.ctr < 2) {
      recommendation = "High impressions, low CTR — test a sharper title/meta with clear PKR value & intent."
    } else if (cur && cur.impressions >= 10 && cur.position >= 5 && cur.position <= 30) {
      recommendation = "Striking distance (pos 5–30) — add unique buyer specs, internal links & accurate FAQs."
    } else if (positionDelta !== null && positionDelta <= -3) {
      recommendation = "Position dropped — review SERP competitors and check canonical/internal linking."
    } else if (!lastOpt && score < 70) {
      recommendation = "Unoptimized thin page — run prioritized optimization with verified product specs."
    } else if (positionDelta !== null && positionDelta >= 2) {
      recommendation = "Trending up — monitor conversions and strengthen internal links from category page."
    } else if (!gscReport?.available) {
      recommendation = "Connect Google Search Console in Integrations & Config for live ranking tracking."
    }

    return {
      productId: p.productId,
      name: p.name,
      slug: p.slug,
      productUrl: `/product/${p.slug}`,
      targetKeyword: p.focusKeyword || "(not set)",
      seoSource: p.seoSource,
      seoScore: score,
      robotsIndex: p.robotsIndex,
      inSitemap: p.robotsIndex !== false && Boolean(p.slug),
      lastOptimizedAt: lastOpt,
      daysSinceOptimization: daysSince,
      indexingStatus,
      prevPosition: prev ? prev.position : null,
      currentPosition: cur ? cur.position : null,
      positionDelta,
      prevImpressions: prev ? prev.impressions : null,
      currentImpressions: cur ? cur.impressions : null,
      prevClicks: prev ? prev.clicks : null,
      currentClicks: cur ? cur.clicks : null,
      prevCtr: prev ? prev.ctr : null,
      currentCtr: cur ? cur.ctr : null,
      ctrDelta,
      cannibalizationFlag,
      recommendation,
    }
  })

  rows.sort((a, b) => {
    if ((b.currentImpressions || 0) !== (a.currentImpressions || 0)) {
      return (b.currentImpressions || 0) - (a.currentImpressions || 0)
    }
    if (a.cannibalizationFlag !== b.cannibalizationFlag) return a.cannibalizationFlag ? -1 : 1
    return (b.daysSinceOptimization === null ? -1 : 1) - (a.daysSinceOptimization === null ? -1 : 1)
  })

  return rows
}

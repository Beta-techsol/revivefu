import { revalidatePath } from "next/cache"
import { sql } from "@/lib/db"
import { getEligibleTargetProducts, isProductEligibleForTargetCategories } from "./categories"
import {
  buildIntegrationSummary,
  ensureSeoSchema,
  generateUuid,
  getInMemorySeoStore,
  getPakistanDateString,
  getSeoSettings,
  hasDatabaseUrl,
  safeJsonParse,
} from "./db"
import { generateProductSeoWithGemini } from "./gemini"
import { getIntegrationRow } from "./google-oauth"
import { fetchCatalogLinkContext, gatherProductResearch } from "./keyword-research"
import { scoreGeneratedPayload, scoreSnapshot } from "./scoring"
import { redactErrorMessage, sanitizeInternalPath, sanitizePlainText, sanitizeSeoHtml } from "./security"
import { runTechnicalSeoAudit } from "./technical-audit"
import type {
  DailyRunRecord,
  GeneratedSeoPayload,
  IntegrationStatus,
  OptimizationHistoryRecord,
  ProductSeoSnapshot,
  SeoQualityScore,
  SeoSettings,
} from "./types"

function mapDbRunRow(row: any): DailyRunRecord {
  const beforeSnapshot = safeJsonParse<ProductSeoSnapshot>(row.before_snapshot, {} as ProductSeoSnapshot)
  const generatedPayload = safeJsonParse<GeneratedSeoPayload | null>(row.generated_payload, null)
  const validationReport = safeJsonParse<any>(row.validation_report, {})
  return {
    id: String(row.id),
    runDate:
      row.run_date instanceof Date
        ? row.run_date.toISOString().split("T")[0]
        : String(row.run_date || "").slice(0, 10),
    productId: String(row.product_id),
    status: row.status,
    selectionReason: row.selection_reason || null,
    aiProvider: row.ai_provider || "google-gemini",
    aiModel: row.ai_model || "gemini-4-hydrogen",
    gscUsed: Boolean(row.gsc_used),
    ga4Used: Boolean(row.ga4_used),
    beforeSnapshot,
    generatedPayload,
    scoreBefore: Number(row.score_before) || 0,
    scoreAfter: Number(row.score_after) || 0,
    scoreBeforeBreakdown: validationReport?.scoreBeforeBreakdown || null,
    scoreAfterBreakdown: validationReport?.scoreAfterBreakdown || null,
    technicalAudit: validationReport?.technicalAudit || null,
    research: validationReport?.research || null,
    errorMessage: row.error_message || null,
    initiatedBy: row.initiated_by || null,
    approvedBy: row.approved_by || null,
    startedAt: row.started_at ? new Date(row.started_at).toISOString() : new Date().toISOString(),
    completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null,
    approvedAt: row.approved_at ? new Date(row.approved_at).toISOString() : null,
  }
}

async function getProductOptimizationTimestamps(): Promise<Record<string, string>> {
  await ensureSeoSchema()
  const map: Record<string, string> = {}

  if (!hasDatabaseUrl) {
    const store = getInMemorySeoStore()
    for (const [pid, meta] of Object.entries(store.metadata)) {
      if (meta?.lastOptimizedAt) map[pid] = meta.lastOptimizedAt
    }
    return map
  }

  const rows = await sql`
    SELECT product_id::text as product_id, last_optimized_at
    FROM seo_metadata
    WHERE last_optimized_at IS NOT NULL
  `
  for (const r of rows || []) {
    map[String(r.product_id)] = new Date(r.last_optimized_at).toISOString()
  }
  return map
}

async function overlayInMemoryMetadata(products: ProductSeoSnapshot[]): Promise<ProductSeoSnapshot[]> {
  if (hasDatabaseUrl) return products
  const store = getInMemorySeoStore()
  return products.map((p) => {
    const m = store.metadata[p.productId]
    const links = store.internalLinks[p.productId] || []
    if (!m && links.length === 0) return p
    return {
      ...p,
      seoTitle: m?.seoTitle ?? p.seoTitle,
      metaDescription: m?.metaDescription ?? p.metaDescription,
      focusKeyword: m?.focusKeyword ?? p.focusKeyword,
      secondaryKeywords: m?.secondaryKeywords ?? p.secondaryKeywords,
      longTailKeywords: m?.longTailKeywords ?? p.longTailKeywords,
      shortDescription: m?.shortDescription ?? p.shortDescription,
      description: m?.optimizedDescription ?? p.description,
      imageAltTexts: m?.imageAltTexts ?? p.imageAltTexts,
      faqs: m?.faqs ?? p.faqs,
      internalLinks: links.filter((l) => l.isApproved),
    }
  })
}

export async function getIntegrationsSummary(): Promise<IntegrationStatus[]> {
  const settings = await getSeoSettings()
  const gscRow = await getIntegrationRow("gsc")
  const ga4Row = await getIntegrationRow("ga4")
  return buildIntegrationSummary(settings.geminiModel, gscRow, ga4Row)
}

export async function getTodayRun(todayDate?: string): Promise<DailyRunRecord | null> {
  await ensureSeoSchema()
  const dateStr = todayDate || getPakistanDateString()

  if (!hasDatabaseUrl) {
    const store = getInMemorySeoStore()
    const active = store.dailyRuns.find(
      (r) => r.runDate === dateStr && ["processing", "awaiting_approval", "approved"].includes(r.status),
    )
    if (active) return active
    const latest = store.dailyRuns.filter((r) => r.runDate === dateStr).slice(-1)[0]
    return latest || null
  }

  const rows = await sql`
    SELECT *
    FROM seo_daily_runs
    WHERE run_date = ${dateStr}::date
    ORDER BY
      CASE status
        WHEN 'approved' THEN 1
        WHEN 'awaiting_approval' THEN 2
        WHEN 'processing' THEN 3
        ELSE 4
      END ASC,
      started_at DESC
    LIMIT 1
  `
  return rows && rows.length > 0 ? mapDbRunRow(rows[0]) : null
}

/**
 * Selects the single highest-priority Office Furniture product using the strict ranking priority:
 * 1. Missing SEO title
 * 2. Missing meta description
 * 3. Duplicate metadata
 * 4. Weak or incomplete SEO
 * 5. Never previously optimized by this engine
 */
export function selectNextEligibleProduct(
  products: ProductSeoSnapshot[],
  optimizedAtMap: Record<string, string>,
  settings: SeoSettings,
  explicitProductId?: string | null,
): { product: ProductSeoSnapshot; reason: string } | null {
  if (products.length === 0) return null

  if (explicitProductId) {
    const match = products.find((p) => p.productId === explicitProductId)
    if (match) {
      return { product: match, reason: "Explicitly selected by admin for re-optimization." }
    }
  }

  // Detect duplicate titles & descriptions across eligible catalog
  const titleCounts = new Map<string, number>()
  const descCounts = new Map<string, number>()
  for (const p of products) {
    const t = p.seoTitle.trim().toLowerCase()
    const d = p.metaDescription.trim().toLowerCase()
    if (t) titleCounts.set(t, (titleCounts.get(t) || 0) + 1)
    if (d) descCounts.set(d, (descCounts.get(d) || 0) + 1)
  }

  const nowMs = Date.now()
  const cooldownMs = settings.reoptimizeAfterDays * 24 * 60 * 60 * 1000

  const unoptimized = products.filter((p) => !optimizedAtMap[p.productId])
  const pool =
    unoptimized.length > 0
      ? unoptimized
      : products.filter((p) => {
          const ts = optimizedAtMap[p.productId]
          return !ts || nowMs - new Date(ts).getTime() >= cooldownMs
        })

  if (pool.length === 0) {
    return null
  }

  const scoredPool = pool.map((p) => {
    const missingTitle = !p.seoTitle.trim()
    const missingMeta = !p.metaDescription.trim()
    const tKey = p.seoTitle.trim().toLowerCase()
    const dKey = p.metaDescription.trim().toLowerCase()
    const duplicateMeta = Boolean((tKey && (titleCounts.get(tKey) || 0) > 1) || (dKey && (descCounts.get(dKey) || 0) > 1))
    const quality = scoreSnapshot(p)
    const weakSeo = quality.total < 70
    const neverOptimized = !optimizedAtMap[p.productId]

    let priorityTier = 5
    let reason = "Previously unoptimized Office Furniture product."

    if (missingTitle) {
      priorityTier = 1
      reason = "Priority 1: Missing custom SEO title."
    } else if (missingMeta) {
      priorityTier = 2
      reason = "Priority 2: Missing meta description."
    } else if (duplicateMeta) {
      priorityTier = 3
      reason = "Priority 3: Duplicate SEO title or meta description detected."
    } else if (weakSeo) {
      priorityTier = 4
      reason = `Priority 4: Weak or incomplete SEO score (${quality.total}/100).`
    } else if (neverOptimized) {
      priorityTier = 5
      reason = "Priority 5: Not yet optimized by Revive AI SEO Center."
    }

    return { product: p, priorityTier, score: quality.total, reason }
  })

  scoredPool.sort((a, b) => {
    if (a.priorityTier !== b.priorityTier) return a.priorityTier - b.priorityTier
    if (a.score !== b.score) return a.score - b.score
    return a.product.name.localeCompare(b.product.name)
  })

  const chosen = scoredPool[0]
  return { product: chosen.product, reason: chosen.reason }
}

export async function getSeoDashboardOverview() {
  await ensureSeoSchema()
  const settings = await getSeoSettings()
  const { resolution, products: rawProducts } = await getEligibleTargetProducts(settings)
  const products = await overlayInMemoryMetadata(rawProducts)
  const optimizedMap = await getProductOptimizationTimestamps()
  const todayDate = getPakistanDateString()
  const todayRun = await getTodayRun(todayDate)
  const integrations = await getIntegrationsSummary()
  const history = await getOptimizationHistory(10)

  const optimizedCount = products.filter((p) => Boolean(optimizedMap[p.productId])).length
  const remainingCount = Math.max(0, products.length - optimizedCount)
  const nextCandidate = selectNextEligibleProduct(products, optimizedMap, settings)

  const lastApproved = history.find((h) => h.approvalStatus === "approved") || null

  return {
    todayDate,
    timezone: "Asia/Karachi",
    alreadyCompletedToday: todayRun?.status === "approved",
    todayRun,
    counts: {
      totalEligible: products.length,
      optimized: optimizedCount,
      remaining: remainingCount,
    },
    categoryTree: {
      roots: resolution.rootCategories,
      included: resolution.includedCategories,
      excludedCount: resolution.excludedCategoryIds.length,
    },
    nextCandidate: nextCandidate
      ? {
          productId: nextCandidate.product.productId,
          name: nextCandidate.product.name,
          slug: nextCandidate.product.slug,
          categoryName: nextCandidate.product.categoryName,
          reason: nextCandidate.reason,
          currentScore: scoreSnapshot(nextCandidate.product).total,
        }
      : null,
    lastOptimizedProduct: lastApproved,
    recentHistory: history,
    integrations,
    settings,
  }
}

export async function runDailySeoOptimization(params: {
  adminEmail: string
  reoptimizeProductId?: string | null
}): Promise<{
  status: "completed_today" | "awaiting_approval" | "in_progress" | "no_eligible_products"
  message: string
  run?: DailyRunRecord
}> {
  await ensureSeoSchema()
  const settings = await getSeoSettings()
  const todayDate = getPakistanDateString()

  // Clear stale processing locks older than 3 minutes so failed/timed-out requests do not block retries
  if (hasDatabaseUrl) {
    await sql`
      UPDATE seo_daily_runs
      SET status = 'failed',
          error_message = 'Execution timed out before completion; safely released for retry.',
          completed_at = NOW(),
          updated_at = NOW()
      WHERE run_date = ${todayDate}::date
        AND status = 'processing'
        AND started_at < NOW() - INTERVAL '3 minutes'
    `
  } else {
    const store = getInMemorySeoStore()
    for (const r of store.dailyRuns) {
      if (
        r.runDate === todayDate &&
        r.status === "processing" &&
        Date.now() - new Date(r.startedAt).getTime() > 3 * 60 * 1000
      ) {
        r.status = "failed"
        r.errorMessage = "Execution timed out before completion; safely released for retry."
        r.completedAt = new Date().toISOString()
      }
    }
  }

  // Check existing today state before acquiring lock
  const existingToday = await getTodayRun(todayDate)
  if (existingToday) {
    if (existingToday.status === "approved") {
      return {
        status: "completed_today",
        message: "Today's SEO optimization has already been completed.",
        run: existingToday,
      }
    }
    if (existingToday.status === "awaiting_approval") {
      return {
        status: "awaiting_approval",
        message: "Today's candidate has already been analyzed and is awaiting your approval.",
        run: existingToday,
      }
    }
    if (existingToday.status === "processing") {
      return {
        status: "in_progress",
        message: "An optimization run is already in progress for today. Please wait a moment.",
        run: existingToday,
      }
    }
  }

  // Resolve eligible Office Furniture products
  const { resolution, products: rawProducts } = await getEligibleTargetProducts(settings)
  const products = await overlayInMemoryMetadata(rawProducts)
  const optimizedMap = await getProductOptimizationTimestamps()

  if (params.reoptimizeProductId) {
    const eligibilityCheck = await isProductEligibleForTargetCategories(params.reoptimizeProductId, settings)
    if (!eligibilityCheck.eligible) {
      throw new Error(eligibilityCheck.reason || "Selected product is not eligible.")
    }
  }

  const selection = selectNextEligibleProduct(products, optimizedMap, settings, params.reoptimizeProductId)
  if (!selection) {
    return {
      status: "no_eligible_products",
      message:
        products.length === 0
          ? "No active Office Furniture products were found in the target category tree."
          : "All eligible Office Furniture products have already been optimized recently. Use Re-optimize if you want to refresh a specific product.",
    }
  }

  const product = selection.product
  const runId = generateUuid()

  // Acquire atomic daily concurrency lock (unique partial index in Postgres)
  if (hasDatabaseUrl) {
    try {
      await sql`
        INSERT INTO seo_daily_runs (
          id, run_date, product_id, status, selection_reason, ai_provider, ai_model,
          before_snapshot, initiated_by, started_at
        ) VALUES (
          ${runId}, ${todayDate}::date, ${product.productId}, 'processing',
          ${selection.reason}, 'google-gemini', ${settings.geminiModel},
          ${JSON.stringify(product)}::jsonb, ${params.adminEmail}, NOW()
        )
      `
    } catch (lockErr: any) {
      if (lockErr?.code === "23505") {
        const current = await getTodayRun(todayDate)
        return {
          status: current?.status === "approved" ? "completed_today" : "in_progress",
          message:
            current?.status === "approved"
              ? "Today's SEO optimization has already been completed."
              : "Another tab or request already started today's SEO optimization.",
          run: current || undefined,
        }
      }
      throw lockErr
    }
  } else {
    const store = getInMemorySeoStore()
    const conflict = store.dailyRuns.find(
      (r) => r.runDate === todayDate && ["processing", "awaiting_approval", "approved"].includes(r.status),
    )
    if (conflict) {
      return {
        status: conflict.status === "approved" ? "completed_today" : "in_progress",
        message: "Another request already started today's SEO optimization.",
        run: conflict,
      }
    }
    store.dailyRuns.push({
      id: runId,
      runDate: todayDate,
      productId: product.productId,
      status: "processing",
      selectionReason: selection.reason,
      aiProvider: "google-gemini",
      aiModel: settings.geminiModel,
      gscUsed: false,
      ga4Used: false,
      beforeSnapshot: product,
      generatedPayload: null,
      scoreBefore: 0,
      scoreAfter: 0,
      errorMessage: null,
      initiatedBy: params.adminEmail,
      approvedBy: null,
      startedAt: new Date().toISOString(),
      completedAt: null,
      approvedAt: null,
    })
  }

  try {
    const research = await gatherProductResearch(product, false)
    const linkContext = await fetchCatalogLinkContext(product, resolution.includedCategories)
    const { payload, modelUsed } = await generateProductSeoWithGemini({
      product,
      research,
      linkContext,
      settings,
    })

    const scoreBeforeObj: SeoQualityScore = scoreSnapshot(product)
    const scoreAfterObj: SeoQualityScore = scoreGeneratedPayload(product, payload)
    const technicalAudit = runTechnicalSeoAudit(product)

    const validationReport = {
      scoreBeforeBreakdown: scoreBeforeObj,
      scoreAfterBreakdown: scoreAfterObj,
      technicalAudit,
      research,
    }

    const gscUsed = research.gscData.available
    const ga4Used = research.ga4Data.available

    if (hasDatabaseUrl) {
      await sql`
        UPDATE seo_daily_runs SET
          status = 'awaiting_approval',
          ai_model = ${modelUsed},
          gsc_used = ${gscUsed},
          ga4_used = ${ga4Used},
          generated_payload = ${JSON.stringify(payload)}::jsonb,
          validation_report = ${JSON.stringify(validationReport)}::jsonb,
          score_before = ${scoreBeforeObj.total},
          score_after = ${scoreAfterObj.total},
          completed_at = NOW(),
          updated_at = NOW()
        WHERE id = ${runId}
      `
    } else {
      const store = getInMemorySeoStore()
      const idx = store.dailyRuns.findIndex((r) => r.id === runId)
      if (idx !== -1) {
        store.dailyRuns[idx] = {
          ...store.dailyRuns[idx],
          status: "awaiting_approval",
          aiModel: modelUsed,
          gscUsed,
          ga4Used,
          generatedPayload: payload,
          scoreBefore: scoreBeforeObj.total,
          scoreAfter: scoreAfterObj.total,
          scoreBeforeBreakdown: scoreBeforeObj,
          scoreAfterBreakdown: scoreAfterObj,
          technicalAudit,
          research,
          completedAt: new Date().toISOString(),
        }
      }
    }

    const completedRun = await getTodayRun(todayDate)
    return {
      status: "awaiting_approval",
      message: `SEO analysis completed for ${product.name}. Review Before vs After and approve to publish.`,
      run: completedRun!,
    }
  } catch (err) {
    const msg = redactErrorMessage(err)
    if (hasDatabaseUrl) {
      await sql`
        UPDATE seo_daily_runs SET
          status = 'failed',
          error_message = ${msg},
          completed_at = NOW(),
          updated_at = NOW()
        WHERE id = ${runId}
      `
    } else {
      const store = getInMemorySeoStore()
      const idx = store.dailyRuns.findIndex((r) => r.id === runId)
      if (idx !== -1) {
        store.dailyRuns[idx].status = "failed"
        store.dailyRuns[idx].errorMessage = msg
        store.dailyRuns[idx].completedAt = new Date().toISOString()
      }
    }
    throw new Error(msg)
  }
}

export async function regenerateDailyRun(runId: string, adminEmail: string): Promise<DailyRunRecord> {
  await ensureSeoSchema()
  const settings = await getSeoSettings()

  let run: DailyRunRecord | null = null
  if (hasDatabaseUrl) {
    const rows = await sql`SELECT * FROM seo_daily_runs WHERE id = ${runId} LIMIT 1`
    if (rows && rows.length > 0) run = mapDbRunRow(rows[0])
  } else {
    run = getInMemorySeoStore().dailyRuns.find((r) => r.id === runId) || null
  }

  if (!run) throw new Error("Daily SEO run not found.")
  if (run.status !== "awaiting_approval") {
    throw new Error("Only a run awaiting approval can be regenerated.")
  }

  const eligibility = await isProductEligibleForTargetCategories(run.productId, settings)
  if (!eligibility.eligible || !eligibility.product) {
    throw new Error(eligibility.reason || "Product is no longer eligible.")
  }

  const { resolution } = await getEligibleTargetProducts(settings)
  const product = run.beforeSnapshot
  const research = await gatherProductResearch(product, false)
  const linkContext = await fetchCatalogLinkContext(product, resolution.includedCategories)
  const { payload, modelUsed } = await generateProductSeoWithGemini({
    product,
    research,
    linkContext,
    settings,
  })

  const scoreBeforeObj = scoreSnapshot(product)
  const scoreAfterObj = scoreGeneratedPayload(product, payload)
  const technicalAudit = runTechnicalSeoAudit(product)
  const validationReport = {
    scoreBeforeBreakdown: scoreBeforeObj,
    scoreAfterBreakdown: scoreAfterObj,
    technicalAudit,
    research,
  }

  if (hasDatabaseUrl) {
    await sql`
      UPDATE seo_daily_runs SET
        ai_model = ${modelUsed},
        generated_payload = ${JSON.stringify(payload)}::jsonb,
        validation_report = ${JSON.stringify(validationReport)}::jsonb,
        score_before = ${scoreBeforeObj.total},
        score_after = ${scoreAfterObj.total},
        initiated_by = ${adminEmail},
        updated_at = NOW()
      WHERE id = ${runId}
    `
    const refreshed = await sql`SELECT * FROM seo_daily_runs WHERE id = ${runId} LIMIT 1`
    return mapDbRunRow(refreshed[0])
  } else {
    const store = getInMemorySeoStore()
    const idx = store.dailyRuns.findIndex((r) => r.id === runId)
    store.dailyRuns[idx] = {
      ...store.dailyRuns[idx],
      aiModel: modelUsed,
      generatedPayload: payload,
      scoreBefore: scoreBeforeObj.total,
      scoreAfter: scoreAfterObj.total,
      scoreBeforeBreakdown: scoreBeforeObj,
      scoreAfterBreakdown: scoreAfterObj,
      technicalAudit,
      research,
    }
    return store.dailyRuns[idx]
  }
}

export async function approveAndSaveDailyRun(params: {
  runId: string
  adminId: string
  adminEmail: string
  edits?: Partial<{
    seoTitle: string
    metaDescription: string
    focusKeyword: string
    secondaryKeywords: string[]
    longTailKeywords: string[]
    shortDescription: string
    descriptionHtml: string
    applyDescription: boolean
    imageAltTexts: Array<{ imageUrl: string; altText: string }>
    faqs: Array<{ question: string; answer: string }>
  }>
}): Promise<{ run: DailyRunRecord; historyId: string }> {
  await ensureSeoSchema()
  const settings = await getSeoSettings()

  let run: DailyRunRecord | null = null
  if (hasDatabaseUrl) {
    const rows = await sql`SELECT * FROM seo_daily_runs WHERE id = ${params.runId} LIMIT 1`
    if (rows && rows.length > 0) run = mapDbRunRow(rows[0])
  } else {
    run = getInMemorySeoStore().dailyRuns.find((r) => r.id === params.runId) || null
  }

  if (!run) throw new Error("Daily SEO run not found.")
  if (run.status === "approved") {
    throw new Error("This SEO optimization has already been approved and saved.")
  }
  if (run.status !== "awaiting_approval" || !run.generatedPayload) {
    throw new Error("This SEO run does not have an unapproved draft ready to save.")
  }

  // Always re-verify category eligibility server-side before modifying any product
  const eligibility = await isProductEligibleForTargetCategories(run.productId, settings)
  if (!eligibility.eligible || !eligibility.product) {
    throw new Error(eligibility.reason || "Target product failed Office Furniture eligibility verification.")
  }

  const basePayload = run.generatedPayload
  const edits = params.edits || {}

  const finalTitle = sanitizePlainText(edits.seoTitle ?? basePayload.seoTitle, 140)
  const finalMetaDesc = sanitizePlainText(edits.metaDescription ?? basePayload.metaDescription, 280)
  const finalFocusKw = sanitizePlainText(edits.focusKeyword ?? basePayload.focusKeyword, 120)
  const finalSecondary = (edits.secondaryKeywords ?? basePayload.secondaryKeywords)
    .map((k) => sanitizePlainText(k, 90))
    .filter(Boolean)
  const finalLongTail = (edits.longTailKeywords ?? basePayload.longTailKeywords)
    .map((k) => sanitizePlainText(k, 130))
    .filter(Boolean)
  const finalShortDesc = sanitizePlainText(edits.shortDescription ?? basePayload.shortDescription, 400)
  const shouldApplyDesc = edits.applyDescription ?? basePayload.shouldRewriteDescription
  const finalDescription = shouldApplyDesc
    ? sanitizeSeoHtml(edits.descriptionHtml ?? basePayload.descriptionHtml) || run.beforeSnapshot.description
    : run.beforeSnapshot.description

  const altSource = Array.isArray(edits.imageAltTexts) ? edits.imageAltTexts : basePayload.imageAltTexts
  const finalImageAlts = run.beforeSnapshot.images.map((imgUrl, idx) => {
    const matched = altSource.find((a) => a.imageUrl === imgUrl) || altSource[idx]
    return {
      imageUrl: imgUrl,
      altText: sanitizePlainText(matched?.altText, 160) || `${run!.beforeSnapshot.name} - View ${idx + 1}`,
    }
  })

  const finalFaqs = (Array.isArray(edits.faqs) ? edits.faqs : basePayload.faqs)
    .map((f) => ({
      question: sanitizePlainText(f.question, 220),
      answer: sanitizePlainText(f.answer, 600),
    }))
    .filter((f) => f.question && f.answer)

  const finalPayload: GeneratedSeoPayload = {
    ...basePayload,
    seoTitle: finalTitle,
    metaDescription: finalMetaDesc,
    focusKeyword: finalFocusKw,
    secondaryKeywords: finalSecondary,
    longTailKeywords: finalLongTail,
    shortDescription: finalShortDesc,
    descriptionHtml: finalDescription,
    imageAltTexts: finalImageAlts,
    faqs: finalFaqs,
  }

  const finalScoreAfter = scoreGeneratedPayload(run.beforeSnapshot, finalPayload)
  const baseUrl = (process.env.NEXT_PUBLIC_BASE_URL || "https://revivefurniture.pk").replace(/\/$/, "")
  const canonicalUrl = `${baseUrl}/product/${run.beforeSnapshot.slug}`
  const historyId = generateUuid()

  const previousFields = {
    seoTitle: run.beforeSnapshot.seoTitle,
    metaDescription: run.beforeSnapshot.metaDescription,
    focusKeyword: run.beforeSnapshot.focusKeyword,
    secondaryKeywords: run.beforeSnapshot.secondaryKeywords,
    longTailKeywords: run.beforeSnapshot.longTailKeywords,
    shortDescription: run.beforeSnapshot.shortDescription,
    description: run.beforeSnapshot.description,
    imageAltTexts: run.beforeSnapshot.imageAltTexts,
    faqs: run.beforeSnapshot.faqs,
  }

  const newFields = {
    seoTitle: finalTitle,
    metaDescription: finalMetaDesc,
    focusKeyword: finalFocusKw,
    secondaryKeywords: finalSecondary,
    longTailKeywords: finalLongTail,
    shortDescription: finalShortDesc,
    description: finalDescription,
    imageAltTexts: finalImageAlts,
    faqs: finalFaqs,
  }

  if (hasDatabaseUrl) {
    // Update only approved SEO & copy columns — never mutate slug, id, price, images, or inventory
    await sql`
      UPDATE products SET
        meta_title = ${finalTitle},
        meta_description = ${finalMetaDesc},
        short_description = ${finalShortDesc},
        description = ${finalDescription},
        updated_at = NOW()
      WHERE id = ${run.productId}
    `

    const updatedSnapshotForAudit: ProductSeoSnapshot = {
      ...run.beforeSnapshot,
      ...newFields,
      internalLinks: basePayload.internalLinks,
    }
    const postAudit = runTechnicalSeoAudit(updatedSnapshotForAudit)

    await sql`
      INSERT INTO seo_metadata (
        product_id, seo_title, meta_description, focus_keyword,
        secondary_keywords, long_tail_keywords, semantic_keywords,
        short_description, optimized_description, image_alt_texts, faqs,
        canonical_url, search_intent, seo_score, score_breakdown, technical_audit,
        last_run_id, last_model, last_optimized_at, approved_by, updated_at
      ) VALUES (
        ${run.productId}, ${finalTitle}, ${finalMetaDesc}, ${finalFocusKw},
        ${JSON.stringify(finalSecondary)}::jsonb, ${JSON.stringify(finalLongTail)}::jsonb, ${JSON.stringify(basePayload.semanticKeywords)}::jsonb,
        ${finalShortDesc}, ${finalDescription}, ${JSON.stringify(finalImageAlts)}::jsonb, ${JSON.stringify(finalFaqs)}::jsonb,
        ${canonicalUrl}, ${basePayload.searchIntent}, ${finalScoreAfter.total}, ${JSON.stringify(finalScoreAfter)}::jsonb, ${JSON.stringify(postAudit)}::jsonb,
        ${run.id}, ${run.aiModel}, NOW(), ${params.adminEmail}, NOW()
      )
      ON CONFLICT (product_id) DO UPDATE SET
        seo_title = EXCLUDED.seo_title,
        meta_description = EXCLUDED.meta_description,
        focus_keyword = EXCLUDED.focus_keyword,
        secondary_keywords = EXCLUDED.secondary_keywords,
        long_tail_keywords = EXCLUDED.long_tail_keywords,
        semantic_keywords = EXCLUDED.semantic_keywords,
        short_description = EXCLUDED.short_description,
        optimized_description = EXCLUDED.optimized_description,
        image_alt_texts = EXCLUDED.image_alt_texts,
        faqs = EXCLUDED.faqs,
        canonical_url = EXCLUDED.canonical_url,
        search_intent = EXCLUDED.search_intent,
        seo_score = EXCLUDED.seo_score,
        score_breakdown = EXCLUDED.score_breakdown,
        technical_audit = EXCLUDED.technical_audit,
        last_run_id = EXCLUDED.last_run_id,
        last_model = EXCLUDED.last_model,
        last_optimized_at = NOW(),
        approved_by = EXCLUDED.approved_by,
        updated_at = NOW()
    `

    await sql`DELETE FROM seo_internal_links WHERE product_id = ${run.productId}`
    for (const lnk of basePayload.internalLinks) {
      const cleanUrl = sanitizeInternalPath(lnk.targetUrl)
      if (!cleanUrl) continue
      await sql`
        INSERT INTO seo_internal_links (
          product_id, run_id, target_type, target_id, target_title, target_url, anchor_text, relevance_reason, is_approved
        ) VALUES (
          ${run.productId}, ${run.id}, ${lnk.targetType}, ${lnk.targetId},
          ${lnk.targetTitle}, ${cleanUrl}, ${lnk.anchorText}, ${lnk.relevanceReason}, true
        )
      `
    }

    await sql`
      INSERT INTO seo_optimization_history (
        id, product_id, run_id, previous_fields, new_fields, generated_keywords,
        score_before, score_after, ai_provider, ai_model, approval_status, admin_id, admin_email, notes
      ) VALUES (
        ${historyId}, ${run.productId}, ${run.id},
        ${JSON.stringify(previousFields)}::jsonb,
        ${JSON.stringify(newFields)}::jsonb,
        ${JSON.stringify({
          focusKeyword: finalFocusKw,
          secondaryKeywords: finalSecondary,
          longTailKeywords: finalLongTail,
          semanticKeywords: basePayload.semanticKeywords,
        })}::jsonb,
        ${run.scoreBefore}, ${finalScoreAfter.total},
        ${run.aiProvider}, ${run.aiModel}, 'approved',
        ${params.adminId}, ${params.adminEmail}, ${basePayload.editorialNotes}
      )
    `

    await sql`
      UPDATE seo_daily_runs SET
        status = 'approved',
        generated_payload = ${JSON.stringify(finalPayload)}::jsonb,
        score_after = ${finalScoreAfter.total},
        approved_by = ${params.adminEmail},
        approved_at = NOW(),
        updated_at = NOW()
      WHERE id = ${run.id}
    `
  } else {
    // Update mock DB product record without touching slug/images/inventory
    await sql`
      UPDATE products SET
        meta_title = ${finalTitle},
        meta_description = ${finalMetaDesc},
        short_description = ${finalShortDesc},
        description = ${finalDescription}
      WHERE id = ${run.productId}
    `
    const store = getInMemorySeoStore()
    store.metadata[run.productId] = {
      productId: run.productId,
      seoTitle: finalTitle,
      metaDescription: finalMetaDesc,
      focusKeyword: finalFocusKw,
      secondaryKeywords: finalSecondary,
      longTailKeywords: finalLongTail,
      semanticKeywords: basePayload.semanticKeywords,
      shortDescription: finalShortDesc,
      optimizedDescription: finalDescription,
      imageAltTexts: finalImageAlts,
      faqs: finalFaqs,
      canonicalUrl,
      seoScore: finalScoreAfter.total,
      lastRunId: run.id,
      lastModel: run.aiModel,
      lastOptimizedAt: new Date().toISOString(),
      approvedBy: params.adminEmail,
    }
    store.internalLinks[run.productId] = basePayload.internalLinks.map((lnk) => ({
      ...lnk,
      runId: run!.id,
      isApproved: true,
    }))
    store.history.unshift({
      id: historyId,
      productId: run.productId,
      productName: run.beforeSnapshot.name,
      productSlug: run.beforeSnapshot.slug,
      runId: run.id,
      previousFields,
      newFields,
      generatedKeywords: {
        focusKeyword: finalFocusKw,
        secondaryKeywords: finalSecondary,
        longTailKeywords: finalLongTail,
        semanticKeywords: basePayload.semanticKeywords,
      },
      scoreBefore: run.scoreBefore,
      scoreAfter: finalScoreAfter.total,
      aiProvider: run.aiProvider,
      aiModel: run.aiModel,
      approvalStatus: "approved",
      restoredFromId: null,
      adminId: params.adminId,
      adminEmail: params.adminEmail,
      notes: basePayload.editorialNotes,
      createdAt: new Date().toISOString(),
    })
    const idx = store.dailyRuns.findIndex((r) => r.id === run!.id)
    if (idx !== -1) {
      store.dailyRuns[idx] = {
        ...store.dailyRuns[idx],
        status: "approved",
        generatedPayload: finalPayload,
        scoreAfter: finalScoreAfter.total,
        scoreAfterBreakdown: finalScoreAfter,
        approvedBy: params.adminEmail,
        approvedAt: new Date().toISOString(),
      }
    }
  }

  try {
    revalidatePath(`/product/${run.beforeSnapshot.slug}`)
    revalidatePath("/shop")
    revalidatePath("/office")
    revalidatePath("/sitemap.xml")
  } catch {
    // Safe if revalidation context unavailable
  }

  const updatedRun = await getTodayRun(run.runDate)
  return { run: updatedRun || run, historyId }
}

export async function rejectDailyRun(params: {
  runId: string
  adminId: string
  adminEmail: string
  reason?: string
}): Promise<void> {
  await ensureSeoSchema()
  let run: DailyRunRecord | null = null
  if (hasDatabaseUrl) {
    const rows = await sql`SELECT * FROM seo_daily_runs WHERE id = ${params.runId} LIMIT 1`
    if (rows && rows.length > 0) run = mapDbRunRow(rows[0])
  } else {
    run = getInMemorySeoStore().dailyRuns.find((r) => r.id === params.runId) || null
  }

  if (!run) throw new Error("Daily SEO run not found.")
  if (run.status !== "awaiting_approval") {
    throw new Error("Only a pending run awaiting approval can be rejected.")
  }

  const note = sanitizePlainText(params.reason || "Rejected by admin before publishing.", 400)

  if (hasDatabaseUrl) {
    await sql`
      UPDATE seo_daily_runs SET
        status = 'rejected',
        error_message = ${note},
        updated_at = NOW()
      WHERE id = ${run.id}
    `
    await sql`
      INSERT INTO seo_optimization_history (
        id, product_id, run_id, previous_fields, new_fields, generated_keywords,
        score_before, score_after, ai_provider, ai_model, approval_status, admin_id, admin_email, notes
      ) VALUES (
        ${generateUuid()}, ${run.productId}, ${run.id},
        ${JSON.stringify({ seoTitle: run.beforeSnapshot.seoTitle, metaDescription: run.beforeSnapshot.metaDescription })}::jsonb,
        ${JSON.stringify({ seoTitle: run.generatedPayload?.seoTitle || "", metaDescription: run.generatedPayload?.metaDescription || "" })}::jsonb,
        ${JSON.stringify({ focusKeyword: run.generatedPayload?.focusKeyword || "" })}::jsonb,
        ${run.scoreBefore}, ${run.scoreAfter},
        ${run.aiProvider}, ${run.aiModel}, 'rejected',
        ${params.adminId}, ${params.adminEmail}, ${note}
      )
    `
  } else {
    const store = getInMemorySeoStore()
    const idx = store.dailyRuns.findIndex((r) => r.id === run!.id)
    if (idx !== -1) {
      store.dailyRuns[idx].status = "rejected"
      store.dailyRuns[idx].errorMessage = note
    }
    store.history.unshift({
      id: generateUuid(),
      productId: run.productId,
      productName: run.beforeSnapshot.name,
      productSlug: run.beforeSnapshot.slug,
      runId: run.id,
      previousFields: {
        seoTitle: run.beforeSnapshot.seoTitle,
        metaDescription: run.beforeSnapshot.metaDescription,
      },
      newFields: {
        seoTitle: run.generatedPayload?.seoTitle || "",
        metaDescription: run.generatedPayload?.metaDescription || "",
      },
      generatedKeywords: {
        focusKeyword: run.generatedPayload?.focusKeyword || "",
      },
      scoreBefore: run.scoreBefore,
      scoreAfter: run.scoreAfter,
      aiProvider: run.aiProvider,
      aiModel: run.aiModel,
      approvalStatus: "rejected",
      restoredFromId: null,
      adminId: params.adminId,
      adminEmail: params.adminEmail,
      notes: note,
      createdAt: new Date().toISOString(),
    })
  }
}

export async function getOptimizationHistory(limit = 50): Promise<OptimizationHistoryRecord[]> {
  await ensureSeoSchema()
  const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50))

  if (!hasDatabaseUrl) {
    return getInMemorySeoStore().history.slice(0, safeLimit)
  }

  const rows = await sql`
    SELECT
      h.*,
      p.name as product_name,
      p.slug as product_slug
    FROM seo_optimization_history h
    LEFT JOIN products p ON h.product_id = p.id
    ORDER BY h.created_at DESC
    LIMIT ${safeLimit}
  `

  return (rows || []).map((r: any) => ({
    id: String(r.id),
    productId: String(r.product_id),
    productName: r.product_name || "Unknown Product",
    productSlug: r.product_slug || "",
    runId: r.run_id ? String(r.run_id) : null,
    previousFields: safeJsonParse(r.previous_fields, {}),
    newFields: safeJsonParse(r.new_fields, {}),
    generatedKeywords: safeJsonParse(r.generated_keywords, {}),
    scoreBefore: Number(r.score_before) || 0,
    scoreAfter: Number(r.score_after) || 0,
    aiProvider: r.ai_provider || "google-gemini",
    aiModel: r.ai_model || "gemini-4-hydrogen",
    approvalStatus: r.approval_status,
    restoredFromId: r.restored_from_id ? String(r.restored_from_id) : null,
    adminId: r.admin_id || null,
    adminEmail: r.admin_email || null,
    notes: r.notes || null,
    createdAt: new Date(r.created_at).toISOString(),
  }))
}

export async function restoreHistoryRecord(params: {
  historyId: string
  adminId: string
  adminEmail: string
}): Promise<{ productId: string; productSlug: string; newHistoryId: string }> {
  await ensureSeoSchema()
  let record: OptimizationHistoryRecord | null = null

  if (hasDatabaseUrl) {
    const rows = await sql`
      SELECT h.*, p.slug as product_slug, p.name as product_name
      FROM seo_optimization_history h
      JOIN products p ON h.product_id = p.id
      WHERE h.id = ${params.historyId}
      LIMIT 1
    `
    if (rows && rows.length > 0) {
      const r = rows[0] as any
      record = {
        id: String(r.id),
        productId: String(r.product_id),
        productName: r.product_name,
        productSlug: r.product_slug,
        runId: r.run_id ? String(r.run_id) : null,
        previousFields: safeJsonParse(r.previous_fields, {}),
        newFields: safeJsonParse(r.new_fields, {}),
        generatedKeywords: safeJsonParse(r.generated_keywords, {}),
        scoreBefore: Number(r.score_before) || 0,
        scoreAfter: Number(r.score_after) || 0,
        aiProvider: r.ai_provider,
        aiModel: r.ai_model,
        approvalStatus: r.approval_status,
        restoredFromId: r.restored_from_id,
        adminId: r.admin_id,
        adminEmail: r.admin_email,
        notes: r.notes,
        createdAt: new Date(r.created_at).toISOString(),
      }
    }
  } else {
    record = getInMemorySeoStore().history.find((h) => h.id === params.historyId) || null
  }

  if (!record) {
    throw new Error("Optimization history record not found.")
  }

  const prev = record.previousFields || {}
  const restoredTitle = sanitizePlainText(prev.seoTitle || "", 140)
  const restoredMeta = sanitizePlainText(prev.metaDescription || "", 280)
  const restoredShort = sanitizePlainText(prev.shortDescription || "", 400)
  const restoredDesc = typeof prev.description === "string" ? prev.description : ""
  const restoredFocus = sanitizePlainText(prev.focusKeyword || "", 120)
  const restoredSecondary = Array.isArray(prev.secondaryKeywords) ? prev.secondaryKeywords : []
  const restoredLongTail = Array.isArray(prev.longTailKeywords) ? prev.longTailKeywords : []
  const restoredAlts = Array.isArray(prev.imageAltTexts) ? prev.imageAltTexts : []
  const restoredFaqs = Array.isArray(prev.faqs) ? prev.faqs : []

  const newHistoryId = generateUuid()

  if (hasDatabaseUrl) {
    // Restore previous SEO fields WITHOUT altering slug or image URLs
    await sql`
      UPDATE products SET
        meta_title = ${restoredTitle},
        meta_description = ${restoredMeta},
        short_description = ${restoredShort},
        description = ${restoredDesc},
        updated_at = NOW()
      WHERE id = ${record.productId}
    `

    await sql`
      UPDATE seo_metadata SET
        seo_title = ${restoredTitle},
        meta_description = ${restoredMeta},
        focus_keyword = ${restoredFocus},
        secondary_keywords = ${JSON.stringify(restoredSecondary)}::jsonb,
        long_tail_keywords = ${JSON.stringify(restoredLongTail)}::jsonb,
        short_description = ${restoredShort},
        optimized_description = ${restoredDesc},
        image_alt_texts = ${JSON.stringify(restoredAlts)}::jsonb,
        faqs = ${JSON.stringify(restoredFaqs)}::jsonb,
        seo_score = ${record.scoreBefore},
        updated_at = NOW()
      WHERE product_id = ${record.productId}
    `

    await sql`
      INSERT INTO seo_optimization_history (
        id, product_id, run_id, previous_fields, new_fields, generated_keywords,
        score_before, score_after, ai_provider, ai_model, approval_status, restored_from_id,
        admin_id, admin_email, notes
      ) VALUES (
        ${newHistoryId}, ${record.productId}, ${record.runId},
        ${JSON.stringify(record.newFields)}::jsonb,
        ${JSON.stringify(record.previousFields)}::jsonb,
        ${JSON.stringify(record.generatedKeywords)}::jsonb,
        ${record.scoreAfter}, ${record.scoreBefore},
        'manual-restore', 'restore', 'restored', ${record.id},
        ${params.adminId}, ${params.adminEmail},
        ${`Restored previous SEO values from optimization ${record.id.slice(0, 8)}`}
      )
    `
  } else {
    await sql`
      UPDATE products SET
        meta_title = ${restoredTitle},
        meta_description = ${restoredMeta},
        short_description = ${restoredShort},
        description = ${restoredDesc}
      WHERE id = ${record.productId}
    `
    const store = getInMemorySeoStore()
    store.metadata[record.productId] = {
      ...(store.metadata[record.productId] || {}),
      seoTitle: restoredTitle,
      metaDescription: restoredMeta,
      focusKeyword: restoredFocus,
      secondaryKeywords: restoredSecondary,
      longTailKeywords: restoredLongTail,
      shortDescription: restoredShort,
      optimizedDescription: restoredDesc,
      imageAltTexts: restoredAlts,
      faqs: restoredFaqs,
      seoScore: record.scoreBefore,
    }
    store.history.unshift({
      id: newHistoryId,
      productId: record.productId,
      productName: record.productName,
      productSlug: record.productSlug,
      runId: record.runId,
      previousFields: record.newFields,
      newFields: record.previousFields,
      generatedKeywords: record.generatedKeywords,
      scoreBefore: record.scoreAfter,
      scoreAfter: record.scoreBefore,
      aiProvider: "manual-restore",
      aiModel: "restore",
      approvalStatus: "restored",
      restoredFromId: record.id,
      adminId: params.adminId,
      adminEmail: params.adminEmail,
      notes: `Restored previous SEO values from optimization ${record.id.slice(0, 8)}`,
      createdAt: new Date().toISOString(),
    })
  }

  if (record.productSlug) {
    try {
      revalidatePath(`/product/${record.productSlug}`)
      revalidatePath("/shop")
    } catch {
      // Safe fallback
    }
  }

  return {
    productId: record.productId,
    productSlug: record.productSlug || "",
    newHistoryId,
  }
}

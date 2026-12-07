import { revalidatePath } from "next/cache"
import { sql } from "@/lib/db"
import { fetchCategorySeoSnapshots } from "./categories"
import { ensureSeoSchema, generateUuid, getInMemorySeoStore, getSeoSettings, hasDatabaseUrl, safeJsonParse } from "./db"
import { GeminiStageError, generateCategorySeoWithGemini } from "./gemini"
import { fetchCategoryLinkContext } from "./keyword-research"
import { scoreCategoryGeneratedPayload, scoreCategorySnapshot } from "./scoring"
import { redactErrorMessage, sanitizePlainText, sanitizeSeoHtml } from "./security"
import { runCategoryTechnicalSeoAudit } from "./technical-audit"
import type {
  ActivationMode,
  CategorySeoPayload,
  CategorySeoRunRecord,
  CategorySeoSnapshot,
  SeoQualityScore,
} from "./types"

function mapDbCategoryRun(row: any): CategorySeoRunRecord {
  const beforeSnapshot = safeJsonParse<CategorySeoSnapshot>(row.before_snapshot, {} as CategorySeoSnapshot)
  const generatedPayload = safeJsonParse<CategorySeoPayload | null>(row.generated_payload, null)
  const validationReport = safeJsonParse<any>(row.validation_report, {})

  return {
    id: String(row.id),
    categoryId: String(row.category_id),
    status: row.status,
    currentStage: row.current_stage || null,
    progressState: safeJsonParse(row.progress_state, null),
    aiProvider: row.ai_provider || "google-gemini",
    aiModel: row.ai_model || "gemini-4-hydrogen",
    beforeSnapshot,
    generatedPayload,
    scoreBefore: Number(row.score_before) || 0,
    scoreAfter: Number(row.score_after) || 0,
    scoreBeforeBreakdown: validationReport?.scoreBeforeBreakdown || null,
    scoreAfterBreakdown: validationReport?.scoreAfterBreakdown || null,
    technicalAudit: validationReport?.technicalAudit || null,
    errorMessage: row.error_message || null,
    initiatedBy: row.initiated_by || null,
    approvedBy: row.approved_by || null,
    startedAt: row.started_at ? new Date(row.started_at).toISOString() : new Date().toISOString(),
    completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null,
    approvedAt: row.approved_at ? new Date(row.approved_at).toISOString() : null,
  }
}

export async function getCategorySeoOverview(): Promise<{
  categories: Array<
    CategorySeoSnapshot & {
      seoScore: number
      scoreBreakdown: SeoQualityScore
      hasAiDraft: boolean
      latestRun: CategorySeoRunRecord | null
    }
  >
  pendingRuns: CategorySeoRunRecord[]
}> {
  await ensureSeoSchema()
  const snapshots = await fetchCategorySeoSnapshots()

  const latestRunByCategory = new Map<string, CategorySeoRunRecord>()
  const aiExistsSet = new Set<string>()
  const pendingRuns: CategorySeoRunRecord[] = []

  if (hasDatabaseUrl) {
    try {
      const metaRows = await sql`SELECT category_id::text as category_id FROM category_seo_metadata`
      for (const r of metaRows || []) {
        aiExistsSet.add(String(r.category_id))
      }

      const runRows = await sql`
        SELECT *
        FROM category_seo_runs
        ORDER BY started_at DESC
        LIMIT 100
      `
      for (const r of runRows || []) {
        const mapped = mapDbCategoryRun(r)
        if (!latestRunByCategory.has(mapped.categoryId)) {
          latestRunByCategory.set(mapped.categoryId, mapped)
        }
        if (mapped.status === "awaiting_approval") {
          pendingRuns.push(mapped)
        }
      }
    } catch (err) {
      console.warn("Non-fatal warning loading category SEO runs:", err)
    }
  } else {
    const store = getInMemorySeoStore()
    for (const cid of Object.keys(store.categoryMetadata || {})) {
      aiExistsSet.add(String(cid))
    }
    const sorted = [...(store.categoryRuns || [])].sort(
      (a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime(),
    )
    for (const r of sorted) {
      if (!latestRunByCategory.has(r.categoryId)) {
        latestRunByCategory.set(r.categoryId, r)
      }
      if (r.status === "awaiting_approval") {
        pendingRuns.push(r)
      }
    }
  }

  const enriched = snapshots.map((cat) => {
    const scoreBreakdown = scoreCategorySnapshot(cat)
    return {
      ...cat,
      seoScore: scoreBreakdown.total,
      scoreBreakdown,
      hasAiDraft: aiExistsSet.has(cat.categoryId),
      latestRun: latestRunByCategory.get(cat.categoryId) || null,
    }
  })

  return {
    categories: enriched,
    pendingRuns,
  }
}

export async function runCategorySeoOptimization(params: {
  categoryId: string
  adminEmail: string
  timeoutMs?: number
}): Promise<{ run: CategorySeoRunRecord; message: string }> {
  await ensureSeoSchema()
  const settings = await getSeoSettings()
  const snapshots = await fetchCategorySeoSnapshots()
  const category = snapshots.find((c) => c.categoryId === String(params.categoryId))
  if (!category) {
    throw new Error("Category not found or inactive.")
  }

  const runId = generateUuid()
  const startedAt = new Date().toISOString()
  const scoreBeforeObj = scoreCategorySnapshot(category)
  const technicalAudit = runCategoryTechnicalSeoAudit(category)

  if (hasDatabaseUrl) {
    await sql`
      INSERT INTO category_seo_runs (
        id, category_id, status, ai_provider, ai_model, before_snapshot,
        current_stage, score_before, initiated_by, started_at
      ) VALUES (
        ${runId}, ${category.categoryId}, 'processing', 'google-gemini', ${settings.geminiModel},
        ${JSON.stringify(category)}::jsonb, 'gemini_processing', ${scoreBeforeObj.total},
        ${params.adminEmail}, NOW()
      )
    `
  } else {
    getInMemorySeoStore().categoryRuns.unshift({
      id: runId,
      categoryId: category.categoryId,
      status: "processing",
      currentStage: "gemini_processing",
      progressState: null,
      aiProvider: "google-gemini",
      aiModel: settings.geminiModel,
      beforeSnapshot: category,
      generatedPayload: null,
      scoreBefore: scoreBeforeObj.total,
      scoreAfter: 0,
      scoreBeforeBreakdown: scoreBeforeObj,
      technicalAudit,
      errorMessage: null,
      initiatedBy: params.adminEmail,
      approvedBy: null,
      startedAt,
      completedAt: null,
      approvedAt: null,
    })
  }

  try {
    const linkContext = await fetchCategoryLinkContext(category)
    const { payload, modelUsed } = await generateCategorySeoWithGemini({
      category,
      linkContext,
      settings,
      timeoutMs: params.timeoutMs,
    })

    const scoreAfterObj = scoreCategoryGeneratedPayload(category, payload)
    const validationReport = {
      scoreBeforeBreakdown: scoreBeforeObj,
      scoreAfterBreakdown: scoreAfterObj,
      technicalAudit,
    }
    const completedAt = new Date().toISOString()

    if (hasDatabaseUrl) {
      await sql`
        UPDATE category_seo_runs SET
          status = 'awaiting_approval',
          ai_model = ${modelUsed},
          generated_payload = ${JSON.stringify(payload)}::jsonb,
          validation_report = ${JSON.stringify(validationReport)}::jsonb,
          current_stage = 'finalizing_draft',
          score_after = ${scoreAfterObj.total},
          completed_at = NOW(),
          updated_at = NOW()
        WHERE id = ${runId}
      `
      const rows = await sql`SELECT * FROM category_seo_runs WHERE id = ${runId} LIMIT 1`
      return {
        run: mapDbCategoryRun(rows[0]),
        message: `Generated Category AI SEO for "${category.name}" (Score ${scoreBeforeObj.total} → ${scoreAfterObj.total}/100).`,
      }
    } else {
      const store = getInMemorySeoStore()
      const idx = store.categoryRuns.findIndex((r) => r.id === runId)
      if (idx !== -1) {
        store.categoryRuns[idx] = {
          ...store.categoryRuns[idx],
          status: "awaiting_approval",
          currentStage: "finalizing_draft",
          aiModel: modelUsed,
          generatedPayload: payload,
          scoreAfter: scoreAfterObj.total,
          scoreAfterBreakdown: scoreAfterObj,
          technicalAudit,
          completedAt,
        }
        return {
          run: store.categoryRuns[idx],
          message: `Generated Category AI SEO for "${category.name}" (Score ${scoreBeforeObj.total} → ${scoreAfterObj.total}/100).`,
        }
      }
    }

    throw new Error("Failed to locate saved category SEO run.")
  } catch (err) {
    const msg = err instanceof GeminiStageError ? err.message : redactErrorMessage(err)
    if (hasDatabaseUrl) {
      await sql`
        UPDATE category_seo_runs SET
          status = 'failed',
          error_message = ${msg},
          completed_at = NOW(),
          updated_at = NOW()
        WHERE id = ${runId}
      `
    } else {
      const store = getInMemorySeoStore()
      const idx = store.categoryRuns.findIndex((r) => r.id === runId)
      if (idx !== -1) {
        store.categoryRuns[idx].status = "failed"
        store.categoryRuns[idx].errorMessage = msg
        store.categoryRuns[idx].completedAt = new Date().toISOString()
      }
    }
    throw err
  }
}

export async function approveCategorySeoRun(params: {
  runId: string
  adminId: string
  adminEmail: string
  activationMode?: ActivationMode
  edits?: Partial<CategorySeoPayload>
}): Promise<{ run: CategorySeoRunRecord; activated: boolean }> {
  await ensureSeoSchema()
  const activationMode: ActivationMode = params.activationMode === "save_ai_only" ? "save_ai_only" : "activate_ai"

  let run: CategorySeoRunRecord | null = null
  if (hasDatabaseUrl) {
    const rows = await sql`SELECT * FROM category_seo_runs WHERE id = ${params.runId} LIMIT 1`
    if (rows && rows.length > 0) run = mapDbCategoryRun(rows[0])
  } else {
    run = getInMemorySeoStore().categoryRuns.find((r) => r.id === params.runId) || null
  }

  if (!run || !run.generatedPayload) {
    throw new Error("Category SEO run or generated payload not found.")
  }
  if (run.status !== "awaiting_approval" && run.status !== "approved") {
    throw new Error(`Cannot approve category run in status '${run.status}'.`)
  }

  const base = run.generatedPayload
  const ed = params.edits || {}
  const finalPayload: CategorySeoPayload = {
    ...base,
    seoTitle: sanitizePlainText(ed.seoTitle ?? base.seoTitle, 140),
    metaDescription: sanitizePlainText(ed.metaDescription ?? base.metaDescription, 280),
    focusKeyword: sanitizePlainText(ed.focusKeyword ?? base.focusKeyword, 120),
    secondaryKeywords: Array.isArray(ed.secondaryKeywords)
      ? ed.secondaryKeywords.map((k) => sanitizePlainText(k, 90)).filter(Boolean)
      : base.secondaryKeywords,
    longTailKeywords: Array.isArray(ed.longTailKeywords)
      ? ed.longTailKeywords.map((k) => sanitizePlainText(k, 120)).filter(Boolean)
      : base.longTailKeywords,
    semanticKeywords: Array.isArray(ed.semanticKeywords)
      ? ed.semanticKeywords.map((k) => sanitizePlainText(k, 90)).filter(Boolean)
      : base.semanticKeywords,
    searchIntent: sanitizePlainText(ed.searchIntent ?? base.searchIntent, 140),
    shortIntro: sanitizePlainText(ed.shortIntro ?? base.shortIntro, 1200),
    seoContentHtml: ed.seoContentHtml !== undefined ? sanitizeSeoHtml(ed.seoContentHtml) : base.seoContentHtml,
    ogTitle: sanitizePlainText(ed.ogTitle ?? base.ogTitle, 140),
    ogDescription: sanitizePlainText(ed.ogDescription ?? base.ogDescription, 280),
    twitterTitle: sanitizePlainText(ed.twitterTitle ?? base.twitterTitle, 140),
    twitterDescription: sanitizePlainText(ed.twitterDescription ?? base.twitterDescription, 280),
    robotsIndex: ed.robotsIndex !== undefined ? Boolean(ed.robotsIndex) : base.robotsIndex !== false,
    robotsFollow: ed.robotsFollow !== undefined ? Boolean(ed.robotsFollow) : base.robotsFollow !== false,
    relatedSearchTerms: Array.isArray(ed.relatedSearchTerms)
      ? ed.relatedSearchTerms.map((t) => sanitizePlainText(t, 160)).filter(Boolean)
      : base.relatedSearchTerms,
    faqs: Array.isArray(ed.faqs)
      ? ed.faqs
          .map((f) => ({
            question: sanitizePlainText(f.question, 220),
            answer: sanitizePlainText(f.answer, 650),
          }))
          .filter((f) => f.question && f.answer)
      : base.faqs,
    internalLinks: Array.isArray(ed.internalLinks) ? ed.internalLinks : base.internalLinks,
    editorialNotes: base.editorialNotes,
  }

  const finalScoreAfter = scoreCategoryGeneratedPayload(run.beforeSnapshot, finalPayload)
  const historyId = generateUuid()

  if (hasDatabaseUrl) {
    // Never overwrite manual SEO fields on categories table; only toggle seo_source if activated
    if (activationMode === "activate_ai") {
      await sql`
        UPDATE categories SET
          seo_source = 'ai',
          updated_at = NOW()
        WHERE id = ${run.categoryId}
      `
    }

    await sql`
      INSERT INTO category_seo_metadata (
        category_id, seo_title, meta_description, focus_keyword,
        secondary_keywords, long_tail_keywords, semantic_keywords,
        search_intent, short_intro, seo_content_html, faqs, related_search_terms,
        canonical_url, og_title, og_description, og_image,
        twitter_title, twitter_description, twitter_image,
        robots_index, robots_follow, internal_links,
        seo_score, score_breakdown, technical_audit,
        last_model, last_optimized_at, approved_by, updated_at
      ) VALUES (
        ${run.categoryId}, ${finalPayload.seoTitle}, ${finalPayload.metaDescription}, ${finalPayload.focusKeyword},
        ${JSON.stringify(finalPayload.secondaryKeywords)}::jsonb,
        ${JSON.stringify(finalPayload.longTailKeywords)}::jsonb,
        ${JSON.stringify(finalPayload.semanticKeywords)}::jsonb,
        ${finalPayload.searchIntent}, ${finalPayload.shortIntro}, ${finalPayload.seoContentHtml},
        ${JSON.stringify(finalPayload.faqs)}::jsonb,
        ${JSON.stringify(finalPayload.relatedSearchTerms)}::jsonb,
        ${run.beforeSnapshot.canonicalUrl},
        ${finalPayload.ogTitle}, ${finalPayload.ogDescription}, ${run.beforeSnapshot.imageUrl || ""},
        ${finalPayload.twitterTitle}, ${finalPayload.twitterDescription}, ${run.beforeSnapshot.imageUrl || ""},
        ${finalPayload.robotsIndex}, ${finalPayload.robotsFollow},
        ${JSON.stringify(finalPayload.internalLinks)}::jsonb,
        ${finalScoreAfter.total}, ${JSON.stringify(finalScoreAfter)}::jsonb,
        ${JSON.stringify(run.technicalAudit || {})}::jsonb,
        ${run.aiModel}, NOW(), ${params.adminEmail}, NOW()
      )
      ON CONFLICT (category_id) DO UPDATE SET
        seo_title = EXCLUDED.seo_title,
        meta_description = EXCLUDED.meta_description,
        focus_keyword = EXCLUDED.focus_keyword,
        secondary_keywords = EXCLUDED.secondary_keywords,
        long_tail_keywords = EXCLUDED.long_tail_keywords,
        semantic_keywords = EXCLUDED.semantic_keywords,
        search_intent = EXCLUDED.search_intent,
        short_intro = EXCLUDED.short_intro,
        seo_content_html = EXCLUDED.seo_content_html,
        faqs = EXCLUDED.faqs,
        related_search_terms = EXCLUDED.related_search_terms,
        canonical_url = EXCLUDED.canonical_url,
        og_title = EXCLUDED.og_title,
        og_description = EXCLUDED.og_description,
        og_image = EXCLUDED.og_image,
        twitter_title = EXCLUDED.twitter_title,
        twitter_description = EXCLUDED.twitter_description,
        twitter_image = EXCLUDED.twitter_image,
        robots_index = EXCLUDED.robots_index,
        robots_follow = EXCLUDED.robots_follow,
        internal_links = EXCLUDED.internal_links,
        seo_score = EXCLUDED.seo_score,
        score_breakdown = EXCLUDED.score_breakdown,
        technical_audit = EXCLUDED.technical_audit,
        last_model = EXCLUDED.last_model,
        last_optimized_at = EXCLUDED.last_optimized_at,
        approved_by = EXCLUDED.approved_by,
        updated_at = NOW()
    `

    await sql`
      UPDATE category_seo_runs SET
        status = 'approved',
        generated_payload = ${JSON.stringify(finalPayload)}::jsonb,
        score_after = ${finalScoreAfter.total},
        approved_by = ${params.adminEmail},
        approved_at = NOW(),
        updated_at = NOW()
      WHERE id = ${run.id}
    `

    await sql`
      INSERT INTO category_seo_history (
        id, category_id, run_id, previous_fields, new_fields,
        score_before, score_after, ai_provider, ai_model, approval_status,
        admin_id, admin_email, notes
      ) VALUES (
        ${historyId}, ${run.categoryId}, ${run.id},
        ${JSON.stringify({ seoSource: run.beforeSnapshot.seoSource, seoTitle: run.beforeSnapshot.seoTitle })}::jsonb,
        ${JSON.stringify({ seoTitle: finalPayload.seoTitle, metaDescription: finalPayload.metaDescription })}::jsonb,
        ${run.scoreBefore}, ${finalScoreAfter.total}, ${run.aiProvider}, ${run.aiModel}, 'approved',
        ${params.adminId}, ${params.adminEmail},
        ${activationMode === "activate_ai" ? "Approved & activated Category AI SEO" : "Saved Category AI SEO draft (manual kept active)"}
      )
    `

    const updatedRows = await sql`SELECT * FROM category_seo_runs WHERE id = ${run.id} LIMIT 1`
    run = mapDbCategoryRun(updatedRows[0])
  } else {
    const store = getInMemorySeoStore()
    if (activationMode === "activate_ai") {
      await sql`UPDATE categories SET seo_source = 'ai' WHERE id = ${run.categoryId}`
    }
    store.categoryMetadata[run.categoryId] = {
      ...finalPayload,
      seoScore: finalScoreAfter.total,
      lastOptimizedAt: new Date().toISOString(),
    }
    const idx = store.categoryRuns.findIndex((r) => r.id === run!.id)
    if (idx !== -1) {
      store.categoryRuns[idx] = {
        ...store.categoryRuns[idx],
        status: "approved",
        generatedPayload: finalPayload,
        scoreAfter: finalScoreAfter.total,
        scoreAfterBreakdown: finalScoreAfter,
        approvedBy: params.adminEmail,
        approvedAt: new Date().toISOString(),
      }
      run = store.categoryRuns[idx]
    }
  }

  try {
    revalidatePath(`/category/${run.beforeSnapshot.slug}`)
    revalidatePath("/sitemap.xml")
  } catch {}

  return { run, activated: activationMode === "activate_ai" }
}

export async function rejectCategorySeoRun(params: {
  runId: string
  adminId: string
  adminEmail: string
  reason?: string
}): Promise<void> {
  await ensureSeoSchema()
  const note = sanitizePlainText(params.reason || "Rejected by admin.", 400)
  if (hasDatabaseUrl) {
    await sql`
      UPDATE category_seo_runs SET
        status = 'rejected',
        error_message = ${note},
        updated_at = NOW()
      WHERE id = ${params.runId}
    `
  } else {
    const store = getInMemorySeoStore()
    const idx = store.categoryRuns.findIndex((r) => r.id === params.runId)
    if (idx !== -1) {
      store.categoryRuns[idx].status = "rejected"
      store.categoryRuns[idx].errorMessage = note
    }
  }
}

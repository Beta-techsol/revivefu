import { type NextRequest, NextResponse } from "next/server"
import { unstable_noStore as noStore } from "next/cache"
import { fetchCategorySeoSnapshots, getEligibleTargetProducts } from "@/lib/seo/categories"
import { ensureSeoSchema, getSeoSettings, hasDatabaseUrl } from "@/lib/seo/db"
import { fetchGa4OrganicOverview } from "@/lib/seo/ga4"
import { fetchGscPerformanceReport } from "@/lib/seo/gsc"
import { redactErrorMessage, requireAdmin } from "@/lib/seo/security"
import {
  buildPerformanceTrackerRows,
  buildPriorityQueue,
  detectKeywordCannibalization,
} from "@/lib/seo/strategy"
import { sql } from "@/lib/db"

export const dynamic = "force-dynamic"
export const revalidate = 0

const noStoreHeaders = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
}

async function getProductLastOptimizedMap(): Promise<Record<string, string>> {
  const map: Record<string, string> = {}
  if (!hasDatabaseUrl) return map
  try {
    const rows = await sql`
      SELECT product_id::text as product_id, MAX(created_at) as last_at
      FROM seo_optimization_history
      WHERE approval_status = 'approved'
      GROUP BY product_id
    `
    for (const r of rows || []) {
      if (r.product_id && r.last_at) {
        map[String(r.product_id)] = new Date(r.last_at).toISOString()
      }
    }
  } catch {
    // non-fatal
  }
  return map
}

export async function GET(request: NextRequest) {
  noStore()
  const auth = await requireAdmin(request)
  if (!auth.admin) {
    return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401, headers: noStoreHeaders })
  }

  try {
    await ensureSeoSchema()
    const settings = await getSeoSettings()
    const [{ products }, categories, optimizedMap, gscReport, ga4Overview] = await Promise.all([
      getEligibleTargetProducts(settings),
      fetchCategorySeoSnapshots(),
      getProductLastOptimizedMap(),
      fetchGscPerformanceReport(),
      fetchGa4OrganicOverview(),
    ])

    const cannibalizationConflicts = detectKeywordCannibalization(products, categories)
    const priorityQueue = buildPriorityQueue(products, optimizedMap, settings, gscReport, cannibalizationConflicts)
    const trackerRows = buildPerformanceTrackerRows(products, optimizedMap, gscReport, cannibalizationConflicts)

    return NextResponse.json(
      {
        success: true,
        data: {
          generatedAt: new Date().toISOString(),
          gsc: gscReport,
          ga4: ga4Overview,
          summary: {
            totalTrackedProducts: products.length,
            optimizedCount: Object.keys(optimizedMap).length,
            cannibalizationCount: cannibalizationConflicts.length,
            noindexCount: products.filter((p) => p.robotsIndex === false).length,
            highOpportunityCount: priorityQueue.filter((i) => i.priorityTier <= 3).length,
          },
          cannibalizationConflicts,
          priorityQueue: priorityQueue.slice(0, 25),
          trackerRows,
        },
      },
      { headers: noStoreHeaders },
    )
  } catch (err) {
    return NextResponse.json(
      { success: false, error: redactErrorMessage(err) },
      { status: 500, headers: noStoreHeaders },
    )
  }
}

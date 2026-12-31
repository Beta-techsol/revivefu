import { type NextRequest, NextResponse } from "next/server"
import { unstable_noStore as noStore } from "next/cache"
import { runDailySeoOptimization, SeoRunExecutionError } from "@/lib/seo/engine"
import { redactErrorMessage, requireAdmin } from "@/lib/seo/security"
import { extractSeoErrorDetails, SeoPersistenceValidationError } from "@/lib/seo/validation"

export const dynamic = "force-dynamic"
export const revalidate = 0
export const maxDuration = 60

const noStoreHeaders = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
}

/**
 * Phase 1 (Stages 1–4): Acquire concurrency-safe daily lock, select Office Furniture product,
 * run baseline analysis + research, and persist checkpoint BEFORE Gemini AI generation begins.
 */
export async function POST(request: NextRequest) {
  noStore()
  const auth = await requireAdmin(request)
  if (!auth.admin) {
    return NextResponse.json(
      { success: false, error: auth.error },
      { status: auth.status || 401, headers: noStoreHeaders },
    )
  }

  try {
    let body: { reoptimizeProductId?: string | null; retryRunId?: string | null } = {}
    try {
      body = await request.json()
    } catch {
      body = {}
    }

    const result = await runDailySeoOptimization({
      adminEmail: auth.admin.email,
      reoptimizeProductId: body.reoptimizeProductId ? String(body.reoptimizeProductId) : null,
      retryRunId: body.retryRunId ? String(body.retryRunId) : null,
      phase: "prepare",
    })

    const statusCode = result.status === "in_progress" ? 409 : 200
    return NextResponse.json({ success: true, ...result }, { status: statusCode, headers: noStoreHeaders })
  } catch (err) {
    if (err instanceof SeoRunExecutionError) {
      const msg = err.errorDetails ? err.message : redactErrorMessage(err)
      return NextResponse.json(
        {
          success: false,
          error: msg,
          errorCode: err.errorCode,
          errorDetails: err.errorDetails || extractSeoErrorDetails(err),
          failedStage: err.failedStage,
          safeToRetry: err.safeToRetry,
          progressState: err.progressState,
        },
        { status: err.statusCode, headers: noStoreHeaders },
      )
    }

    const msg = err instanceof SeoPersistenceValidationError ? err.message : redactErrorMessage(err)
    return NextResponse.json(
      {
        success: false,
        error: msg,
        errorCode: err instanceof SeoPersistenceValidationError ? err.errorCode : "PREPARE_ERROR",
        errorDetails: extractSeoErrorDetails(err),
        failedStage: "selecting_product",
        safeToRetry: true,
      },
      { status: err instanceof SeoPersistenceValidationError ? err.statusCode : 500, headers: noStoreHeaders },
    )
  }
}

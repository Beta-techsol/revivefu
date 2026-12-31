import { type NextRequest, NextResponse } from "next/server"
import { unstable_noStore as noStore } from "next/cache"
import { retryPreviewOnly, SeoRunExecutionError } from "@/lib/seo/engine"
import { redactErrorMessage, requireAdmin } from "@/lib/seo/security"

export const dynamic = "force-dynamic"
export const revalidate = 0
export const maxDuration = 60

const noStoreHeaders = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
}

/**
 * Phase 3 (Stages 6–7): Independently prepares Before vs After SEO preview from the
 * already-persisted AI payload. ZERO Gemini calls, ZERO research calls.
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
    let body: { runId?: string | null } = {}
    try {
      body = await request.json()
    } catch {
      body = {}
    }

    const runId = body.runId ? String(body.runId).trim() : ""
    if (!runId) {
      return NextResponse.json(
        { success: false, error: "runId is required to prepare SEO preview." },
        { status: 400, headers: noStoreHeaders },
      )
    }

    const result = await retryPreviewOnly(runId)
    return NextResponse.json({ success: true, ...result }, { headers: noStoreHeaders })
  } catch (err) {
    if (err instanceof SeoRunExecutionError) {
      return NextResponse.json(
        {
          success: false,
          error: err.message,
          errorCode: err.errorCode,
          failedStage: err.failedStage,
          safeToRetry: err.safeToRetry,
          progressState: err.progressState,
          generatedContentPreserved: err.progressState?.generatedContentPreserved ?? false,
        },
        { status: err.statusCode, headers: noStoreHeaders },
      )
    }

    return NextResponse.json(
      {
        success: false,
        error: redactErrorMessage(err),
        errorCode: "PREVIEW_ERROR",
        failedStage: "preparing_preview",
        safeToRetry: true,
      },
      { status: 500, headers: noStoreHeaders },
    )
  }
}

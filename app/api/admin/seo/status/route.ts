import { type NextRequest, NextResponse } from "next/server"
import { unstable_noStore as noStore } from "next/cache"
import { getDailyRunStatusByIdOrDate } from "@/lib/seo/engine"
import { redactErrorMessage, requireAdmin } from "@/lib/seo/security"

export const dynamic = "force-dynamic"
export const revalidate = 0

const noStoreHeaders = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
}

/**
 * Lightweight read-only run progress lookup.
 * Reads ONLY database state (never invokes Gemini or external SEO APIs).
 */
export async function GET(request: NextRequest) {
  noStore()
  const auth = await requireAdmin(request)
  if (!auth.admin) {
    return NextResponse.json(
      { success: false, error: auth.error },
      { status: auth.status || 401, headers: noStoreHeaders },
    )
  }

  try {
    const runId = request.nextUrl.searchParams.get("runId")?.trim() || null
    const { todayDate, run } = await getDailyRunStatusByIdOrDate(runId)

    return NextResponse.json(
      {
        success: true,
        todayDate,
        run: run
          ? {
              id: run.id,
              runDate: run.runDate,
              productId: run.productId,
              productName: run.beforeSnapshot?.name || null,
              productSlug: run.beforeSnapshot?.slug || null,
              status: run.status,
              currentStage: run.currentStage || run.progressState?.currentStage || null,
              progressState: run.progressState || null,
              streamLog: run.progressState?.streamLog || [],
              partialPayload: run.progressState?.partialPayload || null,
              streamingField: run.progressState?.streamingField || null,
              streamCharsReceived: run.progressState?.streamCharsReceived || 0,
              generatedPayload: run.generatedPayload || null,
              scoreBefore: run.scoreBefore,
              scoreAfter: run.scoreAfter,
              errorMessage: run.errorMessage,
              errorDetails: run.progressState?.errorDetails || null,
              startedAt: run.startedAt,
              completedAt: run.completedAt,
              completedStages: run.completedStages || run.progressState?.completedStages || [],
              previewStatus: run.previewStatus || run.progressState?.previewStatus || "pending",
              generatedContentPreserved: Boolean(
                run.generatedContentPreserved || run.generatedPayload || run.stageCheckpoint?.geminiStage?.payload,
              ),
              generatedAt: run.generatedAt || run.progressState?.generatedAt || null,
              attemptsCount: run.attemptsCount ?? run.progressState?.attemptsCount ?? 0,
              lastCheckpointAt: run.lastCheckpointAt || run.progressState?.lastCheckpointAt || null,
              nextActionMode: run.progressState?.nextActionMode || null,
              nextActionLabel: run.progressState?.nextActionLabel || null,
              hasDraftPayload: Boolean(run.generatedPayload || run.stageCheckpoint?.geminiStage?.payload),
            }
          : null,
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

import { type NextRequest, NextResponse } from "next/server"
import { unstable_noStore as noStore } from "next/cache"
import { z } from "zod"
import { runCategorySeoOptimization } from "@/lib/seo/category-engine"
import { redactErrorMessage, requireAdmin } from "@/lib/seo/security"
import { extractSeoErrorDetails, SeoPersistenceValidationError } from "@/lib/seo/validation"

export const dynamic = "force-dynamic"
export const revalidate = 0
export const maxDuration = 60

const noStoreHeaders = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
}

const runSchema = z.object({
  categoryId: z.string().min(1),
})

export async function POST(request: NextRequest) {
  noStore()
  const auth = await requireAdmin(request)
  if (!auth.admin) {
    return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401, headers: noStoreHeaders })
  }

  try {
    const json = await request.json()
    const parsed = runSchema.safeParse(json)
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: "Valid categoryId is required" },
        { status: 400, headers: noStoreHeaders },
      )
    }

    const result = await runCategorySeoOptimization({
      categoryId: parsed.data.categoryId,
      adminEmail: auth.admin.email,
      timeoutMs: 48000,
    })

    return NextResponse.json({ success: true, ...result }, { headers: noStoreHeaders })
  } catch (err) {
    const errorDetails = extractSeoErrorDetails(err)
    const msg = err instanceof SeoPersistenceValidationError ? err.message : redactErrorMessage(err)
    return NextResponse.json(
      { success: false, error: msg, errorDetails },
      { status: err instanceof SeoPersistenceValidationError ? err.statusCode : 400, headers: noStoreHeaders },
    )
  }
}

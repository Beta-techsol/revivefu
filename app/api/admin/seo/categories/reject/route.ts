import { type NextRequest, NextResponse } from "next/server"
import { unstable_noStore as noStore } from "next/cache"
import { z } from "zod"
import { rejectCategorySeoRun } from "@/lib/seo/category-engine"
import { redactErrorMessage, requireAdmin } from "@/lib/seo/security"

export const dynamic = "force-dynamic"
export const revalidate = 0

const noStoreHeaders = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
}

const rejectSchema = z.object({
  runId: z.string().min(1),
  reason: z.string().optional(),
})

export async function POST(request: NextRequest) {
  noStore()
  const auth = await requireAdmin(request)
  if (!auth.admin) {
    return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401, headers: noStoreHeaders })
  }

  try {
    const json = await request.json()
    const parsed = rejectSchema.safeParse(json)
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: "runId is required" }, { status: 400, headers: noStoreHeaders })
    }

    await rejectCategorySeoRun({
      runId: parsed.data.runId,
      adminId: auth.admin.id,
      adminEmail: auth.admin.email,
      reason: parsed.data.reason,
    })

    return NextResponse.json({ success: true, message: "Category AI SEO run rejected." }, { headers: noStoreHeaders })
  } catch (err) {
    return NextResponse.json(
      { success: false, error: redactErrorMessage(err) },
      { status: 400, headers: noStoreHeaders },
    )
  }
}

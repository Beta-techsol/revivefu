import { type NextRequest, NextResponse } from "next/server"
import { unstable_noStore as noStore } from "next/cache"
import { rejectDailyRun } from "@/lib/seo/engine"
import { redactErrorMessage, requireAdmin } from "@/lib/seo/security"

export const dynamic = "force-dynamic"
export const revalidate = 0

const noStoreHeaders = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
}

export async function POST(request: NextRequest) {
  noStore()
  const auth = await requireAdmin(request)
  if (!auth.admin) {
    return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401, headers: noStoreHeaders })
  }

  try {
    const body = await request.json()
    if (!body?.runId) {
      return NextResponse.json({ success: false, error: "runId is required" }, { status: 400, headers: noStoreHeaders })
    }

    await rejectDailyRun({
      runId: String(body.runId),
      adminId: auth.admin.id,
      adminEmail: auth.admin.email,
      reason: body.reason ? String(body.reason) : undefined,
    })

    return NextResponse.json(
      { success: true, message: "Draft rejected. No product data was changed and today's slot remains available." },
      { headers: noStoreHeaders },
    )
  } catch (err) {
    return NextResponse.json(
      { success: false, error: redactErrorMessage(err) },
      { status: 400, headers: noStoreHeaders },
    )
  }
}

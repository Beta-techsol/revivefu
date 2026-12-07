import { type NextRequest, NextResponse } from "next/server"
import { unstable_noStore as noStore } from "next/cache"
import { restoreHistoryRecord } from "@/lib/seo/engine"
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
    if (!body?.historyId) {
      return NextResponse.json({ success: false, error: "historyId is required" }, { status: 400, headers: noStoreHeaders })
    }

    const res = await restoreHistoryRecord({
      historyId: String(body.historyId),
      adminId: auth.admin.id,
      adminEmail: auth.admin.email,
    })

    return NextResponse.json(
      {
        success: true,
        message: "Previous SEO values restored cleanly without changing product slug or URL.",
        ...res,
      },
      { headers: noStoreHeaders },
    )
  } catch (err) {
    return NextResponse.json(
      { success: false, error: redactErrorMessage(err) },
      { status: 400, headers: noStoreHeaders },
    )
  }
}

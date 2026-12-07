import { type NextRequest, NextResponse } from "next/server"
import { unstable_noStore as noStore } from "next/cache"
import { runDailySeoOptimization } from "@/lib/seo/engine"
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
    let body: { reoptimizeProductId?: string | null } = {}
    try {
      body = await request.json()
    } catch {
      body = {}
    }

    const result = await runDailySeoOptimization({
      adminEmail: auth.admin.email,
      reoptimizeProductId: body.reoptimizeProductId ? String(body.reoptimizeProductId) : null,
    })

    const statusCode = result.status === "in_progress" ? 409 : 200
    return NextResponse.json({ success: true, ...result }, { status: statusCode, headers: noStoreHeaders })
  } catch (err) {
    const msg = redactErrorMessage(err)
    console.error("Daily SEO run error:", msg)
    return NextResponse.json({ success: false, error: msg }, { status: 400, headers: noStoreHeaders })
  }
}

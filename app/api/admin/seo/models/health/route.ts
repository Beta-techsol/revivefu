import { type NextRequest, NextResponse } from "next/server"
import { unstable_noStore as noStore } from "next/cache"
import { clearModelCooldown, listModelHealthRecords } from "@/lib/seo/db"
import { redactErrorMessage, requireAdmin } from "@/lib/seo/security"

export const dynamic = "force-dynamic"
export const revalidate = 0

const noStoreHeaders = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
}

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
    const models = await listModelHealthRecords()
    return NextResponse.json({ success: true, data: { models } }, { headers: noStoreHeaders })
  } catch (err) {
    return NextResponse.json(
      { success: false, error: redactErrorMessage(err) },
      { status: 500, headers: noStoreHeaders },
    )
  }
}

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
    let body: { action?: string; model?: string } = {}
    try {
      body = await request.json()
    } catch {
      body = {}
    }
    if (body.action === "reset_cooldown") {
      await clearModelCooldown(body.model || undefined)
    }
    const models = await listModelHealthRecords()
    return NextResponse.json(
      { success: true, message: "Model cooldown cleared.", data: { models } },
      { headers: noStoreHeaders },
    )
  } catch (err) {
    return NextResponse.json(
      { success: false, error: redactErrorMessage(err) },
      { status: 500, headers: noStoreHeaders },
    )
  }
}

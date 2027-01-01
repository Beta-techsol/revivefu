import { type NextRequest, NextResponse } from "next/server"
import { unstable_noStore as noStore } from "next/cache"
import {
  buildMerchantCatalogAudit,
  fetchActiveCatalogForMerchant,
  getCanonicalBaseUrl,
  runProductUrlHealthCheck,
  type MerchantCatalogAuditReport,
} from "@/lib/merchant/catalog"
import { redactErrorMessage, requireAdmin } from "@/lib/seo/security"

export const dynamic = "force-dynamic"
export const revalidate = 0

const noStoreHeaders = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
}

const globalForMerchant = globalThis as typeof globalThis & {
  __lastMerchantAudit?: MerchantCatalogAuditReport
}

function getAllowedCheckOrigin(request: NextRequest): string {
  const configured: string[] = []
  for (const envUrl of [process.env.APP_URL, process.env.NEXT_PUBLIC_BASE_URL]) {
    if (envUrl?.trim()) {
      try {
        configured.push(new URL(envUrl.trim()).origin)
      } catch {
        // ignore invalid env URL
      }
    }
  }
  const reqHost = (request.headers.get("x-forwarded-host") || request.headers.get("host") || "").split(",")[0].trim()
  if (reqHost) {
    const isLocal = /^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(reqHost)
    const proto = isLocal ? "http" : request.headers.get("x-forwarded-proto") || "https"
    const candidate = `${proto}://${reqHost}`
    if (isLocal || configured.includes(candidate)) {
      return candidate
    }
  }
  return configured[0] || getCanonicalBaseUrl()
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
    const checkHealth = request.nextUrl.searchParams.get("checkHealth") === "1"
    const rawLimit = Number.parseInt(request.nextUrl.searchParams.get("limit") || "0", 10)
    const baseUrl = getCanonicalBaseUrl()
    const products = await fetchActiveCatalogForMerchant(baseUrl)
    const { validProducts, report } = buildMerchantCatalogAudit(products, baseUrl)

    if (checkHealth) {
      const targetProducts =
        Number.isFinite(rawLimit) && rawLimit > 0 ? validProducts.slice(0, Math.min(rawLimit, validProducts.length)) : validProducts
      const checkOrigin = getAllowedCheckOrigin(request)
      report.healthCheck = await runProductUrlHealthCheck(targetProducts, checkOrigin, {
        concurrency: 6,
        timeoutMs: 10000,
      })
    }

    globalForMerchant.__lastMerchantAudit = report
    return NextResponse.json({ success: true, data: report }, { headers: noStoreHeaders })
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
    let body: { checkHealth?: boolean; limit?: number } = {}
    try {
      body = (await request.json()) as { checkHealth?: boolean; limit?: number }
    } catch {
      body = {}
    }

    const baseUrl = getCanonicalBaseUrl()
    const products = await fetchActiveCatalogForMerchant(baseUrl)
    const { validProducts, report } = buildMerchantCatalogAudit(products, baseUrl)

    if (body.checkHealth) {
      const rawLimit = Number.parseInt(String(body.limit || "0"), 10)
      const targetProducts =
        Number.isFinite(rawLimit) && rawLimit > 0
          ? validProducts.slice(0, Math.min(rawLimit, validProducts.length))
          : validProducts
      const checkOrigin = getAllowedCheckOrigin(request)
      report.healthCheck = await runProductUrlHealthCheck(targetProducts, checkOrigin, {
        concurrency: 6,
        timeoutMs: 10000,
      })
    }

    globalForMerchant.__lastMerchantAudit = report
    return NextResponse.json({ success: true, data: report }, { headers: noStoreHeaders })
  } catch (err) {
    return NextResponse.json(
      { success: false, error: redactErrorMessage(err) },
      { status: 500, headers: noStoreHeaders },
    )
  }
}

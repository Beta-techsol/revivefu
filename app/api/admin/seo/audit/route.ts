import { type NextRequest, NextResponse } from "next/server"
import { unstable_noStore as noStore } from "next/cache"
import { getEligibleTargetProducts } from "@/lib/seo/categories"
import { getInMemorySeoStore, getSeoSettings, hasDatabaseUrl } from "@/lib/seo/db"
import { redactErrorMessage, requireAdmin } from "@/lib/seo/security"
import { runTechnicalSeoAudit } from "@/lib/seo/technical-audit"
import type { ProductSeoSnapshot } from "@/lib/seo/types"

export const dynamic = "force-dynamic"
export const revalidate = 0

const noStoreHeaders = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
}

function applyPreviewOverlay(products: ProductSeoSnapshot[]): ProductSeoSnapshot[] {
  if (hasDatabaseUrl) return products
  const store = getInMemorySeoStore()
  return products.map((p) => {
    const m = store.metadata[p.productId]
    const links = store.internalLinks[p.productId] || []
    if (!m && links.length === 0) return p
    return {
      ...p,
      seoTitle: m?.seoTitle ?? p.seoTitle,
      metaDescription: m?.metaDescription ?? p.metaDescription,
      focusKeyword: m?.focusKeyword ?? p.focusKeyword,
      secondaryKeywords: m?.secondaryKeywords ?? p.secondaryKeywords,
      longTailKeywords: m?.longTailKeywords ?? p.longTailKeywords,
      shortDescription: m?.shortDescription ?? p.shortDescription,
      description: m?.optimizedDescription ?? p.description,
      imageAltTexts: m?.imageAltTexts ?? p.imageAltTexts,
      faqs: m?.faqs ?? p.faqs,
      internalLinks: links.filter((l) => l.isApproved),
    }
  })
}

export async function GET(request: NextRequest) {
  noStore()
  const auth = await requireAdmin(request)
  if (!auth.admin) {
    return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401, headers: noStoreHeaders })
  }

  try {
    const productId = request.nextUrl.searchParams.get("productId")?.trim() || null
    const settings = await getSeoSettings()
    const { products: rawProducts } = await getEligibleTargetProducts(settings)
    const products = applyPreviewOverlay(rawProducts)

    if (productId) {
      const target = products.find((p) => p.productId === productId)
      if (!target) {
        return NextResponse.json(
          { success: false, error: "Target Office Furniture product not found." },
          { status: 404, headers: noStoreHeaders },
        )
      }
      const audit = runTechnicalSeoAudit(target)
      return NextResponse.json(
        {
          success: true,
          data: {
            audits: [audit],
            summary: {
              totalAudited: 1,
              averageScore: audit.score,
              passCount: audit.checks.filter((c) => c.status === "pass").length,
              warningCount: audit.checks.filter((c) => c.status === "warning").length,
              failCount: audit.checks.filter((c) => c.status === "fail").length,
            },
          },
        },
        { headers: noStoreHeaders },
      )
    }

    const audits = products.map((p) => runTechnicalSeoAudit(p))
    const totalAudited = audits.length
    const averageScore =
      totalAudited > 0 ? Math.round(audits.reduce((sum, a) => sum + a.score, 0) / totalAudited) : 0
    const passCount = audits.reduce((acc, a) => acc + a.checks.filter((c) => c.status === "pass").length, 0)
    const warningCount = audits.reduce((acc, a) => acc + a.checks.filter((c) => c.status === "warning").length, 0)
    const failCount = audits.reduce((acc, a) => acc + a.checks.filter((c) => c.status === "fail").length, 0)

    return NextResponse.json(
      {
        success: true,
        data: {
          audits,
          summary: {
            totalAudited,
            averageScore,
            passCount,
            warningCount,
            failCount,
          },
        },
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

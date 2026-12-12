import { type NextRequest, NextResponse } from "next/server"
import { unstable_noStore as noStore } from "next/cache"
import { z } from "zod"
import { getEligibleTargetProducts, isProductEligibleForTargetCategories } from "@/lib/seo/categories"
import { getSeoSettings } from "@/lib/seo/db"
import { gatherProductResearch, getCachedResearch } from "@/lib/seo/keyword-research"
import { redactErrorMessage, requireAdmin } from "@/lib/seo/security"
import { extractSeoErrorDetails, SeoPersistenceValidationError } from "@/lib/seo/validation"

export const dynamic = "force-dynamic"
export const revalidate = 0

const noStoreHeaders = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
}

const refreshSchema = z.object({
  productId: z.string().min(1),
  forceRefresh: z.boolean().optional(),
})

export async function GET(request: NextRequest) {
  noStore()
  const auth = await requireAdmin(request)
  if (!auth.admin) {
    return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401, headers: noStoreHeaders })
  }

  try {
    const productId = request.nextUrl.searchParams.get("productId")?.trim() || null
    const settings = await getSeoSettings()
    const { products } = await getEligibleTargetProducts(settings)

    const summaries = products.map((p) => ({
      productId: p.productId,
      name: p.name,
      slug: p.slug,
      sku: p.sku,
      categoryName: p.categoryName,
      focusKeyword: p.focusKeyword,
    }))

    const targetProduct = productId
      ? products.find((p) => p.productId === productId) || null
      : products[0] || null

    if (!targetProduct) {
      return NextResponse.json(
        {
          success: true,
          data: {
            eligibleProducts: summaries,
            selectedProduct: null,
            research: null,
          },
        },
        { headers: noStoreHeaders },
      )
    }

    const research = await getCachedResearch(targetProduct.productId)

    return NextResponse.json(
      {
        success: true,
        data: {
          eligibleProducts: summaries,
          selectedProduct: {
            productId: targetProduct.productId,
            name: targetProduct.name,
            slug: targetProduct.slug,
            categoryName: targetProduct.categoryName,
            productUrl: targetProduct.productUrl,
          },
          research,
        },
      },
      { headers: noStoreHeaders },
    )
  } catch (err) {
    const errorDetails = extractSeoErrorDetails(err)
    const msg = err instanceof SeoPersistenceValidationError ? err.message : redactErrorMessage(err)
    return NextResponse.json(
      { success: false, error: msg, errorDetails },
      { status: err instanceof SeoPersistenceValidationError ? err.statusCode : 500, headers: noStoreHeaders },
    )
  }
}

export async function POST(request: NextRequest) {
  noStore()
  const auth = await requireAdmin(request)
  if (!auth.admin) {
    return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401, headers: noStoreHeaders })
  }

  try {
    const json = await request.json()
    const parsed = refreshSchema.safeParse(json)
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || "Invalid research request payload" },
        { status: 400, headers: noStoreHeaders },
      )
    }

    const settings = await getSeoSettings()
    const eligibility = await isProductEligibleForTargetCategories(parsed.data.productId, settings)
    if (!eligibility.eligible || !eligibility.product) {
      return NextResponse.json(
        { success: false, error: eligibility.reason || "Product is not eligible for Office Furniture SEO research." },
        { status: 400, headers: noStoreHeaders },
      )
    }

    const research = await gatherProductResearch(eligibility.product, parsed.data.forceRefresh !== false)

    return NextResponse.json(
      {
        success: true,
        data: {
          selectedProduct: {
            productId: eligibility.product.productId,
            name: eligibility.product.name,
            slug: eligibility.product.slug,
            categoryName: eligibility.product.categoryName,
            productUrl: eligibility.product.productUrl,
          },
          research,
        },
      },
      { headers: noStoreHeaders },
    )
  } catch (err) {
    const errorDetails = extractSeoErrorDetails(err)
    const msg = err instanceof SeoPersistenceValidationError ? err.message : redactErrorMessage(err)
    return NextResponse.json(
      { success: false, error: msg, errorDetails },
      { status: err instanceof SeoPersistenceValidationError ? err.statusCode : 500, headers: noStoreHeaders },
    )
  }
}

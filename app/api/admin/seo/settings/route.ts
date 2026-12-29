import { type NextRequest, NextResponse } from "next/server"
import { unstable_noStore as noStore } from "next/cache"
import { z } from "zod"
import { fetchAllCategories, resolveTargetCategories } from "@/lib/seo/categories"
import { getSeoSettings, listModelHealthRecords, updateSeoSettings } from "@/lib/seo/db"
import { isAllowedGeminiModel, listVerifiedGeminiModels } from "@/lib/seo/gemini"
import { redactErrorMessage, requireAdmin } from "@/lib/seo/security"

export const dynamic = "force-dynamic"
export const revalidate = 0

const noStoreHeaders = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
}

const updateSettingsSchema = z.object({
  geminiModel: z.string().min(2).max(100).optional(),
  targetCategorySlugs: z.array(z.string()).optional(),
  targetCategoryIds: z.array(z.string()).optional(),
  excludedCategorySlugs: z.array(z.string()).optional(),
  reoptimizeAfterDays: z.number().int().min(1).max(365).optional(),
  researchCacheHours: z.number().int().min(1).max(168).optional(),
  brandVoiceNotes: z.string().min(5).max(1500).optional(),
  includeBrandInTitle: z.boolean().optional(),
})

export async function GET(request: NextRequest) {
  noStore()
  const auth = await requireAdmin(request)
  if (!auth.admin) {
    return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401, headers: noStoreHeaders })
  }

  try {
    const refresh = request.nextUrl.searchParams.get("refresh") === "true"
    const settings = await getSeoSettings()
    const [modelsResult, allCategories, resolution, modelHealth] = await Promise.all([
      listVerifiedGeminiModels({ refresh }),
      fetchAllCategories(),
      resolveTargetCategories(settings),
      listModelHealthRecords(),
    ])

    return NextResponse.json(
      {
        success: true,
        data: {
          settings,
          gemini: { ...modelsResult, modelHealth },
          categories: {
            all: allCategories,
            roots: resolution.rootCategories,
            included: resolution.includedCategories,
            includedIds: resolution.includedCategoryIds,
            excludedIds: resolution.excludedCategoryIds,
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

export async function PUT(request: NextRequest) {
  noStore()
  const auth = await requireAdmin(request)
  if (!auth.admin) {
    return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401, headers: noStoreHeaders })
  }

  try {
    const json = await request.json()
    const parsed = updateSettingsSchema.safeParse(json)
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || "Invalid settings payload" },
        { status: 400, headers: noStoreHeaders },
      )
    }

    if (parsed.data.geminiModel) {
      const check = isAllowedGeminiModel(parsed.data.geminiModel)
      if (!check.allowed) {
        return NextResponse.json(
          { success: false, error: check.reason || "Selected Gemini model is not allowed." },
          { status: 400, headers: noStoreHeaders },
        )
      }
    }

    const updated = await updateSeoSettings(parsed.data, auth.admin.email)
    const resolution = await resolveTargetCategories(updated)

    return NextResponse.json(
      {
        success: true,
        message: "SEO settings updated successfully.",
        data: {
          settings: updated,
          categories: {
            roots: resolution.rootCategories,
            included: resolution.includedCategories,
            includedIds: resolution.includedCategoryIds,
            excludedIds: resolution.excludedCategoryIds,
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

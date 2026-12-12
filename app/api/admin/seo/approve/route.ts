import { type NextRequest, NextResponse } from "next/server"
import { unstable_noStore as noStore } from "next/cache"
import { z } from "zod"
import { approveAndSaveDailyRun } from "@/lib/seo/engine"
import { redactErrorMessage, requireAdmin } from "@/lib/seo/security"
import { extractSeoErrorDetails, SeoPersistenceValidationError } from "@/lib/seo/validation"

export const dynamic = "force-dynamic"
export const revalidate = 0

const noStoreHeaders = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
}

const approveSchema = z.object({
  runId: z.string().min(1),
  activationMode: z.enum(["activate_ai", "save_ai_only"]).optional(),
  edits: z
    .object({
      seoTitle: z.string().optional(),
      metaDescription: z.string().optional(),
      focusKeyword: z.string().optional(),
      secondaryKeywords: z.array(z.string()).optional(),
      longTailKeywords: z.array(z.string()).optional(),
      semanticKeywords: z.array(z.string()).optional(),
      searchIntent: z.string().optional(),
      shortDescription: z.string().optional(),
      descriptionHtml: z.string().optional(),
      applyDescription: z.boolean().optional(),
      ogTitle: z.string().optional(),
      ogDescription: z.string().optional(),
      twitterTitle: z.string().optional(),
      twitterDescription: z.string().optional(),
      robotsIndex: z.boolean().optional(),
      robotsFollow: z.boolean().optional(),
      relatedSearchTerms: z.array(z.string()).optional(),
      imageAltTexts: z
        .array(
          z.object({
            imageUrl: z.string(),
            altText: z.string(),
            title: z.string().optional(),
            description: z.string().optional(),
          }),
        )
        .optional(),
      faqs: z
        .array(
          z.object({
            question: z.string(),
            answer: z.string(),
          }),
        )
        .optional(),
    })
    .optional(),
})

export async function POST(request: NextRequest) {
  noStore()
  const auth = await requireAdmin(request)
  if (!auth.admin) {
    return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401, headers: noStoreHeaders })
  }

  try {
    const json = await request.json()
    const parsed = approveSchema.safeParse(json)
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || "Invalid approval payload" },
        { status: 400, headers: noStoreHeaders },
      )
    }

    const result = await approveAndSaveDailyRun({
      runId: parsed.data.runId,
      adminId: auth.admin.id,
      adminEmail: auth.admin.email,
      activationMode: parsed.data.activationMode,
      edits: parsed.data.edits,
    })

    return NextResponse.json(
      {
        success: true,
        message: result.activated
          ? "Approved and activated AI SEO on storefront (manual product SEO preserved)."
          : "Approved and saved AI SEO draft (manual product SEO remains active).",
        ...result,
      },
      { headers: noStoreHeaders },
    )
  } catch (err) {
    const errorDetails = extractSeoErrorDetails(err)
    const msg = err instanceof SeoPersistenceValidationError ? err.message : redactErrorMessage(err)
    return NextResponse.json(
      { success: false, error: msg, errorDetails },
      { status: err instanceof SeoPersistenceValidationError ? err.statusCode : 400, headers: noStoreHeaders },
    )
  }
}

import { type NextRequest, NextResponse } from "next/server"
import { unstable_noStore as noStore } from "next/cache"
import { z } from "zod"
import { getIntegrationsSummary } from "@/lib/seo/engine"
import { verifyGa4Connection } from "@/lib/seo/ga4"
import { getGeminiClient, listVerifiedGeminiModels } from "@/lib/seo/gemini"
import {
  disconnectIntegration,
  resolveOAuthCallbackUrl,
  saveIntegrationConnection,
} from "@/lib/seo/google-oauth"
import { verifyGscConnection } from "@/lib/seo/gsc"
import { redactErrorMessage, requireAdmin } from "@/lib/seo/security"

export const dynamic = "force-dynamic"
export const revalidate = 0

const noStoreHeaders = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
}

const actionSchema = z.object({
  action: z.enum(["test_gemini", "test_gsc", "test_ga4", "update_config", "disconnect"]),
  provider: z.enum(["gsc", "ga4", "gemini"]).optional(),
  siteUrl: z.string().max(400).optional(),
  propertyId: z.string().max(100).optional(),
})

export async function GET(request: NextRequest) {
  noStore()
  const auth = await requireAdmin(request)
  if (!auth.admin) {
    return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401, headers: noStoreHeaders })
  }

  try {
    const integrations = await getIntegrationsSummary()
    const callbackUrl = resolveOAuthCallbackUrl(request.nextUrl.origin)
    return NextResponse.json(
      {
        success: true,
        data: {
          integrations,
          callbackUrl,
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

export async function POST(request: NextRequest) {
  noStore()
  const auth = await requireAdmin(request)
  if (!auth.admin) {
    return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401, headers: noStoreHeaders })
  }

  try {
    const json = await request.json()
    const parsed = actionSchema.safeParse(json)
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || "Invalid integration action" },
        { status: 400, headers: noStoreHeaders },
      )
    }

    const { action, provider, siteUrl, propertyId } = parsed.data

    if (action === "test_gemini") {
      if (!process.env.GEMINI_API_KEY?.trim()) {
        return NextResponse.json(
          {
            success: false,
            error: "GEMINI_API_KEY is not configured in server environment variables (Settings -> Secrets).",
          },
          { status: 400, headers: noStoreHeaders },
        )
      }
      const ai = getGeminiClient()
      const pager = await ai.models.list({ config: { pageSize: 10 } })
      const available: string[] = []
      for await (const m of pager) {
        if (m.name) available.push(String(m.name).replace(/^models\//, ""))
      }
      const verified = await listVerifiedGeminiModels()
      return NextResponse.json(
        {
          success: true,
          message: `Gemini API connection verified (${available.length} models listed).`,
          data: { models: verified.models, verificationNote: verified.verificationNote },
        },
        { headers: noStoreHeaders },
      )
    }

    if (action === "test_gsc") {
      const res = await verifyGscConnection()
      const integrations = await getIntegrationsSummary()
      return NextResponse.json(
        {
          success: res.ok,
          message: res.ok
            ? `Search Console connected (${res.sites?.length || 0} verified properties found).`
            : res.error || "Search Console test failed.",
          data: { result: res, integrations },
        },
        { status: res.ok ? 200 : 400, headers: noStoreHeaders },
      )
    }

    if (action === "test_ga4") {
      const res = await verifyGa4Connection()
      const integrations = await getIntegrationsSummary()
      return NextResponse.json(
        {
          success: res.ok,
          message: res.ok
            ? `Google Analytics 4 connected (Property ${res.propertyId}).`
            : res.error || "Google Analytics 4 test failed.",
          data: { result: res, integrations },
        },
        { status: res.ok ? 200 : 400, headers: noStoreHeaders },
      )
    }

    if (action === "update_config") {
      if (provider === "gsc") {
        const cleanSiteUrl = (siteUrl || "").trim()
        if (!cleanSiteUrl) {
          return NextResponse.json(
            { success: false, error: "Site URL is required (e.g. https://revivefurniture.pk/ or sc-domain:revivefurniture.pk)." },
            { status: 400, headers: noStoreHeaders },
          )
        }
        await saveIntegrationConnection("gsc", { siteUrl: cleanSiteUrl })
      } else if (provider === "ga4") {
        const cleanPropId = (propertyId || "").trim().replace(/^properties\//, "")
        if (!/^\d{5,15}$/.test(cleanPropId)) {
          return NextResponse.json(
            { success: false, error: "Enter a valid numeric GA4 Property ID (e.g. 123456789)." },
            { status: 400, headers: noStoreHeaders },
          )
        }
        await saveIntegrationConnection("ga4", { propertyId: cleanPropId })
      } else {
        return NextResponse.json(
          { success: false, error: "Specify provider ('gsc' or 'ga4') to update." },
          { status: 400, headers: noStoreHeaders },
        )
      }

      const integrations = await getIntegrationsSummary()
      return NextResponse.json(
        {
          success: true,
          message: `${provider.toUpperCase()} configuration saved.`,
          data: { integrations },
        },
        { headers: noStoreHeaders },
      )
    }

    if (action === "disconnect") {
      if (provider !== "gsc" && provider !== "ga4") {
        return NextResponse.json(
          { success: false, error: "Only 'gsc' or 'ga4' OAuth connections can be disconnected here." },
          { status: 400, headers: noStoreHeaders },
        )
      }
      await disconnectIntegration(provider)
      const integrations = await getIntegrationsSummary()
      return NextResponse.json(
        {
          success: true,
          message: `${provider.toUpperCase()} OAuth connection disconnected.`,
          data: { integrations },
        },
        { headers: noStoreHeaders },
      )
    }

    return NextResponse.json({ success: false, error: "Unsupported action" }, { status: 400, headers: noStoreHeaders })
  } catch (err) {
    return NextResponse.json(
      { success: false, error: redactErrorMessage(err) },
      { status: 500, headers: noStoreHeaders },
    )
  }
}

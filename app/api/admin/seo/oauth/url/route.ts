import { type NextRequest, NextResponse } from "next/server"
import { unstable_noStore as noStore } from "next/cache"
import {
  buildGoogleOAuthUrl,
  doesProviderNeedConsent,
  type GoogleOAuthProvider,
} from "@/lib/seo/google-oauth"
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
    return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401, headers: noStoreHeaders })
  }

  const rawProvider = request.nextUrl.searchParams.get("provider")?.trim().toLowerCase()
  if (rawProvider !== "gsc" && rawProvider !== "ga4") {
    return NextResponse.json(
      { success: false, error: "Query parameter 'provider' must be 'gsc' or 'ga4'." },
      { status: 400, headers: noStoreHeaders },
    )
  }

  try {
    const provider: GoogleOAuthProvider = rawProvider
    const forceConsentParam = request.nextUrl.searchParams.get("forceConsent")
    const forceConsent = forceConsentParam === "1" || forceConsentParam === "true"
    const requireConsent = forceConsent || (await doesProviderNeedConsent(provider))
    const { url, callbackUrl, promptMode } = buildGoogleOAuthUrl(provider, auth.admin.email, request.nextUrl.origin, {
      requireConsent,
    })
    return NextResponse.json(
      {
        success: true,
        data: { provider, url, callbackUrl, promptMode },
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

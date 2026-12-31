import { type NextRequest, NextResponse } from "next/server"
import { unstable_noStore as noStore } from "next/cache"
import {
  exchangeAuthorizationCode,
  parseAndVerifyOAuthState,
  resolveOAuthCallbackUrl,
  saveIntegrationConnection,
} from "@/lib/seo/google-oauth"
import { redactErrorMessage } from "@/lib/seo/security"

export const dynamic = "force-dynamic"
export const revalidate = 0

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function buildPopupHtml(params: { ok: boolean; provider?: string; message: string }): NextResponse {
  const safeMsg = escapeHtml(params.message)
  const payload = JSON.stringify({
    type: params.ok ? "SEO_OAUTH_SUCCESS" : "SEO_OAUTH_ERROR",
    provider: params.provider || null,
    message: params.message,
  }).replace(/</g, "\\u003c")

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Revive AI SEO OAuth</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #f9fafb; color: #111827; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; }
    .box { background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 28px; max-width: 420px; text-align: center; box-shadow: 0 4px 18px rgba(0,0,0,0.06); }
    h1 { font-size: 18px; margin: 0 0 10px; color: ${params.ok ? "#065f46" : "#991b1b"}; }
    p { font-size: 14px; color: #4b5563; line-height: 1.5; margin: 0 0 16px; }
    button { background: #C53D39; color: #fff; border: 0; border-radius: 8px; padding: 8px 16px; font-size: 13px; cursor: pointer; }
  </style>
</head>
<body>
  <div class="box">
    <h1>${params.ok ? "Authorization Complete" : "Authorization Failed"}</h1>
    <p>${safeMsg}</p>
    <button onclick="window.close()">Close Window</button>
  </div>
  <script>
    (function() {
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(${payload}, window.location.origin);
        }
      } catch (e) {}
      setTimeout(function() { window.close(); }, ${params.ok ? 1100 : 3000});
    })();
  </script>
</body>
</html>`

  return new NextResponse(html, {
    status: params.ok ? 200 : 400,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
    },
  })
}

export async function GET(request: NextRequest) {
  noStore()
  const searchParams = request.nextUrl.searchParams
  const oauthError = searchParams.get("error")
  const state = searchParams.get("state") || ""
  const code = searchParams.get("code") || ""

  const parsedState = parseAndVerifyOAuthState(state)
  if (!parsedState) {
    return buildPopupHtml({
      ok: false,
      message: "Invalid or expired OAuth state parameter. Please restart the connection from Admin SEO Settings.",
    })
  }

  if (oauthError) {
    return buildPopupHtml({
      ok: false,
      provider: parsedState.provider,
      message: `Google authorization was canceled or denied (${oauthError}).`,
    })
  }

  if (!code) {
    return buildPopupHtml({
      ok: false,
      provider: parsedState.provider,
      message: "Missing authorization code from Google.",
    })
  }

  try {
    const redirectUri = resolveOAuthCallbackUrl(request.nextUrl.origin)
    const tokenResult = await exchangeAuthorizationCode(parsedState.provider, code, redirectUri)

    const saved = await saveIntegrationConnection(parsedState.provider, {
      refreshToken: tokenResult.refreshToken,
      accessToken: tokenResult.accessToken,
      expiresInSeconds: tokenResult.expiresIn,
      scope: tokenResult.scope,
      accountId: tokenResult.accountId,
      accountEmail: tokenResult.accountEmail,
      lastError: null,
    })

    const label = parsedState.provider === "gsc" ? "Google Search Console" : "Google Analytics 4"
    if (!saved.refreshTokenAvailable) {
      return buildPopupHtml({
        ok: false,
        provider: parsedState.provider,
        message: `${label} authorized, but Google did not return a permanent offline refresh token and no valid token is stored yet. Please click Reconnect and approve consent so automatic token refresh can work.`,
      })
    }

    return buildPopupHtml({
      ok: true,
      provider: parsedState.provider,
      message: `${label} connected${tokenResult.accountEmail ? ` as ${tokenResult.accountEmail}` : ""}. Refresh token encrypted and saved for automatic renewal. Returning to Revive AI SEO Center...`,
    })
  } catch (err) {
    return buildPopupHtml({
      ok: false,
      provider: parsedState.provider,
      message: redactErrorMessage(err),
    })
  }
}

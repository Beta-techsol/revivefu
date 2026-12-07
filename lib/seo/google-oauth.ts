import { sql } from "@/lib/db"
import { ensureSeoSchema, getInMemorySeoStore, hasDatabaseUrl } from "./db"
import { decryptSecret, encryptSecret, redactErrorMessage, signOAuthState, verifyOAuthState } from "./security"

export type GoogleOAuthProvider = "gsc" | "ga4"

export const GOOGLE_OAUTH_SCOPES: Record<GoogleOAuthProvider, string[]> = {
  gsc: ["https://www.googleapis.com/auth/webmasters.readonly", "https://www.googleapis.com/auth/userinfo.email"],
  ga4: ["https://www.googleapis.com/auth/analytics.readonly", "https://www.googleapis.com/auth/userinfo.email"],
}

export function getGoogleClientCredentials(provider: GoogleOAuthProvider): {
  clientId: string | null
  clientSecret: string | null
  envRefreshToken: string | null
} {
  if (provider === "gsc") {
    return {
      clientId: process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_ID?.trim() || null,
      clientSecret: process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET?.trim() || null,
      envRefreshToken: process.env.GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN?.trim() || null,
    }
  }
  return {
    clientId: process.env.GOOGLE_ANALYTICS_CLIENT_ID?.trim() || null,
    clientSecret: process.env.GOOGLE_ANALYTICS_CLIENT_SECRET?.trim() || null,
    envRefreshToken: process.env.GOOGLE_ANALYTICS_REFRESH_TOKEN?.trim() || null,
  }
}

export function resolveOAuthCallbackUrl(requestOrigin?: string): string {
  const base = (process.env.APP_URL || process.env.NEXT_PUBLIC_BASE_URL || requestOrigin || "http://localhost:3000")
    .trim()
    .replace(/\/$/, "")
  return `${base}/api/admin/seo/oauth/callback`
}

export function buildGoogleOAuthUrl(
  provider: GoogleOAuthProvider,
  adminEmail: string,
  requestOrigin?: string,
): { url: string; callbackUrl: string } {
  const { clientId } = getGoogleClientCredentials(provider)
  if (!clientId) {
    const envVarName =
      provider === "gsc" ? "GOOGLE_SEARCH_CONSOLE_CLIENT_ID" : "GOOGLE_ANALYTICS_CLIENT_ID"
    throw new Error(`${envVarName} is not configured in server environment variables.`)
  }

  const callbackUrl = resolveOAuthCallbackUrl(requestOrigin)
  const state = signOAuthState({
    provider,
    adminEmail,
    issuedAt: Date.now(),
  })

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: callbackUrl,
    response_type: "code",
    scope: GOOGLE_OAUTH_SCOPES[provider].join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  })

  return {
    url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    callbackUrl,
  }
}

export function parseAndVerifyOAuthState(
  state: string,
): { provider: GoogleOAuthProvider; adminEmail: string; issuedAt: number } | null {
  const decoded = verifyOAuthState<{ provider: GoogleOAuthProvider; adminEmail: string; issuedAt: number }>(state)
  if (!decoded) return null
  if (decoded.provider !== "gsc" && decoded.provider !== "ga4") return null
  // 15-minute validity window for OAuth state
  if (!decoded.issuedAt || Date.now() - decoded.issuedAt > 15 * 60 * 1000) return null
  return decoded
}

export async function getIntegrationRow(provider: GoogleOAuthProvider): Promise<any | null> {
  await ensureSeoSchema()
  if (!hasDatabaseUrl) {
    return getInMemorySeoStore().integrations[provider] || null
  }
  const rows = await sql`SELECT * FROM seo_integrations WHERE provider = ${provider} LIMIT 1`
  return rows && rows.length > 0 ? rows[0] : null
}

export async function saveIntegrationConnection(
  provider: GoogleOAuthProvider,
  data: {
    refreshToken?: string | null
    accessToken?: string | null
    expiresInSeconds?: number | null
    scope?: string | null
    accountEmail?: string | null
    siteUrl?: string | null
    propertyId?: string | null
    lastError?: string | null
  },
): Promise<void> {
  await ensureSeoSchema()
  const expiresAt =
    data.expiresInSeconds && Number.isFinite(data.expiresInSeconds)
      ? new Date(Date.now() + data.expiresInSeconds * 1000).toISOString()
      : null

  const encRefresh = data.refreshToken ? encryptSecret(data.refreshToken) : undefined
  const encAccess = data.accessToken ? encryptSecret(data.accessToken) : undefined

  if (!hasDatabaseUrl) {
    const store = getInMemorySeoStore()
    const prev = store.integrations[provider]
    store.integrations[provider] = {
      ...prev,
      isConnected: Boolean(encRefresh ?? prev.encryptedRefreshToken),
      encryptedRefreshToken: encRefresh ?? prev.encryptedRefreshToken,
      encryptedAccessToken: encAccess ?? prev.encryptedAccessToken,
      tokenExpiresAt: expiresAt ?? prev.tokenExpiresAt,
      scope: data.scope ?? prev.scope,
      accountEmail: data.accountEmail ?? prev.accountEmail,
      siteUrl: data.siteUrl !== undefined ? data.siteUrl : prev.siteUrl,
      propertyId: data.propertyId !== undefined ? data.propertyId : prev.propertyId,
      lastVerifiedAt: new Date().toISOString(),
      lastError: data.lastError ?? null,
    }
    return
  }

  const existing = await getIntegrationRow(provider)
  const finalRefresh = encRefresh ?? existing?.encrypted_refresh_token ?? null
  const finalAccess = encAccess ?? existing?.encrypted_access_token ?? null
  const finalConnected = Boolean(finalRefresh)

  await sql`
    INSERT INTO seo_integrations (
      provider, is_connected, encrypted_refresh_token, encrypted_access_token,
      token_expires_at, scope, account_email, site_url, property_id, last_verified_at, last_error, updated_at
    ) VALUES (
      ${provider},
      ${finalConnected},
      ${finalRefresh},
      ${finalAccess},
      ${expiresAt},
      ${data.scope ?? existing?.scope ?? null},
      ${data.accountEmail ?? existing?.account_email ?? null},
      ${data.siteUrl !== undefined ? data.siteUrl : (existing?.site_url ?? null)},
      ${data.propertyId !== undefined ? data.propertyId : (existing?.property_id ?? null)},
      NOW(),
      ${data.lastError ?? null},
      NOW()
    )
    ON CONFLICT (provider) DO UPDATE SET
      is_connected = EXCLUDED.is_connected,
      encrypted_refresh_token = COALESCE(EXCLUDED.encrypted_refresh_token, seo_integrations.encrypted_refresh_token),
      encrypted_access_token = COALESCE(EXCLUDED.encrypted_access_token, seo_integrations.encrypted_access_token),
      token_expires_at = COALESCE(EXCLUDED.token_expires_at, seo_integrations.token_expires_at),
      scope = COALESCE(EXCLUDED.scope, seo_integrations.scope),
      account_email = COALESCE(EXCLUDED.account_email, seo_integrations.account_email),
      site_url = COALESCE(EXCLUDED.site_url, seo_integrations.site_url),
      property_id = COALESCE(EXCLUDED.property_id, seo_integrations.property_id),
      last_verified_at = NOW(),
      last_error = EXCLUDED.last_error,
      updated_at = NOW()
  `
}

export async function disconnectIntegration(provider: GoogleOAuthProvider): Promise<void> {
  await ensureSeoSchema()
  if (!hasDatabaseUrl) {
    const store = getInMemorySeoStore()
    store.integrations[provider] = {
      ...store.integrations[provider],
      isConnected: false,
      encryptedRefreshToken: null,
      encryptedAccessToken: null,
      tokenExpiresAt: null,
      accountEmail: null,
      lastError: null,
    }
    return
  }

  await sql`
    UPDATE seo_integrations SET
      is_connected = false,
      encrypted_refresh_token = NULL,
      encrypted_access_token = NULL,
      token_expires_at = NULL,
      account_email = NULL,
      last_error = NULL,
      updated_at = NOW()
    WHERE provider = ${provider}
  `
}

export async function recordIntegrationError(provider: GoogleOAuthProvider, errorMessage: string): Promise<void> {
  try {
    await ensureSeoSchema()
    const clean = redactErrorMessage(errorMessage)
    if (!hasDatabaseUrl) {
      getInMemorySeoStore().integrations[provider].lastError = clean
      return
    }
    await sql`
      INSERT INTO seo_integrations (provider, is_connected, last_error, updated_at)
      VALUES (${provider}, false, ${clean}, NOW())
      ON CONFLICT (provider) DO UPDATE SET
        last_error = EXCLUDED.last_error,
        updated_at = NOW()
    `
  } catch {
    // Non-fatal
  }
}

export async function exchangeAuthorizationCode(
  provider: GoogleOAuthProvider,
  code: string,
  redirectUri: string,
): Promise<{
  refreshToken: string | null
  accessToken: string
  expiresIn: number
  scope: string
  accountEmail: string | null
}> {
  const { clientId, clientSecret } = getGoogleClientCredentials(provider)
  if (!clientId || !clientSecret) {
    throw new Error(`Google OAuth client credentials are missing for ${provider.toUpperCase()}.`)
  }

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }).toString(),
    cache: "no-store",
  })

  const data = await response.json()
  if (!response.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || "Failed to exchange Google OAuth code")
  }

  let accountEmail: string | null = null
  try {
    const userResp = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${data.access_token}` },
      cache: "no-store",
    })
    if (userResp.ok) {
      const userJson = await userResp.json()
      accountEmail = userJson.email || null
    }
  } catch {
    // Optional email lookup
  }

  return {
    refreshToken: data.refresh_token || null,
    accessToken: data.access_token,
    expiresIn: Number(data.expires_in) || 3500,
    scope: String(data.scope || GOOGLE_OAUTH_SCOPES[provider].join(" ")),
    accountEmail,
  }
}

/**
 * Resolves a valid short-lived Google OAuth access token using either:
 * 1) Encrypted refresh token saved via Admin OAuth UI, OR
 * 2) Environment variable refresh token (GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN / GOOGLE_ANALYTICS_REFRESH_TOKEN)
 */
export async function getValidGoogleAccessToken(
  provider: GoogleOAuthProvider,
): Promise<{ accessToken: string | null; source: "oauth_db" | "env" | "not_configured"; error?: string }> {
  const { clientId, clientSecret, envRefreshToken } = getGoogleClientCredentials(provider)
  const dbRow = await getIntegrationRow(provider)

  const dbRefreshToken = decryptSecret(dbRow?.encrypted_refresh_token ?? dbRow?.encryptedRefreshToken)
  const dbAccessToken = decryptSecret(dbRow?.encrypted_access_token ?? dbRow?.encryptedAccessToken)
  const dbExpiresAt = dbRow?.token_expires_at ?? dbRow?.tokenExpiresAt

  // Use cached access token if valid for at least 90 more seconds
  if (dbAccessToken && dbExpiresAt && new Date(dbExpiresAt).getTime() - Date.now() > 90_000) {
    return { accessToken: dbAccessToken, source: dbRefreshToken ? "oauth_db" : "env" }
  }

  const refreshToken = dbRefreshToken || envRefreshToken
  const source: "oauth_db" | "env" | "not_configured" = dbRefreshToken ? "oauth_db" : envRefreshToken ? "env" : "not_configured"

  if (!clientId || !clientSecret || !refreshToken) {
    return {
      accessToken: null,
      source: "not_configured",
      error: `${provider.toUpperCase()} OAuth credentials or refresh token are not configured.`,
    }
  }

  try {
    const resp = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }).toString(),
      cache: "no-store",
    })

    const json = await resp.json()
    if (!resp.ok || !json.access_token) {
      const msg = json.error_description || json.error || `Failed to refresh ${provider.toUpperCase()} access token`
      await recordIntegrationError(provider, msg)
      return { accessToken: null, source, error: redactErrorMessage(msg) }
    }

    await saveIntegrationConnection(provider, {
      accessToken: json.access_token,
      expiresInSeconds: Number(json.expires_in) || 3500,
      lastError: null,
    })

    return { accessToken: json.access_token, source }
  } catch (err) {
    const msg = redactErrorMessage(err)
    await recordIntegrationError(provider, msg)
    return { accessToken: null, source, error: msg }
  }
}

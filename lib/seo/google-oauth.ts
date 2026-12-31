import { sql } from "@/lib/db"
import { ensureSeoSchema, getInMemorySeoStore, hasDatabaseUrl, safeJsonParse } from "./db"
import { decryptSecret, encryptSecret, redactErrorMessage, signOAuthState, verifyOAuthState } from "./security"
import type { IntegrationConnectionState } from "./types"

export type GoogleOAuthProvider = "gsc" | "ga4"

export const GOOGLE_OAUTH_SCOPES: Record<GoogleOAuthProvider, string[]> = {
  gsc: ["https://www.googleapis.com/auth/webmasters.readonly", "https://www.googleapis.com/auth/userinfo.email"],
  ga4: ["https://www.googleapis.com/auth/analytics.readonly", "https://www.googleapis.com/auth/userinfo.email"],
}

export interface IntegrationMetadata {
  connectionState?: IntegrationConnectionState
  errorCode?: string | null
  requiresReconnect?: boolean
  lastCheckedAt?: string | null
  lastRefreshAt?: string | null
  lastApiSuccessAt?: string | null
}

export interface ClassifiedGoogleError {
  connectionState: IntegrationConnectionState
  errorCode: string
  requiresReconnect: boolean
  message: string
}

const inFlightRefreshes = new Map<
  GoogleOAuthProvider,
  {
    startedAt: number
    promise: Promise<{
      accessToken: string | null
      source: "oauth_db" | "env" | "not_configured"
      error?: string
      errorCode?: string
      connectionState?: IntegrationConnectionState
      requiresReconnect?: boolean
    }>
  }
>()

export function classifyGoogleOAuthError(
  error: unknown,
  statusCode?: number,
  oauthErrorCode?: string | null,
): ClassifiedGoogleError {
  const rawMessage = redactErrorMessage(error)
  const codeLower = String(oauthErrorCode || "").toLowerCase()
  const combined = `${codeLower} ${rawMessage}`.toLowerCase()

  if (
    codeLower === "invalid_grant" ||
    codeLower === "invalid_token" ||
    combined.includes("invalid_grant") ||
    combined.includes("token has been expired or revoked") ||
    combined.includes("expired or revoked") ||
    combined.includes("token has been revoked") ||
    combined.includes("invalid credentials") ||
    combined.includes("token_decrypt_failed") ||
    statusCode === 401
  ) {
    const isDecrypt = combined.includes("token_decrypt_failed") || combined.includes("decrypt")
    return {
      connectionState: "reconnection_required",
      errorCode: isDecrypt ? "token_decrypt_failed" : codeLower || "invalid_grant",
      requiresReconnect: true,
      message: isDecrypt
        ? "Saved Google refresh token could not be decrypted (OAUTH_ENCRYPTION_KEY may have changed or is unset). Please set a persistent OAUTH_ENCRYPTION_KEY and reconnect your Google account."
        : "Google OAuth token has expired or been revoked (invalid_grant). Please reconnect your Google account.",
    }
  }

  if (
    codeLower === "unauthorized_client" ||
    codeLower === "invalid_client" ||
    combined.includes("unauthorized_client") ||
    combined.includes("invalid_client")
  ) {
    return {
      connectionState: "configuration_missing",
      errorCode: codeLower || "invalid_client",
      requiresReconnect: true,
      message:
        "Google OAuth Client ID or Client Secret is invalid or does not match the stored token. Verify environment variables and reconnect.",
    }
  }

  if (
    statusCode === 403 ||
    combined.includes("permission_denied") ||
    combined.includes("insufficient") ||
    combined.includes("accessnotconfigured") ||
    combined.includes("has not been used in project") ||
    combined.includes("not enabled") ||
    combined.includes("does not have sufficient") ||
    combined.includes("user does not have sufficient permissions") ||
    combined.includes("does not have access to")
  ) {
    return {
      connectionState: "permission_error",
      errorCode: "permission_error",
      requiresReconnect: false,
      message: `Google API permission error: ${rawMessage}`,
    }
  }

  if (
    statusCode === 429 ||
    statusCode === 500 ||
    statusCode === 502 ||
    statusCode === 503 ||
    statusCode === 504 ||
    combined.includes("quota") ||
    combined.includes("rate limit") ||
    combined.includes("timeout") ||
    combined.includes("timed out") ||
    combined.includes("abort") ||
    combined.includes("fetch failed") ||
    combined.includes("econnreset") ||
    combined.includes("temporarily unavailable")
  ) {
    return {
      connectionState: "temporarily_unavailable",
      errorCode: statusCode ? `http_${statusCode}` : "temporarily_unavailable",
      requiresReconnect: false,
      message: `Google API temporarily unavailable: ${rawMessage}`,
    }
  }

  return {
    connectionState: "temporarily_unavailable",
    errorCode: oauthErrorCode || (statusCode ? `http_${statusCode}` : "api_error"),
    requiresReconnect: false,
    message: rawMessage,
  }
}

export function getGoogleClientCredentials(provider: GoogleOAuthProvider): {
  clientId: string | null
  clientSecret: string | null
  envRefreshToken: string | null
} {
  const sharedClientId = process.env.GOOGLE_OAUTH_CLIENT_ID?.trim() || null
  const sharedClientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() || null
  if (provider === "gsc") {
    return {
      clientId: process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_ID?.trim() || sharedClientId,
      clientSecret: process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET?.trim() || sharedClientSecret,
      envRefreshToken: process.env.GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN?.trim() || null,
    }
  }
  return {
    clientId: process.env.GOOGLE_ANALYTICS_CLIENT_ID?.trim() || sharedClientId,
    clientSecret: process.env.GOOGLE_ANALYTICS_CLIENT_SECRET?.trim() || sharedClientSecret,
    envRefreshToken: process.env.GOOGLE_ANALYTICS_REFRESH_TOKEN?.trim() || null,
  }
}

export function resolveOAuthCallbackUrl(requestOrigin?: string): string {
  const base = (process.env.APP_URL || process.env.NEXT_PUBLIC_BASE_URL || requestOrigin || "http://localhost:3000")
    .trim()
    .replace(/\/$/, "")
  return `${base}/api/admin/seo/oauth/callback`
}

export async function doesProviderNeedConsent(provider: GoogleOAuthProvider): Promise<boolean> {
  try {
    const row = await getIntegrationRow(provider)
    if (!row) return true
    const rawEncRefresh = row.encrypted_refresh_token ?? row.encryptedRefreshToken
    const decrypted = decryptSecret(rawEncRefresh)
    if (!decrypted) return true
    const meta = safeJsonParse<IntegrationMetadata>(row.metadata, {})
    const status = String(row.connection_status ?? row.connectionStatus ?? meta.connectionState ?? "")
    if (meta.requiresReconnect || status === "reconnection_required" || status === "disconnected") {
      return true
    }
    return false
  } catch {
    return true
  }
}

export function buildGoogleOAuthUrl(
  provider: GoogleOAuthProvider,
  adminEmail: string,
  requestOrigin?: string,
  options?: { requireConsent?: boolean },
): { url: string; callbackUrl: string; promptMode: "consent" | "select_account" } {
  const { clientId } = getGoogleClientCredentials(provider)
  if (!clientId) {
    const envVarName =
      provider === "gsc" ? "GOOGLE_SEARCH_CONSOLE_CLIENT_ID" : "GOOGLE_ANALYTICS_CLIENT_ID"
    throw new Error(`${envVarName} (or GOOGLE_OAUTH_CLIENT_ID) is not configured in server environment variables.`)
  }

  const requireConsent = options?.requireConsent !== false
  const promptMode: "consent" | "select_account" = requireConsent ? "consent" : "select_account"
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
    prompt: promptMode,
    include_granted_scopes: "true",
    state,
  })

  return {
    url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    callbackUrl,
    promptMode,
  }
}

export function parseAndVerifyOAuthState(
  state: string,
): { provider: GoogleOAuthProvider; adminEmail: string; issuedAt: number } | null {
  const decoded = verifyOAuthState<{ provider: GoogleOAuthProvider; adminEmail: string; issuedAt: number }>(state)
  if (!decoded) return null
  if (decoded.provider !== "gsc" && decoded.provider !== "ga4") return null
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
    accountId?: string | null
    accountEmail?: string | null
    siteUrl?: string | null
    propertyId?: string | null
    lastError?: string | null
    lastRefreshAt?: string | null
    metadataPatch?: Partial<IntegrationMetadata>
    isConfigOnlyUpdate?: boolean
  },
): Promise<{ refreshTokenAvailable: boolean; hasNewRefreshToken: boolean }> {
  await ensureSeoSchema()
  const nowIso = new Date().toISOString()
  const expiresAt =
    data.expiresInSeconds && Number.isFinite(data.expiresInSeconds)
      ? new Date(Date.now() + data.expiresInSeconds * 1000).toISOString()
      : null

  const cleanRefresh = data.refreshToken && data.refreshToken.trim() ? data.refreshToken.trim() : null
  const cleanAccess = data.accessToken && data.accessToken.trim() ? data.accessToken.trim() : null
  const encRefresh = cleanRefresh ? encryptSecret(cleanRefresh) : undefined
  const encAccess = cleanAccess ? encryptSecret(cleanAccess) : undefined
  const hasNewToken = Boolean(encRefresh || encAccess)
  const effectiveRefreshAt = data.lastRefreshAt ?? (hasNewToken ? nowIso : null)

  if (!hasDatabaseUrl) {
    const store = getInMemorySeoStore()
    const prev = store.integrations[provider] as any
    const prevMeta = safeJsonParse<IntegrationMetadata>(prev?.metadata, {})
    const existingValidRefresh = prev?.encryptedRefreshToken && decryptSecret(prev.encryptedRefreshToken) ? prev.encryptedRefreshToken : null
    // Never overwrite a valid stored refresh token with empty/null!
    const nextRefresh = encRefresh ?? existingValidRefresh ?? null
    const refreshTokenAvailable = Boolean(nextRefresh)
    const nextConnectionState: IntegrationConnectionState = data.isConfigOnlyUpdate
      ? (prevMeta.connectionState || (prev.isConnected ? "connected" : "disconnected"))
      : hasNewToken
        ? refreshTokenAvailable
          ? "connected"
          : "reconnection_required"
        : (prevMeta.connectionState || (prev.isConnected ? "connected" : "disconnected"))

    const nextMeta: IntegrationMetadata = data.isConfigOnlyUpdate
      ? { ...prevMeta, ...data.metadataPatch }
      : {
          ...prevMeta,
          ...(hasNewToken
            ? {
                connectionState: nextConnectionState,
                errorCode: refreshTokenAvailable ? null : "missing_refresh_token",
                requiresReconnect: !refreshTokenAvailable,
                lastCheckedAt: nowIso,
                ...(effectiveRefreshAt ? { lastRefreshAt: effectiveRefreshAt } : {}),
              }
            : {}),
          ...data.metadataPatch,
        }

    const nextConnected = data.isConfigOnlyUpdate
      ? Boolean(prev.isConnected)
      : hasNewToken
        ? refreshTokenAvailable
        : Boolean(prev.isConnected)

    store.integrations[provider] = {
      ...prev,
      isConnected: nextConnected,
      connectionStatus: nextMeta.connectionState || nextConnectionState,
      encryptedRefreshToken: nextRefresh,
      encryptedAccessToken: encAccess ?? prev.encryptedAccessToken,
      tokenExpiresAt: expiresAt ?? prev.tokenExpiresAt,
      scope: data.scope ?? prev.scope,
      accountId: data.accountId ?? prev.accountId ?? null,
      accountEmail: data.accountEmail ?? prev.accountEmail,
      siteUrl: data.siteUrl !== undefined ? data.siteUrl : prev.siteUrl,
      propertyId: data.propertyId !== undefined ? data.propertyId : prev.propertyId,
      lastRefreshAt: effectiveRefreshAt ?? prev.lastRefreshAt ?? null,
      lastVerifiedAt: data.isConfigOnlyUpdate ? prev.lastVerifiedAt : nowIso,
      lastError: data.isConfigOnlyUpdate ? prev.lastError : (data.lastError ?? null),
      metadata: nextMeta,
    } as any
    return { refreshTokenAvailable, hasNewRefreshToken: Boolean(encRefresh) }
  }

  const existing = await getIntegrationRow(provider)
  const prevMeta = safeJsonParse<IntegrationMetadata>(existing?.metadata, {})
  const existingValidRefresh =
    existing?.encrypted_refresh_token && decryptSecret(existing.encrypted_refresh_token)
      ? existing.encrypted_refresh_token
      : null
  // Never overwrite an existing valid encrypted refresh token with null/empty!
  const finalRefresh = encRefresh ?? existingValidRefresh ?? null
  const refreshTokenAvailable = Boolean(finalRefresh)
  const finalAccess = encAccess ?? existing?.encrypted_access_token ?? null
  const derivedState: IntegrationConnectionState = data.isConfigOnlyUpdate
    ? (prevMeta.connectionState || (existing?.is_connected ? "connected" : "disconnected"))
    : hasNewToken
      ? refreshTokenAvailable
        ? "connected"
        : "reconnection_required"
      : (prevMeta.connectionState || (existing?.is_connected ? "connected" : "disconnected"))

  const nextMeta: IntegrationMetadata = data.isConfigOnlyUpdate
    ? { ...prevMeta, ...data.metadataPatch }
    : {
        ...prevMeta,
        ...(hasNewToken
          ? {
              connectionState: derivedState,
              errorCode: refreshTokenAvailable ? null : "missing_refresh_token",
              requiresReconnect: !refreshTokenAvailable,
              lastCheckedAt: nowIso,
              ...(effectiveRefreshAt ? { lastRefreshAt: effectiveRefreshAt } : {}),
            }
          : {}),
        ...data.metadataPatch,
      }

  const finalConnectionStatus = nextMeta.connectionState || derivedState
  const finalConnected = data.isConfigOnlyUpdate
    ? Boolean(existing?.is_connected)
    : hasNewToken
      ? refreshTokenAvailable
      : Boolean(existing?.is_connected)

  await sql`
    INSERT INTO seo_integrations (
      provider, is_connected, connection_status, encrypted_refresh_token, encrypted_access_token,
      token_expires_at, scope, account_id, account_email, site_url, property_id,
      last_refresh_at, last_verified_at, last_error, metadata, updated_at
    ) VALUES (
      ${provider},
      ${finalConnected},
      ${finalConnectionStatus},
      ${finalRefresh},
      ${finalAccess},
      ${expiresAt},
      ${data.scope ?? existing?.scope ?? null},
      ${data.accountId ?? existing?.account_id ?? null},
      ${data.accountEmail ?? existing?.account_email ?? null},
      ${data.siteUrl !== undefined ? data.siteUrl : (existing?.site_url ?? null)},
      ${data.propertyId !== undefined ? data.propertyId : (existing?.property_id ?? null)},
      ${effectiveRefreshAt ? `${effectiveRefreshAt}` : (existing?.last_refresh_at ?? null)}::timestamp,
      ${data.isConfigOnlyUpdate ? (existing?.last_verified_at ?? null) : nowIso},
      ${data.isConfigOnlyUpdate ? (existing?.last_error ?? null) : (data.lastError ?? null)},
      ${JSON.stringify(nextMeta)}::jsonb,
      NOW()
    )
    ON CONFLICT (provider) DO UPDATE SET
      is_connected = EXCLUDED.is_connected,
      connection_status = EXCLUDED.connection_status,
      encrypted_refresh_token = COALESCE(EXCLUDED.encrypted_refresh_token, seo_integrations.encrypted_refresh_token),
      encrypted_access_token = COALESCE(EXCLUDED.encrypted_access_token, seo_integrations.encrypted_access_token),
      token_expires_at = COALESCE(EXCLUDED.token_expires_at, seo_integrations.token_expires_at),
      scope = COALESCE(EXCLUDED.scope, seo_integrations.scope),
      account_id = COALESCE(EXCLUDED.account_id, seo_integrations.account_id),
      account_email = COALESCE(EXCLUDED.account_email, seo_integrations.account_email),
      site_url = COALESCE(EXCLUDED.site_url, seo_integrations.site_url),
      property_id = COALESCE(EXCLUDED.property_id, seo_integrations.property_id),
      last_refresh_at = COALESCE(EXCLUDED.last_refresh_at, seo_integrations.last_refresh_at),
      last_verified_at = EXCLUDED.last_verified_at,
      last_error = EXCLUDED.last_error,
      metadata = EXCLUDED.metadata,
      updated_at = NOW()
  `
  return { refreshTokenAvailable, hasNewRefreshToken: Boolean(encRefresh) }
}

export async function disconnectIntegration(provider: GoogleOAuthProvider): Promise<void> {
  await ensureSeoSchema()
  // Best-effort revocation at Google so permissions are cleanly cleaned up
  try {
    const existing = await getIntegrationRow(provider)
    const rawEncRefresh = existing?.encrypted_refresh_token ?? existing?.encryptedRefreshToken
    const refreshToken = decryptSecret(rawEncRefresh)
    if (refreshToken) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 3000)
      try {
        await fetch("https://oauth2.googleapis.com/revoke", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token: refreshToken }).toString(),
          signal: controller.signal,
        })
      } finally {
        clearTimeout(timer)
      }
    }
  } catch {
    // Non-fatal: always complete local DB disconnect
  }

  const meta: IntegrationMetadata = {
    connectionState: "disconnected",
    errorCode: null,
    requiresReconnect: false,
    lastCheckedAt: new Date().toISOString(),
    lastRefreshAt: null,
  }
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
      ...({ connectionStatus: "disconnected", accountId: null, lastRefreshAt: null, metadata: meta } as any),
    }
    return
  }

  await sql`
    UPDATE seo_integrations SET
      is_connected = false,
      connection_status = 'disconnected',
      encrypted_refresh_token = NULL,
      encrypted_access_token = NULL,
      token_expires_at = NULL,
      account_id = NULL,
      account_email = NULL,
      last_refresh_at = NULL,
      last_error = NULL,
      metadata = ${JSON.stringify(meta)}::jsonb,
      updated_at = NOW()
    WHERE provider = ${provider}
  `
}

export async function recordIntegrationSuccess(provider: GoogleOAuthProvider): Promise<void> {
  try {
    await ensureSeoSchema()
    const nowIso = new Date().toISOString()
    if (!hasDatabaseUrl) {
      const store = getInMemorySeoStore()
      const prev = store.integrations[provider] as any
      const prevMeta = safeJsonParse<IntegrationMetadata>(prev?.metadata, {})
      store.integrations[provider] = {
        ...prev,
        isConnected: true,
        connectionStatus: "connected",
        lastVerifiedAt: nowIso,
        lastError: null,
        metadata: {
          ...prevMeta,
          connectionState: "connected",
          errorCode: null,
          requiresReconnect: false,
          lastCheckedAt: nowIso,
          lastApiSuccessAt: nowIso,
        },
      }
      return
    }

    const existing = await getIntegrationRow(provider)
    const prevMeta = safeJsonParse<IntegrationMetadata>(existing?.metadata, {})
    const nextMeta: IntegrationMetadata = {
      ...prevMeta,
      connectionState: "connected",
      errorCode: null,
      requiresReconnect: false,
      lastCheckedAt: nowIso,
      lastApiSuccessAt: nowIso,
    }

    await sql`
      UPDATE seo_integrations SET
        is_connected = true,
        connection_status = 'connected',
        last_verified_at = NOW(),
        last_error = NULL,
        metadata = ${JSON.stringify(nextMeta)}::jsonb,
        updated_at = NOW()
      WHERE provider = ${provider}
    `
  } catch {
    // Non-fatal
  }
}

export async function recordIntegrationError(
  provider: GoogleOAuthProvider,
  errorMessage: string,
  opts?: { statusCode?: number; oauthErrorCode?: string | null },
): Promise<ClassifiedGoogleError> {
  const classified = classifyGoogleOAuthError(errorMessage, opts?.statusCode, opts?.oauthErrorCode)
  const nowIso = new Date().toISOString()

  try {
    await ensureSeoSchema()
    const clean = classified.message

    if (!hasDatabaseUrl) {
      const store = getInMemorySeoStore()
      const prev = store.integrations[provider] as any
      const prevMeta = safeJsonParse<IntegrationMetadata>(prev?.metadata, {})
      const nextMeta: IntegrationMetadata = {
        ...prevMeta,
        connectionState: classified.connectionState,
        errorCode: classified.errorCode,
        requiresReconnect: classified.requiresReconnect,
        lastCheckedAt: nowIso,
      }
      store.integrations[provider] = {
        ...prev,
        isConnected: classified.requiresReconnect ? false : prev.isConnected,
        connectionStatus: classified.connectionState,
        ...(classified.requiresReconnect ? { encryptedAccessToken: null, tokenExpiresAt: null } : {}),
        lastError: clean,
        metadata: nextMeta,
      }
      return classified
    }

    const existing = await getIntegrationRow(provider)
    const prevMeta = safeJsonParse<IntegrationMetadata>(existing?.metadata, {})
    const nextMeta: IntegrationMetadata = {
      ...prevMeta,
      connectionState: classified.connectionState,
      errorCode: classified.errorCode,
      requiresReconnect: classified.requiresReconnect,
      lastCheckedAt: nowIso,
    }

    if (classified.requiresReconnect) {
      await sql`
        INSERT INTO seo_integrations (provider, is_connected, connection_status, last_error, metadata, updated_at)
        VALUES (${provider}, false, ${classified.connectionState}, ${clean}, ${JSON.stringify(nextMeta)}::jsonb, NOW())
        ON CONFLICT (provider) DO UPDATE SET
          is_connected = false,
          connection_status = EXCLUDED.connection_status,
          encrypted_access_token = NULL,
          token_expires_at = NULL,
          last_error = EXCLUDED.last_error,
          metadata = EXCLUDED.metadata,
          updated_at = NOW()
      `
    } else {
      await sql`
        INSERT INTO seo_integrations (provider, is_connected, connection_status, last_error, metadata, updated_at)
        VALUES (${provider}, false, ${classified.connectionState}, ${clean}, ${JSON.stringify(nextMeta)}::jsonb, NOW())
        ON CONFLICT (provider) DO UPDATE SET
          connection_status = EXCLUDED.connection_status,
          last_error = EXCLUDED.last_error,
          metadata = EXCLUDED.metadata,
          updated_at = NOW()
      `
    }
  } catch {
    // Non-fatal
  }
  return classified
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
  accountId: string | null
  accountEmail: string | null
}> {
  const { clientId, clientSecret } = getGoogleClientCredentials(provider)
  if (!clientId || !clientSecret) {
    throw new Error(`Google OAuth client credentials are missing for ${provider.toUpperCase()}.`)
  }

  const tokenController = new AbortController()
  const tokenTimer = setTimeout(() => tokenController.abort(), 8000)
  let response: Response
  try {
    response = await fetch("https://oauth2.googleapis.com/token", {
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
      signal: tokenController.signal,
    })
  } finally {
    clearTimeout(tokenTimer)
  }

  const data = await response.json()
  if (!response.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || "Failed to exchange Google OAuth code")
  }

  let accountId: string | null = null
  let accountEmail: string | null = null
  try {
    const infoController = new AbortController()
    const infoTimer = setTimeout(() => infoController.abort(), 4000)
    try {
      const userResp = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
        headers: { Authorization: `Bearer ${data.access_token}` },
        cache: "no-store",
        signal: infoController.signal,
      })
      if (userResp.ok) {
        const userJson = await userResp.json()
        accountId = userJson.id ? String(userJson.id) : null
        accountEmail = userJson.email || null
      }
    } finally {
      clearTimeout(infoTimer)
    }
  } catch {
    // Optional email/id lookup
  }

  return {
    refreshToken: data.refresh_token || null,
    accessToken: data.access_token,
    expiresIn: Number(data.expires_in) || 3500,
    scope: String(data.scope || GOOGLE_OAUTH_SCOPES[provider].join(" ")),
    accountId,
    accountEmail,
  }
}

async function performGoogleTokenRefresh(
  provider: GoogleOAuthProvider,
  forceRefresh: boolean,
): Promise<{
  accessToken: string | null
  source: "oauth_db" | "env" | "not_configured"
  error?: string
  errorCode?: string
  connectionState?: IntegrationConnectionState
  requiresReconnect?: boolean
}> {
  const { clientId, clientSecret, envRefreshToken } = getGoogleClientCredentials(provider)
  const dbRow = await getIntegrationRow(provider)

  const rawEncRefresh = dbRow?.encrypted_refresh_token ?? dbRow?.encryptedRefreshToken
  const rawEncAccess = dbRow?.encrypted_access_token ?? dbRow?.encryptedAccessToken
  const dbRefreshToken = decryptSecret(rawEncRefresh)
  const dbAccessToken = decryptSecret(rawEncAccess)
  const dbExpiresAt = dbRow?.token_expires_at ?? dbRow?.tokenExpiresAt
  const dbMeta = safeJsonParse<IntegrationMetadata>(dbRow?.metadata, {})

  if (rawEncRefresh && !dbRefreshToken && !envRefreshToken) {
    const classified = await recordIntegrationError(
      provider,
      "token_decrypt_failed: stored refresh token cannot be decrypted with current encryption key.",
      { oauthErrorCode: "token_decrypt_failed" },
    )
    return {
      accessToken: null,
      source: "oauth_db",
      error: classified.message,
      errorCode: classified.errorCode,
      connectionState: classified.connectionState,
      requiresReconnect: true,
    }
  }

  if (
    !forceRefresh &&
    !dbMeta.requiresReconnect &&
    dbAccessToken &&
    dbExpiresAt &&
    new Date(dbExpiresAt).getTime() - Date.now() > 90_000
  ) {
    return {
      accessToken: dbAccessToken,
      source: dbRefreshToken ? "oauth_db" : "env",
      connectionState: "connected",
    }
  }

  const refreshToken = dbRefreshToken || envRefreshToken
  const source: "oauth_db" | "env" | "not_configured" = dbRefreshToken
    ? "oauth_db"
    : envRefreshToken
      ? "env"
      : "not_configured"

  if (!clientId || !clientSecret) {
    return {
      accessToken: null,
      source: "not_configured",
      error: `${provider.toUpperCase()} OAuth Client ID or Client Secret is missing in environment variables.`,
      errorCode: "configuration_missing",
      connectionState: "configuration_missing",
      requiresReconnect: false,
    }
  }

  if (!refreshToken) {
    return {
      accessToken: null,
      source: "not_configured",
      error: `${provider.toUpperCase()} is not connected yet. Click Connect to authorize with Google.`,
      errorCode: "not_connected",
      connectionState: "disconnected",
      requiresReconnect: true,
    }
  }

  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 4000)
    let resp: Response
    try {
      resp = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: refreshToken,
          grant_type: "refresh_token",
        }).toString(),
        cache: "no-store",
        signal: controller.signal,
      })
    } finally {
      clearTimeout(timer)
    }

    const json = await resp.json()
    if (!resp.ok || !json.access_token) {
      const rawErr = json.error_description || json.error || `Failed to refresh ${provider.toUpperCase()} access token`
      const classified = await recordIntegrationError(provider, rawErr, {
        statusCode: resp.status,
        oauthErrorCode: json.error || null,
      })
      return {
        accessToken: null,
        source,
        error: classified.message,
        errorCode: classified.errorCode,
        connectionState: classified.connectionState,
        requiresReconnect: classified.requiresReconnect,
      }
    }

    const refreshAtIso = new Date().toISOString()
    await saveIntegrationConnection(provider, {
      // Persist rotated refresh token if Google returned one; otherwise keep existing valid token!
      refreshToken: json.refresh_token || undefined,
      accessToken: json.access_token,
      expiresInSeconds: Number(json.expires_in) || 3500,
      scope: json.scope || undefined,
      lastError: null,
      lastRefreshAt: refreshAtIso,
      metadataPatch: {
        connectionState: "connected",
        errorCode: null,
        requiresReconnect: false,
        lastRefreshAt: refreshAtIso,
        lastCheckedAt: refreshAtIso,
      },
    })

    return {
      accessToken: json.access_token,
      source,
      connectionState: "connected",
      requiresReconnect: false,
    }
  } catch (err) {
    const classified = await recordIntegrationError(provider, redactErrorMessage(err))
    return {
      accessToken: null,
      source,
      error: classified.message,
      errorCode: classified.errorCode,
      connectionState: classified.connectionState,
      requiresReconnect: classified.requiresReconnect,
    }
  }
}

export async function getValidGoogleAccessToken(
  provider: GoogleOAuthProvider,
  options?: { forceRefresh?: boolean },
): Promise<{
  accessToken: string | null
  source: "oauth_db" | "env" | "not_configured"
  error?: string
  errorCode?: string
  connectionState?: IntegrationConnectionState
  requiresReconnect?: boolean
}> {
  const forceRefresh = Boolean(options?.forceRefresh)
  const existing = inFlightRefreshes.get(provider)
  // Deduplicate concurrent normal refreshes AND concurrent forceRefreshes started within 3s (e.g., parallel GSC queries)
  if (existing && (!forceRefresh || Date.now() - existing.startedAt < 3000)) {
    return existing.promise
  }

  const startedAt = Date.now()
  const promise = performGoogleTokenRefresh(provider, forceRefresh).finally(() => {
    const cur = inFlightRefreshes.get(provider)
    if (cur && cur.promise === promise) {
      inFlightRefreshes.delete(provider)
    }
  })

  inFlightRefreshes.set(provider, { startedAt, promise })
  return promise
}

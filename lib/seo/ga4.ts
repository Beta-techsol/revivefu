import {
  getIntegrationRow,
  getValidGoogleAccessToken,
  recordIntegrationError,
  recordIntegrationSuccess,
} from "./google-oauth"
import { redactErrorMessage } from "./security"
import type { Ga4ProductMetrics, IntegrationConnectionState } from "./types"

class GoogleApiError extends Error {
  status?: number
  oauthErrorCode?: string | null

  constructor(message: string, status?: number, oauthErrorCode?: string | null) {
    super(message)
    this.name = "GoogleApiError"
    this.status = status
    this.oauthErrorCode = oauthErrorCode
  }
}

export async function getConfiguredGa4PropertyId(): Promise<string | null> {
  const row = await getIntegrationRow("ga4")
  const raw = row?.property_id || row?.propertyId || process.env.GOOGLE_ANALYTICS_PROPERTY_ID?.trim() || null
  return raw ? raw.replace(/^properties\//, "") : null
}

async function runGa4ReportWithAutoRefresh(
  tokenHolder: { accessToken: string },
  propertyId: string,
  body: Record<string, unknown>,
  attemptRefresh = true,
): Promise<any> {
  const endpoint = `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(propertyId)}:runReport`
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 10000)

  try {
    const resp = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenHolder.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: controller.signal,
    })

    let json: any = {}
    try {
      json = await resp.json()
    } catch {
      json = {}
    }

    if (resp.status === 401 && attemptRefresh) {
      const refreshed = await getValidGoogleAccessToken("ga4", { forceRefresh: true })
      if (!refreshed.accessToken) {
        throw new GoogleApiError(
          refreshed.error || "Google Analytics 4 token expired or revoked.",
          401,
          refreshed.errorCode || "invalid_grant",
        )
      }
      tokenHolder.accessToken = refreshed.accessToken
      return runGa4ReportWithAutoRefresh(tokenHolder, propertyId, body, false)
    }

    if (!resp.ok) {
      const msg = json?.error?.message || `GA4 API HTTP ${resp.status}`
      const code =
        json?.error?.status ||
        json?.error?.errors?.[0]?.reason ||
        (typeof json?.error === "string" ? json.error : null)
      throw new GoogleApiError(msg, resp.status, code)
    }

    return json
  } finally {
    clearTimeout(timeout)
  }
}

export async function verifyGa4Connection(): Promise<{
  ok: boolean
  propertyId: string | null
  error?: string
  errorCode?: string
  connectionState?: IntegrationConnectionState
  requiresReconnect?: boolean
}> {
  const propertyId = await getConfiguredGa4PropertyId()
  const tokenRes = await getValidGoogleAccessToken("ga4")
  if (!tokenRes.accessToken) {
    return {
      ok: false,
      propertyId,
      error: tokenRes.error || "GA4 is not connected.",
      errorCode: tokenRes.errorCode,
      connectionState: tokenRes.connectionState,
      requiresReconnect: tokenRes.requiresReconnect,
    }
  }
  if (!propertyId) {
    return {
      ok: false,
      propertyId: null,
      error: "GOOGLE_ANALYTICS_PROPERTY_ID is not configured.",
      errorCode: "configuration_missing",
      connectionState: "configuration_missing",
      requiresReconnect: false,
    }
  }

  const tokenHolder = { accessToken: tokenRes.accessToken }

  try {
    await runGa4ReportWithAutoRefresh(tokenHolder, propertyId, {
      dateRanges: [{ startDate: "7daysAgo", endDate: "today" }],
      metrics: [{ name: "sessions" }],
      limit: 1,
    })
    await recordIntegrationSuccess("ga4")
    return {
      ok: true,
      propertyId,
      connectionState: "connected",
      requiresReconnect: false,
    }
  } catch (err) {
    const msg = redactErrorMessage(err)
    const statusCode = err instanceof GoogleApiError ? err.status : undefined
    const oauthErrorCode = err instanceof GoogleApiError ? err.oauthErrorCode : null
    const classified = await recordIntegrationError("ga4", msg, { statusCode, oauthErrorCode })
    return {
      ok: false,
      propertyId,
      error: classified.message,
      errorCode: classified.errorCode,
      connectionState: classified.connectionState,
      requiresReconnect: classified.requiresReconnect,
    }
  }
}

/**
 * Fetches supplementary Google Analytics 4 organic landing page metrics for a product.
 * Never fabricates traffic or conversion figures.
 */
export async function fetchGa4ProductMetrics(productSlug: string): Promise<Ga4ProductMetrics> {
  const propertyId = await getConfiguredGa4PropertyId()
  const dateRange = { startDate: "90daysAgo", endDate: "today" }

  const tokenRes = await getValidGoogleAccessToken("ga4")
  if (!tokenRes.accessToken || !propertyId) {
    return {
      available: false,
      insufficientData: true,
      reason: !propertyId
        ? "GA4 Property ID is not configured."
        : tokenRes.error || "Google Analytics 4 is not connected.",
      propertyId: propertyId || undefined,
      dateRange,
      organicSessions: 0,
      organicUsers: 0,
      engagementRate: null,
      conversions: 0,
      pageViews: 0,
    }
  }

  const pagePath = `/product/${productSlug}`
  const tokenHolder = { accessToken: tokenRes.accessToken }

  try {
    const report = await runGa4ReportWithAutoRefresh(tokenHolder, propertyId, {
      dateRanges: [dateRange],
      dimensions: [{ name: "landingPagePlusQueryString" }],
      metrics: [
        { name: "sessions" },
        { name: "activeUsers" },
        { name: "engagementRate" },
        { name: "conversions" },
        { name: "screenPageViews" },
      ],
      dimensionFilter: {
        andGroup: {
          expressions: [
            {
              filter: {
                fieldName: "landingPagePlusQueryString",
                stringFilter: { matchType: "CONTAINS", value: pagePath },
              },
            },
            {
              filter: {
                fieldName: "sessionDefaultChannelGroup",
                stringFilter: { matchType: "EXACT", value: "Organic Search" },
              },
            },
          ],
        },
      },
      limit: 10,
    })

    await recordIntegrationSuccess("ga4")

    const rows = Array.isArray(report.rows) ? report.rows : []
    if (rows.length === 0) {
      return {
        available: true,
        insufficientData: true,
        reason: "GA4 connected, but no Organic Search landing page sessions were recorded for this product in the last 90 days.",
        propertyId,
        dateRange,
        organicSessions: 0,
        organicUsers: 0,
        engagementRate: null,
        conversions: 0,
        pageViews: 0,
      }
    }

    let sessions = 0
    let users = 0
    let weightedEngagement = 0
    let conversions = 0
    let pageViews = 0

    for (const row of rows) {
      const m = row.metricValues || []
      const s = Number(m[0]?.value || 0)
      const u = Number(m[1]?.value || 0)
      const er = Number(m[2]?.value || 0)
      const c = Number(m[3]?.value || 0)
      const pv = Number(m[4]?.value || 0)
      sessions += s
      users += u
      weightedEngagement += er * Math.max(s, 1)
      conversions += c
      pageViews += pv
    }

    return {
      available: true,
      insufficientData: sessions === 0,
      propertyId,
      dateRange,
      organicSessions: sessions,
      organicUsers: users,
      engagementRate: sessions > 0 ? Number(((weightedEngagement / sessions) * 100).toFixed(1)) : null,
      conversions,
      pageViews,
    }
  } catch (err) {
    const msg = redactErrorMessage(err)
    const statusCode = err instanceof GoogleApiError ? err.status : undefined
    const oauthErrorCode = err instanceof GoogleApiError ? err.oauthErrorCode : null
    const classified = await recordIntegrationError("ga4", msg, { statusCode, oauthErrorCode })
    return {
      available: false,
      insufficientData: true,
      reason: `GA4 API error: ${classified.message}`,
      propertyId,
      dateRange,
      organicSessions: 0,
      organicUsers: 0,
      engagementRate: null,
      conversions: 0,
      pageViews: 0,
    }
  }
}

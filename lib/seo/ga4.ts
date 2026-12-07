import { getIntegrationRow, getValidGoogleAccessToken, recordIntegrationError } from "./google-oauth"
import { redactErrorMessage } from "./security"
import type { Ga4ProductMetrics } from "./types"

export async function getConfiguredGa4PropertyId(): Promise<string | null> {
  const row = await getIntegrationRow("ga4")
  const raw = row?.property_id || row?.propertyId || process.env.GOOGLE_ANALYTICS_PROPERTY_ID?.trim() || null
  return raw ? raw.replace(/^properties\//, "") : null
}

async function runGa4Report(
  accessToken: string,
  propertyId: string,
  body: Record<string, unknown>,
): Promise<any> {
  const endpoint = `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(propertyId)}:runReport`
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 8000)

  try {
    const resp = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: controller.signal,
    })

    const json = await resp.json()
    if (!resp.ok) {
      const msg = json?.error?.message || `GA4 API HTTP ${resp.status}`
      throw new Error(msg)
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
}> {
  const propertyId = await getConfiguredGa4PropertyId()
  const tokenRes = await getValidGoogleAccessToken("ga4")
  if (!tokenRes.accessToken) {
    return { ok: false, propertyId, error: tokenRes.error || "GA4 is not connected." }
  }
  if (!propertyId) {
    return { ok: false, propertyId: null, error: "GOOGLE_ANALYTICS_PROPERTY_ID is not configured." }
  }

  try {
    await runGa4Report(tokenRes.accessToken, propertyId, {
      dateRanges: [{ startDate: "7daysAgo", endDate: "today" }],
      metrics: [{ name: "sessions" }],
      limit: 1,
    })
    return { ok: true, propertyId }
  } catch (err) {
    const msg = redactErrorMessage(err)
    await recordIntegrationError("ga4", msg)
    return { ok: false, propertyId, error: msg }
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

  try {
    const report = await runGa4Report(tokenRes.accessToken, propertyId, {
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
    await recordIntegrationError("ga4", msg)
    return {
      available: false,
      insufficientData: true,
      reason: `GA4 API error: ${msg}`,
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

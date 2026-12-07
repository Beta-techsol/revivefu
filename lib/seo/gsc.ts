import { getIntegrationRow, getValidGoogleAccessToken, recordIntegrationError } from "./google-oauth"
import { redactErrorMessage } from "./security"
import type { GscPageMetrics, GscQueryRow } from "./types"

function formatDate(d: Date): string {
  return d.toISOString().split("T")[0]
}

export async function getConfiguredGscSiteUrl(): Promise<string> {
  const row = await getIntegrationRow("gsc")
  return (
    row?.site_url ||
    row?.siteUrl ||
    process.env.GOOGLE_SEARCH_CONSOLE_SITE_URL?.trim() ||
    "https://revivefurniture.pk/"
  )
}

async function queryGscApi(
  accessToken: string,
  siteUrl: string,
  body: Record<string, unknown>,
): Promise<any> {
  const encodedSite = encodeURIComponent(siteUrl)
  const endpoint = `https://www.googleapis.com/webmasters/v3/sites/${encodedSite}/searchAnalytics/query`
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
      const msg = json?.error?.message || `GSC API HTTP ${resp.status}`
      throw new Error(msg)
    }
    return json
  } finally {
    clearTimeout(timeout)
  }
}

export async function verifyGscConnection(): Promise<{
  ok: boolean
  siteUrl: string
  sites?: Array<{ siteUrl: string; permissionLevel: string }>
  error?: string
}> {
  const siteUrl = await getConfiguredGscSiteUrl()
  const tokenRes = await getValidGoogleAccessToken("gsc")
  if (!tokenRes.accessToken) {
    return { ok: false, siteUrl, error: tokenRes.error || "Not connected" }
  }

  try {
    const resp = await fetch("https://www.googleapis.com/webmasters/v3/sites", {
      headers: { Authorization: `Bearer ${tokenRes.accessToken}` },
      cache: "no-store",
    })
    const json = await resp.json()
    if (!resp.ok) {
      const msg = json?.error?.message || `HTTP ${resp.status}`
      await recordIntegrationError("gsc", msg)
      return { ok: false, siteUrl, error: msg }
    }
    const sites = Array.isArray(json.siteEntry) ? json.siteEntry : []
    return { ok: true, siteUrl, sites }
  } catch (err) {
    const msg = redactErrorMessage(err)
    await recordIntegrationError("gsc", msg)
    return { ok: false, siteUrl, error: msg }
  }
}

/**
 * Fetches actual Google Search Console performance data for a product URL
 * plus site-level Office Furniture queries. Never fabricates metrics.
 */
export async function fetchGscProductData(productUrl: string): Promise<GscPageMetrics> {
  const endDateObj = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000) // GSC lags ~2 days
  const startDateObj = new Date(endDateObj.getTime() - 90 * 24 * 60 * 60 * 1000)
  const startDate = formatDate(startDateObj)
  const endDate = formatDate(endDateObj)
  const siteUrl = await getConfiguredGscSiteUrl()

  const tokenRes = await getValidGoogleAccessToken("gsc")
  if (!tokenRes.accessToken) {
    return {
      available: false,
      insufficientData: true,
      reason: tokenRes.error || "Google Search Console is not connected.",
      siteUrl,
      dateRange: { startDate, endDate },
      pageMetrics: { clicks: 0, impressions: 0, ctr: 0, position: null },
      topQueries: [],
      siteOfficeQueries: [],
    }
  }

  try {
    // 1. Page-level totals
    const pageSummaryResp = await queryGscApi(tokenRes.accessToken, siteUrl, {
      startDate,
      endDate,
      dimensions: ["page"],
      dimensionFilterGroups: [
        {
          filters: [{ dimension: "page", operator: "contains", expression: productUrl.replace(/^https?:\/\/(www\.)?[^/]+/, "") }],
        },
      ],
      rowLimit: 5,
    })

    const summaryRows = Array.isArray(pageSummaryResp.rows) ? pageSummaryResp.rows : []
    const totals = summaryRows.reduce(
      (acc: { clicks: number; impressions: number; weightedPos: number }, row: any) => {
        const clicks = Number(row.clicks) || 0
        const impressions = Number(row.impressions) || 0
        const pos = Number(row.position) || 0
        acc.clicks += clicks
        acc.impressions += impressions
        acc.weightedPos += pos * Math.max(impressions, 1)
        return acc
      },
      { clicks: 0, impressions: 0, weightedPos: 0 },
    )

    // 2. Product-specific search queries
    const queryResp = await queryGscApi(tokenRes.accessToken, siteUrl, {
      startDate,
      endDate,
      dimensions: ["query"],
      dimensionFilterGroups: [
        {
          filters: [{ dimension: "page", operator: "contains", expression: productUrl.replace(/^https?:\/\/(www\.)?[^/]+/, "") }],
        },
      ],
      rowLimit: 20,
    })

    const topQueries: GscQueryRow[] = (Array.isArray(queryResp.rows) ? queryResp.rows : []).map((r: any) => ({
      query: String(r.keys?.[0] || ""),
      clicks: Number(r.clicks) || 0,
      impressions: Number(r.impressions) || 0,
      ctr: Number(((Number(r.ctr) || 0) * 100).toFixed(2)),
      position: Number((Number(r.position) || 0).toFixed(1)),
    }))

    // 3. Site-wide office queries for semantic discovery
    const officeResp = await queryGscApi(tokenRes.accessToken, siteUrl, {
      startDate,
      endDate,
      dimensions: ["query"],
      dimensionFilterGroups: [
        {
          filters: [{ dimension: "query", operator: "contains", expression: "office" }],
        },
      ],
      rowLimit: 25,
    })

    const siteOfficeQueries: GscQueryRow[] = (Array.isArray(officeResp.rows) ? officeResp.rows : []).map((r: any) => ({
      query: String(r.keys?.[0] || ""),
      clicks: Number(r.clicks) || 0,
      impressions: Number(r.impressions) || 0,
      ctr: Number(((Number(r.ctr) || 0) * 100).toFixed(2)),
      position: Number((Number(r.position) || 0).toFixed(1)),
    }))

    const insufficientData = totals.impressions < 5 && topQueries.length === 0
    return {
      available: true,
      insufficientData,
      reason: insufficientData
        ? "Search Console connected, but this product URL currently has fewer than 5 recorded impressions in the last 90 days."
        : undefined,
      siteUrl,
      dateRange: { startDate, endDate },
      pageMetrics: {
        clicks: totals.clicks,
        impressions: totals.impressions,
        ctr: totals.impressions > 0 ? Number(((totals.clicks / totals.impressions) * 100).toFixed(2)) : 0,
        position:
          totals.impressions > 0 ? Number((totals.weightedPos / totals.impressions).toFixed(1)) : null,
      },
      topQueries,
      siteOfficeQueries,
    }
  } catch (err) {
    const msg = redactErrorMessage(err)
    await recordIntegrationError("gsc", msg)
    return {
      available: false,
      insufficientData: true,
      reason: `Search Console request failed: ${msg}`,
      siteUrl,
      dateRange: { startDate, endDate },
      pageMetrics: { clicks: 0, impressions: 0, ctr: 0, position: null },
      topQueries: [],
      siteOfficeQueries: [],
    }
  }
}

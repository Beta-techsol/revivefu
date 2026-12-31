import {
  getIntegrationRow,
  getValidGoogleAccessToken,
  recordIntegrationError,
  recordIntegrationSuccess,
} from "./google-oauth"
import { redactErrorMessage } from "./security"
import type { GscPageMetrics, GscQueryRow, IntegrationConnectionState } from "./types"

export class GoogleApiError extends Error {
  status?: number
  oauthErrorCode?: string | null

  constructor(message: string, status?: number, oauthErrorCode?: string | null) {
    super(message)
    this.name = "GoogleApiError"
    this.status = status
    this.oauthErrorCode = oauthErrorCode
  }
}

function formatDate(d: Date): string {
  return d.toISOString().split("T")[0]
}

export function normalizeGscSite(raw: string): string {
  const trimmed = String(raw || "").trim()
  if (trimmed.toLowerCase().startsWith("sc-domain:")) {
    return `sc-domain:${trimmed.slice("sc-domain:".length).trim().toLowerCase()}`
  }
  const lower = trimmed.toLowerCase()
  return lower.endsWith("/") ? lower : `${lower}/`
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

async function fetchGscWithAutoRefresh(
  endpoint: string,
  tokenHolder: { accessToken: string },
  init: { method?: "GET" | "POST"; body?: Record<string, unknown> },
  attemptRefresh = true,
): Promise<any> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 4000)

  try {
    const resp = await fetch(endpoint, {
      method: init.method || "GET",
      headers: {
        Authorization: `Bearer ${tokenHolder.accessToken}`,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
      },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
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
      const refreshed = await getValidGoogleAccessToken("gsc", { forceRefresh: true })
      if (!refreshed.accessToken) {
        throw new GoogleApiError(
          refreshed.error || "Google Search Console token expired or revoked.",
          401,
          refreshed.errorCode || "invalid_grant",
        )
      }
      tokenHolder.accessToken = refreshed.accessToken
      return fetchGscWithAutoRefresh(endpoint, tokenHolder, init, false)
    }

    if (!resp.ok) {
      const msg = json?.error?.message || `GSC API HTTP ${resp.status}`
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

async function queryGscApi(
  tokenHolder: { accessToken: string },
  siteUrl: string,
  body: Record<string, unknown>,
): Promise<any> {
  const encodedSite = encodeURIComponent(siteUrl)
  const endpoint = `https://www.googleapis.com/webmasters/v3/sites/${encodedSite}/searchAnalytics/query`
  return fetchGscWithAutoRefresh(endpoint, tokenHolder, { method: "POST", body })
}

export async function verifyGscConnection(): Promise<{
  ok: boolean
  siteUrl: string
  sites?: Array<{ siteUrl: string; permissionLevel: string }>
  siteMatched?: boolean
  error?: string
  errorCode?: string
  connectionState?: IntegrationConnectionState
  requiresReconnect?: boolean
}> {
  const siteUrl = await getConfiguredGscSiteUrl()
  const tokenRes = await getValidGoogleAccessToken("gsc")
  if (!tokenRes.accessToken) {
    return {
      ok: false,
      siteUrl,
      error: tokenRes.error || "Not connected",
      errorCode: tokenRes.errorCode,
      connectionState: tokenRes.connectionState,
      requiresReconnect: tokenRes.requiresReconnect,
    }
  }

  const tokenHolder = { accessToken: tokenRes.accessToken }

  try {
    const json = await fetchGscWithAutoRefresh(
      "https://www.googleapis.com/webmasters/v3/sites",
      tokenHolder,
      { method: "GET" },
    )
    const sites: Array<{ siteUrl: string; permissionLevel: string }> = Array.isArray(json.siteEntry)
      ? json.siteEntry
      : []

    const normalizedTarget = normalizeGscSite(siteUrl)
    const siteMatched = sites.some((s) => normalizeGscSite(s.siteUrl) === normalizedTarget)

    if (!siteMatched) {
      const available = sites.map((s) => s.siteUrl).join(", ") || "none"
      const msg = `Configured Search Console property "${siteUrl}" was not found or your Google account does not have access to it. Available properties: ${available}.`
      const classified = await recordIntegrationError("gsc", msg, {
        statusCode: 403,
        oauthErrorCode: "permission_error",
      })
      return {
        ok: false,
        siteUrl,
        sites,
        siteMatched: false,
        error: classified.message,
        errorCode: classified.errorCode,
        connectionState: classified.connectionState,
        requiresReconnect: classified.requiresReconnect,
      }
    }

    await recordIntegrationSuccess("gsc")
    return {
      ok: true,
      siteUrl,
      sites,
      siteMatched: true,
      connectionState: "connected",
      requiresReconnect: false,
    }
  } catch (err) {
    const msg = redactErrorMessage(err)
    const statusCode = err instanceof GoogleApiError ? err.status : undefined
    const oauthErrorCode = err instanceof GoogleApiError ? err.oauthErrorCode : null
    const classified = await recordIntegrationError("gsc", msg, { statusCode, oauthErrorCode })
    return {
      ok: false,
      siteUrl,
      error: classified.message,
      errorCode: classified.errorCode,
      connectionState: classified.connectionState,
      requiresReconnect: classified.requiresReconnect,
    }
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

  const tokenHolder = { accessToken: tokenRes.accessToken }
  const productPath = productUrl.replace(/^https?:\/\/(www\.)?[^/]+/, "")

  try {
    // Run all 3 GSC analytics queries in parallel to cut worst-case latency from ~30s to ~4s
    const [pageSummaryResp, queryResp, officeResp] = await Promise.all([
      queryGscApi(tokenHolder, siteUrl, {
        startDate,
        endDate,
        dimensions: ["page"],
        dimensionFilterGroups: [
          {
            filters: [{ dimension: "page", operator: "contains", expression: productPath }],
          },
        ],
        rowLimit: 5,
      }),
      queryGscApi(tokenHolder, siteUrl, {
        startDate,
        endDate,
        dimensions: ["query"],
        dimensionFilterGroups: [
          {
            filters: [{ dimension: "page", operator: "contains", expression: productPath }],
          },
        ],
        rowLimit: 20,
      }),
      queryGscApi(tokenHolder, siteUrl, {
        startDate,
        endDate,
        dimensions: ["query"],
        dimensionFilterGroups: [
          {
            filters: [{ dimension: "query", operator: "contains", expression: "office" }],
          },
        ],
        rowLimit: 25,
      }),
    ])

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

    const topQueries: GscQueryRow[] = (Array.isArray(queryResp.rows) ? queryResp.rows : []).map((r: any) => ({
      query: String(r.keys?.[0] || ""),
      clicks: Number(r.clicks) || 0,
      impressions: Number(r.impressions) || 0,
      ctr: Number(((Number(r.ctr) || 0) * 100).toFixed(2)),
      position: Number((Number(r.position) || 0).toFixed(1)),
    }))

    const siteOfficeQueries: GscQueryRow[] = (Array.isArray(officeResp.rows) ? officeResp.rows : []).map((r: any) => ({
      query: String(r.keys?.[0] || ""),
      clicks: Number(r.clicks) || 0,
      impressions: Number(r.impressions) || 0,
      ctr: Number(((Number(r.ctr) || 0) * 100).toFixed(2)),
      position: Number((Number(r.position) || 0).toFixed(1)),
    }))

    await recordIntegrationSuccess("gsc")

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
    const statusCode = err instanceof GoogleApiError ? err.status : undefined
    const oauthErrorCode = err instanceof GoogleApiError ? err.oauthErrorCode : null
    const classified = await recordIntegrationError("gsc", msg, { statusCode, oauthErrorCode })
    return {
      available: false,
      insufficientData: true,
      reason: `Search Console request failed: ${classified.message}`,
      siteUrl,
      dateRange: { startDate, endDate },
      pageMetrics: { clicks: 0, impressions: 0, ctr: 0, position: null },
      topQueries: [],
      siteOfficeQueries: [],
    }
  }
}

export interface GscPagePeriodMetrics {
  page: string
  clicks: number
  impressions: number
  ctr: number
  position: number
}

export interface GscPeriodSummary {
  startDate: string
  endDate: string
  clicks: number
  impressions: number
  ctr: number
  position: number | null
  pages: GscPagePeriodMetrics[]
  queries: GscQueryRow[]
}

export interface GscPerformanceReport {
  available: boolean
  reason?: string
  siteUrl: string
  fetchedAt: string
  last28d: GscPeriodSummary | null
  prev28d: GscPeriodSummary | null
  last90d: GscPeriodSummary | null
}

function summarizeGscPeriod(
  startDate: string,
  endDate: string,
  pageRowsRaw: any[],
  queryRowsRaw: any[],
): GscPeriodSummary {
  const pages: GscPagePeriodMetrics[] = (Array.isArray(pageRowsRaw) ? pageRowsRaw : []).map((r: any) => ({
    page: String(r.keys?.[0] || ""),
    clicks: Number(r.clicks) || 0,
    impressions: Number(r.impressions) || 0,
    ctr: Number(((Number(r.ctr) || 0) * 100).toFixed(2)),
    position: Number((Number(r.position) || 0).toFixed(1)),
  }))

  const queries: GscQueryRow[] = (Array.isArray(queryRowsRaw) ? queryRowsRaw : []).map((r: any) => ({
    query: String(r.keys?.[0] || ""),
    clicks: Number(r.clicks) || 0,
    impressions: Number(r.impressions) || 0,
    ctr: Number(((Number(r.ctr) || 0) * 100).toFixed(2)),
    position: Number((Number(r.position) || 0).toFixed(1)),
  }))

  let clicks = 0
  let impressions = 0
  let weightedPos = 0
  for (const p of pages) {
    clicks += p.clicks
    impressions += p.impressions
    weightedPos += p.position * Math.max(p.impressions, 1)
  }

  return {
    startDate,
    endDate,
    clicks,
    impressions,
    ctr: impressions > 0 ? Number(((clicks / impressions) * 100).toFixed(2)) : 0,
    position: impressions > 0 ? Number((weightedPos / impressions).toFixed(1)) : null,
    pages,
    queries,
  }
}

/**
 * Fetches site-wide GSC performance across Last 28d, Previous 28d, and Last 90d
 * using parallel queries. Never fabricates metrics when disconnected.
 */
export async function fetchGscPerformanceReport(): Promise<GscPerformanceReport> {
  const fetchedAt = new Date().toISOString()
  const siteUrl = await getConfiguredGscSiteUrl()
  const tokenRes = await getValidGoogleAccessToken("gsc")
  if (!tokenRes.accessToken) {
    return {
      available: false,
      reason: tokenRes.error || "Google Search Console is not connected yet. Connect it in Integrations & Config to unlock real ranking comparisons.",
      siteUrl,
      fetchedAt,
      last28d: null,
      prev28d: null,
      last90d: null,
    }
  }

  const dayMs = 24 * 60 * 60 * 1000
  const endObj = new Date(Date.now() - 2 * dayMs) // GSC lags ~2 days
  const last28Start = new Date(endObj.getTime() - 27 * dayMs)
  const prev28End = new Date(last28Start.getTime() - dayMs)
  const prev28Start = new Date(prev28End.getTime() - 27 * dayMs)
  const last90Start = new Date(endObj.getTime() - 89 * dayMs)

  const ranges = {
    last28d: { startDate: formatDate(last28Start), endDate: formatDate(endObj) },
    prev28d: { startDate: formatDate(prev28Start), endDate: formatDate(prev28End) },
    last90d: { startDate: formatDate(last90Start), endDate: formatDate(endObj) },
  }

  const tokenHolder = { accessToken: tokenRes.accessToken }

  try {
    const [p28, q28, pPrev28, qPrev28, p90, q90] = await Promise.all([
      queryGscApi(tokenHolder, siteUrl, { ...ranges.last28d, dimensions: ["page"], rowLimit: 250 }),
      queryGscApi(tokenHolder, siteUrl, { ...ranges.last28d, dimensions: ["query"], rowLimit: 100 }),
      queryGscApi(tokenHolder, siteUrl, { ...ranges.prev28d, dimensions: ["page"], rowLimit: 250 }),
      queryGscApi(tokenHolder, siteUrl, { ...ranges.prev28d, dimensions: ["query"], rowLimit: 100 }),
      queryGscApi(tokenHolder, siteUrl, { ...ranges.last90d, dimensions: ["page"], rowLimit: 250 }),
      queryGscApi(tokenHolder, siteUrl, { ...ranges.last90d, dimensions: ["query"], rowLimit: 100 }),
    ])

    await recordIntegrationSuccess("gsc")

    return {
      available: true,
      siteUrl,
      fetchedAt,
      last28d: summarizeGscPeriod(ranges.last28d.startDate, ranges.last28d.endDate, p28.rows, q28.rows),
      prev28d: summarizeGscPeriod(ranges.prev28d.startDate, ranges.prev28d.endDate, pPrev28.rows, qPrev28.rows),
      last90d: summarizeGscPeriod(ranges.last90d.startDate, ranges.last90d.endDate, p90.rows, q90.rows),
    }
  } catch (err) {
    const msg = redactErrorMessage(err)
    const statusCode = err instanceof GoogleApiError ? err.status : undefined
    const oauthErrorCode = err instanceof GoogleApiError ? err.oauthErrorCode : null
    const classified = await recordIntegrationError("gsc", msg, { statusCode, oauthErrorCode })
    return {
      available: false,
      reason: `Google Search Console request failed: ${classified.message}`,
      siteUrl,
      fetchedAt,
      last28d: null,
      prev28d: null,
      last90d: null,
    }
  }
}


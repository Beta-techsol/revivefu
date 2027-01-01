"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { RefreshCw, CheckCircle2, AlertTriangle, XCircle, ExternalLink, ShieldAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"

interface MerchantAuditReport {
  generatedAt: string
  baseUrl: string
  feedUrl: string
  targetCountry: string
  currency: string
  localInventory: {
    enabled: boolean
    hasStoreCodes: boolean
    hasStoreInventoryTable: boolean
    hasStorePrices: boolean
    recommendation: string
  }
  summary: {
    totalActive: number
    validForFeed: number
    excludedFromFeed: number
    warningCount: number
    onSaleCount: number
    invertedComparePriceCount: number
    continueSellingOosCount: number
    quantityNotTrackedCount: number
    missingDescriptionCount: number
    duplicateIds: string[]
    duplicateSlugs: string[]
    duplicateSkus: string[]
  }
  excludedProducts: Array<{
    id: string
    sku: string
    name: string
    slug: string
    url: string
    price: number | null
    comparePrice: number | null
    availability: string
    errors: string[]
    warnings: string[]
  }>
  warningProducts: Array<{
    id: string
    sku: string
    name: string
    slug: string
    url: string
    price: number | null
    comparePrice: number | null
    availability: string
    warnings: string[]
  }>
  healthCheck?: {
    checkedCount: number
    healthyCount: number
    failedCount: number
    checkedOrigin: string
    failures: Array<{
      id: string
      sku: string
      slug: string
      url: string
      status: number | null
      issues: string[]
    }>
  }
}

export default function AdminMerchantPage() {
  const [report, setReport] = useState<MerchantAuditReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [checkingHealth, setCheckingHealth] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const runAudit = useCallback(async (withHealth = false) => {
    if (withHealth) setCheckingHealth(true)
    else setLoading(true)
    setError(null)
    try {
      const url = withHealth ? "/api/admin/merchant/audit?checkHealth=1" : "/api/admin/merchant/audit"
      const res = await fetch(url, { cache: "no-store" })
      const json = await res.json()
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to load Merchant Center audit")
      }
      setReport(json.data)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Merchant Center audit")
    } finally {
      setLoading(false)
      setCheckingHealth(false)
    }
  }, [])

  useEffect(() => {
    runAudit(false)
  }, [runAudit])

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Google Merchant Center Monitor</h1>
          <p className="text-sm text-gray-600">
            Centralized validation report for the active catalog, XML product feed, and SSR landing-page health.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => runAudit(false)} disabled={loading || checkingHealth}>
            <RefreshCw className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            Refresh Audit
          </Button>
          <Button onClick={() => runAudit(true)} disabled={loading || checkingHealth}>
            <RefreshCw className={`mr-2 h-4 w-4 ${checkingHealth ? "animate-spin" : ""}`} />
            Run Full URL Health Check
          </Button>
          <Button variant="outline" asChild>
            <a href="/merchant-feed.xml" target="_blank" rel="noopener noreferrer">
              Open XML Feed <ExternalLink className="ml-2 h-4 w-4" />
            </a>
          </Button>
        </div>
      </div>

      {error && (
        <Card className="border-red-200 bg-red-50">
          <CardContent className="flex items-center gap-3 p-4 text-sm text-red-700">
            <XCircle className="h-5 w-5 shrink-0" />
            <span>{error}</span>
          </CardContent>
        </Card>
      )}

      {report && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Active Catalog</CardDescription>
                <CardTitle className="text-3xl">{report.summary.totalActive}</CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-gray-500">
                Country: {report.targetCountry} · Currency: {report.currency}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Valid for XML Feed</CardDescription>
                <CardTitle className="flex items-center gap-2 text-3xl text-emerald-700">
                  <CheckCircle2 className="h-6 w-6" />
                  {report.summary.validForFeed}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-gray-500">
                On sale: {report.summary.onSaleCount} · Zero duplicates
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Excluded (Action Needed)</CardDescription>
                <CardTitle className="flex items-center gap-2 text-3xl text-red-700">
                  <XCircle className="h-6 w-6" />
                  {report.summary.excludedFromFeed}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-gray-500">
                Missing description: {report.summary.missingDescriptionCount}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Warnings</CardDescription>
                <CardTitle className="flex items-center gap-2 text-3xl text-amber-600">
                  <AlertTriangle className="h-6 w-6" />
                  {report.summary.warningCount}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-gray-500">
                Inverted compare price: {report.summary.invertedComparePriceCount} · Continue selling (qty 0):{" "}
                {report.summary.continueSellingOosCount}
              </CardContent>
            </Card>
          </div>

          <Card className="border-amber-200 bg-amber-50">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base text-amber-900">
                <ShieldAlert className="h-5 w-5" />
                Local Inventory Configuration
              </CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-amber-900">
              {report.localInventory.recommendation}
            </CardContent>
          </Card>

          {report.healthCheck && (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">SSR Landing-Page Health Check</CardTitle>
                <CardDescription>
                  Checked {report.healthCheck.checkedCount} valid feed URLs on {report.healthCheck.checkedOrigin}:{" "}
                  <strong className="text-emerald-700">{report.healthCheck.healthyCount} healthy</strong>,{" "}
                  <strong className={report.healthCheck.failedCount > 0 ? "text-red-700" : "text-gray-700"}>
                    {report.healthCheck.failedCount} failed
                  </strong>
                  .
                </CardDescription>
              </CardHeader>
              {report.healthCheck.failures.length > 0 && (
                <CardContent className="space-y-2 text-sm">
                  {report.healthCheck.failures.map((f) => (
                    <div key={f.id} className="rounded border border-red-200 bg-red-50 p-3">
                      <div className="font-medium text-red-900">
                        #{f.id} · {f.sku} · {f.slug} (HTTP {f.status ?? "ERR"})
                      </div>
                      <div className="text-red-700">{f.issues.join(" · ")}</div>
                    </div>
                  ))}
                </CardContent>
              )}
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Excluded Products ({report.excludedProducts.length})</CardTitle>
              <CardDescription>
                Held back from <code>/merchant-feed.xml</code> until missing required attributes are supplied.
              </CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              {report.excludedProducts.length === 0 ? (
                <p className="text-sm text-emerald-700">All active products pass required feed validation.</p>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead className="border-b text-xs uppercase text-gray-500">
                    <tr>
                      <th className="py-2 pr-4">ID / SKU</th>
                      <th className="py-2 pr-4">Product</th>
                      <th className="py-2 pr-4">Price</th>
                      <th className="py-2 pr-4">Errors</th>
                      <th className="py-2">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {report.excludedProducts.map((p) => (
                      <tr key={p.id}>
                        <td className="py-2 pr-4 font-mono text-xs">
                          #{p.id}
                          <br />
                          {p.sku || "—"}
                        </td>
                        <td className="py-2 pr-4 font-medium">{p.name}</td>
                        <td className="py-2 pr-4 whitespace-nowrap">
                          {p.price != null ? `PKR ${p.price.toLocaleString()}` : "Missing"}
                        </td>
                        <td className="py-2 pr-4 text-xs text-red-700">{p.errors.join(" · ")}</td>
                        <td className="py-2 whitespace-nowrap">
                          <Link
                            href={`/admin/products/edit/${p.id}`}
                            className="text-xs font-medium text-blue-600 hover:underline"
                          >
                            Edit Product
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Products with Warnings ({report.warningProducts.length})</CardTitle>
              <CardDescription>Included in the feed, reviewed for data hygiene.</CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              {report.warningProducts.length === 0 ? (
                <p className="text-sm text-gray-600">No warnings.</p>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead className="border-b text-xs uppercase text-gray-500">
                    <tr>
                      <th className="py-2 pr-4">ID / SKU</th>
                      <th className="py-2 pr-4">Product</th>
                      <th className="py-2 pr-4">Availability</th>
                      <th className="py-2">Warnings</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {report.warningProducts.map((p) => (
                      <tr key={p.id}>
                        <td className="py-2 pr-4 font-mono text-xs">
                          #{p.id}
                          <br />
                          {p.sku || "—"}
                        </td>
                        <td className="py-2 pr-4 font-medium">{p.name}</td>
                        <td className="py-2 pr-4">
                          <Badge variant="outline">{p.availability}</Badge>
                        </td>
                        <td className="py-2 text-xs text-amber-800">{p.warnings.join(" · ")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}

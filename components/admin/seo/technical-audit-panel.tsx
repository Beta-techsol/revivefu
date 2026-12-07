"use client"

import { useEffect, useState } from "react"
import { AlertTriangle, CheckCircle2, Code2, Copy, Loader2, RefreshCw, ShieldCheck, XCircle } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import type { TechnicalAuditResult } from "@/lib/seo/types"

interface AuditSummary {
  totalAudited: number
  averageScore: number
  passCount: number
  warningCount: number
  failCount: number
}

interface TechnicalAuditPanelProps {
  onError: (msg: string) => void
}

export default function TechnicalAuditPanel({ onError }: TechnicalAuditPanelProps) {
  const [audits, setAudits] = useState<TechnicalAuditResult[]>([])
  const [summary, setSummary] = useState<AuditSummary | null>(null)
  const [selectedProductId, setSelectedProductId] = useState<string>("")
  const [loading, setLoading] = useState(true)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  const loadAudits = async () => {
    setLoading(true)
    try {
      const res = await fetch("/api/admin/seo/audit", { credentials: "include" })
      const json = await res.json()
      if (!res.ok || !json.success) {
        onError(json.error || "Failed to run technical SEO audit")
        return
      }
      const list: TechnicalAuditResult[] = json.data.audits || []
      setAudits(list)
      setSummary(json.data.summary || null)
      if (list.length > 0 && (!selectedProductId || !list.some((a) => a.productId === selectedProductId))) {
        setSelectedProductId(list[0].productId)
      }
    } catch {
      onError("Network error running technical SEO audit.")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadAudits()
  }, [])

  const activeAudit = audits.find((a) => a.productId === selectedProductId) || audits[0] || null

  const copyJson = async (label: string, obj: Record<string, unknown>) => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(obj, null, 2))
      setCopiedKey(label)
      setTimeout(() => setCopiedKey(null), 1500)
    } catch {
      onError("Failed to copy JSON-LD to clipboard.")
    }
  }

  return (
    <div className="space-y-6">
      {summary && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
          <Card className="border-gray-200 shadow-sm">
            <CardContent className="p-4">
              <p className="text-[11px] uppercase tracking-wider text-gray-500">Products Audited</p>
              <p className="text-2xl font-bold tabular-nums text-gray-900 mt-1">{summary.totalAudited}</p>
            </CardContent>
          </Card>
          <Card className="border-gray-200 shadow-sm">
            <CardContent className="p-4">
              <p className="text-[11px] uppercase tracking-wider text-gray-500">Avg Technical Score</p>
              <p className="text-2xl font-bold tabular-nums text-gray-900 mt-1">{summary.averageScore}%</p>
            </CardContent>
          </Card>
          <Card className="border-gray-200 shadow-sm">
            <CardContent className="p-4">
              <p className="text-[11px] uppercase tracking-wider text-gray-500">Passed Checks</p>
              <p className="text-2xl font-bold tabular-nums text-emerald-700 mt-1">{summary.passCount}</p>
            </CardContent>
          </Card>
          <Card className="border-gray-200 shadow-sm">
            <CardContent className="p-4">
              <p className="text-[11px] uppercase tracking-wider text-gray-500">Warnings</p>
              <p className="text-2xl font-bold tabular-nums text-amber-700 mt-1">{summary.warningCount}</p>
            </CardContent>
          </Card>
          <Card className="border-gray-200 shadow-sm">
            <CardContent className="p-4">
              <p className="text-[11px] uppercase tracking-wider text-gray-500">Failures</p>
              <p className="text-2xl font-bold tabular-nums text-red-600 mt-1">{summary.failCount}</p>
            </CardContent>
          </Card>
        </div>
      )}

      <Card className="border-gray-200 shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <CardTitle className="text-base font-montserrat flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#C53D39]" />
                Technical SEO &amp; Schema.org JSON-LD Audit
              </CardTitle>
              <CardDescription>
                Inspects live canonical URLs, heading hierarchy, Open Graph/Twitter cards, ALT coverage, XML sitemap inclusion, and validated Product/Breadcrumb JSON-LD.
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Select value={selectedProductId} onValueChange={setSelectedProductId} disabled={audits.length === 0}>
                <SelectTrigger className="w-[260px] h-9 text-xs bg-white">
                  <SelectValue placeholder="Select product to inspect" />
                </SelectTrigger>
                <SelectContent>
                  {audits.map((a) => (
                    <SelectItem key={a.productId} value={a.productId}>
                      {a.productName} ({a.score}%)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button variant="outline" size="sm" onClick={loadAudits} disabled={loading}>
                {loading ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <RefreshCw className="w-4 h-4 mr-1.5" />}
                Re-run Audit
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent>
          {loading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-sm text-gray-500">
              <Loader2 className="w-4 h-4 animate-spin text-[#C53D39]" />
              Running 10-point technical checks...
            </div>
          ) : !activeAudit ? (
            <div className="py-10 text-center text-sm text-gray-500">No Office Furniture products available to audit.</div>
          ) : (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {activeAudit.checks.map((chk) => (
                  <div key={chk.key} className="border border-gray-200 rounded-md p-3 flex items-start gap-3">
                    {chk.status === "pass" ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : chk.status === "warning" ? (
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    )}
                    <div className="space-y-0.5 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-gray-900">{chk.label}</span>
                        <Badge
                          variant="outline"
                          className={
                            chk.status === "pass"
                              ? "text-[10px] border-emerald-200 text-emerald-800 bg-emerald-50"
                              : chk.status === "warning"
                                ? "text-[10px] border-amber-200 text-amber-800 bg-amber-50"
                                : "text-[10px] border-red-200 text-red-700 bg-red-50"
                          }
                        >
                          {chk.status.toUpperCase()}
                        </Badge>
                      </div>
                      <p className="text-gray-600">{chk.detail}</p>
                      {chk.recommendation && <p className="text-amber-800 font-medium">Fix: {chk.recommendation}</p>}
                    </div>
                  </div>
                ))}
              </div>

              {/* Validated JSON-LD Preview */}
              <div className="border border-gray-200 rounded-lg p-4 space-y-3 bg-gray-50/60">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Code2 className="w-4 h-4 text-[#C53D39]" />
                    <span className="text-sm font-semibold text-gray-900">Schema.org JSON-LD Output Inspector</span>
                    <Badge variant="outline" className={activeAudit.jsonLdValidation.valid ? "text-emerald-700 border-emerald-300" : "text-red-700 border-red-300"}>
                      {activeAudit.jsonLdValidation.valid ? "Valid Schema" : "Errors Found"}
                    </Badge>
                  </div>
                </div>

                {activeAudit.jsonLdValidation.warnings.length > 0 && (
                  <p className="text-xs text-amber-800">
                    {activeAudit.jsonLdValidation.warnings.join(" · ")}
                  </p>
                )}

                <Tabs defaultValue="product">
                  <TabsList className="h-8">
                    <TabsTrigger value="product" className="text-xs">Product JSON-LD</TabsTrigger>
                    <TabsTrigger value="breadcrumb" className="text-xs">BreadcrumbList JSON-LD</TabsTrigger>
                  </TabsList>
                  <TabsContent value="product" className="mt-2 relative">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => copyJson("product", activeAudit.productJsonLd)}
                      className="absolute top-2 right-2 h-7 text-xs bg-white"
                    >
                      <Copy className="w-3 h-3 mr-1" />
                      {copiedKey === "product" ? "Copied" : "Copy"}
                    </Button>
                    <pre className="text-xs bg-white border border-gray-200 rounded-md p-3 overflow-x-auto max-h-72 font-mono text-gray-800">
                      {JSON.stringify(activeAudit.productJsonLd, null, 2)}
                    </pre>
                  </TabsContent>
                  <TabsContent value="breadcrumb" className="mt-2 relative">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => copyJson("breadcrumb", activeAudit.breadcrumbJsonLd)}
                      className="absolute top-2 right-2 h-7 text-xs bg-white"
                    >
                      <Copy className="w-3 h-3 mr-1" />
                      {copiedKey === "breadcrumb" ? "Copied" : "Copy"}
                    </Button>
                    <pre className="text-xs bg-white border border-gray-200 rounded-md p-3 overflow-x-auto max-h-72 font-mono text-gray-800">
                      {JSON.stringify(activeAudit.breadcrumbJsonLd, null, 2)}
                    </pre>
                  </TabsContent>
                </Tabs>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

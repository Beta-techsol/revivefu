"use client"

import { useCallback, useEffect, useState } from "react"
import {
  AlertCircle,
  CheckCircle2,
  History,
  LayoutDashboard,
  Loader2,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
} from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import BeforeAfterReview from "@/components/admin/seo/before-after-review"
import HistoryRestorePanel from "@/components/admin/seo/history-restore-panel"
import IntegrationsSettingsPanel from "@/components/admin/seo/integrations-settings-panel"
import KeywordResearchPanel from "@/components/admin/seo/keyword-research-panel"
import SeoOverviewPanel, { type OverviewData } from "@/components/admin/seo/seo-overview-panel"
import TechnicalAuditPanel from "@/components/admin/seo/technical-audit-panel"
import type { OptimizationHistoryRecord } from "@/lib/seo/types"

export default function AdminSeoPage() {
  const [activeTab, setActiveTab] = useState("overview")
  const [loading, setLoading] = useState(true)
  const [overview, setOverview] = useState<OverviewData | null>(null)
  const [history, setHistory] = useState<OptimizationHistoryRecord[]>([])
  const [eligibleProducts, setEligibleProducts] = useState<
    Array<{ productId: string; name: string; categoryName: string | null }>
  >([])

  const [runningDaily, setRunningDaily] = useState(false)
  const [busyAction, setBusyAction] = useState<"approve" | "reject" | "regenerate" | null>(null)
  const [restoringId, setRestoringId] = useState<string | null>(null)
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null)
  const [bannerError, setBannerError] = useState<string | null>(null)

  const clearBanners = () => {
    setBannerSuccess(null)
    setBannerError(null)
  }

  const loadDashboardData = useCallback(async () => {
    try {
      const [ovRes, histRes, resRes] = await Promise.all([
        fetch("/api/admin/seo/overview", { credentials: "include" }),
        fetch("/api/admin/seo/history?limit=50", { credentials: "include" }),
        fetch("/api/admin/seo/research", { credentials: "include" }),
      ])

      const ovJson = await ovRes.json()
      const histJson = await histRes.json()
      const resJson = await resRes.json()

      if (!ovRes.ok || !ovJson.success) {
        setBannerError(ovJson.error || "Failed to load Revive AI SEO Center.")
        return
      }

      setOverview(ovJson.data)
      if (histRes.ok && histJson.success) {
        setHistory(histJson.history || [])
      }
      if (resRes.ok && resJson.success) {
        setEligibleProducts(resJson.data?.eligibleProducts || [])
      }
    } catch {
      setBannerError("Network error loading Revive AI SEO Center.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadDashboardData()
  }, [loadDashboardData])

  const handleRunTodaySeo = async (reoptimizeProductId?: string | null) => {
    clearBanners()
    setRunningDaily(true)
    try {
      const res = await fetch("/api/admin/seo/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ reoptimizeProductId: reoptimizeProductId || null }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        setBannerError(json.error || "Failed to run daily SEO optimization.")
        await loadDashboardData()
        return
      }
      setBannerSuccess(json.message || "SEO optimization draft ready for review.")
      await loadDashboardData()
      if (json.run?.generatedPayload) {
        setActiveTab("optimizer")
      }
    } catch {
      setBannerError("Network error executing today's SEO optimization.")
    } finally {
      setRunningDaily(false)
    }
  }

  const handleApprove = async (edits?: any) => {
    if (!overview?.todayRun?.id) return
    clearBanners()
    setBusyAction("approve")
    try {
      const res = await fetch("/api/admin/seo/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          runId: overview.todayRun.id,
          edits,
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        setBannerError(json.error || "Failed to approve and save SEO updates.")
        return
      }
      setBannerSuccess(json.message || "Approved and saved SEO improvements to database.")
      await loadDashboardData()
    } catch {
      setBannerError("Network error saving approved SEO updates.")
    } finally {
      setBusyAction(null)
    }
  }

  const handleReject = async (reason: string) => {
    if (!overview?.todayRun?.id) return
    clearBanners()
    setBusyAction("reject")
    try {
      const res = await fetch("/api/admin/seo/reject", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          runId: overview.todayRun.id,
          reason,
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        setBannerError(json.error || "Failed to reject SEO draft.")
        return
      }
      setBannerSuccess(json.message || "Draft rejected without modifying product records.")
      await loadDashboardData()
      setActiveTab("overview")
    } catch {
      setBannerError("Network error rejecting SEO draft.")
    } finally {
      setBusyAction(null)
    }
  }

  const handleRegenerate = async () => {
    if (!overview?.todayRun?.id) return
    clearBanners()
    setBusyAction("regenerate")
    try {
      const res = await fetch("/api/admin/seo/regenerate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ runId: overview.todayRun.id }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        setBannerError(json.error || "Failed to regenerate SEO proposal.")
        return
      }
      setBannerSuccess(json.message || "Generated a fresh SEO proposal.")
      await loadDashboardData()
    } catch {
      setBannerError("Network error regenerating SEO proposal.")
    } finally {
      setBusyAction(null)
    }
  }

  const handleRestoreHistory = async (historyId: string) => {
    clearBanners()
    setRestoringId(historyId)
    try {
      const res = await fetch("/api/admin/seo/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ historyId }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        setBannerError(json.error || "Failed to restore previous SEO values.")
        return
      }
      setBannerSuccess(json.message || "Previous SEO values restored.")
      await loadDashboardData()
    } catch {
      setBannerError("Network error restoring previous SEO values.")
    } finally {
      setRestoringId(null)
    }
  }

  if (loading && !overview) {
    return (
      <div className="p-8 flex items-center justify-center min-h-[420px]">
        <div className="flex items-center gap-2 text-gray-600">
          <Loader2 className="w-5 h-5 animate-spin text-[#C53D39]" />
          <span>Loading REVIVE AI SEO CENTER...</span>
        </div>
      </div>
    )
  }

  return (
    <div className="p-6 lg:p-8 max-w-7xl mx-auto space-y-6">
      {/* Page Title Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl lg:text-3xl font-bold font-montserrat tracking-tight bg-gradient-to-r from-[#C53D39] to-[#F1BA69] bg-clip-text text-transparent">
            REVIVE AI SEO CENTER
          </h1>
          <p className="text-sm text-gray-600 font-poppins mt-1">
            Daily Office Furniture SEO Optimization, Search Signal Research, Technical Audit &amp; Safe Rollback
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={loadDashboardData} disabled={loading}>
          <RefreshCw className={`w-4 h-4 mr-1.5 ${loading ? "animate-spin" : ""}`} />
          Refresh Center
        </Button>
      </div>

      {/* Feedback Alerts */}
      {bannerSuccess && (
        <Alert className="bg-emerald-50 border-emerald-200 text-emerald-900">
          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          <AlertDescription>{bannerSuccess}</AlertDescription>
        </Alert>
      )}
      {bannerError && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{bannerError}</AlertDescription>
        </Alert>
      )}

      {/* Multi-Section Navigation Tabs (Sections 1-9) */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
        <TabsList className="flex flex-wrap h-auto gap-1 bg-white border border-gray-200 p-1.5 rounded-lg">
          <TabsTrigger value="overview" className="text-xs sm:text-sm gap-1.5">
            <LayoutDashboard className="w-4 h-4" />
            SEO Overview
          </TabsTrigger>
          <TabsTrigger value="optimizer" className="text-xs sm:text-sm gap-1.5">
            <Sparkles className="w-4 h-4" />
            Daily SEO Optimizer
            {overview?.todayRun?.status === "awaiting_approval" && (
              <span className="ml-1 w-2 h-2 rounded-full bg-amber-500 inline-block" />
            )}
          </TabsTrigger>
          <TabsTrigger value="history" className="text-xs sm:text-sm gap-1.5">
            <History className="w-4 h-4" />
            Product SEO History
          </TabsTrigger>
          <TabsTrigger value="research" className="text-xs sm:text-sm gap-1.5">
            <Search className="w-4 h-4" />
            Keyword Research
          </TabsTrigger>
          <TabsTrigger value="audit" className="text-xs sm:text-sm gap-1.5">
            <ShieldCheck className="w-4 h-4" />
            Technical SEO Audit
          </TabsTrigger>
          <TabsTrigger value="settings" className="text-xs sm:text-sm gap-1.5">
            <Settings className="w-4 h-4" />
            Integrations &amp; Config
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          {overview && (
            <SeoOverviewPanel
              overview={overview}
              eligibleProducts={eligibleProducts}
              running={runningDaily}
              onRunTodaySeo={handleRunTodaySeo}
              onOpenReviewTab={() => setActiveTab("optimizer")}
              onOpenIntegrationsTab={() => setActiveTab("settings")}
            />
          )}
        </TabsContent>

        <TabsContent value="optimizer">
          <BeforeAfterReview
            run={overview?.todayRun || null}
            busyAction={busyAction}
            onApprove={handleApprove}
            onReject={handleReject}
            onRegenerate={handleRegenerate}
            onTriggerRun={() => handleRunTodaySeo(null)}
          />
        </TabsContent>

        <TabsContent value="history">
          <HistoryRestorePanel
            history={history}
            restoringId={restoringId}
            onRestore={handleRestoreHistory}
          />
        </TabsContent>

        <TabsContent value="research">
          <KeywordResearchPanel onError={(msg) => setBannerError(msg)} />
        </TabsContent>

        <TabsContent value="audit">
          <TechnicalAuditPanel onError={(msg) => setBannerError(msg)} />
        </TabsContent>

        <TabsContent value="settings">
          <IntegrationsSettingsPanel
            onSuccess={(msg) => {
              setBannerError(null)
              setBannerSuccess(msg)
            }}
            onError={(msg) => {
              setBannerSuccess(null)
              setBannerError(msg)
            }}
            onOverviewRefresh={loadDashboardData}
          />
        </TabsContent>
      </Tabs>
    </div>
  )
}

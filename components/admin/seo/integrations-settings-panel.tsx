"use client"

import { useEffect, useState } from "react"
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  Plug,
  RefreshCw,
  Save,
  Settings2,
  SlidersHorizontal,
  Unplug,
  XCircle,
} from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import type { CategoryNode } from "@/lib/seo/categories"
import type {
  GeminiModelHealthRecord,
  IntegrationConnectionState,
  IntegrationStatus,
  SeoSettings,
} from "@/lib/seo/types"

interface GeminiModelOption {
  id: string
  displayName: string
  freeTierEligible: boolean
  tier?: "free_tier" | "paid_only" | "restricted"
  recommended?: boolean
  inputTokenLimit?: number | null
  outputTokenLimit?: number | null
  note: string
}

function getConnectionBadgeMeta(integration?: IntegrationStatus): {
  label: string
  className: string
} {
  const state: IntegrationConnectionState =
    integration?.connectionState ||
    (integration?.connected ? "connected" : integration?.configured ? "disconnected" : "configuration_missing")

  switch (state) {
    case "connected":
      return {
        label: integration?.statusLabel || "Connected",
        className: "bg-emerald-50 text-emerald-800 border-emerald-200",
      }
    case "refreshing":
      return {
        label: integration?.statusLabel || "Refreshing",
        className: "bg-blue-50 text-blue-800 border-blue-200",
      }
    case "reconnection_required":
      return {
        label: integration?.statusLabel || "Reconnection Required",
        className: "bg-red-50 text-red-700 border-red-200 font-semibold",
      }
    case "permission_error":
      return {
        label: integration?.statusLabel || "Permission Error",
        className: "bg-amber-50 text-amber-800 border-amber-200 font-semibold",
      }
    case "temporarily_unavailable":
      return {
        label: integration?.statusLabel || "Temporarily Unavailable",
        className: "bg-amber-50 text-amber-800 border-amber-200",
      }
    case "configuration_missing":
      return {
        label: integration?.statusLabel || "Configuration Missing",
        className: "bg-gray-100 text-gray-700 border-gray-300",
      }
    default:
      return {
        label: integration?.statusLabel || "Disconnected",
        className: "bg-gray-50 text-gray-600 border-gray-200",
      }
  }
}

function formatVerifiedTimestamp(iso?: string | null, fallback = "Never verified"): string {
  if (!iso) return fallback
  try {
    return `${new Date(iso).toLocaleString("en-PK", {
      timeZone: "Asia/Karachi",
      dateStyle: "medium",
      timeStyle: "short",
    })} PKT`
  } catch {
    return iso
  }
}

function getConnectionHealthLabel(integration?: IntegrationStatus): string {
  const state = integration?.connectionState
  switch (state) {
    case "connected":
      return "Healthy — Auto-refresh active"
    case "refreshing":
      return "Refreshing access token"
    case "reconnection_required":
      return "Action required — Reconnect Google account"
    case "permission_error":
      return "Property permission error — Check Google access"
    case "temporarily_unavailable":
      return "Temporary Google API issue — Saved token preserved"
    case "configuration_missing":
      return "Missing Google OAuth client credentials"
    default:
      return "Not connected yet"
  }
}

interface IntegrationsSettingsPanelProps {
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
  onOverviewRefresh: () => Promise<void>
}

export default function IntegrationsSettingsPanel({
  onSuccess,
  onError,
  onOverviewRefresh,
}: IntegrationsSettingsPanelProps) {
  const [loading, setLoading] = useState(true)
  const [integrations, setIntegrations] = useState<IntegrationStatus[]>([])
  const [callbackUrl, setCallbackUrl] = useState("")
  const [gscSiteUrl, setGscSiteUrl] = useState("https://revivefurniture.pk/")
  const [ga4PropertyId, setGa4PropertyId] = useState("")

  const [models, setModels] = useState<GeminiModelOption[]>([])
  const [modelHealth, setModelHealth] = useState<GeminiModelHealthRecord[]>([])
  const [modelNote, setModelNote] = useState("")
  const [settings, setSettings] = useState<SeoSettings | null>(null)
  const [allCategories, setAllCategories] = useState<CategoryNode[]>([])
  const [includedIds, setIncludedIds] = useState<string[]>([])

  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [copiedCallback, setCopiedCallback] = useState(false)

  const loadAll = async () => {
    setLoading(true)
    try {
      const [intRes, setRes] = await Promise.all([
        fetch("/api/admin/seo/integrations", { credentials: "include" }),
        fetch("/api/admin/seo/settings", { credentials: "include" }),
      ])
      const intJson = await intRes.json()
      const setJson = await setRes.json()

      if (intRes.ok && intJson.success) {
        const list: IntegrationStatus[] = intJson.data.integrations || []
        setIntegrations(list)
        setCallbackUrl(intJson.data.callbackUrl || "")
        const gsc = list.find((i) => i.provider === "gsc")
        const ga4 = list.find((i) => i.provider === "ga4")
        if (gsc?.siteUrl) setGscSiteUrl(gsc.siteUrl)
        if (ga4?.propertyId) setGa4PropertyId(ga4.propertyId)
      }

      if (setRes.ok && setJson.success) {
        setSettings(setJson.data.settings)
        setModels(setJson.data.gemini?.models || [])
        setModelHealth(setJson.data.gemini?.modelHealth || [])
        setModelNote(setJson.data.gemini?.verificationNote || "")
        setAllCategories(setJson.data.categories?.all || [])
        setIncludedIds(setJson.data.categories?.includedIds || [])
      }
    } catch {
      onError("Failed to load integration & configuration settings.")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadAll()

    const handleOAuthMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return
      const payload = event.data
      if (payload?.type === "SEO_OAUTH_SUCCESS") {
        onSuccess(payload.message || "Google integration connected successfully.")
        await loadAll()
        await onOverviewRefresh()
      } else if (payload?.type === "SEO_OAUTH_ERROR") {
        onError(payload.message || "Google OAuth authorization failed.")
      }
    }

    window.addEventListener("message", handleOAuthMessage)
    return () => window.removeEventListener("message", handleOAuthMessage)
  }, [])

  const runIntegrationAction = async (
    actionKey: string,
    body: Record<string, unknown>,
  ) => {
    setBusyKey(actionKey)
    try {
      const res = await fetch("/api/admin/seo/integrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      })
      const json = await res.json()
      if (json.data?.integrations) {
        setIntegrations(json.data.integrations)
      }
      if (json.data?.models) {
        setModels(json.data.models)
        setModelNote(json.data.verificationNote || "")
      }
      if (!res.ok || !json.success) {
        onError(json.error || json.message || "Action failed.")
        await onOverviewRefresh()
        return
      }
      onSuccess(json.message || "Completed.")
      await onOverviewRefresh()
    } catch {
      onError("Network error communicating with integrations endpoint.")
    } finally {
      setBusyKey(null)
    }
  }

  const startOAuthPopup = async (provider: "gsc" | "ga4", options?: { forceConsent?: boolean }) => {
    setBusyKey(`oauth_${provider}`)
    try {
      const qs = options?.forceConsent ? `&forceConsent=1` : ""
      const res = await fetch(`/api/admin/seo/oauth/url?provider=${provider}${qs}`, { credentials: "include" })
      const json = await res.json()
      if (!res.ok || !json.success || !json.data?.url) {
        onError(json.error || `Unable to start ${provider.toUpperCase()} OAuth flow.`)
        return
      }
      const popup = window.open(
        json.data.url,
        `revive_seo_oauth_${provider}`,
        "width=540,height=660,menubar=no,toolbar=no,status=no",
      )
      if (!popup) {
        onError("Popup was blocked by the browser. Please allow popups for this admin domain and retry.")
      }
    } catch {
      onError("Failed to initiate Google OAuth popup.")
    } finally {
      setBusyKey(null)
    }
  }

  const saveSeoSettings = async () => {
    if (!settings) return
    setBusyKey("save_settings")
    try {
      const res = await fetch("/api/admin/seo/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          geminiModel: settings.geminiModel,
          targetCategoryIds: settings.targetCategoryIds,
          targetCategorySlugs: settings.targetCategorySlugs,
          excludedCategorySlugs: settings.excludedCategorySlugs,
          reoptimizeAfterDays: Number(settings.reoptimizeAfterDays),
          researchCacheHours: Number(settings.researchCacheHours),
          brandVoiceNotes: settings.brandVoiceNotes,
          includeBrandInTitle: settings.includeBrandInTitle,
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        onError(json.error || "Failed to save SEO settings.")
        return
      }
      setSettings(json.data.settings)
      setIncludedIds(json.data.categories?.includedIds || [])
      onSuccess("SEO settings saved successfully.")
      await onOverviewRefresh()
    } catch {
      onError("Network error saving SEO settings.")
    } finally {
      setBusyKey(null)
    }
  }

  const toggleTargetCategory = (catId: string, checked: boolean) => {
    if (!settings) return
    const current = new Set(settings.targetCategoryIds)
    if (checked) {
      current.add(catId)
    } else {
      current.delete(catId)
    }
    setSettings({ ...settings, targetCategoryIds: Array.from(current) })
  }

  const copyCallback = async () => {
    try {
      await navigator.clipboard.writeText(callbackUrl)
      setCopiedCallback(true)
      setTimeout(() => setCopiedCallback(false), 1500)
    } catch {
      onError("Unable to copy callback URL.")
    }
  }

  if (loading) {
    return (
      <div className="py-12 flex items-center justify-center gap-2 text-sm text-gray-500">
        <Loader2 className="w-4 h-4 animate-spin text-[#C53D39]" />
        Loading integrations and configuration...
      </div>
    )
  }

  const gsc = integrations.find((i) => i.provider === "gsc")
  const ga4 = integrations.find((i) => i.provider === "ga4")
  const gemini = integrations.find((i) => i.provider === "gemini")
  const gscBadge = getConnectionBadgeMeta(gsc)
  const ga4Badge = getConnectionBadgeMeta(ga4)

  const freeTierModels = models.filter((m) => m.tier === "free_tier" || (!m.tier && m.freeTierEligible))
  const restrictedModels = models.filter((m) => m.tier === "restricted")
  const paidModels = models.filter((m) => m.tier === "paid_only" || (!m.tier && !m.freeTierEligible))
  const selectedModelMeta = models.find((m) => m.id === settings?.geminiModel)

  return (
    <div className="space-y-6">
      {/* OAuth Callback URI Reference & Encryption Readiness */}
      {callbackUrl && (
        <Alert className="bg-blue-50/70 border-blue-200 text-blue-950">
          <KeyRound className="h-4 w-4 text-blue-700" />
          <AlertTitle className="text-xs font-semibold">
            One-Time Automatic Google OAuth (No Manual Refresh Tokens Required)
          </AlertTitle>
          <AlertDescription className="text-xs flex flex-wrap items-center justify-between gap-2 mt-1">
            <span>
              Connect once and refresh tokens are encrypted and saved automatically in Neon PostgreSQL for seamless auto-renewal across deployments. Register this redirect URI in Google Cloud Console:{" "}
              <code className="bg-white px-1.5 py-0.5 rounded border border-blue-200 font-mono text-[11px]">
                {callbackUrl}
              </code>
            </span>
            <Button variant="outline" size="sm" onClick={copyCallback} className="h-7 text-xs bg-white">
              <Copy className="w-3 h-3 mr-1" />
              {copiedCallback ? "Copied" : "Copy URI"}
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {(gsc?.encryptionKeyReady === false || ga4?.encryptionKeyReady === false) && (
        <Alert className="bg-amber-50 border-amber-300 text-amber-950">
          <KeyRound className="h-4 w-4 text-amber-700" />
          <AlertTitle className="text-xs font-semibold">Persistent Encryption Key Recommended</AlertTitle>
          <AlertDescription className="text-xs mt-1">
            Set <code className="bg-white px-1 py-0.5 rounded border border-amber-200 font-mono">OAUTH_ENCRYPTION_KEY</code> in your Vercel Environment Variables so encrypted refresh tokens remain readable after deployments and restarts.
          </AlertDescription>
        </Alert>
      )}

      {/* Section 6 & 7: GSC + GA4 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Google Search Console */}
        <Card className="border-gray-200 shadow-sm">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base font-montserrat flex items-center gap-2">
                <Plug className="w-4 h-4 text-[#C53D39]" />
                Google Search Console
              </CardTitle>
              <Badge variant="outline" className={gscBadge.className}>
                {gscBadge.label}
              </Badge>
            </div>
            <CardDescription className="text-xs">
              Reads real clicks, impressions, CTR, average position, and page queries via <code className="bg-gray-100 px-1 rounded">webmasters.readonly</code>.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="gsc-site-url" className="text-xs">
                Verified Search Console Property URL
              </Label>
              <div className="flex gap-2">
                <Input
                  id="gsc-site-url"
                  value={gscSiteUrl}
                  onChange={(e) => setGscSiteUrl(e.target.value)}
                  placeholder="https://revivefurniture.pk/ or sc-domain:revivefurniture.pk"
                  className="text-xs"
                />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busyKey !== null}
                  onClick={() => runIntegrationAction("save_gsc", { action: "update_config", provider: "gsc", siteUrl: gscSiteUrl })}
                >
                  Save
                </Button>
              </div>
            </div>

            <div className="text-xs text-gray-600 space-y-1.5 bg-gray-50 border border-gray-200 rounded-md p-3">
              <p>
                <strong>Connection Health:</strong>{" "}
                <span
                  className={
                    gsc?.connected
                      ? "text-emerald-700 font-medium"
                      : gsc?.requiresReconnect
                        ? "text-red-700 font-medium"
                        : "text-gray-700"
                  }
                >
                  {getConnectionHealthLabel(gsc)}
                </span>
              </p>
              <p>
                <strong>Client Credentials:</strong>{" "}
                {gsc?.envReady?.clientId && gsc?.envReady?.clientSecret ? (
                  <span className="text-emerald-700 font-medium">Configured in server env</span>
                ) : (
                  <span className="text-amber-700">Set GOOGLE_SEARCH_CONSOLE_CLIENT_ID &amp; SECRET (or shared GOOGLE_OAUTH_CLIENT_ID &amp; SECRET)</span>
                )}
              </p>
              <p>
                <strong>Token Encryption:</strong>{" "}
                {gsc?.encryptionKeyReady !== false ? (
                  <span className="text-emerald-700 font-medium">Ready (server-side AES-256-GCM)</span>
                ) : (
                  <span className="text-amber-700 font-medium">Missing OAUTH_ENCRYPTION_KEY</span>
                )}
              </p>
              <p>
                <strong>Granted Scopes:</strong>{" "}
                {(gsc?.scopes?.length ? gsc.scopes : ["webmasters.readonly"]).map((scope) => (
                  <code key={scope} className="bg-white px-1 py-0.5 mr-1 rounded border border-gray-200 text-[10px]">
                    {scope.replace("https://www.googleapis.com/auth/", "")}
                  </code>
                ))}
              </p>
              <p>
                <strong>Refresh Token:</strong>{" "}
                {gsc?.refreshTokenStored ? (
                  gsc.requiresReconnect ? (
                    <span className="text-red-700 font-medium">Stored (Expired / Revoked)</span>
                  ) : (
                    <span className="text-emerald-700 font-medium">Stored encrypted in database</span>
                  )
                ) : (
                  <span className="text-gray-500">Will be saved automatically on Connect</span>
                )}
              </p>
              <p>
                <strong>Last Successful Refresh:</strong>{" "}
                {formatVerifiedTimestamp(gsc?.lastRefreshAt, "Not refreshed yet")}
              </p>
              <p>
                <strong>Last Verified:</strong>{" "}
                {formatVerifiedTimestamp(gsc?.lastApiSuccessAt || gsc?.lastVerifiedAt || gsc?.lastCheckedAt)}
              </p>
              {gsc?.accountEmail && (
                <p>
                  <strong>Account:</strong> {gsc.accountEmail}
                </p>
              )}
              {gsc?.lastError && (
                <p className="text-red-600 leading-snug">
                  <strong>Last Error:</strong> {gsc.lastError}
                </p>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              {(!gsc?.connected || gsc?.requiresReconnect) && (
                <Button
                  size="sm"
                  onClick={() => startOAuthPopup("gsc", { forceConsent: Boolean(gsc?.requiresReconnect) })}
                  disabled={busyKey !== null || !gsc?.configured}
                  className="bg-[#C53D39] hover:bg-[#b0322e] text-white"
                >
                  <ExternalLink className="w-3.5 h-3.5 mr-1.5" />
                  {gsc?.requiresReconnect ? "Reconnect Google Account" : "Connect Google Search Console"}
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                disabled={busyKey !== null}
                onClick={() => runIntegrationAction("test_gsc", { action: "test_gsc" })}
              >
                {busyKey === "test_gsc" ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : null}
                Test Connection
              </Button>
              {gsc?.connected && !gsc?.requiresReconnect && gsc?.configured && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busyKey !== null}
                  onClick={() => startOAuthPopup("gsc", { forceConsent: true })}
                >
                  Switch Account
                </Button>
              )}
              {(gsc?.source === "oauth_db" || gsc?.refreshTokenStored) && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busyKey !== null}
                  onClick={() => runIntegrationAction("disc_gsc", { action: "disconnect", provider: "gsc" })}
                  className="text-red-600 border-red-200"
                >
                  <Unplug className="w-3.5 h-3.5 mr-1" />
                  Disconnect
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Google Analytics 4 */}
        <Card className="border-gray-200 shadow-sm">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base font-montserrat flex items-center gap-2">
                <Plug className="w-4 h-4 text-[#C53D39]" />
                Google Analytics 4 (GA4)
              </CardTitle>
              <Badge variant="outline" className={ga4Badge.className}>
                {ga4Badge.label}
              </Badge>
            </div>
            <CardDescription className="text-xs">
              Supplementary organic landing page sessions, engagement rate, and conversions via <code className="bg-gray-100 px-1 rounded">analytics.readonly</code>.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="ga4-prop-id" className="text-xs">
                Numeric GA4 Property ID
              </Label>
              <div className="flex gap-2">
                <Input
                  id="ga4-prop-id"
                  value={ga4PropertyId}
                  onChange={(e) => setGa4PropertyId(e.target.value)}
                  placeholder="e.g. 412345678"
                  className="text-xs tabular-nums"
                />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busyKey !== null}
                  onClick={() => runIntegrationAction("save_ga4", { action: "update_config", provider: "ga4", propertyId: ga4PropertyId })}
                >
                  Save
                </Button>
              </div>
            </div>

            <div className="text-xs text-gray-600 space-y-1.5 bg-gray-50 border border-gray-200 rounded-md p-3">
              <p>
                <strong>Connection Health:</strong>{" "}
                <span
                  className={
                    ga4?.connected
                      ? "text-emerald-700 font-medium"
                      : ga4?.requiresReconnect
                        ? "text-red-700 font-medium"
                        : "text-gray-700"
                  }
                >
                  {getConnectionHealthLabel(ga4)}
                </span>
              </p>
              <p>
                <strong>Client Credentials:</strong>{" "}
                {ga4?.envReady?.clientId && ga4?.envReady?.clientSecret ? (
                  <span className="text-emerald-700 font-medium">Configured in server env</span>
                ) : (
                  <span className="text-amber-700">Set GOOGLE_ANALYTICS_CLIENT_ID &amp; SECRET (or shared GOOGLE_OAUTH_CLIENT_ID &amp; SECRET)</span>
                )}
              </p>
              <p>
                <strong>Token Encryption:</strong>{" "}
                {ga4?.encryptionKeyReady !== false ? (
                  <span className="text-emerald-700 font-medium">Ready (server-side AES-256-GCM)</span>
                ) : (
                  <span className="text-amber-700 font-medium">Missing OAUTH_ENCRYPTION_KEY</span>
                )}
              </p>
              <p>
                <strong>Granted Scopes:</strong>{" "}
                {(ga4?.scopes?.length ? ga4.scopes : ["analytics.readonly"]).map((scope) => (
                  <code key={scope} className="bg-white px-1 py-0.5 mr-1 rounded border border-gray-200 text-[10px]">
                    {scope.replace("https://www.googleapis.com/auth/", "")}
                  </code>
                ))}
              </p>
              <p>
                <strong>Refresh Token:</strong>{" "}
                {ga4?.refreshTokenStored ? (
                  ga4.requiresReconnect ? (
                    <span className="text-red-700 font-medium">Stored (Expired / Revoked)</span>
                  ) : (
                    <span className="text-emerald-700 font-medium">Stored encrypted in database</span>
                  )
                ) : (
                  <span className="text-gray-500">Will be saved automatically on Connect</span>
                )}
              </p>
              <p>
                <strong>Last Successful Refresh:</strong>{" "}
                {formatVerifiedTimestamp(ga4?.lastRefreshAt, "Not refreshed yet")}
              </p>
              <p>
                <strong>Last Verified:</strong>{" "}
                {formatVerifiedTimestamp(ga4?.lastApiSuccessAt || ga4?.lastVerifiedAt || ga4?.lastCheckedAt)}
              </p>
              {ga4?.accountEmail && (
                <p>
                  <strong>Account:</strong> {ga4.accountEmail}
                </p>
              )}
              {ga4?.lastError && (
                <p className="text-red-600 leading-snug">
                  <strong>Last Error:</strong> {ga4.lastError}
                </p>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              {(!ga4?.connected || ga4?.requiresReconnect) && (
                <Button
                  size="sm"
                  onClick={() => startOAuthPopup("ga4", { forceConsent: Boolean(ga4?.requiresReconnect) })}
                  disabled={busyKey !== null || !ga4?.configured}
                  className="bg-[#C53D39] hover:bg-[#b0322e] text-white"
                >
                  <ExternalLink className="w-3.5 h-3.5 mr-1.5" />
                  {ga4?.requiresReconnect ? "Reconnect Google Account" : "Connect Google Analytics 4"}
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                disabled={busyKey !== null}
                onClick={() => runIntegrationAction("test_ga4", { action: "test_ga4" })}
              >
                {busyKey === "test_ga4" ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : null}
                Test Connection
              </Button>
              {ga4?.connected && !ga4?.requiresReconnect && ga4?.configured && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busyKey !== null}
                  onClick={() => startOAuthPopup("ga4", { forceConsent: true })}
                >
                  Switch Account
                </Button>
              )}
              {(ga4?.source === "oauth_db" || ga4?.refreshTokenStored) && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busyKey !== null}
                  onClick={() => runIntegrationAction("disc_ga4", { action: "disconnect", provider: "ga4" })}
                  className="text-red-600 border-red-200"
                >
                  <Unplug className="w-3.5 h-3.5 mr-1" />
                  Disconnect
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Section 8: Gemini API Settings (Server-managed secret, free-tier model selector) */}
      <Card className="border-gray-200 shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base font-montserrat flex items-center gap-2">
                <Settings2 className="w-4 h-4 text-[#C53D39]" />
                Gemini API Settings (Free-Tier Ready)
              </CardTitle>
              <CardDescription className="text-xs">
                API key is managed securely on the server via <code className="bg-gray-100 px-1 rounded">GEMINI_API_KEY</code> and never exposed or accepted in browser forms.
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              {gemini?.connected ? (
                <Badge className="bg-emerald-50 text-emerald-800 border-emerald-200" variant="outline">
                  <CheckCircle2 className="w-3.5 h-3.5 mr-1 text-emerald-600" />
                  Server Key Configured
                </Badge>
              ) : (
                <Badge className="bg-red-50 text-red-700 border-red-200" variant="outline">
                  <XCircle className="w-3.5 h-3.5 mr-1 text-red-600" />
                  GEMINI_API_KEY Missing
                </Badge>
              )}
              <Button
                variant="outline"
                size="sm"
                disabled={busyKey !== null}
                onClick={() => runIntegrationAction("refresh_gemini_models", { action: "refresh_gemini_models" })}
              >
                {busyKey === "refresh_gemini_models" ? (
                  <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
                )}
                Refresh Models
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={busyKey !== null}
                onClick={() => runIntegrationAction("test_gemini", { action: "test_gemini" })}
              >
                {busyKey === "test_gemini" ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : null}
                Test Gemini API
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {settings && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
              <div className="space-y-1.5">
                <Label className="text-xs">Active Gemini Model</Label>
                <Select
                  value={settings.geminiModel}
                  onValueChange={(val) => setSettings({ ...settings, geminiModel: val })}
                >
                  <SelectTrigger className="bg-white">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="max-h-80">
                    {freeTierModels.length > 0 && (
                      <SelectGroup>
                        <SelectLabel className="text-[11px] font-semibold text-emerald-700">
                          Free-Tier Eligible ({freeTierModels.length})
                        </SelectLabel>
                        {freeTierModels.map((m) => (
                          <SelectItem key={m.id} value={m.id}>
                            <span className="flex items-center gap-2">
                              <span>{m.displayName}</span>
                              {m.recommended && (
                                <span className="text-[10px] font-semibold text-emerald-700">(Recommended)</span>
                              )}
                            </span>
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    )}
                    {restrictedModels.length > 0 && (
                      <SelectGroup>
                        <SelectLabel className="text-[11px] font-semibold text-amber-700">
                          Restricted / Legacy ({restrictedModels.length})
                        </SelectLabel>
                        {restrictedModels.map((m) => (
                          <SelectItem key={m.id} value={m.id} disabled>
                            {m.displayName} — Restricted
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    )}
                    {paidModels.length > 0 && (
                      <SelectGroup>
                        <SelectLabel className="text-[11px] font-semibold text-gray-500">
                          Paid-Tier Only ({paidModels.length})
                        </SelectLabel>
                        {paidModels.map((m) => (
                          <SelectItem key={m.id} value={m.id} disabled>
                            {m.displayName} — Paid Billing Required
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    )}
                  </SelectContent>
                </Select>
                <p className="text-[11px] text-gray-500">{modelNote}</p>
              </div>
              <div className="text-xs text-gray-600 bg-gray-50 border border-gray-200 rounded-md p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold text-gray-800">Selected Model Details</p>
                  <Badge
                    variant="outline"
                    className={
                      selectedModelMeta?.tier === "paid_only"
                        ? "bg-gray-100 text-gray-700 border-gray-300 text-[10px]"
                        : selectedModelMeta?.tier === "restricted"
                          ? "bg-amber-50 text-amber-800 border-amber-200 text-[10px]"
                          : "bg-emerald-50 text-emerald-800 border-emerald-200 text-[10px]"
                    }
                  >
                    {selectedModelMeta?.tier === "paid_only"
                      ? "Paid Only"
                      : selectedModelMeta?.tier === "restricted"
                        ? "Restricted"
                        : "Free-Tier Eligible"}
                  </Badge>
                </div>
                <p>{selectedModelMeta?.note || "Free-tier eligible structured JSON generation."}</p>
                {(selectedModelMeta?.inputTokenLimit || selectedModelMeta?.outputTokenLimit) && (
                  <p className="text-[11px] text-gray-500 tabular-nums">
                    Limits: {selectedModelMeta?.inputTokenLimit?.toLocaleString() || "—"} input /{" "}
                    {selectedModelMeta?.outputTokenLimit?.toLocaleString() || "—"} output tokens
                  </p>
                )}
                <p className="text-[11px] text-gray-500 pt-1 border-t border-gray-200">
                  Automatic retry (exponential backoff + jitter) and free-tier-only fallback protect SEO generation if the primary model reports 503/429/500 errors.
                </p>
              </div>
            </div>
          )}

          {modelHealth.length > 0 && (
            <div className="pt-3 border-t border-gray-100 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-gray-800">Recorded Model Health &amp; Circuit Breaker</p>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 text-[11px]"
                  disabled={busyKey !== null}
                  onClick={async () => {
                    setBusyKey("reset_cooldown")
                    try {
                      const res = await fetch("/api/admin/seo/models/health", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        credentials: "include",
                        body: JSON.stringify({ action: "reset_cooldown" }),
                      })
                      const json = await res.json()
                      if (res.ok && json.success) {
                        setModelHealth(json.data?.models || [])
                        onSuccess("All Gemini model cooldowns cleared.")
                      } else {
                        onError(json.error || "Failed to clear cooldowns.")
                      }
                    } finally {
                      setBusyKey(null)
                    }
                  }}
                >
                  {busyKey === "reset_cooldown" ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : null}
                  Reset Cooldowns
                </Button>
              </div>
              <div className="overflow-x-auto border border-gray-200 rounded-md">
                <table className="w-full text-[11px] text-left">
                  <thead className="bg-gray-50 text-gray-600 border-b border-gray-200">
                    <tr>
                      <th className="px-2.5 py-1.5 font-medium">Model</th>
                      <th className="px-2.5 py-1.5 font-medium">Tier</th>
                      <th className="px-2.5 py-1.5 font-medium">Success Rate</th>
                      <th className="px-2.5 py-1.5 font-medium">Avg Latency</th>
                      <th className="px-2.5 py-1.5 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 bg-white">
                    {modelHealth.map((h) => (
                      <tr key={h.model}>
                        <td className="px-2.5 py-1.5 font-mono text-gray-800">{h.model}</td>
                        <td className="px-2.5 py-1.5 capitalize text-gray-600">{h.tier}</td>
                        <td className="px-2.5 py-1.5 tabular-nums text-gray-700">
                          {h.successRate !== null ? `${h.successRate}% (${h.successCount}/${h.successCount + h.failureCount})` : "—"}
                        </td>
                        <td className="px-2.5 py-1.5 tabular-nums text-gray-700">
                          {h.avgLatencyMs ? `${(h.avgLatencyMs / 1000).toFixed(1)}s` : "—"}
                        </td>
                        <td className="px-2.5 py-1.5">
                          {h.isCoolingDown ? (
                            <span className="text-amber-700 font-medium">
                              Cooling down ({h.lastErrorCode || "retry"})
                            </span>
                          ) : (
                            <span className="text-emerald-700 font-medium">Healthy</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Section 9: SEO Configuration */}
      {settings && (
        <Card className="border-gray-200 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-montserrat flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-[#C53D39]" />
              SEO Scope &amp; Editorial Configuration
            </CardTitle>
            <CardDescription className="text-xs">
              Configure target categories (default: Office Furniture &amp; all subcategories), cooldown windows, and editorial tone.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="reopt-days" className="text-xs">
                  Re-optimization Cooldown (Days)
                </Label>
                <Input
                  id="reopt-days"
                  type="number"
                  min={1}
                  max={365}
                  value={settings.reoptimizeAfterDays}
                  onChange={(e) =>
                    setSettings({ ...settings, reoptimizeAfterDays: Number.parseInt(e.target.value || "90", 10) })
                  }
                  className="tabular-nums"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cache-hours" className="text-xs">
                  Research Cache Duration (Hours)
                </Label>
                <Input
                  id="cache-hours"
                  type="number"
                  min={1}
                  max={168}
                  value={settings.researchCacheHours}
                  onChange={(e) =>
                    setSettings({ ...settings, researchCacheHours: Number.parseInt(e.target.value || "24", 10) })
                  }
                  className="tabular-nums"
                />
              </div>

              <div className="flex items-center justify-between border border-gray-200 rounded-md px-3 py-2 mt-5">
                <div>
                  <Label htmlFor="brand-title-switch" className="text-xs font-medium">
                    Include Brand in SEO Title
                  </Label>
                  <p className="text-[11px] text-gray-500">Appends Revive Furniture when natural</p>
                </div>
                <Switch
                  id="brand-title-switch"
                  checked={settings.includeBrandInTitle}
                  onCheckedChange={(checked) => setSettings({ ...settings, includeBrandInTitle: checked })}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-xs">
                Root Category Filter (Leave empty to auto-detect Office Furniture tree dynamically · Currently active IDs:{" "}
                {includedIds.length})
              </Label>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 border border-gray-200 rounded-md p-3 bg-gray-50/50">
                {allCategories.map((cat) => {
                  const checked = settings.targetCategoryIds.includes(cat.id)
                  const isCurrentlyIncluded = includedIds.includes(cat.id)
                  return (
                    <label
                      key={cat.id}
                      className="flex items-center gap-2 text-xs text-gray-800 cursor-pointer py-1"
                    >
                      <Checkbox
                        checked={checked}
                        onCheckedChange={(val) => toggleTargetCategory(cat.id, Boolean(val))}
                      />
                      <span className={isCurrentlyIncluded ? "font-semibold text-[#C53D39]" : ""}>
                        {cat.name}
                      </span>
                    </label>
                  )
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="brand-voice" className="text-xs">
                Brand Voice &amp; Accuracy Notes
              </Label>
              <Textarea
                id="brand-voice"
                rows={3}
                value={settings.brandVoiceNotes}
                onChange={(e) => setSettings({ ...settings, brandVoiceNotes: e.target.value })}
              />
            </div>

            <div className="flex justify-end">
              <Button
                onClick={saveSeoSettings}
                disabled={busyKey !== null}
                className="bg-[#C53D39] hover:bg-[#b0322e] text-white"
              >
                {busyKey === "save_settings" ? (
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                ) : (
                  <Save className="w-4 h-4 mr-2" />
                )}
                Save SEO Configuration
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

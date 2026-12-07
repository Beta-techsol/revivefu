export type DailyRunStatus = "processing" | "awaiting_approval" | "approved" | "rejected" | "failed"

export interface SeoSettings {
  geminiModel: string
  targetCategorySlugs: string[]
  targetCategoryIds: string[]
  excludedCategorySlugs: string[]
  reoptimizeAfterDays: number
  researchCacheHours: number
  brandVoiceNotes: string
  includeBrandInTitle: boolean
  updatedBy?: string | null
  updatedAt?: string | null
}

export interface IntegrationStatus {
  provider: "gsc" | "ga4" | "gemini"
  connected: boolean
  configured: boolean
  source: "oauth_db" | "env" | "not_configured"
  accountEmail?: string | null
  siteUrl?: string | null
  propertyId?: string | null
  model?: string | null
  scopes?: string[]
  lastVerifiedAt?: string | null
  lastError?: string | null
  envReady?: {
    clientId: boolean
    clientSecret: boolean
    refreshToken: boolean
    targetConfigured: boolean
  }
}

export interface SeoScoreCategory {
  key: string
  label: string
  score: number
  maxScore: number
  issues: string[]
  recommendations: string[]
}

export interface SeoQualityScore {
  total: number
  maxScore: number
  disclaimer: string
  categories: SeoScoreCategory[]
  allIssues: string[]
  recommendations: string[]
}

export interface GscQueryRow {
  query: string
  clicks: number
  impressions: number
  ctr: number
  position: number
}

export interface GscPageMetrics {
  available: boolean
  insufficientData: boolean
  reason?: string
  siteUrl?: string
  dateRange?: { startDate: string; endDate: string }
  pageMetrics: {
    clicks: number
    impressions: number
    ctr: number
    position: number | null
  }
  topQueries: GscQueryRow[]
  siteOfficeQueries: GscQueryRow[]
}

export interface Ga4ProductMetrics {
  available: boolean
  insufficientData: boolean
  reason?: string
  propertyId?: string
  dateRange?: { startDate: string; endDate: string }
  organicSessions: number
  organicUsers: number
  engagementRate: number | null
  conversions: number
  pageViews: number
}

export interface KeywordResearchData {
  productId: string
  focusKeyword: string
  secondaryKeywords: string[]
  longTailKeywords: string[]
  semanticKeywords: string[]
  searchIntent: string
  entities: string[]
  userQuestions: string[]
  intentGaps: string[]
  gscData: GscPageMetrics
  ga4Data: Ga4ProductMetrics
  autocompleteSuggestions: string[]
  dataSources: string[]
  insufficientGscData: boolean
  cachedAt: string
  expiresAt: string
}

export interface SeoFaqItem {
  question: string
  answer: string
}

export interface SeoInternalLinkSuggestion {
  targetType: "category" | "product" | "blog"
  targetId: string
  targetTitle: string
  targetUrl: string
  anchorText: string
  relevanceReason: string
}

export interface SeoImageAltText {
  imageUrl: string
  altText: string
}

export interface GeneratedSeoPayload {
  seoTitle: string
  metaDescription: string
  focusKeyword: string
  secondaryKeywords: string[]
  longTailKeywords: string[]
  semanticKeywords: string[]
  searchIntent: string
  entities: string[]
  userQuestions: string[]
  intentGaps: string[]
  shortDescription: string
  descriptionHtml: string
  shouldRewriteDescription: boolean
  descriptionRewriteReason: string
  imageAltTexts: SeoImageAltText[]
  faqs: SeoFaqItem[]
  internalLinks: SeoInternalLinkSuggestion[]
  editorialNotes: string
}

export interface ProductSeoSnapshot {
  productId: string
  slug: string
  name: string
  sku: string
  price: number
  comparePrice: number | null
  categoryId: string | null
  categoryName: string | null
  categorySlug: string | null
  allCategories: Array<{ id: string; name: string; slug: string }>
  roomType: string | null
  brand: string | null
  material: string | null
  color: string | null
  dimensions: unknown
  stockQuantity: number
  continueSelling: boolean
  images: string[]
  tags: string[]
  averageRating: number
  reviewCount: number
  productUrl: string
  seoTitle: string
  metaDescription: string
  focusKeyword: string
  secondaryKeywords: string[]
  longTailKeywords: string[]
  shortDescription: string
  description: string
  imageAltTexts: SeoImageAltText[]
  faqs: SeoFaqItem[]
  internalLinks: SeoInternalLinkSuggestion[]
}

export interface TechnicalCheckItem {
  key: string
  label: string
  status: "pass" | "warning" | "fail"
  detail: string
  recommendation?: string
}

export interface TechnicalAuditResult {
  productId: string
  productName: string
  slug: string
  productUrl: string
  score: number
  checks: TechnicalCheckItem[]
  productJsonLd: Record<string, unknown>
  breadcrumbJsonLd: Record<string, unknown>
  jsonLdValidation: {
    valid: boolean
    errors: string[]
    warnings: string[]
  }
}

export type SeoStageKey =
  | "initializing"
  | "selecting_product"
  | "analyzing_product"
  | "fetching_research"
  | "gemini_processing"
  | "preparing_preview"
  | "finalizing_draft"

export type SeoStageStatus = "pending" | "in_progress" | "completed" | "failed" | "skipped"

export interface SeoStageRecord {
  key: SeoStageKey
  stepNumber: number
  label: string
  status: SeoStageStatus
  message: string
  substeps: string[]
  startedAt: string | null
  completedAt: string | null
  durationMs: number | null
}

export interface RunTelemetry {
  geminiCalled: boolean
  geminiModel: string
  geminiStatus:
    | "not_called"
    | "preparing"
    | "waiting_response"
    | "validating"
    | "succeeded"
    | "quota_exceeded"
    | "auth_error"
    | "invalid_json"
    | "validation_failed"
    | "timeout"
    | "failed"
  gscStatus: "not_checked" | "checking" | "live" | "cached" | "unavailable" | "error"
  ga4Status: "not_checked" | "checking" | "live" | "cached" | "skipped" | "error"
  autocompleteRequestsMade: number
  autocompleteSuggestionsCount: number
  internalLinkCandidatesCount: number
  failedBeforeGemini: boolean | null
  totalDurationMs: number | null
}

export interface RunProgressState {
  runId: string | null
  overallStatus: DailyRunStatus
  currentStage: SeoStageKey
  startedAt: string
  updatedAt: string
  completedAt: string | null
  failedStage: SeoStageKey | null
  errorCode: string | null
  errorMessage: string | null
  safeToRetry: boolean
  stages: SeoStageRecord[]
  telemetry: RunTelemetry
}

export interface DailyRunRecord {
  id: string
  runDate: string
  productId: string
  status: DailyRunStatus
  currentStage?: SeoStageKey | null
  progressState?: RunProgressState | null
  selectionReason: string | null
  aiProvider: string
  aiModel: string
  gscUsed: boolean
  ga4Used: boolean
  beforeSnapshot: ProductSeoSnapshot
  generatedPayload: GeneratedSeoPayload | null
  scoreBefore: number
  scoreAfter: number
  scoreBeforeBreakdown?: SeoQualityScore | null
  scoreAfterBreakdown?: SeoQualityScore | null
  technicalAudit?: TechnicalAuditResult | null
  research?: KeywordResearchData | null
  errorMessage: string | null
  initiatedBy: string | null
  approvedBy: string | null
  startedAt: string
  completedAt: string | null
  approvedAt: string | null
}

export interface OptimizationHistoryRecord {
  id: string
  productId: string
  productName?: string
  productSlug?: string
  runId: string | null
  previousFields: Partial<ProductSeoSnapshot>
  newFields: Partial<ProductSeoSnapshot>
  generatedKeywords: {
    focusKeyword?: string
    secondaryKeywords?: string[]
    longTailKeywords?: string[]
    semanticKeywords?: string[]
  }
  scoreBefore: number
  scoreAfter: number
  aiProvider: string
  aiModel: string
  approvalStatus: "approved" | "rejected" | "restored"
  restoredFromId: string | null
  adminId: string | null
  adminEmail: string | null
  notes: string | null
  createdAt: string
}

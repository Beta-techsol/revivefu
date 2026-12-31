export type DailyRunStatus = "processing" | "awaiting_approval" | "approved" | "rejected" | "failed"
export type SeoSource = "manual" | "ai"
export type ActivationMode = "activate_ai" | "save_ai_only"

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

export type IntegrationConnectionState =
  | "connected"
  | "refreshing"
  | "reconnection_required"
  | "configuration_missing"
  | "permission_error"
  | "temporarily_unavailable"
  | "disconnected"

export interface IntegrationStatus {
  provider: "gsc" | "ga4" | "gemini"
  connected: boolean
  configured: boolean
  connectionState?: IntegrationConnectionState
  statusLabel?: string
  requiresReconnect?: boolean
  refreshTokenStored?: boolean
  tokenExpiresAt?: string | null
  errorCode?: string | null
  lastCheckedAt?: string | null
  lastRefreshAt?: string | null
  lastApiSuccessAt?: string | null
  encryptionKeyReady?: boolean
  accountId?: string | null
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
    encryptionKey?: boolean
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
  missingAttributes?: string[]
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
  serpStatus: "available" | "unavailable"
  serpNote: string
  competitorInsights: string[]
  marketOpportunityNotes: string[]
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
  title?: string
  description?: string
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
  relatedSearchTerms: string[]
  intentGaps: string[]
  shortDescription: string
  descriptionHtml: string
  shouldRewriteDescription: boolean
  descriptionRewriteReason: string
  suggestedSlug?: string
  features?: string[]
  benefits?: string[]
  ogTitle: string
  ogDescription: string
  ogImage?: string
  twitterTitle: string
  twitterDescription: string
  twitterImage?: string
  canonicalUrl?: string
  robotsIndex: boolean
  robotsFollow: boolean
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
  seoSource: SeoSource
  seoTitle: string
  metaDescription: string
  focusKeyword: string
  secondaryKeywords: string[]
  longTailKeywords: string[]
  semanticKeywords: string[]
  searchIntent: string
  canonicalUrl: string
  ogTitle: string
  ogDescription: string
  ogImage: string
  twitterTitle: string
  twitterDescription: string
  twitterImage: string
  robotsIndex: boolean
  robotsFollow: boolean
  shortDescription: string
  description: string
  imageAltTexts: SeoImageAltText[]
  faqs: SeoFaqItem[]
  relatedSearchTerms: string[]
  internalLinks: SeoInternalLinkSuggestion[]
}

export interface CategorySeoSnapshot {
  categoryId: string
  slug: string
  name: string
  description: string
  imageUrl: string
  parentId: string | null
  isActive: boolean
  productCount: number
  sampleProducts: Array<{
    id: string
    name: string
    slug: string
    price: number
    material: string | null
    color: string | null
  }>
  categoryUrl: string
  seoSource: SeoSource
  seoTitle: string
  metaDescription: string
  focusKeyword: string
  secondaryKeywords: string[]
  longTailKeywords: string[]
  semanticKeywords: string[]
  searchIntent: string
  shortIntro: string
  seoContentHtml: string
  faqs: SeoFaqItem[]
  relatedSearchTerms: string[]
  canonicalUrl: string
  ogTitle: string
  ogDescription: string
  ogImage: string
  twitterTitle: string
  twitterDescription: string
  twitterImage: string
  robotsIndex: boolean
  robotsFollow: boolean
  internalLinks: SeoInternalLinkSuggestion[]
}

export interface CategorySeoPayload {
  seoTitle: string
  metaDescription: string
  focusKeyword: string
  secondaryKeywords: string[]
  longTailKeywords: string[]
  semanticKeywords: string[]
  searchIntent: string
  shortIntro: string
  seoContentHtml: string
  ogTitle: string
  ogDescription: string
  twitterTitle: string
  twitterDescription: string
  robotsIndex: boolean
  robotsFollow: boolean
  relatedSearchTerms: string[]
  faqs: SeoFaqItem[]
  internalLinks: SeoInternalLinkSuggestion[]
  editorialNotes: string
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
  faqJsonLd?: Record<string, unknown> | null
  collectionJsonLd?: Record<string, unknown> | null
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

export interface GeminiModelAttemptRecord {
  model: string
  attempt: number
  status: "succeeded" | "failed"
  errorCode?: string
  errorMessage?: string
  durationMs: number
  timestamp: string
}

export type SeoPreviewStatus = "pending" | "ready" | "failed"
export type SeoExecutionPhase = "auto" | "prepare" | "generate" | "preview"

export interface GeminiModelHealthRecord {
  model: string
  tier: "capable" | "lite" | "unknown"
  successCount: number
  failureCount: number
  timeoutCount: number
  rateLimitCount: number
  unavailableCount: number
  consecutiveFailures: number
  avgLatencyMs: number | null
  lastLatencyMs: number | null
  lastErrorCode: string | null
  lastErrorMessage: string | null
  cooldownUntil: string | null
  lastSuccessAt: string | null
  lastFailureAt: string | null
  updatedAt: string
  isCoolingDown: boolean
  successRate: number | null
}

export interface RunTelemetry {
  geminiCalled: boolean
  geminiModel: string
  geminiPrimaryModel?: string
  geminiAttempt?: number
  geminiMaxAttempts?: number
  geminiFallbackActivated?: boolean
  geminiFallbackReason?: string | null
  geminiTriedModels?: GeminiModelAttemptRecord[]
  geminiStatus:
    | "not_called"
    | "preparing"
    | "waiting_response"
    | "retrying"
    | "fallback_active"
    | "validating"
    | "succeeded"
    | "service_unavailable"
    | "quota_exceeded"
    | "auth_error"
    | "invalid_json"
    | "validation_failed"
    | "timeout"
    | "failed"
  gscStatus: "not_checked" | "checking" | "live" | "cached" | "unavailable" | "error"
  ga4Status: "not_checked" | "checking" | "live" | "cached" | "skipped" | "error"
  serpStatus?: "available" | "unavailable"
  autocompleteRequestsMade: number
  autocompleteSuggestionsCount: number
  internalLinkCandidatesCount: number
  failedBeforeGemini: boolean | null
  totalDurationMs: number | null
  resumedFromStage?: SeoStageKey | null
  skippedCooldownModels?: string[]
  previewAttempts?: number
}

export interface SeoErrorDetails {
  field: string
  column?: string
  table: string
  maxLength: number | null
  actualLength: number | null
  suggestedAction: string
}

export interface SeoStreamMessage {
  id: string
  timestamp: string
  role: "assistant" | "system"
  stage: SeoStageKey
  message: string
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
  errorDetails?: SeoErrorDetails | null
  safeToRetry: boolean
  stages: SeoStageRecord[]
  telemetry: RunTelemetry
  streamLog?: SeoStreamMessage[]
  partialPayload?: Partial<GeneratedSeoPayload> | null
  streamingField?: string | null
  streamCharsReceived?: number
  completedStages?: SeoStageKey[]
  previewStatus?: SeoPreviewStatus
  generatedContentPreserved?: boolean
  generatedAt?: string | null
  attemptsCount?: number
  lastCheckpointAt?: string | null
  nextActionMode?: "start" | "resume_prepare" | "resume_generate" | "retry_preview" | "review" | "completed"
  nextActionLabel?: string
}

export interface RunStageCheckpoint {
  analyzedProduct?: {
    scoreBeforeObj: SeoQualityScore
    technicalAudit: TechnicalAuditResult
  }
  researchStage?: {
    research: KeywordResearchData
    linkContext: {
      officeCategories: Array<{ id: string; name: string; slug: string }>
      relatedProducts: Array<{ id: string; name: string; slug: string; categoryName: string | null }>
      relevantBlogs: Array<{ id: string; title: string; slug: string; category: string | null }>
    }
    fromCache: boolean
    autocompleteRequestsMade: number
  }
  geminiStage?: {
    payload: GeneratedSeoPayload
    modelUsed: string
    generatedAt?: string
    attemptsCount?: number
    fallbackActivated?: boolean
    fallbackReason?: string | null
  }
}

export interface DailyRunRecord {
  id: string
  runDate: string
  productId: string
  status: DailyRunStatus
  currentStage?: SeoStageKey | null
  progressState?: RunProgressState | null
  stageCheckpoint?: RunStageCheckpoint | null
  completedStages?: SeoStageKey[]
  previewStatus?: SeoPreviewStatus
  generatedAt?: string | null
  attemptsCount?: number
  lastCheckpointAt?: string | null
  generatedContentPreserved?: boolean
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
  updatedAt?: string | null
}

export interface CategorySeoRunRecord {
  id: string
  categoryId: string
  status: DailyRunStatus
  currentStage?: SeoStageKey | null
  progressState?: RunProgressState | null
  aiProvider: string
  aiModel: string
  beforeSnapshot: CategorySeoSnapshot
  generatedPayload: CategorySeoPayload | null
  scoreBefore: number
  scoreAfter: number
  scoreBeforeBreakdown?: SeoQualityScore | null
  scoreAfterBreakdown?: SeoQualityScore | null
  technicalAudit?: TechnicalAuditResult | null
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

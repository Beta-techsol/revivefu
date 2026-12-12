import { sql } from "@/lib/db"
import type { SeoErrorDetails } from "./types"

/**
 * Schema-aligned upper bounds for SEO application validation.
 * All variable-length SEO text columns in PostgreSQL are migrated to TEXT,
 * so these limits protect against runaway/malformed payloads without
 * arbitrarily truncating valid SEO titles, keywords, or descriptions to 100 chars.
 */
export const SEO_FIELD_LIMITS = {
  seoTitle: 500,
  metaDescription: 1000,
  focusKeyword: 500,
  secondaryKeywordItem: 300,
  longTailKeywordItem: 400,
  semanticKeywordItem: 300,
  searchIntent: 500,
  entityItem: 300,
  userQuestionItem: 500,
  relatedSearchTermItem: 400,
  intentGapItem: 500,
  shortDescription: 2500,
  shortIntro: 2500,
  descriptionHtml: 100000,
  seoContentHtml: 100000,
  descriptionRewriteReason: 1500,
  ogTitle: 500,
  ogDescription: 1000,
  twitterTitle: 500,
  twitterDescription: 1000,
  canonicalUrl: 1000,
  imageUrl: 1500,
  imageAltText: 500,
  imageTitle: 300,
  imageDescription: 1000,
  faqQuestion: 1000,
  faqAnswer: 5000,
  targetId: 255,
  targetTitle: 500,
  targetUrl: 1000,
  anchorText: 500,
  relevanceReason: 1500,
  editorialNotes: 4000,
  selectionReason: 1000,
  aiModel: 255,
  adminIdentifier: 500,
} as const

export class SeoPersistenceValidationError extends Error {
  errorCode: string
  errorDetails: SeoErrorDetails
  statusCode: number

  constructor(message: string, details: SeoErrorDetails, errorCode = "SEO_VALIDATION_ERROR", statusCode = 400) {
    super(message)
    this.name = "SeoPersistenceValidationError"
    this.errorCode = errorCode
    this.errorDetails = details
    this.statusCode = statusCode
  }
}

export interface FieldWriteCheck {
  field: string
  column: string
  value: unknown
  maxLength?: number | null
}

/**
 * Validates field lengths before executing SQL INSERT/UPDATE so any oversized
 * field reports exact field name, target table, max limit, and actual length.
 */
export function validateFieldsBeforeWrite(table: string, checks: FieldWriteCheck[]): void {
  for (const item of checks) {
    if (typeof item.value !== "string") continue
    const limit = item.maxLength
    if (typeof limit === "number" && limit > 0 && item.value.length > limit) {
      const details: SeoErrorDetails = {
        field: item.field,
        column: item.column,
        table,
        maxLength: limit,
        actualLength: item.value.length,
        suggestedAction: `Shorten '${item.field}' from ${item.value.length} to ${limit} characters or fewer and retry.`,
      }
      throw new SeoPersistenceValidationError(
        `Validation error on ${table}.${item.column} (${item.field}): received ${item.value.length} characters, maximum allowed is ${limit}.`,
        details,
        "SEO_FIELD_LENGTH_EXCEEDED",
        400,
      )
    }
  }
}

export function extractSeoErrorDetails(err: unknown): SeoErrorDetails | null {
  if (!err || typeof err !== "object") return null
  if ("errorDetails" in err && (err as any).errorDetails && typeof (err as any).errorDetails === "object") {
    return (err as any).errorDetails as SeoErrorDetails
  }
  return null
}

export function isPostgresLengthError(err: unknown): { matched: boolean; limit: number | null; rawMessage: string } {
  const code = err && typeof err === "object" && "code" in err ? String((err as any).code || "") : ""
  const rawMessage = err instanceof Error ? err.message : String(err || "")
  const msgMatch = rawMessage.match(/value too long for type character varying(?:\((\d+)\))?/i)
  if (code === "22001" || msgMatch) {
    const parsedLimit = msgMatch?.[1] ? Number.parseInt(msgMatch[1], 10) : null
    return {
      matched: true,
      limit: Number.isFinite(parsedLimit as number) ? parsedLimit : null,
      rawMessage,
    }
  }
  return { matched: false, limit: null, rawMessage }
}

/**
 * Wraps a PostgreSQL write operation and translates 22001 ("value too long")
 * errors into a structured SeoPersistenceValidationError identifying the exact
 * column, table, max allowed length, actual length, and suggested action.
 */
export async function executeWithDiagnostics<T>(
  table: string,
  checks: FieldWriteCheck[],
  fn: () => Promise<T>,
  hasDatabaseUrl = Boolean(process.env.DATABASE_URL),
): Promise<T> {
  validateFieldsBeforeWrite(table, checks)

  try {
    return await fn()
  } catch (err) {
    if (err instanceof SeoPersistenceValidationError) {
      throw err
    }

    const pgLen = isPostgresLengthError(err)
    if (!pgLen.matched) {
      throw err
    }

    let columnMaxLengths = new Map<string, number>()
    if (hasDatabaseUrl) {
      try {
        const cols = await sql`
          SELECT column_name, character_maximum_length
          FROM information_schema.columns
          WHERE table_schema = current_schema()
            AND table_name = ${table}
            AND character_maximum_length IS NOT NULL
        `
        for (const row of cols || []) {
          const maxLen = Number(row.character_maximum_length)
          if (Number.isFinite(maxLen) && maxLen > 0) {
            columnMaxLengths.set(String(row.column_name), maxLen)
          }
        }
      } catch {
        // Fallback cleanly to reportedLimit heuristic below
      }
    }

    let offender: { check: FieldWriteCheck; limit: number; actualLength: number } | null = null

    for (const check of checks) {
      if (typeof check.value !== "string") continue
      const colLimit = columnMaxLengths.get(check.column) ?? pgLen.limit
      if (colLimit && check.value.length > colLimit) {
        if (!offender || check.value.length - colLimit > offender.actualLength - offender.limit) {
          offender = { check, limit: colLimit, actualLength: check.value.length }
        }
      }
    }

    if (!offender && pgLen.limit !== null) {
      // Pick the longest string submitted if column metadata was unavailable
      let longest: FieldWriteCheck | null = null
      for (const check of checks) {
        if (typeof check.value === "string" && (!longest || check.value.length > String(longest.value).length)) {
          longest = check
        }
      }
      if (longest && typeof longest.value === "string") {
        offender = { check: longest, limit: pgLen.limit, actualLength: longest.value.length }
      }
    }

    const details: SeoErrorDetails = offender
      ? {
          field: offender.check.field,
          column: offender.check.column,
          table,
          maxLength: offender.limit,
          actualLength: offender.actualLength,
          suggestedAction: `Database column ${table}.${offender.check.column} is restricted to ${offender.limit} characters (received ${offender.actualLength}). Run schema migration / widen column to TEXT, or shorten '${offender.check.field}'.`,
        }
      : {
          field: "unknown_text_field",
          column: "unknown",
          table,
          maxLength: pgLen.limit,
          actualLength: null,
          suggestedAction: `One or more text columns on '${table}' still have a VARCHAR(${pgLen.limit ?? "N"}) limit in PostgreSQL. Re-run SEO schema migration or reload the SEO center to widen columns to TEXT.`,
        }

    const message = offender
      ? `Database length error on ${table}.${offender.check.column} (${offender.check.field}): received ${offender.actualLength} characters, maximum allowed by database is ${offender.limit}.`
      : `Database length error on table '${table}': ${pgLen.rawMessage}`

    throw new SeoPersistenceValidationError(message, details, "DB_VALUE_TOO_LONG", 400)
  }
}

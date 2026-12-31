import crypto from "crypto"
import type { NextRequest } from "next/server"
import { sql } from "@/lib/db"
import { verifyToken, type User } from "@/lib/auth"

export interface VerifiedAdmin extends User {
  id: string
  email: string
  name: string
  role: string
}

const EPHEMERAL_FALLBACK_KEY = crypto.randomBytes(32)

export function hasPersistentEncryptionKey(): boolean {
  const secret = process.env.OAUTH_ENCRYPTION_KEY || process.env.JWT_SECRET
  return Boolean(secret && secret.trim().length >= 8)
}

function getDerivedKey(): Buffer {
  const secret = process.env.OAUTH_ENCRYPTION_KEY || process.env.JWT_SECRET
  if (secret && secret.trim().length >= 8) {
    return crypto.createHash("sha256").update(secret.trim()).digest()
  }
  return EPHEMERAL_FALLBACK_KEY
}

export function encryptSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv("aes-256-gcm", getDerivedKey(), iv)
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()])
  const tag = cipher.getAuthTag()
  return `v1.${iv.toString("base64")}.${tag.toString("base64")}.${encrypted.toString("base64")}`
}

export function decryptSecret(ciphertext: string | null | undefined): string | null {
  if (!ciphertext || typeof ciphertext !== "string") return null
  const parts = ciphertext.split(".")
  const ivB64 = parts.length === 4 && parts[0] === "v1" ? parts[1] : parts.length === 3 ? parts[0] : null
  const tagB64 = parts.length === 4 && parts[0] === "v1" ? parts[2] : parts.length === 3 ? parts[1] : null
  const dataB64 = parts.length === 4 && parts[0] === "v1" ? parts[3] : parts.length === 3 ? parts[2] : null
  if (!ivB64 || !tagB64 || !dataB64) return null
  try {
    const iv = Buffer.from(ivB64, "base64")
    const tag = Buffer.from(tagB64, "base64")
    const encrypted = Buffer.from(dataB64, "base64")
    const decipher = crypto.createDecipheriv("aes-256-gcm", getDerivedKey(), iv)
    decipher.setAuthTag(tag)
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()])
    return decrypted.toString("utf8")
  } catch {
    return null
  }
}

export function isTrustedOriginForCookieMutation(request: NextRequest): boolean {
  const origin = request.headers.get("origin")
  if (!origin) return true // Non-browser / same-origin requests without Origin header
  try {
    const originHost = new URL(origin).host.toLowerCase()
    const allowedHosts = new Set<string>()
    const reqHost = (request.headers.get("x-forwarded-host") || request.headers.get("host") || "").split(",")[0].trim().toLowerCase()
    if (reqHost) allowedHosts.add(reqHost)
    for (const envUrl of [process.env.APP_URL, process.env.NEXT_PUBLIC_BASE_URL]) {
      if (envUrl?.trim()) {
        try {
          allowedHosts.add(new URL(envUrl.trim()).host.toLowerCase())
        } catch {
          // ignore malformed env URL
        }
      }
    }
    return allowedHosts.has(originHost)
  } catch {
    return false
  }
}

export function signOAuthState(payload: Record<string, unknown>): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")
  const sig = crypto.createHmac("sha256", getDerivedKey()).update(encoded).digest("base64url")
  return `${encoded}.${sig}`
}

export function verifyOAuthState<T = Record<string, unknown>>(state: string): T | null {
  if (!state || !state.includes(".")) return null
  const [encoded, sig] = state.split(".")
  if (!encoded || !sig) return null
  const expectedSig = crypto.createHmac("sha256", getDerivedKey()).update(encoded).digest("base64url")
  const sigBuf = Buffer.from(sig)
  const expectedBuf = Buffer.from(expectedSig)
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null
  }
  try {
    return JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as T
  } catch {
    return null
  }
}

export async function requireAdmin(
  request: NextRequest,
): Promise<{ admin: VerifiedAdmin | null; error?: string; status?: number }> {
  try {
    let token = request.cookies.get("auth-token")?.value
    if (!token) {
      const authHeader = request.headers.get("authorization")
      if (authHeader && authHeader.startsWith("Bearer ")) {
        token = authHeader.slice(7).trim()
      }
    }

    if (!token) {
      return { admin: null, error: "Authentication required", status: 401 }
    }

    const decoded = verifyToken(token)
    if (!decoded || !decoded.email) {
      return { admin: null, error: "Invalid or expired admin session", status: 401 }
    }

    const rows = await sql`
      SELECT id::text as id, email, name, role, is_active
      FROM admin_users
      WHERE email = ${decoded.email} AND is_active = true
      LIMIT 1
    `

    if (!rows || rows.length === 0) {
      return { admin: null, error: "Admin account not found or inactive", status: 403 }
    }

    const row = rows[0] as any
    if (!["admin", "super_admin"].includes(String(row.role))) {
      return { admin: null, error: "Insufficient permissions for SEO operations", status: 403 }
    }

    return {
      admin: {
        id: String(row.id),
        email: String(row.email),
        name: String(row.name || row.email),
        role: String(row.role),
      },
    }
  } catch (error) {
    console.error("Admin authentication verification error:", error)
    return { admin: null, error: "Failed to verify admin session", status: 401 }
  }
}

export function stripHtmlToText(html: string | null | undefined): string {
  if (!html || typeof html !== "string") return ""
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim()
}

export function sanitizePlainText(input: string | null | undefined, maxLength = 500): string {
  return stripHtmlToText(input).slice(0, maxLength).trim()
}

/**
 * Strict allowlist HTML sanitizer for SEO product descriptions.
 * Strips scripts, styles, iframes, event handlers, and unsafe URLs while keeping
 * clean semantic markup (h2, h3, h4, p, ul, ol, li, strong, b, em, br).
 */
export function sanitizeSeoHtml(input: string | null | undefined): string {
  if (!input || typeof input !== "string") return ""

  let html = input
    .replace(/<\s*script[\s\S]*?>[\s\S]*?<\s*\/\s*script\s*>/gi, "")
    .replace(/<\s*style[\s\S]*?>[\s\S]*?<\s*\/\s*style\s*>/gi, "")
    .replace(/<\s*(iframe|object|embed|form|input|button|meta|link|base|svg|math)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
    .replace(/<\s*(iframe|object|embed|form|input|button|meta|link|base|svg|math)[^>]*\/?>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")

  const allowedTags = new Set(["h2", "h3", "h4", "p", "ul", "ol", "li", "strong", "b", "em", "i", "br", "a"])

  html = html.replace(/<\/?([a-zA-Z0-9-]+)([^>]*)>/g, (match, rawTag: string, rawAttrs: string) => {
    const tag = rawTag.toLowerCase()
    if (!allowedTags.has(tag)) {
      return ""
    }
    const isClosing = match.startsWith("</")
    if (isClosing) {
      return `</${tag}>`
    }
    if (tag === "br") {
      return "<br />"
    }
    if (tag === "a") {
      const hrefMatch = rawAttrs.match(/href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i)
      const href = (hrefMatch?.[1] || hrefMatch?.[2] || hrefMatch?.[3] || "").trim()
      const isSafeRelative = href.startsWith("/") && !href.startsWith("//")
      const isSafeHttps = /^https:\/\/(www\.)?revivefurniture\.pk(\/|$)/i.test(href)
      if (!isSafeRelative && !isSafeHttps) {
        return ""
      }
      const escapedHref = href.replace(/"/g, "&quot;")
      return `<a href="${escapedHref}">`
    }
    return `<${tag}>`
  })

  return html.trim()
}

export function sanitizeInternalPath(url: string | null | undefined): string | null {
  if (!url || typeof url !== "string") return null
  const trimmed = url.trim()
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === "https:" && /(^|\.)revivefurniture\.pk$/i.test(parsed.hostname)) {
      return `${parsed.pathname}${parsed.search}`
    }
  } catch {
    return null
  }
  return null
}

export function redactErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error || "Unknown error")
  return raw
    .replace(/AIza[0-9A-Za-z\-_]{10,}/g, "[REDACTED_KEY]")
    .replace(/ya29\.[0-9A-Za-z\-_]+/g, "[REDACTED_TOKEN]")
    .replace(/1\/\/[0-9A-Za-z\-_]+/g, "[REDACTED_REFRESH_TOKEN]")
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [REDACTED]")
    .slice(0, 500)
}

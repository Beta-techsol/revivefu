/**
 * Pure client-and-server allowlist HTML sanitizer for product descriptions.
 * Strips scripts, styles, iframes, event handlers, and unsafe URLs while keeping
 * clean semantic markup (h2, h3, h4, p, ul, ol, li, strong, b, em, i, br, a).
 */
export function sanitizeSeoHtmlSafe(input: string | null | undefined): string {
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

export function stripHtmlToText(input: string | null | undefined): string {
  if (!input || typeof input !== "string") return ""
  return input
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim()
}


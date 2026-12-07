import type { MetadataRoute } from "next"

export default function robots(): MetadataRoute.Robots {
  const baseUrl = (process.env.NEXT_PUBLIC_BASE_URL || "https://revivefurniture.pk").replace(/\/$/, "")

  return {
    rules: [
      {
        userAgent: "*",
        allow: [
          "/",
          "/living-room",
          "/bed-room",
          "/home-decor",
          "/office",
          "/chairs-stools",
          "/shop",
          "/category/",
          "/product/",
          "/blog",
          "/returns-refunds",
          "/about",
          "/contact",
          "/faq",
          "/privacy-policy",
          "/terms-conditions",
          "/track-order",
        ],
        disallow: ["/admin/", "/api/", "/account/", "/_next/", "/checkout/"],
      },
      {
        userAgent: [
          "GPTBot",
          "ChatGPT-User",
          "meta-externalagent",
          "meta-webindexer",
          "petalbot",
          "semrushbot",
          "semrush",
          "amazonbot",
          "baiduspider",
        ],
        disallow: "/",
      },
      {
        userAgent: [
          "Googlebot",
          "Bingbot",
          "Applebot",
          "OAI-SearchBot",
          "facebookexternalhit",
          "Google-AdWords-Instant",
          "AdsBot-Google",
          "GoogleReadAloud",
        ],
        allow: "/",
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
  }
}

import { NextResponse } from "next/server"
import {
  buildMerchantCatalogAudit,
  buildMerchantFeedXml,
  fetchActiveCatalogForMerchant,
  getCanonicalBaseUrl,
} from "@/lib/merchant/catalog"

export const revalidate = 300

export async function GET() {
  try {
    const baseUrl = getCanonicalBaseUrl()
    const products = await fetchActiveCatalogForMerchant(baseUrl)
    const { validProducts } = buildMerchantCatalogAudit(products, baseUrl)
    const xml = buildMerchantFeedXml(validProducts, baseUrl)

    return new NextResponse(xml, {
      status: 200,
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": "public, max-age=300, s-maxage=300, stale-while-revalidate=600",
        "X-Content-Type-Options": "nosniff",
      },
    })
  } catch (error) {
    console.error("Error generating Google Merchant Center feed:", error)
    return new NextResponse(
      '<?xml version="1.0" encoding="UTF-8"?><error>Unable to generate merchant feed</error>',
      {
        status: 500,
        headers: {
          "Content-Type": "application/xml; charset=utf-8",
          "Cache-Control": "no-store",
        },
      },
    )
  }
}

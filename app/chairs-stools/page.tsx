import type { Metadata } from "next"
import { getStorefrontProducts } from "@/lib/storefront-products"
import { ShopPageClient } from "@/components/shop/shop-page-client"

export const revalidate = 120

export const metadata: Metadata = {
  title: "Chairs & Stools in Pakistan | Dining, Office & Bar Chairs | Revive Furniture",
  description:
    "Premium chairs and stools in Pakistan. Dining chairs, office chairs, bar stools, and accent chairs. Comfortable seating solutions at Revive Furniture.",
  keywords: [
    "chairs Pakistan",
    "dining chairs",
    "office chairs",
    "bar stools",
    "accent chairs",
    "seating furniture Lahore",
  ],
  openGraph: {
    title: "Chairs & Stools in Pakistan | Dining, Office & Bar Chairs | Revive Furniture",
    description: "Premium chairs and stools in Pakistan. Dining chairs, office chairs, bar stools, and accent chairs.",
    url: "https://revivefurniture.pk/chairs-stools",
    siteName: "Revive Furniture",
    images: [
      {
        url: "https://revivefurniture.pk/images/chairs-stools.webp",
        width: 1200,
        height: 630,
        alt: "Chairs & Stools Collection",
      },
    ],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Chairs & Stools in Pakistan | Dining, Office & Bar Chairs | Revive Furniture",
    description: "Premium chairs and stools in Pakistan. Dining chairs, office chairs, bar stools, and accent chairs.",
    images: ["https://revivefurniture.pk/images/chairs-stools.webp"],
  },
  alternates: {
    canonical: "https://revivefurniture.pk/chairs-stools",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
}

export default async function ChairsStoolsPage() {
  const products = await getStorefrontProducts()

  return (
    <ShopPageClient
      initialProducts={products}
      initialSearch="Chairs & Stools"
      pageTitle="Chairs & Stools in Pakistan"
      pageDescription="Shop ergonomic office chairs, bar stools, casual seating, and dining chairs crafted for homes, offices, and commercial interiors across Pakistan."
      breadcrumbLabel="Chairs & Stools"
      canonicalUrl="https://revivefurniture.pk/chairs-stools"
      showHeroSlider={true}
      relatedCategoryLinks={[
        { label: "Executive Chairs", href: "/category/executive-chairs" },
        { label: "Manager Chairs", href: "/category/manager-chairs" },
        { label: "Staff Chairs", href: "/category/staff-chairs" },
        { label: "Visitor Chairs", href: "/category/visitor-chairs" },
        { label: "Casual Chairs", href: "/category/casual-chairs" },
        { label: "Barstools", href: "/category/barstools" },
        { label: "Gaming Chairs", href: "/category/gaming-chairs" },
        { label: "Dinning Chairs", href: "/category/dinning-chairs" },
      ]}
    />
  )
}

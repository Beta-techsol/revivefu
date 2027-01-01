import type { Metadata } from "next"
import { getStorefrontProducts } from "@/lib/storefront-products"
import { ShopPageClient } from "@/components/shop/shop-page-client"

export const revalidate = 120

export const metadata: Metadata = {
  title:
    "Office Furniture in Pakistan | Desks, Chairs & Storage | Revive Furniture",
  description:
    "Professional office furniture in Pakistan. Office desks, chairs, storage solutions, and workstations. Create a productive workspace with Revive Furniture.",
  keywords: [
    "office furniture Pakistan",
    "office desks",
    "office chairs",
    "workstations",
    "office storage",
    "commercial furniture Lahore",
  ],
  openGraph: {
    title:
      "Office Furniture in Pakistan | Desks, Chairs & Storage | Revive Furniture",
    description:
      "Professional office furniture in Pakistan. Office desks, chairs, storage solutions, and workstations.",
    url: "https://revivefurniture.pk/office",
    siteName: "Revive Furniture",
    images: [
      {
        url: "https://revivefurniture.pk/images/office-furniture.webp",
        width: 1200,
        height: 630,
        alt: "Office Furniture Collection",
      },
    ],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title:
      "Office Furniture in Pakistan | Desks, Chairs & Storage | Revive Furniture",
    description:
      "Professional office furniture in Pakistan. Office desks, chairs, storage solutions, and workstations.",
    images: ["https://revivefurniture.pk/images/office-furniture.webp"],
  },
  alternates: {
    canonical: "https://revivefurniture.pk/office",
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

export default async function OfficePage() {
  const products = await getStorefrontProducts()

  return (
    <ShopPageClient
      initialProducts={products}
      initialSearch="Office"
      pageTitle="Office Furniture in Pakistan"
      pageDescription="Explore executive tables, ergonomic office chairs, manager desks, workstations, meeting tables, reception desks, and office storage crafted for productive workspaces."
      breadcrumbLabel="Office"
      canonicalUrl="https://revivefurniture.pk/office"
      showHeroSlider={true}
      relatedCategoryLinks={[
        { label: "Executive Tables", href: "/category/executive-tables" },
        { label: "Executive Chairs", href: "/category/executive-chairs" },
        { label: "Manager Tables", href: "/category/manager-tables" },
        { label: "Manager Chairs", href: "/category/manager-chairs" },
        { label: "Staff Chairs", href: "/category/staff-chairs" },
        { label: "Visitor Chairs", href: "/category/visitor-chairs" },
        { label: "WorkStations", href: "/category/workstations" },
        { label: "Meeting Tables", href: "/category/meeting-tables" },
        { label: "Reception Desk", href: "/category/reception-desk" },
        { label: "Filing Cabinets", href: "/category/filing-cabinets" },
      ]}
    />
  )
}

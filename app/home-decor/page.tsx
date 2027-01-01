import type { Metadata } from "next"
import { getStorefrontProducts } from "@/lib/storefront-products"
import { ShopPageClient } from "@/components/shop/shop-page-client"

export const revalidate = 120

export const metadata: Metadata = {
  title:
    "Home Decor Items in Pakistan | Wall Art, Mirrors & Accessories | Revive Furniture",
  description:
    "Beautiful home decor items in Pakistan. Wall art, mirrors, vases, and decorative accessories. Enhance your home's beauty with Revive Furniture's decor collection.",
  keywords: [
    "home decor Pakistan",
    "wall art",
    "mirrors",
    "decorative items",
    "home accessories",
    "interior decoration Lahore",
  ],
  openGraph: {
    title:
      "Home Decor Items in Pakistan | Wall Art, Mirrors & Accessories | Revive Furniture",
    description:
      "Beautiful home decor items in Pakistan. Wall art, mirrors, vases, and decorative accessories.",
    url: "https://revivefurniture.pk/home-decor",
    siteName: "Revive Furniture",
    images: [
      {
        url: "https://revivefurniture.pk/images/home-decor.webp",
        width: 1200,
        height: 630,
        alt: "Home Decor Collection",
      },
    ],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title:
      "Home Decor Items in Pakistan | Wall Art, Mirrors & Accessories | Revive Furniture",
    description:
      "Beautiful home decor items in Pakistan. Wall art, mirrors, vases, and decorative accessories.",
    images: ["https://revivefurniture.pk/images/home-decor.webp"],
  },
  alternates: {
    canonical: "https://revivefurniture.pk/home-decor",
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

export default async function HomeDecorPage() {
  const products = await getStorefrontProducts()

  return (
    <ShopPageClient
      initialProducts={products}
      initialSearch="Home Decor"
      pageTitle="Home Decor Items in Pakistan"
      pageDescription="Explore accent furniture and interior pieces from Revive Furniture. Dedicated home decor accessories are currently being stocked."
      breadcrumbLabel="Home Decor"
      canonicalUrl="https://revivefurniture.pk/home-decor"
      showHeroSlider={true}
      emptyMessage="No dedicated home decor items are currently listed. Use the links above to explore our available living room, table, and seating collections."
      relatedCategoryLinks={[
        { label: "Living Room", href: "/category/living-room" },
        { label: "Center Tables", href: "/category/center-tables" },
        { label: "Side Tables", href: "/category/side-tables" },
        { label: "Coffee Table", href: "/category/coffee-table" },
        { label: "Casual Chairs", href: "/category/casual-chairs" },
        { label: "Sofas", href: "/category/sofas" },
      ]}
    />
  )
}

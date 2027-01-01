import { getStorefrontProducts } from "@/lib/storefront-products"
import { ShopPageClient } from "@/components/shop/shop-page-client"

export const dynamic = "force-dynamic"

interface ShopPageProps {
  searchParams?: Promise<Record<string, string | string[] | undefined>> | Record<string, string | string[] | undefined>
}

function getParam(params: Record<string, string | string[] | undefined>, key: string): string {
  const val = params[key]
  if (Array.isArray(val)) return val[0] || ""
  return val || ""
}

export default async function ShopPage({ searchParams }: ShopPageProps) {
  const resolvedParams = searchParams ? await Promise.resolve(searchParams) : {}
  const products = await getStorefrontProducts()

  const minPriceRaw = Number.parseInt(getParam(resolvedParams, "minPrice") || "0", 10)
  const maxPriceRaw = Number.parseInt(getParam(resolvedParams, "maxPrice") || "500000", 10)
  const ratingRaw = Number.parseInt(getParam(resolvedParams, "rating") || "0", 10)
  const pageRaw = Number.parseInt(getParam(resolvedParams, "page") || "1", 10)
  const itemsRaw = Number.parseInt(getParam(resolvedParams, "itemsPerPage") || "12", 10)
  const viewRaw = getParam(resolvedParams, "view")

  const initialQuery = {
    search: getParam(resolvedParams, "search"),
    categories: getParam(resolvedParams, "categories").split(",").filter(Boolean),
    materials: getParam(resolvedParams, "materials").split(",").filter(Boolean),
    brands: getParam(resolvedParams, "brands").split(",").filter(Boolean),
    roomTypes: getParam(resolvedParams, "roomTypes").split(",").filter(Boolean),
    minPrice: Number.isFinite(minPriceRaw) ? minPriceRaw : 0,
    maxPrice: Number.isFinite(maxPriceRaw) ? maxPriceRaw : 500000,
    rating: Number.isFinite(ratingRaw) ? ratingRaw : 0,
    inStock: getParam(resolvedParams, "inStock") === "true",
    page: Number.isFinite(pageRaw) && pageRaw > 0 ? pageRaw : 1,
    sort: getParam(resolvedParams, "sort") || "latest",
    view: (viewRaw === "list" ? "list" : "grid") as "grid" | "list",
    itemsPerPage: Number.isFinite(itemsRaw) && itemsRaw > 0 ? itemsRaw : 12,
  }

  return (
    <ShopPageClient
      initialProducts={products}
      initialQuery={initialQuery}
      pageTitle="Shop All Furniture"
      pageDescription="Browse office furniture, executive tables, ergonomic chairs, living room sofas, beds, and dining furniture delivered across Pakistan."
      breadcrumbLabel="Shop"
      canonicalUrl="https://revivefurniture.pk/shop"
      showHeroSlider={true}
      relatedCategoryLinks={[
        { label: "Executive Tables", href: "/category/executive-tables" },
        { label: "Executive Chairs", href: "/category/executive-chairs" },
        { label: "Manager Chairs", href: "/category/manager-chairs" },
        { label: "Office Furniture", href: "/category/office-furniture" },
        { label: "Beds", href: "/category/beds" },
        { label: "Sofas", href: "/category/sofas" },
        { label: "Center Tables", href: "/category/center-tables" },
      ]}
    />
  )
}

"use client"

import { useState, useEffect, useMemo } from "react"
import Link from "next/link"
import { useRouter, usePathname } from "next/navigation"
import { HeroSlider } from "@/components/shop/hero-slider"
import { FiltersSidebar } from "@/components/shop/filters-sidebar"
import { ProductToolbar } from "@/components/shop/product-toolbar"
import { FilterTags } from "@/components/shop/filter-tags"
import { ProductCard } from "@/components/product-card"
import { ProductListCard } from "@/components/shop/product-list-card"
import { Pagination } from "@/components/shop/pagination"
import { QuickViewModal } from "@/components/quick-view-modal"
import { ChevronLeft, ChevronRight, RefreshCw, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { StorefrontProduct } from "@/lib/storefront-products"

interface InitialQuery {
  categories?: string[]
  materials?: string[]
  brands?: string[]
  roomTypes?: string[]
  minPrice?: number
  maxPrice?: number
  rating?: number
  inStock?: boolean
  page?: number
  sort?: string
  view?: "grid" | "list"
  itemsPerPage?: number
  search?: string
}

interface ShopPageClientProps {
  initialProducts: StorefrontProduct[]
  initialSearch?: string
  initialQuery?: InitialQuery
  pageTitle?: string
  pageDescription?: string
  breadcrumbLabel?: string
  canonicalUrl?: string
  showHeroSlider?: boolean
  relatedCategoryLinks?: Array<{ label: string; href: string }>
  emptyMessage?: string
}

function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c")
}

function parseQueryString(searchStr: string, fallbackSearch: string) {
  const params = new URLSearchParams(searchStr)
  const urlMinPrice = Number.parseInt(params.get("minPrice") || "0", 10)
  const urlMaxPrice = Number.parseInt(params.get("maxPrice") || "500000", 10)
  const urlRating = Number.parseInt(params.get("rating") || "0", 10)
  const urlPage = Number.parseInt(params.get("page") || "1", 10)
  const urlView = params.get("view")
  const urlItemsPerPage = Number.parseInt(params.get("itemsPerPage") || "12", 10)

  return {
    filters: {
      categories: params.get("categories")?.split(",").filter(Boolean) || [],
      priceRange: [
        Number.isFinite(urlMinPrice) ? urlMinPrice : 0,
        Number.isFinite(urlMaxPrice) ? urlMaxPrice : 500000,
      ] as [number, number],
      materials: params.get("materials")?.split(",").filter(Boolean) || [],
      brands: params.get("brands")?.split(",").filter(Boolean) || [],
      roomTypes: params.get("roomTypes")?.split(",").filter(Boolean) || [],
      rating: Number.isFinite(urlRating) ? urlRating : 0,
      inStockOnly: params.get("inStock") === "true",
      search: params.get("search") || fallbackSearch || "",
    },
    page: Number.isFinite(urlPage) && urlPage > 0 ? urlPage : 1,
    sort: params.get("sort") || "latest",
    view: (urlView === "list" ? "list" : "grid") as "grid" | "list",
    itemsPerPage: Number.isFinite(urlItemsPerPage) && urlItemsPerPage > 0 ? urlItemsPerPage : 12,
  }
}

export function ShopPageClient({
  initialProducts,
  initialSearch = "",
  initialQuery,
  pageTitle = "Shop All Furniture",
  pageDescription = "Browse office, living room, bedroom, and dining furniture crafted for homes and workspaces across Pakistan.",
  breadcrumbLabel = "Shop",
  canonicalUrl = "https://revivefurniture.pk/shop",
  showHeroSlider = true,
  relatedCategoryLinks = [],
  emptyMessage,
}: ShopPageClientProps) {
  const router = useRouter()
  const pathname = usePathname()

  const [allProducts, setAllProducts] = useState<StorefrontProduct[]>(initialProducts)
  const [refreshing, setRefreshing] = useState(false)
  const [selectedProduct, setSelectedProduct] = useState<any>(null)
  const [isQuickViewOpen, setIsQuickViewOpen] = useState(false)
  const [filters, setFilters] = useState({
    categories: initialQuery?.categories || ([] as string[]),
    priceRange: [initialQuery?.minPrice ?? 0, initialQuery?.maxPrice ?? 500000] as [number, number],
    materials: initialQuery?.materials || ([] as string[]),
    brands: initialQuery?.brands || ([] as string[]),
    rating: initialQuery?.rating ?? 0,
    inStockOnly: Boolean(initialQuery?.inStock),
    roomTypes: initialQuery?.roomTypes || ([] as string[]),
    search: initialQuery?.search ?? initialSearch ?? "",
  })

  const [viewMode, setViewMode] = useState<"grid" | "list">(initialQuery?.view === "list" ? "list" : "grid")
  const [sortBy, setSortBy] = useState(initialQuery?.sort || "latest")
  const [itemsPerPage, setItemsPerPage] = useState(initialQuery?.itemsPerPage || 12)
  const [currentPage, setCurrentPage] = useState(initialQuery?.page || 1)
  const [sidebarVisible, setSidebarVisible] = useState(true)
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false)

  useEffect(() => {
    const syncFromUrl = () => {
      if (typeof window === "undefined") return
      const parsed = parseQueryString(window.location.search, initialSearch)
      setFilters(parsed.filters)
      setCurrentPage(parsed.page)
      setSortBy(parsed.sort)
      setViewMode(parsed.view)
      setItemsPerPage(parsed.itemsPerPage)
    }

    if (typeof window !== "undefined" && window.location.search) {
      syncFromUrl()
    }
    window.addEventListener("popstate", syncFromUrl)
    return () => window.removeEventListener("popstate", syncFromUrl)
  }, [initialSearch])

  const updateURL = (
    newFilters: typeof filters,
    page = 1,
    sort: string = sortBy,
    view: string = viewMode,
    itemsPer: number = itemsPerPage,
  ) => {
    const params = new URLSearchParams()

    if (newFilters.search && newFilters.search !== initialSearch) params.set("search", newFilters.search)
    if (newFilters.categories.length > 0) params.set("categories", newFilters.categories.join(","))
    if (newFilters.materials.length > 0) params.set("materials", newFilters.materials.join(","))
    if (newFilters.brands.length > 0) params.set("brands", newFilters.brands.join(","))
    if (newFilters.roomTypes.length > 0) params.set("roomTypes", newFilters.roomTypes.join(","))
    if (newFilters.priceRange[0] > 0) params.set("minPrice", newFilters.priceRange[0].toString())
    if (newFilters.priceRange[1] < 500000) params.set("maxPrice", newFilters.priceRange[1].toString())
    if (newFilters.rating > 0) params.set("rating", newFilters.rating.toString())
    if (newFilters.inStockOnly) params.set("inStock", "true")
    if (page > 1) params.set("page", page.toString())
    if (sort !== "latest") params.set("sort", sort)
    if (view !== "grid") params.set("view", view)
    if (itemsPer !== 12) params.set("itemsPerPage", itemsPer.toString())

    const basePath = pathname || "/shop"
    const newURL = params.toString() ? `${basePath}?${params.toString()}` : basePath
    router.replace(newURL, { scroll: false })
  }

  const fetchProducts = async () => {
    setRefreshing(true)
    try {
      const response = await fetch("/api/products")
      if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`)
      const data = await response.json()
      if (data.success && Array.isArray(data.products)) {
        setAllProducts(data.products)
      }
    } catch (error) {
      console.error("Failed to refresh products:", error)
    } finally {
      setRefreshing(false)
    }
  }

  const transformProduct = (product: StorefrontProduct) => {
    const productImages = Array.isArray(product.images) ? product.images : []
    const productTags = Array.isArray(product.tags) ? product.tags : []

    return {
      id: product.id,
      slug: product.slug,
      name: product.name,
      price: product.price,
      originalPrice: product.compare_price,
      image: productImages.length > 0 ? productImages[0] : "/placeholder.svg?height=400&width=400",
      hoverImage: productImages.length > 1 ? productImages[1] : productImages[0],
      category: product.category_name || "",
      material: product.material || "",
      brand: "Revive Furniture",
      rating: product.average_rating || 0,
      average_rating: product.average_rating || 0,
      reviews: product.review_count || 0,
      review_count: product.review_count || 0,
      inStock: product.stock_quantity > 0 || Boolean(product.continue_selling),
      isSoldOut: !(product.stock_quantity > 0 || Boolean(product.continue_selling)),
      stockQuantity: product.stock_quantity || 0,
      isNew: product.is_latest,
      isSale: !!product.compare_price && product.compare_price > product.price,
      tags: productTags,
      description: product.description || product.short_description || "",
      roomType: product.room_type || "",
    }
  }

  const filteredProducts = useMemo(() => {
    const filtered = allProducts.filter((product) => {
      if (filters.search) {
        const searchTerm = filters.search.toLowerCase()
        const catNames = Array.isArray(product.categories)
          ? product.categories.map((c: any) => (typeof c === "string" ? c : c.name || "")).join(" ")
          : ""
        const searchableText = [
          product.name,
          product.category_name,
          catNames,
          product.material,
          product.brand,
          product.room_type,
          product.description,
          product.short_description,
        ]
          .join(" ")
          .toLowerCase()

        if (!searchableText.includes(searchTerm)) {
          return false
        }
      }

      if (filters.categories.length > 0) {
        let productCategories: string[] = []
        if (Array.isArray(product.categories)) {
          productCategories = product.categories.map((c: any) =>
            (typeof c === "string" ? c : c.name || "").trim().toLowerCase(),
          )
        } else if (product.category_name) {
          productCategories = [product.category_name.trim().toLowerCase()]
        }
        const hasMatchingCategory = filters.categories.some((selectedCategory) =>
          productCategories.includes(selectedCategory.trim().toLowerCase()),
        )
        if (!hasMatchingCategory) return false
      }

      if (product.price < filters.priceRange[0] || product.price > filters.priceRange[1]) return false
      if (filters.materials.length > 0 && !filters.materials.includes(product.material || "")) return false
      if (filters.brands.length > 0 && !filters.brands.includes(product.brand || "")) return false
      if (filters.roomTypes.length > 0 && !filters.roomTypes.includes(product.room_type || "")) return false
      if (filters.rating > 0 && (product.average_rating || 0) < filters.rating) return false
      if (filters.inStockOnly && product.stock_quantity === 0 && !product.continue_selling) return false

      return true
    })

    const sorted = [...filtered]
    switch (sortBy) {
      case "price-low-high":
        sorted.sort((a, b) => a.price - b.price)
        break
      case "price-high-low":
        sorted.sort((a, b) => b.price - a.price)
        break
      case "rating":
        sorted.sort((a, b) => (b.average_rating || 0) - (a.average_rating || 0))
        break
      case "popularity":
        sorted.sort((a, b) => (b.review_count || 0) - (a.review_count || 0))
        break
      case "latest":
      default:
        sorted.sort((a, b) => (b.is_latest ? 1 : 0) - (a.is_latest ? 1 : 0))
        break
    }

    return sorted.map(transformProduct)
  }, [allProducts, filters, sortBy])

  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / itemsPerPage))
  const startIndex = (currentPage - 1) * itemsPerPage
  const paginatedProducts = filteredProducts.slice(startIndex, startIndex + itemsPerPage)

  const handleFiltersChange = (newFilters: Omit<typeof filters, "search"> & { search?: string }) => {
    const mergedFilters = {
      ...newFilters,
      search: newFilters.search ?? filters.search,
    }
    setFilters(mergedFilters)
    setCurrentPage(1)
    updateURL(mergedFilters, 1, sortBy, viewMode, itemsPerPage)
  }

  const handleRemoveFilter = (filterType: string, value?: string) => {
    const newFilters = { ...filters }
    switch (filterType) {
      case "categories":
        newFilters.categories = newFilters.categories.filter((item) => item !== value)
        break
      case "materials":
        newFilters.materials = newFilters.materials.filter((item) => item !== value)
        break
      case "brands":
        newFilters.brands = newFilters.brands.filter((item) => item !== value)
        break
      case "roomTypes":
        newFilters.roomTypes = newFilters.roomTypes.filter((item) => item !== value)
        break
      case "priceRange":
        newFilters.priceRange = [0, 500000]
        break
      case "rating":
        newFilters.rating = 0
        break
      case "inStockOnly":
        newFilters.inStockOnly = false
        break
      case "search":
        newFilters.search = ""
        break
    }
    handleFiltersChange(newFilters)
  }

  const handleClearAllFilters = () => {
    handleFiltersChange({
      categories: [],
      priceRange: [0, 500000],
      materials: [],
      brands: [],
      roomTypes: [],
      rating: 0,
      inStockOnly: false,
      search: "",
    })
  }

  const baseUrl = (process.env.NEXT_PUBLIC_BASE_URL || "https://revivefurniture.pk").replace(/\/$/, "")
  const breadcrumbSchema = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: `${baseUrl}/` },
      ...(breadcrumbLabel !== "Shop"
        ? [{ "@type": "ListItem", position: 2, name: "Shop", item: `${baseUrl}/shop` }]
        : []),
      {
        "@type": "ListItem",
        position: breadcrumbLabel !== "Shop" ? 3 : 2,
        name: breadcrumbLabel,
        item: canonicalUrl,
      },
    ],
  }

  const collectionSchema = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: pageTitle,
    url: canonicalUrl,
    description: pageDescription,
    numberOfItems: filteredProducts.length,
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: filteredProducts.length,
      itemListElement: paginatedProducts.map((p, idx) => ({
        "@type": "ListItem",
        position: idx + 1,
        url: `${baseUrl}/product/${p.slug}`,
        name: p.name,
      })),
    },
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumbSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(collectionSchema) }}
      />

      {showHeroSlider && <HeroSlider />}

      {/* Server-rendered Header, Breadcrumbs & H1 */}
      <div className="bg-white border-b border-gray-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <nav aria-label="Breadcrumb" className="flex items-center space-x-2 text-sm text-gray-500 mb-3">
            <Link href="/" className="hover:text-[#C53D39]">
              Home
            </Link>
            <span>/</span>
            {breadcrumbLabel !== "Shop" && (
              <>
                <Link href="/shop" className="hover:text-[#C53D39]">
                  Shop
                </Link>
                <span>/</span>
              </>
            )}
            <span className="text-gray-900">{breadcrumbLabel}</span>
          </nav>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 font-poppins">{pageTitle}</h1>
          <p className="text-sm sm:text-base text-gray-600 mt-1.5 max-w-3xl">{pageDescription}</p>
          {relatedCategoryLinks.length > 0 && (
            <div className="flex flex-wrap gap-2 mt-4">
              {relatedCategoryLinks.map((lnk) => (
                <Link
                  key={lnk.href}
                  href={lnk.href}
                  className="text-xs sm:text-sm px-3 py-1.5 rounded-full bg-gray-100 text-gray-800 hover:bg-[#C53D39]/10 hover:text-[#C53D39] transition-colors"
                >
                  {lnk.label}
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="flex">
        {sidebarVisible && (
          <div className="hidden lg:block">
            <FiltersSidebar filters={filters} onFiltersChange={handleFiltersChange} products={allProducts} />
          </div>
        )}

        {mobileFiltersOpen && (
          <div className="lg:hidden fixed inset-0 z-50 flex">
            <div className="fixed inset-0 bg-black bg-opacity-50" onClick={() => setMobileFiltersOpen(false)} />
            <div className="relative bg-white w-80 max-w-[85vw] h-full overflow-y-auto">
              <div className="p-4 border-b border-gray-200 flex items-center justify-between">
                <h2 className="text-lg font-semibold">Filters</h2>
                <button
                  type="button"
                  onClick={() => setMobileFiltersOpen(false)}
                  className="p-2 hover:bg-gray-100 rounded-full"
                  aria-label="Close filters"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <FiltersSidebar filters={filters} onFiltersChange={handleFiltersChange} products={allProducts} />
            </div>
          </div>
        )}

        <div className="flex-1 min-w-0">
          <FilterTags filters={filters} onRemoveFilter={handleRemoveFilter} onClearAll={handleClearAllFilters} />

          <div className="flex w-full">
            <div className="flex items-center bg-white border-b border-gray-200 lg:hidden flex-shrink-0">
              <button
                type="button"
                onClick={() => setMobileFiltersOpen(true)}
                className="p-3 sm:p-4 hover:bg-gray-50 transition-colors border-r border-gray-200"
                title="Show Filters"
                aria-label="Show Filters"
              >
                <svg className="w-4 h-4 sm:w-5 sm:h-5 text-gray-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z"
                  />
                </svg>
              </button>
            </div>

            <div className="hidden lg:flex items-center bg-white border-b border-gray-200 flex-shrink-0">
              <button
                type="button"
                onClick={() => setSidebarVisible(!sidebarVisible)}
                className="p-4 hover:bg-gray-50 transition-colors border-r border-gray-200"
                title={sidebarVisible ? "Hide Filters" : "Show Filters"}
                aria-label={sidebarVisible ? "Hide Filters" : "Show Filters"}
              >
                {sidebarVisible ? <ChevronLeft className="w-5 h-5 text-gray-600" /> : <ChevronRight className="w-5 h-5 text-gray-600" />}
              </button>
            </div>

            <div className="flex-1 min-w-0">
              <ProductToolbar
                viewMode={viewMode}
                onViewModeChange={(v) => {
                  setViewMode(v)
                  updateURL(filters, currentPage, sortBy, v, itemsPerPage)
                }}
                sortBy={sortBy}
                onSortChange={(s) => {
                  setSortBy(s)
                  updateURL(filters, currentPage, s, viewMode, itemsPerPage)
                }}
                itemsPerPage={itemsPerPage}
                onItemsPerPageChange={(n) => {
                  setItemsPerPage(n)
                  setCurrentPage(1)
                  updateURL(filters, 1, sortBy, viewMode, n)
                }}
                totalResults={filteredProducts.length}
                currentPage={currentPage}
              />
            </div>

            <div className="flex items-center bg-white border-b border-gray-200 flex-shrink-0">
              <Button
                onClick={fetchProducts}
                variant="ghost"
                size="sm"
                disabled={refreshing}
                className="m-1 sm:m-2 p-2 sm:p-3"
                aria-label="Refresh products"
              >
                <RefreshCw className={`w-3 h-3 sm:w-4 sm:h-4 ${refreshing ? "animate-spin" : ""}`} />
              </Button>
            </div>
          </div>

          <div className="p-2 sm:p-4 lg:p-6">
            {allProducts.length === 0 ? (
              <div className="text-center py-12">
                <p className="text-gray-500 text-lg mb-4">No products available at the moment.</p>
                <Button onClick={fetchProducts} variant="outline">
                  <RefreshCw className="w-4 h-4 mr-2" />
                  Refresh Products
                </Button>
              </div>
            ) : paginatedProducts.length === 0 ? (
              <div className="text-center py-12 bg-white rounded-lg border px-4">
                <p className="text-gray-600 text-lg mb-2">
                  {emptyMessage || "No products found matching your criteria."}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-3 mt-4">
                  <Button onClick={handleClearAllFilters} variant="outline">
                    Clear all filters
                  </Button>
                  <Link href="/shop">
                    <Button variant="ghost">Browse All Furniture</Button>
                  </Link>
                </div>
              </div>
            ) : (
              <>
                {viewMode === "grid" ? (
                  <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-3 xl:grid-cols-4 gap-2 sm:gap-3 md:gap-4 lg:gap-6">
                    {paginatedProducts.map((product) => (
                      <ProductCard
                        key={product.id}
                        product={product}
                        onQuickView={(p) => {
                          setSelectedProduct(p)
                          setIsQuickViewOpen(true)
                        }}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="space-y-3 sm:space-y-4">
                    {paginatedProducts.map((product) => (
                      <ProductListCard
                        key={product.id}
                        product={product}
                        onQuickView={(p) => {
                          setSelectedProduct(p)
                          setIsQuickViewOpen(true)
                        }}
                        onAddToCart={() => {}}
                      />
                    ))}
                  </div>
                )}

                <Pagination
                  currentPage={currentPage}
                  totalPages={totalPages}
                  onPageChange={(p) => {
                    setCurrentPage(p)
                    updateURL(filters, p, sortBy, viewMode, itemsPerPage)
                  }}
                  itemsPerPage={itemsPerPage}
                  onItemsPerPageChange={(n) => {
                    setItemsPerPage(n)
                    setCurrentPage(1)
                    updateURL(filters, 1, sortBy, viewMode, n)
                  }}
                />
              </>
            )}
          </div>
        </div>
      </div>

      <QuickViewModal
        product={selectedProduct}
        isOpen={isQuickViewOpen}
        onClose={() => {
          setIsQuickViewOpen(false)
          setSelectedProduct(null)
        }}
      />
    </div>
  )
}

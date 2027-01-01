"use client"

import { useState, useMemo } from "react"
import Link from "next/link"
import { ArrowLeft, ChevronDown, Grid, List, SlidersHorizontal, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { FiltersSidebar } from "@/components/shop/filters-sidebar"
import { FilterTags } from "@/components/shop/filter-tags"
import { ProductCard } from "@/components/product-card"
import { QuickViewModal } from "@/components/quick-view-modal"
import { Pagination } from "@/components/shop/pagination"
import type { ResolvedCategorySeo } from "@/lib/seo/resolve-active-seo"

export interface CategoryPageProduct {
  id: string
  slug: string
  name: string
  price: number
  compare_price?: number | null
  images: string[]
  category_id: string
  category_name: string
  categories: Array<{ id: string; name: string; slug: string }>
  material: string
  brand: string
  average_rating: number
  review_count: number
  stock_quantity: number
  continue_selling: boolean
  tags: string[]
  is_featured: boolean
  is_trending: boolean
  is_best_seller: boolean
  is_hot_selling: boolean
  is_deal_of_day: boolean
  is_latest: boolean
  description: string
  short_description: string
  room_type: string
  room_type_slug?: string
}

export interface CategoryPageData {
  id: string
  name: string
  slug: string
  description: string
  image_url: string
  parent_id: string | null
  product_count: number
  seo: ResolvedCategorySeo
}

interface CategoryPageClientProps {
  initialCategory: CategoryPageData
  initialProducts: CategoryPageProduct[]
}

function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c")
}

export default function CategoryPageClient({
  initialCategory,
  initialProducts,
}: CategoryPageClientProps) {
  const category = initialCategory
  const products = initialProducts
  const [sidebarVisible, setSidebarVisible] = useState(false)
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false)
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid")
  const [sortBy, setSortBy] = useState("featured")
  const [itemsPerPage, setItemsPerPage] = useState(12)
  const [currentPage, setCurrentPage] = useState(1)
  const [quickViewProduct, setQuickViewProduct] = useState<any>(null)

  const [filters, setFilters] = useState({
    categories: [] as string[],
    priceRange: [0, 500000] as [number, number],
    materials: [] as string[],
    brands: [] as string[],
    roomTypes: [] as string[],
    rating: 0,
    inStockOnly: false,
  })

  const filteredProducts = useMemo(() => {
    const filtered = products.filter((product) => {
      if (filters.categories.length > 0) {
        const productCats = (product.categories || []).map((c) => c.name.toLowerCase())
        if (product.category_name) productCats.push(product.category_name.toLowerCase())
        if (!filters.categories.some((sel) => productCats.includes(sel.toLowerCase()))) {
          return false
        }
      }
      if (product.price < filters.priceRange[0] || product.price > filters.priceRange[1]) {
        return false
      }
      if (filters.materials.length > 0 && !filters.materials.includes(product.material || "")) {
        return false
      }
      if (filters.brands.length > 0 && !filters.brands.includes(product.brand || "")) {
        return false
      }
      if (filters.roomTypes.length > 0 && !filters.roomTypes.includes(product.room_type || "")) {
        return false
      }
      if (filters.rating > 0 && (product.average_rating || 0) < filters.rating) {
        return false
      }
      if (filters.inStockOnly && product.stock_quantity <= 0 && !product.continue_selling) {
        return false
      }
      return true
    })

    const sorted = [...filtered]
    switch (sortBy) {
      case "price-low":
        sorted.sort((a, b) => a.price - b.price)
        break
      case "price-high":
        sorted.sort((a, b) => b.price - a.price)
        break
      case "rating":
        sorted.sort((a, b) => b.average_rating - a.average_rating)
        break
      case "newest":
        sorted.sort((a, b) => (b.is_latest ? 1 : 0) - (a.is_latest ? 1 : 0))
        break
      case "name":
        sorted.sort((a, b) => a.name.localeCompare(b.name))
        break
      default:
        sorted.sort((a, b) => (b.is_featured ? 1 : 0) - (a.is_featured ? 1 : 0))
    }
    return sorted
  }, [products, filters, sortBy])

  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / itemsPerPage))
  const startIndex = (currentPage - 1) * itemsPerPage
  const paginatedProducts = filteredProducts.slice(startIndex, startIndex + itemsPerPage)

  const handleFiltersChange = (newFilters: typeof filters) => {
    setFilters(newFilters)
    setCurrentPage(1)
  }

  const handleRemoveFilter = (filterType: string, value?: string) => {
    const next = { ...filters }
    switch (filterType) {
      case "categories":
        next.categories = value ? next.categories.filter((c) => c !== value) : []
        break
      case "priceRange":
        next.priceRange = [0, 500000]
        break
      case "materials":
        next.materials = value ? next.materials.filter((m) => m !== value) : []
        break
      case "brands":
        next.brands = value ? next.brands.filter((b) => b !== value) : []
        break
      case "roomTypes":
        next.roomTypes = value ? next.roomTypes.filter((r) => r !== value) : []
        break
      case "rating":
        next.rating = 0
        break
      case "inStockOnly":
        next.inStockOnly = false
        break
    }
    setFilters(next)
    setCurrentPage(1)
  }

  const handleClearAllFilters = () => {
    setFilters({
      categories: [],
      priceRange: [0, 500000],
      materials: [],
      brands: [],
      roomTypes: [],
      rating: 0,
      inStockOnly: false,
    })
    setCurrentPage(1)
  }

  const baseUrl = (process.env.NEXT_PUBLIC_BASE_URL || "https://revivefurniture.pk").replace(/\/$/, "")
  const canonicalUrl = category.seo.canonicalUrl || `${baseUrl}/category/${category.slug}`
  const validFaqs = (category.seo.faqs || []).filter(
    (f) => f && typeof f.question === "string" && f.question.trim() && typeof f.answer === "string" && f.answer.trim(),
  )

  const breadcrumbSchema = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: `${baseUrl}/` },
      { "@type": "ListItem", position: 2, name: "Shop", item: `${baseUrl}/shop` },
      { "@type": "ListItem", position: 3, name: category.name, item: canonicalUrl },
    ],
  }

  const collectionSchema = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: category.name,
    url: canonicalUrl,
    description: category.seo.shortIntro || category.seo.metaDescription || category.description || category.name,
    numberOfItems: products.length,
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: products.length,
      itemListElement: products.slice(0, 24).map((p, idx) => ({
        "@type": "ListItem",
        position: idx + 1,
        url: `${baseUrl}/product/${p.slug}`,
        name: p.name,
      })),
    },
  }

  const faqSchema =
    validFaqs.length > 0
      ? {
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: validFaqs.map((f) => ({
            "@type": "Question",
            name: f.question.trim(),
            acceptedAnswer: {
              "@type": "Answer",
              text: f.answer.trim(),
            },
          })),
        }
      : null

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
      {faqSchema && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(faqSchema) }}
        />
      )}

      {/* Category Header */}
      <div className="bg-white border-b">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          <nav aria-label="Breadcrumb" className="flex items-center space-x-2 text-sm text-gray-500 mb-4">
            <Link href="/" className="hover:text-[#C53D39]">
              Home
            </Link>
            <span>/</span>
            <Link href="/shop" className="hover:text-[#C53D39]">
              Shop
            </Link>
            <span>/</span>
            <span className="text-gray-900">{category.name}</span>
          </nav>

          <div className="flex items-center justify-between flex-wrap gap-4">
            <div className="max-w-3xl">
              <h1 className="text-3xl font-bold text-gray-900 font-poppins">{category.name}</h1>
              {(category.seo.shortIntro || category.description) && (
                <p className="text-gray-600 mt-2 font-poppins leading-relaxed">
                  {category.seo.shortIntro || category.description}
                </p>
              )}
              <p className="text-sm text-gray-500 mt-2">
                {filteredProducts.length} {filteredProducts.length === 1 ? "product" : "products"} available
              </p>
            </div>
            <Link href="/shop">
              <Button variant="outline">
                <ArrowLeft className="w-4 h-4 mr-2" />
                All Products
              </Button>
            </Link>
          </div>
        </div>
      </div>

      <div className="flex">
        {/* Desktop Filters Sidebar */}
        {sidebarVisible && (
          <div className="hidden lg:block">
            <FiltersSidebar filters={filters} onFiltersChange={handleFiltersChange} products={products} />
          </div>
        )}

        {/* Mobile Filters Sidebar */}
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
              <FiltersSidebar filters={filters} onFiltersChange={handleFiltersChange} products={products} />
            </div>
          </div>
        )}

        <div className="flex-1 min-w-0">
          <FilterTags filters={filters} onRemoveFilter={handleRemoveFilter} onClearAll={handleClearAllFilters} />

          {/* Toolbar */}
          <div className="bg-white border-b border-gray-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="lg:hidden"
                onClick={() => setMobileFiltersOpen(true)}
              >
                <SlidersHorizontal className="w-4 h-4 mr-2" />
                Filters
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="hidden lg:inline-flex"
                onClick={() => setSidebarVisible((prev) => !prev)}
              >
                <SlidersHorizontal className="w-4 h-4 mr-2" />
                {sidebarVisible ? "Hide Filters" : "Show Filters"}
              </Button>
              <span className="text-sm text-gray-600">
                Showing {filteredProducts.length === 0 ? 0 : startIndex + 1}–
                {Math.min(startIndex + itemsPerPage, filteredProducts.length)} of {filteredProducts.length}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <Select value={sortBy} onValueChange={setSortBy}>
                <SelectTrigger className="w-44 h-9">
                  <SelectValue placeholder="Sort by" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="featured">Featured</SelectItem>
                  <SelectItem value="price-low">Price: Low to High</SelectItem>
                  <SelectItem value="price-high">Price: High to Low</SelectItem>
                  <SelectItem value="rating">Highest Rated</SelectItem>
                  <SelectItem value="newest">Newest</SelectItem>
                  <SelectItem value="name">Name: A to Z</SelectItem>
                </SelectContent>
              </Select>

              <Select
                value={String(itemsPerPage)}
                onValueChange={(val) => {
                  setItemsPerPage(Number(val))
                  setCurrentPage(1)
                }}
              >
                <SelectTrigger className="w-24 h-9">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="12">12</SelectItem>
                  <SelectItem value="24">24</SelectItem>
                  <SelectItem value="48">48</SelectItem>
                </SelectContent>
              </Select>

              <div className="hidden sm:flex items-center border rounded-md overflow-hidden">
                <button
                  type="button"
                  onClick={() => setViewMode("grid")}
                  className={`p-2 ${viewMode === "grid" ? "bg-[#C53D39] text-white" : "text-gray-600 hover:bg-gray-100"}`}
                  aria-label="Grid view"
                >
                  <Grid className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("list")}
                  className={`p-2 ${viewMode === "list" ? "bg-[#C53D39] text-white" : "text-gray-600 hover:bg-gray-100"}`}
                  aria-label="List view"
                >
                  <List className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Product Grid */}
          <div className="p-4 sm:p-6 max-w-7xl mx-auto">
            {paginatedProducts.length > 0 ? (
              <div
                className={
                  viewMode === "grid"
                    ? "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6"
                    : "space-y-4"
                }
              >
                {paginatedProducts.map((product) => {
                  const images = Array.isArray(product.images) ? product.images : []
                  const cardProduct = {
                    id: product.id,
                    slug: product.slug,
                    name: product.name,
                    price: product.price,
                    originalPrice: product.compare_price ?? undefined,
                    image: images[0] || "/placeholder.svg?height=400&width=400",
                    hoverImage: images[1] || images[0],
                    description: product.short_description || product.description || "",
                    average_rating: product.average_rating || 0,
                    rating: product.average_rating || 0,
                    review_count: product.review_count || 0,
                    reviews: product.review_count || 0,
                    isSoldOut: !(product.stock_quantity > 0 || product.continue_selling),
                    inStock: product.stock_quantity > 0 || product.continue_selling,
                    category: product.category_name || category.name,
                    material: product.material || "",
                    brand: "Revive Furniture",
                  }
                  return (
                    <ProductCard
                      key={product.id}
                      product={cardProduct}
                      onQuickView={(p) => setQuickViewProduct(p)}
                    />
                  )
                })}
              </div>
            ) : (
              <div className="text-center py-12 bg-white rounded-lg border">
                {products.length === 0 ? (
                  <>
                    <p className="text-gray-600 text-lg mb-2">No products are currently listed in {category.name}.</p>
                    <p className="text-sm text-gray-500 mb-4">Explore other collections across our store.</p>
                    <Link href="/shop">
                      <Button variant="outline">Browse All Furniture</Button>
                    </Link>
                  </>
                ) : (
                  <>
                    <p className="text-gray-500 text-lg mb-4">No products found matching your criteria.</p>
                    <Button onClick={handleClearAllFilters} variant="outline">
                      Clear All Filters
                    </Button>
                  </>
                )}
              </div>
            )}

            {/* Pagination */}
            {totalPages > 1 && (
              <Pagination
                currentPage={currentPage}
                totalPages={totalPages}
                onPageChange={(page) => setCurrentPage(page)}
                itemsPerPage={itemsPerPage}
                onItemsPerPageChange={(items) => {
                  setItemsPerPage(items)
                  setCurrentPage(1)
                }}
              />
            )}

            {/* Server-rendered category buying guide & internal links */}
            {(category.seo.seoContentHtml || (category.seo.internalLinks && category.seo.internalLinks.length > 0)) && (
              <section className="mt-10 bg-white border border-gray-200 rounded-xl p-6 sm:p-8 space-y-6">
                {category.seo.seoContentHtml && (
                  <div
                    className="prose prose-sm sm:prose max-w-none text-gray-700"
                    dangerouslySetInnerHTML={{ __html: category.seo.seoContentHtml }}
                  />
                )}
                {category.seo.internalLinks && category.seo.internalLinks.length > 0 && (
                  <div className="border-t pt-4">
                    <h2 className="text-base font-semibold text-gray-900 mb-3">Related Collections & Guides</h2>
                    <div className="flex flex-wrap gap-2">
                      {category.seo.internalLinks.map((lnk, idx) => (
                        <Link
                          key={`${lnk.targetUrl}-${idx}`}
                          href={lnk.targetUrl}
                          className="text-sm px-3 py-1.5 rounded-full bg-gray-100 hover:bg-[#C53D39]/10 hover:text-[#C53D39] transition-colors"
                        >
                          {lnk.anchorText || lnk.targetTitle || lnk.targetUrl}
                        </Link>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* Visible SSR FAQs (matches FAQPage JSON-LD 1:1) */}
            {validFaqs.length > 0 && (
              <section
                id="category-faqs"
                className="mt-8 bg-white border border-gray-200 rounded-xl p-6 sm:p-8"
              >
                <h2 className="text-xl font-bold text-gray-900 mb-4 font-poppins">
                  Frequently Asked Questions
                </h2>
                <div className="divide-y divide-gray-200">
                  {validFaqs.map((faq, idx) => (
                    <details key={`${faq.question}-${idx}`} open className="group py-4 first:pt-0 last:pb-0">
                      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold text-gray-900">
                        <span>{faq.question}</span>
                        <ChevronDown className="h-4 w-4 shrink-0 text-gray-500 transition-transform group-open:rotate-180" />
                      </summary>
                      <p className="mt-2 text-sm text-gray-600 leading-relaxed">{faq.answer}</p>
                    </details>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      </div>

      <QuickViewModal
        product={quickViewProduct}
        isOpen={Boolean(quickViewProduct)}
        onClose={() => setQuickViewProduct(null)}
      />
    </div>
  )
}

"use client"

import { useState, useEffect } from "react"
import Link from "next/link"
import { useParams } from "next/navigation"
import { ProductCard } from "@/components/product-card"
import { FiltersSidebar } from "@/components/shop/filters-sidebar"
import { ProductToolbar } from "@/components/shop/product-toolbar"
import { FilterTags } from "@/components/shop/filter-tags"
import { Pagination } from "@/components/shop/pagination"
import { ChevronDown, ChevronLeft, ChevronRight, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { sanitizeSeoHtmlSafe } from "@/lib/seo/html-sanitizer"
import { buildValidatedCollectionJsonLd, buildValidatedFaqJsonLd } from "@/lib/seo/technical-audit"
import type { ResolvedCategorySeo } from "@/lib/seo/resolve-active-seo"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"

interface Product {
  id: string
  slug?: string
  name: string
  price: number
  compare_price?: number
  images: string | string[]
  category_name: string
  material: string
  color: string
  brand: string
  average_rating: number
  review_count: number
  stock_quantity: number
  tags: string | string[]
  is_featured: boolean
  is_trending: boolean
  is_best_seller: boolean
  is_hot_selling: boolean
  is_deal_of_day: boolean
  is_latest: boolean
  description: string
  short_description: string
  room_type: string
  room_type_slug: string
}

interface Category {
  id: string
  name: string
  slug: string
  description: string
  image_url: string
  product_count?: number
  seo?: ResolvedCategorySeo
}

export default function CategoryPage() {
  const params = useParams()
  const categorySlug = params.slug as string

  const [category, setCategory] = useState<Category | null>(null)
  const [products, setProducts] = useState<Product[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0)
  const [filters, setFilters] = useState({
    categories: [] as string[],
    priceRange: [0, 500000] as [number, number],
    materials: [] as string[],
    colors: [] as string[],
    brands: [] as string[],
    rating: 0,
    inStockOnly: false,
    roomTypes: [] as string[],
    search: "",
  })

  const [viewMode, setViewMode] = useState<"grid" | "list">("grid")
  const [sortBy, setSortBy] = useState("latest")
  const [itemsPerPage, setItemsPerPage] = useState(12)
  const [currentPage, setCurrentPage] = useState(1)
  const [sidebarVisible, setSidebarVisible] = useState(true)

  useEffect(() => {
    if (categorySlug) {
      fetchCategoryAndProducts()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categorySlug])

  const fetchCategoryAndProducts = async (showRefreshLoader = false) => {
    if (showRefreshLoader) {
      setRefreshing(true)
    } else {
      setLoading(true)
    }

    try {
      const [categoryResponse, productsResponse] = await Promise.all([
        fetch(`/api/categories/${encodeURIComponent(categorySlug)}`),
        fetch(`/api/products?category=${encodeURIComponent(categorySlug)}`),
      ])

      let resolvedCategory: Category | null = null
      if (categoryResponse.ok) {
        const categoryData = await categoryResponse.json()
        if (categoryData.success && categoryData.category) {
          resolvedCategory = categoryData.category
        }
      }

      if (!resolvedCategory) {
        const fallbackRes = await fetch("/api/categories")
        const fallbackData = await fallbackRes.json()
        if (fallbackData.success && Array.isArray(fallbackData.categories)) {
          resolvedCategory = fallbackData.categories.find((cat: Category) => cat.slug === categorySlug) || null
        }
      }

      setCategory(resolvedCategory)

      const productsData = await productsResponse.json()
      if (productsData.success && productsData.products) {
        setProducts(productsData.products)
      } else {
        setProducts([])
      }
    } catch (error) {
      console.error("Failed to fetch category data:", error)
      setProducts([])
      setCategory(null)
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }

  const handleRefresh = () => {
    fetchCategoryAndProducts(true)
  }

  const transformProduct = (product: Product) => {
    const getProductImages = (images: string | string[]) => {
      if (typeof images === "string") {
        try {
          const parsed = JSON.parse(images)
          return Array.isArray(parsed) ? parsed : [images]
        } catch {
          return [images]
        }
      }
      return Array.isArray(images) ? images : []
    }

    const productImages = getProductImages(product.images)

    return {
      id: product.id,
      slug: product.slug || String(product.id),
      name: product.name,
      price: product.price,
      originalPrice: product.compare_price,
      image: productImages.length > 0 ? productImages[0] : "/placeholder.svg?height=400&width=400",
      hoverImage: productImages.length > 1 ? productImages[1] : productImages[0],
      category: product.category_name || "",
      material: product.material || "",
      color: product.color || "",
      brand: product.brand || "",
      rating: product.average_rating || 0,
      reviews: product.review_count || 0,
      inStock: product.stock_quantity > 0,
      stockQuantity: product.stock_quantity || 0,
      isNew: product.is_latest,
      isSale: !!product.compare_price && product.compare_price > product.price,
      description: product.description || product.short_description || "",
      roomType: product.room_type || "",
    }
  }

  const filteredProducts = products
    .filter((product) => {
      if (filters.priceRange[0] > 0 || filters.priceRange[1] < 500000) {
        if (product.price < filters.priceRange[0] || product.price > filters.priceRange[1]) {
          return false
        }
      }

      if (filters.materials.length > 0 && !filters.materials.includes(product.material || "")) {
        return false
      }

      if (filters.colors.length > 0 && !filters.colors.includes(product.color || "")) {
        return false
      }

      if (filters.brands.length > 0 && !filters.brands.includes(product.brand || "")) {
        return false
      }

      if (filters.rating > 0 && (product.average_rating || 0) < filters.rating) {
        return false
      }

      if (filters.inStockOnly && product.stock_quantity === 0) {
        return false
      }

      return true
    })
    .sort((a, b) => {
      if (sortBy === "price-low") return Number(a.price || 0) - Number(b.price || 0)
      if (sortBy === "price-high") return Number(b.price || 0) - Number(a.price || 0)
      if (sortBy === "rating") return Number(b.average_rating || 0) - Number(a.average_rating || 0)
      return 0
    })
    .map(transformProduct)

  const totalPages = Math.ceil(filteredProducts.length / itemsPerPage)
  const startIndex = (currentPage - 1) * itemsPerPage
  const paginatedProducts = filteredProducts.slice(startIndex, startIndex + itemsPerPage)

  const handleFiltersChange = (newFilters: typeof filters) => {
    setFilters(newFilters)
    setCurrentPage(1)
  }

  const handleRemoveFilter = (filterType: string, value?: string) => {
    const newFilters = { ...filters }

    switch (filterType) {
      case "materials":
        newFilters.materials = newFilters.materials.filter((item) => item !== value)
        break
      case "colors":
        newFilters.colors = newFilters.colors.filter((item) => item !== value)
        break
      case "brands":
        newFilters.brands = newFilters.brands.filter((item) => item !== value)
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
    }

    handleFiltersChange(newFilters)
  }

  const handleClearAllFilters = () => {
    handleFiltersChange({
      categories: [],
      priceRange: [0, 500000],
      materials: [],
      colors: [],
      brands: [],
      roomTypes: [],
      rating: 0,
      inStockOnly: false,
      search: "",
    })
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <div className="w-8 h-8 border-4 border-[#C53D39] border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-gray-600 font-poppins">Loading category...</p>
        </div>
      </div>
    )
  }

  if (!category) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <h1 className="text-2xl font-bold text-gray-900 mb-4">Category Not Found</h1>
          <p className="text-gray-600 mb-6">The category you're looking for doesn't exist.</p>
          <Button asChild>
            <a href="/shop">Browse All Products</a>
          </Button>
        </div>
      </div>
    )
  }

  const resolvedSeo = category.seo
  const shortIntro = resolvedSeo?.shortIntro?.trim() || category.description?.trim() || ""
  const seoContentHtml = resolvedSeo?.seoContentHtml?.trim() || ""
  const faqs = Array.isArray(resolvedSeo?.faqs) ? resolvedSeo.faqs : []
  const internalLinks = Array.isArray(resolvedSeo?.internalLinks) ? resolvedSeo.internalLinks : []
  const relatedSearchTerms = Array.isArray(resolvedSeo?.relatedSearchTerms) ? resolvedSeo.relatedSearchTerms : []

  const baseUrl = (process.env.NEXT_PUBLIC_BASE_URL || "https://revivefurniture.pk").replace(/\/$/, "")
  const canonicalUrl = resolvedSeo?.canonicalUrl?.trim() || `${baseUrl}/category/${category.slug}`

  const collectionJsonLd = buildValidatedCollectionJsonLd({
    categoryId: category.id,
    name: category.name,
    slug: category.slug,
    description: category.description || "",
    imageUrl: category.image_url || "",
    parentId: null,
    isActive: true,
    categoryUrl: `${baseUrl}/category/${category.slug}`,
    seoSource: resolvedSeo?.seoSource || "manual",
    seoTitle: resolvedSeo?.seoTitle || "",
    metaDescription: resolvedSeo?.metaDescription || "",
    focusKeyword: resolvedSeo?.focusKeyword || "",
    secondaryKeywords: resolvedSeo?.secondaryKeywords || [],
    longTailKeywords: resolvedSeo?.longTailKeywords || [],
    semanticKeywords: resolvedSeo?.semanticKeywords || [],
    searchIntent: resolvedSeo?.searchIntent || "",
    shortIntro,
    seoContentHtml,
    faqs,
    relatedSearchTerms,
    canonicalUrl,
    ogTitle: resolvedSeo?.ogTitle || "",
    ogDescription: resolvedSeo?.ogDescription || "",
    ogImage: resolvedSeo?.ogImage || "",
    twitterTitle: resolvedSeo?.twitterTitle || "",
    twitterDescription: resolvedSeo?.twitterDescription || "",
    twitterImage: resolvedSeo?.twitterImage || "",
    robotsIndex: resolvedSeo?.robotsIndex !== false,
    robotsFollow: resolvedSeo?.robotsFollow !== false,
    internalLinks,
    productCount: products.length,
    sampleProducts: products
      .filter((p) => Boolean(p.slug))
      .slice(0, 12)
      .map((p) => ({
        id: String(p.id),
        name: p.name,
        slug: String(p.slug),
        price: Number(p.price || 0),
        material: p.material || null,
        color: p.color || null,
      })),
  })

  const breadcrumbSchema = {
    "@context": "https://schema.org/",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: `${baseUrl}/` },
      { "@type": "ListItem", position: 2, name: "Shop", item: `${baseUrl}/shop` },
      { "@type": "ListItem", position: 3, name: category.name, item: canonicalUrl },
    ],
  }

  const faqSchema = buildValidatedFaqJsonLd(faqs)
  const combinedSchema = [collectionJsonLd, breadcrumbSchema, ...(faqSchema ? [faqSchema] : [])]

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(combinedSchema),
        }}
      />

      <div className="min-h-screen bg-gray-50">
        {/* Breadcrumb */}
        <div className="bg-white border-b border-gray-200">
          <div className="container mx-auto px-4 py-4">
            <Breadcrumb>
              <BreadcrumbList>
                <BreadcrumbItem>
                  <BreadcrumbLink href="/">Home</BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator />
                <BreadcrumbItem>
                  <BreadcrumbLink href="/shop">Shop</BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator />
                <BreadcrumbItem>
                  <BreadcrumbPage>{category.name}</BreadcrumbPage>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>
          </div>
        </div>

        {/* Category Header */}
        <div className="bg-white border-b border-gray-200">
          <div className="container mx-auto px-4 py-8">
            <div className="flex items-start space-x-6">
              {category.image_url && (
                <div className="w-24 h-24 bg-gray-100 rounded-lg overflow-hidden flex-shrink-0">
                  <img
                    src={category.image_url || "/placeholder.svg"}
                    alt={category.name}
                    className="w-full h-full object-cover"
                  />
                </div>
              )}
              <div className="max-w-3xl">
                <h1 className="text-3xl font-bold text-gray-900 font-montserrat mb-2">{category.name}</h1>
                {shortIntro && <p className="text-gray-600 font-poppins leading-relaxed mb-2">{shortIntro}</p>}
                <p className="text-sm text-gray-500 font-poppins">{products.length} products</p>
              </div>
            </div>
          </div>
        </div>

        <div className="flex">
          {/* Filters Sidebar */}
          {sidebarVisible && (
            <div className="hidden lg:block">
              <FiltersSidebar
                filters={filters}
                onFiltersChange={(newFilters) => handleFiltersChange({ ...newFilters, search: filters.search })}
              />
            </div>
          )}

          {/* Main Content */}
          <div className="flex-1 min-w-0">
            {/* Filter Tags */}
            <FilterTags filters={filters} onRemoveFilter={handleRemoveFilter} onClearAll={handleClearAllFilters} />

            {/* Product Toolbar */}
            <div className="flex">
              <div className="hidden lg:flex items-center bg-white border-b border-gray-200">
                <button
                  onClick={() => setSidebarVisible(!sidebarVisible)}
                  className="p-4 hover:bg-gray-50 transition-colors border-r border-gray-200"
                  title={sidebarVisible ? "Hide Filters" : "Show Filters"}
                >
                  {sidebarVisible ? (
                    <ChevronLeft className="w-5 h-5 text-gray-600" />
                  ) : (
                    <ChevronRight className="w-5 h-5 text-gray-600" />
                  )}
                </button>
              </div>

              <div className="flex-1">
                <ProductToolbar
                  viewMode={viewMode}
                  onViewModeChange={setViewMode}
                  sortBy={sortBy}
                  onSortChange={setSortBy}
                  itemsPerPage={itemsPerPage}
                  onItemsPerPageChange={setItemsPerPage}
                  totalResults={filteredProducts.length}
                  currentPage={currentPage}
                />
              </div>

              <div className="flex items-center bg-white border-b border-gray-200">
                <Button onClick={handleRefresh} variant="ghost" size="sm" disabled={refreshing} className="m-2">
                  <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} />
                </Button>
              </div>
            </div>

            {/* Products Grid */}
            <div className="p-6 space-y-12">
              {paginatedProducts.length === 0 ? (
                <div className="text-center py-12">
                  <p className="text-gray-500 text-lg mb-4">No products found in this category.</p>
                  <Button onClick={handleClearAllFilters} variant="outline">
                    Clear Filters
                  </Button>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
                    {paginatedProducts.map((product) => (
                      <ProductCard key={product.id} product={product} onQuickView={() => {}} />
                    ))}
                  </div>

                  {/* Pagination */}
                  <Pagination
                    currentPage={currentPage}
                    totalPages={totalPages}
                    onPageChange={setCurrentPage}
                    itemsPerPage={itemsPerPage}
                    onItemsPerPageChange={setItemsPerPage}
                  />
                </>
              )}

              {/* Category Buying Guide, FAQs & Related Links */}
              {(seoContentHtml || faqs.length > 0 || internalLinks.length > 0 || relatedSearchTerms.length > 0) && (
                <section className="bg-white rounded-xl border border-gray-200 p-6 md:p-8 space-y-8">
                  {seoContentHtml && (
                    <div
                      className="prose max-w-none text-gray-700 leading-relaxed space-y-3 [&_h2]:text-xl [&_h2]:font-bold [&_h2]:text-gray-900 [&_h2]:mt-5 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:text-gray-900 [&_h3]:mt-4 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5"
                      dangerouslySetInnerHTML={{ __html: sanitizeSeoHtmlSafe(seoContentHtml) }}
                    />
                  )}

                  {faqs.length > 0 && (
                    <div className="pt-6 border-t border-gray-200">
                      <h2 className="text-xl font-bold text-gray-900 mb-4 font-montserrat">
                        Frequently Asked Questions
                      </h2>
                      <div className="divide-y divide-gray-200 border border-gray-200 rounded-lg">
                        {faqs.map((faq, idx) => {
                          const isOpen = openFaqIndex === idx
                          return (
                            <div key={idx} className="bg-white first:rounded-t-lg last:rounded-b-lg">
                              <button
                                type="button"
                                onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                                className="w-full flex items-center justify-between gap-4 px-5 py-4 text-left font-medium text-gray-900 hover:bg-gray-50 transition-colors"
                              >
                                <span>{faq.question}</span>
                                <ChevronDown
                                  className={`w-4 h-4 text-gray-500 flex-shrink-0 transition-transform ${
                                    isOpen ? "rotate-180" : ""
                                  }`}
                                />
                              </button>
                              {isOpen && (
                                <div className="px-5 pb-4 text-sm text-gray-600 leading-relaxed">{faq.answer}</div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )}

                  {(internalLinks.length > 0 || relatedSearchTerms.length > 0) && (
                    <div className="pt-6 border-t border-gray-200 grid grid-cols-1 md:grid-cols-2 gap-6">
                      {internalLinks.length > 0 && (
                        <div>
                          <h3 className="text-sm font-semibold text-gray-900 mb-2">Explore Related Collections</h3>
                          <ul className="space-y-1.5 text-sm">
                            {internalLinks.map((lnk, idx) => (
                              <li key={`${lnk.targetUrl}-${idx}`}>
                                <Link href={lnk.targetUrl} className="text-[#C53D39] hover:underline font-medium">
                                  {lnk.anchorText || lnk.targetTitle}
                                </Link>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {relatedSearchTerms.length > 0 && (
                        <div>
                          <h3 className="text-sm font-semibold text-gray-900 mb-2">Related Searches</h3>
                          <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-gray-600">
                            {relatedSearchTerms.map((term, idx) => (
                              <Link
                                key={`${term}-${idx}`}
                                href={`/shop?search=${encodeURIComponent(term)}`}
                                className="hover:text-[#C53D39] hover:underline"
                              >
                                {term}
                              </Link>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </section>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  )
}

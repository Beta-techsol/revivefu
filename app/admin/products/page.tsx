"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import { Search, Filter, Plus, Eye, Edit, Trash2, ChevronDown, RefreshCw, X, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { ProductDetailModal } from "@/components/admin/product-detail-modal"
import { DeleteConfirmationModal } from "@/components/admin/delete-confirmation-modal"
import { useToast } from "@/hooks/use-toast"
import { BulkContinueSellingManager } from "@/components/admin/bulk-continue-selling-manager"
import Image from "next/image"
import Link from "next/link"

interface Product {
  id: string
  name: string
  price: number
  compare_price?: number
  category_name: string
  stock_quantity: number
  status: string
  images: string | string[]
  sku: string
  tags: string | string[]
  description: string
  material: string
  color: string
  brand: string
  continue_selling?: boolean
  track_quantity?: boolean
}

interface CategoryOption {
  id: string
  name: string
  slug: string
}

interface QueryState {
  page: number
  limit: number
  category: string
  status: string
  search: string
}

const DEFAULT_QUERY: QueryState = {
  page: 1,
  limit: 12,
  category: "all",
  status: "all",
  search: "",
}

export default function AdminProductsPage() {
  const [searchInput, setSearchInput] = useState("")
  const [query, setQuery] = useState<QueryState>(DEFAULT_QUERY)
  const [categories, setCategories] = useState<CategoryOption[]>([])
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid")
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null)
  const [deleteProductId, setDeleteProductId] = useState<string | null>(null)
  const [products, setProducts] = useState<Product[]>([])
  const [initialLoading, setInitialLoading] = useState(true)
  const [isFetching, setIsFetching] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshNonce, setRefreshNonce] = useState(0)
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 12,
    total: 0,
    pages: 0,
  })
  const { toast } = useToast()
  const abortControllerRef = useRef<AbortController | null>(null)

  useEffect(() => {
    let active = true
    const loadCategories = async () => {
      try {
        const res = await fetch("/api/admin/categories", { cache: "no-store" })
        if (!res.ok) return
        const result = await res.json()
        if (active && result.success && Array.isArray(result.data)) {
          setCategories(
            result.data.map((c: any) => ({
              id: String(c.id),
              name: String(c.name || ""),
              slug: String(c.slug || ""),
            })),
          )
        }
      } catch {
        // Keep graceful fallback if categories fetch fails
      }
    }
    loadCategories()
    return () => {
      active = false
    }
  }, [])

  // Debounce search input without resetting page prematurely or unmounting the input
  useEffect(() => {
    const trimmed = searchInput.trim()
    if (trimmed === query.search) return
    const timer = setTimeout(() => {
      setQuery((prev) => (prev.search === trimmed ? prev : { ...prev, search: trimmed, page: 1 }))
    }, 250)
    return () => clearTimeout(timer)
  }, [searchInput, query.search])

  const fetchProducts = useCallback(
    async (currentQuery: QueryState, showRefreshLoader = false) => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort()
      }
      const controller = new AbortController()
      abortControllerRef.current = controller

      if (showRefreshLoader) {
        setRefreshing(true)
      }
      setIsFetching(true)

      try {
        const params = new URLSearchParams({
          page: currentQuery.page.toString(),
          limit: currentQuery.limit.toString(),
        })

        if (currentQuery.category !== "all") {
          params.append("category", currentQuery.category)
        }

        if (currentQuery.status !== "all") {
          params.append("status", currentQuery.status)
        }

        if (currentQuery.search) {
          params.append("search", currentQuery.search)
        }

        const response = await fetch(`/api/admin/products?${params}`, {
          cache: "no-store",
          signal: controller.signal,
        })

        if (!response.ok) {
          throw new Error(`HTTP error! status: ${response.status}`)
        }

        const result = await response.json()

        if (result.success) {
          const productsData = result.data || []
          setProducts(productsData)

          const paginationData = result.pagination || {
            page: currentQuery.page,
            limit: currentQuery.limit,
            total: productsData.length,
            pages: Math.ceil(productsData.length / currentQuery.limit),
          }
          setPagination(paginationData)
        } else {
          toast({
            title: "Error",
            description: result.error || "Failed to fetch products",
            variant: "destructive",
          })
        }
      } catch (error: any) {
        if (error?.name === "AbortError") {
          return
        }
        console.error("Error fetching products:", error)
        toast({
          title: "Error",
          description: `Failed to fetch products: ${error instanceof Error ? error.message : "Unknown error"}`,
          variant: "destructive",
        })
      } finally {
        if (!controller.signal.aborted) {
          setInitialLoading(false)
          setIsFetching(false)
          setRefreshing(false)
        }
      }
    },
    [toast],
  )

  useEffect(() => {
    fetchProducts(query, refreshNonce > 0)
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort()
      }
    }
  }, [query, refreshNonce, fetchProducts])

  const getStatusColor = (status: string) => {
    switch (status) {
      case "active":
        return "bg-green-100 text-green-800"
      case "draft":
        return "bg-yellow-100 text-yellow-800"
      case "archived":
        return "bg-gray-100 text-gray-800"
      default:
        return "bg-gray-100 text-gray-800"
    }
  }

  const handleDeleteProduct = async (productId: string) => {
    try {
      const response = await fetch(`/api/admin/products/${productId}`, {
        method: "DELETE",
      })

      const result = await response.json()

      if (result.success) {
        setProducts((prev) => prev.filter((product) => product.id !== productId))
        setPagination((prev) => ({
          ...prev,
          total: Math.max(0, prev.total - 1),
        }))
        setDeleteProductId(null)

        toast({
          title: "Product Deleted",
          description: "Product has been deleted successfully",
        })
      } else {
        toast({
          title: "Error",
          description: result.error || "Failed to delete product",
          variant: "destructive",
        })
      }
    } catch (error) {
      toast({
        title: "Error",
        description: "Failed to delete product",
        variant: "destructive",
      })
    }
  }

  const handleSearchChange = (value: string) => {
    setSearchInput(value)
    if (value.trim() === "") {
      setQuery((prev) => (prev.search === "" && prev.page === 1 ? prev : { ...prev, search: "", page: 1 }))
    }
  }

  const handleSearchImmediate = () => {
    const trimmed = searchInput.trim()
    setQuery((prev) => ({ ...prev, search: trimmed, page: 1 }))
  }

  const handleCategoryFilter = (category: string) => {
    setQuery((prev) => ({ ...prev, category, page: 1 }))
  }

  const handleStatusFilter = (status: string) => {
    setQuery((prev) => ({ ...prev, status, page: 1 }))
  }

  const handleClearFilters = () => {
    setSearchInput("")
    setQuery(DEFAULT_QUERY)
  }

  const handleRefresh = () => {
    setRefreshNonce((n) => n + 1)
  }

  const handlePageChange = (newPage: number) => {
    setQuery((prev) => ({ ...prev, page: Math.max(1, newPage) }))
  }

  const getProductImage = (product: Product) => {
    if (typeof product.images === "string") {
      try {
        const parsed = JSON.parse(product.images)
        return Array.isArray(parsed) && parsed.length > 0 ? parsed[0] : "/placeholder.svg"
      } catch {
        return product.images || "/placeholder.svg"
      }
    }
    return Array.isArray(product.images) && product.images.length > 0 ? product.images[0] : "/placeholder.svg"
  }

  const getProductTags = (product: Product) => {
    if (typeof product.tags === "string") {
      try {
        const parsed = JSON.parse(product.tags)
        return Array.isArray(parsed) ? parsed.join(", ") : product.tags
      } catch {
        return product.tags || ""
      }
    }
    return Array.isArray(product.tags) ? product.tags.join(", ") : ""
  }

  const hasActiveFilters = Boolean(searchInput.trim() || query.search || query.category !== "all" || query.status !== "all")

  const selectedCategoryLabel =
    query.category === "all"
      ? "All"
      : categories.find((c) => c.slug === query.category || c.id === query.category)?.name || query.category

  const selectedStatusLabel =
    query.status === "all" ? "All" : query.status.charAt(0).toUpperCase() + query.status.slice(1)

  if (initialLoading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <div className="w-8 h-8 border-4 border-[#C53D39] border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-gray-600 font-poppins">Loading products...</p>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="p-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-8">
          <div className="flex-1">
            <h1 className="text-3xl font-bold text-gray-900 font-montserrat mb-2">Products Management</h1>
            <p className="text-gray-600 font-poppins">
              Manage your product inventory ({pagination.total} {pagination.total === 1 ? "product" : "products"}
              {hasActiveFilters ? " matching current filters" : ""})
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <BulkContinueSellingManager onSuccess={handleRefresh} />
            <Button
              onClick={handleRefresh}
              variant="outline"
              size="lg"
              disabled={refreshing || isFetching}
              className="bg-white hover:bg-gray-50"
            >
              <RefreshCw className={`w-4 h-4 mr-2 ${refreshing ? "animate-spin" : ""}`} />
              Refresh
            </Button>
            <Button
              asChild
              size="lg"
              className="bg-gradient-to-r from-[#C53D39] to-[#F1BA69] hover:from-[#B12E2A] hover:to-[#E0A85A] text-white shadow-lg hover:shadow-xl transition-all duration-300 transform hover:-translate-y-0.5 font-medium px-6 py-3 h-12"
            >
              <Link href="/admin/products/new" className="flex items-center gap-2">
                <Plus className="w-5 h-5" />
                <span className="font-poppins">Add Product</span>
              </Link>
            </Button>
          </div>
        </div>

        {/* Filters and Search */}
        <Card className="mb-6 shadow-sm">
          <CardContent className="p-6">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between space-y-4 lg:space-y-0 lg:space-x-4">
              <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3 flex-1">
                <div className="relative flex-1 min-w-[220px] max-w-md">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-gray-400" />
                  <input
                    type="text"
                    placeholder="Search name, SKU, ID, brand, category..."
                    value={searchInput}
                    onChange={(e) => handleSearchChange(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault()
                        handleSearchImmediate()
                      }
                    }}
                    className="w-full pl-10 pr-9 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#C53D39] focus:border-transparent font-poppins"
                  />
                  {searchInput && (
                    <button
                      type="button"
                      onClick={() => handleSearchChange("")}
                      aria-label="Clear search"
                      className="absolute right-2.5 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>

                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" className="flex items-center space-x-2 bg-white hover:bg-gray-50">
                      <Filter className="w-4 h-4" />
                      <span>Category: {selectedCategoryLabel}</span>
                      <ChevronDown className="w-4 h-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent className="max-h-72 overflow-y-auto">
                    <DropdownMenuItem onClick={() => handleCategoryFilter("all")}>All</DropdownMenuItem>
                    {categories.length > 0 ? (
                      categories.map((cat) => (
                        <DropdownMenuItem key={cat.id} onClick={() => handleCategoryFilter(cat.slug || cat.id)}>
                          {cat.name}
                        </DropdownMenuItem>
                      ))
                    ) : (
                      <>
                        <DropdownMenuItem onClick={() => handleCategoryFilter("living-room")}>Living Room</DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleCategoryFilter("bed-room")}>Bed Room</DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleCategoryFilter("dining")}>Dining &amp; Kitchen</DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleCategoryFilter("office")}>Office</DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleCategoryFilter("chairs-stools")}>Chairs &amp; Stools</DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleCategoryFilter("home-decor")}>Home Decor</DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>

                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" className="flex items-center space-x-2 bg-white hover:bg-gray-50">
                      <Filter className="w-4 h-4" />
                      <span>Status: {selectedStatusLabel}</span>
                      <ChevronDown className="w-4 h-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent>
                    <DropdownMenuItem onClick={() => handleStatusFilter("all")}>All</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => handleStatusFilter("active")}>Active</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => handleStatusFilter("draft")}>Draft</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => handleStatusFilter("archived")}>Archived</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>

                {hasActiveFilters && (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={handleClearFilters}
                    className="text-gray-600 hover:text-gray-900"
                  >
                    <X className="w-4 h-4 mr-1" />
                    Clear Filters
                  </Button>
                )}

                {isFetching && (
                  <div className="flex items-center text-xs text-gray-500 font-poppins">
                    <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5 text-[#C53D39]" />
                    Updating...
                  </div>
                )}
              </div>

              <div className="flex items-center space-x-2">
                <Button
                  variant={viewMode === "grid" ? "default" : "outline"}
                  onClick={() => setViewMode("grid")}
                  className={viewMode === "grid" ? "bg-[#C53D39] hover:bg-[#B12E2A]" : "bg-white hover:bg-gray-50"}
                >
                  Grid
                </Button>
                <Button
                  variant={viewMode === "list" ? "default" : "outline"}
                  onClick={() => setViewMode("list")}
                  className={viewMode === "list" ? "bg-[#C53D39] hover:bg-[#B12E2A]" : "bg-white hover:bg-gray-50"}
                >
                  List
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Products Display */}
        {products.length === 0 ? (
          <Card className="bg-white shadow-sm">
            <CardContent className="p-12 text-center">
              <div className="text-gray-400 mb-4">
                <Plus className="w-16 h-16 mx-auto" />
              </div>
              <h3 className="text-xl font-semibold text-gray-900 mb-2">No products found</h3>
              <p className="text-gray-600 mb-6">
                {hasActiveFilters
                  ? "Try adjusting your search or filters."
                  : "Get started by creating your first product."}
              </p>
              <div className="flex gap-3 justify-center">
                {hasActiveFilters && (
                  <Button variant="outline" onClick={handleClearFilters}>
                    Clear Filters
                  </Button>
                )}
                <Button asChild className="bg-[#C53D39] hover:bg-[#B12E2A]">
                  <Link href="/admin/products/new">
                    <Plus className="w-4 h-4 mr-2" />
                    Add Product
                  </Link>
                </Button>
              </div>
            </CardContent>
          </Card>
        ) : viewMode === "grid" ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
            {products.map((product) => (
              <Card key={product.id} className="hover:shadow-lg transition-shadow duration-300 bg-white">
                <CardContent className="p-4">
                  <div className="relative aspect-square mb-4 bg-gray-100 rounded-lg overflow-hidden">
                    <Image
                      src={getProductImage(product) || "/placeholder.svg"}
                      alt={product.name}
                      fill
                      className="object-cover"
                    />
                    <div className="absolute top-2 right-2">
                      <span className={`px-2 py-1 rounded-full text-xs font-medium ${getStatusColor(product.status)}`}>
                        {product.status}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <h3 className="font-semibold text-gray-900 font-poppins line-clamp-2">{product.name}</h3>
                    <p className="text-sm text-gray-500 font-poppins">SKU: {product.sku}</p>
                    <p className="text-sm text-gray-500 font-poppins">{product.category_name}</p>

                    <div className="flex items-center space-x-2">
                      <span className="text-lg font-bold text-[#C53D39]">PKR {product.price.toLocaleString()}</span>
                      {product.compare_price && (
                        <span className="text-sm text-gray-500 line-through">
                          PKR {product.compare_price.toLocaleString()}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-between text-sm font-poppins">
                      <span className="text-gray-600">Stock: {product.stock_quantity}</span>
                      {product.continue_selling && (
                        <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-emerald-100 text-emerald-800">
                          Continue Selling
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-between pt-3 gap-2">
                      <Button
                        onClick={() => setSelectedProductId(product.id)}
                        variant="outline"
                        size="sm"
                        className="flex-1 hover:bg-blue-50 hover:border-blue-300 hover:text-blue-600 bg-white transition-colors"
                      >
                        <Eye className="w-4 h-4" />
                      </Button>
                      <Button
                        asChild
                        variant="outline"
                        size="sm"
                        className="flex-1 hover:bg-green-50 hover:border-green-300 hover:text-green-600 bg-white transition-colors"
                      >
                        <Link href={`/admin/products/edit/${product.id}`}>
                          <Edit className="w-4 h-4" />
                        </Link>
                      </Button>
                      <Button
                        onClick={() => setDeleteProductId(product.id)}
                        variant="outline"
                        size="sm"
                        className="flex-1 hover:bg-red-50 hover:border-red-300 hover:text-red-600 bg-white transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : (
          <Card className="bg-white shadow-sm">
            <CardHeader>
              <CardTitle className="font-montserrat">Products ({pagination.total})</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-gray-200">
                      <th className="text-left py-3 px-4 font-semibold text-gray-700 font-poppins">Product</th>
                      <th className="text-left py-3 px-4 font-semibold text-gray-700 font-poppins">SKU</th>
                      <th className="text-left py-3 px-4 font-semibold text-gray-700 font-poppins">Category</th>
                      <th className="text-left py-3 px-4 font-semibold text-gray-700 font-poppins">Price</th>
                      <th className="text-left py-3 px-4 font-semibold text-gray-700 font-poppins">Stock</th>
                      <th className="text-left py-3 px-4 font-semibold text-gray-700 font-poppins">Status</th>
                      <th className="text-left py-3 px-4 font-semibold text-gray-700 font-poppins">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {products.map((product) => (
                      <tr key={product.id} className="border-b border-gray-100 hover:bg-gray-50 transition-colors">
                        <td className="py-3 px-4">
                          <div className="flex items-center space-x-3">
                            <div className="w-12 h-12 bg-gray-100 rounded-lg overflow-hidden flex-shrink-0">
                              <Image
                                src={getProductImage(product) || "/placeholder.svg"}
                                alt={product.name}
                                width={48}
                                height={48}
                                className="w-full h-full object-cover"
                              />
                            </div>
                            <div>
                              <div className="font-medium text-gray-900 font-poppins">{product.name}</div>
                              <div className="text-sm text-gray-500 font-poppins">{getProductTags(product)}</div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 font-medium text-gray-900 font-poppins">{product.sku}</td>
                        <td className="py-3 px-4 text-gray-700 font-poppins">{product.category_name}</td>
                        <td className="py-3 px-4">
                          <div className="space-y-1">
                            <div className="font-semibold text-gray-900 font-poppins">
                              PKR {product.price.toLocaleString()}
                            </div>
                            {product.compare_price && (
                              <div className="text-sm text-gray-500 line-through font-poppins">
                                PKR {product.compare_price.toLocaleString()}
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-gray-700 font-poppins">
                          <div className="flex items-center gap-2">
                            <span>{product.stock_quantity}</span>
                            {product.continue_selling && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-100 text-emerald-800 whitespace-nowrap">
                                Continue Selling
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`px-2 py-1 rounded-full text-xs font-medium ${getStatusColor(product.status)}`}
                          >
                            {product.status}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center space-x-2">
                            <Button
                              onClick={() => setSelectedProductId(product.id)}
                              variant="outline"
                              size="sm"
                              className="hover:bg-blue-50 hover:border-blue-300 hover:text-blue-600 bg-white transition-colors"
                            >
                              <Eye className="w-4 h-4" />
                            </Button>
                            <Button
                              asChild
                              variant="outline"
                              size="sm"
                              className="hover:bg-green-50 hover:border-green-300 hover:text-green-600 bg-white transition-colors"
                            >
                              <Link href={`/admin/products/edit/${product.id}`}>
                                <Edit className="w-4 h-4" />
                              </Link>
                            </Button>
                            <Button
                              onClick={() => setDeleteProductId(product.id)}
                              variant="outline"
                              size="sm"
                              className="hover:bg-red-50 hover:border-red-300 hover:text-red-600 bg-white transition-colors"
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Pagination - Fixed */}
        {pagination.pages > 1 && (
          <div className="flex justify-center mt-8">
            <div className="flex items-center space-x-2">
              <Button
                variant="outline"
                onClick={() => handlePageChange(pagination.page - 1)}
                disabled={pagination.page <= 1 || isFetching}
                className="bg-white"
              >
                Previous
              </Button>

              {Array.from({ length: Math.min(pagination.pages, 5) }, (_, i) => {
                let page
                if (pagination.pages <= 5) {
                  page = i + 1
                } else if (pagination.page <= 3) {
                  page = i + 1
                } else if (pagination.page >= pagination.pages - 2) {
                  page = pagination.pages - 4 + i
                } else {
                  page = pagination.page - 2 + i
                }

                return (
                  <Button
                    key={page}
                    variant={page === pagination.page ? "default" : "outline"}
                    onClick={() => handlePageChange(page)}
                    disabled={isFetching}
                    className={page === pagination.page ? "bg-[#C53D39] hover:bg-[#B12E2A]" : "bg-white"}
                  >
                    {page}
                  </Button>
                )
              })}

              <Button
                variant="outline"
                onClick={() => handlePageChange(pagination.page + 1)}
                disabled={pagination.page >= pagination.pages || isFetching}
                className="bg-white"
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Modals */}
      {selectedProductId && (
        <ProductDetailModal
          isOpen={!!selectedProductId}
          onClose={() => setSelectedProductId(null)}
          productId={selectedProductId}
        />
      )}

      {deleteProductId && (
        <DeleteConfirmationModal
          isOpen={!!deleteProductId}
          onClose={() => setDeleteProductId(null)}
          onConfirm={() => handleDeleteProduct(deleteProductId)}
          title="Delete Product"
          description="Are you sure you want to delete this product? This action cannot be undone."
        />
      )}
    </div>
  )
}

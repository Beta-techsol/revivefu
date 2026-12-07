"use client"

import type React from "react"

import { useState, useEffect } from "react"
import { Plus, Search, Edit, Trash2, Package } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { DeleteConfirmationModal } from "@/components/admin/delete-confirmation-modal"
import { useToast } from "@/hooks/use-toast"
import { apiClient } from "@/lib/api-client"
import Image from "next/image"
import CategoryFormTabs, {
  createEmptyCategoryFormState,
  splitCommaKeywords,
  type CategoryFormState,
} from "@/components/admin/categories/category-form-tabs"

interface Category {
  id: string
  name: string
  slug: string
  description: string
  image_url: string
  product_count: number
  is_active: boolean
  parent_id?: string | null
  sort_order?: number
  seo_source?: "manual" | "ai"
  seo_title?: string
  meta_description?: string
  focus_keyword?: string
  secondary_keywords?: string[]
  long_tail_keywords?: string[]
  semantic_keywords?: string[]
  search_intent?: string
  short_intro?: string
  seo_content_html?: string
  faqs?: Array<{ question: string; answer: string }>
  related_search_terms?: string[]
  canonical_url?: string
  og_title?: string
  og_description?: string
  og_image?: string
  twitter_title?: string
  twitter_description?: string
  twitter_image?: string
  robots_index?: boolean
  robots_follow?: boolean
  internal_links?: any[]
  ai_seo?: any | null
}

interface Product {
  id: string
  name: string
  sku: string
  price: number
  stock_quantity: number
  status: string
  images: string
}

export default function AdminCategoriesPage() {
  const { toast } = useToast()
  const [searchTerm, setSearchTerm] = useState("")
  const [showAddModal, setShowAddModal] = useState(false)
  const [showEditModal, setShowEditModal] = useState(false)
  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [showBulkAssignModal, setShowBulkAssignModal] = useState(false)
  const [selectedCategory, setSelectedCategory] = useState<Category | null>(null)
  const [categories, setCategories] = useState<Category[]>([])
  const [allProducts, setAllProducts] = useState<Product[]>([])
  const [assignedProducts, setAssignedProducts] = useState<Product[]>([]) // Added state for already assigned products
  const [selectedProducts, setSelectedProducts] = useState<string[]>([])
  const [productSearchTerm, setProductSearchTerm] = useState("")
  const [loading, setLoading] = useState(true)
  const [uploadingImage, setUploadingImage] = useState(false)
  const [formData, setFormData] = useState<CategoryFormState>(() => createEmptyCategoryFormState())

  useEffect(() => {
    fetchCategories()
    fetchAllProducts()
  }, [])

  const fetchCategories = async () => {
    try {
      console.log("Fetching categories...")
      const response = await apiClient.getCategories()
      console.log("Categories response:", response)

      if (response.success && response.data) {
        const categoriesData = Array.isArray(response.data) ? response.data : []
        console.log("Setting categories:", categoriesData)
        setCategories(categoriesData)
      } else {
        console.error("Categories response error:", response)
        setCategories([])
        toast({
          title: "Error",
          description: response.error || "Failed to fetch categories",
          variant: "destructive",
        })
      }
    } catch (error) {
      console.error("Failed to fetch categories:", error)
      setCategories([])
      toast({
        title: "Error",
        description: "Failed to fetch categories",
        variant: "destructive",
      })
    } finally {
      setLoading(false)
    }
  }

  const fetchAllProducts = async () => {
    try {
      const response = await apiClient.getProducts({ limit: 1000 })
      if (response.success && response.data) {
        const rawData = response.data as any
        const productsData = Array.isArray(rawData) ? rawData : rawData.products || []
        setAllProducts(productsData)
      }
    } catch (error) {
      console.error("Failed to fetch products:", error)
      setAllProducts([])
    }
  }

  const fetchAssignedProducts = async (categoryId: string) => {
    try {
      const response = await fetch(`/api/admin/categories/${categoryId}/bulk-assign`)
      const data = await response.json()
      if (data.success) {
        setAssignedProducts(data.data || [])
        // Pre-select assigned products
        setSelectedProducts(data.data?.map((p: Product) => p.id) || [])
      }
    } catch (error) {
      console.error("Failed to fetch assigned products:", error)
      setAssignedProducts([])
    }
  }

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    setUploadingImage(true)
    try {
      const result = await apiClient.uploadImage(file, "categories")
      if (result.url) {
        setFormData((prev) => ({ ...prev, image_url: result.url }))
        toast({
          title: "Image Uploaded",
          description: "Category image uploaded successfully",
        })
      }
    } catch (error) {
      toast({
        title: "Upload Error",
        description: "Failed to upload image",
        variant: "destructive",
      })
    } finally {
      setUploadingImage(false)
    }
  }

  const filteredCategories = categories.filter(
    (category) =>
      category.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      category.description.toLowerCase().includes(searchTerm.toLowerCase()),
  )

  const buildCategoryPayload = () => ({
    name: formData.name,
    slug: formData.slug.trim() || undefined,
    description: formData.description,
    image_url: formData.image_url,
    parent_id: formData.parent_id || null,
    sort_order: formData.sort_order || 0,
    is_active: formData.is_active,
    status: formData.is_active ? "active" : "inactive",
    seo_source: formData.seo_source,
    seo_title: formData.seo_title,
    meta_description: formData.meta_description,
    focus_keyword: formData.focus_keyword,
    secondary_keywords: splitCommaKeywords(formData.secondary_keywords),
    long_tail_keywords: splitCommaKeywords(formData.long_tail_keywords),
    semantic_keywords: splitCommaKeywords(formData.semantic_keywords),
    search_intent: formData.search_intent,
    short_intro: formData.short_intro,
    seo_content_html: formData.seo_content_html,
    faqs: formData.faqs.filter((f) => f.question.trim() && f.answer.trim()),
    related_search_terms: splitCommaKeywords(formData.related_search_terms),
    canonical_url: formData.canonical_url,
    og_title: formData.og_title,
    og_description: formData.og_description,
    og_image: formData.og_image,
    twitter_title: formData.twitter_title,
    twitter_description: formData.twitter_description,
    twitter_image: formData.twitter_image,
    robots_index: formData.robots_index,
    robots_follow: formData.robots_follow,
    internal_links: formData.internal_links.filter((l) => l.targetUrl.trim()),
  })

  const handleAddCategory = async () => {
    if (!formData.name.trim()) {
      toast({
        title: "Validation Error",
        description: "Category name is required",
        variant: "destructive",
      })
      return
    }

    try {
      const response = await apiClient.createCategory(buildCategoryPayload())

      if (response.success) {
        await fetchCategories()
        setFormData(createEmptyCategoryFormState())
        setShowAddModal(false)
        toast({
          title: "Category Added",
          description: `${formData.name} has been added successfully`,
        })
      } else {
        toast({
          title: "Error",
          description: response.error || "Failed to add category",
          variant: "destructive",
        })
      }
    } catch (error) {
      toast({
        title: "Error",
        description: "Failed to add category",
        variant: "destructive",
      })
    }
  }

  const handleEditCategory = async () => {
    if (!selectedCategory || !formData.name.trim()) return

    try {
      const response = await apiClient.updateCategory(selectedCategory.id, buildCategoryPayload())

      if (response.success) {
        await fetchCategories()
        setShowEditModal(false)
        setSelectedCategory(null)
        setFormData(createEmptyCategoryFormState())
        toast({
          title: "Category Updated",
          description: `${formData.name} has been updated successfully`,
        })
      } else {
        toast({
          title: "Error",
          description: response.error || "Failed to update category",
          variant: "destructive",
        })
      }
    } catch (error) {
      toast({
        title: "Error",
        description: "Failed to update category",
        variant: "destructive",
      })
    }
  }

  const handleDeleteCategory = async () => {
    if (!selectedCategory) return

    try {
      const response = await apiClient.deleteCategory(selectedCategory.id)

      if (response.success) {
        await fetchCategories()
        setShowDeleteModal(false)
        setSelectedCategory(null)
        toast({
          title: "Category Deleted",
          description: `${selectedCategory.name} has been deleted successfully`,
        })
      } else {
        toast({
          title: "Error",
          description: response.error || "Failed to delete category",
          variant: "destructive",
        })
      }
    } catch (error) {
      toast({
        title: "Error",
        description: "Failed to delete category",
        variant: "destructive",
      })
    }
  }

  const handleBulkAssign = async () => {
    if (!selectedCategory) return

    try {
      const currentlyAssigned = assignedProducts.map((p) => p.id)
      const toAdd = selectedProducts.filter((id) => !currentlyAssigned.includes(id))
      const toRemove = currentlyAssigned.filter((id) => !selectedProducts.includes(id))

      // Add products to category
      if (toAdd.length > 0) {
        const addResponse = await apiClient.bulkAssignProductsToCategory(selectedCategory.id, toAdd)
        if (!addResponse.success) {
          throw new Error(addResponse.error || "Failed to add products")
        }
      }

      // Remove products from category
      if (toRemove.length > 0) {
        const removeResponse = await fetch(`/api/admin/categories/${selectedCategory.id}/bulk-assign`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ productIds: toRemove, action: "remove" }),
        })
        const removeData = await removeResponse.json()
        if (!removeData.success) {
          throw new Error(removeData.error || "Failed to remove products")
        }
      }

      await fetchCategories()
      setShowBulkAssignModal(false)
      setSelectedProducts([])
      setSelectedCategory(null)
      setAssignedProducts([])

      const totalChanges = toAdd.length + toRemove.length
      toast({
        title: "Products Updated",
        description: `${totalChanges} product assignments updated for ${selectedCategory.name}`,
      })
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to update product assignments",
        variant: "destructive",
      })
    }
  }

  const openEditModal = (category: Category) => {
    setSelectedCategory(category)
    setFormData({
      name: category.name || "",
      slug: category.slug || "",
      description: category.description || "",
      image_url: category.image_url || "",
      parent_id: category.parent_id ? String(category.parent_id) : "",
      sort_order: Number(category.sort_order) || 0,
      is_active: category.is_active !== false,
      seo_source: category.seo_source === "ai" ? "ai" : "manual",
      seo_title: category.seo_title || "",
      meta_description: category.meta_description || "",
      focus_keyword: category.focus_keyword || "",
      secondary_keywords: Array.isArray(category.secondary_keywords) ? category.secondary_keywords.join(", ") : "",
      long_tail_keywords: Array.isArray(category.long_tail_keywords) ? category.long_tail_keywords.join(", ") : "",
      semantic_keywords: Array.isArray(category.semantic_keywords) ? category.semantic_keywords.join(", ") : "",
      search_intent: category.search_intent || "Commercial Investigation",
      short_intro: category.short_intro || "",
      seo_content_html: category.seo_content_html || "",
      faqs: Array.isArray(category.faqs) ? category.faqs : [],
      related_search_terms: Array.isArray(category.related_search_terms)
        ? category.related_search_terms.join(", ")
        : "",
      canonical_url: category.canonical_url || "",
      og_title: category.og_title || "",
      og_description: category.og_description || "",
      og_image: category.og_image || "",
      twitter_title: category.twitter_title || "",
      twitter_description: category.twitter_description || "",
      twitter_image: category.twitter_image || "",
      robots_index: category.robots_index !== false,
      robots_follow: category.robots_follow !== false,
      internal_links: Array.isArray(category.internal_links) ? category.internal_links : [],
    })
    setShowEditModal(true)
  }

  const openDeleteModal = (category: Category) => {
    setSelectedCategory(category)
    setShowDeleteModal(true)
  }

  const openBulkAssignModal = async (category: Category) => {
    setSelectedCategory(category)
    setSelectedProducts([])
    setProductSearchTerm("")
    setAssignedProducts([])
    setShowBulkAssignModal(true)
    // Fetch products already assigned to this category
    await fetchAssignedProducts(category.id)
  }

  const toggleProductSelection = (productId: string) => {
    setSelectedProducts((prev) =>
      prev.includes(productId) ? prev.filter((id) => id !== productId) : [...prev, productId],
    )
  }

  const resetForm = () => {
    setFormData(createEmptyCategoryFormState())
  }

  const sortedProducts = () => {
    const assignedIds = assignedProducts.map((p) => p.id)
    const filtered = allProducts.filter(
      (product) =>
        product.name.toLowerCase().includes(productSearchTerm.toLowerCase()) ||
        product.sku.toLowerCase().includes(productSearchTerm.toLowerCase()),
    )

    // Sort: assigned products first, then unassigned
    return filtered.sort((a, b) => {
      const aAssigned = assignedIds.includes(a.id)
      const bAssigned = assignedIds.includes(b.id)
      if (aAssigned && !bAssigned) return -1
      if (!aAssigned && bAssigned) return 1
      return a.name.localeCompare(b.name)
    })
  }

  if (loading) {
    return (
      <div className="p-6">
        <div className="flex items-center justify-center h-64">
          <div className="w-8 h-8 border-4 border-[#C53D39] border-t-transparent rounded-full animate-spin"></div>
        </div>
      </div>
    )
  }

  return (
    <div className="p-6">
      {/* Header */}
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-3xl font-bold text-gray-900 font-montserrat">Categories Management</h1>
          <p className="text-gray-600 font-poppins">
            Organize your products into categories ({categories.length} total)
          </p>
        </div>
        <Button
          onClick={() => {
            resetForm()
            setShowAddModal(true)
          }}
          className="bg-gradient-to-r from-[#C53D39] to-[#F1BA69] hover:from-[#B12E2A] hover:to-[#E0A85A] text-white"
        >
          <Plus className="w-4 h-4 mr-2" />
          Add Category
        </Button>
      </div>

      {/* Search */}
      <Card className="mb-6">
        <CardContent className="p-6">
          <div className="relative max-w-md">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-gray-400" />
            <Input
              type="text"
              placeholder="Search categories..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-10"
            />
          </div>
        </CardContent>
      </Card>

      {/* Categories Grid */}
      {filteredCategories.length === 0 ? (
        <Card>
          <CardContent className="p-12 text-center">
            <div className="text-gray-500">
              {categories.length === 0 ? (
                <>
                  <Package className="w-12 h-12 mx-auto mb-4 text-gray-300" />
                  <h3 className="text-lg font-semibold mb-2">No categories yet</h3>
                  <p className="mb-4">Create your first category to organize your products</p>
                  <Button
                    onClick={() => {
                      resetForm()
                      setShowAddModal(true)
                    }}
                    className="bg-gradient-to-r from-[#C53D39] to-[#F1BA69] hover:from-[#B12E2A] hover:to-[#E0A85A] text-white"
                  >
                    <Plus className="w-4 h-4 mr-2" />
                    Add First Category
                  </Button>
                </>
              ) : (
                <>
                  <Search className="w-12 h-12 mx-auto mb-4 text-gray-300" />
                  <h3 className="text-lg font-semibold mb-2">No categories found</h3>
                  <p>Try adjusting your search terms</p>
                </>
              )}
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
          {filteredCategories.map((category) => (
            <Card key={category.id} className="hover:shadow-lg transition-shadow duration-300">
              <CardContent className="p-4">
                <div className="relative aspect-square mb-4 bg-gray-100 rounded-lg overflow-hidden">
                  <Image
                    src={category.image_url || "/placeholder.svg?height=200&width=200"}
                    alt={category.name}
                    fill
                    className="object-cover"
                  />
                  <div className="absolute top-2 right-2">
                    <span
                      className={`px-2 py-1 rounded-full text-xs font-medium ${
                        category.is_active ? "bg-green-100 text-green-800" : "bg-gray-100 text-gray-800"
                      }`}
                    >
                      {category.is_active ? "Active" : "Inactive"}
                    </span>
                  </div>
                </div>

                <div className="space-y-2">
                  <h3 className="font-semibold text-gray-900 font-poppins">{category.name}</h3>
                  <p className="text-sm text-gray-600 font-poppins line-clamp-2">{category.description}</p>
                  <p className="text-sm text-gray-500 font-poppins">{category.product_count} products</p>

                  <div className="flex items-center space-x-2 pt-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => openEditModal(category)}
                      className="flex-1 hover:bg-green-50 hover:border-green-300 hover:text-green-600 bg-transparent"
                    >
                      <Edit className="w-4 h-4" />
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => openBulkAssignModal(category)}
                      className="flex-1 hover:bg-blue-50 hover:border-blue-300 hover:text-blue-600 bg-transparent"
                    >
                      <Package className="w-4 h-4" />
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => openDeleteModal(category)}
                      className="flex-1 hover:bg-red-50 hover:border-red-300 hover:text-red-600 bg-transparent"
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Add Category Modal */}
      <Dialog open={showAddModal} onOpenChange={setShowAddModal}>
        <DialogContent className="sm:max-w-[740px] max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="font-montserrat">Add New Category &amp; SEO Settings</DialogTitle>
          </DialogHeader>
          <CategoryFormTabs
            formData={formData}
            setFormData={setFormData}
            allCategories={categories}
            uploadingImage={uploadingImage}
            onImageUpload={handleImageUpload}
            mode="add"
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowAddModal(false)} className="bg-transparent">
              Cancel
            </Button>
            <Button
              onClick={handleAddCategory}
              disabled={!formData.name.trim()}
              className="bg-gradient-to-r from-[#C53D39] to-[#F1BA69] hover:from-[#B12E2A] hover:to-[#E0A85A] text-white"
            >
              Add Category
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Category Modal */}
      <Dialog open={showEditModal} onOpenChange={setShowEditModal}>
        <DialogContent className="sm:max-w-[740px] max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="font-montserrat">Edit Category &amp; SEO Settings</DialogTitle>
          </DialogHeader>
          <CategoryFormTabs
            formData={formData}
            setFormData={setFormData}
            allCategories={categories}
            currentCategoryId={selectedCategory?.id}
            uploadingImage={uploadingImage}
            onImageUpload={handleImageUpload}
            aiSeo={selectedCategory?.ai_seo || null}
            mode="edit"
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowEditModal(false)} className="bg-transparent">
              Cancel
            </Button>
            <Button
              onClick={handleEditCategory}
              disabled={!formData.name.trim()}
              className="bg-gradient-to-r from-[#C53D39] to-[#F1BA69] hover:from-[#B12E2A] hover:to-[#E0A85A] text-white"
            >
              Update Category
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk Assign Products Modal */}
      <Dialog open={showBulkAssignModal} onOpenChange={setShowBulkAssignModal}>
        <DialogContent className="sm:max-w-[700px] max-h-[85vh]">
          <DialogHeader>
            <DialogTitle className="font-montserrat">Manage Products in {selectedCategory?.name}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="bg-blue-50 p-3 rounded-lg">
              <p className="text-sm text-blue-800 font-medium">
                Currently assigned: {assignedProducts.length} products
              </p>
              <p className="text-xs text-blue-600 mt-1">
                Products already in this category are shown at the top and pre-checked. Uncheck to remove, check others
                to add.
              </p>
            </div>

            <div className="relative">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-gray-400" />
              <Input
                type="text"
                placeholder="Search products by name or SKU..."
                value={productSearchTerm}
                onChange={(e) => setProductSearchTerm(e.target.value)}
                className="pl-10"
              />
            </div>

            <div className="max-h-96 overflow-y-auto border rounded-lg">
              {sortedProducts().length === 0 ? (
                <div className="p-8 text-center text-gray-500">
                  <Package className="w-8 h-8 mx-auto mb-2 text-gray-300" />
                  <p>
                    {productSearchTerm ? `No products found matching "${productSearchTerm}"` : "No products available"}
                  </p>
                </div>
              ) : (
                sortedProducts().map((product) => {
                  const isAssigned = assignedProducts.some((ap) => ap.id === product.id)
                  return (
                    <div
                      key={product.id}
                      className={`flex items-center space-x-3 p-3 border-b hover:bg-gray-50 ${
                        isAssigned ? "bg-blue-50 border-blue-200" : ""
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={selectedProducts.includes(product.id)}
                        onChange={() => toggleProductSelection(product.id)}
                        className="rounded border-gray-300 text-[#C53D39] focus:ring-[#C53D39]"
                      />
                      <div className="flex-1">
                        <div className="flex items-center space-x-2">
                          <div className="font-medium text-sm">{product.name}</div>
                          {isAssigned && (
                            <span className="px-2 py-1 bg-blue-100 text-blue-800 text-xs rounded-full">
                              Currently Assigned
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-gray-500">SKU: {product.sku}</div>
                      </div>
                      <div className="text-sm text-gray-600">${product.price}</div>
                    </div>
                  )
                })
              )}
            </div>

            <div className="flex justify-between items-center text-sm text-gray-600 font-poppins bg-gray-50 p-3 rounded">
              <span>{selectedProducts.length} products selected</span>
              {productSearchTerm && (
                <span className="text-gray-500">
                  ({sortedProducts().length} of {allProducts.length} shown)
                </span>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowBulkAssignModal(false)} className="bg-transparent">
              Cancel
            </Button>
            <Button
              onClick={handleBulkAssign}
              className="bg-gradient-to-r from-[#C53D39] to-[#F1BA69] hover:from-[#B12E2A] hover:to-[#E0A85A] text-white"
            >
              Update Assignments
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Modal */}
      <DeleteConfirmationModal
        isOpen={showDeleteModal}
        onClose={() => setShowDeleteModal(false)}
        onConfirm={handleDeleteCategory}
        title="Delete Category"
        description={`This will permanently delete "${selectedCategory?.name || "this category"}" and may affect associated products.`}
      />
    </div>
  )
}

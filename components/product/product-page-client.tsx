"use client"

import { useState } from "react"
import { ChevronDown } from "lucide-react"
import { BreadcrumbComponent } from "@/components/ui/breadcrumb"
import ProductImageGallery from "@/components/product/product-image-gallery"
import ProductDetails from "@/components/product/product-details"
import StickyCartBar from "@/components/product/sticky-cart-bar"
import ProductTabs from "@/components/product/product-tabs"
import ThreeSixtyViewerModal from "@/components/product/360-viewer-modal"
import { ProductCarousel } from "@/components/product-carousel"
import { useCart } from "@/hooks/use-cart"
import { useToast } from "@/hooks/use-toast"
import { useWishlist } from "@/hooks/use-wishlist"
import { useCompare } from "@/hooks/use-compare"
import { buildMerchantReturnPolicy, buildValidatedFaqJsonLd } from "@/lib/seo/technical-audit"

export interface ProductPageItem {
  id: string
  slug: string
  name: string
  price: number
  compare_price?: number | null
  description: string
  short_description: string
  sku: string
  status: string
  stock_quantity: number
  continue_selling?: boolean
  track_quantity?: boolean
  images: string[]
  tags: string[]
  material: string
  brand: string
  average_rating: number
  review_count: number
  is_featured: boolean
  is_trending: boolean
  is_best_seller: boolean
  is_hot_selling: boolean
  is_deal_of_day: boolean
  is_latest: boolean
  room_type: string
  room_type_slug: string
  category_name: string
  category_slug: string
  category_id: string
  seo_data?: {
    canonicalUrl?: string | null
    imageAltTexts?: Array<{ imageUrl: string; altText: string; title?: string; description?: string }>
    faqs?: Array<{ question: string; answer: string }>
    relatedSearchTerms?: string[]
    internalLinks?: Array<{ targetType: string; targetTitle: string; targetUrl: string; anchorText: string }>
  } | null
}

interface ProductPageClientProps {
  initialProduct: ProductPageItem
  initialRelatedProducts: ProductPageItem[]
}

function sanitizeImageUrl(url: unknown): string | null {
  if (typeof url !== "string") return null
  const trimmed = url.trim()
  if (!trimmed) return null
  if (
    trimmed.startsWith("http://") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("/") ||
    trimmed.startsWith("data:image/")
  ) {
    return trimmed
  }
  return "/" + trimmed.replace(/^\.+\/+/, "")
}

export default function ProductPageClient({
  initialProduct,
  initialRelatedProducts,
}: ProductPageClientProps) {
  const { addToCart } = useCart()
  const { toast } = useToast()
  const { addToWishlist, removeFromWishlist, isInWishlist } = useWishlist()
  const { addToCompare, isInCompare } = useCompare()
  const [show360View, setShow360View] = useState(false)

  const product = initialProduct
  const relatedProducts = initialRelatedProducts

  const getProductImages = (images: string[] | null | undefined): string[] => {
    if (!Array.isArray(images)) return []
    return images.map(sanitizeImageUrl).filter((item): item is string => Boolean(item))
  }

  const productImages = getProductImages(product.images)
  const safeImages = productImages.length > 0 ? productImages : ["/placeholder.svg"]
  const stockQuantity = Number.isFinite(Number(product.stock_quantity))
    ? Math.max(0, Number(product.stock_quantity))
    : 0
  const averageRating = Number.isFinite(Number(product.average_rating)) ? Number(product.average_rating) : 0
  const reviewCount = Number.isFinite(Number(product.review_count)) ? Number(product.review_count) : 0

  const handleAddToCart = (quantity: number, color: string, size: string) => {
    addToCart({
      id: product.slug,
      name: product.name,
      sku: product.sku || "",
      price: product.price,
      image: safeImages[0] || "/placeholder.svg",
      quantity,
      color,
      size,
    })

    toast({
      title: "Added to Cart",
      description: `${product.name} has been added to your cart`,
    })
  }

  const handleBuyNow = (quantity: number, color: string, size: string) => {
    handleAddToCart(quantity, color, size)
    window.location.href = "/checkout"
  }

  const handleCompare = () => {
    const compareItem = {
      id: product.slug,
      name: product.name,
      price: product.price,
      originalPrice: product.compare_price ?? undefined,
      image: safeImages[0] || "/placeholder.svg",
      category: product.category_name || "Furniture",
      material: product.material || "",
      brand: "Revive Furniture",
      rating: averageRating,
      reviews: reviewCount,
      inStock: stockQuantity > 0 || Boolean(product.continue_selling),
    }

    if (isInCompare(product.slug)) {
      toast({
        title: "Already in Compare",
        description: "This product is already in your comparison list",
        variant: "destructive",
      })
    } else {
      addToCompare(compareItem)
      toast({
        title: "Added to Compare",
        description: `${product.name} has been added to comparison list`,
      })
    }
  }

  const handleWishlistToggle = () => {
    const wishlistItem = {
      id: product.slug,
      name: product.name,
      price: product.price,
      image: safeImages[0] || "/placeholder.svg",
      description: product.short_description || product.description || "",
    }

    if (isInWishlist(product.slug)) {
      removeFromWishlist(product.slug)
      toast({
        title: "Removed from Wishlist",
        description: `${product.name} has been removed from your wishlist`,
      })
    } else {
      addToWishlist(wishlistItem)
      toast({
        title: "Added to Wishlist",
        description: `${product.name} has been added to your wishlist`,
      })
    }
  }

  const breadcrumbItems = [
    { label: "Shop", href: "/shop" },
    ...(product.category_name && product.category_slug
      ? [{ label: product.category_name, href: `/category/${encodeURIComponent(product.category_slug)}` }]
      : []),
    { label: product.name },
  ]

  const baseUrl = (process.env.NEXT_PUBLIC_BASE_URL || "https://revivefurniture.pk").replace(/\/$/, "")
  const canonicalUrl = product.seo_data?.canonicalUrl?.trim() || `${baseUrl}/product/${product.slug}`

  const plainSchemaDescription = (product.description || product.short_description || product.name || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()

  const absoluteImages = safeImages.map((img) =>
    img.startsWith("http://") || img.startsWith("https://")
      ? img
      : `${baseUrl}${img.startsWith("/") ? img : `/${img}`}`,
  )

  const productSchema: Record<string, any> = {
    "@context": "https://schema.org/",
    "@type": "Product",
    name: product.name,
    ...(product.sku ? { sku: product.sku } : {}),
    url: canonicalUrl,
    image: absoluteImages,
    description: plainSchemaDescription,
    brand: {
      "@type": "Brand",
      name: "Revive Furniture",
    },
    ...(product.category_name ? { category: product.category_name } : {}),
    ...(product.material ? { material: product.material } : {}),
    offers: {
      "@type": "Offer",
      url: canonicalUrl,
      priceCurrency: "PKR",
      price: product.price ?? 0,
      availability:
        stockQuantity > 0 || Boolean(product.continue_selling)
          ? "https://schema.org/InStock"
          : "https://schema.org/OutOfStock",
      itemCondition: "https://schema.org/NewCondition",
      seller: {
        "@type": "Organization",
        name: "Revive Furniture",
        url: baseUrl,
      },
      hasMerchantReturnPolicy: buildMerchantReturnPolicy(baseUrl),
    },
  }

  if (reviewCount > 0 && averageRating > 0) {
    productSchema.aggregateRating = {
      "@type": "AggregateRating",
      ratingValue: averageRating.toString(),
      reviewCount: reviewCount.toString(),
      bestRating: "5",
      worstRating: "1",
    }
  }

  const breadcrumbSchema = {
    "@context": "https://schema.org/",
    "@type": "BreadcrumbList",
    itemListElement: [
      {
        "@type": "ListItem",
        position: 1,
        name: "Home",
        item: `${baseUrl}/`,
      },
      {
        "@type": "ListItem",
        position: 2,
        name: "Shop",
        item: `${baseUrl}/shop`,
      },
      ...(product.category_name && product.category_slug
        ? [
            {
              "@type": "ListItem",
              position: 3,
              name: product.category_name,
              item: `${baseUrl}/category/${encodeURIComponent(product.category_slug)}`,
            },
          ]
        : []),
      {
        "@type": "ListItem",
        position: product.category_name && product.category_slug ? 4 : 3,
        name: product.name,
        item: canonicalUrl,
      },
    ],
  }

  const faqSchema = buildValidatedFaqJsonLd(product.seo_data?.faqs || [])
  const combinedSchema = [productSchema, breadcrumbSchema, ...(faqSchema ? [faqSchema] : [])]

  // Include only verified non-empty database specifications (never fabricate dimensions/materials/care claims)
  const specifications: Record<string, string> = {}
  if (product.material?.trim()) specifications.Material = product.material.trim()
  specifications.Brand = "Revive Furniture"
  if (product.sku?.trim()) specifications.SKU = product.sku.trim()
  if (product.category_name?.trim()) specifications.Category = product.category_name.trim()
  if (product.room_type?.trim()) specifications["Room Type"] = product.room_type.trim()
  specifications.Availability =
    stockQuantity > 0
      ? `In Stock (${stockQuantity} available)`
      : Boolean(product.continue_selling)
        ? "Available on Order"
        : "Out of Stock"

  const transformedProduct = {
    id: product.id,
    slug: product.slug,
    name: product.name,
    price: product.price ?? 0,
    originalPrice: product.compare_price ?? undefined,
    rating: averageRating,
    average_rating: averageRating,
    review_count: reviewCount,
    sizes: [] as string[],
    sku: product.sku || "",
    categories: [product.category_name, product.room_type].filter(Boolean),
    inStock: stockQuantity > 0 || Boolean(product.continue_selling),
    description: product.description || product.short_description || "",
    images: safeImages,
    imageAlts: product.seo_data?.imageAltTexts || [],
    faqs: product.seo_data?.faqs || [],
    internalLinks: product.seo_data?.internalLinks || [],
    relatedSearchTerms: product.seo_data?.relatedSearchTerms || [],
    specifications,
    reviews: [] as Array<{ id: string; name: string; rating: number; comment: string; date: string }>,
  }

  const transformedRelatedProducts = relatedProducts.map((relatedProduct) => {
    const relatedImages = getProductImages(relatedProduct.images)
    const relStock = Number.isFinite(Number(relatedProduct.stock_quantity))
      ? Number(relatedProduct.stock_quantity)
      : 0
    return {
      id: relatedProduct.id,
      slug: relatedProduct.slug,
      name: relatedProduct.name,
      price: relatedProduct.price,
      originalPrice: relatedProduct.compare_price ?? undefined,
      image: relatedImages.length > 0 ? relatedImages[0] : "/placeholder.svg?height=400&width=400",
      hoverImage: relatedImages.length > 1 ? relatedImages[1] : relatedImages[0] || "/placeholder.svg",
      description: relatedProduct.short_description || relatedProduct.description || "",
      rating: relatedProduct.average_rating || 0,
      isOnSale: !!relatedProduct.compare_price && relatedProduct.compare_price > relatedProduct.price,
      isSoldOut: relStock === 0 && !Boolean(relatedProduct.continue_selling),
      discount: relatedProduct.compare_price
        ? Math.round(((relatedProduct.compare_price - relatedProduct.price) / relatedProduct.compare_price) * 100)
        : 0,
    }
  })

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(combinedSchema).replace(/</g, "\\u003c"),
        }}
      />
      <div className="min-h-screen bg-white">
        <div className="container mx-auto px-4 py-8">
          <BreadcrumbComponent items={breadcrumbItems} />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 mb-16">
            <ProductImageGallery
              images={transformedProduct.images}
              productName={transformedProduct.name}
              imageAlts={transformedProduct.imageAlts}
              onWishlistToggle={handleWishlistToggle}
              isWishlisted={isInWishlist(product.slug)}
              on360ViewClick={() => setShow360View(true)}
            />

            <ProductDetails
              product={transformedProduct}
              onAddToCart={handleAddToCart}
              onBuyNow={handleBuyNow}
              onCompare={handleCompare}
            />
          </div>

          <ProductTabs product={transformedProduct} />

          {(() => {
            const visibleFaqs = (product.seo_data?.faqs || []).filter(
              (f) => f && f.question?.trim() && f.answer?.trim(),
            )
            if (visibleFaqs.length === 0) return null
            return (
              <section
                id="product-faqs"
                className="mt-12 bg-gray-50 border border-gray-200 rounded-xl p-6 sm:p-8"
              >
                <h2 className="text-xl font-bold text-gray-900 mb-4 font-poppins">
                  Frequently Asked Questions
                </h2>
                <div className="divide-y divide-gray-200">
                  {visibleFaqs.map((faq, idx) => (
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
            )
          })()}

          {transformedRelatedProducts.length > 0 && (
            <div className="mt-16">
              <ProductCarousel
                products={transformedRelatedProducts}
                title="Related Products"
                subtitle="Discover similar products you might like"
              />
            </div>
          )}
        </div>

        <StickyCartBar
          product={{
            name: transformedProduct.name,
            price: transformedProduct.price,
            image: transformedProduct.images[0] || "/placeholder.svg",
          }}
          onAddToCart={(quantity) => handleAddToCart(quantity, "", "")}
        />

        <ThreeSixtyViewerModal
          isOpen={show360View}
          onClose={() => setShow360View(false)}
          images={transformedProduct.images}
          productName={transformedProduct.name}
        />
      </div>
    </>
  )
}

"use client"

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Star } from "lucide-react"
import Link from "next/link"
import { sanitizeSeoHtmlSafe } from "@/lib/seo/html-sanitizer"

interface ProductTabsProps {
  product: {
    description: string
    specifications: { [key: string]: string }
    faqs?: { question: string; answer: string }[]
    internalLinks?: { targetType: string; targetTitle: string; targetUrl: string; anchorText: string }[]
    relatedSearchTerms?: string[]
    reviews: {
      id: string
      name: string
      rating: number
      comment: string
      date: string
    }[]
  }
}

export default function ProductTabs({ product }: ProductTabsProps) {
  const hasHtmlMarkup = /<(h2|h3|h4|p|ul|ol|li|strong|em|br|a)\b/i.test(product.description || "")
  const faqs = Array.isArray(product.faqs) ? product.faqs : []
  const internalLinks = Array.isArray(product.internalLinks) ? product.internalLinks : []
  const relatedSearchTerms = Array.isArray(product.relatedSearchTerms) ? product.relatedSearchTerms : []

  return (
    <div className="mt-16">
      <Tabs defaultValue="description" className="w-full">
        <TabsList className={`grid w-full ${faqs.length > 0 ? "grid-cols-4" : "grid-cols-3"} mb-8`}>
          <TabsTrigger value="description">Description</TabsTrigger>
          <TabsTrigger value="specifications">Additional Information</TabsTrigger>
          {faqs.length > 0 && <TabsTrigger value="faqs">FAQs ({faqs.length})</TabsTrigger>}
          <TabsTrigger value="reviews">Customer Reviews ({product.reviews?.length || 0})</TabsTrigger>
        </TabsList>

        <TabsContent value="description" className="space-y-6">
          {hasHtmlMarkup ? (
            <div
              className="prose max-w-none text-gray-600 leading-relaxed space-y-3 [&_h2]:text-xl [&_h2]:font-bold [&_h2]:text-gray-900 [&_h2]:mt-5 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:text-gray-900 [&_h3]:mt-4 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5"
              dangerouslySetInnerHTML={{ __html: sanitizeSeoHtmlSafe(product.description) }}
            />
          ) : (
            <div className="prose max-w-none">
              <p className="text-gray-600 leading-relaxed">{product.description}</p>
            </div>
          )}

          {internalLinks.length > 0 && (
            <div className="pt-4 border-t border-gray-200">
              <h3 className="text-sm font-semibold text-gray-900 mb-2">Explore Related Office Collections & Guides</h3>
              <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
                {internalLinks.map((lnk, idx) => (
                  <Link
                    key={`${lnk.targetUrl}-${idx}`}
                    href={lnk.targetUrl}
                    className="text-[#C53D39] hover:underline font-medium"
                  >
                    {lnk.anchorText || lnk.targetTitle}
                  </Link>
                ))}
              </div>
            </div>
          )}

          {relatedSearchTerms.length > 0 && (
            <div className="pt-4 border-t border-gray-200">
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
        </TabsContent>

        <TabsContent value="specifications" className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {Object.entries(product.specifications).map(([key, value]) => (
              <div key={key} className="flex justify-between py-3 border-b border-gray-200">
                <span className="font-medium text-gray-900">{key}</span>
                <span className="text-gray-600">{value}</span>
              </div>
            ))}
          </div>
        </TabsContent>

        {faqs.length > 0 && (
          <TabsContent value="faqs" className="space-y-4">
            {faqs.map((faq, idx) => (
              <div key={idx} className="border-b border-gray-200 pb-4">
                <h3 className="font-semibold text-gray-900 mb-1">{faq.question}</h3>
                <p className="text-gray-600 leading-relaxed">{faq.answer}</p>
              </div>
            ))}
          </TabsContent>
        )}

        <TabsContent value="reviews" className="space-y-6">
          {product.reviews && product.reviews.length > 0 ? (
            product.reviews.map((review) => (
              <div key={review.id} className="border-b border-gray-200 pb-6">
                <div className="flex items-center justify-between mb-2">
                  <h4 className="font-medium text-gray-900">{review.name}</h4>
                  <span className="text-sm text-gray-500">{review.date}</span>
                </div>
                <div className="flex items-center mb-2">
                  {[...Array(5)].map((_, i) => (
                    <Star
                      key={i}
                      className={`w-4 h-4 ${i < review.rating ? "text-yellow-400 fill-current" : "text-gray-300"}`}
                    />
                  ))}
                </div>
                <p className="text-gray-600">{review.comment}</p>
              </div>
            ))
          ) : (
            <div className="text-center py-8 text-gray-500">No reviews yet. Be the first to review this product!</div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}

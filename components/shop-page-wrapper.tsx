"use client"

import { Suspense } from "react"
import ShopPage from "@/app/shop/page"

interface ShopPageWrapperProps {
  initialSearch?: string
}

export default function ShopPageWrapper({ initialSearch }: ShopPageWrapperProps) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-gray-50 flex items-center justify-center">
          <div className="w-8 h-8 border-4 border-[#C53D39] border-t-transparent rounded-full animate-spin" />
        </div>
      }
    >
      <ShopPage initialSearch={initialSearch} />
    </Suspense>
  )
}

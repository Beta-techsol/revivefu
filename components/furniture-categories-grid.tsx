"use client"

import { useRef, useState } from "react"
import Image from "next/image"
import Link from "next/link"
import { ArrowUpRight, ArrowRight, ArrowLeft } from "lucide-react"

interface CategoryItem {
  id: string
  name: string
  image: string
  alt: string
  href: string
  description: string
}

const categories: CategoryItem[] = [
  {
    id: "office-tables",
    name: "Office Tables",
    image: "/categories/office-table.jpeg",
    alt: "Office tables furniture collection in Pakistan",
    href: "/category/office-tables",
    description: "Professional workspace solutions",
  },
  {
    id: "computer-study-table",
    name: "Study Tables",
    image: "/categories/study-table.webp",
    alt: "Computer and study tables in Pakistan",
    href: "/category/computer-study-table",
    description: "Built for focus and productivity",
  },
  {
    id: "beds",
    name: "Beds",
    image: "/categories/bed.jpeg",
    alt: "Modern beds furniture in Pakistan",
    href: "/category/beds",
    description: "Comfortable sleeping solutions",
  },
  {
    id: "center-tables",
    name: "Center Tables",
    image: "/categories/center-table.jpeg",
    alt: "Living room center tables in Pakistan",
    href: "/category/center-tables",
    description: "Stylish living room centerpieces",
  },
  {
    id: "workstations",
    name: "Workstations",
    image: "/categories/workstation.jpeg",
    alt: "Office workstations in Pakistan",
    href: "/category/workstations",
    description: "Complete office setups",
  },
  {
    id: "office-chairs",
    name: "Office Chairs",
    image: "/categories/office-chair.webp",
    alt: "Ergonomic office chairs in Pakistan",
    href: "/category/office-chairs",
    description: "Ergonomic seating comfort",
  },
  {
    id: "dining-tables",
    name: "Dining Tables",
    image: "/categories/dining-table.jpeg",
    alt: "Dining tables furniture in Pakistan",
    href: "/category/dining-tables",
    description: "Family gathering spaces",
  },
]

export function FurnitureCategoriesGrid() {
  const carouselRef = useRef<HTMLDivElement>(null)
  const [canScrollLeft, setCanScrollLeft] = useState(false)
  const [canScrollRight, setCanScrollRight] = useState(true)

  const updateScrollButtons = () => {
    const el = carouselRef.current
    if (!el) return
    setCanScrollLeft(el.scrollLeft > 4)
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4)
  }

  const scrollCarousel = (direction: "left" | "right") => {
    const el = carouselRef.current
    if (!el) return
    const scrollAmount = Math.max(280, Math.round(el.clientWidth * 0.75))
    el.scrollBy({
      left: direction === "left" ? -scrollAmount : scrollAmount,
      behavior: "smooth",
    })
  }

  return (
    <section
      aria-labelledby="shop-by-category-heading"
      className="py-12 md:py-16 bg-gray-50 relative overflow-hidden"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Header with aligned navigation controls */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8 md:mb-10">
          <div className="text-center sm:text-left">
            <h2
              id="shop-by-category-heading"
              className="text-3xl md:text-4xl font-medium text-gray-900 mb-2"
            >
              Shop by{" "}
              <span className="bg-gradient-to-r from-[#C53D39] to-[#F1BA69] bg-clip-text text-transparent">
                Category
              </span>
            </h2>
            <p className="text-base md:text-lg text-gray-600 max-w-2xl">
              Discover our collection of office and home furniture delivered across Pakistan
            </p>
          </div>

          <div className="flex items-center justify-center sm:justify-end gap-2 shrink-0">
            <button
              type="button"
              onClick={() => scrollCarousel("left")}
              disabled={!canScrollLeft}
              aria-label="Scroll categories left"
              className="w-10 h-10 flex items-center justify-center rounded-full bg-white text-gray-900 border border-gray-300 shadow-sm hover:bg-gradient-to-r hover:from-[#C53D39] hover:to-[#F1BA69] hover:text-white hover:border-transparent disabled:opacity-40 disabled:pointer-events-none transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C53D39]"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => scrollCarousel("right")}
              disabled={!canScrollRight}
              aria-label="Scroll categories right"
              className="w-10 h-10 flex items-center justify-center rounded-full bg-white text-gray-900 border border-gray-300 shadow-sm hover:bg-gradient-to-r hover:from-[#C53D39] hover:to-[#F1BA69] hover:text-white hover:border-transparent disabled:opacity-40 disabled:pointer-events-none transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C53D39]"
            >
              <ArrowRight className="w-5 h-5" />
            </button>
          </div>
        </div>
      </div>

      {/* Horizontal single-pass category cards (no duplicate DOM nodes) */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div
          ref={carouselRef}
          onScroll={updateScrollButtons}
          className="flex gap-4 sm:gap-6 overflow-x-auto pb-4 snap-x snap-mandatory scroll-smooth [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
        >
          {categories.map((category) => (
            <Link
              key={category.id}
              href={category.href}
              aria-label={`Browse ${category.name}`}
              className="group relative block flex-shrink-0 w-[240px] sm:w-[272px] lg:w-[296px] snap-start rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C53D39] focus-visible:ring-offset-2"
            >
              <div className="relative flex flex-col h-full overflow-hidden rounded-2xl bg-white shadow-md border border-gray-100 transition-all duration-300 group-hover:shadow-xl group-hover:-translate-y-1">
                <div className="relative aspect-[4/4] w-full overflow-hidden bg-gray-100">
                  <Image
                    src={category.image}
                    alt={category.alt}
                    fill
                    className="object-cover transition-transform duration-500 group-hover:scale-105"
                    sizes="(max-width: 640px) 240px, (max-width: 1024px) 272px, 296px"
                  />
                </div>
                <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-4 bg-white border-t border-gray-100">
                  <div className="min-w-0">
                    <h3 className="text-base font-medium text-gray-900 truncate group-hover:text-[#C53D39] transition-colors">
                      {category.name}
                    </h3>
                    <p className="text-xs text-gray-500 truncate mt-0.5">{category.description}</p>
                  </div>
                  <div className="w-9 h-9 shrink-0 rounded-full flex items-center justify-center bg-white border border-gray-200 text-gray-600 shadow-sm transition-all duration-200 group-hover:bg-gray-900 group-hover:border-gray-900 group-hover:text-white">
                    <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                  </div>
                </div>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </section>
  )
}

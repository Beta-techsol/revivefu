import type React from "react"
import type { Metadata } from "next"

export const metadata: Metadata = {
  title: "Frequently Asked Questions (FAQ) | Revive Furniture Pakistan",
  description:
    "Find answers to common questions about ordering, delivery, payments, custom furniture, and returns at Revive Furniture Pakistan.",
  alternates: {
    canonical: "https://revivefurniture.pk/faq",
  },
  openGraph: {
    title: "Frequently Asked Questions (FAQ) | Revive Furniture Pakistan",
    description:
      "Find answers to common questions about ordering, delivery, payments, custom furniture, and returns at Revive Furniture Pakistan.",
    url: "https://revivefurniture.pk/faq",
    siteName: "Revive Furniture",
    type: "website",
  },
}

export default function FaqLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>
}

import type React from "react"
import type { Metadata } from "next"

export const metadata: Metadata = {
  title: "Furniture & Interior Design Blog | Revive Furniture Pakistan",
  description:
    "Read guides, workspace setup tips, office furniture buying advice, and interior inspiration from Revive Furniture Pakistan.",
  alternates: {
    canonical: "https://revivefurniture.pk/blog",
  },
  openGraph: {
    title: "Furniture & Interior Design Blog | Revive Furniture Pakistan",
    description:
      "Read guides, workspace setup tips, office furniture buying advice, and interior inspiration from Revive Furniture Pakistan.",
    url: "https://revivefurniture.pk/blog",
    siteName: "Revive Furniture",
    type: "website",
  },
}

export default function BlogLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>
}

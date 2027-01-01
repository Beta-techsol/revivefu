import type { Metadata } from "next"
import HeroSlider from "@/components/about/hero-slider"
import WelcomeSection from "@/components/about/welcome-section"
import TimelineSection from "@/components/about/timeline-section"
import AwardsSection from "@/components/about/awards-section"

export const metadata: Metadata = {
  title: "About Revive Furniture | Our Story & Craftsmanship in Pakistan",
  description:
    "Learn about Revive Furniture's story, craftsmanship, and commitment to durable office and home furniture in Lahore and across Pakistan.",
  alternates: {
    canonical: "https://revivefurniture.pk/about",
  },
  openGraph: {
    title: "About Revive Furniture | Our Story & Craftsmanship in Pakistan",
    description:
      "Learn about Revive Furniture's story, craftsmanship, and commitment to durable office and home furniture in Lahore and across Pakistan.",
    url: "https://revivefurniture.pk/about",
    siteName: "Revive Furniture",
    type: "website",
  },
}

export default function AboutPage() {
  return (
    <div className="min-h-screen">
      <HeroSlider />
      <WelcomeSection />
      <TimelineSection />
      <AwardsSection />
    </div>
  )
}

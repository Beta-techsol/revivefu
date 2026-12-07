import { type NextRequest, NextResponse } from "next/server"
import { revalidatePath } from "next/cache"
import { sql } from "@/lib/db"
import { ensureSeoSchema, hasDatabaseUrl } from "@/lib/seo/db"
import { sanitizeSlugInput } from "@/lib/seo/resolve-active-seo"

interface ProductData {
  name: string
  description: string
  short_description: string
  sku: string
  price: number
  compare_price: number | null
  category: string
  stock_quantity: number
  images: string[]
  status: string
  is_featured: boolean
  is_trending: boolean
  is_best_seller: boolean
  is_hot_selling: boolean
  is_deal_of_day: boolean
  is_latest: boolean
  room_type: string | null
  material: string | null
  color: string | null
  brand: string | null
  weight: number | null
  tags: string[]
}

export async function POST(request: NextRequest) {
  try {
    await ensureSeoSchema()
    const { products } = await request.json()

    if (!products || !Array.isArray(products)) {
      return NextResponse.json({ success: false, error: "Invalid products data" }, { status: 400 })
    }

    const results = []
    const categoriesCreated = new Set<string>()

    for (const productData of products) {
      try {
        if (!productData.name || !productData.price || !productData.category) {
          results.push({
            ...productData,
            status: "error",
            error: "Missing required fields (name, price, category)",
          })
          continue
        }

        const categorySlug = sanitizeSlugInput(productData.category) || "general"

        const existingCategory = await sql`
          SELECT id FROM categories WHERE LOWER(slug) = LOWER(${categorySlug})
        `

        let categoryId
        if (!existingCategory || existingCategory.length === 0) {
          const newCategory = await sql`
            INSERT INTO categories (name, slug, description, is_active)
            VALUES (${productData.category}, ${categorySlug}, ${`Products in ${productData.category} category`}, true)
            RETURNING id
          `
          categoryId = newCategory[0].id
          categoriesCreated.add(productData.category)
        } else {
          categoryId = existingCategory[0].id
        }

        const sku =
          productData.sku || `${categorySlug.toUpperCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`

        const existingSku = await sql`
          SELECT id FROM products WHERE sku = ${sku}
        `

        if (existingSku.length > 0) {
          results.push({
            ...productData,
            status: "error",
            error: "SKU already exists",
          })
          continue
        }

        const product: ProductData = {
          name: String(productData.name).trim(),
          description: productData.description || productData.short_description || "",
          short_description: productData.short_description || productData.description?.substring(0, 200) || "",
          sku,
          price: Number.parseFloat(productData.price.toString()),
          compare_price: productData.compare_price ? Number.parseFloat(productData.compare_price.toString()) : null,
          category: productData.category,
          stock_quantity: Number.parseInt(productData.stock_quantity?.toString() || "0", 10) || 0,
          images: productData.images || [productData.image_url || "/placeholder.jpg"],
          status: productData.status || "active",
          is_featured: Boolean(productData.is_featured),
          is_trending: Boolean(productData.is_trending),
          is_best_seller: Boolean(productData.is_best_seller),
          is_hot_selling: Boolean(productData.is_hot_selling),
          is_deal_of_day: Boolean(productData.is_deal_of_day),
          is_latest: productData.is_latest !== false,
          room_type: productData.room_type || null,
          material: productData.material || null,
          color: productData.color || null,
          brand: productData.brand || null,
          weight: productData.weight ? Number.parseFloat(productData.weight.toString()) : null,
          tags: Array.isArray(productData.tags) ? productData.tags : [],
        }

        let slug = sanitizeSlugInput(productData.slug || product.name) || `product-${Date.now()}`
        if (hasDatabaseUrl) {
          let candidate = slug
          let suffix = 2
          while (suffix < 50) {
            const exists = await sql`SELECT id FROM products WHERE LOWER(slug) = LOWER(${candidate}) LIMIT 1`
            if (!exists || exists.length === 0) break
            candidate = `${slug}-${suffix++}`
          }
          slug = candidate
        }

        const insertedProduct = await sql`
          INSERT INTO products (
            name, description, short_description, sku, price, compare_price,
            category_id, stock_quantity, images, status,
            is_featured, is_trending, is_best_seller, is_hot_selling, is_deal_of_day, is_latest,
            material, color, brand, weight, tags,
            slug, seo_source, meta_title, meta_description, focus_keyword,
            robots_index, robots_follow
          ) VALUES (
            ${product.name},
            ${product.description},
            ${product.short_description},
            ${product.sku},
            ${product.price},
            ${product.compare_price},
            ${categoryId},
            ${product.stock_quantity},
            ${JSON.stringify(product.images)},
            ${product.status},
            ${product.is_featured},
            ${product.is_trending},
            ${product.is_best_seller},
            ${product.is_hot_selling},
            ${product.is_deal_of_day},
            ${product.is_latest},
            ${product.material},
            ${product.color},
            ${product.brand},
            ${product.weight},
            ${JSON.stringify(product.tags)},
            ${slug},
            'manual',
            ${productData.meta_title || product.name},
            ${productData.meta_description || product.short_description || product.description},
            ${productData.focus_keyword || ""},
            true,
            true
          )
          RETURNING id
        `

        const newId = insertedProduct[0].id
        try {
          await sql`
            INSERT INTO product_categories (product_id, category_id)
            VALUES (${newId}, ${categoryId})
            ON CONFLICT (product_id, category_id) DO NOTHING
          `
        } catch {
          // Non-fatal
        }

        results.push({
          ...productData,
          status: "success",
          id: newId,
          slug,
          assignedFlags: [
            product.is_featured && "Featured",
            product.is_trending && "Trending",
            product.is_best_seller && "Best Seller",
            product.is_hot_selling && "Hot Selling",
            product.is_deal_of_day && "Deal of Day",
            product.is_latest && "Latest",
          ].filter(Boolean),
        })
      } catch (error) {
        console.error("Error processing product:", error)
        results.push({
          ...productData,
          status: "error",
          error: error instanceof Error ? error.message : "Failed to create product",
        })
      }
    }

    const successful = results.filter((r) => r.status === "success").length
    const failed = results.filter((r) => r.status === "error").length

    try {
      revalidatePath("/")
      revalidatePath("/shop")
      revalidatePath("/sitemap.xml")
    } catch {}

    return NextResponse.json({
      success: true,
      data: {
        totalProcessed: results.length,
        successful,
        failed,
        skipped: 0,
        categoriesCreated: Array.from(categoriesCreated),
        results,
      },
    })
  } catch (error) {
    console.error("Bulk upload error:", error)
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Bulk upload failed",
      },
      { status: 500 },
    )
  }
}

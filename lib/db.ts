import { neon } from "@neondatabase/serverless"

const UNSAFE_SQL = Symbol("UNSAFE_SQL")

const MOCK_CATEGORIES: any[] = [
  { id: 1, name: "Living Room", slug: "living-room", description: "Sofas, coffee tables, and living room furniture", image_url: "/categories/center-table.jpeg", product_count: "4", is_active: true, sort_order: 1, seo_source: "manual", robots_index: true, robots_follow: true },
  { id: 2, name: "Bed Room", slug: "bed-room", description: "Luxury beds, wardrobes, and bedroom sets", image_url: "/categories/bed.jpeg", product_count: "3", is_active: true, sort_order: 2, seo_source: "manual", robots_index: true, robots_follow: true },
  { id: 3, name: "Office", slug: "office", description: "Executive desks, workstations, and office chairs", image_url: "/categories/office-table.jpeg", product_count: "5", is_active: true, sort_order: 3, seo_source: "manual", robots_index: true, robots_follow: true },
  { id: 4, name: "Dining & Kitchen", slug: "dining", description: "Dining tables, chairs, and tea trolleys", image_url: "/categories/dining-table.jpeg", product_count: "3", is_active: true, sort_order: 4, seo_source: "manual", robots_index: true, robots_follow: true },
  { id: 5, name: "Chairs & Stools", slug: "chairs-stools", description: "Ergonomic chairs, lounge chairs, and bar stools", image_url: "/categories/office-chair.webp", product_count: "4", is_active: true, sort_order: 5, seo_source: "manual", robots_index: true, robots_follow: true },
  { id: 6, name: "Home Decor", slug: "home-decor", description: "Accent tables, decor pieces, and shelving", image_url: "/categories/office-decor.jpeg", product_count: "2", is_active: true, sort_order: 6, seo_source: "manual", robots_index: true, robots_follow: true },
]

const MOCK_ROOM_TYPES = [
  { id: 1, name: "Living Room", slug: "living-room", is_active: true },
  { id: 2, name: "Bed Room", slug: "bed-room", is_active: true },
  { id: 3, name: "Office", slug: "office", is_active: true },
  { id: 4, name: "Home Decor", slug: "home-decor", is_active: true },
  { id: 5, name: "Chairs & Stools", slug: "chairs-stools", is_active: true },
]

const nowIso = new Date().toISOString()

const INITIAL_MOCK_PRODUCTS: any[] = [
  {
    id: 1,
    slug: "modern-l-shaped-sectional-sofa",
    name: "Modern L-Shaped Sectional Sofa",
    price: 145000,
    compare_price: 168000,
    description: "Crafted with solid hardwood framing and breathable performance upholstery for contemporary Pakistani living rooms.",
    short_description: "Plush 5-seater L-shaped sectional sofa with solid wood frame.",
    sku: "REV-SOF-001",
    status: "active",
    stock_quantity: 12,
    images: JSON.stringify(["/products/sofa.webp", "/shop/products/living-room.jpg"]),
    tags: JSON.stringify(["sofa", "living room", "modern"]),
    material: "Solid Sheesham & Linen Fabric",
    color: "Warm Beige",
    brand: "Revive Furniture",
    average_rating: 4.8,
    review_count: 34,
    is_featured: true,
    is_trending: true,
    is_best_seller: true,
    is_hot_selling: true,
    is_deal_of_day: true,
    is_latest: true,
    room_type_id: 1,
    room_type_name: "Living Room",
    room_type_slug: "living-room",
    category_id: 1,
    category_name: "Living Room",
    category_slug: "living-room",
    categories: [{ id: 1, name: "Living Room", slug: "living-room" }],
    created_at: nowIso,
    updated_at: nowIso,
  },
  {
    id: 2,
    slug: "executive-walnut-office-desk",
    name: "Executive Walnut Office Desk",
    price: 89000,
    compare_price: 105000,
    description: "Spacious executive office desk with integrated cable management, soft-close drawers, and matte walnut finish.",
    short_description: "Executive workspace desk in rich walnut veneer and steel.",
    sku: "REV-OFF-002",
    status: "active",
    stock_quantity: 9,
    images: JSON.stringify(["/products/executive-office-desk.webp", "/categories/office-table.jpeg"]),
    tags: JSON.stringify(["desk", "office", "executive"]),
    material: "Walnut Veneer & Powder-Coated Steel",
    color: "Dark Walnut",
    brand: "Revive Furniture",
    average_rating: 4.9,
    review_count: 21,
    is_featured: true,
    is_trending: true,
    is_best_seller: true,
    is_hot_selling: false,
    is_deal_of_day: true,
    is_latest: true,
    room_type_id: 3,
    room_type_name: "Office",
    room_type_slug: "office",
    category_id: 3,
    category_name: "Office",
    category_slug: "office",
    categories: [{ id: 3, name: "Office", slug: "office" }],
    created_at: nowIso,
    updated_at: nowIso,
  },
  {
    id: 3,
    slug: "luxury-king-bedroom-set",
    name: "Luxury King Bedroom Set",
    price: 215000,
    compare_price: 245000,
    description: "Complete master bedroom suite featuring an upholstered headboard king bed and matching side tables.",
    short_description: "King size upholstered bed frame with twin nightstands.",
    sku: "REV-BED-003",
    status: "active",
    stock_quantity: 6,
    images: JSON.stringify(["/products/luxury-bedroom-set.webp", "/shop/products/bed-1.jpg"]),
    tags: JSON.stringify(["bed", "bedroom", "luxury"]),
    material: "Seasoned Kikar Wood & Velvet",
    color: "Champagne Grey",
    brand: "Revive Furniture",
    average_rating: 4.9,
    review_count: 19,
    is_featured: true,
    is_trending: false,
    is_best_seller: true,
    is_hot_selling: true,
    is_deal_of_day: true,
    is_latest: true,
    room_type_id: 2,
    room_type_name: "Bed Room",
    room_type_slug: "bed-room",
    category_id: 2,
    category_name: "Bed Room",
    category_slug: "bed-room",
    categories: [{ id: 2, name: "Bed Room", slug: "bed-room" }],
    created_at: nowIso,
    updated_at: nowIso,
  },
  {
    id: 4,
    slug: "ergonomic-mesh-office-chair",
    name: "Ergonomic Mesh Office Chair",
    price: 38500,
    compare_price: 45000,
    description: "High-back ergonomic task chair with adjustable lumbar support, breathable mesh, and synchro-tilt mechanism.",
    short_description: "Breathable high-back ergonomic chair for long workdays.",
    sku: "REV-CHR-004",
    status: "active",
    stock_quantity: 25,
    images: JSON.stringify(["/products/chair.webp", "/categories/office-chair.webp"]),
    tags: JSON.stringify(["chair", "office", "ergonomic"]),
    material: "Breathable Mesh & Aluminum Base",
    color: "Charcoal Black",
    brand: "Revive Furniture",
    average_rating: 4.7,
    review_count: 42,
    is_featured: true,
    is_trending: true,
    is_best_seller: true,
    is_hot_selling: true,
    is_deal_of_day: true,
    is_latest: true,
    room_type_id: 5,
    room_type_name: "Chairs & Stools",
    room_type_slug: "chairs-stools",
    category_id: 5,
    category_name: "Chairs & Stools",
    category_slug: "chairs-stools",
    categories: [{ id: 5, name: "Chairs & Stools", slug: "chairs-stools" }, { id: 3, name: "Office", slug: "office" }],
    created_at: nowIso,
    updated_at: nowIso,
  },
  {
    id: 5,
    slug: "solid-wood-6-seater-dining-set",
    name: "Solid Wood 6-Seater Dining Set",
    price: 132000,
    compare_price: 155000,
    description: "Hand-finished Sheesham wood dining table paired with six cushioned dining chairs for family gatherings.",
    short_description: "6-seater Sheesham dining table with upholstered chairs.",
    sku: "REV-DIN-005",
    status: "active",
    stock_quantity: 8,
    images: JSON.stringify(["/products/din.webp", "/shop/products/dining-table-1.jpg"]),
    tags: JSON.stringify(["dining", "table", "wooden"]),
    material: "Solid Sheesham Wood",
    color: "Natural Honey Oak",
    brand: "Revive Furniture",
    average_rating: 4.8,
    review_count: 27,
    is_featured: true,
    is_trending: true,
    is_best_seller: true,
    is_hot_selling: false,
    is_deal_of_day: true,
    is_latest: true,
    room_type_id: 1,
    room_type_name: "Living Room",
    room_type_slug: "living-room",
    category_id: 4,
    category_name: "Dining & Kitchen",
    category_slug: "dining",
    categories: [{ id: 4, name: "Dining & Kitchen", slug: "dining" }],
    created_at: nowIso,
    updated_at: nowIso,
  },
  {
    id: 6,
    slug: "modern-sliding-door-wardrobe",
    name: "Modern Sliding Door Wardrobe",
    price: 118000,
    compare_price: 138000,
    description: "Floor-to-ceiling wardrobe with smooth sliding doors, hanging rails, and built-in organizer drawers.",
    short_description: "Spacious contemporary wardrobe with matte laminate finish.",
    sku: "REV-WAR-006",
    status: "active",
    stock_quantity: 5,
    images: JSON.stringify(["/products/war.webp", "/shop/products/wardrobe-1.jpg"]),
    tags: JSON.stringify(["wardrobe", "bedroom", "storage"]),
    material: "Engineered Wood & Matte Laminate",
    color: "Ash Grey & Oak",
    brand: "Revive Furniture",
    average_rating: 4.6,
    review_count: 14,
    is_featured: false,
    is_trending: true,
    is_best_seller: true,
    is_hot_selling: true,
    is_deal_of_day: true,
    is_latest: true,
    room_type_id: 2,
    room_type_name: "Bed Room",
    room_type_slug: "bed-room",
    category_id: 2,
    category_name: "Bed Room",
    category_slug: "bed-room",
    categories: [{ id: 2, name: "Bed Room", slug: "bed-room" }],
    created_at: nowIso,
    updated_at: nowIso,
  },
  {
    id: 7,
    slug: "minimalist-accent-dining-chair",
    name: "Minimalist Accent Dining Chair",
    price: 24500,
    compare_price: 29000,
    description: "Sculpted wooden accent chair with curved backrest and stain-resistant woven seat cushion.",
    short_description: "Versatile wooden accent chair for dining or study.",
    sku: "REV-CHR-007",
    status: "active",
    stock_quantity: 18,
    images: JSON.stringify(["/products/modern-dining-chair.webp", "/categories/center-table.jpeg"]),
    tags: JSON.stringify(["chair", "dining", "accent"]),
    material: "Ash Wood & Boucle Fabric",
    color: "Cream & Natural Wood",
    brand: "Revive Furniture",
    average_rating: 4.7,
    review_count: 16,
    is_featured: true,
    is_trending: true,
    is_best_seller: false,
    is_hot_selling: true,
    is_deal_of_day: true,
    is_latest: true,
    room_type_id: 5,
    room_type_name: "Chairs & Stools",
    room_type_slug: "chairs-stools",
    category_id: 5,
    category_name: "Chairs & Stools",
    category_slug: "chairs-stools",
    categories: [{ id: 5, name: "Chairs & Stools", slug: "chairs-stools" }],
    created_at: nowIso,
    updated_at: nowIso,
  },
  {
    id: 8,
    slug: "marble-top-center-coffee-table",
    name: "Marble-Top Center Coffee Table",
    price: 49500,
    compare_price: 58000,
    description: "Round travertine-inspired coffee table anchored by a solid fluted wood pedestal base.",
    short_description: "Elegant center coffee table for modern living spaces.",
    sku: "REV-TBL-008",
    status: "active",
    stock_quantity: 10,
    images: JSON.stringify(["/shop/products/coffee-table-1.jpg", "/categories/center-table.jpeg"]),
    tags: JSON.stringify(["coffee table", "living room", "decor"]),
    material: "Composite Stone & Solid Oak",
    color: "Ivory & Walnut",
    brand: "Revive Furniture",
    average_rating: 4.8,
    review_count: 11,
    is_featured: true,
    is_trending: true,
    is_best_seller: true,
    is_hot_selling: false,
    is_deal_of_day: true,
    is_latest: true,
    room_type_id: 4,
    room_type_name: "Home Decor",
    room_type_slug: "home-decor",
    category_id: 6,
    category_name: "Home Decor",
    category_slug: "home-decor",
    categories: [{ id: 6, name: "Home Decor", slug: "home-decor" }, { id: 1, name: "Living Room", slug: "living-room" }],
    created_at: nowIso,
    updated_at: nowIso,
  },
  {
    id: 9,
    slug: "zenith-executive-chair",
    name: "Zenith Executive Chair",
    price: 54000,
    compare_price: 64000,
    description: "Executive leatherette high-back office chair featuring multi-angle recline lock, padded armrests, and heavy-duty chrome base.",
    short_description: "Flagship executive office chair built for all-day leadership comfort.",
    sku: "REV-CHR-009",
    status: "active",
    stock_quantity: 0,
    track_quantity: true,
    continue_selling: false,
    images: JSON.stringify(["/categories/office-chair.webp", "/products/chair.webp"]),
    tags: JSON.stringify(["executive chair", "office", "zenith"]),
    material: "Full-Grain PU Leather & Chrome Steel",
    color: "Jet Black",
    brand: "Revive Furniture",
    average_rating: 4.9,
    review_count: 28,
    is_featured: true,
    is_trending: true,
    is_best_seller: true,
    is_hot_selling: true,
    is_deal_of_day: true,
    is_latest: true,
    room_type_id: 3,
    room_type_name: "Office",
    room_type_slug: "office",
    category_id: 3,
    category_name: "Office",
    category_slug: "office",
    categories: [{ id: 3, name: "Office", slug: "office" }, { id: 5, name: "Chairs & Stools", slug: "chairs-stools" }],
    created_at: nowIso,
    updated_at: nowIso,
  },
  {
    id: 10,
    slug: "minimalist-studio-stool",
    name: "Minimalist Studio Stool",
    price: 16500,
    compare_price: null,
    description: null,
    short_description: "Compact counter and studio stool in natural ash.",
    sku: "REV-STL-010",
    status: "active",
    stock_quantity: 4,
    track_quantity: true,
    continue_selling: false,
    images: JSON.stringify(["/shop/products/chair.webp"]),
    tags: JSON.stringify([]),
    material: null,
    color: null,
    brand: null,
    average_rating: 0,
    review_count: 0,
    is_featured: false,
    is_trending: false,
    is_best_seller: false,
    is_hot_selling: false,
    is_deal_of_day: false,
    is_latest: true,
    room_type_id: null,
    room_type_name: null,
    room_type_slug: null,
    category_id: null,
    category_name: null,
    category_slug: null,
    categories: [],
    created_at: nowIso,
    updated_at: nowIso,
  },
]

const MOCK_BLOG_POSTS = [
  {
    id: 1,
    title: "Choosing Solid Wood Furniture for Pakistani Homes",
    slug: "choosing-solid-wood-furniture",
    excerpt: "Compare Sheesham, Kikar, and walnut veneers to pick durable furniture built for local climate and daily living.",
    content: "<p>Investing in solid wood furniture brings warmth, longevity, and timeless craft into every room. Look for kiln-dried timber, mortise-and-tenon joinery, and low-sheen protective finishes.</p>",
    featured_image: "/showcase/modern-living-interior.avif",
    author_name: "Revive Editorial",
    category: "Buying Guides",
    status: "published",
    is_featured: true,
    views: 142,
    tags: ["wood", "sheesham", "buying guide"],
    published_at: nowIso,
    created_at: nowIso,
  },
  {
    id: 2,
    title: "Ergonomic Office Setups That Boost Focus",
    slug: "ergonomic-office-setups-boost-focus",
    excerpt: "How desk height, lumbar support, and clean cable routing transform home and corporate workspaces.",
    content: "<p>An ergonomic desk and supportive mesh chair reduce strain across long workdays while keeping your studio clutter-free.</p>",
    featured_image: "/showcase/modern-office-interior.png",
    author_name: "Revive Editorial",
    category: "Design Tips",
    status: "published",
    is_featured: true,
    views: 98,
    tags: ["office", "ergonomics", "workspace"],
    published_at: nowIso,
    created_at: nowIso,
  },
  {
    id: 3,
    title: "Warm Minimalist Bedroom Ideas for 2026",
    slug: "warm-minimalist-bedroom-ideas",
    excerpt: "Pair upholstered headboards with soft neutral linens and warm oak tones for a restful sanctuary.",
    content: "<p>Layer tactile upholstery, warm timber nightstands, and soft ambient lighting to create a calm, uncluttered bedroom retreat.</p>",
    featured_image: "/showcase/modern-bedroom.avif",
    author_name: "Revive Editorial",
    category: "Interior Trends",
    status: "published",
    is_featured: false,
    views: 76,
    tags: ["bedroom", "minimalist", "decor"],
    published_at: nowIso,
    created_at: nowIso,
  },
]

const INITIAL_MOCK_ADMIN_USERS = [
  {
    id: "1",
    email: "admin@revivefurniture.com",
    name: "Admin User",
    role: "admin",
    password_hash: "$2b$10$qLu7RUKXE/S4HcBrrCyBb.kEiXCDC7S2kniK2pY5RdTvSwpNM3Q3y", // admin123
    is_active: true,
    last_login: null,
  },
]

interface MockDbState {
  products: any[]
  categories: any[]
  roomTypes: any[]
  blogPosts: any[]
  adminUsers: any[]
  orders: any[]
  orderItems: any[]
  orderStatusHistory: any[]
  nextProductId: number
  nextCategoryId: number
  nextOrderId: number
  nextOrderItemId: number
  nextStatusHistoryId: number
}

const globalForMock = globalThis as unknown as { __reviveMockDb?: MockDbState }

function getMockDb(): MockDbState {
  if (!globalForMock.__reviveMockDb) {
    globalForMock.__reviveMockDb = {
      products: INITIAL_MOCK_PRODUCTS.map((p) => ({
        seo_source: "manual",
        robots_index: true,
        robots_follow: true,
        ...p,
      })),
      categories: MOCK_CATEGORIES.map((c) => ({ ...c })),
      roomTypes: MOCK_ROOM_TYPES.map((r) => ({ ...r })),
      blogPosts: MOCK_BLOG_POSTS.map((b) => ({ ...b })),
      adminUsers: INITIAL_MOCK_ADMIN_USERS.map((u) => ({ ...u })),
      orders: [],
      orderItems: [],
      orderStatusHistory: [],
      nextProductId: 11,
      nextCategoryId: 7,
      nextOrderId: 1,
      nextOrderItemId: 1,
      nextStatusHistoryId: 1,
    }
  }
  return globalForMock.__reviveMockDb
}

let warnedMock = false

function logMockWarning() {
  if (!warnedMock) {
    warnedMock = true
    console.warn("[AI Studio] DATABASE_URL is not set — using in-memory mock database.")
  }
}

function handleTaggedMutation(strings: TemplateStringsArray, values: any[]): any[] | null {
  const fullSql = strings.join("?").replace(/\s+/g, " ").trim()
  const lower = fullSql.toLowerCase()
  const db = getMockDb()

  // UPDATE products SET ...
  if (lower.startsWith("update products set")) {
    let whereId: any = null
    const updates: Record<string, any> = {}
    let inWhere = false

    // Check for inline SQL literals
    if (/continue_selling\s*=\s*true/i.test(fullSql)) {
      updates.continue_selling = true
    } else if (/continue_selling\s*=\s*false/i.test(fullSql)) {
      updates.continue_selling = false
    }

    if (/track_quantity\s*=\s*true/i.test(fullSql)) {
      updates.track_quantity = true
    } else if (/track_quantity\s*=\s*false/i.test(fullSql)) {
      updates.track_quantity = false
    }

    for (let i = 0; i < values.length; i++) {
      const seg = strings[i]
      if (/\bwhere\b/i.test(seg)) {
        inWhere = true
      }
      const colMatch = seg.match(/(\w+)\s*=\s*$/i)
      if (colMatch) {
        const col = colMatch[1].toLowerCase()
        if (inWhere && col === "id") {
          whereId = values[i]
        } else if (!inWhere) {
          updates[col] = values[i]
        }
      }
    }

    // Support ANY array parameter in values
    const idArray = Array.isArray(whereId)
      ? whereId
      : values.find((v) => Array.isArray(v))

    const targets = db.products.filter((p) => {
      if (idArray && Array.isArray(idArray)) {
        return idArray.map(String).includes(String(p.id))
      }
      if (whereId !== null && whereId !== undefined) {
        return String(p.id) === String(whereId)
      }
      if (/continue_selling\s+is\s+not\s+true/i.test(fullSql) || /continue_selling\s*=\s*false/i.test(fullSql)) {
        return !p.continue_selling
      }
      return true
    })

    if (targets.length === 0) return []

    const nextCategory = updates.category_id
      ? db.categories.find((c) => String(c.id) === String(updates.category_id))
      : null
    const nextRoomType = updates.room_type_id
      ? db.roomTypes.find((r) => String(r.id) === String(updates.room_type_id))
      : null

    const updatedList = targets.map((existing) => {
      const updated = {
        ...existing,
        ...updates,
        updated_at: new Date().toISOString(),
        ...(updates.category_id !== undefined
          ? {
              category_name: nextCategory?.name || null,
              category_slug: nextCategory?.slug || null,
              categories: nextCategory ? [{ id: nextCategory.id, name: nextCategory.name, slug: nextCategory.slug }] : [],
            }
          : {}),
        ...(updates.room_type_id !== undefined
          ? {
              room_type_name: nextRoomType?.name || null,
              room_type_slug: nextRoomType?.slug || null,
            }
          : {}),
      }
      const idx = db.products.findIndex((p) => String(p.id) === String(existing.id))
      if (idx !== -1) {
        db.products[idx] = updated
      }
      return { id: updated.id, slug: updated.slug, stock_quantity: updated.stock_quantity, continue_selling: updated.continue_selling }
    })

    return updatedList
  }

  // INSERT INTO products (...) VALUES (...)
  if (lower.startsWith("insert into products")) {
    const colListMatch = fullSql.match(/insert into products\s*\(([^)]+)\)/i)
    if (colListMatch) {
      const cols = colListMatch[1].split(",").map((c) => c.trim().toLowerCase())
      const record: Record<string, any> = {
        id: db.nextProductId++,
        average_rating: 0,
        review_count: 0,
        seo_source: "manual",
        robots_index: true,
        robots_follow: true,
        categories: [],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }
      cols.forEach((col, i) => {
        if (i < values.length) record[col] = values[i]
      })
      if (record.category_id) {
        const cat = db.categories.find((c) => String(c.id) === String(record.category_id))
        if (cat) {
          record.category_name = cat.name
          record.category_slug = cat.slug
          record.categories = [{ id: cat.id, name: cat.name, slug: cat.slug }]
        }
      }
      db.products.unshift(record)
      return [{ id: record.id, name: record.name, sku: record.sku, slug: record.slug }]
    }
  }

  // INSERT INTO product_categories (product_id, category_id)
  if (lower.startsWith("insert into product_categories")) {
    const [prodId, catId] = values
    const prod = db.products.find((p) => String(p.id) === String(prodId))
    const cat = db.categories.find((c) => String(c.id) === String(catId))
    if (prod && cat) {
      const existing = Array.isArray(prod.categories) ? prod.categories : []
      if (!existing.some((c: any) => String(c.id) === String(cat.id))) {
        prod.categories = [...existing, { id: cat.id, name: cat.name, slug: cat.slug }]
      }
      if (!prod.category_id) {
        prod.category_id = cat.id
        prod.category_name = cat.name
        prod.category_slug = cat.slug
      }
    }
    return []
  }

  // DELETE FROM product_categories WHERE product_id = ?
  if (lower.startsWith("delete from product_categories")) {
    const prodId = values[0]
    const prod = db.products.find((p) => String(p.id) === String(prodId))
    if (prod) prod.categories = []
    return []
  }

  // DELETE FROM products WHERE id = ?
  if (lower.startsWith("delete from products")) {
    const whereId = values[0]
    const idx = db.products.findIndex((p) => String(p.id) === String(whereId))
    if (idx === -1) return []
    const [removed] = db.products.splice(idx, 1)
    return [{ id: removed.id, slug: removed.slug }]
  }

  // INSERT INTO categories (...) VALUES (...)
  if (lower.startsWith("insert into categories")) {
    const colListMatch = fullSql.match(/insert into categories\s*\(([^)]+)\)/i)
    if (colListMatch) {
      const cols = colListMatch[1].split(",").map((c) => c.trim().toLowerCase())
      const record: Record<string, any> = {
        id: db.nextCategoryId++,
        is_active: true,
        sort_order: 0,
        seo_source: "manual",
        robots_index: true,
        robots_follow: true,
        product_count: "0",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }
      const valuesMatch = fullSql.match(/values\s*\(([\s\S]+)\)\s*(?:returning|$)/i)
      if (valuesMatch) {
        const rawArgs = valuesMatch[1].split(",").map((s) => s.trim())
        let valIdx = 0
        cols.forEach((col, i) => {
          const expr = rawArgs[i] || ""
          if (expr === "true") record[col] = true
          else if (expr === "false") record[col] = false
          else if (/^\d+$/.test(expr)) record[col] = Number(expr)
          else if (valIdx < values.length) record[col] = values[valIdx++]
        })
      } else {
        cols.forEach((col, i) => {
          if (i < values.length) record[col] = values[i]
        })
      }
      db.categories.push(record)
      return [record]
    }
  }

  // UPDATE categories SET ... WHERE id = ?
  if (lower.startsWith("update categories set")) {
    let whereId: any = null
    const updates: Record<string, any> = {}
    let inWhere = false
    for (let i = 0; i < values.length; i++) {
      const seg = strings[i]
      if (/\bwhere\b/i.test(seg)) inWhere = true
      const colMatch = seg.match(/(\w+)\s*=\s*$/i)
      if (colMatch) {
        const col = colMatch[1].toLowerCase()
        if (inWhere && col === "id") whereId = values[i]
        else if (!inWhere) updates[col] = values[i]
      }
    }
    const idx = db.categories.findIndex((c) => String(c.id) === String(whereId))
    if (idx === -1) return []
    const updated = { ...db.categories[idx], ...updates, updated_at: new Date().toISOString() }
    db.categories[idx] = updated
    return [updated]
  }

  // DELETE FROM categories WHERE id = ?
  if (lower.startsWith("delete from categories")) {
    const whereId = values[0]
    const idx = db.categories.findIndex((c) => String(c.id) === String(whereId))
    if (idx === -1) return []
    const [removed] = db.categories.splice(idx, 1)
    return [removed]
  }


  // INSERT INTO orders (...) VALUES (...) RETURNING *
  if (lower.startsWith("insert into orders")) {
    const colListMatch = fullSql.match(/insert into orders\s*\(([^)]+)\)/i)
    if (colListMatch) {
      const cols = colListMatch[1].split(",").map((c) => c.trim().toLowerCase())
      const record: Record<string, any> = {
        id: db.nextOrderId++,
        status: "pending",
        payment_status: "pending",
        payment_method: "advance_50_cod_50",
        is_viewed: false,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }
      // Map values to parameter placeholders by inspecting the VALUES(...) list
      const valuesMatch = fullSql.match(/values\s*\(([\s\S]+)\)\s*(?:returning|$)/i)
      if (valuesMatch) {
        const rawArgs = valuesMatch[1].split(",").map((s) => s.trim())
        let valIdx = 0
        cols.forEach((col, i) => {
          const expr = rawArgs[i] || ""
          if (expr === "NOW()" || expr === "CURRENT_TIMESTAMP") {
            record[col] = new Date().toISOString()
          } else if (/^'[^']*'$/.test(expr)) {
            record[col] = expr.slice(1, -1)
          } else if (valIdx < values.length) {
            record[col] = values[valIdx++]
          }
        })
      } else {
        cols.forEach((col, i) => {
          if (i < values.length) record[col] = values[i]
        })
      }
      db.orders.unshift(record)
      return [record]
    }
  }

  // INSERT INTO order_items (...) VALUES (...)
  if (lower.startsWith("insert into order_items")) {
    const colListMatch = fullSql.match(/insert into order_items\s*\(([^)]+)\)/i)
    if (colListMatch) {
      const cols = colListMatch[1].split(",").map((c) => c.trim().toLowerCase())
      const record: Record<string, any> = {
        id: db.nextOrderItemId++,
        created_at: new Date().toISOString(),
      }
      const valuesMatch = fullSql.match(/values\s*\(([\s\S]+)\)\s*(?:returning|$)/i)
      if (valuesMatch) {
        const rawArgs = valuesMatch[1].split(",").map((s) => s.trim())
        let valIdx = 0
        cols.forEach((col, i) => {
          const expr = rawArgs[i] || ""
          if (expr === "NOW()" || expr === "CURRENT_TIMESTAMP") {
            record[col] = new Date().toISOString()
          } else if (/^'[^']*'$/.test(expr)) {
            record[col] = expr.slice(1, -1)
          } else if (valIdx < values.length) {
            record[col] = values[valIdx++]
          }
        })
      } else {
        cols.forEach((col, i) => {
          if (i < values.length) record[col] = values[i]
        })
      }
      db.orderItems.push(record)
      return [record]
    }
  }

  // INSERT INTO order_status_history (...) VALUES (...)
  if (lower.startsWith("insert into order_status_history")) {
    const colListMatch = fullSql.match(/insert into order_status_history\s*\(([^)]+)\)/i)
    if (colListMatch) {
      const cols = colListMatch[1].split(",").map((c) => c.trim().toLowerCase())
      const record: Record<string, any> = {
        id: db.nextStatusHistoryId++,
        created_at: new Date().toISOString(),
      }
      const valuesMatch = fullSql.match(/values\s*\(([\s\S]+)\)\s*(?:returning|$)/i)
      if (valuesMatch) {
        const rawArgs = valuesMatch[1].split(",").map((s) => s.trim())
        let valIdx = 0
        cols.forEach((col, i) => {
          const expr = rawArgs[i] || ""
          if (expr === "NOW()" || expr === "CURRENT_TIMESTAMP") {
            record[col] = new Date().toISOString()
          } else if (/^'[^']*'$/.test(expr)) {
            record[col] = expr.slice(1, -1)
          } else if (valIdx < values.length) {
            record[col] = values[valIdx++]
          }
        })
      }
      db.orderStatusHistory.push(record)
      return [record]
    }
  }

  // UPDATE orders SET ... WHERE id = ?
  if (lower.startsWith("update orders")) {
    const whereId = values[values.length - 1]
    const idx = db.orders.findIndex((o) => String(o.id) === String(whereId))
    if (idx === -1) return []
    const setPartMatch = fullSql.match(/set\s+([\s\S]+?)\s+where/i)
    const updated = { ...db.orders[idx], updated_at: new Date().toISOString() }
    if (setPartMatch) {
      const assignments = setPartMatch[1].split(",").map((s) => s.trim())
      let valIdx = 0
      for (const assign of assignments) {
        const eqIdx = assign.indexOf("=")
        if (eqIdx === -1) continue
        const col = assign.slice(0, eqIdx).trim().toLowerCase()
        const rhs = assign.slice(eqIdx + 1).trim()
        if (rhs === "NOW()" || rhs === "CURRENT_TIMESTAMP") {
          updated[col] = new Date().toISOString()
        } else if (rhs.includes("?")) {
          updated[col] = values[valIdx++]
        }
      }
    }
    db.orders[idx] = updated
    return [updated]
  }

  // DELETE FROM order_items / order_status_history / orders
  if (lower.startsWith("delete from order_items")) {
    const orderId = values[0]
    db.orderItems = db.orderItems.filter((oi) => String(oi.order_id) !== String(orderId))
    return []
  }
  if (lower.startsWith("delete from order_status_history")) {
    const orderId = values[0]
    db.orderStatusHistory = db.orderStatusHistory.filter((h) => String(h.order_id) !== String(orderId))
    return []
  }
  if (lower.startsWith("delete from orders")) {
    const orderId = values[0]
    const idx = db.orders.findIndex((o) => String(o.id) === String(orderId))
    if (idx === -1) return []
    const [removed] = db.orders.splice(idx, 1)
    return [removed]
  }

  // UPDATE admin_users SET last_login = ... WHERE id = ?
  if (lower.startsWith("update admin_users")) {
    const whereId = values[values.length - 1]
    const admin = db.adminUsers.find((u) => String(u.id) === String(whereId))
    if (admin) {
      admin.last_login = new Date().toISOString()
    }
    return []
  }

  return null
}

function runMockQuery(queryText: string): any[] {
  logMockWarning()
  const db = getMockDb()

  const q = queryText.replace(/\s+/g, " ").trim()
  const qLower = q.toLowerCase()

  // DDL queries like ALTER TABLE
  if (qLower.startsWith("alter table")) {
    return []
  }

  // Raw UPDATE products queries
  if (qLower.startsWith("update products")) {
    let targets = [...db.products]
    const inMatch = q.match(/where\s+id\s+in\s*\(([^)]+)\)/i)
    if (inMatch) {
      const ids = inMatch[1].split(",").map((s) => s.trim().replace(/['"]/g, ""))
      targets = targets.filter((p) => ids.includes(String(p.id)))
    }
    const anyMatch = q.match(/where\s+id\s*=\s*any\s*\('?\{([^}]+)\}'?\)/i)
    if (anyMatch) {
      const ids = anyMatch[1].split(",").map((s) => s.trim().replace(/['"]/g, ""))
      targets = targets.filter((p) => ids.includes(String(p.id)))
    }
    if (qLower.includes("continue_selling is not true") || qLower.includes("continue_selling = false")) {
      targets = targets.filter((p) => !p.continue_selling)
    }

    const setContinueSelling = /continue_selling\s*=\s*true/i.test(q)
    const setTrackQuantity = /track_quantity\s*=\s*true/i.test(q)

    targets.forEach((p) => {
      if (setContinueSelling) p.continue_selling = true
      if (setTrackQuantity) p.track_quantity = true
      p.updated_at = new Date().toISOString()
    })

    return targets.map((p) => ({ id: p.id, continue_selling: p.continue_selling }))
  }

  // Admin user authentication query
  if (qLower.includes("from admin_users")) {
    const emailMatch = q.match(/email\s*=\s*'([^']+)'/i)
    if (emailMatch) {
      return db.adminUsers.filter(
        (u) => u.email.toLowerCase() === emailMatch[1].toLowerCase() && u.is_active,
      )
    }
    return [...db.adminUsers]
  }

  if (qLower.includes("count(") && !qLower.includes("from orders o") && !qLower.includes("group by")) {
    let countVal = 0
    if (qLower.includes("from products")) {
      if (qLower.includes("continue_selling is not true") || qLower.includes("continue_selling = false")) {
        countVal = db.products.filter((p) => !p.continue_selling).length
      } else if (qLower.includes("continue_selling = true")) {
        countVal = db.products.filter((p) => Boolean(p.continue_selling)).length
      } else {
        countVal = filterMockProducts(db, q, qLower).length
      }
    } else if (qLower.includes("from categories")) countVal = db.categories.length
    else if (qLower.includes("from blog_posts")) countVal = db.blogPosts.length
    else if (qLower.includes("from orders")) {
      const idMatch = q.match(/where\s+id\s*=\s*'?(\d+)'?/i)
      countVal = idMatch
        ? db.orders.filter((o) => String(o.id) === idMatch[1]).length
        : db.orders.length
    } else if (qLower.includes("from order_items")) {
      const oidMatch = q.match(/order_id\s*=\s*'?(\d+)'?/i)
      const matched = oidMatch ? db.orderItems.filter((oi) => String(oi.order_id) === oidMatch[1]) : db.orderItems
      const totalItems = matched.reduce((acc, oi) => acc + (Number(oi.quantity) || 0), 0)
      return [
        {
          count: String(matched.length),
          total: String(matched.length),
          item_count: String(matched.length),
          total_items: String(totalItems),
        },
      ]
    }
    const totalRevenue = db.orders.reduce((acc, o) => acc + (Number(o.total_amount) || 0), 0)
    return [
      {
        count: String(countVal),
        total: String(countVal),
        unviewed_count: String(db.orders.filter((o) => !o.is_viewed).length),
        total_orders: String(db.orders.length),
        total_revenue: String(totalRevenue),
        total_customers: String(new Set(db.orders.map((o) => o.customer_email)).size),
        total_products: String(db.products.length),
      },
    ]
  }

  if (qLower.includes("sum(") && qLower.includes("from orders") && !qLower.includes("group by") && !qLower.includes("left join order_items")) {
    return [{ total_revenue: "0", total_orders: "0", paid_amount: "0", pending_amount: "0", unpaid_amount: "0" }]
  }

  if (/^(insert|update|delete|create|alter|drop|truncate)\b/i.test(q)) {
    return []
  }


  if (qLower.includes("from order_items")) {
    const orderIdMatch = q.match(/order_id\s*=\s*'?(\d+)'?/i)
    let matched = orderIdMatch
      ? db.orderItems.filter((oi) => String(oi.order_id) === orderIdMatch[1])
      : [...db.orderItems]
    return matched.map((oi) => {
      const prod = db.products.find((p) => String(p.id) === String(oi.product_id))
      return {
        ...oi,
        product_name: oi.product_name || prod?.name || "Furniture Item",
        db_product_name: prod?.name || null,
        product_sku: prod?.sku || oi.sku || "N/A",
        product_price: oi.unit_price ?? oi.price ?? prod?.price ?? 0,
        db_product_price: prod?.price ?? null,
        product_images: prod?.images ?? (oi.product_image ? [oi.product_image] : null),
      }
    })
  }

  if (qLower.includes("from order_status_history")) {
    const orderIdMatch = q.match(/order_id\s*=\s*'?(\d+)'?/i)
    const matched = orderIdMatch
      ? db.orderStatusHistory.filter((h) => String(h.order_id) === orderIdMatch[1])
      : [...db.orderStatusHistory]
    return qLower.includes("desc") ? [...matched].reverse() : [...matched]
  }

  if (qLower.includes("from orders")) {
    const orderNumMatch =
      q.match(/lower\(order_number\)\s*=\s*lower\('([^']+)'\)/i) ||
      q.match(/order_number\s*=\s*'([^']+)'/i)
    if (orderNumMatch) {
      return db.orders.filter((o) => o.order_number.toLowerCase() === orderNumMatch[1].toLowerCase())
    }
    const idMatch = q.match(/where\s+(?:o\.)?id\s*=\s*'?(\d+)'?/i)
    if (idMatch) {
      return db.orders.filter((o) => String(o.id) === idMatch[1])
    }
    let filtered = [...db.orders]
    const statusMatch = q.match(/status\s*=\s*'([^']+)'/i)
    if (statusMatch) {
      filtered = filtered.filter((o) => o.status === statusMatch[1])
    }
    if (qLower.includes("left join order_items")) {
      return filtered.map((o) => {
        const items = db.orderItems.filter((oi) => String(oi.order_id) === String(o.id))
        return {
          ...o,
          item_count: items.length,
          total_items: items.reduce((sum, i) => sum + (Number(i.quantity) || 0), 0),
        }
      })
    }
    return filtered
  }

  // Category lookup (e.g., search route, slug lookup, admin categories)
  if (qLower.includes("from categories") && !qLower.includes("from products") && !qLower.includes("join products")) {
    const slugMatch = q.match(/(?:lower\()?(?:c\.)?slug\)?\s*=\s*(?:lower\()?'([^']+)'\)?/i)
    if (slugMatch) {
      const targetSlug = slugMatch[1].toLowerCase()
      const notIdMatch = q.match(/(?:c\.)?id(?:::text)?\s*(?:!=|<>)\s*'?([^'\s)]+)'?/i)
      return db.categories.filter(
        (c) =>
          c.slug.toLowerCase() === targetSlug &&
          (!notIdMatch || String(c.id) !== notIdMatch[1]) &&
          (!qLower.includes("is_active = true") || c.is_active !== false),
      )
    }
    const idMatch = q.match(/where\s+(?:c\.)?id(?:::text)?\s*=\s*'?([^'\s)]+)'?/i)
    if (idMatch) {
      return db.categories.filter((c) => String(c.id) === idMatch[1])
    }
    const ilikeMatch = q.match(/name\s+ilike\s+'([^']+)'/i)
    if (ilikeMatch) {
      const needle = ilikeMatch[1].replace(/%/g, "").toLowerCase()
      const exact = !ilikeMatch[1].includes("%")
      return db.categories.filter((c) =>
        exact
          ? c.name.toLowerCase() === needle || c.slug.toLowerCase() === needle
          : c.name.toLowerCase().includes(needle) || c.slug.toLowerCase().includes(needle),
      )
    }
    return qLower.includes("is_active = true")
      ? db.categories.filter((c) => c.is_active !== false)
      : [...db.categories]
  }

  if (qLower.includes("from products")) {
    const skuMatch = q.match(/where\s+(?:p\.)?sku\s*=\s*'([^']+)'/i)
    if (skuMatch) {
      return db.products.filter((p) => String(p.sku || "").toLowerCase() === skuMatch[1].toLowerCase())
    }

    const slugMatch = q.match(/p\.slug\s*=\s*'([^']+)'/i) || q.match(/slug\s*=\s*'([^']+)'/i)
    if (slugMatch) {
      return db.products.filter(
        (p) => p.slug === slugMatch[1] && (!qLower.includes("p.status = 'active'") || p.status === "active"),
      )
    }

    const idMatch = q.match(/p\.id\s*=\s*'?(\d+)'?/i)
    if (idMatch) {
      return db.products.filter((p) => String(p.id) === idMatch[1])
    }

    let filtered = filterMockProducts(db, q, qLower)

    const exactSkuMatch = q.match(/lower\(trim\(coalesce\(p\.sku,\s*''\)\)\)\s*=\s*lower\('([^']+)'\)/i)
    if (exactSkuMatch) {
      const exactTerm = exactSkuMatch[1].toLowerCase()
      const compactTerm = exactTerm.replace(/[^a-z0-9]+/g, "")
      filtered.sort((a, b) => {
        const skuA = String(a.sku || "").trim().toLowerCase()
        const skuB = String(b.sku || "").trim().toLowerCase()
        const rank = (p: any, sku: string) => {
          if (sku === exactTerm) return 0
          if (String(p.id) === exactTerm) return 1
          if (compactTerm && sku.replace(/[^a-z0-9]+/g, "") === compactTerm) return 2
          if (sku.startsWith(exactTerm)) return 3
          if (String(p.name || "").toLowerCase().startsWith(exactTerm)) return 4
          return 5
        }
        return rank(a, skuA) - rank(b, skuB)
      })
    }

    const offsetMatch = q.match(/offset\s+(\d+)/i)
    const offset = offsetMatch ? Math.max(0, Number.parseInt(offsetMatch[1], 10) || 0) : 0
    const limitMatch = q.match(/limit\s+(\d+)/i)
    if (limitMatch) {
      const limit = Number.parseInt(limitMatch[1], 10)
      if (Number.isFinite(limit) && limit > 0) {
        filtered = filtered.slice(offset, offset + limit)
      }
    } else if (offset > 0) {
      filtered = filtered.slice(offset)
    }

    return filtered
  }

  if (qLower.includes("from categories")) {
    return [...db.categories]
  }

  if (qLower.includes("from room_type")) {
    return [...db.roomTypes]
  }

  if (qLower.includes("from blog_posts")) {
    const slugMatch = q.match(/slug\s*=\s*'([^']+)'/i)
    if (slugMatch) {
      return db.blogPosts.filter((b) => b.slug === slugMatch[1])
    }
    return [...db.blogPosts]
  }

  return []
}

function filterMockProducts(db: MockDbState, q: string, qLower: string): any[] {
  let filtered = [...db.products]

  if (qLower.includes("p.status = 'active'")) {
    filtered = filtered.filter((p) => p.status === "active")
  }

  const statusLowerMatch = q.match(/lower\(coalesce\(p\.status,\s*'active'\)\)\s*=\s*'([^']+)'/i)
  if (statusLowerMatch) {
    const targetStatus = statusLowerMatch[1].toLowerCase()
    filtered = filtered.filter((p) => String(p.status || "active").toLowerCase() === targetStatus)
  }

  const cteCatMatch = q.match(/where\s+lower\(slug\)\s*=\s*lower\('([^']+)'\)\s+or\s+id::text\s*=\s*'([^']+)'/i)
  if (cteCatMatch) {
    const targetCat = cteCatMatch[1].toLowerCase()
    const matchedCatIds = new Set(
      db.categories
        .filter((c) => String(c.slug).toLowerCase() === targetCat || String(c.id).toLowerCase() === targetCat)
        .map((c) => String(c.id)),
    )
    // Include descendant categories if any exist
    let added = true
    while (added) {
      added = false
      for (const c of db.categories) {
        if (c.parent_id && matchedCatIds.has(String(c.parent_id)) && !matchedCatIds.has(String(c.id))) {
          matchedCatIds.add(String(c.id))
          added = true
        }
      }
    }
    filtered = filtered.filter(
      (p) =>
        (p.category_id !== null && p.category_id !== undefined && matchedCatIds.has(String(p.category_id))) ||
        String(p.category_slug || "").toLowerCase() === targetCat ||
        (Array.isArray(p.categories) &&
          p.categories.some(
            (c: any) =>
              matchedCatIds.has(String(c.id)) || String(c.slug || "").toLowerCase() === targetCat,
          )),
    )
  }

  const catSlugMatch = q.match(/cat\.slug\s*=\s*'([^']+)'/i)
  if (catSlugMatch) {
    filtered = filtered.filter(
      (p) =>
        p.category_slug === catSlugMatch[1] ||
        (Array.isArray(p.categories) && p.categories.some((c: any) => c.slug === catSlugMatch[1])),
    )
  }

  const catIdMatch = q.match(/c\.id\s*=\s*'?(\d+)'?/i)
  if (catIdMatch) {
    filtered = filtered.filter(
      (p) =>
        String(p.category_id) === catIdMatch[1] ||
        (Array.isArray(p.categories) && p.categories.some((c: any) => String(c.id) === catIdMatch[1])),
    )
  }

  const roomSlugMatch = q.match(/rt\.slug\s*=\s*'([^']+)'/i)
  if (roomSlugMatch) {
    filtered = filtered.filter((p) => p.room_type_slug === roomSlugMatch[1])
  }

  const ilikeMatch = q.match(/ilike\s+'%((?:[^'%\\]|\\.|'')+)%'/i)
  if (ilikeMatch) {
    const rawNeedle = ilikeMatch[1].replace(/''/g, "'").replace(/\\([%_\\])/g, "$1").toLowerCase()
    const compactNeedle = rawNeedle.replace(/[^a-z0-9]+/g, "")
    filtered = filtered.filter((p) => {
      const catNames = Array.isArray(p.categories)
        ? p.categories.map((c: any) => `${c.name || ""} ${c.slug || ""}`).join(" ")
        : ""
      const tagsStr = Array.isArray(p.tags) ? p.tags.join(" ") : String(p.tags || "")
      const hay = [
        p.id,
        p.name,
        p.slug,
        p.description,
        p.short_description,
        p.sku,
        p.material,
        p.color,
        p.brand,
        p.category_name,
        p.category_slug,
        catNames,
        tagsStr,
        p.room_type_name,
      ]
        .filter((v) => v !== null && v !== undefined && v !== "")
        .join(" ")
        .toLowerCase()
      if (hay.includes(rawNeedle)) return true
      if (compactNeedle.length >= 2) {
        const skuCompact = String(p.sku || "").toLowerCase().replace(/[^a-z0-9]+/g, "")
        const nameCompact = String(p.name || "").toLowerCase().replace(/[^a-z0-9]+/g, "")
        const slugCompact = String(p.slug || "").toLowerCase().replace(/[^a-z0-9]+/g, "")
        return (
          skuCompact.includes(compactNeedle) ||
          nameCompact.includes(compactNeedle) ||
          slugCompact.includes(compactNeedle)
        )
      }
      return false
    })
  }

  if (qLower.includes("is_trending = true")) filtered = filtered.filter((p) => p.is_trending)
  if (qLower.includes("is_deal_of_day = true")) filtered = filtered.filter((p) => p.is_deal_of_day)
  if (qLower.includes("is_best_seller = true")) filtered = filtered.filter((p) => p.is_best_seller)
  if (qLower.includes("is_featured = true")) filtered = filtered.filter((p) => p.is_featured)
  if (qLower.includes("is_hot_selling = true")) filtered = filtered.filter((p) => p.is_hot_selling)
  if (qLower.includes("is_latest = true")) filtered = filtered.filter((p) => p.is_latest)

  return filtered
}

function interpolateParams(queryText: string, params?: any[]): string {
  if (!params || params.length === 0) return queryText
  return queryText.replace(/\$(\d+)/g, (match, numStr) => {
    const idx = Number.parseInt(numStr, 10) - 1
    if (idx < 0 || idx >= params.length) return match
    const val = params[idx]
    if (val === null || val === undefined) return "NULL"
    if (typeof val === "number" || typeof val === "boolean") return String(val)
    if (Array.isArray(val)) return `ARRAY[${val.map((v) => `'${String(v).replace(/'/g, "''")}'`).join(",")}]`
    return `'${String(val).replace(/'/g, "''")}'`
  })
}

function buildSqlText(strings: TemplateStringsArray, values: any[]): string {
  let out = ""
  for (let i = 0; i < strings.length; i++) {
    out += strings[i]
    if (i < values.length) {
      const val = values[i]
      if (val && typeof val === "object" && UNSAFE_SQL in val) {
        out += val[UNSAFE_SQL]
      } else if (typeof val === "string") {
        out += `'${val.replace(/'/g, "''")}'`
      } else if (val === null || val === undefined) {
        out += "NULL"
      } else {
        out += String(val)
      }
    }
  }
  return out
}

function createMockSql(): any {
  const mockSql: any = async (strings: TemplateStringsArray, ...values: any[]) => {
    logMockWarning()
    const handled = handleTaggedMutation(strings, values)
    if (handled !== null) {
      return handled
    }
    const queryText = buildSqlText(strings, values)
    return runMockQuery(queryText)
  }

  mockSql.query = async (queryText: string, params?: any[]) => {
    return runMockQuery(interpolateParams(queryText, params))
  }

  mockSql.unsafe = (queryText: string) => {
    const promise = Promise.resolve().then(() => runMockQuery(queryText)) as any
    promise[UNSAFE_SQL] = queryText
    return promise
  }

  mockSql.begin = async (fn: (txSql: any) => Promise<any>) => {
    return fn(mockSql)
  }

  return mockSql
}

export const sql: any = process.env.DATABASE_URL ? neon(process.env.DATABASE_URL) : createMockSql()

export async function testConnection() {
  if (!process.env.DATABASE_URL) {
    return false
  }
  try {
    const result = await sql`SELECT NOW() as current_time`
    console.log("Database connected successfully:", result[0]?.current_time)
    return true
  } catch (error) {
    console.error("Database connection failed:", error)
    return false
  }
}

export function handleDbError(error: any) {
  console.error("Database error:", error)
  if (error?.code === "23505") {
    return "Duplicate entry found"
  } else if (error?.code === "23503") {
    return "Referenced record not found"
  } else if (error?.code === "42P01") {
    return "Table does not exist"
  } else {
    return "Database operation failed"
  }
}

import { sql } from "@/lib/db"

const hasDatabaseUrl = Boolean(process.env.DATABASE_URL)

/**
 * Single canonical brand for the entire Revive Furniture catalog.
 * Applied to DB defaults, migrations, API writes, bulk uploads, and SEO outputs.
 */
export const DEFAULT_BRAND = "Revive Furniture"

export function normalizeBrand(): string {
  return DEFAULT_BRAND
}

/**
 * Identifies high-priority commercial products (especially IRB-1..IRB-7 executive tables
 * and manager/executive chairs) so the SEO queue prioritizes them ahead of low-intent items.
 */
export function isPriorityCommercialProduct(input: {
  name?: string | null
  slug?: string | null
  sku?: string | null
  categoryName?: string | null
  categorySlug?: string | null
  allCategories?: Array<{ name?: string | null; slug?: string | null }> | null
}): boolean {
  const extraCats = (input.allCategories || []).flatMap((c) => [c?.name || "", c?.slug || ""])
  const haystack = [
    input.name || "",
    input.slug || "",
    input.sku || "",
    input.categoryName || "",
    input.categorySlug || "",
    ...extraCats,
  ]
    .join(" ")
    .toLowerCase()

  if (/\birb[\s_-]*[1-7]\b/i.test(haystack)) return true

  if (
    /\bexecutive\s+table\b/i.test(haystack) ||
    /\bexecutive\s+desk\b/i.test(haystack) ||
    /\bmanager\s+chair\b/i.test(haystack) ||
    /\bexecutive\s+chair\b/i.test(haystack) ||
    /\bdirector\s+table\b/i.test(haystack) ||
    /\bceo\s+table\b/i.test(haystack) ||
    /\bconference\s+table\b/i.test(haystack) ||
    /\bmeeting\s+table\b/i.test(haystack) ||
    /\bworkstation\b/i.test(haystack) ||
    /\bworkspace\s+imported\s+executive\b/i.test(haystack)
  ) {
    return true
  }

  return false
}

/**
 * Assigns a numeric commercial priority tier for SEO queueing:
 *  3 = IRB-1..IRB-7 executive tables & workspace-imported-executive-table
 *  2 = Other executive tables, manager chairs, executive chairs, director/CEO tables
 *  1 = General office furniture / workstations / conference / meeting / reception desks
 *  0 = Standard catalog item
 */
export function getCommercialPriorityTier(input: {
  name?: string | null
  slug?: string | null
  sku?: string | null
  categoryName?: string | null
  categorySlug?: string | null
  allCategories?: Array<{ name?: string | null; slug?: string | null }> | null
}): number {
  const extraCats = (input.allCategories || []).flatMap((c) => [c?.name || "", c?.slug || ""])
  const nameSlug = `${input.name || ""} ${input.slug || ""} ${input.sku || ""}`.toLowerCase()
  const full = `${nameSlug} ${input.categoryName || ""} ${input.categorySlug || ""} ${extraCats.join(" ")}`.toLowerCase()

  if (/\birb[\s_-]*[1-7]\b/i.test(nameSlug)) return 3
  if (/\bworkspace[\s_-]*imported[\s_-]*executive[\s_-]*table\b/i.test(nameSlug)) return 3
  if (
    /\bexecutive\s+(table|desk|chair)\b/i.test(full) ||
    /\bmanager\s+chair\b/i.test(full) ||
    /\bdirector\s+(table|desk)\b/i.test(full) ||
    /\bceo\s+(table|desk)\b/i.test(full)
  ) {
    return 2
  }
  if (
    /\boffice\b/i.test(full) ||
    /\bworkstation\b/i.test(full) ||
    /\bconference\s+table\b/i.test(full) ||
    /\bmeeting\s+table\b/i.test(full) ||
    /\breception\s+desk\b/i.test(full)
  ) {
    return 1
  }
  return 0
}

export interface CatalogStandardsMigrationResult {
  applied: boolean
  brandsUpdated: number
  brandDefaultSet: boolean
  colorColumnDropped: boolean
  colorColumnExisted: boolean
  blockedReason?: string
}

const globalForCatalog = globalThis as typeof globalThis & {
  __reviveCatalogStandardsPromise?: Promise<CatalogStandardsMigrationResult>
  __reviveCatalogStandardsDone?: boolean
}

/**
 * Idempotent catalog-wide migration run once per server process when DATABASE_URL is present:
 *  1. Updates ALL rows in `products` so `brand = 'Revive Furniture'` (no LIMIT).
 *  2. Sets `ALTER TABLE products ALTER COLUMN brand SET DEFAULT 'Revive Furniture'`.
 *  3. Safely drops `products.color` ONLY if the column exists and has no blocking views/constraints.
 */
export async function ensureProductCatalogStandards(options?: {
  force?: boolean
}): Promise<CatalogStandardsMigrationResult> {
  if (!hasDatabaseUrl) {
    return {
      applied: false,
      brandsUpdated: 0,
      brandDefaultSet: false,
      colorColumnDropped: false,
      colorColumnExisted: false,
      blockedReason: "DATABASE_URL not configured",
    }
  }

  if (globalForCatalog.__reviveCatalogStandardsDone && !options?.force) {
    return {
      applied: true,
      brandsUpdated: 0,
      brandDefaultSet: true,
      colorColumnDropped: true,
      colorColumnExisted: false,
    }
  }

  if (globalForCatalog.__reviveCatalogStandardsPromise && !options?.force) {
    return globalForCatalog.__reviveCatalogStandardsPromise
  }

  const run = async (): Promise<CatalogStandardsMigrationResult> => {
    let brandsUpdated = 0
    let brandDefaultSet = false
    let colorColumnExisted = false
    let colorColumnDropped = false
    let blockedReason: string | undefined

    try {
      const updatedRows = await sql`
        UPDATE products
        SET brand = ${DEFAULT_BRAND}
        WHERE brand IS NULL OR TRIM(brand) <> ${DEFAULT_BRAND}
        RETURNING id
      `
      brandsUpdated = Array.isArray(updatedRows) ? updatedRows.length : 0

      try {
        await sql`ALTER TABLE products ALTER COLUMN brand SET DEFAULT 'Revive Furniture'`
        brandDefaultSet = true
      } catch (err) {
        console.warn("[catalog-standards] Could not set brand default:", err)
      }

      const colRows = await sql`
        SELECT column_name
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'products'
          AND column_name = 'color'
      `
      colorColumnExisted = Array.isArray(colRows) && colRows.length > 0

      if (colorColumnExisted) {
        const depRows = await sql`
          SELECT DISTINCT
            dependent_ns.nspname AS dependent_schema,
            dependent_view.relname AS dependent_object
          FROM pg_depend
          JOIN pg_rewrite ON pg_depend.objid = pg_rewrite.oid
          JOIN pg_class AS dependent_view ON pg_rewrite.ev_class = dependent_view.oid
          JOIN pg_class AS source_table ON pg_depend.refobjid = source_table.oid
          JOIN pg_attribute ON pg_depend.refobjid = pg_attribute.attrelid
            AND pg_depend.refobjsubid = pg_attribute.attnum
          JOIN pg_namespace dependent_ns ON dependent_ns.oid = dependent_view.relnamespace
          JOIN pg_namespace source_ns ON source_ns.oid = source_table.relnamespace
          WHERE source_ns.nspname = 'public'
            AND source_table.relname = 'products'
            AND pg_attribute.attname = 'color'
        `

        const constraintRows = await sql`
          SELECT tc.constraint_name
          FROM information_schema.table_constraints tc
          JOIN information_schema.key_column_usage kcu
            ON tc.constraint_name = kcu.constraint_name
            AND tc.table_schema = kcu.table_schema
          WHERE tc.table_schema = 'public'
            AND tc.table_name = 'products'
            AND kcu.column_name = 'color'
        `

        if ((Array.isArray(depRows) && depRows.length > 0) || (Array.isArray(constraintRows) && constraintRows.length > 0)) {
          blockedReason = `Dependent objects found on products.color (${JSON.stringify({
            views: depRows,
            constraints: constraintRows,
          })})`
          console.warn("[catalog-standards]", blockedReason)
        } else {
          try {
            await sql`ALTER TABLE products DROP COLUMN IF EXISTS color`
            colorColumnDropped = true
          } catch (err) {
            blockedReason = err instanceof Error ? err.message : String(err)
            console.warn("[catalog-standards] Could not drop products.color:", blockedReason)
          }
        }
      } else {
        colorColumnDropped = true
      }

      // 4. Safe, idempotent category hygiene (no deletions, collision-checked)
      try {
        // Trim leading/trailing whitespace in category names (e.g., " Computer | Study Table")
        await sql`
          UPDATE categories
          SET name = TRIM(name)
          WHERE name IS NOT NULL AND name <> TRIM(name)
        `

        // Fix malformed slug 'office-furniture->-office-chairs' and deactivate only if 0 products reference it
        const malformedRows = await sql`
          SELECT
            c.id,
            c.slug,
            (
              SELECT COUNT(*)::int FROM products p WHERE p.category_id = c.id
            ) + (
              SELECT COUNT(*)::int FROM product_categories pc WHERE pc.category_id = c.id
            ) AS ref_count
          FROM categories c
          WHERE c.slug = 'office-furniture->-office-chairs'
        `
        if (Array.isArray(malformedRows) && malformedRows.length > 0) {
          const row = malformedRows[0] as any
          const targetSlug = "office-furniture-office-chairs"
          const collision = await sql`SELECT id FROM categories WHERE slug = ${targetSlug} LIMIT 1`
          if (!Array.isArray(collision) || collision.length === 0) {
            if (Number(row.ref_count) === 0) {
              await sql`
                UPDATE categories
                SET slug = ${targetSlug}, is_active = false
                WHERE id = ${row.id}
              `
            } else {
              await sql`
                UPDATE categories
                SET slug = ${targetSlug}
                WHERE id = ${row.id}
              `
            }
          } else if (Number(row.ref_count) === 0) {
            await sql`UPDATE categories SET is_active = false WHERE id = ${row.id}`
          }
        }

        // Fix typo 'Settees Banches' -> 'Settees Benches' (update slug only if 0 products reference it and no collision)
        const typoRows = await sql`
          SELECT
            c.id,
            c.slug,
            (
              SELECT COUNT(*)::int FROM products p WHERE p.category_id = c.id
            ) + (
              SELECT COUNT(*)::int FROM product_categories pc WHERE pc.category_id = c.id
            ) AS ref_count
          FROM categories c
          WHERE LOWER(TRIM(c.name)) = 'settees banches' OR c.slug = 'settees-banches'
        `
        if (Array.isArray(typoRows) && typoRows.length > 0) {
          const row = typoRows[0] as any
          const targetSlug = "settees-benches"
          const collision = await sql`SELECT id FROM categories WHERE slug = ${targetSlug} AND id <> ${row.id} LIMIT 1`
          if (Number(row.ref_count) === 0 && (!Array.isArray(collision) || collision.length === 0)) {
            await sql`
              UPDATE categories
              SET name = 'Settees Benches', slug = ${targetSlug}
              WHERE id = ${row.id}
            `
          } else {
            await sql`
              UPDATE categories
              SET name = 'Settees Benches'
              WHERE id = ${row.id}
            `
          }
        }
      } catch (err) {
        console.warn("[catalog-standards] Non-fatal category cleanup warning:", err)
      }

      globalForCatalog.__reviveCatalogStandardsDone = true
      return {
        applied: true,
        brandsUpdated,
        brandDefaultSet,
        colorColumnDropped,
        colorColumnExisted,
        blockedReason,
      }
    } catch (err) {
      globalForCatalog.__reviveCatalogStandardsPromise = undefined
      const message = err instanceof Error ? err.message : String(err)
      console.error("[catalog-standards] Migration error:", message)
      return {
        applied: false,
        brandsUpdated,
        brandDefaultSet,
        colorColumnDropped,
        colorColumnExisted,
        blockedReason: message,
      }
    }
  }

  globalForCatalog.__reviveCatalogStandardsPromise = run()
  return globalForCatalog.__reviveCatalogStandardsPromise
}

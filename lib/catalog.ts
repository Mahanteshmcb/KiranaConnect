import { z } from "zod";
import type { Actor } from "./domain";
import { scopedRead } from "./db";
import { AppError, invariant } from "./errors";
import type { CatalogQuery } from "./catalog-schemas";
import { catalogTextQuery, type CatalogCategory, type CatalogListingFilter, type CatalogPage, type CatalogProduct, type CatalogStore } from "./catalog-types";

const cursorSchema = z.tuple([z.string().min(1).max(1400), z.uuid()]);
const listingFilters: Record<CatalogListingFilter,string> = {
  all: "true",
  listed: "sp.id IS NOT NULL AND sp.archived_at IS NULL",
  unlisted: "sp.id IS NULL",
  unavailable: "sp.id IS NOT NULL AND sp.archived_at IS NULL AND (NOT sp.is_available OR sp.stock_quantity=sp.reserved_quantity OR p.archived_at IS NOT NULL OR c.archived_at IS NOT NULL)",
  archived: "sp.archived_at IS NOT NULL",
};

function decodeCursor(value: string | undefined) {
  if (!value) return undefined;
  try {
    const cursor: unknown = JSON.parse(Buffer.from(value,"base64url").toString("utf8"));
    return cursorSchema.parse(cursor);
  } catch {
    throw new AppError(400,"This catalog page link is invalid. Start a new search.","CATALOG_CURSOR");
  }
}

export async function readCatalog(actor: Actor, filters: CatalogQuery): Promise<CatalogPage> {
  invariant(actor.role === "admin" || actor.role === "retailer",403,"Catalog management requires a retailer or administrator account.");
  const cursor = decodeCursor(filters.cursor);
  return scopedRead(actor, async tx => {
    const stores = await tx.rows<CatalogStore>(`SELECT id,name,locality,is_active FROM stores
      WHERE kirana_role()='admin' OR kirana_store(id,'inventory') ORDER BY lower(name),id`);
    const storeId = filters.storeId ?? (actor.role === "retailer" ? stores[0]?.id : undefined) ?? null;
    if (storeId) {
      invariant(stores.some(store => store.id === storeId),403,"You do not have inventory access for this store.");
    }
    invariant(storeId || actor.role === "admin",403,"You do not have access to manage store inventory.");
    invariant(storeId || filters.listing === "all",400,"Choose a store for listing filters.");

    const categories = await tx.rows<CatalogCategory>(`SELECT id,name,slug,icon,parent_id,sort_order,archived_at,version
      FROM categories WHERE archived_at IS NULL OR kirana_role()='admin'
      ORDER BY archived_at IS NOT NULL,sort_order,lower(name),id`);
    const args: unknown[] = [storeId];
    function parameter(value: unknown) {
      return `$${args.push(value)}`;
    }
    const conditions = [listingFilters[filters.listing]];
    if (filters.status === "active") conditions.push("p.archived_at IS NULL AND c.archived_at IS NULL");
    if (filters.status === "archived") conditions.push("p.archived_at IS NOT NULL");
    if (filters.categoryId) conditions.push(`p.category_id=${parameter(filters.categoryId)}`);
    if (filters.brand) conditions.push(`strpos(lower(coalesce(p.brand,'')),lower(${parameter(filters.brand)}))>0`);
    if (filters.q) {
      const query = catalogTextQuery(filters.q);
      const input = parameter(filters.q);
      const normalized = /^(?:[0-9]{8}|[0-9]{12,14})$/.test(filters.q);
      const barcode = normalized
        ? `(p.barcode=${input} OR (p.barcode ~ '^([0-9]{8}|[0-9]{12,14})$' AND lpad(p.barcode,14,'0')=lpad(${input},14,'0')))`
        : `lower(p.barcode)=lower(${input})`;
      conditions.push(query ? `(p.search_document @@ to_tsquery('simple',${parameter(query)}) OR ${barcode})` : barcode);
    }
    if (cursor) conditions.push(`(lower(p.name),p.id)>(${parameter(cursor[0])},${parameter(cursor[1])}::uuid)`);

    const found = await tx.rows<CatalogProduct & { sort_name:string }>(`
      SELECT p.id,p.name,p.base_unit,p.category_id,c.name AS category_name,c.icon AS category_icon,p.brand,p.barcode,p.mrp_paise,
        p.default_image_id,p.image_path,p.description,p.manufacturer,p.country_of_origin,p.source_name,p.source_record_id,p.source_url,p.source_license,p.archived_at,p.version,
        coalesce((SELECT jsonb_agg(i.image_id ORDER BY i.position) FROM catalog_product_images i WHERE i.product_id=p.id),
          CASE WHEN p.default_image_id IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(p.default_image_id) END) AS image_ids,
        lower(p.name) AS sort_name,
        CASE WHEN sp.id IS NOT NULL THEN jsonb_build_object('id',sp.id,'stock_quantity',sp.stock_quantity,
          'reserved_quantity',sp.reserved_quantity,'selling_price_paise',sp.selling_price_paise,'is_available',sp.is_available,
          'archived_at',sp.archived_at,'image_override_id',sp.image_override_id,'version',sp.version,'updated_at',sp.updated_at,
          'image_ids',coalesce(
            (SELECT jsonb_agg(i.image_id ORDER BY i.position) FROM catalog_product_images i WHERE i.store_product_id=sp.id),
            CASE WHEN sp.image_override_id IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(sp.image_override_id) END)) END AS listing
      FROM products p JOIN categories c ON c.id=p.category_id
      LEFT JOIN store_products sp ON sp.product_id=p.id AND sp.store_id=$1::uuid
      WHERE ${conditions.map(condition => `(${condition})`).join(" AND ")}
      ORDER BY lower(p.name),p.id LIMIT ${parameter(filters.limit+1)}`,args);
    const page = found.slice(0,filters.limit);
    const last = page.at(-1);
    const nextCursor = found.length > filters.limit && last
      ? Buffer.from(JSON.stringify([last.sort_name,last.id])).toString("base64url")
      : null;
    return { items:page.map(({ sort_name: _sortName, ...item }) => item), categories, stores, storeId, nextCursor };
  });
}

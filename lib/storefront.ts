import { z } from "zod";
import { scopedRead, type Sql } from "./db";
import { type Actor, type Product } from "./domain";
import { AppError, invariant } from "./errors";
import { catalogTextQuery } from "./catalog-types";

export const storefrontPageLimit = 24;
export const storefrontFeaturedOrder = `CASE p.image_path WHEN 'tomatoes' THEN 1 WHEN 'onions' THEN 2 WHEN 'milk' THEN 3
  WHEN 'rice' THEN 4 WHEN 'bananas' THEN 5 WHEN 'dal' THEN 6 ELSE 7 END`;
export const storefrontProductColumns = `sp.id,sp.store_id,sp.product_id,p.name,p.brand,p.base_unit,c.slug AS category,p.image_path,
  coalesce(sp.image_override_id,p.default_image_id) AS image_id,
  coalesce(
    (SELECT jsonb_agg(i.image_id ORDER BY i.position) FROM catalog_product_images i WHERE i.store_product_id=sp.id),
    (SELECT jsonb_agg(i.image_id ORDER BY i.position) FROM catalog_product_images i WHERE i.product_id=p.id),
    CASE WHEN coalesce(sp.image_override_id,p.default_image_id) IS NULL THEN '[]'::jsonb
      ELSE jsonb_build_array(coalesce(sp.image_override_id,p.default_image_id)) END
  ) AS image_ids,p.description,p.manufacturer,p.country_of_origin,
  p.mrp_paise,sp.selling_price_paise,sp.stock_quantity-sp.reserved_quantity AS available,sp.updated_at`;
export const availableStorefrontItem = "sp.archived_at IS NULL AND sp.is_available AND p.archived_at IS NULL AND c.archived_at IS NULL";
const positionSchema = z.tuple([z.number().int().min(1).max(7),z.string().min(1).max(300),z.uuid()]);
type Position = z.infer<typeof positionSchema>;

function readPosition(cursor?:string):Position | null {
  if (!cursor) return null;
  try { return positionSchema.parse(JSON.parse(Buffer.from(cursor,"base64url").toString("utf8"))); }
  catch { throw new AppError(400,"This product page link is invalid."); }
}

type StorefrontRow = Product & { sort_rank:number };
export type StorefrontPage = { items:Product[]; nextCursor:string | null };
export type StorefrontFilters = {
  search?:string; category?:string; cursor?:string;
  brand?:string; minPrice?:number; maxPrice?:number; inStock?:boolean;
};

export async function readStorefrontProducts(tx:Sql,storeId:string,filters:StorefrontFilters = {}):Promise<StorefrontPage> {
  const query = filters.search?.trim() || null;
  const position = readPosition(filters.cursor);
  const rows = await tx.rows<StorefrontRow>(`SELECT ${storefrontProductColumns},${storefrontFeaturedOrder} AS sort_rank
    FROM store_products sp JOIN products p ON p.id=sp.product_id JOIN categories c ON c.id=p.category_id
    WHERE sp.store_id=$1 AND ${availableStorefrontItem}
      AND ($2::text IS NULL OR c.slug=$2)
      AND ($3::text IS NULL OR lower(p.barcode)=lower($3) OR ($3 ~ '^([0-9]{8}|[0-9]{12,14})$' AND p.barcode ~ '^([0-9]{8}|[0-9]{12,14})$' AND lpad(p.barcode,14,'0')=lpad($3,14,'0'))
        OR ($4::text IS NOT NULL AND p.search_document @@ to_tsquery('simple',$4)))
      AND ($5::int IS NULL OR (${storefrontFeaturedOrder},p.name,sp.id)>($5,$6::text,$7::uuid))
      AND ($8::text IS NULL OR strpos(lower(p.brand),lower($8))>0)
      AND ($9::bigint IS NULL OR sp.selling_price_paise >= $9)
      AND ($10::bigint IS NULL OR sp.selling_price_paise <= $10)
      AND (NOT $11::boolean OR sp.stock_quantity>sp.reserved_quantity)
    ORDER BY sort_rank,p.name,sp.id LIMIT ${storefrontPageLimit + 1}`,
  [storeId,filters.category ?? null,query,query ? catalogTextQuery(query) || null : null,...(position ?? [null,null,null]),
    filters.brand ?? null,filters.minPrice ?? null,filters.maxPrice ?? null,filters.inStock ?? false]);
  const items = rows.slice(0,storefrontPageLimit);
  const last = items.at(-1);
  return {
    items:items.map(({ sort_rank,...product }) => product),
    nextCursor:rows.length > storefrontPageLimit && last
      ? Buffer.from(JSON.stringify([last.sort_rank,last.name,last.id])).toString("base64url") : null,
  };
}

export function lookupStorefrontProducts(actor:Actor | null,storeId:string,filters:StorefrontFilters) {
  invariant(!actor || actor.role === "customer",403,"Use the shopping workspace to browse this store.");
  return scopedRead(actor,async tx => {
    invariant(await tx.one("SELECT 1 FROM stores WHERE id=$1 AND is_active AND accepting_orders",[storeId]),404,"This store is unavailable.");
    return readStorefrontProducts(tx,storeId,filters);
  });
}

export function readBasketProducts(tx:Sql,storeId:string,ids:string[]) {
  if (!ids.length) return Promise.resolve([]);
  return tx.rows<Product>(`SELECT ${storefrontProductColumns}
    FROM store_products sp JOIN products p ON p.id=sp.product_id JOIN categories c ON c.id=p.category_id
    WHERE sp.store_id=$1 AND sp.id=ANY($2::uuid[]) AND ${availableStorefrontItem}`,[storeId,ids]);
}

export function lookupStorefrontProduct(actor:Actor | null,storeId:string,listingId:string) {
  invariant(!actor || actor.role === "customer",403,"Use the customer catalog to browse this product.");
  return scopedRead(actor,async tx => {
    const row = await tx.one<Product>(`
      SELECT ${storefrontProductColumns} FROM store_products sp JOIN stores s ON s.id=sp.store_id
      JOIN products p ON p.id=sp.product_id JOIN categories c ON c.id=p.category_id
      WHERE sp.store_id=$1 AND sp.id=$2 AND s.is_active AND s.accepting_orders AND ${availableStorefrontItem}`,[storeId,listingId]);
    invariant(row,404,"This product is unavailable at the selected store.");
    return row;
  });
}

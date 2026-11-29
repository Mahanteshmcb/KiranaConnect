import { appendAudit, deduplicate } from "./checkout";
import { transaction, type Sql } from "./db";
import type { Actor } from "./domain";
import { AppError, invariant } from "./errors";
import type { CatalogMutation } from "./catalog-schemas";

type RecordVersion = { id:string; version:number; archived_at:string | null };
type CategoryFields = { name:string; slug:string; parentId?:string|null; icon?:string };
type ProductFields = { name:string; unit:string; categoryId:string; barcode?:string|null; brand?:string|null; mrp?:number|null; description?:string|null; manufacturer?:string|null; countryOfOrigin?:string|null };
type ListingFields = { productId:string; quantity:number; price:number; available:boolean };
type CatalogResult = { id:string; version:number } | { count:number };

function requireAdmin(actor: Actor) {
  invariant(actor.role === "admin",403,"Only an administrator can change the global catalog.");
}

function expectVersion(row: RecordVersion | undefined, version: number, label: string, code = "STALE_CATALOG"): asserts row is RecordVersion {
  invariant(row,404,`${label} was not found.`);
  invariant(row.version === version,409,`${label} changed. Refresh the catalog before retrying.`,code);
}

async function lockCategoryTree(tx: Sql) {
  await tx.run("SELECT pg_advisory_xact_lock(723620050)");
}

async function parentCategory(tx: Sql, parentId: string | null | undefined, id?: string) {
  if (!parentId) return;
  const parent = await tx.one<{ archived_at: string | null }>("SELECT archived_at FROM categories WHERE id=$1 FOR SHARE",[parentId]);
  invariant(parent && !parent.archived_at,409,"Choose an active parent category.");
  if (!id) return;
  const cycle = await tx.one(`WITH RECURSIVE parents AS (
    SELECT id,parent_id FROM categories WHERE id=$1
    UNION
    SELECT c.id,c.parent_id FROM categories c JOIN parents p ON c.id=p.parent_id
  ) SELECT 1 FROM parents WHERE id=$2`,[parentId,id]);
  invariant(!cycle,409,"A category cannot be its own ancestor.","CATEGORY_CYCLE");
}

async function createCategory(tx: Sql, actor: Actor, input: CategoryFields) {
  await lockCategoryTree(tx);
  await parentCategory(tx,input.parentId);
  const saved = await tx.one<{ id:string; version:number }>(`INSERT INTO categories(name,slug,parent_id,icon)
    VALUES($1,$2,$3,$4) RETURNING id,version`,[input.name,input.slug,input.parentId ?? null,input.icon ?? "package"]);
  await appendAudit(tx,actor,"catalog.category_created",saved!.id,input);
  return saved!;
}

async function changeCategory(tx: Sql, actor: Actor, input: CategoryFields & { id:string; version:number }) {
  await lockCategoryTree(tx);
  const row = await tx.one<RecordVersion>("SELECT id,version,archived_at FROM categories WHERE id=$1 FOR UPDATE",[input.id]);
  expectVersion(row,input.version,"Category");
  invariant(!row.archived_at,409,"Restore the category before editing it.");
  await parentCategory(tx,input.parentId,input.id);
  const saved = await tx.one<{ id:string; version:number }>(`UPDATE categories SET name=$2,slug=$3,parent_id=$4,
    icon=coalesce($5,icon),version=version+1 WHERE id=$1 RETURNING id,version`,
  [input.id,input.name,input.slug,input.parentId ?? null,input.icon ?? null]);
  await appendAudit(tx,actor,"catalog.category_updated",input.id,input);
  return saved!;
}

async function setCategoryArchive(tx: Sql, actor: Actor, id: string, version: number, archived: boolean) {
  await lockCategoryTree(tx);
  const row = await tx.one<RecordVersion & { parent_id:string | null }>("SELECT id,version,archived_at,parent_id FROM categories WHERE id=$1 FOR UPDATE",[id]);
  expectVersion(row,version,"Category");
  invariant(Boolean(row.archived_at) !== archived,409,archived ? "The category is already archived." : "The category is already active.");
  if (archived) {
    const child = await tx.one(`SELECT 1 FROM categories WHERE parent_id=$1 AND archived_at IS NULL
      UNION ALL SELECT 1 FROM products WHERE category_id=$1 AND archived_at IS NULL LIMIT 1`,[id]);
    invariant(!child,409,"Move or archive this category’s active products and subcategories first.","CATEGORY_IN_USE");
  } else {
    await parentCategory(tx,row.parent_id,id);
  }
  const next = await tx.one<{ id:string; version:number }>(`UPDATE categories SET archived_at=CASE WHEN $2 THEN now() ELSE NULL END,
    version=version+1 WHERE id=$1 RETURNING id,version`,[id,archived]);
  await appendAudit(tx,actor,archived ? "catalog.category_archived" : "catalog.category_restored",id,{ previousVersion:version });
  return next!;
}

async function lockActiveCategory(tx: Sql, categoryId: string) {
  invariant(await tx.one("SELECT 1 FROM categories WHERE id=$1 AND archived_at IS NULL FOR SHARE",[categoryId]),
    409,"Choose an active product category.");
}

async function createProduct(tx: Sql, actor: Actor, input: ProductFields) {
  await lockActiveCategory(tx,input.categoryId);
  const saved = await tx.one<{ id:string; version:number }>(`INSERT INTO products(category_id,name,base_unit,brand,barcode,mrp_paise,description,manufacturer,country_of_origin)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id,version`,
  [input.categoryId,input.name,input.unit,input.brand ?? null,input.barcode ?? null,input.mrp ?? null,
    input.description ?? null,input.manufacturer ?? null,input.countryOfOrigin ?? null]);
  await appendAudit(tx,actor,"catalog.product_created",saved!.id,input);
  return saved!;
}

async function changeProduct(tx: Sql, actor: Actor, input: ProductFields & { id:string; version:number }) {
  const row = await tx.one<RecordVersion>("SELECT id,version,archived_at FROM products WHERE id=$1 FOR UPDATE",[input.id]);
  expectVersion(row,input.version,"Catalog product");
  invariant(!row.archived_at,409,"Restore the product before editing it.");
  await lockActiveCategory(tx,input.categoryId);
  const saved = await tx.one<{ id:string; version:number }>(`UPDATE products SET category_id=$2,name=$3,
    base_unit=$4,brand=$5,barcode=$6,mrp_paise=$7,version=version+1,
    description=CASE WHEN $8 THEN $9 ELSE description END,
    manufacturer=CASE WHEN $10 THEN $11 ELSE manufacturer END,
    country_of_origin=CASE WHEN $12 THEN $13 ELSE country_of_origin END
    WHERE id=$1 RETURNING id,version`,
  [input.id,input.categoryId,input.name,input.unit,input.brand ?? null,input.barcode ?? null,input.mrp ?? null,
    input.description !== undefined,input.description ?? null,input.manufacturer !== undefined,input.manufacturer ?? null,
    input.countryOfOrigin !== undefined,input.countryOfOrigin ?? null]);
  await appendAudit(tx,actor,"catalog.product_updated",input.id,input);
  return saved!;
}

async function setProductArchive(tx: Sql, actor: Actor, id: string, version: number, archived: boolean) {
  const row = await tx.one<RecordVersion & { category_id:string }>("SELECT id,version,archived_at,category_id FROM products WHERE id=$1 FOR UPDATE",[id]);
  expectVersion(row,version,"Catalog product");
  invariant(Boolean(row.archived_at) !== archived,409,archived ? "The product is already archived." : "The product is already active.");
  if (!archived) await lockActiveCategory(tx,row.category_id);
  const next = await tx.one<{ id:string; version:number }>(`UPDATE products SET archived_at=CASE WHEN $2 THEN now() ELSE NULL END,
    version=version+1 WHERE id=$1 RETURNING id,version`,[id,archived]);
  await appendAudit(tx,actor,archived ? "catalog.product_archived" : "catalog.product_restored",id,{ previousVersion:version });
  return next!;
}

async function requireStoreInventory(tx: Sql, actor: Actor, storeId: string) {
  invariant(actor.role === "admin" || actor.role === "retailer",403,"This action requires inventory access.");
  const found = await tx.one(`SELECT 1 FROM stores s WHERE s.id=$1 AND ($3 OR s.owner_id=$2 OR EXISTS (
    SELECT 1 FROM store_staff WHERE store_id=s.id AND user_id=$2 AND permissions @> '{"inventory":true}'::jsonb
  ))`,[storeId,actor.id,actor.role === "admin"]);
  invariant(found,403,"You do not have inventory access for this store.");
}

async function addListings(tx: Sql, actor: Actor, storeId: string, items: ListingFields[], note: string) {
  await requireStoreInventory(tx,actor,storeId);
  const indexed = new Map(items.map(item => [item.productId,item]));
  invariant(indexed.size === items.length,400,"Select each product only once.");
  const products = await tx.rows<{ id:string }>(`SELECT p.id FROM products p JOIN categories c ON c.id=p.category_id
    WHERE p.id=ANY($1::uuid[]) AND p.archived_at IS NULL AND c.archived_at IS NULL
    ORDER BY p.id FOR SHARE OF p,c`,[[...indexed.keys()]]);
  invariant(products.length === items.length,409,"One or more selected products is missing or archived.","CATALOG_UNAVAILABLE");
  const saved = await tx.rows<{ id:string; version:number; product_id:string }>(`INSERT INTO store_products(store_id,product_id,stock_quantity,selling_price_paise,is_available)
    SELECT $1, to_list."productId",to_list.quantity,to_list.price,to_list.available
    FROM jsonb_to_recordset($2::jsonb) AS to_list("productId" uuid,quantity int,price bigint,available boolean)
    ORDER BY to_list."productId"
    ON CONFLICT(store_id,product_id) DO NOTHING RETURNING id,version,product_id`,[storeId,JSON.stringify(items)]);
  invariant(saved.length === items.length,409,"One or more selected products already has a listing. Review inventory and restore archived listings if needed.","LISTING_EXISTS");
  const audit = saved.length === 1
    ? { storeId, reason:note, ...items[0] }
    : { storeId, reason:note, listings:saved.map(row => ({ id:row.id, ...indexed.get(row.product_id) })) };
  await appendAudit(tx,actor,saved.length === 1 ? "inventory.product_listed" : "inventory.products_listed",
    saved.length === 1 ? saved[0].id : storeId,audit);
  return saved;
}

type ListingState = RecordVersion & {
  reserved_quantity:number;
  stock_quantity:number;
  selling_price_paise:number;
  is_available:boolean;
  catalog_active:boolean;
};

async function lockListing(tx: Sql, storeId: string, id: string, version: number) {
  const row = await tx.one<ListingState>(`SELECT sp.id,sp.version,sp.reserved_quantity,sp.stock_quantity,sp.selling_price_paise,
    sp.is_available,sp.archived_at,(p.archived_at IS NULL AND c.archived_at IS NULL) AS catalog_active
    FROM store_products sp JOIN products p ON p.id=sp.product_id JOIN categories c ON c.id=p.category_id
    WHERE sp.id=$1 AND sp.store_id=$2 FOR UPDATE OF sp FOR SHARE OF p,c`,[id,storeId]);
  expectVersion(row,version,"Store listing","STALE_STOCK");
  return row;
}

export async function updateListing(tx: Sql, actor: Actor, input: {
  storeId: string; id: string; quantity: number; price: number; version: number; note: string; available: boolean;
}) {
  await requireStoreInventory(tx,actor,input.storeId);
  const row = await lockListing(tx,input.storeId,input.id,input.version);
  invariant(!row.archived_at,409,"Restore the listing before editing its stock.");
  invariant(input.quantity >= row.reserved_quantity,409,"Quantity cannot go below confirmed reservations.");
  invariant(!input.available || row.catalog_active,409,"This catalog product must be active before it can be offered for sale.","CATALOG_UNAVAILABLE");
  const saved = await tx.one<{ id:string; version:number }>(`UPDATE store_products
    SET stock_quantity=$2,selling_price_paise=$3,is_available=$4,version=version+1,updated_at=now()
    WHERE id=$1 RETURNING id,version`,[input.id,input.quantity,input.price,input.available]);
  await appendAudit(tx,actor,"inventory.adjust",input.id,{
    storeId:input.storeId, before:row, quantity:input.quantity, price:input.price, available:input.available, reason:input.note,
  });
  return saved!;
}

async function setListingArchive(tx: Sql, actor: Actor, storeId: string, id: string, version: number, archived: boolean, note: string) {
  await requireStoreInventory(tx,actor,storeId);
  const row = await lockListing(tx,storeId,id,version);
  invariant(Boolean(row.archived_at) !== archived,409,archived ? "The listing is already archived." : "The listing is already active.");
  const saved = await tx.one<{ id:string; version:number }>(`UPDATE store_products SET archived_at=CASE WHEN $2 THEN now() ELSE NULL END,
    is_available=false,version=version+1,updated_at=now() WHERE id=$1 RETURNING id,version`,[id,archived]);
  await appendAudit(tx,actor,archived ? "inventory.listing_archived" : "inventory.listing_restored",id,{ storeId, before:row, reason:note });
  return saved!;
}

export async function executeCatalogMutation(actor: Actor, input: CatalogMutation, key: string): Promise<CatalogResult> {
  invariant(actor.role === "admin" || actor.role === "retailer",403,"Catalog management requires a retailer or administrator account.");
  try {
    return await transaction(tx => deduplicate<CatalogResult>(tx,actor,`catalog.${input.kind}`,key,input,async () => {
      if (input.kind.startsWith("category-") || input.kind.startsWith("product-")) requireAdmin(actor);
      switch (input.kind) {
        case "category-create": return createCategory(tx,actor,input);
        case "category-update": return changeCategory(tx,actor,input);
        case "category-archive":
        case "category-restore": return setCategoryArchive(tx,actor,input.id,input.version,input.kind === "category-archive");
        case "product-create": return createProduct(tx,actor,input);
        case "product-update": return changeProduct(tx,actor,input);
        case "product-archive":
        case "product-restore": return setProductArchive(tx,actor,input.id,input.version,input.kind === "product-archive");
        case "listings-add": return { count:(await addListings(tx,actor,input.storeId,input.items,input.note)).length };
        case "listing-update": return updateListing(tx,actor,input);
        case "listing-archive":
        case "listing-restore": return setListingArchive(tx,actor,input.storeId,input.id,input.version,input.kind === "listing-archive",input.note);
      }
    }));
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "23505") {
      throw new AppError(409,input.kind.startsWith("category-") ? "This category slug is already in use." : "This barcode or SKU is already in use.","CATALOG_DUPLICATE");
    }
    throw error;
  }
}

// Retain the original single-record action contracts for existing callers.
export async function saveCategory(tx: Sql, actor: Actor, input: Pick<CategoryFields,"name"|"slug">) {
  requireAdmin(actor);
  await lockCategoryTree(tx);
  const existing = await tx.one<RecordVersion & { parent_id:string | null }>(
    "SELECT id,version,archived_at,parent_id FROM categories WHERE slug=$1 FOR UPDATE",[input.slug]);
  if (existing) return changeCategory(tx,actor,{ ...input,id:existing.id,version:existing.version,parentId:existing.parent_id });
  return createCategory(tx,actor,input);
}

export async function saveProduct(tx: Sql, actor: Actor, input: ProductFields & { barcode:string }) {
  requireAdmin(actor);
  const existing = await tx.one<RecordVersion & { brand:string | null }>(
    "SELECT id,version,archived_at,brand FROM products WHERE barcode=$1 FOR UPDATE",[input.barcode]);
  if (existing) return changeProduct(tx,actor,{ ...input,id:existing.id,version:existing.version,brand:existing.brand });
  return createProduct(tx,actor,input);
}

export async function listProduct(tx: Sql, actor: Actor, input: Omit<ListingFields,"available"> & { storeId:string; note:string }) {
  const [saved] = await addListings(tx,actor,input.storeId,[{ ...input,available:true }],input.note);
  return { id:saved.id };
}

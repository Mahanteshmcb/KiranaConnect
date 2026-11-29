import { z } from "zod";
import { appendAudit } from "./checkout";
import { catalogStoreAccess, verifyImageOwnership } from "./catalog-media";
import type { Sql } from "./db";
import type { Actor } from "./domain";
import { invariant } from "./errors";

const text = (max:number) => z.string().trim().min(1).max(max);
export const submitProductSchema = z.object({
  action:z.literal("submit"),storeId:z.uuid(),name:text(120),brand:text(120).nullable(),
  baseUnit:text(80),barcode:text(60).nullable(),mrp:z.number().int().min(0).max(100_000_000).nullable(),
  manufacturer:text(120).nullable(),country:text(100).nullable(),
  description:text(2000),categoryId:z.uuid().nullable(),proposedCategory:text(120).nullable(),
  imageId:z.uuid().nullable(),
}).refine(value => Boolean(value.categoryId) !== Boolean(value.proposedCategory),"Choose a category or propose a new one.");
export const reviewProductSchema = z.object({
  action:z.literal("review"),id:z.uuid(),approve:z.boolean(),note:text(800),
});
type Submission = z.infer<typeof submitProductSchema>;

async function categoryIsActive(tx:Sql,id:string) {
  invariant(await tx.one("SELECT 1 FROM categories WHERE id=$1 AND archived_at IS NULL FOR SHARE",[id]),409,"Choose an active category.");
}

async function checkBarcode(tx:Sql,barcode:string | null) {
  if (!barcode) return;
  invariant(!await tx.one(`SELECT 1 FROM products WHERE lower(barcode)=lower($1)
    OR ($1 ~ '^([0-9]{8}|[0-9]{12,14})$' AND barcode ~ '^([0-9]{8}|[0-9]{12,14})$' AND lpad(barcode,14,'0')=lpad($1,14,'0')) LIMIT 1`,[barcode]),
  409,"This barcode already belongs to a catalog product. Find that product in the catalog.");
}

export async function submitProduct(tx:Sql,actor:Actor,input:Submission) {
  await catalogStoreAccess(tx,actor,input.storeId);
  await verifyImageOwnership(tx,actor,input.imageId,input.storeId);
  await checkBarcode(tx,input.barcode);
  if (input.categoryId) await categoryIsActive(tx,input.categoryId);
  const row = await tx.one<{ id:string }>(`INSERT INTO catalog_submissions(store_id,submitted_by,name,brand,base_unit,barcode,mrp_paise,
    manufacturer,country_of_origin,description,category_id,proposed_category,image_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
  [input.storeId,actor.id,input.name,input.brand,input.baseUnit,input.barcode,input.mrp,input.manufacturer,input.country,input.description,input.categoryId,input.proposedCategory,input.imageId]);
  await appendAudit(tx,actor,"catalog.product_submitted",row!.id,{ storeId:input.storeId });
  return row!;
}

export async function reviewProduct(tx:Sql,actor:Actor,input:z.infer<typeof reviewProductSchema>) {
  invariant(actor.role === "admin",403,"Administrator access is required to review product submissions.");
  const row = await tx.one<{
    status:string; category_id:string | null; proposed_category:string | null; name:string; barcode:string | null;
    base_unit:string; brand:string | null; mrp_paise:number | null; manufacturer:string | null; country_of_origin:string | null;
    description:string; image_id:string | null;
  }>("SELECT * FROM catalog_submissions WHERE id=$1 FOR UPDATE",[input.id]);
  invariant(row?.status === "pending",409,"This product is no longer awaiting review.");
  let product:string | null = null;
  if (input.approve) {
    await checkBarcode(tx,row.barcode);
    let category = row.category_id;
    if (!category) {
      const label = row.proposed_category!;
      const slug = label.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,65).replace(/-$/,"");
      const match = await tx.one<{ id:string }>("SELECT id FROM categories WHERE lower(name)=lower($1) AND archived_at IS NULL ORDER BY id LIMIT 1",[label]);
      category = match?.id ?? (await tx.one<{ id:string }>(`INSERT INTO categories(name,slug,icon,sort_order) VALUES($1,$2,'package',110)
        ON CONFLICT(slug) DO NOTHING RETURNING id`,[label,slug.length >= 2 ? slug : `category-${input.id.slice(0,8)}`]))?.id ?? null;
      invariant(category,409,"A category already uses this URL name. Review the existing category first.");
    }
    await categoryIsActive(tx,category);
    const saved = await tx.one<{ id:string }>(`INSERT INTO products(category_id,name,barcode,base_unit,brand,mrp_paise,manufacturer,country_of_origin,description,default_image_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(barcode) DO NOTHING RETURNING id`,
    [category,row.name,row.barcode,row.base_unit,row.brand,row.mrp_paise,row.manufacturer,row.country_of_origin,row.description,row.image_id]);
    invariant(saved,409,"This barcode already belongs to a catalog product.");
    product = saved.id;
    if (row.image_id) await tx.run("INSERT INTO catalog_product_images(product_id,image_id,position) VALUES($1,$2,0)",[product,row.image_id]);
  }
  const status = input.approve ? "approved" : "rejected";
  await tx.run("UPDATE catalog_submissions SET status=$2,review_note=$3,product_id=$4,reviewed_by=$5,reviewed_at=now() WHERE id=$1",
    [input.id,status,input.note,product,actor.id]);
  await appendAudit(tx,actor,`catalog.submission_${status}`,input.id,{ product });
  return { product,status };
}

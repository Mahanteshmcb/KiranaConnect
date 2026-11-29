import { z } from "zod";
import { getActor } from "@/lib/auth";
import { invariant } from "@/lib/errors";
import { scopedRead, transaction } from "@/lib/db";
import { failed,idempotencyKey,privateCache,readJson,sameOrigin } from "@/lib/http";
import { deduplicate } from "@/lib/checkout";
import { reviewProduct, reviewProductSchema, submitProduct, submitProductSchema } from "@/lib/catalog-submissions";

export const dynamic = "force-dynamic";
const actions = z.union([submitProductSchema,reviewProductSchema]);

export async function GET(request:Request) {
  try {
    const actor = await getActor();
    invariant(actor && ["admin","retailer"].includes(actor.role),403,"Catalog submission access is required.");
    const param = new URL(request.url).searchParams.get("store");
    const store = param ? z.uuid().parse(param) : null;
    const result = await scopedRead(actor,async tx => {
      if (actor.role === "retailer") invariant(store && await tx.one("SELECT 1 WHERE kirana_store($1,'inventory')",[store]),
        403,"You do not have inventory access for this store.");
      const categories = await tx.rows("SELECT id,name FROM categories WHERE archived_at IS NULL ORDER BY name,id");
      const items = await tx.rows(`SELECT q.id,q.name,q.brand,q.barcode,q.base_unit,q.mrp_paise,q.description,
        q.manufacturer,q.country_of_origin,q.proposed_category,q.image_id,q.status,q.review_note,q.product_id,
        c.name AS category_name,s.name AS store_name FROM catalog_submissions q JOIN stores s ON s.id=q.store_id
        LEFT JOIN categories c ON c.id=q.category_id WHERE ($1::uuid IS NULL OR q.store_id=$1)
        ORDER BY q.status<>'pending',q.created_at DESC,q.id LIMIT 100`,[store]);
      return { categories,items };
    });
    return Response.json(result,{ headers:privateCache });
  } catch (error) { return failed(error); }
}

export async function POST(request:Request) {
  try {
    sameOrigin(request);
    const key = idempotencyKey(request);
    const actor = await getActor();
    invariant(actor,401,"Sign in to submit or review catalog products.");
    const input = actions.parse(await readJson(request,8192));
    const result = await transaction(tx => deduplicate(tx,actor,`catalog-submission-${input.action}`,key,input,async () => {
      if (input.action === "submit") return { ...await submitProduct(tx,actor,input),status:"pending" };
      return { ...await reviewProduct(tx,actor,input),id:input.id };
    }));
    return Response.json(result,{ headers:privateCache });
  } catch (error) { return failed(error); }
}

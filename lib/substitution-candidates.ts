import { z } from "zod";
import { catalogTextQuery } from "./catalog-types";
import { scopedRead } from "./db";
import type { Actor } from "./domain";
import { AppError, invariant } from "./errors";

const pageSize = 16;
const cursorSchema = z.tuple([z.string().min(1).max(1400),z.uuid()]);
export const substitutionQuery = z.object({
  orderId:z.uuid(),itemId:z.uuid(),q:z.string().trim().max(120).default(""),
  cursor:z.string().max(3000).optional(),
}).strict();

export type SubstitutionCandidate = { id:string;name:string;base_unit:string;brand:string|null;selling_price_paise:number };
export type SubstitutionPage = { items:SubstitutionCandidate[];nextCursor:string|null };

function parseCursor(value?:string) {
  if (!value) return null;
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(value,"base64url").toString("utf8")));
  } catch {
    throw new AppError(400,"This replacement page link is invalid. Start a new search.");
  }
}

export function readSubstitutionCandidates(actor:Actor,{ orderId,itemId,q,cursor }:z.infer<typeof substitutionQuery>):Promise<SubstitutionPage> {
  invariant(actor.role === "retailer",403,"Only retailers can look up replacements.");
  const position = parseCursor(cursor);
  return scopedRead(actor,async tx => {
    const order = await tx.one<{ store_id:string;status:string;store_product_id:string;quantity:number;unit_price_paise:number }>(`
      SELECT o.store_id,o.status,i.store_product_id,i.quantity,i.unit_price_paise
      FROM order_items i JOIN orders o ON o.id=i.order_id
      WHERE i.id=$1 AND o.id=$2 AND kirana_store(o.store_id,'orders')`,[itemId,orderId]);
    invariant(order,404,"Order item not found.");
    invariant(order.status === "accepted",409,"This order is no longer open for substitutions.");
    invariant(!await tx.one("SELECT 1 FROM substitutions WHERE order_item_id=$1",[itemId]),409,"A decision already exists for this item.");
    const rows = await tx.rows<SubstitutionCandidate & { sort_name:string }>(`
      SELECT sp.id,p.name,p.base_unit,p.brand,sp.selling_price_paise,lower(p.name) AS sort_name
      FROM store_products sp JOIN products p ON p.id=sp.product_id JOIN categories c ON c.id=p.category_id
      WHERE sp.store_id=$1 AND sp.id<>$2 AND sp.is_available AND sp.archived_at IS NULL
        AND p.archived_at IS NULL AND c.archived_at IS NULL
        AND sp.stock_quantity-sp.reserved_quantity >= $3 AND sp.selling_price_paise <= $4
        AND ($5::text='' OR p.barcode=$5 OR p.search_document @@ to_tsquery('simple',$6::text))
        AND ($7::text IS NULL OR (lower(p.name),sp.id)>($7,$8::uuid))
      ORDER BY lower(p.name),sp.id LIMIT $9`,
    [order.store_id,order.store_product_id,order.quantity,order.unit_price_paise,q,catalogTextQuery(q) || null,position?.[0] ?? null,position?.[1] ?? null,pageSize+1]);
    const items = rows.slice(0,pageSize);
    const last = items.at(-1);
    return {
      items:items.map(({ sort_name:_,...item }) => item),
      nextCursor:rows.length > pageSize && last ? Buffer.from(JSON.stringify([last.sort_name,last.id])).toString("base64url") : null,
    };
  });
}

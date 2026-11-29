import { createHash } from "node:crypto";
import type { Sql } from "./db";
import { deliveryQuote } from "./delivery-pricing";
import { demoMode, paymentMode } from "./config";
import { orderLabels, type Actor, type Address, type ReorderResult } from "./domain";
import { AppError, invariant } from "./errors";

export type Quote = {
  addressId: string;
  storeId: string;
  items: { id: string; quantity: number; price: number }[];
  total: number;
};

type OrderStock = {
  id: string; product_id: string; name: string; stock_quantity: number; reserved_quantity: number;
  selling_price_paise: number; is_available: boolean; barcode:string | null;
};

export const maxCartLines = 100;

async function lockCart(tx:Sql,userId:string,storeId:string) {
  const cart = await tx.one<{ id:string }>(`INSERT INTO carts(user_id,store_id) VALUES($1,$2)
    ON CONFLICT(user_id,store_id) DO UPDATE SET user_id=excluded.user_id RETURNING id`,[userId,storeId]);
  return cart!.id;
}

function writeCartLine(tx:Sql,cartId:string,productId:string,quantity:number) {
  return tx.run(`INSERT INTO cart_items(cart_id,store_product_id,quantity) VALUES($1,$2,$3)
    ON CONFLICT(cart_id,store_product_id) DO UPDATE SET quantity=excluded.quantity`,[cartId,productId,quantity]);
}

export async function changeCart(tx: Sql, actor: Actor, storeId: string, productId: string, quantity: number) {
  invariant(actor.role === "customer", 403, "This action requires a customer account.");
  const stock = await tx.one<{ available: number; is_available: boolean; is_active: boolean; accepting_orders:boolean }>(`
    SELECT sp.stock_quantity-sp.reserved_quantity AS available,s.is_active,s.accepting_orders,
      (sp.is_available AND sp.archived_at IS NULL AND p.archived_at IS NULL AND c.archived_at IS NULL) AS is_available
    FROM store_products sp JOIN stores s ON s.id=sp.store_id JOIN products p ON p.id=sp.product_id
    JOIN categories c ON c.id=p.category_id WHERE sp.id=$1 AND s.id=$2`, [productId, storeId]);
  invariant(stock && (quantity === 0 || stock.is_active && stock.accepting_orders),404,"This item is unavailable.");
  if (quantity > 0) {
    invariant(stock.is_available && stock.available >= quantity, 409, "There is not enough stock for this quantity.", "STOCK_CHANGED");
  }
  const cartId = await lockCart(tx,actor.id,storeId);
  if (quantity === 0) {
    await tx.run("DELETE FROM cart_items WHERE cart_id=$1 AND store_product_id=$2",[cartId,productId]);
  } else {
    const room = await tx.one<{ can_add:boolean }>(`SELECT count(*) < $2 OR coalesce(bool_or(store_product_id=$3),false) AS can_add
      FROM cart_items WHERE cart_id=$1`,[cartId,maxCartLines,productId]);
    invariant(room?.can_add,409,`A store basket can contain up to ${maxCartLines} different products.`);
    await writeCartLine(tx,cartId,productId,quantity);
  }
  return { quantity };
}

export async function reorder(tx:Sql,actor:Actor,orderId:string):Promise<ReorderResult> {
  invariant(actor.role==="customer",403,"This action requires a customer account.");
  const order = await tx.one<{ store_id:string; slug:string; is_active:boolean; accepting_orders:boolean }>(`SELECT o.store_id,s.slug,s.is_active,s.accepting_orders
    FROM orders o JOIN stores s ON s.id=o.store_id WHERE o.id=$1 AND o.customer_id=$2 AND o.status='delivered'`,[orderId,actor.id]);
  invariant(order,404,"A delivered order was not found.");
  invariant(order.is_active && order.accepting_orders,409,"This store is no longer accepting orders.");
  const cartId = await lockCart(tx,actor.id,order.store_id);
  const existing = await tx.rows<{ id:string; quantity:number }>("SELECT store_product_id AS id,quantity FROM cart_items WHERE cart_id=$1",[cartId]);
  const quantities = new Map(existing.map(item=>[item.id,item.quantity]));
  const lines = await tx.rows<{ id:string; name:string; requested:number; available:number }>(`
    SELECT i.store_product_id AS id,min(i.product_name_snapshot) AS name,sum(i.quantity)::int AS requested,
      max(CASE WHEN sp.is_available AND sp.archived_at IS NULL AND p.id IS NOT NULL AND c.id IS NOT NULL
        THEN sp.stock_quantity-sp.reserved_quantity ELSE 0 END) AS available
    FROM order_items i LEFT JOIN store_products sp ON sp.id=i.store_product_id AND sp.store_id=$2
      LEFT JOIN products p ON p.id=sp.product_id AND p.archived_at IS NULL
      LEFT JOIN categories c ON c.id=p.category_id AND c.archived_at IS NULL
    WHERE i.order_id=$1 AND i.is_fulfilled GROUP BY i.store_product_id ORDER BY name,id`,[orderId,order.store_id]);
  const result:ReorderResult = { storeSlug:order.slug,added:0,missed:[] };
  for (const line of lines) {
    const previous = quantities.get(line.id) ?? 0;
    const available = previous || quantities.size<maxCartLines ? Math.min(line.requested,line.available,99) : 0;
    if (available>previous) {
      await writeCartLine(tx,cartId,line.id,available);
      quantities.set(line.id,available);
      result.added+=available-previous;
    }
    if (available<line.requested) result.missed.push({ name:line.name,quantity:line.requested-available });
  }
  return result;
}

export async function placeOrder(tx: Sql, actor: Actor, quote: Quote) {
  invariant(actor.role === "customer", 403, "This action requires a customer account.");
  invariant(paymentMode() !== "disabled",503,"Checkout is temporarily paused. No payment has been taken.");
  const address = await tx.one<Address>("SELECT * FROM customer_addresses WHERE id=$1 AND user_id=$2 FOR SHARE", [quote.addressId, actor.id]);
  invariant(address, 404, "Choose a saved delivery address.");
  const contact = await tx.one<{ phone_number:string | null;email:string | null }>(
    "SELECT phone_number,email FROM profiles WHERE id=$1",[actor.id]);
  invariant(contact?.phone_number,400,"Add a mobile number to your account before placing an order.");
  const store = await deliveryQuote(tx,quote.storeId,{ lat:address.latitude,lon:address.longitude },true);
  invariant(store?.in_range, 409, "This address is outside the store’s delivery radius.");
  invariant(demoMode() || store.is_open, 409, "This store is currently closed.");
  const cart = await tx.one<{ id: string }>("SELECT id FROM carts WHERE user_id=$1 AND store_id=$2 FOR UPDATE", [actor.id, quote.storeId]);
  invariant(cart, 409, "Add items to your basket before checkout.");
  const selected = await tx.rows<{ store_product_id: string; quantity: number }>(
    "SELECT store_product_id,quantity FROM cart_items WHERE cart_id=$1 ORDER BY store_product_id", [cart.id]);
  const quantities = new Map(selected.map(item => [item.store_product_id, item.quantity]));
  const offered = new Map(quote.items.map(item => [item.id, item]));
  invariant(selected.length && selected.length === quote.items.length && quantities.size === offered.size &&
    selected.every(item => offered.get(item.store_product_id)?.quantity === item.quantity),
  409, "Your basket changed. Review it before confirming.", "CART_CHANGED");
  const stock = await tx.rows<OrderStock>(`
    SELECT sp.id,sp.product_id,p.name,p.barcode,sp.stock_quantity,sp.reserved_quantity,sp.selling_price_paise,sp.is_available
    FROM store_products sp JOIN products p ON p.id=sp.product_id JOIN categories c ON c.id=p.category_id
    WHERE sp.store_id=$1 AND sp.id=ANY($2::uuid[]) AND sp.archived_at IS NULL
      AND p.archived_at IS NULL AND c.archived_at IS NULL
    ORDER BY sp.id FOR UPDATE OF sp FOR SHARE OF p,c`,
  [quote.storeId, [...quantities.keys()]]);
  invariant(stock.length === selected.length && stock.every(item => item.is_available &&
    item.stock_quantity - item.reserved_quantity >= quantities.get(item.id)!),
  409, "Some items have limited stock. Review your basket and try again.", "STOCK_CHANGED");
  const subtotal = stock.reduce((amount, item) => amount + item.selling_price_paise * quantities.get(item.id)!, 0);
  const total = subtotal + store.fee;
  if (total !== quote.total || stock.some(item => item.selling_price_paise !== offered.get(item.id)?.price)) {
    throw new AppError(409, "Prices changed. Review and confirm the new total.", "PRICE_CHANGED", { total });
  }
  invariant(subtotal >= store.minimum, 409, "Your basket is below this store’s minimum order.");
  invariant(Number.isSafeInteger(total) && total > 0 && total <= 100_000_000, 400, "The order total is outside the supported range.");
  const deliveryContact = { ...address,phone_number:contact.phone_number,email:contact.email };
  const order = await tx.one<{ id: string }>(`INSERT INTO orders(customer_id,store_id,status,subtotal_paise,delivery_fee_paise,total_paise,
    delivery_address_snapshot,reservation_expires_at,delivery_pricing) VALUES($1,$2,'payment_pending',$3,$4,$5,$6,now()+interval '15 minutes',$7) RETURNING id`,
  [actor.id, quote.storeId, subtotal, store.fee, total, JSON.stringify(deliveryContact), JSON.stringify({ distance_meters:store.distance_meters,base_fee:store.base_fee,distance_fee:store.distance_fee,handling_fee:store.handling_fee,fee:store.fee })]);
  const orderId = order!.id;
  for (const item of stock) {
    const quantity = quantities.get(item.id)!;
    await tx.run(`UPDATE store_products SET reserved_quantity=reserved_quantity+$1,updated_at=now(),version=version+1 WHERE id=$2`, [quantity,item.id]);
    await tx.run(`INSERT INTO order_items(order_id,product_id,store_product_id,product_name_snapshot,unit_price_paise,quantity,barcode_snapshot)
      VALUES($1,$2,$3,$4,$5,$6,$7)`, [orderId,item.product_id,item.id,item.name,item.selling_price_paise,quantity,item.barcode]);
  }
  await tx.run("INSERT INTO payments(order_id,gateway,amount_paise,status) VALUES($1,$2,$3,'pending')",
    [orderId, paymentMode() === "demo" ? "demo" : "razorpay", total]);
  await tx.run("DELETE FROM cart_items WHERE cart_id=$1", [cart.id]);
  await orderEvent(tx, orderId, actor.id, "payment_pending");
  return { orderId, total };
}

export async function orderEvent(tx: Sql, orderId: string, actorId: string | null, status: string, note?: string) {
  await tx.run("INSERT INTO order_status_history(order_id,status,changed_by,note) VALUES($1,$2,$3,$4)",
    [orderId, status, actorId, note ?? null]);
  if (status !== "payment_pending") {
    await tx.run(`INSERT INTO outbox(event_type,payload)
      SELECT 'notify',jsonb_build_object('userId',customer_id,'title',$2::text,'orderId',id) FROM orders WHERE id=$1`,
    [orderId, orderLabels[status] ?? status]);
  }
}

export async function settleInventory(tx: Sql, orderId: string, consume: boolean) {
  const updated = await tx.one("UPDATE orders SET inventory_settled=true WHERE id=$1 AND NOT inventory_settled RETURNING id", [orderId]);
  if (!updated) return;
  await tx.run(`SELECT sp.id FROM store_products sp JOIN order_items i ON i.store_product_id=sp.id
    WHERE i.order_id=$1 ORDER BY sp.id FOR UPDATE OF sp`, [orderId]);
  await tx.run(`UPDATE store_products sp SET reserved_quantity=sp.reserved_quantity-i.quantity,
    stock_quantity=sp.stock_quantity-CASE WHEN $2 THEN i.quantity ELSE 0 END,version=version+1,updated_at=now()
    FROM (SELECT store_product_id,sum(quantity)::int AS quantity FROM order_items
      WHERE order_id=$1 AND is_fulfilled GROUP BY store_product_id) i WHERE sp.id=i.store_product_id`, [orderId, consume]);
}

export async function createRefund(tx: Sql, orderId: string, amount: number | "remaining", reason: string, needsReview = false) {
  const payment = await tx.one<{ id: string; gateway: string; amount_paise: number; status: string }>(
    "SELECT id,gateway,amount_paise,status FROM payments WHERE order_id=$1 FOR UPDATE", [orderId]);
  if (!payment || !["captured", "partially_refunded"].includes(payment.status)) return null;
  const used = await tx.one<{ amount: number }>(
    "SELECT coalesce(sum(amount_paise),0)::bigint AS amount FROM refunds WHERE payment_id=$1 AND status <> 'failed'", [payment.id]);
  const remaining = payment.amount_paise - (used?.amount ?? 0);
  const wanted = amount === "remaining" ? remaining : amount;
  if (wanted === 0) return null;
  invariant(wanted > 0 && wanted <= remaining, 409, "This refund exceeds the remaining paid amount.");
  const status = needsReview ? "needs_review" : "queued";
  return tx.one<{ id: string; status: string }>(
    "INSERT INTO refunds(payment_id,amount_paise,reason,status) VALUES($1,$2,$3,$4) RETURNING id,status",
  [payment.id,wanted,reason,status]);
}

export async function appendAudit(tx: Sql, actor: Actor, name: string, target: string, details: unknown = {}) {
  await tx.run("INSERT INTO admin_audit_logs(admin_id,action,target_entity,details) VALUES($1,$2,$3,$4)",
    [actor.id,name,target,JSON.stringify(details)]);
}

export async function deduplicate<T>(tx: Sql, actor: Actor, operation: string, id: string, input: unknown, work: () => Promise<T>): Promise<T> {
  const hash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  const first = await tx.one(`INSERT INTO idempotency_keys(key,user_id,operation,request_hash) VALUES($1,$2,$3,$4)
    ON CONFLICT(user_id,operation,key) DO NOTHING RETURNING id`, [id,actor.id,operation,hash]);
  if (!first) {
    const saved = await tx.one<{ request_hash: string; response_body: T }>(
      "SELECT request_hash,response_body FROM idempotency_keys WHERE key=$1 AND user_id=$2 AND operation=$3", [id,actor.id,operation]);
    invariant(saved?.request_hash === hash, 409, "This idempotency key was already used with different data.");
    return saved.response_body;
  }
  const response = await work();
  await tx.run("UPDATE idempotency_keys SET response_code=200,response_body=$1 WHERE key=$2 AND user_id=$3 AND operation=$4",
    [JSON.stringify(response),id,actor.id,operation]);
  return response;
}

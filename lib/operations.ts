import { verifyPickup, type PickupChecks, type ManualCounts } from "./pickup";
import type { Sql } from "./db";
import type { Actor } from "./domain";
import { invariant } from "./errors";
import { updateListing } from "./catalog-mutations";
import { appendAudit, createRefund, orderEvent, settleInventory } from "./checkout";
import { demoMode } from "./config";

type LockedOrder = { id: string; customer_id: string; store_id: string; status: string; subtotal_paise: number; total_paise: number };

async function getOrder(tx: Sql, id: string) {
  const order = await tx.one<LockedOrder>("SELECT id,customer_id,store_id,status,subtotal_paise,total_paise FROM orders WHERE id=$1 FOR UPDATE", [id]);
  invariant(order, 404, "Order not found.");
  return order;
}

export async function requireStore(tx: Sql, actor: Actor, id: string, permission?: "orders" | "inventory") {
  invariant(actor.role === "retailer", 403, "This action requires retailer access.");
  const allowed = await tx.one(`SELECT 1 FROM stores s WHERE s.id=$1 AND (s.owner_id=$2 OR ($3::text IS NOT NULL AND
    EXISTS(SELECT 1 FROM store_staff ss WHERE ss.store_id=s.id AND ss.user_id=$2 AND ss.permissions @> jsonb_build_object($3::text,true))))`,
  [id,actor.id,permission ?? null]);
  invariant(allowed, 403, "You do not have permission for this store.");
}

async function setOrderStatus(tx: Sql, id: string, status: string, by: string | null, note?: string) {
  await tx.run("UPDATE orders SET status=$2 WHERE id=$1", [id,status]);
  await orderEvent(tx,id,by,status,note);
}

export async function transitionOrder(tx: Sql, actor: Actor, id: string, next: string) {
  const order = await getOrder(tx,id);
  if (next === "cancelled") {
    invariant(actor.role === "customer" && order.customer_id === actor.id, 403, "This order belongs to another customer.");
    invariant(["payment_pending","placed"].includes(order.status), 409, "Cancellation closes when the store accepts the order.");
  } else {
    await requireStore(tx,actor,order.store_id,"orders");
    const expected = next === "packed" ? "accepted" : "placed";
    invariant(order.status === expected && ["accepted","rejected","packed"].includes(next), 409, "This order cannot move to that status.");
  }
  if (next === "rejected" || next === "cancelled") {
    await settleInventory(tx,id,false);
    await createRefund(tx,id,"remaining",next === "rejected" ? "Store rejected the order" : "Customer cancelled the order");
  }
  if (next === "packed" && await applyPacking(tx,actor,order)) next = "rejected";
  await setOrderStatus(tx,id,next,actor.id);
  return { orderId:id,status:next };
}

export async function adjustStock(tx: Sql, actor: Actor, input: { stockId: string; storeId: string; quantity: number; price: number; version: number; note: string; available: boolean }) {
  const saved = await updateListing(tx,actor,{ ...input,id:input.stockId });
  return { version:saved.version };
}

export async function saveStore(tx: Sql, actor: Actor, input: { storeId: string; description: string; phone: string; radius: number; minimum: number; fee: number; perKm?:number; handling?:number }) {
  await requireStore(tx,actor,input.storeId);
  await tx.run("UPDATE stores SET description=$2,phone_number=$3 WHERE id=$1",[input.storeId,input.description,input.phone || null]);
  await tx.run(`INSERT INTO store_delivery_settings(store_id,max_radius_meters,min_order_paise,base_delivery_fee_paise,per_km_paise,handling_fee_paise)
    VALUES($1,$2,$3,$4,coalesce($5,0),coalesce($6,0)) ON CONFLICT(store_id) DO UPDATE SET
    max_radius_meters=excluded.max_radius_meters,min_order_paise=excluded.min_order_paise,base_delivery_fee_paise=excluded.base_delivery_fee_paise,
    per_km_paise=coalesce($5,store_delivery_settings.per_km_paise),handling_fee_paise=coalesce($6,store_delivery_settings.handling_fee_paise)`,
  [input.storeId,input.radius,input.minimum,input.fee,input.perKm ?? null,input.handling ?? null]);
  await appendAudit(tx,actor,"store.settings",input.storeId);
  return { saved:true };
}

export async function saveHours(tx: Sql, actor: Actor, input: { storeId: string; day: number; open: string; close: string; closed: boolean }) {
  await requireStore(tx,actor,input.storeId);
  invariant(input.closed || input.open !== input.close,400,"Opening and closing times must differ.");
  await tx.run(`INSERT INTO store_business_hours(store_id,day_of_week,open_time,close_time,is_closed) VALUES($1,$2,$3,$4,$5)
    ON CONFLICT(store_id,day_of_week) DO UPDATE SET open_time=excluded.open_time,close_time=excluded.close_time,is_closed=excluded.is_closed`,
    [input.storeId,input.day,input.closed ? null : input.open,input.closed ? null : input.close,input.closed]);
  await appendAudit(tx,actor,"store.hours",input.storeId,{ day:input.day });
  return { saved:true };
}

export async function setStoreAvailability(tx:Sql, actor:Actor, input:{ storeId:string; accepting:boolean }) {
  invariant(actor.role === "retailer",403,"This action requires retailer access.");
  const store = await tx.one<{ is_active:boolean }>("SELECT is_active FROM stores WHERE id=$1 AND owner_id=$2 FOR UPDATE",
    [input.storeId,actor.id]);
  invariant(store,403,"Only the store owner can change storefront availability.");
  invariant(!input.accepting || store.is_active,409,"An administrator must approve this store before it can accept orders.");
  await tx.run("UPDATE stores SET accepting_orders=$2 WHERE id=$1",[input.storeId,input.accepting]);
  await appendAudit(tx,actor,input.accepting ? "store.accept_orders" : "store.pause_orders",input.storeId);
  return { accepting:input.accepting };
}

export async function saveStaff(tx: Sql, actor: Actor, input: { storeId: string; userId: string; role: string; orders: boolean; inventory: boolean; remove: boolean }) {
  await requireStore(tx,actor,input.storeId);
  const account = await tx.one("SELECT 1 FROM user_roles WHERE user_id=$1 AND role_name='retailer'",[input.userId]);
  invariant(account,404,"A provisioned retailer account is required.");
  if (input.remove) {
    await tx.run("DELETE FROM store_staff WHERE store_id=$1 AND user_id=$2",[input.storeId,input.userId]);
  } else {
    await tx.run(`INSERT INTO store_staff(store_id,user_id,staff_role,permissions) VALUES($1,$2,$3,$4)
      ON CONFLICT(store_id,user_id) DO UPDATE SET staff_role=excluded.staff_role,permissions=excluded.permissions`,
      [input.storeId,input.userId,input.role,JSON.stringify({ orders:input.orders, inventory:input.inventory })]);
  }
  await appendAudit(tx,actor,input.remove ? "store.staff_remove" : "store.staff_save",input.storeId,{ userId:input.userId,orders:input.orders,inventory:input.inventory });
  return { saved:true };
}

export async function assignDelivery(tx: Sql, actor: Actor, id: string, worker: string) {
  const order = await getOrder(tx,id);
  await requireStore(tx,actor,order.store_id,"orders");
  invariant(order.status === "packed",409,"Pack the order before assigning delivery.");
  invariant(await tx.one(`SELECT 1 FROM user_roles r JOIN store_staff ss ON ss.user_id=r.user_id
    WHERE r.user_id=$1 AND r.role_name='delivery' AND ss.store_id=$2 AND ss.staff_role='delivery'`,[worker,order.store_id]),
    404,"This delivery worker is not assigned to the store.");
  const saved = await tx.one(`INSERT INTO delivery_tasks(order_id,worker_id,status) VALUES($1,$2,'assigned')
    ON CONFLICT(order_id) DO UPDATE SET worker_id=excluded.worker_id WHERE delivery_tasks.status='assigned' RETURNING id`,[id,worker]);
  invariant(saved,409,"The worker already accepted this assignment.");
  await appendAudit(tx,actor,"delivery.assign",id,{ worker });
  return { orderId:id };
}

export async function updateDelivery(tx: Sql, actor: Actor, id: string, next: string, note?: string, scans?:PickupChecks, counts?:ManualCounts) {
  invariant(actor.role === "delivery",403,"This action requires delivery access.");
  const order = await getOrder(tx,id);
  const task = await tx.one<{ status: string }>("SELECT status FROM delivery_tasks WHERE order_id=$1 AND worker_id=$2 FOR UPDATE",[id,actor.id]);
  invariant(task,404,"This delivery is not assigned to you.");
  const expected: Record<string,string> = { accepted:"assigned",out_for_delivery:"accepted",delivered:"out_for_delivery",failed:"out_for_delivery" };
  invariant(task.status === expected[next],409,"This delivery cannot move to that status.");
  if (next === "out_for_delivery") await verifyPickup(tx,id,scans,counts);
  invariant(!["failed","delivered"].includes(next) || note?.trim(),400,"Enter a confirmation reference or failure reason.");
  await tx.run(`UPDATE delivery_tasks SET status=$2,proof_reference=CASE WHEN $2='delivered' THEN $3 ELSE proof_reference END,
    failure_reason=CASE WHEN $2='failed' THEN $3 ELSE failure_reason END WHERE order_id=$1`,[id,next,note ?? null]);
  if (next === "accepted") return { orderId:id,status:next };
  if (next === "delivered") await settleInventory(tx,id,true);
  if (next === "failed") {
    await tx.run("INSERT INTO support_tickets(order_id,customer_id,subject,description) VALUES($1,$2,'Delivery attempt failed',$3)",[id,order.customer_id,note]);
  }
  const state = next === "failed" ? "delivery_failed" : next;
  await setOrderStatus(tx,id,state,actor.id,next === "failed" ? "Support is reviewing the delivery attempt." : undefined);
  return { orderId:id,status:state };
}

type PackingItem = { id: string; order_id: string; store_product_id: string; quantity: number; unit_price_paise: number; product_name_snapshot: string };
export async function proposeSubstitution(tx: Sql, actor: Actor, itemId: string, replacement: string | null, reason: string) {
  const item = await tx.one<PackingItem>("SELECT * FROM order_items WHERE id=$1",[itemId]);
  invariant(item,404,"Order item not found.");
  const order = await getOrder(tx,item.order_id);
  await requireStore(tx,actor,order.store_id,"orders");
  invariant(order.status === "accepted",409,"Substitutions are handled while packing.");
  invariant(!await tx.one("SELECT 1 FROM substitutions WHERE order_item_id=$1",[itemId]),409,"A decision already exists for this item.");
  let price = null;
  if (replacement) {
    const candidate = await tx.one<{ selling_price_paise: number }>(`SELECT sp.selling_price_paise FROM store_products sp JOIN products p ON p.id=sp.product_id
      JOIN categories c ON c.id=p.category_id WHERE sp.id=$1 AND sp.store_id=$2 AND sp.is_available
      AND sp.archived_at IS NULL AND p.archived_at IS NULL AND c.archived_at IS NULL
      AND sp.stock_quantity-sp.reserved_quantity >= $3`,[replacement,order.store_id,item.quantity]);
    invariant(candidate && candidate.selling_price_paise <= item.unit_price_paise && replacement !== item.store_product_id,
      409,"Choose an available replacement at the same or a lower price.");
    price = candidate.selling_price_paise;
  }
  const proposed = await tx.one<{ id: string }>(`INSERT INTO substitutions(order_item_id,replacement_id,unit_price_paise,reason,status)
    VALUES($1,$2,$3,$4,$5) RETURNING id`,[itemId,replacement,price,reason,replacement ? "pending" : "rejected"]);
  await tx.run("INSERT INTO outbox(event_type,payload) VALUES('notify',jsonb_build_object('userId',$1::uuid,'title',$2::text,'orderId',$3::uuid))",
    [order.customer_id,replacement ? "Please review a proposed substitution" : "The store reported an unavailable item",order.id]);
  return proposed!;
}

export async function decideSubstitution(tx: Sql, actor: Actor, id: string, accept: boolean) {
  invariant(actor.role === "customer",403,"This action requires a customer account.");
  const item = await tx.one<PackingItem & { replacement_id: string; price: number }>(`SELECT i.*,sub.replacement_id,sub.unit_price_paise AS price
    FROM substitutions sub JOIN order_items i ON i.id=sub.order_item_id WHERE sub.id=$1`,[id]);
  invariant(item,404,"Substitution not found.");
  const order = await getOrder(tx,item.order_id);
  invariant(order.customer_id === actor.id,403,"This order belongs to another customer.");
  invariant(order.status === "accepted" && await tx.one("SELECT 1 FROM substitutions WHERE id=$1 AND status='pending'",[id]),
    409,"The substitution no longer needs a decision.");
  if (accept) {
    const stock = await tx.rows<{ id: string; product_id: string; selling_price_paise: number; available: number; name: string; barcode:string | null; is_available: boolean }>(
      `SELECT sp.id,sp.product_id,sp.selling_price_paise,sp.stock_quantity-sp.reserved_quantity AS available,p.name,p.barcode,
          (sp.is_available AND sp.archived_at IS NULL AND p.archived_at IS NULL AND c.archived_at IS NULL) AS is_available
        FROM store_products sp JOIN products p ON p.id=sp.product_id JOIN categories c ON c.id=p.category_id
        WHERE sp.id=ANY($1::uuid[]) AND sp.store_id=$2 ORDER BY sp.id FOR UPDATE OF sp FOR SHARE OF p,c`,[[item.replacement_id,item.store_product_id],order.store_id]);
    const replacement = stock.find(row => row.id === item.replacement_id);
    invariant(replacement?.is_available && replacement.available >= item.quantity && replacement.selling_price_paise === item.price,
      409,"The replacement changed. You can decline it to continue.");
    await tx.run(`UPDATE store_products SET reserved_quantity=reserved_quantity+
      CASE WHEN id=$1 THEN $3::int ELSE -$3::int END,version=version+1,updated_at=now() WHERE id=ANY($2::uuid[])`,
      [replacement.id,[replacement.id,item.store_product_id],item.quantity]);
    await tx.run("UPDATE order_items SET store_product_id=$2,product_id=$3,product_name_snapshot=$4,unit_price_paise=$5,barcode_snapshot=$6 WHERE id=$1",
      [item.id,replacement.id,replacement.product_id,replacement.name,item.price,replacement.barcode]);
    await appendAudit(tx,actor,"order.substitution_accepted",order.id,{ original:item.product_name_snapshot,replacement:replacement.name });
  }
  await tx.run("UPDATE substitutions SET status=$2 WHERE id=$1",[id,accept ? "accepted" : "rejected"]);
  return { accepted:accept };
}

async function applyPacking(tx: Sql, actor: Actor, order: LockedOrder) {
  const changes = await tx.rows<{ id: string; order_item_id: string; status: string; store_product_id: string; quantity: number }>(
    `SELECT sub.id,sub.order_item_id,sub.status,i.store_product_id,i.quantity
    FROM substitutions sub JOIN order_items i ON i.id=sub.order_item_id WHERE i.order_id=$1 AND sub.status<>'applied'
    ORDER BY i.store_product_id`,[order.id]);
  invariant(changes.every(change => change.status !== "pending"),409,"The customer still needs to respond to a substitution.");
  if (!changes.length) return false;
  for (const change of changes) {
    if (change.status === "rejected") {
      await tx.run("UPDATE store_products SET reserved_quantity=reserved_quantity-$2,version=version+1,updated_at=now() WHERE id=$1",
        [change.store_product_id,change.quantity]);
      await tx.run("UPDATE order_items SET is_fulfilled=false WHERE id=$1",[change.order_item_id]);
    }
    await tx.run("UPDATE substitutions SET status='applied' WHERE id=$1",[change.id]);
  }
  const totals = await tx.one<{ subtotal: number; count: number }>(`SELECT coalesce(sum(quantity*unit_price_paise),0)::bigint AS subtotal,count(*)::int AS count
    FROM order_items WHERE order_id=$1 AND is_fulfilled`,[order.id]);
  if (!totals?.count) {
    await settleInventory(tx,order.id,false);
    await createRefund(tx,order.id,"remaining","No items available for fulfillment");
    return true;
  }
  const difference = order.subtotal_paise - totals.subtotal;
  if (difference > 0) {
    await createRefund(tx,order.id,difference,"Partial fulfillment");
    await tx.run("UPDATE orders SET subtotal_paise=$2,total_paise=delivery_fee_paise+$2 WHERE id=$1",[order.id,totals.subtotal]);
  }
  await appendAudit(tx,actor,"order.packing_changes",order.id,{ difference });
  return false;
}

export async function openTicket(tx: Sql, actor: Actor, id: string, subject: string, description: string) {
  const order = await getOrder(tx,id);
  invariant(actor.role === "customer" && order.customer_id === actor.id,403,"This order belongs to another customer.");
  return (await tx.one<{ id: string }>("INSERT INTO support_tickets(order_id,customer_id,subject,description) VALUES($1,$2,$3,$4) RETURNING id",
    [id,actor.id,subject,description]))!;
}

export async function resolveTicket(tx: Sql, actor: Actor, input: { ticketId: string; note: string; refund: number; restock?: boolean }) {
  invariant(["support","admin"].includes(actor.role),403,"This action requires support access.");
  const ticket = await tx.one<{ order_id: string; status: string }>("SELECT order_id,status FROM support_tickets WHERE id=$1",[input.ticketId]);
  invariant(ticket,404,"Ticket not found.");
  const order = await getOrder(tx,ticket.order_id);
  const current = await tx.one<{ status: string }>("SELECT status FROM support_tickets WHERE id=$1 FOR UPDATE",[input.ticketId]);
  invariant(current?.status === "open",409,"This ticket has already been reviewed.");
  if (order.status === "delivery_failed" && input.restock !== undefined) await settleInventory(tx,order.id,!input.restock);
  const settlement = await tx.one<{ inventory_settled: boolean }>("SELECT inventory_settled FROM orders WHERE id=$1",[order.id]);
  invariant(order.status !== "delivery_failed" || settlement?.inventory_settled,400,"Choose how to handle this failed delivery’s reserved inventory.");
  const configuredLimit = Number(process.env.SUPPORT_REFUND_THRESHOLD_PAISE ?? 50000);
  const approvalLimit = Number.isSafeInteger(configuredLimit) && configuredLimit >= 0 ? configuredLimit : 0;
  const refund = input.refund > 0 ? await createRefund(tx,order.id,input.refund,`Support ticket ${input.ticketId}`,
    actor.role === "support" && input.refund > approvalLimit) : null;
  invariant(!input.refund || refund,409,"There is no captured payment to refund.");
  const status = refund?.status === "needs_review" ? "escalated" : "resolved";
  await tx.run("UPDATE support_tickets SET status=$2,resolution=$3 WHERE id=$1",[input.ticketId,status,input.note]);
  await appendAudit(tx,actor,"support.resolve",input.ticketId,{ refund:input.refund,restock:input.restock,status });
  return { status };
}

export async function reviewRefund(tx: Sql, actor: Actor, id: string, approve: boolean, note: string) {
  invariant(actor.role === "admin",403,"This action requires administrator access.");
  const refund = await tx.one<{ reason: string }>("UPDATE refunds SET status=$2 WHERE id=$1 AND status='needs_review' RETURNING reason",
    [id,approve ? "queued" : "failed"]);
  invariant(refund,404,"This refund is no longer awaiting review.");
  const ticketId = refund.reason.match(/^Support ticket ([a-f0-9-]{36})$/)?.[1];
  if (ticketId) await tx.run("UPDATE support_tickets SET status='resolved',resolution=concat(resolution,$2::text) WHERE id=$1 AND status='escalated'",
    [ticketId,` · Refund ${approve ? "approved" : "declined"}: ${note}`]);
  await appendAudit(tx,actor,approve ? "refund.approve" : "refund.decline",id,{ note });
  return { approved:approve };
}

export async function reviewDocument(tx: Sql, actor: Actor, id: string, approve: boolean, note: string) {
  invariant(actor.role === "admin",403,"This action requires administrator access.");
  const target = await tx.one<{ store_id: string }>("SELECT store_id FROM store_verification_documents WHERE id=$1",[id]);
  invariant(target,404,"Verification record not found.");
  await tx.run("SELECT id FROM stores WHERE id=$1 FOR UPDATE",[target.store_id]);
  const doc = await tx.one(`UPDATE store_verification_documents SET verification_status=$2 WHERE id=$1 AND verification_status='pending' RETURNING id`,
    [id,approve ? "approved" : "rejected"]);
  invariant(doc,404,"Verification record is no longer pending.");
  const store = await tx.one<{ is_active:boolean }>(`UPDATE stores SET is_active=NOT EXISTS(SELECT 1 FROM store_verification_documents
    WHERE store_id=$1 AND verification_status<>'approved' AND id IN (
      SELECT DISTINCT ON (lower(document_type)) id FROM store_verification_documents WHERE store_id=$1
      ORDER BY lower(document_type),created_at DESC,id DESC)) WHERE id=$1 RETURNING is_active`,[target.store_id]);
  if (!store?.is_active) await tx.run("UPDATE stores SET accepting_orders=false WHERE id=$1",[target.store_id]);
  await appendAudit(tx,actor,"merchant.document_review",id,{ approved:approve,note,storeId:target.store_id });
  return { approved:approve };
}

async function findVerifiedAccount(tx:Sql,email:string,role:"customer"|"retailer") {
  const accounts = await tx.rows<{ id:string }>(`SELECT p.id FROM profiles p JOIN user_roles r ON r.user_id=p.id
    WHERE p.email IS NOT NULL AND lower(p.email)=lower($1) AND r.role_name=$2
    ORDER BY p.id LIMIT 2 FOR UPDATE OF p`,[email.trim(),role]);
  invariant(accounts.length===1,404,role==="retailer"
    ? "No unique, email-confirmed retailer account was found for that address."
    : "No unique, email-confirmed customer account was found for that address.");
  if (!demoMode()) {
    const identity = await tx.one<{ confirmed:boolean }>(
      "SELECT public.kc_verified_auth_email($1,$2) AS confirmed",[accounts[0].id,email]);
    invariant(identity?.confirmed,404,"No active, email-confirmed account was found for that address.");
  }
  return accounts[0];
}

export async function provisionOperator(tx:Sql, actor:Actor, email:string, role:"retailer"|"support") {
  invariant(actor.role === "admin",403,"This action requires administrator access.");
  const target = await findVerifiedAccount(tx,email,"customer");
  const existing = await tx.rows<{ role_name:string }>(
    "SELECT role_name FROM user_roles WHERE user_id=$1 AND role_name<>'customer'",[target.id]);
  invariant(existing.every(row => row.role_name === role),409,"This account already has another operator role.");
  if (existing.length) return { userId:target.id,role };
  await tx.run("SELECT public.kc_provision_operator($1,$2,$3)",[actor.id,target.id,role]);
  await appendAudit(tx,actor,"operator.provision",target.id,{ role });
  return { userId:target.id,role };
}

export async function provisionDeliveryForStore(tx:Sql,actor:Actor,storeId:string,email:string) {
  invariant(actor.role==="retailer",403,"This action requires retailer access.");
  invariant(await tx.one("SELECT 1 FROM stores WHERE id=$1 AND owner_id=$2",[storeId,actor.id]),
    403,"Only the store owner can add a delivery worker.");
  const target = await findVerifiedAccount(tx,email,"customer");
  const worker = await tx.one<{ user_id:string }>(
    "SELECT public.kc_provision_delivery_for_store($1,$2,$3) AS user_id",[actor.id,storeId,email.trim()]);
  invariant(worker?.user_id === target.id,409,"The account already has access to this store or has another operator role.");
  await appendAudit(tx,actor,"delivery.provision",worker.user_id,{ storeId });
  return { userId:worker.user_id,storeId };
}

export async function reassignMerchant(tx:Sql, actor:Actor, storeId:string, ownerEmail:string) {
  invariant(actor.role === "admin",403,"This action requires administrator access.");
  const owner = await findVerifiedAccount(tx,ownerEmail,"retailer");
  const store = await tx.one<{ owner_id:string }>("UPDATE stores SET owner_id=$2 WHERE id=$1 RETURNING owner_id",[storeId,owner.id]);
  invariant(store,404,"Store not found.");
  await appendAudit(tx,actor,"merchant.owner_assigned",storeId,{ ownerId:owner.id });
  return { storeId,ownerId:owner.id };
}

export async function createMerchant(tx:Sql, actor:Actor, input:{ ownerEmail:string;name:string;slug:string;address:string;locality:string;lat:number;lon:number }) {
  invariant(actor.role === "admin",403,"This action requires administrator access.");
  const owner = await findVerifiedAccount(tx,input.ownerEmail,"retailer");
  const store = await tx.one<{ id:string }>(`INSERT INTO stores(owner_id,name,slug,address_line,locality,latitude,longitude)
    VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(slug) DO NOTHING RETURNING id`,
  [owner.id,input.name,input.slug,input.address,input.locality,input.lat,input.lon]);
  invariant(store,409,"A store already uses this slug.");
  await tx.run("INSERT INTO store_delivery_settings(store_id,max_radius_meters,min_order_paise,base_delivery_fee_paise) VALUES($1,4000,0,2500)",[store.id]);
  await tx.run(`INSERT INTO store_business_hours(store_id,day_of_week,open_time,close_time)
    SELECT $1,d,'08:00','22:00' FROM generate_series(0,6) d`,[store.id]);
  await appendAudit(tx,actor,"merchant.store_created",store.id,{ ownerId:owner.id });
  return store;
}

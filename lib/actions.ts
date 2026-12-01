import { z } from "zod";
import { transaction } from "./db";
import type { Actor } from "./domain";
import { invariant } from "./errors";
import { appendAudit, changeCart, deduplicate, maxCartLines, placeOrder, reorder } from "./checkout";
import { adjustStock, assignDelivery, createMerchant, decideSubstitution, openTicket, proposeSubstitution, resolveTicket, reviewDocument, reviewRefund,
  provisionDeliveryForStore, provisionOperator, reassignMerchant, saveHours, saveStaff, saveStore, setStoreAvailability, transitionOrder, updateDelivery } from "./operations";
import { listProduct, saveCategory, saveProduct } from "./catalog-mutations";
import { confirmPayment, startPayment } from "./payments";
import { changeDeliveryAddress, saveDeliveryAddress } from "./addresses";

export const uuid = z.uuid();
const email = z.email().max(254).transform(value => value.toLowerCase());
const description = z.string().trim().min(1).max(800);
const shortText = z.string().trim().min(1).max(120);
const paise = z.number().int().min(0).max(100_000_000);
const quantity = z.number().int().min(0).max(99);
const slug = z.string().trim().min(2).max(70).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);

export const actionSchema = z.discriminatedUnion("kind", [
  z.object({ kind:z.literal("cart"),storeId:uuid,productId:uuid,quantity }),
  z.object({ kind:z.literal("checkout"),addressId:uuid,storeId:uuid,total:paise,items:z.array(z.object({ id:uuid,quantity:quantity.min(1),price:paise })).min(1).max(maxCartLines) }),
  z.object({ kind:z.literal("reorder"),orderId:uuid }),
  z.object({ kind:z.literal("start-payment"),orderId:uuid }),
  z.object({ kind:z.literal("confirm-payment"),orderId:uuid,values:z.object({
    gatewayOrder:z.string().min(1).max(100),gatewayPayment:z.string().min(1).max(100),signature:z.string().length(64),
  }).optional() }),
  z.object({ kind:z.literal("order-state"),orderId:uuid,next:z.enum(["cancelled","accepted","rejected","packed"]) }),
  z.object({ kind:z.literal("stock"),stockId:uuid,storeId:uuid,quantity:z.number().int().min(0).max(1_000_000),price:paise,
    version:z.number().int().positive(),note:description,available:z.boolean() }),
  z.object({ kind:z.literal("store-settings"),storeId:uuid,description:z.string().trim().max(800),phone:z.string().trim().max(30),
    radius:z.number().int().min(100).max(30000),minimum:paise,fee:paise,perKm:paise.max(100000).optional(),handling:paise.max(100000).optional() }),
  z.object({ kind:z.literal("store-hours"),storeId:uuid,day:z.number().int().min(0).max(6),open:time,close:time,closed:z.boolean() }),
  z.object({ kind:z.literal("store-availability"),storeId:uuid,accepting:z.boolean() }),
  z.object({ kind:z.literal("store-staff"),storeId:uuid,userId:uuid,role:z.enum(["manager","cashier"]),orders:z.boolean(),inventory:z.boolean(),remove:z.boolean() }),
  z.object({ kind:z.literal("assign"),orderId:uuid,workerId:uuid }),
  z.object({ kind:z.literal("delivery"),orderId:uuid,next:z.enum(["accepted","out_for_delivery","delivered","failed"]),note:description.optional(),
    pickupScans:z.array(z.object({ code:z.string().trim().min(1).max(60),quantity:z.number().int().min(1).max(9900) })).max(100).optional(),
    pickupCounts:z.array(z.object({ itemId:uuid,quantity:quantity.min(1) })).max(100).optional() }),
  z.object({ kind:z.literal("propose"),itemId:uuid,replacement:uuid.nullable(),reason:description }),
  z.object({ kind:z.literal("decide"),substitutionId:uuid,accept:z.boolean() }),
  z.object({ kind:z.literal("address"),id:uuid.optional(),label:shortText,address:description,lat:z.number().min(-90).max(90),lon:z.number().min(-180).max(180),makeDefault:z.boolean() }),
  z.object({ kind:z.literal("address-default"),id:uuid }),
  z.object({ kind:z.literal("address-remove"),id:uuid }),
  z.object({ kind:z.literal("payment-incident-acknowledge"),incidentId:uuid,note:description }),
  z.object({ kind:z.literal("ticket"),orderId:uuid,subject:shortText,description }),
  z.object({ kind:z.literal("resolve"),ticketId:uuid,note:description,refund:paise,restock:z.boolean().optional() }),
  z.object({ kind:z.literal("refund-review"),refundId:uuid,approve:z.boolean(),note:description }),
  z.object({ kind:z.literal("verify-store"),documentId:uuid,approve:z.boolean(),note:description }),
  z.object({ kind:z.literal("merchant-create"),ownerEmail:email,name:shortText,slug,address:description,locality:shortText,lat:z.number().min(-90).max(90),lon:z.number().min(-180).max(180) }),
  z.object({ kind:z.literal("merchant-owner"),storeId:uuid,ownerEmail:email }),
  z.object({ kind:z.literal("operator-provision"),email,role:z.enum(["retailer","support"]) }),
  z.object({ kind:z.literal("delivery-provision"),storeId:uuid,email }),
  z.object({ kind:z.literal("category-save"),name:shortText,slug }),
  z.object({ kind:z.literal("product-save"),categoryId:uuid,name:shortText,unit:z.string().trim().min(1).max(40),mrp:paise,barcode:z.string().trim().min(1).max(60) }),
  z.object({ kind:z.literal("product-list"),storeId:uuid,productId:uuid,quantity:z.number().int().min(0).max(1_000_000),price:paise,note:description }),
  z.object({ kind:z.literal("notice-read"),noticeId:uuid }),
  z.object({ kind:z.literal("review"),orderId:uuid,rating:z.number().int().min(1).max(5),comment:z.string().trim().max(500) }),
]);
export type Action = z.infer<typeof actionSchema>;

export function executeAction(actor: Actor, input: Action, key: string) {
  return transaction(tx => deduplicate<unknown>(tx,actor,input.kind,key,input,async () => {
    switch (input.kind) {
      case "cart": return changeCart(tx,actor,input.storeId,input.productId,input.quantity);
      case "checkout": return placeOrder(tx,actor,input);
      case "reorder": return reorder(tx,actor,input.orderId);
      case "start-payment": return startPayment(tx,actor,input.orderId);
      case "confirm-payment": return confirmPayment(tx,actor,input.orderId,input.values);
      case "order-state": return transitionOrder(tx,actor,input.orderId,input.next);
      case "stock": return adjustStock(tx,actor,input);
      case "store-settings": return saveStore(tx,actor,input);
      case "store-hours": return saveHours(tx,actor,input);
      case "store-availability": return setStoreAvailability(tx,actor,input);
      case "store-staff": return saveStaff(tx,actor,input);
      case "assign": return assignDelivery(tx,actor,input.orderId,input.workerId);
      case "delivery": return updateDelivery(tx,actor,input.orderId,input.next,input.note,input.pickupScans,input.pickupCounts);
      case "propose": return proposeSubstitution(tx,actor,input.itemId,input.replacement,input.reason);
      case "decide": return decideSubstitution(tx,actor,input.substitutionId,input.accept);
      case "address": return saveDeliveryAddress(tx,actor,input);
      case "address-default": return changeDeliveryAddress(tx,actor,input.id,false);
      case "address-remove": return changeDeliveryAddress(tx,actor,input.id,true);
      case "payment-incident-acknowledge": {
        invariant(actor.role === "admin",403,"This action requires administrator access.");
        const incident = await tx.one(`UPDATE payment_reconciliation_incidents SET acknowledged_at=now()
          WHERE id=$1 AND acknowledged_at IS NULL RETURNING id`,[input.incidentId]);
        invariant(incident,404,"No open incident was found.");
        await appendAudit(tx,actor,"payment.incident_acknowledged",input.incidentId,{ note:input.note });
        return { acknowledged:true };
      }
      case "ticket": return openTicket(tx,actor,input.orderId,input.subject,input.description);
      case "resolve": return resolveTicket(tx,actor,input);
      case "refund-review": return reviewRefund(tx,actor,input.refundId,input.approve,input.note);
      case "verify-store": return reviewDocument(tx,actor,input.documentId,input.approve,input.note);
      case "merchant-create": return createMerchant(tx,actor,input);
      case "merchant-owner": return reassignMerchant(tx,actor,input.storeId,input.ownerEmail);
      case "operator-provision": return provisionOperator(tx,actor,input.email,input.role);
      case "delivery-provision": return provisionDeliveryForStore(tx,actor,input.storeId,input.email);
      case "category-save": return saveCategory(tx,actor,input);
      case "product-save": return saveProduct(tx,actor,input);
      case "product-list": return listProduct(tx,actor,input);
      case "notice-read": {
        await tx.run("UPDATE notifications SET is_read=true WHERE id=$1 AND user_id=$2",[input.noticeId,actor.id]);
        return { read:true };
      }
      case "review": {
        invariant(actor.role === "customer" && await tx.one(
          "SELECT 1 FROM orders WHERE id=$1 AND customer_id=$2 AND status='delivered'",[input.orderId,actor.id]),
        403,"You can review your delivered orders.");
        await tx.run("INSERT INTO reviews(order_id,rating,comment) VALUES($1,$2,$3) ON CONFLICT(order_id) DO UPDATE SET rating=excluded.rating,comment=excluded.comment",
          [input.orderId,input.rating,input.comment]);
        return { saved:true };
      }
    }
  }));
}

import { strict as assert } from "node:assert";
import { createHmac, randomUUID } from "node:crypto";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { executeAction, type Action } from "../lib/actions";
import { transaction } from "../lib/db";
import { demoPeople, type Actor, type Role } from "../lib/domain";
import { AppError } from "../lib/errors";
import { attachFile, downloadFile } from "../lib/files";
import { handleWebhook, runJobs } from "../lib/payments";
import { readWorkspace } from "../lib/workspace";

process.env.DEMO_MODE = "1";
process.env.DEMO_DATABASE = ":memory:";
process.env.DEMO_CATALOG = "0";
delete process.env.DATABASE_URL;
const actor = (role:Role):Actor => ({ ...demoPeople[role],role });
const customer = actor("customer");
const merchant = actor("retailer");
const deliverer = actor("delivery");
const support = actor("support");
const admin = actor("admin");
const secondCustomer:Actor = { id:"10000000-0000-4000-8000-000000000007",role:"customer",name:"Rohan Jain" };
const secondMerchant:Actor = { id:"10000000-0000-4000-8000-000000000006",role:"retailer",name:"Kabir Verma" };
const cashier:Actor = { id:"10000000-0000-4000-8000-000000000008",role:"retailer",name:"Neha Das" };
const secondDriver:Actor = { id:"10000000-0000-4000-8000-000000000009",role:"delivery",name:"Vikram Sethi" };

const act = <T = unknown>(as:Actor, action:Action, key:string = randomUUID()) => executeAction(as,action,key) as Promise<T>;
const isStatus = (status:number, code?:string) => (error:unknown) => error instanceof AppError && error.status === status && (!code || error.code === code);
const demoStore = "20000000-0000-4000-8000-000000000001";

async function quote(as:Actor = customer, names = ["Fresh Tomatoes"]) {
  const data = await readWorkspace(as,demoStore);
  for (const existing of data.cart) {
    await act(as,{ kind:"cart",storeId:demoStore,productId:existing.store_product_id,quantity:0 });
  }
  const items = [];
  for (const name of names) {
    const item = data.products.find(product => product.name === name)!;
    await act(as,{ kind:"cart",storeId:demoStore,productId:item.id,quantity:1 });
    items.push({ id:item.id,quantity:1,price:item.selling_price_paise });
  }
  return { kind:"checkout" as const,storeId:demoStore,addressId:data.addresses[0].id,items,
    total:items.reduce((sum,item) => sum+item.price,0)+data.stores.find(store => store.id === demoStore)!.fee };
}
async function place(names?:string[], as:Actor = customer) {
  const { orderId } = await act<{ orderId:string }>(as,await quote(as,names));
  await act(as,{ kind:"confirm-payment",orderId });
  return orderId;
}
async function pack(orderId:string) {
  await act(merchant,{ kind:"order-state",orderId,next:"accepted" });
  await act(merchant,{ kind:"order-state",orderId,next:"packed" });
  await act(merchant,{ kind:"assign",orderId,workerId:deliverer.id });
}
async function orderView(id:string, as:Actor = customer) {
  const data = await readWorkspace(as,demoStore);
  return data.orders.find(order => order.id === id);
}

test("public catalog, idempotency and store and customer isolation",async () => {
  const guest = await readWorkspace(null);
  assert.equal(guest.stores.length,2);
  assert.equal(guest.addresses.length,0);
  assert.equal(guest.products.length,10);
  const input = await quote();
  const key = randomUUID();
  const [first,second] = await Promise.all([act<{ orderId:string }>(customer,input,key),act(customer,input,key)]);
  assert.deepEqual(first,second);
  await assert.rejects(act(customer,{ ...input,total:input.total+100 },key),isStatus(409));
  await assert.rejects(act(secondCustomer,{ kind:"confirm-payment",orderId:first.orderId }),isStatus(403));
  await assert.rejects(act(secondMerchant,{ kind:"order-state",orderId:first.orderId,next:"accepted" }),isStatus(403));
  assert.equal(await orderView(first.orderId,secondCustomer),undefined);
  assert.equal(await orderView(first.orderId,secondMerchant),undefined);
  const products = await readWorkspace(cashier,demoStore);
  assert.ok(products.products.every(item => item.version == null));
  assert.ok(await orderView(first.orderId,cashier));
  await assert.rejects(act(cashier,{ kind:"stock",storeId:demoStore,stockId:input.items[0].id,
    quantity:1,price:3500,version:1,note:"Permission check",available:true }),isStatus(403));
  await act(customer,{ kind:"order-state",orderId:first.orderId,next:"cancelled" });
});

test("checkout requires renewed price consent and stock sync refuses stale versions",async () => {
  const input = await quote();
  const inventory = (await readWorkspace(merchant,demoStore)).products.find(item => item.id === input.items[0].id)!;
  const adjustment = { kind:"stock" as const,storeId:demoStore,stockId:inventory.id,quantity:inventory.stock_quantity!,
    price:inventory.selling_price_paise+100,version:inventory.version!,note:"Updated store price",available:true };
  await act(merchant,adjustment);
  await assert.rejects(act(customer,input),isStatus(409,"PRICE_CHANGED"));
  await assert.rejects(act(merchant,{ ...adjustment,quantity:36 }),isStatus(409,"STALE_STOCK"));
  const next = { ...input,total:input.total+100,items:input.items.map(item => ({ ...item,price:item.price+100 })) };
  const { orderId } = await act<{ orderId:string }>(customer,next);
  await act(customer,{ kind:"confirm-payment",orderId });
  await act(customer,{ kind:"order-state",orderId,next:"cancelled" });
  await runJobs(true);
  const cancelled = (await orderView(orderId))!;
  assert.equal(cancelled.status,"cancelled");
  assert.equal(cancelled.payment_status,"refunded");
  assert.equal(cancelled.refunds?.[0].amount_paise,next.total);
  assert.ok((await readWorkspace(admin)).audits.some(item => item.action === "inventory.adjust"));
});

test("two customers cannot purchase the same last unit",async () => {
  const product = (await readWorkspace(merchant,demoStore)).products.find(item => item.name === "Farm Fresh Eggs")!;
  await act(merchant,{ kind:"stock",storeId:demoStore,stockId:product.id,quantity:1,price:product.selling_price_paise,
    version:product.version!,note:"One unit remaining",available:true });
  const inputs = await Promise.all([quote(customer,[product.name]),quote(secondCustomer,[product.name])]);
  const [first,second] = await Promise.allSettled([act<{ orderId:string }>(customer,inputs[0]),act<{ orderId:string }>(secondCustomer,inputs[1])]);
  assert.equal([first,second].filter(result => result.status === "fulfilled").length,1);
  const denied = [first,second].find(result => result.status === "rejected") as PromiseRejectedResult;
  assert.ok(isStatus(409,"STOCK_CHANGED")(denied.reason));
  const winner = first.status === "fulfilled" ? { person:customer,result:first.value } :
    { person:secondCustomer,result:(second as PromiseFulfilledResult<{ orderId:string }>).value };
  await act(winner.person,{ kind:"order-state",orderId:winner.result.orderId,next:"cancelled" });
});

test("confirmed checkout fulfills end-to-end and scopes delivery snapshots",async () => {
  const orderId = await place();
  await pack(orderId);
  assert.equal(await orderView(orderId,secondDriver),undefined);
  const deliveryOrder=await orderView(orderId,deliverer);
  assert.ok(deliveryOrder?.delivery_address_snapshot.address_line);
  assert.equal(deliveryOrder?.delivery_address_snapshot.phone_number,"+919000000001");
  assert.equal(deliveryOrder?.delivery_address_snapshot.email,"ananya@example.test");
  await assert.rejects(act(customer,{ kind:"order-state",orderId,next:"cancelled" }),isStatus(409));
  await act(deliverer,{ kind:"delivery",orderId,next:"accepted" });
  await act(deliverer,{ kind:"delivery",orderId,next:"out_for_delivery" });
  await act(deliverer,{ kind:"delivery",orderId,next:"delivered",note:"Customer handoff confirmed" });
  await act(customer,{ kind:"review",orderId,rating:5,comment:"Delivered promptly" });
  await runJobs(true);
  assert.equal((await orderView(orderId))?.status,"delivered");
  assert.equal((await orderView(orderId))?.rating,5);
  assert.equal(await orderView(orderId,deliverer),undefined);
  assert.ok((await readWorkspace(customer)).notices.some(item => item.payload.title === "Delivered"));
});

test("substitution reserves replacement and packing issues the correct partial refund",async () => {
  const orderId = await place(["Basmati Rice","Fresh Toned Milk"]);
  await act(merchant,{ kind:"order-state",orderId,next:"accepted" });
  const order = (await orderView(orderId))!;
  const rice = order.items.find(item => item.product_name_snapshot === "Basmati Rice")!;
  const replacement = (await readWorkspace(merchant,demoStore)).products.find(item => item.name === "Toor Dal")!;
  const { id } = await act<{ id:string }>(merchant,{ kind:"propose",itemId:rice.id,replacement:replacement.id,reason:"Rice bag was damaged" });
  await assert.rejects(act(merchant,{ kind:"order-state",orderId,next:"packed" }),isStatus(409));
  await act(customer,{ kind:"decide",substitutionId:id,accept:true });
  await act(merchant,{ kind:"order-state",orderId,next:"packed" });
  await runJobs(true);
  const saved = (await orderView(orderId))!;
  assert.equal(saved.items.find(item => item.id === rice.id)?.product_name_snapshot,"Toor Dal");
  assert.equal(saved.refunds?.[0].amount_paise,rice.unit_price_paise-replacement.selling_price_paise);
  assert.equal(saved.total_paise,order.total_paise-rice.unit_price_paise+replacement.selling_price_paise);
});

test("failed delivery creates support case, approval and audited stock disposition",async () => {
  const orderId = await place(["Basmati Rice"]);
  await pack(orderId);
  await act(deliverer,{ kind:"delivery",orderId,next:"accepted" });
  await act(deliverer,{ kind:"delivery",orderId,next:"out_for_delivery" });
  await act(deliverer,{ kind:"delivery",orderId,next:"failed",note:"Customer unavailable" });
  const ticket = (await readWorkspace(support)).tickets.find(item => item.order_id === orderId)!;
  const total = (await orderView(orderId))!.total_paise;
  process.env.SUPPORT_REFUND_THRESHOLD_PAISE = "1000";
  await act(support,{ kind:"resolve",ticketId:ticket.id,note:"Returned to store",refund:total,restock:true });
  const refund = (await readWorkspace(admin)).pendingRefunds.find(item => item.order_id === orderId)!;
  await assert.rejects(act(support,{ kind:"refund-review",refundId:refund.id,approve:true,note:"Unauthorized" }),isStatus(403));
  await act(admin,{ kind:"refund-review",refundId:refund.id,approve:true,note:"Refund approved" });
  await runJobs(true);
  assert.equal((await orderView(orderId))?.payment_status,"refunded");
  assert.equal((await readWorkspace(support)).tickets.find(item => item.id === ticket.id)?.status,"resolved");
});

test("expiry releases reservations, verifies webhook signatures and deduplicates event IDs",async () => {
  const input = await quote(secondCustomer);
  const { orderId } = await act<{ orderId:string }>(secondCustomer,input);
  await transaction(tx => tx.run("UPDATE orders SET reservation_expires_at=now()-interval '1 minute' WHERE id=$1",[orderId]));
  await runJobs(true);
  assert.equal((await orderView(orderId,secondCustomer))?.status,"cancelled");
  const event = JSON.stringify({ event:"payment.failed", payload:{ payment:{ entity:{
    id:"pay_failed_fixture", order_id:null, status:"failed", amount:6100, currency:"INR",
  } } } });
  const secret = "test-only-webhook-secret";
  const signature = createHmac("sha256",secret).update(event).digest("hex");
  process.env.RAZORPAY_WEBHOOK_SECRET = secret;
  await assert.rejects(handleWebhook(event,"0".repeat(64),"event_test"),isStatus(401));
  assert.deepEqual(await handleWebhook(event,signature,"event_test"),{ duplicate:false });
  assert.deepEqual(await handleWebhook(event,signature,"event_test"),{ duplicate:true });
});

test("administrator approves a merchant and records the action",async () => {
  const summary = await readWorkspace(admin);
  const application = summary.documents.find(item => item.verification_status === "pending")!;
  await act(admin,{ kind:"verify-store",documentId:application.id,approve:true,note:"Demo application reviewed" });
  assert.equal((await readWorkspace(admin)).managedStores?.find(store=>store.id===application.store_id)?.accepting_orders,false);
  await act(secondMerchant,{ kind:"store-availability",storeId:application.store_id,accepting:true });
  assert.ok((await readWorkspace(null)).stores.some(store => store.id === application.store_id));
  assert.ok((await readWorkspace(admin)).audits.some(entry => entry.action === "merchant.document_review"));
});

test("only the approved store owner can pause or reopen order acceptance",async () => {
  await assert.rejects(act(customer,{ kind:"store-availability",storeId:demoStore,accepting:false }),isStatus(403));
  await act(merchant,{ kind:"store-availability",storeId:demoStore,accepting:false });
  assert.equal((await readWorkspace(null)).stores.some(store=>store.id===demoStore),false);
  await act(merchant,{ kind:"store-availability",storeId:demoStore,accepting:true });
  assert.equal((await readWorkspace(null)).stores.some(store=>store.id===demoStore),true);
});

test("operator roles can only be provisioned by an admin to an email-confirmed customer",async () => {
  await assert.rejects(act(customer,{ kind:"operator-provision",email:"rohan@example.test",role:"retailer" }),isStatus(403));
  await act(admin,{ kind:"operator-provision",email:"rohan@example.test",role:"retailer" });
  const role=await transaction(tx=>tx.one("SELECT 1 FROM user_roles WHERE user_id=$1 AND role_name='retailer'",[secondCustomer.id]));
  assert.ok(role);
  await assert.rejects(act(admin,{ kind:"operator-provision",email:"rohan@example.test",role:"support" }),isStatus(409));
});

test("merchant documents and delivery proof enforce access on upload and download",async () => {
  const folder = await mkdtemp(path.join(tmpdir(),"kirana-proof-"));
  process.env.DEMO_UPLOAD_DIRECTORY = folder;
  const pdf = new File(["%PDF-1.3\nDemo verification document\n"],"fixture.pdf",{ type:"application/pdf" });
  try {
    await assert.rejects(attachFile(secondMerchant,"merchant",demoStore,"Licence",pdf,randomUUID()),isStatus(403));
    const key = randomUUID();
    const saved = await attachFile(merchant,"merchant",demoStore,"Licence",pdf,key);
    assert.deepEqual(await attachFile(merchant,"merchant",demoStore,"Licence",pdf,key),saved);
    await assert.rejects(downloadFile(customer,"merchant",saved.id),isStatus(404));
    assert.equal(await (await downloadFile(admin,"merchant",saved.id)).text(),await pdf.text());
    const orderId = await place();
    await pack(orderId);
    await act(deliverer,{ kind:"delivery",orderId,next:"accepted" });
    await act(deliverer,{ kind:"delivery",orderId,next:"out_for_delivery" });
    await assert.rejects(attachFile(secondDriver,"proof",orderId,"Delivery photo",pdf,randomUUID()),isStatus(403));
    await attachFile(deliverer,"proof",orderId,"Delivery photo",pdf,randomUUID());
    assert.equal(await (await downloadFile(deliverer,"proof",orderId)).text(),await pdf.text());
    await act(deliverer,{ kind:"delivery",orderId,next:"delivered",note:"Attached signed receipt" });
    await assert.rejects(downloadFile(deliverer,"proof",orderId),isStatus(404));
    assert.equal(await (await downloadFile(support,"proof",orderId)).text(),await pdf.text());
  } finally {
    delete process.env.DEMO_UPLOAD_DIRECTORY;
    await rm(folder,{ recursive:true,force:true });
  }
});

test("signed payment capture and late cancelled capture update the financial ledger once",async () => {
  const first = await quote(secondCustomer);
  const { orderId } = await act<{ orderId:string }>(secondCustomer,first);
  await transaction(tx => tx.run("UPDATE payments SET gateway='razorpay',gateway_order_id='order_test_first' WHERE order_id=$1",[orderId]));
  const secret = "test-only-webhook-secret";
  process.env.RAZORPAY_WEBHOOK_SECRET = secret;
  const signed = (gatewayOrder:string,id:string,amount:number,eventId:string) => {
    const body = JSON.stringify({ event:"payment.captured",payload:{ payment:{ entity:{ id,order_id:gatewayOrder,status:"captured",amount,currency:"INR" }}}});
    return handleWebhook(body,createHmac("sha256",secret).update(body).digest("hex"),eventId);
  };
  await assert.rejects(signed("order_test_first","pay_test_first",first.total+101,"evt_amount"),isStatus(409));
  assert.equal((await orderView(orderId,secondCustomer))?.status,"payment_pending");
  await signed("order_test_first","pay_test_first",first.total,"evt_amount");
  assert.equal((await orderView(orderId,secondCustomer))?.status,"placed");
  assert.deepEqual(await signed("order_test_first","pay_test_first",first.total,"evt_amount"),{ duplicate:true });
  const late = await quote(secondCustomer);
  const lateOrder = await act<{ orderId:string }>(secondCustomer,late);
  await transaction(tx => tx.run("UPDATE payments SET gateway='razorpay',gateway_order_id='order_test_late' WHERE order_id=$1",[lateOrder.orderId]));
  await act(secondCustomer,{ kind:"order-state",orderId:lateOrder.orderId,next:"cancelled" });
  await signed("order_test_late","pay_test_late",late.total,"evt_late");
  await signed("order_test_late","pay_test_late",late.total,"evt_late_again");
  const cancelled = await orderView(lateOrder.orderId,secondCustomer);
  assert.equal(cancelled?.status,"cancelled");
  assert.equal(cancelled?.refunds?.length,1);
  assert.equal(cancelled?.refunds?.[0].amount_paise,late.total);
});

test("admin can create a store and catalog, and a retailer can list the product",async () => {
  const category = await act<{ id:string }>(admin,{ kind:"category-save",name:"Test staples",slug:"test-staples" });
  const product = await act<{ id:string }>(admin,{ kind:"product-save",categoryId:category.id,name:"Test whole grains",unit:"500 g",mrp:12200,barcode:"KC-PILOT-500" });
  const storefront = await act<{ id:string }>(admin,{ kind:"merchant-create",ownerEmail:"meera@example.test",name:"New Test Store",slug:"new-test-store",
    address:"Pilot test address",locality:"Koramangala",lat:12.9348,lon:77.6145 });
  await act(merchant,{ kind:"product-list",storeId:storefront.id,productId:product.id,quantity:30,price:11600,note:"Initial inventory" });
  assert.ok((await readWorkspace(merchant,storefront.id)).products.some(item => item.product_id === product.id && item.available === 30));
  assert.ok(!(await readWorkspace(null)).stores.some(store => store.id === storefront.id));
});

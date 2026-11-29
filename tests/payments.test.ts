import { strict as assert } from "node:assert";
import { createHmac, randomUUID } from "node:crypto";
import { test } from "node:test";
import { executeAction } from "../lib/actions";
import { transaction } from "../lib/db";
import { demoPeople, type Actor } from "../lib/domain";
import { AppError } from "../lib/errors";
import { handleWebhook, runJobs } from "../lib/payments";

process.env.DEMO_MODE = "1";
process.env.DEMO_DATABASE = ":memory:";
process.env.DEMO_CATALOG = "0";
process.env.PAYMENT_MODE = "razorpay";
delete process.env.DATABASE_URL;
delete process.env.DATABASE_MIGRATION_URL;
process.env.RAZORPAY_KEY_ID = "test_key";
process.env.RAZORPAY_KEY_SECRET = "test-signing-key-not-a-real-credential";
process.env.RAZORPAY_WEBHOOK_SECRET = "test-webhook-secret-not-a-real-credential";

const buyer: Actor = { ...demoPeople.customer,role:"customer" };
const store = "20000000-0000-4000-8000-000000000001";

async function reserve(gatewayRef?: string) {
  const fixture = await transaction(async tx => ({
    product:(await tx.one<{ id:string; selling_price_paise:number }>(`SELECT id,selling_price_paise
      FROM store_products WHERE store_id=$1 AND stock_quantity>reserved_quantity ORDER BY id LIMIT 1`,[store]))!,
    address:(await tx.one<{ id:string }>("SELECT id FROM customer_addresses WHERE user_id=$1 AND is_default",[buyer.id]))!,
    fee:(await tx.one<{ base_delivery_fee_paise:number }>("SELECT base_delivery_fee_paise FROM store_delivery_settings WHERE store_id=$1",[store]))!,
  }));
  await executeAction(buyer,{ kind:"cart",storeId:store,productId:fixture.product.id,quantity:1 },randomUUID());
  const checkout = await executeAction(buyer,{ kind:"checkout",storeId:store,addressId:fixture.address.id,
    items:[{ id:fixture.product.id,quantity:1,price:fixture.product.selling_price_paise }],
    total:fixture.product.selling_price_paise+fixture.fee.base_delivery_fee_paise },randomUUID()) as { orderId:string; total:number };
  await transaction(tx => tx.run("UPDATE payments SET gateway='razorpay',gateway_order_id=$2 WHERE order_id=$1",[checkout.orderId,gatewayRef ?? null]));
  return { ...checkout,productId:fixture.product.id };
}
function signedHook(event: string, key: string, entity: Record<string, unknown>, eventId = randomUUID()) {
  const body = Buffer.from(JSON.stringify({ event,payload:{ [key]:{ entity } } }));
  const signature = createHmac("sha256",process.env.RAZORPAY_WEBHOOK_SECRET!).update(body).digest("hex");
  return handleWebhook(body,signature,eventId);
}
function paymentEntity(id: string, orderRef: string, amount: number, status = "captured") {
  return { id,order_id:orderRef,amount,currency:"INR",status };
}
async function state(orderId: string) {
  return transaction(tx => tx.one<{ status:string; payment:string; inventory_settled:boolean; transaction_ref:string|null }>(
    `SELECT o.status,p.status AS payment,o.inventory_settled,p.gateway_transaction_id AS transaction_ref
      FROM orders o JOIN payments p ON p.order_id=o.id WHERE o.id=$1`,[orderId]));
}

test("a malformed provider confirmation cannot place an order and authorized attempts remain pending",async t => {
  const checkout = await reserve();
  const remoteOrder = "order_checkout_fixture";
  const payment = "pay_checkout_fixture";
  const signature = createHmac("sha256",process.env.RAZORPAY_KEY_SECRET!).update(`${remoteOrder}|${payment}`).digest("hex");
  let authorizedAmount = checkout.total+100;
  const route = t.mock.method(globalThis,"fetch",async (input: string | URL | Request, options?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === "/v1/orders" && !options?.method) {
      assert.equal(url.searchParams.get("receipt"),checkout.orderId);
      return Response.json({ items:[] });
    }
    if (url.pathname === "/v1/orders" && options?.method === "POST") {
      const body = JSON.parse(String(options.body));
      assert.equal(body.partial_payment,false);
      return Response.json({ id:remoteOrder,amount:body.amount,currency:body.currency,receipt:body.receipt });
    }
    assert.equal(url.pathname,`/v1/payments/${payment}`);
    return Response.json(paymentEntity(payment,remoteOrder,authorizedAmount,"authorized"));
  });
  const started = await executeAction(buyer,{ kind:"start-payment",orderId:checkout.orderId },randomUUID());
  assert.deepEqual(started,{ mode:"razorpay",key:"test_key",gatewayOrderId:remoteOrder,amount:checkout.total });
  const action = { kind:"confirm-payment" as const,orderId:checkout.orderId,values:{ gatewayOrder:remoteOrder,gatewayPayment:payment,signature } };
  await assert.rejects(executeAction(buyer,action,randomUUID()),
    (error:unknown) => error instanceof AppError && error.code === "GATEWAY_PAYMENT_MISMATCH");
  authorizedAmount = checkout.total;
  assert.deepEqual(await executeAction(buyer,action,randomUUID()),{ orderId:checkout.orderId,status:"payment_pending" });
  assert.equal((await state(checkout.orderId))?.status,"payment_pending");
  await assert.rejects(executeAction(buyer,{ kind:"start-payment",orderId:checkout.orderId },randomUUID()),
    (error:unknown) => error instanceof AppError && error.code === "PAYMENT_AUTHORIZED");
  await signedHook("payment.captured","payment",paymentEntity(payment,remoteOrder,checkout.total));
  assert.deepEqual(await executeAction(buyer,action,randomUUID()),{ orderId:checkout.orderId,status:"placed" });
  assert.equal(route.mock.callCount(),4);
});

test("duplicate capture and unlinked external refund become deduplicated operations incidents",async () => {
  const orderRef = "order_duplicate_fixture";
  const checkout = await reserve(orderRef);
  const payment = "pay_first_fixture";
  const failure = paymentEntity("pay_failed_fixture",orderRef,checkout.total,"failed");
  await signedHook("payment.failed","payment",{ ...failure,contact:"omit-this-value",email:"omit@example.test" });
  assert.equal((await state(checkout.orderId))?.payment,"pending");
  await signedHook("payment.captured","payment",paymentEntity(payment,orderRef,checkout.total));
  const duplicate = paymentEntity("pay_second_fixture",orderRef,checkout.total);
  await signedHook("payment.captured","payment",duplicate);
  await signedHook("payment.captured","payment",duplicate);
  const externalRefund = { id:"rfnd_external_fixture",payment_id:payment,amount:100,currency:"INR",status:"processed",notes:{ pii:"omit-this-value" } };
  await signedHook("refund.processed","refund",externalRefund);
  await signedHook("refund.processed","refund",externalRefund);
  assert.equal((await state(checkout.orderId))?.transaction_ref,payment);
  assert.equal((await state(checkout.orderId))?.payment,"captured");
  const incidents = await transaction(tx => tx.rows<{ kind:string }>(`SELECT kind FROM payment_reconciliation_incidents i
    JOIN payments p ON p.id=i.payment_id WHERE p.order_id=$1 ORDER BY kind`,[checkout.orderId]));
  assert.deepEqual(incidents.map(row => row.kind),["duplicate_capture","provider_refund_unlinked"]);
  const logs = await transaction(tx => tx.rows<{ payload:unknown }>(`SELECT payload FROM webhook_events
    WHERE payload->'payment'->>'order_id'=$1 OR payload->'refund'->>'payment_id'=$2`,[orderRef,payment]));
  assert.ok(!JSON.stringify(logs).includes("omit-this-value"));
  assert.ok(!JSON.stringify(logs).includes("omit@example.test"));
});

test("gateway outage releases expired stock and retries late-capture refund using one key",async t => {
  const orderRef = "order_expiry_fixture";
  const paymentRef = "pay_late_fixture";
  const checkout = await reserve(orderRef);
  const quantity = () => transaction(tx => tx.one<{ reserved_quantity:number }>(
    "SELECT reserved_quantity FROM store_products WHERE id=$1",[checkout.productId]));
  const reserved = (await quantity())!.reserved_quantity;
  await transaction(tx => tx.run("UPDATE orders SET reservation_expires_at=now()-interval '1 minute' WHERE id=$1",[checkout.orderId]));
  let shouldRefund = false;
  const observedKeys: string[] = [];
  t.mock.method(globalThis,"fetch",async (input: string | URL | Request, options?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === `/v1/orders/${orderRef}/payments`) throw new Error("simulated unavailable provider");
    assert.equal(url.pathname,`/v1/payments/${paymentRef}/refund`);
    assert.equal(options?.method,"POST");
    const key = new Headers(options.headers).get("X-Refund-Idempotency")!;
    observedKeys.push(key);
    const body = JSON.parse(String(options.body));
    assert.equal(body.amount,checkout.total);
    assert.equal(key,body.receipt);
    if (!shouldRefund) throw new Error("provider created a refund but the response was lost");
    return Response.json({ id:"rfnd_retries_fixture",payment_id:paymentRef,amount:body.amount,currency:"INR",status:"processed" });
  });
  const first = await runJobs(false);
  assert.equal(first.expired,1);
  assert.equal(first.failureCodes.GATEWAY_NETWORK_ERROR,1);
  assert.deepEqual(await state(checkout.orderId),{ status:"cancelled",payment:"failed",inventory_settled:true,transaction_ref:null });
  assert.equal((await quantity())?.reserved_quantity,reserved-1);

  await signedHook("payment.captured","payment",paymentEntity(paymentRef,orderRef,checkout.total));
  const failed = await runJobs(false);
  assert.equal(failed.failureCodes.GATEWAY_NETWORK_ERROR,1);
  assert.equal(observedKeys.length,1);
  await runJobs(false);
  assert.equal(observedKeys.length,1);
  await transaction(tx => tx.run("UPDATE refunds SET reconcile_at=now() WHERE id=$1",[observedKeys[0]]));
  shouldRefund = true;
  const recovered = await runJobs(false);
  assert.equal(recovered.refunds,1);
  assert.equal(observedKeys.length,2);
  assert.equal(observedKeys[1],observedKeys[0]);
  assert.equal((await state(checkout.orderId))?.payment,"refunded");
  const lateFailure = { id:"rfnd_retries_fixture",payment_id:paymentRef,amount:checkout.total,currency:"INR",status:"failed" };
  await signedHook("refund.failed","refund",lateFailure);
  assert.equal((await state(checkout.orderId))?.payment,"refunded");
});

test("a bad notification is recorded without blocking the next outbox entry",async () => {
  const orderId = randomUUID();
  const invalid = await transaction(async tx => {
    const row = await tx.one<{ id:string }>("INSERT INTO outbox(event_type,payload) VALUES('notify',$1) RETURNING id",[
      JSON.stringify({ userId:"invalid",title:"Bad notification",orderId }),
    ]);
    await tx.run("INSERT INTO outbox(event_type,payload) VALUES('notify',$1)",[
      JSON.stringify({ userId:buyer.id,title:"Valid notification",orderId }),
    ]);
    return row!;
  });
  const result = await runJobs(true);
  assert.equal(result.failureCodes.INVALID_NOTIFICATION,1);
  const recorded = await transaction(tx => tx.one<{ error:string; consumed:boolean }>(`SELECT last_error AS error,
    processed_at IS NOT NULL AS consumed FROM outbox WHERE id=$1`,[invalid.id]));
  assert.deepEqual(recorded,{ error:"INVALID_NOTIFICATION",consumed:true });
  await runJobs(true);
  const delivered = await transaction(tx => tx.rows("SELECT id FROM notifications WHERE payload->>'orderId'=$1",[orderId]));
  assert.equal(delivered.length,1);
});

test("overlapping scheduler calls leave a claimed refund with one worker",async t => {
  const orderRef = "order_parallel_fixture";
  const paymentRef = "pay_parallel_fixture";
  const checkout = await reserve(orderRef);
  await signedHook("payment.captured","payment",paymentEntity(paymentRef,orderRef,checkout.total));
  await executeAction(buyer,{ kind:"order-state",orderId:checkout.orderId,next:"cancelled" },randomUUID());

  const providerEntered = Promise.withResolvers<void>();
  const providerResponse = Promise.withResolvers<Response>();
  const remote = t.mock.method(globalThis,"fetch",async (input: string | URL | Request) => {
    assert.equal(new URL(String(input)).pathname,`/v1/payments/${paymentRef}/refund`);
    providerEntered.resolve();
    return providerResponse.promise;
  });
  const first = runJobs(false);
  try {
    await Promise.race([providerEntered.promise,first.then(() => { throw new Error("First worker did not reach the gateway"); })]);
    const second = await runJobs(false);
    assert.equal(second.refunds,0);
    assert.equal(second.errors,0);
  } finally {
    providerResponse.resolve(Response.json({ id:"rfnd_parallel_fixture",payment_id:paymentRef,
      amount:checkout.total,currency:"INR",status:"processed" }));
  }
  assert.equal((await first).refunds,1);
  assert.equal(remote.mock.callCount(),1);
  assert.equal((await state(checkout.orderId))?.payment,"refunded");
});

import { createHmac } from "node:crypto";
import { z } from "zod";
import { constantEqual } from "./auth";
import { paymentMode, requireEnv } from "./config";
import { transaction, type Sql } from "./db";
import { createRefund, orderEvent, settleInventory } from "./checkout";
import type { Actor } from "./domain";
import { AppError, invariant } from "./errors";

type Payment = {
  id: string; order_id: string; gateway: "razorpay" | "demo"; gateway_order_id: string | null;
  gateway_transaction_id: string | null; authorization_id: string | null;
  status: string; amount_paise: number; reconcile_attempts: number;
};
type Refund = {
  id: string; payment_id: string; amount_paise: number; status: string;
  gateway_refund_id: string | null; reconcile_attempts: number;
};
type Incident = "duplicate_capture" | "provider_refund_unlinked" | "provider_refund_failed";

const reference = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const paise = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const gatewayOrder = z.object({ id: reference, amount: paise, currency: z.string(), receipt: z.string().nullable() });
const gatewayPayment = z.object({
  id: reference, order_id: reference.nullable(), status: z.string(), amount: paise, currency: z.string(),
});
const gatewayRefund = z.object({
  id: reference, payment_id: reference, status: z.enum(["pending","processed","failed"]),
  amount: paise, currency: z.string(), notes: z.unknown().optional(), receipt:z.string().nullable().optional(),
});
const webhookEvent = z.object({ event: z.string().min(1).max(100), payload: z.record(z.string(),z.unknown()).optional() });
const notification = z.object({ userId:z.uuid(), title:z.string().min(1).max(200), orderId:z.uuid() });
type GatewayPayment = z.infer<typeof gatewayPayment>;
type GatewayRefund = z.infer<typeof gatewayRefund>;

const BATCH_SIZE = 12;
const JOB_CONCURRENCY = 4;
const CLAIM_SECONDS = 90;

async function razorpay<T>(path: string, schema: z.ZodType<T>, options: RequestInit = {}): Promise<T> {
  const credentials = Buffer.from(`${requireEnv("RAZORPAY_KEY_ID")}:${requireEnv("RAZORPAY_KEY_SECRET")}`).toString("base64");
  try {
    const response = await fetch(`https://api.razorpay.com/v1${path}`, {
      ...options, cache:"no-store", redirect:"error", signal:AbortSignal.timeout(7000),
      headers: { authorization:`Basic ${credentials}`, "content-type":"application/json", ...options.headers },
    });
    if (!response.ok) throw new AppError(502,"The payment service is temporarily unavailable.",`GATEWAY_HTTP_${response.status}`);
    const parsed = schema.safeParse(await response.json());
    invariant(parsed.success,502,"The payment service returned an unexpected response.","GATEWAY_RESPONSE_INVALID");
    return parsed.data;
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (error instanceof SyntaxError) throw new AppError(502,"The payment service returned an unexpected response.","GATEWAY_RESPONSE_INVALID");
    throw new AppError(502,"The payment service could not be reached. Your order is saved.","GATEWAY_NETWORK_ERROR");
  }
}

async function lockOrder(tx: Sql, id: string) {
  const order = await tx.one<{ id:string; status:string; customer_id:string; expired:boolean; followup_ended:boolean }>(
    `SELECT id,status,customer_id,reservation_expires_at<=clock_timestamp() AS expired,
      reservation_expires_at+interval '72 hours'<=clock_timestamp() AS followup_ended
      FROM orders WHERE id=$1 FOR UPDATE`,[id]);
  invariant(order,404,"Order not found.");
  return order;
}
function byOrder(tx: Sql, id: string) {
  return tx.one<Payment>("SELECT * FROM payments WHERE order_id=$1 FOR UPDATE",[id]);
}
function sign(secret: string, data: string | Uint8Array) {
  return createHmac("sha256",secret).update(data).digest("hex");
}
function incident(tx: Sql, payment: Payment, kind: Incident, providerReference: string, amount: number) {
  return tx.run(`INSERT INTO payment_reconciliation_incidents(payment_id,kind,provider_reference,amount_paise)
    VALUES($1,$2,$3,$4) ON CONFLICT(kind,provider_reference) DO NOTHING`,[payment.id,kind,providerReference,amount]);
}

export async function startPayment(tx: Sql, actor: Actor, orderId: string) {
  const order = await lockOrder(tx,orderId);
  invariant(actor.role === "customer" && order.customer_id === actor.id,403,"This order belongs to another customer.");
  invariant(order.status === "payment_pending" && !order.expired,409,"This order is no longer awaiting payment.");
  const payment = await byOrder(tx,orderId);
  invariant(payment,409,"This order has no payment record.");
  if (payment.gateway === "demo") return { mode:"demo" as const, amount:payment.amount_paise };
  invariant(paymentMode() === "razorpay",503,"Online payments are paused. No new payment was started.");
  invariant(!payment.authorization_id,409,"A payment is already authorized. Refresh the order for its next status.","PAYMENT_AUTHORIZED");
  let gatewayOrderId = payment.gateway_order_id;
  if (!gatewayOrderId) {
    const existing = await razorpay(`/orders?receipt=${encodeURIComponent(orderId)}&count=10`,z.object({ items:z.array(gatewayOrder) }));
    const matching = existing.items.filter(item => item.receipt === orderId);
    invariant(matching.length <= 1,502,"The payment service reported more than one checkout. Contact support.","GATEWAY_DUPLICATE_ORDER");
    const created = matching[0] ?? await razorpay("/orders",gatewayOrder,{
      method:"POST",body:JSON.stringify({ amount:payment.amount_paise,currency:"INR",receipt:orderId,partial_payment:false }),
    });
    invariant(created.amount === payment.amount_paise && created.currency === "INR" && created.receipt === orderId,
      502,"The payment service order did not match.","GATEWAY_ORDER_MISMATCH");
    gatewayOrderId = created.id;
    await tx.run("UPDATE payments SET gateway_order_id=$2,reconcile_at=now() WHERE id=$1",[payment.id,gatewayOrderId]);
  }
  return { mode:"razorpay" as const, key:requireEnv("RAZORPAY_KEY_ID"), gatewayOrderId, amount:payment.amount_paise };
}

function validatePayment(payment: Payment, gateway: GatewayPayment) {
  invariant(gateway.currency === "INR" && gateway.amount === payment.amount_paise &&
    (payment.gateway === "demo" || gateway.order_id === payment.gateway_order_id),
  409,"The payment does not match the order.","GATEWAY_PAYMENT_MISMATCH");
}

async function rememberAuthorization(tx: Sql, order: Awaited<ReturnType<typeof lockOrder>>, payment: Payment, gateway: GatewayPayment) {
  validatePayment(payment,gateway);
  if (order.status !== "payment_pending" || order.expired || payment.status !== "pending") return;
  await tx.run("UPDATE payments SET authorization_id=coalesce(authorization_id,$2) WHERE id=$1",[payment.id,gateway.id]);
}

async function capture(tx: Sql, order: Awaited<ReturnType<typeof lockOrder>>, payment: Payment, gateway: GatewayPayment) {
  validatePayment(payment,gateway);
  invariant(gateway.status === "captured",409,"The payment has not been captured.","GATEWAY_PAYMENT_NOT_CAPTURED");
  if (["captured","partially_refunded","refunded"].includes(payment.status)) {
    if (payment.gateway_transaction_id !== gateway.id) {
      await incident(tx,payment,"duplicate_capture",gateway.id,gateway.amount);
    }
    return { orderId:order.id, status:order.status };
  }
  await tx.run("UPDATE payments SET status='captured',gateway_transaction_id=$2,authorization_id=NULL,reconcile_at=NULL,reconcile_error=NULL WHERE id=$1",
    [payment.id,gateway.id]);
  if (order.status === "payment_pending") {
    if (!order.expired) {
      await tx.run("UPDATE orders SET status='placed' WHERE id=$1",[order.id]);
      await orderEvent(tx,order.id,null,"placed");
      return { orderId:order.id,status:"placed" };
    }
    await expireOrder(tx,order.id);
    await createRefund(tx,order.id,"remaining","Payment captured after the checkout reservation expired");
    return { orderId:order.id,status:"cancelled" };
  }
  if (["cancelled","rejected"].includes(order.status)) await createRefund(tx,order.id,"remaining","Payment captured after order closure");
  return { orderId:order.id,status:order.status };
}

async function expireOrder(tx: Sql, id: string) {
  await settleInventory(tx,id,false);
  await tx.run("UPDATE orders SET status='cancelled' WHERE id=$1",[id]);
  await tx.run(`UPDATE payments SET status='failed',authorization_id=NULL,reconcile_at=CASE WHEN gateway_order_id IS NULL THEN NULL ELSE reconcile_at END
    WHERE order_id=$1 AND status='pending'`,[id]);
  await orderEvent(tx,id,null,"cancelled","The payment reservation expired.");
}

export async function confirmPayment(tx: Sql, actor: Actor, orderId: string, values?: { gatewayOrder:string; gatewayPayment:string; signature:string }) {
  const order = await lockOrder(tx,orderId);
  invariant(actor.role === "customer" && order.customer_id === actor.id,403,"This order belongs to another customer.");
  const payment = await byOrder(tx,orderId);
  invariant(payment,409,"This order has no payment record.");
  if (payment.gateway === "demo") {
    invariant(order.status === "payment_pending" && !order.expired || payment.status === "captured",409,"This demo reservation has closed.");
    return capture(tx,order,payment,{ id:`demo_${order.id}`,order_id:order.id,status:"captured",amount:payment.amount_paise,currency:"INR" });
  }
  invariant(values && payment.gateway_order_id === values.gatewayOrder &&
    constantEqual(values.signature,sign(requireEnv("RAZORPAY_KEY_SECRET"),`${payment.gateway_order_id}|${values.gatewayPayment}`)),
  400,"The payment signature could not be verified.");
  if (payment.gateway_transaction_id === values.gatewayPayment &&
    ["captured","partially_refunded","refunded"].includes(payment.status)) return { orderId,status:order.status };

  const gateway = await razorpay(`/payments/${encodeURIComponent(values.gatewayPayment)}`,gatewayPayment);
  invariant(gateway.id === values.gatewayPayment,409,"The payment does not match the confirmation.","GATEWAY_PAYMENT_MISMATCH");
  if (gateway.status === "authorized") {
    await rememberAuthorization(tx,order,payment,gateway);
    return { orderId,status:order.status };
  }
  return capture(tx,order,payment,gateway);
}

const entity = z.object({ entity:z.unknown() });
const refundNotes = z.object({ kirana_refund_id:z.uuid() });
export async function handleWebhook(body: string | Uint8Array, signature: string, eventId: string) {
  invariant(constantEqual(signature,sign(requireEnv("RAZORPAY_WEBHOOK_SECRET"),body)),401,"Invalid webhook signature.");
  const parsed = webhookEvent.parse(JSON.parse(typeof body === "string" ? body : Buffer.from(body).toString("utf8")));
  const paymentEvent = ["payment.authorized","payment.captured","payment.failed"].includes(parsed.event)
    ? gatewayPayment.parse(entity.parse(parsed.payload?.payment).entity) : undefined;
  const refundEvent = ["refund.processed","refund.failed"].includes(parsed.event)
    ? gatewayRefund.parse(entity.parse(parsed.payload?.refund).entity) : undefined;
  if (paymentEvent) invariant(parsed.event === `payment.${paymentEvent.status}`,400,"Webhook payment status does not match.");
  if (refundEvent) invariant(parsed.event === `refund.${refundEvent.status}`,400,"Webhook refund status does not match.");
  const notes = refundNotes.safeParse(refundEvent?.notes);
  const receipt = z.uuid().safeParse(refundEvent?.receipt);
  const localRefundId = notes.success ? notes.data.kirana_refund_id : receipt.success ? receipt.data : null;

  return transaction(async tx => {
    // Retain only allowlisted financial fields. Provider payloads can contain personal data.
    const data = { event:parsed.event,payment:paymentEvent,
      refund:refundEvent && { id:refundEvent.id,payment_id:refundEvent.payment_id,status:refundEvent.status,
        amount:refundEvent.amount,currency:refundEvent.currency } };
    const inserted = await tx.one(`INSERT INTO webhook_events(source,event_id,payload) VALUES('razorpay',$1,$2)
      ON CONFLICT(source,event_id) DO NOTHING RETURNING id`,[eventId,JSON.stringify(data)]);
    if (!inserted) return { duplicate:true };

    if (paymentEvent?.order_id) {
      const found = await tx.one<Payment>("SELECT * FROM payments WHERE gateway='razorpay' AND gateway_order_id=$1",[paymentEvent.order_id]);
      if (found && paymentEvent.status !== "failed") {
        const order = await lockOrder(tx,found.order_id);
        const payment = (await byOrder(tx,order.id))!;
        if (paymentEvent.status === "authorized") await rememberAuthorization(tx,order,payment,paymentEvent);
        else await capture(tx,order,payment,paymentEvent);
      }
      if (found && paymentEvent.status === "failed") {
        // A failed attempt does not prevent the same order from succeeding on retry.
        await tx.run(`UPDATE payments SET reconcile_at=LEAST(reconcile_at,now()),
          authorization_id=CASE WHEN authorization_id=$2 THEN NULL ELSE authorization_id END WHERE id=$1
          AND status IN ('pending','failed') AND reconcile_at IS NOT NULL`,[found.id,paymentEvent.id]);
      }
    }
    if (refundEvent) {
      await applyRefundWebhook(tx,refundEvent,localRefundId);
    }
    return { duplicate:false };
  });
}

async function applyRefundWebhook(tx: Sql, result: GatewayRefund, localRefundId: string | null) {
  const payment = await tx.one<Payment>(`SELECT * FROM payments WHERE gateway='razorpay'
    AND gateway_transaction_id=$1 FOR UPDATE`,[result.payment_id]);
  if (!payment) return;
  const refund = await tx.one<Refund>(`SELECT * FROM refunds WHERE payment_id=$1
    AND (gateway_refund_id=$2 OR (id=$3::uuid AND gateway_refund_id IS NULL AND status IN ('queued','processing')))
    ORDER BY gateway_refund_id IS NULL FOR UPDATE`,[payment.id,result.id,localRefundId]);
  if (refund) await applyRefund(tx,payment,refund,result);
  else if (result.status === "processed") await incident(tx,payment,"provider_refund_unlinked",result.id,result.amount);
}

async function applyRefund(tx: Sql, payment: Payment, refund: Refund, result: GatewayRefund) {
  invariant(result.payment_id === payment.gateway_transaction_id && result.amount === refund.amount_paise && result.currency === "INR"
    && (!refund.gateway_refund_id || refund.gateway_refund_id === result.id),
  409,"The refund does not match the payment.","GATEWAY_REFUND_MISMATCH");
  if (refund.status === "processed" || (refund.status === "failed" && result.status !== "processed")) return;
  const status = result.status === "pending" ? "processing" : result.status;
  await tx.run(`UPDATE refunds SET status=$2,gateway_refund_id=$3,
    reconcile_at=CASE WHEN $2='processing' THEN now()+interval '1 minute' ELSE NULL END,
    reconcile_attempts=0,reconcile_error=NULL WHERE id=$1`,[refund.id,status,result.id]);
  if (status === "failed") await incident(tx,payment,"provider_refund_failed",result.id,result.amount);
  if (status !== "processed") return;

  await tx.run(`UPDATE payments p SET status=CASE WHEN completed.amount>=p.amount_paise THEN 'refunded'
    ELSE 'partially_refunded' END FROM
      (SELECT sum(amount_paise) AS amount FROM refunds WHERE payment_id=$1 AND status='processed') completed
    WHERE p.id=$1`,[payment.id]);
  await tx.run(`INSERT INTO outbox(event_type,payload)
    SELECT 'notify',jsonb_build_object('userId',customer_id,'title','Refund processed','orderId',id)
    FROM orders WHERE id=$1`,[payment.order_id]);
}

async function expireReservations() {
  const candidates = await transaction(tx => tx.rows<{ id:string }>(`SELECT o.id FROM orders o
    JOIN payments p ON p.order_id=o.id WHERE p.status='pending'
      AND (o.status='payment_pending' AND o.reservation_expires_at<=now() OR o.status IN ('cancelled','rejected'))
    ORDER BY o.reservation_expires_at,o.id LIMIT 50`));
  const counts = { expired:0,closed:0 };
  for (const candidate of candidates) {
    const change = await transaction(async tx => {
      const order = await tx.one<{ status:string; expired:boolean }>(`SELECT status,reservation_expires_at<=clock_timestamp() AS expired
        FROM orders WHERE id=$1 FOR UPDATE SKIP LOCKED`,[candidate.id]);
      if (order?.status === "payment_pending" && order.expired) {
        await expireOrder(tx,candidate.id);
        return "expired";
      }
      if (order && ["cancelled","rejected"].includes(order.status)) {
        const payment = await tx.one(`UPDATE payments SET status='failed',
          reconcile_at=CASE WHEN gateway_order_id IS NULL THEN NULL ELSE reconcile_at END
          WHERE order_id=$1 AND status='pending' RETURNING id`,[candidate.id]);
        if (payment) return "closed";
      }
      return null;
    });
    if (change) counts[change]++;
  }
  return counts;
}

function claimPayments() {
  return transaction(tx => tx.rows<Payment>(`WITH due AS (
    SELECT id FROM payments WHERE gateway='razorpay' AND gateway_order_id IS NOT NULL
      AND status IN ('pending','failed') AND reconcile_at<=now()
    ORDER BY reconcile_at,created_at,id LIMIT $1 FOR UPDATE SKIP LOCKED
  ) UPDATE payments p SET reconcile_at=now()+make_interval(secs=>$2::int),reconcile_attempts=p.reconcile_attempts+1
    FROM due WHERE p.id=due.id RETURNING p.*`,[BATCH_SIZE,CLAIM_SECONDS]));
}

function claimRefunds(demo: boolean) {
  return transaction(tx => tx.rows<Refund & { gateway_transaction_id:string }>(`WITH due AS (
    SELECT r.id,p.gateway_transaction_id FROM refunds r JOIN payments p ON p.id=r.payment_id
    WHERE r.status IN ('queued','processing') AND r.reconcile_at<=now()
      AND p.gateway=$3 AND p.gateway_transaction_id IS NOT NULL
    ORDER BY r.reconcile_at,r.created_at,r.id LIMIT $1 FOR UPDATE OF r SKIP LOCKED
  ) UPDATE refunds r SET reconcile_at=now()+make_interval(secs=>$2::int),reconcile_attempts=r.reconcile_attempts+1
    FROM due WHERE r.id=due.id RETURNING r.*,due.gateway_transaction_id`,[BATCH_SIZE,CLAIM_SECONDS,demo ? "demo" : "razorpay"]));
}

function safeFailure(error: unknown) {
  return error instanceof AppError && error.code ? error.code : "RECONCILE_FAILED";
}
async function retry(table:"payments"|"refunds", job:{ id:string; reconcile_attempts:number }, error:unknown) {
  const delay = Math.min(900,15 * 2 ** Math.min(job.reconcile_attempts,6));
  const code = safeFailure(error);
  await transaction(tx => tx.run(
    `UPDATE ${table} SET reconcile_at=now()+make_interval(secs=>$2::int),reconcile_error=$3
     WHERE id=$1 AND reconcile_attempts=$4 AND reconcile_at IS NOT NULL`,
    [job.id,delay,code,job.reconcile_attempts]));
  return code;
}

async function reconcilePayment(claim: Payment) {
  const result = await razorpay(`/orders/${encodeURIComponent(claim.gateway_order_id!)}/payments`,
    z.object({ items:z.array(gatewayPayment) }));
  return transaction(async tx => {
    const order = await lockOrder(tx,claim.order_id);
    const payment = (await byOrder(tx,order.id))!;
    invariant(result.items.every(item => item.order_id === payment.gateway_order_id),
      502,"The payment service returned an unrelated payment.","GATEWAY_PAYMENT_MISMATCH");
    const captured = result.items.filter(item => item.status === "captured");
    for (const paid of captured) {
      const current = (await byOrder(tx,order.id))!;
      await capture(tx,order,current,paid);
    }
    if (captured.length) return ["pending","failed"].includes(payment.status) ? 1 : 0;
    if (result.items.some(item => item.id === payment.authorization_id && item.status === "failed")) {
      await tx.run("UPDATE payments SET authorization_id=NULL WHERE id=$1",[payment.id]);
    }
    const authorized = result.items.find(item => item.status === "authorized");
    if (authorized) await rememberAuthorization(tx,order,payment,authorized);
    await tx.run(`UPDATE payments SET reconcile_at=CASE WHEN $2 THEN NULL ELSE now()+interval '1 minute' END,
      reconcile_attempts=0,reconcile_error=NULL WHERE id=$1 AND reconcile_attempts=$3 AND status IN ('pending','failed')`,
    [claim.id,order.followup_ended,claim.reconcile_attempts]);
    return 0;
  });
}

async function reconcileRefund(claim: Refund & { gateway_transaction_id:string }, demo: boolean) {
  const result = demo ? {
    id:`demo_rf_${claim.id}`, status:"processed" as const, amount:claim.amount_paise, currency:"INR", payment_id:claim.gateway_transaction_id,
  } : claim.gateway_refund_id
    ? await razorpay(`/refunds/${encodeURIComponent(claim.gateway_refund_id)}`,gatewayRefund)
    : await razorpay(`/payments/${encodeURIComponent(claim.gateway_transaction_id)}/refund`,gatewayRefund,{
      method:"POST",headers:{"X-Refund-Idempotency":claim.id},
      body:JSON.stringify({ amount:claim.amount_paise,speed:"normal",receipt:claim.id,notes:{ kirana_refund_id:claim.id } }),
    });
  return transaction(async tx => {
    const payment = await tx.one<Payment>("SELECT * FROM payments WHERE id=$1 FOR UPDATE",[claim.payment_id]);
    const refund = await tx.one<Refund>("SELECT * FROM refunds WHERE id=$1 FOR UPDATE",[claim.id]);
    if (!payment || !refund || !["queued","processing"].includes(refund.status)) return 0;
    await applyRefund(tx,payment,refund,result);
    return 1;
  });
}

async function dispatchNotifications() {
  return transaction(async tx => {
    const jobs = await tx.rows<{ id:string; payload:unknown }>(`SELECT id,payload FROM outbox WHERE event_type='notify'
      AND processed_at IS NULL AND available_at<=now() ORDER BY created_at,id LIMIT 100 FOR UPDATE SKIP LOCKED`);
    let sent = 0;
    for (const job of jobs) {
      const parsed = notification.safeParse(job.payload);
      const inserted = parsed.success && await tx.one(`INSERT INTO notifications (user_id,type,payload)
        SELECT id,'order',$2 FROM profiles WHERE id=$1 RETURNING id`,[parsed.data.userId,JSON.stringify(parsed.data)]);
      if (inserted) sent++;
      await tx.run(`UPDATE outbox SET processed_at=now(),attempts=attempts+1,last_error=$2 WHERE id=$1`,
        [job.id,inserted ? null : "INVALID_NOTIFICATION"]);
    }
    return { sent,deadLetters:jobs.length-sent };
  });
}

export async function runJobs(demo: boolean) {
  const rolled = { payments:0, expired:0, closed:0, refunds:0, notifications:0, errors:0, deadLetters:0,
    failureCodes:{} as Record<string,number> };
  const record = (code: string) => {
    rolled.errors++;
    rolled.failureCodes[code] = (rolled.failureCodes[code] ?? 0) + 1;
  };
  const expiry = await expireReservations();
  rolled.expired = expiry.expired;
  rolled.closed = expiry.closed;
  rolled.payments = rolled.expired+rolled.closed;

  const payments = demo ? [] : await claimPayments();
  const refunds = await claimRefunds(demo);
  const jobs = [
    ...payments.map(job => async () => {
      try { rolled.payments += await reconcilePayment(job); }
      catch (error) { record(await retry("payments",job,error)); }
    }),
    ...refunds.map(job => async () => {
      try { rolled.refunds += await reconcileRefund(job,demo); }
      catch (error) { record(await retry("refunds",job,error)); }
    }),
  ];
  // Claims commit before any gateway call and expire after a crashed worker.
  for (let next = 0; next < jobs.length; next += JOB_CONCURRENCY) {
    await Promise.all(jobs.slice(next,next+JOB_CONCURRENCY).map(job => job()));
  }
  const notifications = await dispatchNotifications();
  rolled.notifications = notifications.sent;
  rolled.deadLetters = notifications.deadLetters;
  for (let i = 0; i < notifications.deadLetters; i++) record("INVALID_NOTIFICATION");

  const backlog = await transaction(tx => tx.one<{ paymentDue:number; refundDue:number; incidents:number; deadLetters:number }>(`SELECT
    (SELECT count(*) FROM payments WHERE gateway='razorpay' AND gateway_order_id IS NOT NULL AND status IN ('pending','failed')
      AND reconcile_at<=now()) AS "paymentDue",
    (SELECT count(*) FROM refunds WHERE status IN ('queued','processing') AND reconcile_at<=now()) AS "refundDue",
    (SELECT count(*) FROM payment_reconciliation_incidents WHERE acknowledged_at IS NULL) AS incidents,
    (SELECT count(*) FROM outbox WHERE event_type='notify' AND last_error IS NOT NULL AND processed_at IS NOT NULL) AS "deadLetters"`));
  return { ...rolled,backlog };
}

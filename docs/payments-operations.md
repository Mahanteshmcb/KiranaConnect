# Payments and reconciliation

## Configure the provider

Use a dedicated Razorpay account/key pair for each environment. Keep the key secret, webhook signing secret, and reconciliation bearer secret in the server secret store. Use test credentials in staging and configure automatic capture for the permitted payment methods. A verified authorization keeps the order pending and blocks another payment session until capture or an observed failure clears it.

Register `POST /api/payments/webhook` for `payment.authorized`, `payment.captured`, `payment.failed`, `refund.processed`, and `refund.failed`. Verify that the deployed endpoint accepts valid signed events, rejects invalid signatures, and receives Razorpay retries. The endpoint authenticates the original request bytes and stores only the event ID and financial fields used for reconciliation.

Set a trusted scheduler to call `npm run ops:reconcile` every minute. The command calls `POST /api/ops/reconcile` at `APP_ORIGIN` using `CRON_SECRET`. Keep the scheduler target on HTTPS and record HTTP status, latency and the JSON summary. The usual schedule should finish within one minute. Allow at least 90 seconds for the route and keep the scheduler's external request timeout at or above the script's 85-second timeout.

- `expired` counts reservations released at their deadline. `closed` counts pending payment records closed after an order was already cancelled or rejected.
- `payments` counts those local state changes plus newly recorded captures in the reconciliation run.
- `refunds` counts refund submissions or result updates processed in the run. It includes a provider refund that is still processing.
- `notifications` counts in-app notifications written. `deadLetters` counts malformed outbox jobs marked for investigation in that run.
- `failureCodes` reports transient provider or processing errors. The endpoint returns HTTP 502 when the run recorded errors, even if other jobs succeeded.
- `backlog` contains currently due payment and refund jobs, unacknowledged payment incidents, and total dead letters.

One invocation claims up to 12 payment checks and 12 refund checks, with at most four in flight. A claim expires if the worker crashes. Provider errors back off up to 15 minutes. The worker releases expired stock independently of provider availability and checks closed Razorpay orders for up to 72 hours after reservation expiry. Authenticated capture webhooks remain eligible after the polling window. Late captures on released reservations queue a refund and leave the order closed.

Refund jobs reuse the local refund ID as Razorpay's idempotency key and receipt. Before retrying a permanent provider failure manually, confirm the payment, refund ID, amount and current status in Razorpay and the local ledger. Application cancellations and accepted refund requests reserve the amount against the captured payment.

## Investigate discrepancies

Alert on any new unacknowledged incident or dead letter, on repeated non-2xx scheduler runs, and on sustained due backlog. Investigate elapsed payment and refund states against the expected provider SLAs. Use a read-only operator session for investigation.

```sql
SELECT i.kind, i.provider_reference, i.amount_paise, p.order_id, i.created_at
FROM payment_reconciliation_incidents i
JOIN payments p ON p.id = i.payment_id
WHERE i.acknowledged_at IS NULL
ORDER BY i.created_at;

SELECT id, status, reconcile_error, reconcile_attempts, reconcile_at
FROM refunds
WHERE status IN ('queued', 'processing')
ORDER BY created_at
LIMIT 100;
```

| Incident | Operator action |
| --- | --- |
| `duplicate_capture` | Confirm both captures in Razorpay, protect the legitimate order and arrange a refund of the extra capture under the finance team's documented approvals. |
| `provider_refund_unlinked` | Confirm whether support or finance issued a manual refund in Razorpay. Reconcile the amount and order in the accounting ledger, and attach the case reference to the incident review. |
| `provider_refund_failed` | Confirm the provider's failure and remaining refundable amount, review the incident, then arrange a replacement refund through the approved workflow. |

Only an authorized finance operator should acknowledge reviewed incidents in the database. Record the case reference and resolution in the operations ticket or external incident system. The local payment ledger remains unchanged for an extra unmatched capture or an unlinked external refund until finance reviews it.

## Staging gates

1. Verify a normal capture, a rejected payment attempt followed by a successful retry, and a delayed or duplicate webhook.
2. Expire a test reservation, verify the stock release, then simulate or receive a late capture. Verify the order stays cancelled and a single refund appears in both ledgers.
3. Run partial and full refund tests. Interrupt the response to a test refund submission, resume the same job, and confirm the provider sees one refund for its idempotency key.
4. Stop the scheduler, accumulate due work, restart it, and check backlog recovery plus missing or delayed alerts.
5. Verify credentials, webhook endpoint, capture mode and refund workflows in the deployed Razorpay test environment before enabling live checkout.

The local payment suite mocks Razorpay HTTP responses and verifies the persisted outcomes. Configure and run the staging gates against Razorpay test mode before production activation.

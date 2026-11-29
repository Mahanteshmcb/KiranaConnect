# KiranaConnect website completion plan

This plan covers the website, the installable mobile app, and the five operating roles. The [production release plan](production-readiness.md) covers staging configuration, operating approvals, and rollout gates.

## Release scope

| Priority | Workflow | Acceptance criteria |
| --- | --- | --- |
| 1 | Shopping and checkout | Customers can return to a specific store’s basket after a reload, switch between their baskets, and quote delivery separately for each store and address. The latest inventory, price, and fees are validated before payment. |
| 2 | Repeat orders and tracking | A delivered order can refill its store’s basket using current products and available quantities. Existing items stay in the basket. The customer sees shortages and checks out separately. Notifications and order history lead to the relevant order. |
| 3 | Store fulfillment | Retailers can see actionable orders ahead of history, filter the queue, and view store-scoped order and delivered-sales totals. Inventory, photos, barcode, category submissions, and staff controls stay under their existing permissions. |
| 4 | Delivery, support, and administration | Verify assignment, barcode pickup, proof access, failure escalation, refunds, merchant approval, catalog moderation, and audit in a single isolated run. Verify that support can see the details of open cases linked to older orders. |
| 5 | Website and mobile release | Build from a clean checkout, verify the licensed catalog, run the application and HTTP suites, and package the source with the mobile and deployment guides. |

## v0.5.0 completion notes

- Each store’s basket has a direct link. The basket page lists active stores where the customer has items. Checkout uses the selected basket’s store and the saved address chosen on that page.
- Buy again copies fulfilled lines from a delivered order into that store’s basket, up to current availability. It preserves existing quantities, reports shortfalls and shows current prices for review before checkout.
- The retailer queue offers active, new, fulfillment and history views. The owner’s delivered merchandise subtotal covers orders placed in the last 30 days and excludes fees and refunds. Support loads the order details for open cases ahead of recent unrelated orders.
- The release carries the existing Android and iPhone website installation flow and the licensed catalog snapshot with 12,147 product records. No database migration is required for an installation already on v0.4.0.

## From a verified build to a live pilot

1. **Provision HTTPS staging.** Connect separate PostgreSQL/PostGIS, Supabase Auth and Storage, and Razorpay test accounts. Apply migrations and catalog import. Record the release version, backup target, scheduled reconciliation endpoint, and who receives operational alerts.
2. **Exercise the full workflow with pilot staff.** Test registration and recovery, merchant onboarding, seller pricing and stock, customer checkout, fulfillment, customer support, and a refund. Reconcile captured payments and refunds against Razorpay. Run phone installation, location, camera, and offline recovery tests on Android and iPhone.
3. **Verify operational recovery.** Restore a backup into a separate database, confirm access to private files, simulate an interrupted payment, and run checkout contention against staging. Document recovery results and decide who can pause a store or stop checkout.
4. **Launch a small merchant cohort.** Publish only approved stores and listed products within the agreed service area. Confirm business policies, required approvals and support coverage before taking live payments. Expand after stock, delivery and refund accuracy are stable.

## After the pilot

Prioritize supplier feeds with confirmed redistribution rights, POS connectors for pilot merchants, consent-based order messages, and tax invoices using the operating entity’s approved rules. Evaluate Play Store and App Store distribution after real-device installation and checkout are stable. Add a new service area after the first cohort demonstrates reliable stock, delivery and support coverage.

# KiranaConnect production release plan

Use this plan to move the application from its seeded local demo into a controlled merchant pilot. Treat each gate as a release decision and retain its evidence with the release version.

## Release evidence for v0.4.0

- The production build, type checks and 31 application tests passed. The new checks cover icon dimensions, the worker's offline response and cache exclusions, storefront filters and exact-store product lookups.
- The five-role HTTP smoke test also checked the web app manifest, service-worker headers, customer routes, invalid price ranges and a direct order link.
- Chrome ran the customer flow from search and stock filter through the product page, delivery quote and simulated checkout. Reloading the direct tracking page reopened the order. At a 466 px page width, the mobile navigation showed Orders as the active tab and linked to Account and the installation guide.
- Run the [hosted device release checks](mobile-app.md) on physical phones over HTTPS to confirm installation prompts, offline relaunch, camera access, geolocation and payment returns.

## Release evidence for v0.3.0

- The production build, type checks, 29 application tests, three configuration checks and dependency audit passed. The catalog checksum still verifies against all 12,147 records.
- The HTTP smoke test exercised all five roles and a complete order from nearby store selection and address pricing through delivery. It verified that a retailer can submit a missing product with a proposed category and photo, an admin can approve it, and a retailer can publish it and change or restore its store photo. An incomplete barcode count blocked pickup, and the correct count advanced the task.
- In Chrome, the map rendered its tiles and store markers. Choosing a different store changed the basket quote and displayed distance and handling charges. The barcode photo test decoded a Code 128 fixture. A retailer submission and admin approval created a category that was visible to shoppers.
- Use an HTTPS staging deployment to validate camera and geolocation permissions on participating handsets, physical scanners, hosted PostGIS pricing, private image storage and live provider flows.

## Release evidence for v0.2.0

- The production Next.js build, type checks, 27 application tests and three preflight tests passed. The application tests use isolated embedded PostgreSQL fixtures.
- PostgreSQL 16 with PostGIS applied all nine release migrations. Repeating migrations and the catalog import preserved existing data. The import added 12,147 products on its first run and zero on its second.
- The restricted application login passed permission checks and served the hosted-mode readiness endpoint. A database contention run placed 49 of 50 and 199 of 200 orders, rejecting exactly one excess checkout each time. These results measure the tested database fixture. Hosted traffic limits and latency still need a staging load test.
- The HTTP smoke test exercised all five roles, private proof upload and retrieval, support and refund handling, the licensed catalog export, and independent listings for the same item at two stores.
- In Chrome, a retailer entered demo stock and prices for two sourced products, published both at one store, and a customer found one by barcode and placed a demo order.

The remaining launch evidence requires accounts and an approved staging environment. Record live provider tests, backup restoration, merchant acceptance and applicable regulatory approvals before production sign-off.

## 1. Product catalog and merchant control

| Work | Acceptance evidence | Owner |
| --- | --- | --- |
| Import the pinned India-market open catalog. Keep source IDs, links and licences with each imported record. | The downloadable manifest verifies against the source snapshot. A clean import produces the expected row count and repeating it leaves existing edits and archived records intact. | Catalog operator |
| Confirm the sourcing policy before adding feeds. | Each feed has explicit redistribution rights, a pinned source revision, deduplication rules and a policy for derivative exports. Restricted commercial marketplace records and images require a separate licence. | Catalog operator and legal adviser |
| Separate the global reference catalog from each store’s assortment. | A newly imported record appears in management search. Customer search returns it after a specific store lists it with an operator-supplied price and stock. Removing it from one store leaves other stores’ listings intact. | Engineering and merchant lead |
| Test catalogue and listing lifecycle. | Admin and retailer roles follow the expected restrictions for search, bulk listing, create, edit, pause, archive and restore. Orders placed earlier retain their original line-item snapshots. Stale versions surface a conflict rather than replacing another operator’s changes. | Engineering and QA |
| Verify retail data in the first merchant cohort. | Merchants reconcile traded package sizes, allergens, barcodes, stock and prices against the products on their shelves. Leave an unknown MRP blank until the package or a reliable supplier record confirms it. | Merchant lead |

The bundled catalog is a starting inventory of **reference records**. It supplies product names, brands, barcodes, units where known, categories and provenance. Each retailer is responsible for confirming retail attributes and supplying actual inventory for its own store. See [catalog sourcing](catalog-sources.md).

## 2. Isolated staging

1. Create separate staging and production hosting, PostgreSQL/Supabase, Auth, Storage and Razorpay environments. Point staging at Razorpay test mode. Configure an HTTPS app origin and secret storage for each environment.
2. Provision a privileged database migration connection and a separate least-privilege application login. Enable PostGIS and private storage. Run the release migrations, catalog import and staging preflight. Archive the migration list, image digest, catalog checksum and sanitized check results.
3. Configure Supabase SMTP and the expected confirmation and recovery redirects. Enrol real test accounts for all five roles. Require AAL2 for admin and support. Verify invitation or role provisioning, address privacy, cross-store isolation, code recovery, role removal and session expiry.
4. Configure the gateway webhook, outbox/reconciliation scheduler, reverse-proxy limits, backups and service alerts. Verify `/api/health` and `/api/ready` from the same network path used by the deployment.
5. Seed staging with two or more independent stores and realistic but synthetic customers, addresses and delivery assignments.

[Runtimes, commands and operational procedures](operations.md)

## 3. Staging sign-off

| Gate | Required evidence |
| --- | --- |
| Checkout | Nearby map selection and ordering by distance, saved-address fee breakdown, in-stock, sold-out, stale price, minimum order, reservation expiry, duplicate submission and concurrent checkout. |
| Payment | Razorpay test payment captured, declined, delayed, duplicated and received after cancellation or reservation expiry. Confirm payment and refund states against the provider dashboard and reconcile pending items. |
| Fulfillment | Retailer accepts or rejects, fulfils a substitution, packs, assigns a driver and hands off delivery. Verify phone and handheld barcode pickup against the expected quantities. Confirm a failed attempt reaches support and staff reserve handling follows the approved policy. |
| Authorisation | Cross-store inventory writes and cross-customer order or file reads are denied. Privileged users need verified MFA. Role removals take effect. |
| Store operations | An admin creates and verifies a store. A retailer submits a missing product and category, manages a multi-photo store gallery, restores catalog photos, updates stock, and publishes verified charges and availability. |
| Accessibility and browser support | The shopper and management paths work by keyboard and at phone and desktop widths. Confirm contrast, focus order, readable errors, screen-reader labels and real-device payment redirects. |
| Installed mobile app | Android Chrome and iPhone Safari add KiranaConnect to the Home Screen from staging. Verify standalone launch, mobile routes, a tracking link, camera, location, accurate payment completion and offline recovery. |
| Recovery and operations | Restore a backup into an isolated target. Verify return to service, catalog and inventory integrity, private files, audit data and payment reconciliation. Record observed recovery time and data loss. |
| Load | Run the database contention fixture and a staging HTTP load test with representative stores, catalog searches, real hosting and connection pooling. Record latency percentiles, timeouts and resource headroom. |

Hold the release when a duplicated charge, cross-tenant exposure, inventory oversell, unsupported refund, inaccessible critical path, failed restore or unexplained ledger discrepancy is observed. Document the fix and rerun the failing gate before advancing.

## 4. Business and compliance approval

- Identify the actual operating entity, merchant agreement, delivery service area, support hours, return and refund policy, responsibility for fulfillment, and ownership of product data.
- Confirm jurisdiction-specific product, merchant, food, tax and payment obligations with the appropriate advisers. Resolve the applicable GST, invoicing, FSSAI, consumer disclosures, payment settlement and product-sale rules before accepting money.
- Review DPDP notices, lawful processing, retention and deletion, data-access requests, storage regions, customer and driver location, and third-party processors. Record the approved policy and support escalation procedure.
- Confirm open-catalog share-alike handling for public use of an adapted database. Preserve the public source snapshot and provide the licensed data or alterations required for subsequent public derivatives. Keep private merchant and customer information out of public exports.
- Set up incident contacts and issue ownership. Decide who can halt orders, pause a store, process refunds, restore a backup or approve an emergency release.

These approvals depend on the operating entity, service area and providers. Record the responsible person’s approval alongside the staging evidence.

## 5. Controlled release

| Sequence | Action and exit criteria |
| --- | --- |
| 1. Prepare | Select the release digest. Verify migration compatibility, preflight, backups, warmup, scheduler and credentials. Load only reviewed reference data. |
| 2. Onboard | Approve a small merchant cohort, verify locations and store hours, and list only the products the merchant can fulfill. Confirm support and delivery coverage. |
| 3. Validate | Run a closed pilot with a controlled order count. Verify a complete payment-to-delivery and a refund against the provider ledger. |
| 4. Monitor | Review checkout errors, p95 latency, database connections, pending payments, oldest outbox item, refund incidents, stock discrepancies and fulfillment time. Review any discrepancies before increasing traffic. |
| 5. Expand | Increase stores and traffic in small increments after a stable pilot. Repeat load and support-capacity checks whenever the operating footprint changes. |

### Initial monitoring thresholds

Use these as staging targets and tune them against observed baseline traffic before production.

- Investigate when the oldest due reconciliation job or transactional outbox item is more than five minutes late.
- Review unmatched payments, open reconciliation incidents and missed scheduled jobs as priority events.
- Treat confirmed overselling, a duplicate charge, leaked private data or a failed restore as a release-blocking incident.
- Keep enough free database connections for a release check, payment reconciliation and operator recovery when customer traffic increases.
- Record inventory correction rate, failed delivery reasons and refund time per merchant during the pilot.

## Follow-on dependencies

Transactional messaging outside the app requires providers, customer preferences and consent, templates, delivery receipts and retry policies. POS vendors need an integration contract and merchant access. The store inventory workflow provides versioned, audited adjustments while those integrations are designed. Native apps, multi-city dispatch, automated tax invoices and additional catalog sources require separate operational or business decisions.

# KiranaConnect

KiranaConnect is a Next.js grocery marketplace for neighbourhood kiranas. Customers shop a specific store’s assortment. Retailers manage listings, stock, pricing and fulfillment. Delivery, support and administrators use the same order ledger.

## Run the local pilot

Use Node.js 22 or newer.

```sh
npm ci
npm run dev
```

Open http://localhost:3000. The local pilot starts with two active Koramangala stores, distinct sample assortments, and an address. Green Basket focuses on fresh produce and daily staples; Sri Balaji adds snacks, beverages and home-care products. The global catalog also loads the bundled India-market reference data automatically on first start. No signup or payment keys are needed. When running a local production build, set `DEMO_MODE=1` explicitly before starting it.

1. Add groceries to the basket and select **Place demo order**. Demo checkout does not charge money.
2. Open **Demo · Customer** and choose **Retailer**. Accept the order, mark it packed and assign it to Arjun Patil.
3. Switch to **Delivery**. Accept the assignment, confirm pickup and record the delivery. A failed attempt creates a support ticket.
4. Switch back to **Customer** to see the status history and notifications, leave a review or open a support ticket.
5. Use **Support** to resolve an issue or request a refund. Use **Platform admin** to review merchants and escalated refunds, manage the catalog and inspect audit activity.

The demo uses embedded PostgreSQL and persists state under `.demo/`. To start a separate clean demo, launch with `DEMO_DATABASE=.demo/another-pilot`. Demo store hours are always open so the workflow can be tried at any time. Set `DEMO_CATALOG=0` only when you need a fast fixture with the sample listings and no open reference catalog.

## Install KiranaConnect on a phone

Open the HTTPS website and choose **Install app**. Android Chrome can offer the install prompt. On iPhone or iPad, open the site in Safari and use **Share → Add to Home Screen**. The home-screen icon opens KiranaConnect in its own window with mobile tabs for Home, Browse, Orders, Basket and Account. See the [mobile app guide](docs/mobile-app.md) for local verification and the device release checklist.

## What's implemented

| Area | Pilot behavior |
| --- | --- |
| Customer | Search and filter listings, manage delivery addresses, reopen and switch between store baskets, follow links from notifications, buy again from delivered orders, review a delivery and open a support request. |
| Retailer | Active order queue, store-scoped performance totals, bulk assortment selection, audited listing and inventory changes, packing and substitutions, delivery assignment, staff permissions, operating hours and verification files. |
| Delivery | Assigned-only access, pickup, delivery, failure reporting and optional proof upload. Customer snapshots are visible to the assigned worker while the task is active. |
| Support | Order-linked tickets, failed delivery review, stock disposition, refund amounts and escalation above a configurable threshold. |
| Admin | Merchant verification, global product and category CRUD, store assortment management, payment incident review, refund decisions and audit history. |
| Commerce | Transactional cart and stock checks, paise-based totals, price reconfirmation, expiring stock reservations, address and price snapshots, idempotent mutations and audited inventory changes. |
| Payments | Demo payments and refunds, Razorpay Orders and Checkout integration, authorised-payment handling, signed webhooks, duplicate-capture detection and retryable payment/refund reconciliation. |
| Data | Versioned migrations, database constraints, row-level storefront and operator reads, a dedicated server writer role, verified hosted PostGIS and a transactional outbox for in-app notifications. |

The pilot supports replacements at the same or lower price. For partial fulfillment, it releases unavailable items, updates the order total and queues the refund difference. A failed delivery retains stock reservations until support decides how to handle the items.

## Nearby stores, product photos and scanner workflows

See [store discovery and scanning](docs/store-discovery-and-scanning.md) for the full customer, retailer, admin and delivery workflow. The map lists stores that deliver to the selected point. Customers can compare delivery charges, browse all active categories and check out using an exact saved-address quote. Retailers can submit missing products and categories, manage listing photos and scan codes to find stock. Delivery workers verify the picked quantities before leaving the store.

## Manage products and store assortments

- As **Platform admin**, open **Catalog** to search, create, edit, archive or restore global products and categories. Use **Store listings** to select a specific store and manage its assortment.
- As a **Retailer** with inventory permission, open **Inventory** for the store. Search or filter the global catalog, select products individually or in bulk, and enter the store selling price and on-hand stock. Use the same view to edit prices, adjust stock, change availability, archive or restore listings.
- A global record describes the product. A store listing describes a retailer’s price, quantity and availability. Only published listings from active stores appear to shoppers. Archive actions preserve order history and reservations. Restored store listings start hidden until explicitly published.
- The bundled source snapshot carries a licence, source record and checksum. Imported reference records start without a seller price, on-hand stock, confirmed MRP or product image. Review package units and other retail details before publishing a listing. Add authorized photos in the catalog or store listing **Photo** editor; galleries support up to eight images with swipeable customer views.

```sh
npm run catalog:validate
npm run db:migrate
npm run catalog:import
```

The last two commands are for a configured PostgreSQL environment. The import is repeatable and preserves operator edits and archived records. See [catalog sources and licence](docs/catalog-sources.md).

## Verify

```sh
npm run typecheck
npm test
npm run build
```

The integration checks run against isolated embedded databases. With an isolated demo server running, use `SMOKE_ORIGIN=http://localhost:3000 npm run test:http` to walk checkout, delivery, proof upload and download, support refund and admin audit through the actual HTTP routes. This smoke test creates sample records.

The GitHub Actions workflow also tests schema migrations and concurrent stock reservation against PostgreSQL with PostGIS. Run the contention benchmark against a disposable database named `kc_load*`.

```sh
DATABASE_URL=postgresql://.../kc_load npm run db:migrate
DATABASE_URL=postgresql://.../kc_load npm run test:load -- 50
DATABASE_URL=postgresql://.../kc_load npm run test:load -- 200
```

The benchmark launches independent checkouts for one shared stock item, with one fewer unit than sessions. It checks that exactly one checkout fails with a stock conflict and that reservations never exceed on-hand stock. It measures the commerce service and database transaction, excluding browser, payment gateway and network traffic to a public host.

On the local PostgreSQL 16 and PostGIS 3.5 test instance, the 50-session run completed 49 reservations and the 200-session run completed 199. Each rejected the single excess checkout. The measured p95 values on v0.2.0 were 573 ms and 2,430 ms respectively. Both runs used the restricted application login.

## Recover after losing the local folder

The private GitHub repository contains the application source, migrations, and `.env.example`. The real `.env.local` is intentionally ignored by Git. Deleting the local folder will not delete the GitHub repository, hosted Netlify site, Supabase project, or hosted database. It will delete any credentials that existed only in that local file.

Keep local-only credentials and MFA recovery codes in an approved password manager or encrypted vault, not in GitHub, email, screenshots, or this repository. Netlify environment variables remain in the site's settings, but secret values may be masked; if a value was not backed up, rotate it at its provider and update Netlify rather than trying to recover it from source.

To restore a development copy:

```sh
git clone https://github.com/Mahanteshmcb/KiranaConnect.git
cd KiranaConnect
npm ci
```

On Windows PowerShell, create a local sample environment with `Copy-Item .env.example .env.local`; on macOS/Linux, use `cp .env.example .env.local`. Keep demo mode enabled for local demo use. Add only the local values needed for development from the password manager. Re-authenticate the CLIs with `npx netlify login` and `npx supabase login`, then relink the site/project if needed. If a database password or API secret was lost, rotate it in Supabase or its provider and update the corresponding Netlify environment variable. Never commit the recreated `.env.local`.

## Prepare staging and production

Use the [website completion plan](docs/website-completion-plan.md) for release acceptance criteria and the sequence for staging and pilot launch.

Use [the production release plan](docs/production-readiness.md) for implementation coverage, rollout sequencing and required sign-offs. The [operations runbook](docs/operations.md) covers the application database login, release image, migrations, preflight, health, monitoring, restore and rollback. Set up [Supabase Auth](docs/authentication.md) and [Razorpay operations](docs/payments-operations.md) before testing hosted orders.

For Firebase deployment, follow the [Firebase App Hosting guide](docs/firebase-app-hosting.md). It covers the required Firebase/Supabase projects, runtime secrets, staging rollout, and routing the requested `kiranaconnect.web.app` address to the server-rendered app.

Set `KIRANA_ENVIRONMENT=staging`, `DEMO_MODE=0` and an HTTPS `APP_ORIGIN` for hosted staging. Configure `DATABASE_URL` with the application login, `DATABASE_MIGRATION_URL` with the migration owner, and the environment-specific Supabase, storage, Razorpay, authentication encryption and scheduler secrets. Use independent projects and secrets for production.

### Provision an operator

Use a trusted provisioning session linked to the correct Supabase project. Use the Auth user's UUID and choose `admin`, `support`, `retailer` or `delivery`.

```sql
INSERT INTO profiles (id, full_name) VALUES ('<auth-user-uuid>', '<full name>')
ON CONFLICT (id) DO NOTHING;
INSERT INTO user_roles (user_id, role_name) VALUES ('<auth-user-uuid>', '<role>')
ON CONFLICT (user_id, role_name) DO NOTHING;
```

The administrator creates an inactive store for its retailer account. The owner uploads a verification document, the administrator approves the review, and the retailer lists items from the global catalog. The initial pilot cohort and service zone should use real merchant agreements and verified shop coordinates.

## What remains before a real pilot

- Configure and verify the hosted Supabase project, SMTP and MFA enrollment, private bucket, Razorpay test and live accounts, scheduler, logs, alerting, encrypted backups and point-in-time recovery.
- Decide the real service zone, merchant partners, support refund limits and fulfillment procedures. Run staged orders with those merchants and measure checkout errors, fulfillment time, inventory corrections and support cases.
- Complete the Indian GST, FSSAI, DPDP, payments and other formal reviews identified in the blueprint. Tax calculation, invoice issuance and regulatory sign-off are outside the implemented pilot.
- External SMS, email and push delivery, automated POS vendor integration, native apps and advanced analytics remain follow-on work. The pilot includes in-app notifications and audited, version-checked stock adjustments.
- Set operational policies for retention, account recovery, accessibility review, abuse and rate limiting, and periodic access review before public launch.

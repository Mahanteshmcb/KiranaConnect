# KiranaConnect operations

## Environments and ownership

Run staging and production as separate Supabase projects with separate database users, backups, Auth settings, Storage buckets, app secrets and webhook endpoints. Use Razorpay test keys for staging and live keys for production. Keep the migration credential in a release job and the restricted application credential in the web service. Use a platform secret manager and inject values at runtime. Treat the source ZIP as code and keep credentials, database dumps and proof files outside it.

For a hosted environment, prepare these values before bringing up the app.

| Configuration | Scope and validation |
| --- | --- |
| `KIRANA_ENVIRONMENT` | Set to `staging` or `production`. The container entrypoint uses this value to enforce the payment key mode. |
| `DEMO_MODE` | Set to `0` in hosted services. Local sample checkout uses its own embedded database. |
| `APP_ORIGIN` | Canonical HTTPS origin without a path or query. Set the same origin in Supabase Auth Site URL. |
| `DATABASE_URL` | Connection string for the dedicated app login. Use the transaction pooler for serverless functions, `sslmode=verify-full`, and `sslrootcert=certs/supabase-prod-ca-2021.crt`. Bundle the public CA file in each function artifact. |
| `DATABASE_MIGRATION_URL` | Release/import job only. Use the migration owner and a direct or session-mode PostgreSQL endpoint with `sslmode=verify-full` and the trusted CA in `sslrootcert`. The migration script uses a session advisory lock. |
| `AUTH_SESSION_KEY` | Separate 32-byte random key per environment, encoded as unpadded base64url. Changing it invalidates existing sealed sessions. Use `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"` to generate it. |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | HTTPS project origin and public/publishable or legacy anon key for this project. Configure email delivery and confirmation. |
| `SUPABASE_STORAGE_KEY`, `SUPABASE_PRIVATE_BUCKET` | Server-only key with permissions for the private merchant evidence, product photo and delivery proof bucket. Apply the size and MIME limits below. |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Matched test or live key pair for the selected environment. |
| `RAZORPAY_WEBHOOK_SECRET`, `CRON_SECRET` | Distinct generated secrets, at least 32 characters each. Give the scheduler only its own token. |
| `SUPPORT_REFUND_THRESHOLD_PAISE` | Optional, defaults to 50,000 paise. Agree and document the threshold with the operations team. |
| `DB_POOL_MAX` | Optional, size for app instances and the hosted project connection limit. Leave capacity for release jobs and recovery sessions. |

Set the Auth confirmation and recovery email templates to the app callback at `{{ .SiteURL }}/api/session/verify?type=signup&token_hash={{ .TokenHash }}` and `{{ .SiteURL }}/api/session/verify?type=recovery&token_hash={{ .TokenHash }}`. Configure allowed redirect origins, sender domain, email rate limits and TOTP enrollment for support/admin roles. Complete a staging email-confirmation and password-reset cycle with a new user and regular and privileged session checks.

Create the private Supabase Storage bucket with a 4 MB object limit and PDF, PNG, JPEG and WebP MIME types. Verify that object URLs without authentication fail, that uploads by the intended roles work, and that a second retailer or the wrong driver cannot download them.

## Set up the database

Provision a PostgreSQL 16+ database with PostGIS available. The migration owner needs permission to create the application tables, dedicated roles and PostGIS extension, or the provider can enable PostGIS beforehand. For hosted operator verification it also needs access to read the verified identity metadata in `auth.users`. Confirm a recoverable backup or point-in-time recovery before running migrations. Set `KIRANA_ENVIRONMENT` to the target environment and use the owner connection. Migration 024 applies to staging only. The runner verifies the stored SHA-256 checksums of existing release migrations before applying pending files and recognizes the historical Windows and Linux line endings. Use a new numbered SQL file for changes to an applied migration.

```sh
node --env-file-if-exists=.env.local scripts/migrate.mjs
node scripts/catalog-import.mjs --dry-run
node --env-file-if-exists=.env.local scripts/catalog-import.mjs
```

Run the catalog import with the database owner credential in the release job. Review the source manifest and scope before a new dataset import. The import populates global product metadata. Merchants set their local stock, selling price and listing status before shoppers can order those products. See [Catalog sources](catalog-sources.md).

Create a separate login using the database provider's secret-aware provisioning flow after migration 015 has installed the grants. Associate it with a generated password in the provider and secret manager. On another database in the same PostgreSQL cluster, reuse the existing group roles after applying the migrations in that database, but create separate login credentials for each environment.

```sql
CREATE ROLE kirana_web LOGIN INHERIT NOBYPASSRLS NOCREATEDB NOCREATEROLE;
GRANT kirana_service TO kirana_web WITH INHERIT TRUE, SET FALSE;
GRANT kirana_runtime TO kirana_web WITH INHERIT FALSE, SET TRUE;
```

Set the database user's password through the provider, or use `\password kirana_web` from an interactive `psql` session. Grant database CONNECT explicitly if the provider has revoked the default. Configure `DATABASE_URL` with this login. The request database session switches to `kirana_runtime` for scoped reads. Service transactions enforce their role and store access in application logic and use an explicit set of table grants. The app can register customer permissions, while operator privileges are assigned separately by the migration owner. Audit entries and order history are append-only for application users.

Run the preflight from a release runner using the application connection and app environment. By default it validates configuration, confirms actual TLS, checks PostGIS and application-role restrictions, verifies migration checksums, and exercises the scoped database role. `--config-only` works without making network requests. `--providers` adds read-only Auth settings, private Storage bucket and Razorpay API connectivity checks. Those checks need staging or live credentials and successful provider responses. Exercise delivery, auth and payments separately in the staging smoke test.

```sh
node --env-file-if-exists=.env.local scripts/production-preflight.mjs
node --env-file-if-exists=.env.local scripts/production-preflight.mjs --providers
```

## Build and roll out

For Netlify staging, the Next build output is isolated in `.netlify/next` so a local `next dev` process can keep using `.next`. The Netlify build command checks that the checkout is free of local environment files and `CREDENTIALS.md`. The Next.js adapter includes local environment files in its server function when present. Configure runtime secrets in Netlify and verify the generated function contains the bundled CA and no local environment files before deploying.

Set the exact staging and production origins in their respective Functions scopes. Run preflight from a release runner with the configured secrets injected. Netlify's write-only settings are masked when read from the CLI outside its hosted environment.

The current staging URL has been approved for public preview, but it is not ready for live customer orders. Do not use real customer data or live payments until SMTP, payment credentials and webhooks, merchant listings, and role-based acceptance tests are complete. This workspace's `netlify.toml` also uses an absolute `build.base` override because no Git repository is configured and the Netlify CLI otherwise resolves the site root to the parent folder. Replace it with the repository root before moving the workspace or enabling Git-based builds.

1. Run the CI workflow on the intended source revision. It checks the TypeScript build, package advisories, transaction/integration tests, the catalog import, repeated migrations under the owner role, database privileges, and 50 and 200 concurrent checkouts through the restricted application login. It builds the release container and runs demo HTTP workflows from that image.
2. Build a versioned container using `docker build --tag kiranaconnect:<revision> .`. Record the source revision and compare the image ID or registry digest at each promotion. Store the artifact from the passing build in the team's private registry. The image starts as an unprivileged user and validates its hosted configuration before serving.
3. Take or verify a recoverable database backup. Apply migrations and the selected catalog release to staging, run preflight with staging credentials, then deploy the versioned image. Gate traffic on readiness before retesting commerce.
4. Run staging user acceptance tests with real test accounts, a configured test merchant and Razorpay test payments. Cover signup and recovery, customer, retailer, delivery, support and admin roles, allow/deny cases across two stores, local prices and stock, failed payment expiry, successful capture, duplicate webhook, cancellation, delivery evidence, substitution, partial refund, and failed-delivery dispute. Keep provider IDs and sanitized evidence in the release record.
5. Complete the launch gates below. Before deploying to production, record the previous image digest and active scheduler configuration. Test production preflight after migrations with production environment variables. Promote the same tested image digest behind HTTPS. Review readiness and logs after rollout and limit the first cohort to the agreed stores and service area.

For reverse proxy or platform routing, expose the app on port 3000 and keep the data connections private. Terminate HTTPS at ingress and ensure incoming host matches `APP_ORIGIN`. Allow requests up to 4.3 MB for the proof upload endpoint. Use the deployment's release-job mechanism for migrations. Starting another app replica must never start a migration or catalog import.

| Endpoint | Operational use |
| --- | --- |
| `GET /api/health` | Existing app/database check used by the smoke suite. |
| `GET /api/ready` | Route traffic only on HTTP 200. Returns 503 when required hosted migrations, PostGIS or the request-scoped role are unavailable. Has no provider calls or diagnostic payload. |
| `POST /api/payments/webhook` | Configure from Razorpay for the environment. Test a captured payment and refund result from the provider before launch. |
| `POST /api/ops/reconcile` | Protected scheduler endpoint. Trigger using `node --env-file-if-exists=.env.local scripts/reconcile.mjs` with the app origin and scheduler secret. |

Configure reconciliation with a one-minute trigger, an execution timeout appropriate for bounded batches, and monitoring for failed runs or growing backlog. Avoid redundant scheduling by using a single job definition. Review payment in-flight and incident handling in the payments operations guide before configuring live callbacks.

## Monitor and recover

Collect app, ingress, database and scheduler logs in access-controlled monitoring. Redact credentials, tokens, addresses and proof URLs in all pipelines. Record error rates and request latency by endpoint, readiness failures, connection-pool saturation, slow SQL, old stock holds, provider webhook retry rates, pending payments and refunds, unresolved reconciliation incidents, and notification outbox age. Start with alerts for repeated readiness failure, growing retry/backlog, blocked shipping flows, and any inventory or payment mismatch. Set quantitative limits, retention and paging ownership from the first staging load run and business risk. Review locally measured checkout contention separately from real network and payment latency.

Enable encrypted database backups and point-in-time recovery. Keep a backup and recovery policy for protected Storage objects as well as database references. Verify that backups restore to an isolated project and restore representative objects using approved access. Check that inventory holds, payment and refund remote identifiers, order events and notification backlogs match before reopening writes. Record the actual restore time and observed recovery point. Schedule a repeatable restore drill and inspect retention and deletion behavior for personal data.

If the app regression can be rolled back safely, remove the failing instances from traffic and redeploy the last verified compatible image. Keep additive migrations and application data in place. Check readiness, catalog visibility, backlogged checkout, and reconciliation after rollback. If schema or data recovery is needed, stop writes and scheduled side effects before restoring to a separate database first. Freeze payment changes until an operator compares restored rows with Razorpay and confirms the reconciliation point. Restore or reverse changes from a reviewed recovery plan and record deductions or payouts already executed externally. For a credential incident, revoke at the source, rotate the affected application/worker configuration, and validate each environment independently.

## Launch evidence

| Gate | Evidence to record before serving real customers |
| --- | --- |
| Release | Passing CI run, immutable image digest, verified migrations and catalog import checksum, staging acceptance record, and known previous deploy or recovery image. |
| Provider integration | Verified Supabase Auth and private Storage, Razorpay test capture/refunds and signature validation, live credentials issued, and scheduler monitoring enabled. |
| Access and security | Operator role and store permission review, support/admin TOTP, cross-tenant tests, HTTPS, secret rotation and backup access restricted to named operators. |
| Merchant and delivery | Merchant permissions and terms, catalog availability and verified prices, store hours and radius, delivery staffing, customer escalation route and published refund procedures. |
| Data recovery and reliability | Successful restore drill, verified observability and alerts, measured load at the planned cohort size, on-call owner and incident response runbook. |
| Legal and payments | Review GST/invoicing, FSSAI obligations, privacy and retention, consumer cancellation/refund disclosures, and the payment provider agreements applicable to the pilot. |

The repository and CI cover a substantial part of the release work. Record hosted and policy gate evidence after those environments and operators are configured.

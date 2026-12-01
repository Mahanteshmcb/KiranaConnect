# KiranaConnect Production Plan

## Scope and guardrails

- Work against `https://kiranaconnect-784-demo.netlify.app` only while developing and validating.
- Keep `https://kiranaconnect-784.netlify.app` as a rollback until the replacement is production-ready. Do not delete it during development.
- The desired final hostname is `https://kiranaconnect.netlify.app`. Netlify rejected assigning this name previously; confirm it is available before the final cutover.
- The current demo deployment returns `demo: true` and `paymentMode: "demo"`. It is not a production Supabase-backed deployment yet.
- Never store passwords, recovery codes, API keys, or database URLs in this repository, SQL migrations, screenshots, logs, or chat. `CREDENTIALS.md` may track role/account IDs and onboarding status only, and remains Git-ignored.
- Complete one milestone at a time. Do not start the next milestone until its acceptance checks pass.

## Baseline

- [x] TypeScript check passes locally.
- [x] All 42 current tests pass locally.
- [x] Demo site's `/api/health` and `/api/ready` respond successfully.
- [x] Concurrent identical workspace reads are coalesced in the client.
- [x] Run and record a clean production build from the current worktree.
- [ ] Review pending repository changes before creating a commit or pushing to GitHub.

## Milestone 1: Home imagery and carousel

- [x] Add at least four distinct, locally hosted grocery/storefront images with documented usage rights; do not use the supplied screenshot as an image asset.
- [x] Use responsive image sizes and modern formats; prioritize only the first slide and lazy-load the rest.
- [x] Keep the existing previous/next, direct selection, pause, swipe, keyboard, and reduced-motion behavior.
- [x] Make imagery visibly legible behind the text overlay on mobile and desktop; keep text contrast accessible.
- [x] Verify every slide image loads, the controls select all slides, and the layout has no overflow at phone and desktop widths.

Image credits for the new assets: [Shelley Pauls, fresh market vegetables](https://unsplash.com/photos/fresh-vegetables-on-market-stall-Zaiuy5dKeCk) and [Zoshua Colah, Indian spice shelves](https://unsplash.com/photos/jars-of-spices-and-seasonings-neatly-arranged-on-shelves-aIcw-jdp53s), used under the Unsplash License.

## Milestone 2: API request audit

- Initial local demo browser measurement: one `/api/workspace` request on a fresh home load; carousel slide selection issued no API requests. This does not cover other routes, roles, or hosted runtime behavior.
- [ ] Build an endpoint inventory by route, screen, role, and trigger, including workspace, catalog, quotes, account, orders, and operations.
- [ ] Measure browser network requests for initial load and representative navigation; distinguish intentional polling, retries, pagination, and writes from duplicate reads.
- [ ] Ensure identical concurrent reads are deduplicated and cancelled requests do not update stale UI.
- [ ] Keep writes idempotent and prevent duplicate submissions; do not cache private or user-scoped responses across accounts.
- [ ] Add focused tests for any request-count behavior that is changed.
- [ ] Acceptance: each user action issues at most one equivalent in-flight read; intentional polling and user-initiated refresh are documented.

## Milestone 3: Loading and responsiveness

- [ ] Measure initial route and workspace/API latency on the selected Netlify site before tuning.
- [ ] Identify slow server queries from measurements; add or adjust indexes only with query-plan evidence.
- [ ] Keep useful skeletons and errors, avoid blocking unrelated sections, and preserve offline behavior.
- [ ] Optimize image payloads, JavaScript, and catalog data without weakening authorization or freshness.
- [ ] Acceptance: record before/after timings and test desktop/mobile flows without layout shifts or stalled loading states.

## Milestone 4: Supabase production foundation

- [ ] Provision a separate production Supabase project; do not promote the demo database or staging project as production by relabeling it.
- [ ] Configure production-only Netlify variables: `KIRANA_ENVIRONMENT=production`, `DEMO_MODE=0`, canonical `APP_ORIGIN`, verified-TLS `DATABASE_URL`, and required Supabase Auth/Storage, session, and payment settings.
- [ ] Use the restricted application database user at runtime and a separate migration owner for release migrations.
- [ ] Apply reviewed numbered migrations with a backup/restore plan; verify every recorded checksum and PostGIS requirement.
- [ ] Configure Supabase Auth redirects, email delivery, recovery templates, and private Storage policies.
- [ ] Verify `/api/health`, `/api/ready`, Supabase Auth connectivity, and private bucket connectivity without printing secret values.
- [ ] Acceptance: production preflight passes; no runtime TLS errors; database and storage access follow least privilege.

## Milestone 5: Role journeys

- [ ] Customer: register, confirm email, sign in/out, recover/change password, manage addresses, browse, checkout, order tracking, and support.
- [ ] Shop owner: admin assignment to a confirmed account, store selection/settings, catalog/inventory, order fulfillment, and delivery assignment.
- [ ] Delivery: owner assignment to a confirmed account, assigned-order visibility, pickup checks, status updates, and proof upload.
- [ ] Admin/support: designated setup, verified MFA, merchant/store onboarding, account-role assignment, audit trail, queue/refund workflows, and authorization boundaries.
- [ ] Confirm role selection is guidance only; server-side assignments remain authoritative. Never expose or issue shared passwords.
- [ ] Acceptance: test each journey with real staging accounts and verify cross-role/store/customer access is denied.

## Milestone 6: Product quality and accessibility

- [ ] Review every role view on narrow and wide screens, keyboard navigation, focus, contrast, labels, and screen-reader status updates.
- [ ] Verify payment, email confirmation, recovery, uploads, and offline behavior in staging with test providers.
- [ ] Add tests only for changed behavior and keep all existing regression tests passing.
- [ ] Acceptance: no critical accessibility, authorization, privacy, payment, or mobile-flow defects remain.

## Milestone 7: Release and hostname cutover

- [ ] Review the final diff and push only an explicitly reviewed commit to GitHub; keep secrets and local-only files out of the commit.
- [ ] Deploy a protected Netlify draft for the selected site and run build, health, readiness, API, and end-to-end role checks there.
- [ ] Confirm the `kiranaconnect.netlify.app` hostname can be assigned. If unavailable, stop and choose/claim an available hostname rather than deleting a working site.
- [ ] Promote only after production preflight and draft acceptance checks pass.
- [ ] Keep the previous site as rollback through the agreed observation period; remove it only after the new production URL is verified and rollback is no longer needed.
- [ ] Acceptance: new URL serves the intended production build, Supabase-backed API calls succeed, and rollback instructions are recorded.

## Working rule

For each unchecked item: make the smallest change, run its focused check immediately, update this plan, then move to the next item. Stop and record a blocker instead of weakening security or silently changing production configuration.
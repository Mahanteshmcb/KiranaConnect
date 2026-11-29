# Supabase + Netlify hosting playbook

This is a reusable workflow for web apps that use Netlify for hosting and Supabase for Postgres, Auth, and Storage. Prefer Git-based deploys: they keep builds tied to reviewed source and avoid local machine paths or missing server functions.

## 1. Prepare the app and repository

1. Confirm the app has a production build, tests, and a health/readiness check. Separate local, staging, and production data and credentials.
2. Keep `.env.local` for local work and commit only an `.env.example` containing variable names and empty placeholders. Never paste credentials into source, docs, chat, shell history, or a Git remote URL.
3. Before the first commit, review `git status --short` and verify ignore rules with `git check-ignore -v .env.local .netlify/`. Confirm `.env*` files other than the example, private keys, `node_modules`, `.next`, and `.netlify` are ignored. If a secret was ever committed, rotate it; deleting it in a later commit does not remove it from Git history.
4. If the project is not already in Git, initialize it, review the files, and push to a private GitHub repository using VS Code or Git Credential Manager. Do not put a personal access token in the remote URL.

## 2. Create and secure Supabase

1. Create separate Supabase projects for staging and production in the dashboard. Select the region near the app's users and record each project ref.
2. Pin the CLIs in the project for repeatable use. Add the Supabase JavaScript client only if app code needs it. Authenticate interactively; do not save an access token in this file or pass it as a command argument:

   ```sh
   npm install --save-dev netlify-cli supabase
   npm install @supabase/supabase-js
   npx supabase login
   npx supabase init
   npx supabase link --project-ref <STAGING_PROJECT_REF>
   ```

   Run `supabase init` only for a new project that does not already have Supabase CLI configuration.
3. Put schema changes in reviewed, ordered migrations. Preview remote changes, then apply them to staging:

   ```sh
   npx supabase db push --dry-run --remote
   npx supabase db push --remote
   ```

   Verify the app against staging before linking the production project and applying the same migrations there. Take a recoverable backup before production schema changes. Never use a local reset command against a production project.
4. Enable Row Level Security on every table reachable by client credentials. Add and test policies for each role and tenant/store boundary; an anon/publishable key is not a substitute for RLS.
5. Configure Auth site URL and allowed redirect URLs for the production domain and the intended preview domains. Configure SMTP before relying on signup, verification, or password reset email. Set Storage bucket privacy and object policies deliberately.
6. Use a publishable/anon key in a browser only with correct RLS. Keep secret/service-role keys, database passwords, payment secrets, and signing keys server-only. A service-role key bypasses RLS and must never use a `NEXT_PUBLIC_` variable.

## 3. Connect Netlify to Git

1. In Netlify, create/import a site from the GitHub repository. Select the production branch and add deploy previews for pull requests.
2. Set the base directory relative to the repository root: leave it empty for a single-app repository; use a relative subfolder for a monorepo. Do not put a developer's absolute Windows or home-directory path in `netlify.toml`.
3. Set the build command to the app's production build, normally `npm run build`. For Next.js, let Netlify's Next.js runtime handle server rendering and functions; do not publish only a static folder or override the functions directory without a specific reason. For a static Vite app, the publish folder is normally `dist`.
4. If Next.js is not detected, add the Netlify Next.js adapter as a development dependency and configure its plugin according to the current Netlify documentation. Keep the adapter version pinned by the lockfile.
5. Add environment variables in Netlify site settings, separately for production and deploy previews. Use server-only scope for secrets. Names prefixed with `NEXT_PUBLIC_` are delivered to browsers and are public.
6. Do not deploy while root `.env`, `.env.production`, `.env.local`, or `.env.production.local` files are present. Some Next.js adapters copy them into the server function. Use Netlify environment settings for hosted builds.

For a standard single-app site, keep `netlify.toml` minimal:

```toml
[build]
command = "npm run build"
```

Only add `base`, `publish`, redirects, or a custom functions directory when the framework or repository layout requires them. Keep paths relative to the Git repository/app base and verify them in the build log.

## 4. Deploy and verify

1. Run checks locally:

   ```sh
   npm ci
   npm run typecheck
   npm test
   npm run build
   ```

   Skip commands a project does not define; add equivalent checks before hosting.
2. Push a branch and inspect its Netlify deploy preview. Confirm the build log shows the expected server/function bundle for SSR apps, not just static files. Open the unique deploy URL before promoting.
3. Smoke-test the actual hosted site: homepage, deep links, API/health routes, auth redirects, database reads/writes, uploads, and role-based access. Test a user in one tenant/store cannot read or change another tenant's data.
4. Check Netlify function logs and Supabase logs after the smoke test. Confirm required hosted migrations are applied and readiness checks pass.
5. Promote the reviewed commit through the production branch only after staging passes. Keep a rollback path and verify the production URL again after the deploy.

Netlify CLI can be used for diagnostics or a draft deploy (`npx netlify login`, `npx netlify link`, `npx netlify status`, then `npx netlify deploy`). Prefer Git-connected builds for repeatability. A direct `npx netlify deploy --prod` is a release action; verify the deploy preview first.

## 5. Free-tier and launch checks

Free plans and quotas change. Before choosing a free tier, check current Netlify and Supabase limits for builds, functions, bandwidth, database size, storage, email, backups, inactivity pauses, and support. Add usage alerts where available; do not assume a free tier is suitable for live traffic or recovery requirements.

Do not launch customer payments until test and live credentials, webhook signature verification, idempotency, refunds, and failure handling have been tested. Also complete Auth email delivery, database access-policy tests, backups, monitoring, and a realistic user-acceptance run.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Next.js URL is 404 but static assets load | Check the deploy log for the Next.js server function and its catch-all route. Verify Netlify's base points at the app/repository root and that the Next runtime is active. |
| Local build works but hosted page is missing | Compare the deploy preview, build command, base directory, and publish directory. Do not upload `.next` as a static-only site when routes need SSR. |
| API returns 500 after deploy | Check function logs and runtime-scoped environment variables. Rebuild after changing variables. Never print secret values while debugging. |
| Supabase returns 401 or permission errors | Check the project URL/key, Auth settings, and RLS policies using the same user role as the failing request. Do not work around RLS by exposing a service-role key. |
| Login or email links return to the wrong host | Correct the Supabase Site URL and allow-list for the deployed domain and exact preview origin. |
| CLI deploy includes no functions | Confirm the repository root and build output are correct, rebuild with the Netlify Next.js runtime, and inspect the generated function manifest. Do not manually point publish at a generated ZIP. |

## KiranaConnect-specific notes

- This repository's SQL is under `database/` and is applied by `npm run db:migrate`. It does not currently use `supabase/config.toml` and Supabase CLI migrations; do not run the generic `supabase db push` commands above against this app.
- The current Netlify configuration has a local absolute `build.base` workaround because this workspace is not a Git repository. Do not copy that path into another project. Once this repo is connected to Git, configure a repository-relative base and verify a draft deploy contains the Next.js server function.
- The current public URL is a staging preview, not approval for live customer data or payments. Complete the launch checks above first.
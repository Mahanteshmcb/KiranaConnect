# Firebase App Hosting deployment

KiranaConnect is a server-rendered Next.js application. Use **Firebase App Hosting**, not a static-only Firebase Hosting upload. App Hosting runs the Next.js server; PostgreSQL, authentication and private file storage remain separate managed services (the current production design uses Supabase).

## What is needed first

- A Firebase project with billing upgraded to Blaze. App Hosting is pay-as-you-go.
- A separate Supabase project for each environment, with Postgres/PostGIS, Auth and the private storage bucket configured. Keep staging and production isolated.
- A Firebase CLI login with project-owner permissions for the first App Hosting source deployment. Source deployment with the CLI does not require a GitHub repository; it requires Firebase CLI 14.4.0 or later.
- Razorpay test credentials for staging and live credentials only after release approval.

No Firebase or Supabase project is configured in this workspace, so a live deployment cannot be started yet. Do not put credentials in the repository or chat.

## App Hosting setup

1. Create a Firebase project and choose a region close to the pilot customers. Create separate staging and production projects.
2. In Firebase Console, enable the Blaze plan and create an App Hosting backend for the project. This Next.js app is at the workspace root. Alternatively, initialize App Hosting with the Firebase CLI for a local-source deployment.
3. Keep `apphosting.yaml` at the project root. It sets production mode and references runtime secrets by name. Create the referenced secrets (`DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_STORAGE_KEY`, `AUTH_SESSION_KEY`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, and `CRON_SECRET`) in Secret Manager before the first rollout. Use staging credentials and Razorpay test mode in staging. Set the staging backend's **Environment name** to `staging` so it uses `apphosting.staging.yaml`; set its `APP_ORIGIN` to the actual HTTPS staging URL in that backend's environment settings.
4. Configure `DATABASE_URL` with the restricted application database login, not the migration owner. Run schema migrations and catalog imports as a separate trusted release step. The migration connection is deliberately not exposed to the running web app.
5. Configure the Supabase private bucket and its policies before uploading files. Use independent Auth, database, storage and payment credentials for each environment.
6. Deploy staging first. Check App Hosting build logs and `/api/health` and `/api/ready`; run the complete staging acceptance, payment, authorization and recovery checks in [production readiness](production-readiness.md) before production.

App Hosting's generated address ends in `.hosted.app`. `kiranaconnect.web.app` is a Firebase Hosting domain, not the generated App Hosting address. To keep the requested URL, create/claim the Firebase Hosting site with that site ID in the same Firebase project, then configure a Hosting rewrite for all paths to the App Hosting Cloud Run service. Use the actual service ID and region shown after the App Hosting backend is created; do not guess these values. The Firebase Hosting rewrite supports a Cloud Run target, for example:

```json
{
  "hosting": {
    "site": "kiranaconnect",
    "rewrites": [
      {
        "source": "**",
        "run": {
          "serviceId": "REPLACE_WITH_APP_HOSTING_SERVICE_ID",
          "region": "REPLACE_WITH_BACKEND_REGION"
        }
      }
    ]
  }
}
```

Replace both placeholders before deploying Hosting, and confirm the site ID is available in the Firebase project. If it is unavailable, choose an available Firebase Hosting site ID or launch first at the App Hosting `.hosted.app` address. The `APP_ORIGIN` in `apphosting.yaml` must exactly match the public HTTPS address customers use. Validate sign-in, session cookies, payment return URLs and webhook delivery through that address after routing is active.

## Compatibility and operational checks

- The project currently declares Node.js 22+ and Next.js 16. Firebase documents Node.js 22+ support, but its currently designated active Next.js support schedule ends at 15.2.x; newer releases may be preview/best-effort. Verify the App Hosting adapter build in a staging backend before launch. If it fails, align Next.js to a Firebase-supported release before proceeding.
- Set up a separate backend and secret set for staging. Never point a staging deployment at production data or live payment credentials.
- Keep Cloud Secret Manager values out of build-time/client-side variables. The template exposes application secrets at runtime only.
- App Hosting deployments do not apply database migrations automatically. Back up the target database, review and apply migrations explicitly, then run preflight and smoke tests.
- Enable billing alerts and monitor App Hosting, Cloud Run, Secret Manager and database costs. App Hosting is not a free production hosting guarantee.

References: [App Hosting setup](https://firebase.google.com/docs/app-hosting/get-started), [local-source deployments](https://firebase.google.com/docs/app-hosting/alt-deploy), [secrets and environment variables](https://firebase.google.com/docs/app-hosting/configure), and [Hosting rewrites to Cloud Run](https://firebase.google.com/docs/hosting/full-config#rewrite-cloud-run-container).

# Hosted authentication

KiranaConnect authenticates email and password through Supabase Auth. Verified account identities are linked to local profiles and roles. Use separate Supabase projects and secrets for staging and production.

## Configure Supabase

1. Set the Supabase Auth Site URL to the exact HTTPS application origin from `APP_ORIGIN`. Configure the same origin per environment and add `<origin>/api/session/verify` to the approved redirect URLs.
2. Enable email confirmation and configure the Supabase password minimum to 12 characters or longer. Set up and verify SMTP delivery from the intended domain. Confirm that both email templates preserve the token hash and use the correct intent.
3. Set `SUPABASE_URL` and `SUPABASE_ANON_KEY` from that project. The application needs the publishable or legacy anon key for sign-in and refresh. Keep the PostgREST service-role key out of the authentication configuration.
4. Generate and install `AUTH_SESSION_KEY` with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`. Store the output in the deployment secret manager. All instances for one environment must use the same key. Use separate keys in staging and production.

Use a confirmation link in the **Confirm signup** template.

```html
<a href="{{ .SiteURL }}/api/session/verify?type=signup&token_hash={{ .TokenHash }}">Confirm email</a>
```

Use a recovery link in the **Reset password** template.

```html
<a href="{{ .SiteURL }}/api/session/verify?type=recovery&token_hash={{ .TokenHash }}">Reset password</a>
```

The link endpoint stores a short-lived encrypted flow cookie and redirects to a clean same-site URL. A form submission consumes the link. The recovery request and confirmation resend screens return the same acknowledgement for existing and unknown addresses. Leave Supabase's authentication rate limits enabled and configure application ingress limits on `POST /api/session` before public traffic.

## Sessions and roles

The hosted cookie contains an opaque random identifier. The database stores its hash and an authenticated, encrypted provider credential pair. Session refresh is serialized by row locks to keep simultaneous app requests from using the same provider refresh token. Local application requests check database roles on each session lookup. The app rechecks provider credentials within 15 minutes, or sooner if the access token expires first. Hosted customer sessions expire after seven days. Admin and support sessions expire after 12 hours and always require AAL2.

Use the trusted account provisioning process to assign an approved operator its role. Arrange TOTP enrollment before enabling a support or admin assignment. Validate recovery and re-enrollment with a staging operator who has a verified factor. Keep the recovery codes or approved account recovery procedure in the organisation's identity runbook.

Signing out removes the local session. Completing password recovery revokes local sessions for that account. To immediately revoke access when deprovisioning an operator, disable the provider account, remove its application roles and delete its `auth_sessions` rows using the operator's verified user ID. Changing `AUTH_SESSION_KEY` forces existing browsers to sign in again. Coordinate key rollout across instances so a session issued by one instance can be read by any other instance.

## Staging checks

| Scenario | Pass criteria |
| --- | --- |
| Signup and confirmation | Mail reaches the intended staging inbox. Email scanner GET requests leave the provider token usable. The user can submit confirmation and sign in. |
| Confirmation resend | An unconfirmed account receives a new link. Unknown email has the same application response. |
| Password recovery | Valid link works once. A successful password change signs out prior app sessions. Missing or expired link shows the recovery option. |
| Session refresh | Reload an authenticated customer after JWT expiry. Simultaneous reads keep the same signed-in session. |
| Privileged MFA | Password alone and an invalid OTP cannot access protected routes. Valid enrolled TOTP can access the correct role. |
| Revocation | Logout removes the local session. Removing a user's application role immediately removes protected workspace access. |

The automated session tests exercise encrypted storage, role ranking, scope checks and refresh behavior using local PostgreSQL-compatible storage and mocked provider responses. Live SMTP, email templates and operator MFA require the staging checks above.

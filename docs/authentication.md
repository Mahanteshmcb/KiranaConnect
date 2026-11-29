# Hosted authentication

KiranaConnect authenticates phone/password and legacy email/password through Supabase Auth. New customer accounts require a phone number and SMS confirmation; an optional email is stored for delivery/support contact. Use separate Supabase projects and secrets for staging and production.

## Configure Supabase

1. Set the Supabase Auth Site URL to the exact HTTPS application origin from `APP_ORIGIN`. Configure the same origin per environment and add `<origin>/api/session/verify` to the approved redirect URLs.
2. Enable the Phone provider, phone confirmation, and an SMS provider with delivery configured for the intended countries. Configure the Supabase password minimum to 12 characters or longer. Email SMTP is needed for legacy email accounts and password recovery; new phone signups do not depend on confirmation emails.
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

Customers use **Create a customer account** in the Account menu, verify their mobile number with SMS, and sign in with their phone and password. Legacy email accounts can continue signing in with email and password. An optional signup email is a delivery/support contact and does not become an email login identity.

The Account page displays the signed-in user's UUID and lets a customer enroll a TOTP authenticator before any operator role is assigned. Keep the setup key private. The Platform admin workspace can provision only an already registered, phone-verified customer as retailer, delivery, or support and can assign an existing retailer to a store. Admin access itself must be granted by a trusted database operator only after confirming the owner's verified account UUID and enrolled MFA; never request or share the user's password, SMS OTP, or authenticator code. No default administrator credentials are created by the application.

Admin and support sessions require AAL2. Validate enrollment, sign-in, and recovery with a staging operator. Keep the recovery procedure in the organisation's identity runbook.

Signing out removes the local session. Completing password recovery revokes local sessions for that account. To immediately revoke access when deprovisioning an operator, disable the provider account, remove its application roles and delete its `auth_sessions` rows using the operator's verified user ID. Changing `AUTH_SESSION_KEY` forces existing browsers to sign in again. Coordinate key rollout across instances so a session issued by one instance can be read by any other instance.

## Staging checks

| Scenario | Pass criteria |
| --- | --- |
| Signup and confirmation | SMS reaches the intended staging phone. The user confirms the code and signs in with phone and password. |
| Confirmation resend | An unconfirmed account receives a new link. Unknown email has the same application response. |
| Password recovery | Valid link works once. A successful password change signs out prior app sessions. Missing or expired link shows the recovery option. |
| Session refresh | Reload an authenticated customer after JWT expiry. Simultaneous reads keep the same signed-in session. |
| Privileged MFA | An enrolled TOTP is required for admin/support. Password alone and an invalid OTP cannot access protected routes. |
| Revocation | Logout removes the local session. Removing a user's application role immediately removes protected workspace access. |

The automated session tests exercise encrypted storage, role ranking, scope checks and refresh behavior using local PostgreSQL-compatible storage and mocked provider responses. Live SMTP, email templates and operator MFA require the staging checks above.

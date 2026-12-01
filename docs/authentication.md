# Hosted authentication

KiranaConnect authenticates email/password and legacy phone/password through Supabase Auth. New customer accounts require a confirmed email and collect a mobile number as contact information; SMS delivery is not required. Customers can request a one-time sign-in code by verified email. Use separate Supabase projects and secrets for staging and production.

## Configure Supabase

1. Set the Supabase Auth Site URL to the exact HTTPS application origin from `APP_ORIGIN`. Configure the same origin per environment and add `<origin>/api/session/verify` to the approved redirect URLs.
2. Enable the Email provider and email confirmation. Configure the Supabase password minimum to 12 characters or longer and SMTP for confirmation, email OTP login, and password recovery. A Resend API key by itself does not configure Supabase Auth SMTP; first verify a sender domain and then configure its SMTP credentials in the Supabase Auth settings. Phone/SMS may remain disabled.
3. Set `SUPABASE_URL` and `SUPABASE_ANON_KEY` from that project. The application needs the publishable or legacy anon key for sign-in and refresh. No Supabase admin key is required for customer signup or email confirmation.
4. Generate and install `AUTH_SESSION_KEY` with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`. Store the output in the deployment secret manager. All instances for one environment must use the same key. Use separate keys in staging and production.

Use a confirmation link in the **Confirm signup** template.

```html
<a href="{{ .SiteURL }}/api/session/verify?type=signup&token_hash={{ .TokenHash }}">Confirm email</a>
```

Use a recovery link in the **Reset password** template.

```html
<a href="{{ .SiteURL }}/api/session/verify?type=recovery&token_hash={{ .TokenHash }}">Reset password</a>
```

For the **Change Email Address** template, send a confirmation link so the optional email is linked only after verification:

```html
<a href="{{ .ConfirmationURL }}">Confirm email address</a>
```

For **Magic Link** (used for email OTP sign-in), include the one-time token in the message:

```html
<p>Your KiranaConnect sign-in code is: {{ .Token }}</p>
```

The link endpoint stores a short-lived encrypted flow cookie and redirects to a clean same-site URL. The confirmation screen offers Accept and Decline: Accept verifies the address; Decline clears the current browser flow and leaves the signup unverified. Declining does not delete the Supabase Auth user or invalidate the email token, so the link may still be used until it expires. Unconfirmed accounts cannot sign in. The recovery request and confirmation resend screens return the same acknowledgement for existing and unknown addresses. Leave Supabase's authentication rate limits enabled and configure application ingress limits on `POST /api/session` before public traffic.

## Sessions and roles

The hosted cookie contains an opaque random identifier. The database stores its hash and an authenticated, encrypted provider credential pair. Session refresh is serialized by row locks to keep simultaneous app requests from using the same provider refresh token. Local application requests check database roles on each session lookup. The app rechecks provider credentials within 15 minutes, or sooner if the access token expires first. Hosted customer sessions expire after seven days. Admin and support sessions expire after 12 hours and always require AAL2.

Customers use **Create a customer account** in the Account menu, provide an email and contact phone, and confirm the email link before signing in. The phone number is required contact information, is not treated as verified, and may be shared by household members. Customers may sign in with a password or request an OTP for a verified email; OTP sign-in sets `shouldCreateUser: false` and cannot create accounts. Email OTP requires the Magic Link template to include `{{ .Token }}`. Email recovery uses a confirmation link. The sign-in screen can request another confirmation link; use sign-in or password recovery for an account that is already registered instead of repeatedly submitting signup.

The Account page lets signed-in users edit their name and contact phone. An email change is saved to the local profile only after its provider confirmation link succeeds. The page also lets a customer enroll a TOTP authenticator. Keep the setup key private.

The account holder registers, confirms their email, signs in, and verifies a TOTP authenticator on the Account page. A platform operator verifies the Supabase Auth user ID, confirmed email, and verified factor in the intended project, then assigns `admin` in the application's `public.user_roles` through the restricted operations process. Record the grant and revoke the account's existing application sessions so the administrator signs in with a fresh authenticator code.

The Platform admin workspace provisions an already registered, email-confirmed customer as retailer or support using their email address. A retailer can add an existing, email-confirmed customer as a delivery worker for their own store. The server checks the recipient's current confirmed email against Supabase Auth before granting access. Each user signs in to their assigned role with their own credentials. The delivery worker's assignment list is scoped to their store assignments.

Admin and support sessions require AAL2. Validate enrollment, sign-in, and recovery with a staging operator. Keep the recovery procedure in the organisation's identity runbook.

Signing out removes the local session. Completing password recovery revokes local sessions for that account. To immediately revoke access when deprovisioning an operator, disable the provider account, remove its application roles and delete its `auth_sessions` rows using the operator's verified user ID. Changing `AUTH_SESSION_KEY` forces existing browsers to sign in again. Coordinate key rollout across instances so a session issued by one instance can be read by any other instance.

## Staging checks

| Scenario | Pass criteria |
| --- | --- |
| Signup and confirmation | A new user receives the confirmation email, confirms it, then signs in. The contact phone is stored without being treated as verified. |
| Decline signup | Declining leaves the account unverified and unable to sign in; it does not delete the Auth user. |
| Confirmation resend | An unconfirmed account receives a new link. Unknown email has the same application response. |
| OTP login | A verified email code signs in existing users only. The email template includes `{{ .Token }}`; privileged roles still require TOTP. |
| Password recovery | A valid email link works once. A successful password change signs out prior app sessions. Missing or expired links show a retry option. |
| Session refresh | Reload an authenticated customer after JWT expiry. Simultaneous reads keep the same signed-in session. |
| Privileged MFA | An enrolled TOTP is required for admin/support. Password alone and an invalid OTP cannot access protected routes. |
| Revocation | Logout removes the local session. Removing a user's application role immediately removes protected workspace access. |

The automated session tests exercise encrypted storage, role ranking, scope checks and refresh behavior using local PostgreSQL-compatible storage and mocked provider responses. Live SMTP, email templates and operator MFA require the staging checks above.

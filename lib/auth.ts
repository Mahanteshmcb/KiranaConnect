import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { User } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { appOrigin, credentialsFromProvider, flowCookie, flowLifetime, newSessionToken, openData,
  normalizePhone, readEmailFlow, sealData, sealEmailFlow, sessionContext, sessionCookie, sessionHash, type EmailFlow,
  type ProviderCredentials } from "./auth-credentials";
import { authUnavailable, emailProviderFailure, isProviderUnavailable, phoneSignupProviderFailure, revokeProviderAccess,
  rotateProviderCredentials, serverAuth } from "./auth-provider";
import { demoMode } from "./config";
import { transaction, type Sql } from "./db";
import { demoPeople, roles, type Actor, type Role } from "./domain";
import { AppError, invariant } from "./errors";

const demoCookie = "kirana_session";
const appGlobals = globalThis as typeof globalThis & { kiranaDemoSecret?: Buffer };
const demoSecret = appGlobals.kiranaDemoSecret ??= randomBytes(32);
const cookieOptions = { httpOnly:true, sameSite:"lax", secure:true, path:"/" } as const;
const customerLifetime = 7 * 24 * 60 * 60;
const operatorLifetime = 12 * 60 * 60;
const refreshMargin = 30_000;

type SessionRow = {
  user_id:string;
  credentials:string;
  access_expires_at:Date;
  created_at:Date;
};

function demoSignature(value: string) {
  const key = process.env.KIRANA_ENVIRONMENT === "demo" ? process.env.AUTH_SESSION_KEY : demoSecret;
  invariant(key,503,"Demo session configuration is unavailable.");
  return createHmac("sha256", key).update(value).digest("hex");
}

export function constantEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function privilegedRole(role?: Role) {
  return role === "admin" || role === "support";
}

export function assignedRole(rows: { role_name:Role }[]) {
  return [...roles].reverse().find(role => rows.some(row => row.role_name === role));
}

function providerUserMissing(error:{ code?:string; message?:string; status?:number }|null) {
  return error?.code === "user_not_found" || error?.status === 400 && /user not found/i.test(error.message ?? "");
}

async function readRole(tx:Sql, userId:string) {
  return assignedRole(await tx.rows<{ role_name:Role }>("SELECT role_name FROM user_roles WHERE user_id=$1", [userId]));
}

async function createProfile(tx:Sql, user:User) {
  const preferredName = typeof user.user_metadata?.full_name === "string" ? user.user_metadata.full_name.trim() : "";
  const contactEmail = user.email_confirmed_at ? user.email : null;
  const contactPhone = typeof user.user_metadata?.contact_phone === "string" ? user.user_metadata.contact_phone : null;
  const phone = user.phone ? normalizePhone(user.phone) : normalizePhone(contactPhone ?? "");
  const name = (preferredName || contactEmail?.split("@")[0] || phone || "Customer").slice(0,120);
  // Only a newly created profile receives a default role. Provisioned profiles retain their assignments.
  await tx.run(`WITH created AS (
      INSERT INTO profiles(id,full_name,email,phone_number) VALUES($1,$2,$3,$4)
      ON CONFLICT DO NOTHING RETURNING id
    ) INSERT INTO user_roles(user_id,role_name)
      SELECT id,'customer' FROM created ON CONFLICT DO NOTHING`, [user.id,name,contactEmail,phone]);
  if (contactEmail || phone) {
    await tx.run(`UPDATE profiles SET email=coalesce($2,email),phone_number=coalesce(phone_number,$3) WHERE id=$1`,
      [user.id,contactEmail,phone]);
  }
}

async function findSession(tx:Sql, hash:string, lock = false) {
  return tx.one<SessionRow>(`SELECT user_id,credentials,access_expires_at,created_at
    FROM auth_sessions WHERE token_hash=$1 AND expires_at>now()${lock ? " FOR UPDATE" : ""}`, [hash]);
}

export async function activeCredentials(tx:Sql, hash:string) {
  let row = await findSession(tx,hash);
  if (!row) return null;
  if (+row.access_expires_at <= Date.now() + refreshMargin) {
    // Wait for a concurrent request to finish rotating before reading the provider refresh token.
    row = await findSession(tx,hash,true);
    if (!row) return null;
  }
  const context = sessionContext(hash,row.user_id);
  const current = openData<ProviderCredentials>(context,row.credentials);
  if (!current) return null;
  if (current.accessExpiresAt > Date.now() + refreshMargin) return { row, credentials:current };

  let next:ProviderCredentials | null;
  try {
    next = await rotateProviderCredentials(current.refreshToken,row.user_id);
  } catch (error) {
    if (error instanceof AppError && error.code === "AUTH_UNAVAILABLE" && current.accessExpiresAt > Date.now()) {
      return { row, credentials:current };
    }
    throw error;
  }
  if (!next) {
    await tx.run("DELETE FROM auth_sessions WHERE token_hash=$1", [hash]);
    return null;
  }
  await tx.run("UPDATE auth_sessions SET credentials=$2,access_expires_at=$3 WHERE token_hash=$1",
    [hash,sealData(context,next),new Date(next.accessExpiresAt)]);
  return { row, credentials:next };
}

export async function getActor(): Promise<Actor | null> {
  const jar = await cookies();
  if (demoMode()) {
    const [role, signature] = (jar.get(demoCookie)?.value ?? "").split(".");
    const selected = roles.includes(role as Role) && constantEqual(signature ?? "", demoSignature(role)) ? role as Role : "customer";
    return { id:demoPeople[selected].id,name:demoPeople[selected].name,role:selected };
  }
  const hash = sessionHash(jar.get(sessionCookie)?.value);
  if (!hash) return null;
  return transaction(async tx => {
    const active = await activeCredentials(tx,hash);
    if (!active) return null;
    const { user_id, created_at } = active.row;
    const role = await readRole(tx,user_id);
    if (!role || privilegedRole(role) && (active.credentials.aal !== "aal2" || +created_at + operatorLifetime * 1000 <= Date.now())) return null;
    const profile = await tx.one<{ full_name:string }>("SELECT full_name FROM profiles WHERE id=$1", [user_id]);
    return profile ? { id:user_id,name:profile.full_name,role } : null;
  });
}

export async function setDemoRole(role: Role) {
  invariant(demoMode(), 403, "Demo sign-in is unavailable.");
  (await cookies()).set(demoCookie,`${role}.${demoSignature(role)}`,{
    ...cookieOptions,secure:process.env.KIRANA_ENVIRONMENT === "demo",maxAge:customerLifetime,
  });
}

async function persistSession(user:User, providerSession:unknown) {
  const credentials = credentialsFromProvider(providerSession,user.id);
  invariant(credentials,502,"The identity provider returned an invalid session.");
  const jar = await cookies();
  const previous = sessionHash(jar.get(sessionCookie)?.value);
  const token = newSessionToken();
  const hash = sessionHash(token)!;
  const duration = await transaction(async tx => {
    await createProfile(tx,user);
    const role = await readRole(tx,user.id);
    invariant(role && (!privilegedRole(role) || credentials.aal === "aal2"),403,"This account needs additional authentication.");
    if (previous) await tx.run("DELETE FROM auth_sessions WHERE token_hash=$1", [previous]);
    await tx.run(`DELETE FROM auth_sessions WHERE token_hash IN
      (SELECT token_hash FROM auth_sessions WHERE expires_at<=now() ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED)`);
    const duration = privilegedRole(role) ? operatorLifetime : customerLifetime;
    await tx.run(`INSERT INTO auth_sessions(token_hash,user_id,credentials,access_expires_at,expires_at)
      VALUES($1,$2,$3,$4,now()+make_interval(secs=>$5::int))`,
    [hash,user.id,sealData(sessionContext(hash,user.id),credentials),new Date(credentials.accessExpiresAt),duration]);
    return duration;
  });
  jar.set(sessionCookie,token,{ ...cookieOptions,maxAge:duration });
}

export async function signIn(identity: string, password: string, otp?: string) {
  invariant(!demoMode(), 400, "Choose a demo workspace to sign in.");
  const client = serverAuth();
  const isEmail = identity.includes("@");
  const phone = isEmail ? null : normalizePhone(identity);
  invariant(isEmail || phone,400,"Enter a valid email address or mobile number.");
  const result = await client.auth.signInWithPassword(isEmail
    ? { email:identity.trim().toLowerCase(),password }
    : { phone:phone!,password });
  if (isProviderUnavailable(result.error)) throw authUnavailable();
  invariant(result.data.session && result.data.user,401,"Check your sign-in details and confirm your email if you registered by email.");
  const user = result.data.user;
  invariant(isEmail ? user.email_confirmed_at : user.phone_confirmed_at,401,"Confirm your sign-in details before signing in.");
  const role = await transaction(tx => readRole(tx,user.id));
  if (privilegedRole(role)) {
    invariant(otp, 401, "Enter the six-digit code from your authenticator.");
    const factors = await client.auth.mfa.listFactors();
    if (isProviderUnavailable(factors.error)) throw authUnavailable();
    const factor = factors.data?.totp.find(item => item.status === "verified");
    invariant(factor, 403, "An enrolled authenticator is required for this account.");
    const verified = await client.auth.mfa.challengeAndVerify({ factorId:factor.id, code:otp });
    if (isProviderUnavailable(verified.error)) throw authUnavailable();
    invariant(verified.data?.access_token, 401, "The authenticator code could not be verified.");
    await persistSession(user,verified.data);
    return;
  }
  await persistSession(user,result.data.session);
}

export async function signUp(email:string,phone:string,password:string,name:string) {
  invariant(!demoMode(), 400, "Choose a demo workspace to sign in.");
  const normalizedPhone = normalizePhone(phone);
  invariant(normalizedPhone,400,"Enter a valid mobile number.");
  const normalizedEmail = email.trim().toLowerCase();
  const { data,error } = await serverAuth().auth.signUp({ email:normalizedEmail,password,options:{
    emailRedirectTo:new URL("/api/session/verify",appOrigin()).toString(),
    data:{ full_name:name,contact_phone:normalizedPhone },
  } });
  const providerFailure = emailProviderFailure(error);
  if (providerFailure) throw providerFailure;
  if (isProviderUnavailable(error)) throw authUnavailable();
  invariant(!error,400,"The account could not be created. Check the email address and password requirements.");
  invariant(data.user,400,"The account could not be created. Check the email address and try again.");
  if (data.session) {
    await revokeProviderAccess(data.session.access_token,"local");
    throw new AppError(503,"Email confirmation is temporarily unavailable.","EMAIL_CONFIRMATION_UNAVAILABLE");
  }
  return { confirmationRequired:true,email:normalizedEmail };
}

export async function confirmPhone(phone:string, token:string) {
  invariant(!demoMode(),404,"Phone verification is unavailable in the demo.");
  const normalizedPhone = normalizePhone(phone);
  invariant(normalizedPhone,400,"Enter a valid mobile number.");
  const client = serverAuth();
  const verified = await client.auth.verifyOtp({ phone:normalizedPhone,token,type:"sms" });
  if (isProviderUnavailable(verified.error)) throw authUnavailable();
  invariant(verified.data.user && verified.data.session,400,"That code is invalid or expired. Request a new code and try again.");
  let user = verified.data.user;
  const pendingEmail = typeof user.user_metadata?.contact_email === "string"
    ? user.user_metadata.contact_email.trim().toLowerCase() : "";
  let emailConfirmationRequired = false;
  if (pendingEmail) {
    invariant(!user.email || user.email === pendingEmail,409,
      "This phone account already has a different email address. Sign in and manage its contact details.");
    if (!user.email_confirmed_at) {
      if (user.email !== pendingEmail) {
        const restored = await client.auth.setSession({
          access_token:verified.data.session.access_token,refresh_token:verified.data.session.refresh_token,
        });
        if (isProviderUnavailable(restored.error)) throw authUnavailable();
        invariant(!restored.error,401,"Sign in again before confirming your email address.");
        const linked = await client.auth.updateUser({ email:pendingEmail },{
          emailRedirectTo:new URL("/api/session/verify",appOrigin()).toString(),
        });
        if (isProviderUnavailable(linked.error)) throw authUnavailable();
        invariant(linked.data.user,400,"The email address could not be linked. Check that it is not already in use.");
        user = linked.data.user;
      }
      emailConfirmationRequired = true;
    }
  }
  await persistSession(user,verified.data.session);
  return { emailConfirmationRequired };
}

export async function requestLoginOtp(channel:"phone"|"email", identity:string) {
  invariant(!demoMode(),400,"Choose a demo workspace to sign in.");
  const client = serverAuth();
  const phone = channel === "phone" ? normalizePhone(identity) : null;
  invariant(channel === "email" || phone,400,"Enter a valid mobile number.");
  const result = await client.auth.signInWithOtp(channel === "phone"
    ? { phone:phone!,options:{ shouldCreateUser:false } }
    : { email:identity.trim().toLowerCase(),options:{ shouldCreateUser:false } });
  if (isProviderUnavailable(result.error)) throw authUnavailable();
  const providerFailure = phoneSignupProviderFailure(result.error);
  if (providerFailure) throw providerFailure;
  const emailFailure = channel === "email" ? emailProviderFailure(result.error) : null;
  if (emailFailure) throw emailFailure;
  if (providerUserMissing(result.error)) return;
  invariant(!result.error,400,"A sign-in code could not be sent. Check the address or number and try again.");
}

export async function verifyLoginOtp(channel:"phone"|"email", identity:string, token:string, authenticatorCode?:string) {
  invariant(!demoMode(),400,"Choose a demo workspace to sign in.");
  const phone = channel === "phone" ? normalizePhone(identity) : null;
  invariant(channel === "email" || phone,400,"Enter a valid mobile number.");
  const client = serverAuth();
  const verified = await client.auth.verifyOtp(channel === "phone"
    ? { phone:phone!,token,type:"sms" }
    : { email:identity.trim().toLowerCase(),token,type:"email" });
  if (isProviderUnavailable(verified.error)) throw authUnavailable();
  invariant(verified.data.user && verified.data.session,401,"That code is invalid or expired. Request a new code and try again.");
  const user = verified.data.user;
  invariant(channel === "email" ? user.email_confirmed_at : user.phone_confirmed_at,401,"Confirm your sign-in details before signing in.");
  const role = await transaction(tx => readRole(tx,user.id));
  if (privilegedRole(role)) {
    invariant(authenticatorCode,401,"Enter the six-digit code from your authenticator.");
    const factors = await client.auth.mfa.listFactors();
    if (isProviderUnavailable(factors.error)) throw authUnavailable();
    const factor = factors.data?.totp.find(item => item.status === "verified");
    invariant(factor,403,"An enrolled authenticator is required for this account.");
    const elevated = await client.auth.mfa.challengeAndVerify({ factorId:factor.id,code:authenticatorCode });
    if (isProviderUnavailable(elevated.error)) throw authUnavailable();
    invariant(elevated.data?.access_token,401,"The authenticator code could not be verified.");
    await persistSession(user,elevated.data);
    return;
  }
  await persistSession(user,verified.data.session);
}

async function authenticatedProviderClient() {
  const jar = await cookies();
  const hash = sessionHash(jar.get(sessionCookie)?.value);
  invariant(hash,401,"Sign in before managing an authenticator.");
  const active = await transaction(async tx => {
    const active = await activeCredentials(tx,hash);
    if (!active) return null;
    const role = await readRole(tx,active.row.user_id);
    if (!role || privilegedRole(role) && (active.credentials.aal !== "aal2" ||
        +active.row.created_at + operatorLifetime * 1000 <= Date.now())) return null;
    return active;
  });
  invariant(active,401,"Your session has expired. Sign in again.");
  const client = serverAuth();
  const result = await client.auth.setSession({
    access_token:active.credentials.accessToken,refresh_token:active.credentials.refreshToken,
  });
  if (isProviderUnavailable(result.error)) throw authUnavailable();
  invariant(result.data.user && result.data.session,401,"Sign in again before managing an authenticator.");
  return { client,user:result.data.user,session:result.data.session };
}

export async function updateOwnProfile(input:{ name:string;email:string;phone:string }) {
  invariant(!demoMode(),400,"Profile editing is unavailable in the demo.");
  const { client,user,session } = await authenticatedProviderClient();
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  const phone = normalizePhone(input.phone);
  invariant(name,400,"Enter your name.");
  invariant(phone,400,"Enter a valid mobile number.");
  const emailChanged = email !== (user.email ?? "").trim().toLowerCase();
  const updated = await client.auth.updateUser({
    data:{ ...user.user_metadata,full_name:name,contact_phone:phone },
    ...(emailChanged ? { email } : {}),
  },emailChanged ? { emailRedirectTo:new URL("/api/session/verify",appOrigin()).toString() } : undefined);
  if (isProviderUnavailable(updated.error)) throw authUnavailable();
  invariant(updated.data.user,400,"Your profile could not be updated. Check the email address and try again.");
  await persistSession(updated.data.user,session);
  await transaction(tx => tx.run("UPDATE profiles SET full_name=$2,phone_number=$3 WHERE id=$1",[user.id,name,phone]));
  return { emailChangePending:emailChanged && updated.data.user.email?.trim().toLowerCase() !== email };
}

export async function changeOwnPassword(password:string) {
  invariant(!demoMode(),400,"Password changes are unavailable in the demo.");
  const { client,user,session } = await authenticatedProviderClient();
  const updated = await client.auth.updateUser({ password });
  if (isProviderUnavailable(updated.error)) throw authUnavailable();
  invariant(!updated.error && updated.data.user,400,"The password could not be changed. Try again.");
  await persistSession(updated.data.user,session);
}

export async function beginAuthenticatorSetup() {
  invariant(!demoMode(),400,"Authenticator setup is unavailable in the demo.");
  const { client } = await authenticatedProviderClient();
  const result = await client.auth.mfa.enroll({ factorType:"totp",friendlyName:"KiranaConnect authenticator" });
  if (isProviderUnavailable(result.error)) throw authUnavailable();
  invariant(!result.error && result.data.id && result.data.totp?.secret && result.data.totp.uri,400,
    "An authenticator could not be enrolled. Check the identity provider’s MFA configuration.");
  return { factorId:result.data.id,secret:result.data.totp.secret,uri:result.data.totp.uri };
}

export async function verifyAuthenticator(factorId:string,code:string) {
  invariant(!demoMode(),400,"Authenticator setup is unavailable in the demo.");
  const { client } = await authenticatedProviderClient();
  const challenge = await client.auth.mfa.challenge({ factorId });
  if (isProviderUnavailable(challenge.error)) throw authUnavailable();
  invariant(!challenge.error && challenge.data.id,400,"The authenticator setup expired. Start again.");
  const verified = await client.auth.mfa.verify({ factorId,challengeId:challenge.data.id,code });
  if (isProviderUnavailable(verified.error)) throw authUnavailable();
  invariant(!verified.error && verified.data.user && verified.data,400,"That authenticator code is invalid. Try the current code.");
  await persistSession(verified.data.user,verified.data);
}

export async function resendPhoneConfirmation(phone:string) {
  invariant(!demoMode(),400,"Phone confirmation is unavailable in the demo.");
  const normalizedPhone = normalizePhone(phone);
  invariant(normalizedPhone,400,"Enter a valid mobile number.");
  const { error } = await serverAuth().auth.resend({ type:"sms",phone:normalizedPhone });
  if (isProviderUnavailable(error)) throw authUnavailable();
}

export async function signOut() {
  const jar = await cookies();
  if (demoMode()) {
    jar.set(demoCookie,"",{ ...cookieOptions, secure:false,maxAge:0 });
    return;
  }
  const hash = sessionHash(jar.get(sessionCookie)?.value);
  const row = hash ? await transaction(tx => tx.one<{ user_id:string; credentials:string }>(
    "DELETE FROM auth_sessions WHERE token_hash=$1 RETURNING user_id,credentials",[hash],
  )) : null;
  jar.set(sessionCookie,"",{ ...cookieOptions,maxAge:0 });
  const current = row && hash ? openData<ProviderCredentials>(sessionContext(hash,row.user_id),row.credentials) : null;
  if (current?.accessToken) await revokeProviderAccess(current.accessToken,"local");
}

export async function requestPasswordRecovery(email:string) {
  invariant(!demoMode(), 400, "Password recovery is unavailable in the demo.");
  const { error } = await serverAuth().auth.resetPasswordForEmail(email,{
    redirectTo:new URL("/api/session/verify",appOrigin()).toString(),
  });
  if (isProviderUnavailable(error)) throw authUnavailable();
  const emailFailure = emailProviderFailure(error);
  if (emailFailure) throw emailFailure;
  // Do not disclose whether the account exists, is disabled, or is being rate-limited.
}

export async function requestPhonePasswordRecovery(phone:string) {
  invariant(!demoMode(),400,"Password recovery is unavailable in the demo.");
  const normalizedPhone = normalizePhone(phone);
  invariant(normalizedPhone,400,"Enter a valid mobile number.");
  const { error } = await serverAuth().auth.signInWithOtp({
    phone:normalizedPhone,options:{ shouldCreateUser:false },
  });
  if (isProviderUnavailable(error)) throw authUnavailable();
  const providerFailure = phoneSignupProviderFailure(error);
  if (providerFailure) throw providerFailure;
  if (providerUserMissing(error)) return;
  invariant(!error,400,"A recovery code could not be sent. Check the number and try again.");
}

export async function completePhonePasswordRecovery(phone:string, token:string, password:string) {
  invariant(!demoMode(),400,"Password recovery is unavailable in the demo.");
  const normalizedPhone = normalizePhone(phone);
  invariant(normalizedPhone,400,"Enter a valid mobile number.");
  const client = serverAuth();
  const verified = await client.auth.verifyOtp({ phone:normalizedPhone,token,type:"sms" });
  if (isProviderUnavailable(verified.error)) throw authUnavailable();
  invariant(verified.data.user && verified.data.session,400,"That code is invalid or expired. Request a new code and try again.");
  const updated = await client.auth.updateUser({ password });
  if (isProviderUnavailable(updated.error)) throw authUnavailable();
  invariant(updated.data.user,400,"The password could not be changed. Request a new recovery code and try again.");
  const updatedUser = updated.data.user;
  await transaction(tx => tx.run("DELETE FROM auth_sessions WHERE user_id=$1",[updatedUser.id]));
  const jar = await cookies();
  const existing = sessionHash(jar.get(sessionCookie)?.value);
  if (existing && !(await transaction(tx => findSession(tx,existing)))) {
    jar.set(sessionCookie,"",{ ...cookieOptions,maxAge:0 });
  }
  await revokeProviderAccess(verified.data.session.access_token,"global");
}

export async function resendConfirmation(email:string) {
  invariant(!demoMode(), 400, "Email confirmation is unavailable in the demo.");
  const { error } = await serverAuth().auth.resend({ type:"signup",email,
    options:{ emailRedirectTo:new URL("/api/session/verify",appOrigin()).toString() },
  });
  if (isProviderUnavailable(error)) throw authUnavailable();
  const emailFailure = emailProviderFailure(error);
  if (emailFailure) throw emailFailure;
}

export async function beginEmailFlow(type:EmailFlow, tokenHash:string) {
  invariant(!demoMode(), 404, "Email links are unavailable in the demo.");
  (await cookies()).set(flowCookie,sealEmailFlow(type,tokenHash),{ ...cookieOptions,maxAge:flowLifetime });
}

export async function declineEmailSignup() {
  invariant(!demoMode(), 404, "Email links are unavailable in the demo.");
  const jar = await cookies();
  const value = jar.get(flowCookie)?.value;
  const flow = value ? readEmailFlow(value,"signup") : null;
  invariant(flow,400,"This link has expired or was already used. Request a new one.","AUTH_LINK_INVALID");
  jar.set(flowCookie,"",{ ...cookieOptions,maxAge:0 });
}

export async function completeEmailFlow(type:EmailFlow,password?:string) {
  invariant(!demoMode(), 404, "Email links are unavailable in the demo.");
  const jar = await cookies();
  const value = jar.get(flowCookie)?.value;
  const flow = value && readEmailFlow(value,type);
  invariant(flow,400,"This link has expired or was already used. Request a new one.","AUTH_LINK_INVALID");
  const client = serverAuth();
  const verified = await client.auth.verifyOtp({ type,token_hash:flow.tokenHash });
  if (isProviderUnavailable(verified.error)) throw authUnavailable();
  jar.set(flowCookie,"",{ ...cookieOptions,maxAge:0 });
  const verifiedUser = verified.data.user;
  invariant(verifiedUser,400,"This link has expired or was already used. Request a new one.","AUTH_LINK_INVALID");
  if (type === "recovery") {
    invariant(password && verified.data.session,400,"This link has expired or was already used. Request a new one.","AUTH_LINK_INVALID");
    const updated = await client.auth.updateUser({ password });
    if (isProviderUnavailable(updated.error)) throw authUnavailable();
    invariant(updated.data.user,400,"The password could not be changed. Request a new link and try a different password.");
    const updatedUserId = updated.data.user.id;
    await transaction(tx => tx.run("DELETE FROM auth_sessions WHERE user_id=$1", [updatedUserId]));
    const existing = sessionHash(jar.get(sessionCookie)?.value);
    if (existing) {
      const otherAccount = await transaction(tx => findSession(tx,existing));
      if (!otherAccount) jar.set(sessionCookie,"",{ ...cookieOptions,maxAge:0 });
    }
    await revokeProviderAccess(verified.data.session.access_token,"global");
  } else if (type === "email_change") {
    invariant(verified.data.session,400,"Email verification did not complete. Request a new verification link.","AUTH_LINK_INVALID");
    const confirmedEmail = verifiedUser.email?.trim().toLowerCase();
    invariant(confirmedEmail && verifiedUser.email_confirmed_at,400,
      "The email address has not been confirmed. Request a new verification link.","AUTH_LINK_INVALID");
    await transaction(tx => tx.run("UPDATE profiles SET email=$2 WHERE id=$1",[verifiedUser.id,confirmedEmail]));
    await revokeProviderAccess(verified.data.session.access_token,"local");
  } else if (verified.data.session) {
    await revokeProviderAccess(verified.data.session.access_token,"local");
  }
}

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { activeCredentials, assignedRole, privilegedRole, requestLoginOtp, signUp } from "../lib/auth";
import { emailProviderFailure, phoneSignupProviderFailure } from "../lib/auth-provider";
import { appOrigin, credentialsFromProvider, newSessionToken, openData, readEmailFlow,
  normalizePhone, sealData, sealEmailFlow, sessionContext, sessionHash, type ProviderCredentials } from "../lib/auth-credentials";
import type { Sql } from "../lib/db";

const ownerId = "ca9ced55-cb1f-425d-a679-5ae167062c3b";
const anotherId = "9d4b81bc-c66a-4eb2-9035-cb0ab1c62d8c";

function configure() {
  process.env.DEMO_MODE = "0";
  process.env.AUTH_SESSION_KEY = Buffer.alloc(32,7).toString("base64url");
  process.env.SUPABASE_URL = "https://auth.example.test";
  process.env.SUPABASE_ANON_KEY = "fixture-anon-key";
  process.env.APP_ORIGIN = "https://shop.example.test";
}

test("phone normalization accepts Indian national and international formats",() => {
  assert.equal(normalizePhone("98765 43210"),"+919876543210");
  assert.equal(normalizePhone("+91 (98765) 43210"),"+919876543210");
  assert.equal(normalizePhone("+14155552671"),"+14155552671");
  assert.equal(normalizePhone("12345"),null);
});

test("phone signup reports disabled SMS, delivery, and rate-limit errors",() => {
  const disabled = phoneSignupProviderFailure({ code:"phone_provider_disabled" });
  assert.equal(disabled?.status,503);
  assert.equal(disabled?.code,"PHONE_SIGNUP_DISABLED");
  assert.match(disabled?.message ?? "",/SMS verification is not configured/);

  const delivery = phoneSignupProviderFailure({ code:"sms_send_failed" });
  assert.equal(delivery?.status,503);
  assert.equal(delivery?.code,"SMS_DELIVERY_FAILED");

  const limited = phoneSignupProviderFailure({ code:"over_sms_send_rate_limit" });
  assert.equal(limited?.status,429);
  assert.equal(limited?.code,"SMS_RATE_LIMITED");
  assert.equal(phoneSignupProviderFailure({ code:"weak_password" }),null);
  assert.equal(emailProviderFailure({ code:"email_provider_disabled" })?.status,503);
  assert.equal(emailProviderFailure({ code:"over_email_send_rate_limit" })?.status,429);
});

function providerReply(userId:string,refreshToken:string, exp = Math.floor(Date.now()/1000)+3600) {
  const claims = { sub:userId,role:"authenticated",aal:"aal2",exp };
  return { access_token:`header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`,refresh_token:refreshToken };
}

function adapt(tx:Transaction):Sql {
  return {
    rows:async <T>(query:string,params?:unknown[]) => (await tx.query<T>(query,params)).rows,
    one:async <T>(query:string,params?:unknown[]) => (await tx.query<T>(query,params)).rows[0],
    run:async (query:string,params?:unknown[]) => { await tx.query(query,params); },
  };
}

async function database() {
  const db = await PGlite.create();
  await db.exec("CREATE TABLE profiles (id uuid PRIMARY KEY); CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE kirana_runtime;");
  await db.exec(await readFile(new URL("../database/013_auth_sessions.sql",import.meta.url),"utf8"));
  await db.query("INSERT INTO profiles VALUES($1)",[ownerId]);
  return db;
}

async function storeSession(db:PGlite, accessExpiresAt:number) {
  const hash = sessionHash(newSessionToken())!;
  const context = sessionContext(hash,ownerId);
  const credentials = { ...credentialsFromProvider(providerReply(ownerId,"initial-provider-refresh"),ownerId)!,accessExpiresAt };
  await db.query(`INSERT INTO auth_sessions(token_hash,user_id,credentials,access_expires_at,expires_at)
    VALUES($1,$2,$3,$4,now()+interval '1 day')`,[hash,ownerId,sealData(context,credentials),new Date(accessExpiresAt)]);
  return { hash,context };
}

test("opaque session identifiers and encrypted credentials are bound to a session and user", () => {
  configure();
  const token = newSessionToken();
  assert.match(token,/^[A-Za-z0-9_-]{43}$/);
  const hash = sessionHash(token)!;
  assert.match(hash,/^[0-9a-f]{64}$/);
  assert.notEqual(hash,token);
  assert.equal(sessionHash("customer.signature"),null);
  const context = sessionContext(hash,ownerId);
  const credentials = credentialsFromProvider(providerReply(ownerId,"test-refresh"),ownerId)!;
  const sealed = sealData(context,credentials);
  assert.equal(sealed.includes("test-refresh"),false);
  assert.deepEqual(openData(context,sealed),credentials);
  assert.equal(openData(sessionContext(hash,anotherId),sealed),null);
  const parts = sealed.split(".");
  parts[2] = Buffer.alloc(16,3).toString("base64url");
  assert.equal(openData(context,parts.join(".")),null);
});

test("provider claims must match the subject and remain inside the review window", () => {
  configure();
  assert.equal(credentialsFromProvider(providerReply(ownerId,"valid"),anotherId),null);
  assert.equal(credentialsFromProvider(providerReply(ownerId,"valid",1),ownerId),null);
  const credentials = credentialsFromProvider(providerReply(ownerId,"valid"),ownerId)!;
  assert.equal(credentials.aal,"aal2");
  assert.ok(credentials.accessExpiresAt <= Date.now() + 15 * 60_000);
  assert.equal(assignedRole([{ role_name:"customer" },{ role_name:"retailer" }]),"retailer");
  assert.equal(assignedRole([{ role_name:"support" },{ role_name:"admin" }]),"admin");
  assert.equal(privilegedRole("support"),true);
  assert.equal(privilegedRole("retailer"),false);
});

test("email flow cookies bind intent and expiry and the application origin excludes redirects", () => {
  configure();
  const token = "f".repeat(48);
  const link = sealEmailFlow("signup",token);
  assert.equal(readEmailFlow(link,"signup")?.tokenHash,token);
  assert.equal(readEmailFlow(link,"recovery"),null);
  const emailChange = sealEmailFlow("email_change",token);
  assert.equal(readEmailFlow(emailChange,"email_change")?.tokenHash,token);
  assert.equal(readEmailFlow(emailChange,"signup"),null);
  const expired = sealData("kirana-auth-flow",{ type:"recovery",tokenHash:token,expiresAt:0 });
  assert.equal(readEmailFlow(expired,"recovery"),null);
  assert.equal(appOrigin(),"https://shop.example.test");
  for (const invalid of ["http://shop.example.test","https://shop.example.test/unverified","https://shop.example.test/?next=outside"]) {
    process.env.APP_ORIGIN = invalid;
    assert.throws(appOrigin,/HTTPS origin/);
  }
});

test("passwordless OTP login does not create an account when the identifier is missing", async t => {
  configure();
  const requests:{ body:Record<string,unknown>; url:string }[] = [];
  t.mock.method(globalThis,"fetch",async (input:URL|RequestInfo,options?:RequestInit) => {
    requests.push({ url:String(input),body:JSON.parse(String(options?.body)) as Record<string,unknown> });
    return Response.json({ error_code:"user_not_found",msg:"User not found" },{ status:400 });
  });
  await requestLoginOtp("phone","+919876543210");
  await requestLoginOtp("email","owner@example.test");
  assert.equal(requests.length,2);
  for (const request of requests) {
    assert.match(request.url,/\/auth\/v1\/otp$/);
    assert.equal(request.body.create_user,false);
  }
  assert.equal(requests[0].body.phone,"+919876543210");
  assert.equal(requests[1].body.email,"owner@example.test");
});

test("customer signup uses email confirmation and records the phone as contact data",async t => {
  configure();
  let request:{ url:string; body:Record<string,unknown> }|undefined;
  t.mock.method(globalThis,"fetch",async (input:URL|RequestInfo,options?:RequestInit) => {
    request = { url:String(input),body:JSON.parse(String(options?.body)) as Record<string,unknown> };
    return Response.json({ user:{ id:ownerId,email:"owner@example.test",user_metadata:{} },session:null });
  });
  const result = await signUp("Owner@Example.test","98765 43210","strong-password-123","Owner Example");
  assert.deepEqual(result,{ confirmationRequired:true,email:"owner@example.test" });
  const signupUrl = new URL(request?.url ?? "https://invalid.example");
  assert.equal(signupUrl.pathname,"/auth/v1/signup");
  assert.equal(signupUrl.searchParams.get("redirect_to"),"https://shop.example.test/api/session/verify");
  assert.equal(request?.body.email,"owner@example.test");
  assert.deepEqual(request?.body.data,{ full_name:"Owner Example",contact_phone:"+919876543210" });
});

test("customer registration rejects a provider session issued without email confirmation",async t => {
  configure();
  let revoked = false;
  t.mock.method(globalThis,"fetch",async (input:URL|RequestInfo) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/logout")) {
      revoked = url.searchParams.get("scope") === "local";
      return new Response(null,{ status:204 });
    }
    assert.equal(url.pathname,"/auth/v1/signup");
    return Response.json({
      ...providerReply(ownerId,"fixture-signup-refresh"),expires_in:3600,
      user:{ id:ownerId,email:"owner@example.test",user_metadata:{} },
    });
  });
  await assert.rejects(signUp("owner@example.test","98765 43210","fixture-password-123","Owner Example"),
    { code:"EMAIL_CONFIRMATION_UNAVAILABLE" });
  assert.equal(revoked,true);
});

test("expired sessions rotate once across reads and next refresh credentials remain private", async t => {
  configure();
  const db = await database();
  try {
    const { hash,context } = await storeSession(db,Date.now()-60_000);
    let requests = 0;
    t.mock.method(globalThis,"fetch",async (url:URL,options:RequestInit) => {
      assert.equal(url.toString(),"https://auth.example.test/auth/v1/token?grant_type=refresh_token");
      assert.equal((options.headers as Record<string,string>).apikey,"fixture-anon-key");
      assert.deepEqual(JSON.parse(options.body as string),{ refresh_token:"initial-provider-refresh" });
      requests++;
      return Response.json(providerReply(ownerId,"rotated-provider-refresh"));
    });
    const read = () => db.transaction(tx => activeCredentials(adapt(tx),hash));
    const [first,second] = await Promise.all([read(),read()]);
    assert.equal(first?.credentials.refreshToken,"rotated-provider-refresh");
    assert.equal(second?.credentials.refreshToken,"rotated-provider-refresh");
    assert.equal(requests,1);
    const { rows } = await db.query<{ credentials:string; anon_can_read:boolean; scoped_can_read:boolean }>(`
      SELECT credentials, has_table_privilege('anon','auth_sessions','SELECT') AS anon_can_read,
      has_table_privilege('kirana_runtime','auth_sessions','SELECT') AS scoped_can_read FROM auth_sessions`);
    assert.equal(rows[0].anon_can_read,false);
    assert.equal(rows[0].scoped_can_read,false);
    assert.equal(rows[0].credentials.includes("rotated-provider-refresh"),false);
    assert.equal(openData<ProviderCredentials>(context,rows[0].credentials)?.refreshToken,"rotated-provider-refresh");
  } finally {
    await db.close();
  }
});

test("temporary provider outage preserves retry while an invalid refresh revokes the session", async t => {
  configure();
  const db = await database();
  try {
    const { hash } = await storeSession(db,Date.now()-60_000);
    const near = await storeSession(db,Date.now()+20_000);
    let status = 503;
    t.mock.method(globalThis,"fetch",async () => new Response(null,{ status }));
    const read = () => db.transaction(tx => activeCredentials(adapt(tx),hash));
    await assert.rejects(read(),{ code:"AUTH_UNAVAILABLE" });
    assert.equal((await db.transaction(tx => activeCredentials(adapt(tx),near.hash)))?.credentials.refreshToken,"initial-provider-refresh");
    let count = await db.query("SELECT token_hash FROM auth_sessions");
    assert.equal(count.rows.length,2);
    status = 400;
    assert.equal(await read(),null);
    count = await db.query("SELECT token_hash FROM auth_sessions");
    assert.equal(count.rows.length,1);
  } finally {
    await db.close();
  }
});

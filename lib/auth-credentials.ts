import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { requireEnv } from "./config";

export const sessionCookie = "__Host-kirana_session";
export const flowCookie = "__Host-kirana_auth_flow";
export const flowLifetime = 20 * 60;

export type ProviderCredentials = {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: number;
  userId: string;
  aal: "aal1" | "aal2";
};

export function appOrigin() {
  const url = new URL(requireEnv("APP_ORIGIN"));
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("APP_ORIGIN must be an HTTPS origin.");
  }
  return url.origin;
}

export function normalizePhone(value: string) {
  const compact = value.trim().replace(/[\s()-]/g, "");
  const indiaNational = compact.match(/^(?:0)?([6-9]\d{9})$/);
  if (indiaNational) return `+91${indiaNational[1]}`;
  if (/^\+91[6-9]\d{9}$/.test(compact)) return compact;
  return /^\+[1-9]\d{7,14}$/.test(compact) ? compact : null;
}

function encryptionKey() {
  const value = requireEnv("AUTH_SESSION_KEY");
  if (!/^[A-Za-z0-9_-]{43}$/.test(value)) throw new Error("AUTH_SESSION_KEY must encode 32 random bytes as base64url.");
  const key = Buffer.from(value, "base64url");
  if (key.length !== 32 || key.toString("base64url") !== value) {
    throw new Error("AUTH_SESSION_KEY must encode 32 random bytes as base64url.");
  }
  return key;
}

export function sealData(context: string, value: unknown) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAAD(Buffer.from(context));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), encrypted.toString("base64url")].join(".");
}

export function openData<T>(context: string, value: string): T | null {
  const key = encryptionKey();
  const [version, iv, tag, data, extra] = value.split(".");
  if (version !== "v1" || !iv || !tag || !data || extra !== undefined) return null;
  const nonce = Buffer.from(iv, "base64url");
  const authTag = Buffer.from(tag, "base64url");
  if (nonce.length !== 12 || authTag.length !== 16) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, nonce);
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(authTag);
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString()) as T;
  } catch {
    return null;
  }
}

export function newSessionToken() {
  return randomBytes(32).toString("base64url");
}

export function sessionHash(token?: string) {
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? createHash("sha256").update(token).digest("hex") : null;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function credentialsFromProvider(session: unknown, expectedUser: string): ProviderCredentials | null {
  if (!session || typeof session !== "object") return null;
  const { access_token, refresh_token } = session as Record<string,unknown>;
  if (typeof access_token !== "string" || typeof refresh_token !== "string" || !refresh_token
    || access_token.length > 8192 || refresh_token.length > 2048 || !uuid.test(expectedUser)) return null;
  // The inputs to this helper originate in authenticated HTTPS responses from Supabase Auth.
  // The decoded claims bind that response to its user and describe assurance and expiry.
  const parts = access_token.split(".");
  if (parts.length !== 3 || parts.some(part => !part)) return null;
  try {
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString());
    if (claims.sub !== expectedUser || claims.role !== "authenticated" || claims.is_anonymous === true
      || !Number.isSafeInteger(claims.exp) || claims.exp <= Math.floor(Date.now() / 1000)) return null;
    return {
      accessToken: access_token, refreshToken: refresh_token, accessExpiresAt: Math.min(claims.exp * 1000, Date.now() + 15 * 60_000),
      userId: expectedUser, aal: claims.aal === "aal2" ? "aal2" : "aal1",
    };
  } catch {
    return null;
  }
}

export function sessionContext(tokenHash: string, userId: string) {
  return `kirana-auth-session:${tokenHash}:${userId}`;
}

export type EmailFlow = "signup" | "recovery" | "email_change";

export function validEmailToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{32,200}$/.test(value);
}

type FlowToken = { type: EmailFlow; tokenHash: string; expiresAt: number };

export function sealEmailFlow(type: EmailFlow, tokenHash: string) {
  return sealData("kirana-auth-flow", { type, tokenHash, expiresAt: Date.now() + flowLifetime * 1000 } satisfies FlowToken);
}

export function readEmailFlow(value: string, type: EmailFlow) {
  const flow = openData<FlowToken>("kirana-auth-flow", value);
  return flow?.type === type && flow.expiresAt > Date.now() && validEmailToken(flow.tokenHash) ? flow : null;
}

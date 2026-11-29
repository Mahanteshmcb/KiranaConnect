import { createClient } from "@supabase/supabase-js";
import { credentialsFromProvider, type ProviderCredentials } from "./auth-credentials";
import { requireEnv } from "./config";
import { AppError } from "./errors";

function providerUrl() {
  const url = new URL(requireEnv("SUPABASE_URL"));
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("SUPABASE_URL must be an HTTPS origin.");
  }
  return url.origin;
}

function providerKey() {
  return requireEnv("SUPABASE_ANON_KEY");
}

async function boundedFetch(input: RequestInfo | URL, init?: RequestInit) {
  const timeout = AbortSignal.timeout(6500);
  return fetch(input, {
    ...init, cache:"no-store", redirect:"error",
    signal:init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
  });
}

export const serverAuth = () => createClient(providerUrl(), providerKey(), {
  global: { fetch: boundedFetch },
  auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false, flowType:"implicit" },
});

export function authUnavailable() {
  return new AppError(503, "Sign-in services are temporarily unavailable. Try again shortly.", "AUTH_UNAVAILABLE");
}

export function isProviderUnavailable(error: { status?: number; name?: string } | null) {
  return !!error && (error.name === "AuthRetryableFetchError" || (error.status ?? 0) >= 500);
}

// A single bounded refresh attempt avoids SDK backoff while the session row is locked.
export async function rotateProviderCredentials(refreshToken: string, userId: string): Promise<ProviderCredentials | null> {
  const url = new URL("/auth/v1/token?grant_type=refresh_token", providerUrl());
  const key = providerKey();
  let response:Response;
  try {
    response = await boundedFetch(url, {
      method:"POST", headers:{ apikey:key, "Content-Type":"application/json", Accept:"application/json" },
      body:JSON.stringify({ refresh_token:refreshToken }),
    });
  } catch {
    throw authUnavailable();
  }
  if ([400,401,403].includes(response.status)) return null;
  if (!response.ok) throw authUnavailable();
  const data:unknown = await response.json().catch(() => null);
  return credentialsFromProvider(data, userId);
}

export async function revokeProviderAccess(accessToken: string, scope: "local" | "global") {
  try {
    await serverAuth().auth.admin.signOut(accessToken, scope);
  } catch {
    // Local session removal is the authoritative revocation for this application.
  }
}

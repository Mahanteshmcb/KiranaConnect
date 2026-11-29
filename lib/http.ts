import { ZodError } from "zod";
import { demoMode, requireEnv } from "./config";
import { AppError, invariant } from "./errors";

export const privateCache = { "cache-control":"private, no-store" };

export function failed(error: unknown) {
  if (error instanceof AppError) {
    return Response.json({ error:error.message,code:error.code,details:error.details },{ status:error.status,headers:privateCache });
  }
  if (error instanceof ZodError || error instanceof SyntaxError) {
    return Response.json({ error:"Check the submitted fields and try again." },{ status:400,headers:privateCache });
  }
  const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  console.error("KiranaConnect request failed",{
    type:error instanceof Error ? error.name : typeof error,
    code:typeof code === "string" && /^[A-Z0-9_]{1,40}$/.test(code) ? code : undefined,
  });
  return Response.json({ error:"Something went wrong. Please try again." },{ status:500,headers:privateCache });
}

export function idempotencyKey(request: Request) {
  const key = request.headers.get("Idempotency-Key");
  invariant(key && /^[a-zA-Z0-9_-]{8,128}$/.test(key),400,"A valid Idempotency-Key is required.");
  return key;
}

export function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  invariant(request.headers.get("sec-fetch-site") !== "cross-site",403,"This request came from a different origin.");
  if (!origin) return;
  const url = new URL(request.url);
  const configured = demoMode() ? process.env.APP_ORIGIN || undefined : requireEnv("APP_ORIGIN");
  const host = request.headers.get("host") ?? url.host;
  const expected = new URL(configured ?? `${url.protocol}//${host}`).origin;
  invariant(origin === expected,403,"This request came from a different origin.");
}

export async function readBodyBytes(request:Request,maxBytes:number):Promise<Buffer<ArrayBuffer>> {
  const size = Number(request.headers.get("content-length") ?? 0);
  invariant(Number.isSafeInteger(size) && size >= 0,400,"The request length is invalid.");
  invariant(size <= maxBytes,413,"The request is too large.");
  const chunks:Uint8Array[] = [];
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  let received = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return Buffer.concat(chunks,received);
      received += chunk.value.byteLength;
      if (received > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new AppError(413,"The request is too large.");
      }
      chunks.push(chunk.value);
    }
  } finally { reader.releaseLock(); }
}

export async function readJson(request:Request,maxBytes = 65_536):Promise<unknown> {
  const type = request.headers.get("content-type")?.split(";",1)[0].trim().toLowerCase();
  invariant(type === "application/json",415,"Submit this request as JSON.");
  return JSON.parse((await readBodyBytes(request,maxBytes)).toString("utf8"));
}

export async function readFormData(request:Request,maxBytes:number):Promise<FormData> {
  const type = request.headers.get("content-type");
  invariant(type?.toLowerCase().startsWith("multipart/form-data;"),415,"Submit the file as form data.");
  const bytes = await readBodyBytes(request,maxBytes);
  try { return await new Response(bytes,{ headers:{ "content-type":type! } }).formData(); }
  catch { throw new AppError(400,"The submitted file form could not be read."); }
}

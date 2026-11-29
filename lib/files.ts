import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { demoMode, requireEnv } from "./config";
import { scopedRead, transaction } from "./db";
import type { Actor } from "./domain";
import { appendAudit, deduplicate } from "./checkout";
import { invariant } from "./errors";
import { requireStore } from "./operations";

const storage = () => createClient(requireEnv("SUPABASE_URL"),requireEnv("SUPABASE_STORAGE_KEY"),{
  auth:{ autoRefreshToken:false,persistSession:false },
}).storage.from(requireEnv("SUPABASE_PRIVATE_BUCKET"));

const folder = () => process.env.DEMO_UPLOAD_DIRECTORY ?? path.join(process.cwd(),".demo","uploads");
const types = { pdf:"application/pdf",png:"image/png",jpg:"image/jpeg" };
type Extension = keyof typeof types;

function detectFile(bytes:Buffer): Extension | undefined {
  if (bytes.subarray(0,5).toString() === "%PDF-") return "pdf";
  if (bytes.subarray(0,8).equals(Buffer.from("89504e470d0a1a0a","hex"))) return "png";
  if (bytes.subarray(0,3).equals(Buffer.from("ffd8ff","hex"))) return "jpg";
}

export async function attachFile(actor:Actor, purpose:"merchant"|"proof", entity:string, label:string, file:File, idempotencyKey:string) {
  invariant(file.size > 0 && file.size <= 4*1024*1024,413,"Choose a file up to 4 MB.");
  const bytes = Buffer.from(await file.arrayBuffer());
  const extension = detectFile(bytes);
  invariant(extension,400,"Choose a PDF, PNG or JPEG file.");
  const digest = createHash("sha256").update(bytes).digest("hex");
  return transaction(tx => deduplicate(tx,actor,`file-${purpose}`,idempotencyKey,{entity,label,digest},async () => {
    if (purpose === "merchant") {
      await requireStore(tx,actor,entity);
      await tx.run("SELECT id FROM stores WHERE id=$1 FOR UPDATE",[entity]);
      invariant(!await tx.one(`SELECT 1 FROM store_verification_documents WHERE store_id=$1 AND lower(document_type)=lower($2)
        AND verification_status='pending'`,[entity,label]),409,"This type of document is already awaiting review.");
    } else {
      invariant(actor.role === "delivery",403,"This action requires delivery access.");
      await tx.run("SELECT id FROM orders WHERE id=$1 FOR UPDATE",[entity]);
      invariant(await tx.one("SELECT 1 FROM delivery_tasks WHERE order_id=$1 AND worker_id=$2 AND status='out_for_delivery'",[entity,actor.id]),
        403,"You can attach proof to your active delivery.");
    }
    const id = randomUUID();
    const key = `${purpose}-${id}.${extension}`;
    if (demoMode()) {
      await mkdir(folder(),{ recursive:true });
      await writeFile(path.join(folder(),key),bytes,{ flag:"wx",mode:0o600 });
    } else {
      const { error } = await storage().upload(key,bytes,{ contentType:types[extension],upsert:false });
      invariant(!error,502,"Private file storage could not save this file.");
    }
    if (purpose === "merchant") {
      await tx.run("INSERT INTO store_verification_documents(id,store_id,document_type,file_url) VALUES($1,$2,$3,$4)",[id,entity,label,key]);
    } else {
      await tx.run("UPDATE delivery_tasks SET proof_file_path=$2 WHERE order_id=$1",[entity,key]);
    }
    await appendAudit(tx,actor,`${purpose}.file_attached`,entity,{ fileId:id });
    return { id };
  }));
}

export async function downloadFile(actor:Actor, purpose:"merchant"|"proof", id:string) {
  const record = await scopedRead(actor,tx => purpose === "merchant"
    ? tx.one<{ key:string }>("SELECT file_url AS key FROM store_verification_documents WHERE id=$1 AND (kirana_role()='admin' OR kirana_store(store_id))",[id])
    : tx.one<{ key:string }>("SELECT proof_file_path AS key FROM delivery_tasks WHERE order_id=$1 AND (kirana_role()<>'delivery' OR status IN ('assigned','accepted','out_for_delivery'))",[id]));
  const key = record?.key;
  invariant(key && new RegExp(`^${purpose}-[a-f0-9-]{36}\\.(pdf|png|jpg)$`).test(key),404,"No file is attached to this record.");
  let bytes:Uint8Array<ArrayBuffer>;
  if (demoMode()) {
    try { bytes = Uint8Array.from(await readFile(path.join(folder(),key))); }
    catch { invariant(false,404,"This file is unavailable."); }
  } else {
    const { data,error } = await storage().download(key);
    invariant(data && !error,404,"This file is unavailable.");
    bytes = new Uint8Array(await data.arrayBuffer());
  }
  const extension = key.slice(key.lastIndexOf(".")+1) as Extension;
  return new Response(bytes,{ headers:{
    "content-type":types[extension],"content-disposition":`attachment; filename="${purpose}.${extension}"`,
    "x-content-type-options":"nosniff","cache-control":"private, no-store",
  } });
}

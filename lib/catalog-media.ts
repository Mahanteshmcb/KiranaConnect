import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { appendAudit, deduplicate } from "./checkout";
import { demoMode, requireEnv } from "./config";
import { transaction, type Sql } from "./db";
import type { Actor } from "./domain";
import { AppError, invariant } from "./errors";
import { requireStore } from "./operations";

const directory = () => process.env.DEMO_UPLOAD_DIRECTORY ?? path.join(process.cwd(),".demo","uploads");
const storage = () => createClient(requireEnv("SUPABASE_URL"),requireEnv("SUPABASE_STORAGE_KEY"),{
  auth:{ autoRefreshToken:false,persistSession:false },
}).storage.from(requireEnv("SUPABASE_PRIVATE_BUCKET"));
const key = (id:string) => `catalog-${id}.webp`;

export async function catalogStoreAccess(tx:Sql,actor:Actor,storeId:string) {
  if (actor.role === "admin") {
    invariant(await tx.one("SELECT 1 FROM stores WHERE id=$1",[storeId]),404,"This store does not exist.");
  } else await requireStore(tx,actor,storeId,"inventory");
}

export async function uploadCatalogImage(actor:Actor,storeId:string | null,file:File,replay:string) {
  invariant(actor.role === "admin" || actor.role === "retailer",403,"Catalog image access requires a retailer or administrator.");
  invariant(actor.role === "admin" || storeId,403,"Choose one of your stores.");
  invariant(file.size > 0 && file.size <= 4*1024*1024,413,"Choose a product image up to 4 MB.");
  const bytes = Buffer.from(await file.arrayBuffer());
  const digest = createHash("sha256").update(bytes).digest("hex");
  let webp:Buffer;
  try {
    const image = sharp(bytes,{ limitInputPixels:20_000_000, failOn:"error" });
    const meta = await image.metadata();
    if (!["jpeg","png","webp"].includes(meta.format ?? "")) throw new Error("Unsupported image");
    webp = await image.rotate().resize({ width:1000,height:1000,fit:"inside",withoutEnlargement:true }).webp({ quality:84 }).toBuffer();
  } catch { throw new AppError(400,"Choose a valid JPG, PNG or WebP image."); }
  return transaction(async tx => {
    if (storeId) await catalogStoreAccess(tx,actor,storeId);
    return deduplicate(tx,actor,"catalog-image-upload",replay,{ storeId,digest },async () => {
      const id = randomUUID();
      if (demoMode()) {
        await mkdir(directory(),{ recursive:true });
        await writeFile(path.join(directory(),key(id)),webp,{ flag:"wx",mode:0o600 });
      } else {
        const result = await storage().upload(key(id),webp,{ contentType:"image/webp",upsert:false });
        invariant(!result.error,502,"The image could not be saved.");
      }
      await tx.run("INSERT INTO catalog_images(id,uploaded_by,store_id,checksum) VALUES($1,$2,$3,$4)",[id,actor.id,storeId,digest]);
      return { id };
    });
  });
}

export async function verifyImageOwnership(tx:Sql,actor:Actor,id:string | null,storeId:string | null) {
  if (!id) return;
  const asset = await tx.one<{ uploaded_by:string;store_id:string | null }>(
    "SELECT uploaded_by,store_id FROM catalog_images WHERE id=$1",[id]);
  invariant(asset && asset.uploaded_by === actor.id && asset.store_id === storeId,403,"Choose an image uploaded for this catalog record.");
}

async function verifyGalleryImage(tx:Sql,actor:Actor,id:string,storeId:string | null,target:{ productId?:string;storeProductId?:string }) {
  const asset = await tx.one<{ uploaded_by:string;store_id:string | null }>(
    "SELECT uploaded_by,store_id FROM catalog_images WHERE id=$1",[id]);
  invariant(target.productId || target.storeProductId,403,"Choose a product to update.");
  const alreadyAttached = target.storeProductId
    ? await tx.one("SELECT 1 FROM catalog_product_images WHERE store_product_id=$1 AND image_id=$2",[target.storeProductId,id])
    : await tx.one("SELECT 1 FROM catalog_product_images WHERE product_id=$1 AND image_id=$2",[target.productId,id]);
  invariant(asset && ((asset.uploaded_by === actor.id && asset.store_id === storeId) || alreadyAttached),
    403,"Choose photos uploaded for this product or already attached to it.");
}

export async function setCatalogImage(tx:Sql,actor:Actor,input:{ id:string; storeId?:string; imageId:string | null; version:number }) {
  return setCatalogImages(tx,actor,{ ...input,imageIds:input.imageId ? [input.imageId] : [] });
}

export async function setCatalogImages(tx:Sql,actor:Actor,input:{ id:string; storeId?:string; imageIds:string[]; version:number }) {
  const { id,storeId,imageIds,version } = input;
  invariant(imageIds.length <= 8 && new Set(imageIds).size === imageIds.length,400,"Choose up to eight different product photos.");
  if (storeId) {
    await catalogStoreAccess(tx,actor,storeId);
    for (const imageId of imageIds) await verifyGalleryImage(tx,actor,imageId,storeId,{ storeProductId:id });
  } else {
    invariant(actor.role === "admin",403,"Only administrators can change global catalog photos.");
    for (const imageId of imageIds) await verifyGalleryImage(tx,actor,imageId,null,{ productId:id });
  }
  const primaryImage = imageIds[0] ?? null;
  const changed = storeId ? await tx.one(`UPDATE store_products SET image_override_id=$3,updated_at=now(),version=version+1
    WHERE id=$1 AND store_id=$2 AND version=$4 AND archived_at IS NULL RETURNING id`,[id,storeId,primaryImage,version])
    : await tx.one(`UPDATE products SET default_image_id=$2,version=version+1
      WHERE id=$1 AND version=$3 AND archived_at IS NULL RETURNING id`,[id,primaryImage,version]);
  invariant(changed,409,"The catalog record changed. Refresh and try again.","STALE_IMAGE");
  if (storeId) {
    await tx.run("DELETE FROM catalog_product_images WHERE store_product_id=$1",[id]);
    for (const [position,imageId] of imageIds.entries()) {
      await tx.run("INSERT INTO catalog_product_images(store_product_id,image_id,position) VALUES($1,$2,$3)",[id,imageId,position]);
    }
  } else {
    await tx.run("DELETE FROM catalog_product_images WHERE product_id=$1",[id]);
    for (const [position,imageId] of imageIds.entries()) {
      await tx.run("INSERT INTO catalog_product_images(product_id,image_id,position) VALUES($1,$2,$3)",[id,imageId,position]);
    }
  }
  await appendAudit(tx,actor,storeId ? "catalog.store_image" : "catalog.default_image",id,{ storeId,imageIds });
  return { id };
}

export async function fetchCatalogImage(id:string,actor:Actor | null) {
  const access = await transaction(async tx => {
    const asset = await tx.one<{ uploaded_by:string;store_id:string | null }>("SELECT uploaded_by,store_id FROM catalog_images WHERE id=$1",[id]);
    invariant(asset,404,"Product image not found.");
    const isPublic = !!await tx.one(`SELECT 1 FROM store_products sp JOIN products p ON p.id=sp.product_id
      JOIN stores s ON s.id=sp.store_id JOIN categories c ON c.id=p.category_id
      WHERE s.is_active AND s.accepting_orders AND sp.is_available AND sp.archived_at IS NULL AND p.archived_at IS NULL AND c.archived_at IS NULL
      AND (sp.image_override_id=$1 OR (sp.image_override_id IS NULL AND
        (p.default_image_id=$1 OR EXISTS (SELECT 1 FROM catalog_product_images i WHERE i.image_id=$1 AND i.product_id=p.id)))
        OR EXISTS (SELECT 1 FROM catalog_product_images i WHERE i.image_id=$1 AND i.store_product_id=sp.id)) LIMIT 1`,[id]);
    if (isPublic || actor?.role === "admin") return isPublic;
    if (actor?.role === "retailer") {
      if (await tx.one(`SELECT 1 FROM products p WHERE p.archived_at IS NULL AND
        (p.default_image_id=$1 OR EXISTS (SELECT 1 FROM catalog_product_images i WHERE i.product_id=p.id AND i.image_id=$1))`,[id])) return false;
      if (asset.store_id) {
        await requireStore(tx,actor,asset.store_id,"inventory");
        return false;
      }
    }
    throw new AppError(404,"Product image not found.");
  });
  let data:Uint8Array<ArrayBuffer>;
  if (demoMode()) {
    try { data = Uint8Array.from(await readFile(path.join(directory(),key(id)))); }
    catch { throw new AppError(404,"Product image not found."); }
  } else {
    const result = await storage().download(key(id));
    invariant(result.data && !result.error,404,"Product image not found.");
    data = new Uint8Array(await result.data.arrayBuffer());
  }
  return new Response(data,{ headers:{
    "content-type":"image/webp","x-content-type-options":"nosniff","cache-control":access && !actor ? "public,max-age=60" : "private,no-store",
  } });
}

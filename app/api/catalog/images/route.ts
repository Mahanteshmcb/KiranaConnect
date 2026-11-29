import { z } from "zod";
import { getActor } from "@/lib/auth";
import { invariant } from "@/lib/errors";
import { failed,idempotencyKey,privateCache,readFormData,readJson,sameOrigin } from "@/lib/http";
import { setCatalogImages,uploadCatalogImage } from "@/lib/catalog-media";
import { transaction } from "@/lib/db";
import { deduplicate } from "@/lib/checkout";

export const runtime = "nodejs";

export async function POST(request:Request) {
  try {
    sameOrigin(request);
    const key = idempotencyKey(request);
    const actor = await getActor();
    invariant(actor,401,"Sign in to manage catalog images.");
    const form = await readFormData(request,4_300_000);
    const store = z.uuid().nullable().parse(form.get("storeId"));
    const file = form.get("file");
    invariant(file instanceof File,400,"Select a product image.");
    return Response.json(await uploadCatalogImage(actor,store,file,key),{ headers:privateCache });
  } catch (error) { return failed(error); }
}

export async function PATCH(request:Request) {
  try {
    sameOrigin(request);
    const key = idempotencyKey(request);
    const actor = await getActor();
    invariant(actor,401,"Sign in to manage catalog images.");
    const body = await readJson(request,16_384);
    const input = z.union([
      z.object({ id:z.uuid(),storeId:z.uuid().optional(),imageIds:z.array(z.uuid()).max(8),version:z.number().int().positive() }),
      z.object({ id:z.uuid(),storeId:z.uuid().optional(),imageId:z.uuid().nullable(),version:z.number().int().positive() })
        .transform(({ imageId,...rest })=>({ ...rest,imageIds:imageId ? [imageId] : [] })),
    ]).parse(body);
    const result = await transaction(tx => deduplicate(tx,actor,"catalog-image-set",key,input,() => setCatalogImages(tx,actor,input)));
    return Response.json(result,{ headers:privateCache });
  } catch (error) { return failed(error); }
}

import { z } from "zod";
import { getActor } from "@/lib/auth";
import { failed,privateCache } from "@/lib/http";
import { lookupStorefrontProduct } from "@/lib/storefront";

export const dynamic = "force-dynamic";

export async function GET(request:Request,{ params }:{ params:Promise<{ id:string }> }) {
  try {
    const store = z.uuid().parse(new URL(request.url).searchParams.get("store"));
    const id = z.uuid().parse((await params).id);
    return Response.json(await lookupStorefrontProduct(await getActor(),store,id),{ headers:privateCache });
  } catch (error) { return failed(error); }
}

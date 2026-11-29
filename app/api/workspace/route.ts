import { z } from "zod";
import { getActor } from "@/lib/auth";
import { failed, privateCache, readJson, sameOrigin } from "@/lib/http";
import { readWorkspace } from "@/lib/workspace";
import { uuid } from "@/lib/actions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const storeKey = z.union([uuid,z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(70)]);
const basketKey = storeKey.or(z.literal(""));

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const store = params.get("store");
    const order = params.get("order");
    const basket = params.get("basket");
    return Response.json(await readWorkspace(await getActor(),store ? storeKey.parse(store) : undefined,undefined,
      order ? uuid.parse(order) : undefined,basket===null ? undefined : basketKey.parse(basket)),{ headers:privateCache });
  } catch (error) { return failed(error); }
}

export async function POST(request:Request) {
  try {
    sameOrigin(request);
    const input = z.object({
      store:storeKey.optional(),order:uuid.optional(),basket:basketKey.optional(),lat:z.number().min(-90).max(90),lon:z.number().min(-180).max(180),
    }).parse(await readJson(request,2048));
    return Response.json(await readWorkspace(await getActor(),input.store,{ lat:input.lat,lon:input.lon },input.order,input.basket),{ headers:privateCache });
  } catch (error) { return failed(error); }
}

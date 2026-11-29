import { z } from "zod";
import { getActor } from "@/lib/auth";
import { invariant } from "@/lib/errors";
import { failed, privateCache } from "@/lib/http";
import { quoteSavedAddress } from "@/lib/delivery-pricing";

export const dynamic = "force-dynamic";

export async function GET(request:Request) {
  try {
    const params = new URL(request.url).searchParams;
    const store = z.uuid().parse(params.get("store"));
    const address = z.uuid().parse(params.get("address"));
    const actor = await getActor();
    invariant(actor,401,"Sign in to check delivery for an address.");
    return Response.json(await quoteSavedAddress(actor,store,address),{ headers:privateCache });
  } catch (error) { return failed(error); }
}

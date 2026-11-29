import { getActor } from "@/lib/auth";
import { invariant } from "@/lib/errors";
import { failed, idempotencyKey, privateCache, readJson, sameOrigin } from "@/lib/http";
import { catalogFilters, catalogMutationSchema } from "@/lib/catalog-schemas";
import { readCatalog } from "@/lib/catalog";
import { executeCatalogMutation } from "@/lib/catalog-mutations";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const actor = await getActor();
    invariant(actor,401,"Sign in before continuing.");
    const filters = catalogFilters.parse(Object.fromEntries(new URL(request.url).searchParams));
    return Response.json(await readCatalog(actor,filters),{ headers:privateCache });
  } catch (error) { return failed(error); }
}

export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const key = idempotencyKey(request);
    const actor = await getActor();
    invariant(actor,401,"Sign in before continuing.");
    const input = catalogMutationSchema.parse(await readJson(request,32_768));
    const result = await executeCatalogMutation(actor,input,key);
    return Response.json(result,{ headers:privateCache });
  } catch (error) { return failed(error); }
}

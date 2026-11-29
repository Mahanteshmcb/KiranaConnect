import { getActor } from "@/lib/auth";
import { demoMode } from "@/lib/config";
import { executeAction, actionSchema } from "@/lib/actions";
import { failed, idempotencyKey, privateCache, readJson, sameOrigin } from "@/lib/http";
import { invariant } from "@/lib/errors";
import { runJobs } from "@/lib/payments";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const key = idempotencyKey(request);
    const input = actionSchema.parse(await readJson(request));
    const actor = await getActor();
    invariant(actor,401,"Sign in before continuing.");
    const response = await executeAction(actor,input,key);
    if (demoMode() && !["cart","reorder","address","address-default","address-remove","notice-read","start-payment"].includes(input.kind)) {
      try { await runJobs(true); } catch (error) { console.error("Demo background jobs", error); }
    }
    return Response.json(response,{ headers:privateCache });
  } catch (error) { return failed(error); }
}

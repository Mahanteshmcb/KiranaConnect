import { handleWebhook } from "@/lib/payments";
import { failed, privateCache, readBodyBytes } from "@/lib/http";
import { invariant } from "@/lib/errors";
import { demoMode } from "@/lib/config";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    invariant(!demoMode(),404,"Webhooks are disabled in the local demo.");
    const signature = request.headers.get("x-razorpay-signature");
    const event = request.headers.get("x-razorpay-event-id");
    invariant(signature && /^[a-f0-9]{64}$/i.test(signature) && event && /^[A-Za-z0-9_-]{1,200}$/.test(event),
      400,"Valid webhook headers are required.");
    const body = await readBodyBytes(request,300_000);
    return Response.json(await handleWebhook(body,signature.toLowerCase(),event),{ headers:privateCache });
  } catch (error) { return failed(error); }
}

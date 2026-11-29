import { constantEqual } from "@/lib/auth";
import { runJobs } from "@/lib/payments";
import { failed, privateCache } from "@/lib/http";
import { invariant } from "@/lib/errors";
import { demoMode, requireEnv } from "@/lib/config";

export const runtime = "nodejs";
export const maxDuration = 90;

export async function POST(request: Request) {
  try {
    const supplied = request.headers.get("authorization") ?? "";
    invariant(constantEqual(supplied,`Bearer ${requireEnv("CRON_SECRET")}`),401,"Unauthorized.");
    const result = await runJobs(demoMode());
    return Response.json(result,{ status:result.errors ? 502 : 200,headers:privateCache });
  } catch (error) { return failed(error); }
}

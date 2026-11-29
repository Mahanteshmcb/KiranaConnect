import { getActor } from "@/lib/auth";
import { invariant } from "@/lib/errors";
import { failed, privateCache } from "@/lib/http";
import { readSubstitutionCandidates, substitutionQuery } from "@/lib/substitution-candidates";

export const runtime = "nodejs";

export async function GET(request:Request) {
  try {
    const actor = await getActor();
    invariant(actor,401,"Sign in before continuing.");
    const filters = substitutionQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
    return Response.json(await readSubstitutionCandidates(actor,filters),{ headers:privateCache });
  } catch (error) { return failed(error); }
}

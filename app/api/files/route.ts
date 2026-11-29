import { z } from "zod";
import { getActor } from "@/lib/auth";
import { invariant } from "@/lib/errors";
import { attachFile, downloadFile } from "@/lib/files";
import { failed, idempotencyKey, privateCache, readFormData, sameOrigin } from "@/lib/http";

const purposeSchema = z.enum(["merchant","proof"]);
const uuid = z.uuid();

export const runtime = "nodejs";

export async function POST(request:Request) {
  try {
    sameOrigin(request);
    const actor = await getActor();
    invariant(actor,401,"Sign in before continuing.");
    const key = idempotencyKey(request);
    const fields = await readFormData(request,4_300_000);
    const file = fields.get("file");
    const purpose = purposeSchema.parse(fields.get("purpose"));
    const entity = uuid.parse(fields.get("id"));
    const label = z.string().trim().min(1).max(120).parse(fields.get("label"));
    invariant(file instanceof File,400,"Select a file.");
    return Response.json(await attachFile(actor,purpose,entity,label,file,key),{ headers:privateCache });
  } catch (error) { return failed(error); }
}

export async function GET(request:Request) {
  try {
    const actor = await getActor();
    invariant(actor,401,"Sign in before continuing.");
    const params = new URL(request.url).searchParams;
    return await downloadFile(actor,purposeSchema.parse(params.get("purpose")),uuid.parse(params.get("id")));
  } catch (error) { return failed(error); }
}

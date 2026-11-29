import { transaction } from "@/lib/db";
import { failed } from "@/lib/http";

export const dynamic = "force-dynamic";
export async function GET() {
  try {
    await transaction(tx => tx.one("SELECT 1 FROM profiles LIMIT 1"));
    return Response.json({ status:"ok" });
  } catch (error) { return failed(error); }
}

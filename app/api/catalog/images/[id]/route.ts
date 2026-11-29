import { z } from "zod";
import { getActor } from "@/lib/auth";
import { fetchCatalogImage } from "@/lib/catalog-media";
import { failed } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_:Request,{ params }:{ params:Promise<{ id:string }> }) {
  try {
    return await fetchCatalogImage(z.uuid().parse((await params).id),await getActor());
  } catch (error) { return failed(error); }
}

import { z } from "zod";
import { getActor } from "@/lib/auth";
import { failed, privateCache } from "@/lib/http";
import { lookupStorefrontProducts } from "@/lib/storefront";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const price = z.string().regex(/^[0-9]{1,9}$/).transform(Number).optional();
const querySchema = z.object({
  store:z.uuid(), search:z.string().trim().max(100).optional(),
  category:z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(70).optional(),
  cursor:z.string().regex(/^[a-zA-Z0-9_-]+$/).max(1800).optional(),
  brand:z.string().trim().min(1).max(100).optional(), minPrice:price, maxPrice:price,
  inStock:z.literal("1").transform(() => true).optional(),
}).refine(({ minPrice,maxPrice })=>minPrice===undefined || maxPrice===undefined || minPrice<=maxPrice,
  "The maximum price must be at least the minimum price.");

export async function GET(request:Request) {
  try {
    const { searchParams } = new URL(request.url);
    const { store,...filters } = querySchema.parse(Object.fromEntries(searchParams));
    const page = await lookupStorefrontProducts(await getActor(),store,filters);
    return Response.json(page,{ headers:privateCache });
  } catch (error) { return failed(error); }
}

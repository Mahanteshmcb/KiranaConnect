import { z } from "zod";
import { catalogListingFilters, catalogStatuses } from "./catalog-types";

const id = z.uuid().transform(input => input.toLowerCase());
const amount = z.number().int().min(0).max(100_000_000);
const quantity = z.number().int().min(0).max(1_000_000);
const version = z.number().int().min(1).max(2_147_483_647);
const note = z.string().trim().min(1).max(800);
const name = z.string().trim().min(1).max(120);

export const catalogFilters = z.object({
  q: z.string().trim().max(120).default(""),
  brand: z.string().trim().max(120).default(""),
  categoryId: id.optional(),
  storeId: id.optional(),
  status: z.enum(catalogStatuses).default("active"),
  listing: z.enum(catalogListingFilters).default("all"),
  limit: z.coerce.number().int().min(1).max(100).default(24),
  cursor: z.string().min(1).max(7000).optional(),
}).strict();

const categoryFields = {
  name,
  slug: z.string().trim().min(2).max(70).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  parentId: id.nullish(),
  icon: z.enum(["carrot","apple","milk","wheat","beans","package","sandwich","cup-soda"]).optional(),
};
const productFields = {
  name,
  unit: z.string().trim().min(1).max(80),
  categoryId: id,
  barcode: z.string().trim().min(1).max(60).nullish(),
  brand: z.string().trim().min(1).max(120).nullish(),
  description:z.string().trim().min(1).max(2000).nullish(),
  manufacturer:z.string().trim().min(1).max(120).nullish(),
  countryOfOrigin:z.string().trim().min(1).max(100).nullish(),
  mrp: amount.nullish(),
};
const listingFields = { quantity, price: amount, available: z.boolean() };

export const catalogMutationSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("category-create"), ...categoryFields }),
  z.strictObject({ kind: z.literal("category-update"), id, version, ...categoryFields }),
  z.strictObject({ kind: z.enum(["category-archive","category-restore"]), id, version }),
  z.strictObject({ kind: z.literal("product-create"), ...productFields }),
  z.strictObject({ kind: z.literal("product-update"), id, version, ...productFields }),
  z.strictObject({ kind: z.enum(["product-archive","product-restore"]), id, version }),
  z.strictObject({ kind: z.literal("listings-add"), storeId: id, note, items: z.array(z.strictObject({ productId: id, ...listingFields })).min(1).max(100) }),
  z.strictObject({ kind: z.literal("listing-update"), storeId: id, id, version, note, ...listingFields }),
  z.strictObject({ kind: z.enum(["listing-archive","listing-restore"]), storeId: id, id, version, note }),
]);
export type CatalogQuery = z.infer<typeof catalogFilters>;
export type CatalogMutation = z.infer<typeof catalogMutationSchema>;

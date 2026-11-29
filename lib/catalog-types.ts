export const catalogStatuses = ["active", "archived", "all"] as const;
export const catalogListingFilters = ["all", "listed", "unlisted", "unavailable", "archived"] as const;
export type CatalogStatus = typeof catalogStatuses[number];
export type CatalogListingFilter = typeof catalogListingFilters[number];

export type CatalogCategory = {
  id: string;
  name: string;
  slug: string;
  icon: string;
  parent_id: string | null;
  sort_order: number;
  archived_at: string | null;
  version: number;
};

export type CatalogListing = {
  id: string;
  stock_quantity: number;
  reserved_quantity: number;
  image_override_id?:string | null;
  image_ids?:string[];
  selling_price_paise: number;
  is_available: boolean;
  archived_at: string | null;
  version: number;
  updated_at: string;
};

export type CatalogProduct = {
  id: string;
  name: string;
  base_unit: string;
  category_id: string;
  category_name: string;
  category_icon?: string;
  brand: string | null;
  barcode: string | null;
  mrp_paise: number | null;
  default_image_id?:string | null;
  image_ids?:string[];
  image_path?:string | null;
  description?:string | null;
  manufacturer?:string | null;
  country_of_origin?:string | null;
  source_name: string | null;
  source_record_id: string | null;
  source_url: string | null;
  source_license: string | null;
  archived_at: string | null;
  version: number;
  listing: CatalogListing | null;
};

export type CatalogStore = {
  id: string;
  name: string;
  locality: string;
  is_active: boolean;
};

export type CatalogPage = {
  items: CatalogProduct[];
  categories: CatalogCategory[];
  stores: CatalogStore[];
  storeId: string | null;
  nextCursor: string | null;
};

export function catalogTextQuery(input: string) {
  const tokens = input.match(/[\p{L}\p{M}\p{N}]+/gu)?.slice(0,10) ?? [];
  return tokens.map(token => `${token}:*`).join(" & ");
}

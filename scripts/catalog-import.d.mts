export type CatalogImportOptions = { directory?: string };
export type CatalogImportStats = {
  snapshotAt: string;
  source: string;
  considered: number;
  inserted: number;
  skippedExistingOrArchived: number;
  insertedCategories: number;
};
export function importCatalog(
  tx: { one<T>(query: string, params?: unknown[]): Promise<T | undefined> },
  options?: CatalogImportOptions,
): Promise<CatalogImportStats>;
export function loadCatalog(options?: CatalogImportOptions): Promise<{
  manifest: { inputRows: number; acceptedRows: number; source: { name: string; snapshotAt: string } };
  categories: { slug: string; name: string; icon: string; rows: number }[];
  products: { barcode: string; name: string; brand: string | null; base_unit: string; category: string; source_record_id: string; source_url: string }[];
}>;

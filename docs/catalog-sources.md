# Open product catalog

The catalog is a collection of public product reference records. Each store decides which products it carries and records its own verified MRP, selling price, stock and availability. The importer creates global catalog records and categories. It creates no store listings and supplies no prices, inventory, tax rates, nutrition claims or images. Imported products therefore use a category placeholder until an operator adds an authorized product photo.

## India grocery snapshot

The included grocery data contains **12,147 distinct GTINs in 18 categories** from 25,209 India-market records in the PackSense release of 3 November 2026. The release derives from Open Food Facts contributors. The repository pins the upstream revision and SHA-256 in `data/catalog/manifest.json`. [Dataset card](https://huggingface.co/datasets/PackSense/packsense-india) · [Pinned release manifest](https://huggingface.co/datasets/PackSense/packsense-india/blob/78b27c016af681e589795988da447ca37ac5ea75/release_manifest.json)

- The importer keeps validated GTINs, usable product names and records present in the release. It excludes flagged source errors, clearly out-of-scope product types, unsupported categories and equivalent GTINs.
- Structured source taxonomy maps 8,216 records to the starter categories. Conservative product-name patterns map the other 3,931. Category assignments and metadata remain subject to catalog review.
- The extract retains a brand where available and suitable. 6,453 entries have an explicit package quantity and unit. The other entries display **Pack** until an operator verifies and records the real label.
- Each imported record carries the source name, source identifier, product link and license. The record comes from crowdsourced reference data. Verify the GTIN, brand, unit, category and current package label before enabling a listing. [Open Food Facts terms](https://world.openfoodfacts.org/terms-of-use)

## Rebuild and import

On a disposable or staging database, apply migrations before importing. Confirm which connection is configured before running the database import.

```sh
python3 scripts/catalog-prepare.py --download
node scripts/catalog-import.mjs --dry-run
npm run db:migrate
node --env-file-if-exists=.env.local scripts/catalog-import.mjs
```

Use `--input /path/to/india_products.csv` in place of `--download` when the pinned source is already available locally. The rebuild validates the original byte length and SHA-256, then emits a deterministic compressed JSON Lines archive and manifest. The import validates both archive checksums, metadata bounds and unique equivalent GTINs before performing database inserts in one transaction. The dry run reads the archive only. The database CLI uses `DATABASE_MIGRATION_URL` or `DATABASE_URL`.

Repeat imports skip existing source records, existing barcodes and archived categories. The importer preserves operator edits, listing decisions and historical orders. To approve upstream changes to an existing product, review and update the global catalog record through the administration workflow.

In the UI, an administrator reviews or edits a global record. A retailer with inventory permissions selects it for a store, verifies its package data, and enters seller-specific listing values. Keep unreviewed products unlisted until the store has verified the package and commercial details.

## Attribution and redistribution

Contains data from Open Food Facts contributors, via PackSense, under the Open Database License 1.0. Individual data contents are available under the Database Contents License 1.0. The license notices and the downloadable machine-readable snapshot are included with the project. The route `/api/catalog/open-data` serves the bundled snapshot and license material independently of store, customer and order records. [Open Food Facts reuse terms](https://world.openfoodfacts.org/terms-of-use) · [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) · [DbCL 1.0](https://opendatacommons.org/licenses/dbcl/1-0/)

- Keep attribution and license notices visible where open records are displayed and bundled with redistributed data. Preserve per-record provenance when correcting a sourced record.
- Review the ODbL obligations for any public use or distribution of a later derivative database. The bundled snapshot is the initial extract. It does not capture subsequent administrator edits. Establish a way to provide the applicable machine-readable derivative or alterations under the license before publishing those changes.
- Keep public-source records and their export independent from customer, order, payment and store inventory records. Review any proposed combination with supplier or other proprietary product catalogs before production or redistribution.
- The snapshot contains no source images, logos or packaging artwork. Source image terms and third-party rights require separate review before adding images. Use authorized merchant-supplied imagery where applicable. [Open Food Facts image terms](https://world.openfoodfacts.org/terms-of-use)

## Product photo galleries

Administrators can upload up to eight licensed photos for a shared product. Retailers can upload up to eight photos for a store listing; a store gallery replaces the shared gallery for that store, and clearing it restores the shared photos. The storefront supports previous/next controls and touch swipes. Uploads are re-encoded to WebP and stored privately; the app exposes an image only when an approved listing makes it public. The source snapshot does not contain photo URLs, and the importer does not hotlink third-party images.

## Add a feed safely

Record the authorization, provenance, version, checksum, geography, update cadence, categories and field ownership before importing a new feed. Run a dry import with conflict reporting, assess sample accuracy and duplicate GTINs, and confirm what the application can display or redistribute. Marketplace search visibility alone does not authorize a catalog export. For verified industry or distributor feeds, request the right to use and redistribute the exact product fields and images required by the store workflow.

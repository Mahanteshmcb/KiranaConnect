import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const catalogFilename = "india-products.jsonl.gz";
const maxCompressedBytes = 8 * 1024 * 1024;
const maxUncompressedBytes = 48 * 1024 * 1024;
const maxRecords = 100_000;
const batchSize = 300;
const sourceName = "Open Food Facts";
const license = "ODbL-1.0";
const sourceLink = "https://world.openfoodfacts.org/product/";

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function requireData(assertion, message) {
  if (!assertion) throw new Error(`Invalid catalog snapshot. ${message}`);
}

function cleanField(value, max) {
  return typeof value === "string" && value.length > 0 && value.length <= max &&
    value.trim() === value && !/[\u0000-\u001f\u007f]/u.test(value);
}

function isValidGtin(barcode) {
  if (typeof barcode !== "string" || !/^(?:[0-9]{8}|[0-9]{12,14})$/.test(barcode) || !/[1-9]/.test(barcode)) return false;
  const digits = [...barcode].reverse();
  return digits.reduce((sum, digit, index) => sum + Number(digit) * (index % 2 === 0 ? 1 : 3), 0) % 10 === 0;
}

async function boundedFile(filename, maximum) {
  requireData((await stat(filename)).size <= maximum, `File exceeds its size limit (${basename(filename)}).`);
  const bytes = await readFile(filename);
  requireData(bytes.length <= maximum, `File exceeds its size limit (${basename(filename)}).`);
  return bytes;
}

export async function loadCatalog({ directory = join(process.cwd(), "data", "catalog") } = {}) {
  const manifest = JSON.parse(await boundedFile(join(directory, "manifest.json"), 128 * 1024));
  requireData(manifest.formatVersion === 1 && manifest.catalog === catalogFilename, "Unknown file format.");
  requireData(manifest.source?.name === sourceName && manifest.source?.license === license &&
    manifest.source?.recordBaseUrl === sourceLink, "Unexpected source or licence.");
  requireData(Number.isInteger(manifest.acceptedRows) && manifest.acceptedRows > 0 &&
    manifest.acceptedRows <= maxRecords, "Unexpected record count.");
  requireData(Array.isArray(manifest.categories) && manifest.categories.length > 0 &&
    manifest.categories.length <= 100, "Invalid category index.");
  const categories = new Map();
  for (const item of manifest.categories) {
    requireData(cleanField(item.slug, 70) && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.slug) &&
      cleanField(item.name, 120) && cleanField(item.icon, 40) && Number.isInteger(item.rows) &&
      item.rows > 0 && !categories.has(item.slug), "Invalid or duplicate category.");
    categories.set(item.slug, { ...item, observed: 0 });
  }

  const compressed = await boundedFile(join(directory, catalogFilename), maxCompressedBytes);
  requireData(sha256(compressed) === manifest.catalogSha256, "Compressed checksum does not match.");
  const bytes = gunzipSync(compressed, { maxOutputLength: maxUncompressedBytes });
  requireData(sha256(bytes) === manifest.jsonlSha256, "Uncompressed checksum does not match.");
  const lines = new TextDecoder("utf-8", { fatal: true }).decode(bytes).trimEnd().split("\n");
  requireData(lines.length === manifest.acceptedRows, "Record count does not match.");
  const barcodes = new Set();
  const products = lines.map((line, index) => {
    const row = JSON.parse(line);
    const category = categories.get(row.category);
    requireData(isValidGtin(row.barcode) && row.sourceId === row.barcode && cleanField(row.name, 120) &&
      (row.brand === null || cleanField(row.brand, 120)) && cleanField(row.baseUnit, 40) && category,
    `Unexpected values in row ${index + 1}.`);
    const canonical = row.barcode.padStart(14, "0");
    requireData(!barcodes.has(canonical), `Duplicate equivalent GTIN in row ${index + 1}.`);
    barcodes.add(canonical);
    category.observed++;
    return {
      barcode: row.barcode, name: row.name, brand: row.brand, base_unit: row.baseUnit, category: row.category,
      source_record_id: row.sourceId, source_url: sourceLink + row.sourceId,
    };
  });
  for (const category of categories.values()) {
    requireData(category.observed === category.rows, `Counts for category "${category.slug}" do not match.`);
  }
  return { manifest, categories: manifest.categories, products };
}

/** The caller owns the transaction. Repeat imports preserve all existing rows and decisions. */
export async function importCatalog(tx, options) {
  const { manifest, categories, products } = await loadCatalog(options);
  const created = await tx.one(`
    WITH created AS (
      INSERT INTO categories(name, slug, icon, sort_order)
      SELECT item.name, item.slug, item.icon, 100
      FROM jsonb_to_recordset($1::jsonb) item(name text, slug text, icon text)
      ON CONFLICT (slug) DO NOTHING RETURNING id
    )
    SELECT count(*)::int AS inserted FROM created`, [JSON.stringify(categories)]);
  let inserted = 0;
  for (let offset = 0; offset < products.length; offset += batchSize) {
    const result = await tx.one(`
      WITH added AS (
        INSERT INTO products(category_id, barcode, name, base_unit, brand, source_name,
          source_record_id, source_url, source_license, mrp_paise)
        SELECT category.id, source.barcode, source.name, source.base_unit, source.brand, $2::text,
          source.source_record_id, source.source_url, $3::text, NULL
        FROM jsonb_to_recordset($1::jsonb) source(category text, barcode text, name text, base_unit text,
          brand text, source_record_id text, source_url text)
        JOIN categories category ON category.slug=source.category AND category.archived_at IS NULL
        ON CONFLICT DO NOTHING RETURNING id
      )
      SELECT count(*)::int AS inserted FROM added`,
    [JSON.stringify(products.slice(offset, offset + batchSize)), sourceName, license]);
    inserted += result.inserted;
  }
  return {
    snapshotAt: manifest.source.snapshotAt, source: sourceName, considered: products.length,
    inserted, skippedExistingOrArchived: products.length - inserted, insertedCategories: created.inserted,
  };
}

async function main(args) {
  if (args.some(arg => arg !== "--dry-run") || args.length > 1) {
    throw new Error("Usage: node scripts/catalog-import.mjs [--dry-run]");
  }
  if (args.includes("--dry-run")) {
    const { manifest } = await loadCatalog();
    console.log(JSON.stringify({ validated: manifest.acceptedRows, categories: manifest.categories.length,
      inputRows: manifest.inputRows, snapshotAt: manifest.source.snapshotAt, catalogSha256: manifest.catalogSha256 }, null, 2));
    return;
  }

  const connection = process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_URL;
  if (!connection) throw new Error("Set DATABASE_MIGRATION_URL or DATABASE_URL and apply database migrations first.");
  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: connection, application_name: "kirana-catalog-import" });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(82410263)");
    const result = await importCatalog({ one: async (query, params) => (await client.query(query, params)).rows[0] });
    await client.query("COMMIT");
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

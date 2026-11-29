import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import pg from "pg";

const connectionString = process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_URL;
if (!connectionString) throw new Error("Set DATABASE_MIGRATION_URL or DATABASE_URL.");
const directory = new URL("../database/",import.meta.url);
const files = (await readdir(directory)).filter(file => /^\d{3}_.+\.sql$/.test(file)).sort();
const client = new pg.Client({ connectionString });
await client.connect();
try {
  await client.query("SELECT pg_advisory_lock(485292163)");
  await client.query(`CREATE TABLE IF NOT EXISTS kirana_schema_migrations (
    name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
  for (const name of files) {
    const statement = await readFile(fileURLToPath(new URL(name,directory)),"utf8");
    const hash = createHash("sha256").update(statement).digest("hex");
    const existing = await client.query("SELECT sha256 FROM kirana_schema_migrations WHERE name=$1",[name]);
    if (existing.rows[0]) {
      if (existing.rows[0].sha256 !== hash) throw new Error(`Applied migration changed: ${name}`);
      continue;
    }
    await client.query("BEGIN");
    try {
      await client.query(statement);
      await client.query("INSERT INTO kirana_schema_migrations(name,sha256) VALUES($1,$2)",[name,hash]);
      await client.query("COMMIT");
      console.log(`Applied ${name}`);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  }
} finally {
  await client.end();
}

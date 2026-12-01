import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { hostedDatabaseUrl } from "./database-tls.mjs";
import { migrationHashes, releaseMigrationNames } from "./release-migrations.mjs";

const hosted = ["staging","production"].includes(process.env.KIRANA_ENVIRONMENT);
if (hosted && !process.env.DATABASE_MIGRATION_URL) throw new Error("Hosted migrations require DATABASE_MIGRATION_URL.");
const connectionString = process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_URL;
if (!connectionString) throw new Error("Set DATABASE_MIGRATION_URL or DATABASE_URL.");
const directory = new URL("../database/",import.meta.url);
const files = releaseMigrationNames(await readdir(directory));
const client = new pg.Client({ connectionString: hosted ? hostedDatabaseUrl(connectionString).href : connectionString });
await client.connect();
try {
  await client.query("SELECT pg_advisory_lock(485292163)");
  await client.query(`CREATE TABLE IF NOT EXISTS kirana_schema_migrations (
    name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
  const pending = [];
  for (const name of files) {
    const statement = await readFile(fileURLToPath(new URL(name,directory)),"utf8");
    const hash = migrationHashes(statement);
    const existing = await client.query("SELECT sha256 FROM kirana_schema_migrations WHERE name=$1",[name]);
    if (existing.rows[0]) {
      if (!hash.matches(existing.rows[0].sha256)) throw new Error(`Applied migration changed: ${name}`);
      continue;
    }
    pending.push({ name, statement:statement.replace(/\r\n/g,"\n"), sha256:hash.canonical });
  }
  for (const { name, statement, sha256 } of pending) {
    await client.query("BEGIN");
    try {
      await client.query(statement);
      await client.query("INSERT INTO kirana_schema_migrations(name,sha256) VALUES($1,$2)",[name,sha256]);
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

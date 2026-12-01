import { readFile, mkdir, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import { hostedDatabaseUrl } from "../scripts/database-tls.mjs";
import { demoMode, requireEnv } from "./config";
import type { Actor } from "./domain";
import { importCatalog } from "../scripts/catalog-import.mjs";

export type Sql = {
  rows<T>(query: string, params?: unknown[]): Promise<T[]>;
  one<T>(query: string, params?: unknown[]): Promise<T | undefined>;
  run(query: string, params?: unknown[]): Promise<void>;
  batch?(query: string): Promise<void>;
};

type Query = (statement: string, params?: unknown[]) => Promise<unknown[]>;
function sql(query: Query, batch?: (statement: string) => Promise<void>): Sql {
  return {
    rows: async <T>(statement: string, params?: unknown[]) => await query(statement, params) as T[],
    one: async <T>(statement: string, params?: unknown[]) => (await query(statement, params))[0] as T | undefined,
    run: async (statement, params) => { await query(statement, params); },
    batch,
  };
}

function safeNumber(value: string | number) {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new RangeError("Database integer exceeds the supported bound.");
  return number;
}

const globals = globalThis as typeof globalThis & { kiranaDemo?: Promise<PGlite>; kiranaPool?: pg.Pool };
async function initializeDemo() {
  if (process.env.KIRANA_ENVIRONMENT === "staging" || process.env.KIRANA_ENVIRONMENT === "production") {
    throw new Error("Hosted environments require their own database and authenticated accounts.");
  }
  if (process.env.DATABASE_URL) throw new Error("Demo accounts cannot use a hosted database.");
  if (process.env.VERCEL_ENV === "production") throw new Error("Demo identity is disabled on production hosting.");
  const selected = process.env.KIRANA_ENVIRONMENT === "demo" ? ":memory:"
    : process.env.DEMO_DATABASE ?? path.join(process.cwd(), ".demo", "store-v1");
  const directory = selected === ":memory:" ? undefined : selected;
  if (directory) await mkdir(path.dirname(directory), { recursive: true });
  const db = await PGlite.create({ dataDir: directory, parsers: { 20: safeNumber } });
  const migrationDirectory = path.join(process.cwd(),"database");
  const migrations = (await readdir(migrationDirectory))
    .filter(file => /^\d{3}_.+\.sql$/.test(file) && file !== "003_postgis.sql").sort();
  const migrationSources = await Promise.all(migrations.map(async name => ({
    name, statement:await readFile(path.join(migrationDirectory,name),"utf8"),
  })));
  try {
    await db.transaction(async tx => {
      await tx.exec("CREATE SCHEMA IF NOT EXISTS extensions");
      const state = await tx.query<{ core:boolean }>("SELECT to_regclass('public.profiles') IS NOT NULL AS core");
      const legacy = state.rows[0].core;
      await tx.exec(`CREATE TABLE IF NOT EXISTS kirana_schema_migrations (
        name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
      for (const { name,statement } of migrationSources) {
        const hash = createHash("sha256").update(statement).digest("hex");
        const saved = await tx.query<{ sha256:string }>("SELECT sha256 FROM kirana_schema_migrations WHERE name=$1",[name]);
        if (saved.rows[0]) {
          if (saved.rows[0].sha256 !== hash) throw new Error(`Applied demo migration changed: ${name}`);
          continue;
        }
        const existingCore = legacy && ["001_core.sql","002_access.sql"].includes(name);
        if (!existingCore) await tx.exec(statement);
        await tx.query("INSERT INTO kirana_schema_migrations(name,sha256) VALUES($1,$2)",[name,hash]);
        if (!legacy && name === "002_access.sql") {
          await tx.exec(await readFile(path.join(migrationDirectory,"demo_seed.sql"),"utf8"));
        }
      }
      if (!legacy && process.env.DEMO_CATALOG !== "0") {
        await tx.exec(`UPDATE store_delivery_settings d SET per_km_paise=600,handling_fee_paise=200
          FROM stores s WHERE s.id=d.store_id AND s.slug IN ('green-basket','sri-balaji')`);
      }
      if (process.env.DEMO_CATALOG !== "0") {
        const catalogDirectory = path.join(process.cwd(),"data","catalog");
        const manifest = await readFile(path.join(catalogDirectory,"manifest.json"));
        const checksum = createHash("sha256").update(manifest).digest("hex");
        await tx.exec(`CREATE TABLE IF NOT EXISTS kirana_demo_catalog_imports (
          checksum text PRIMARY KEY, imported_at timestamptz NOT NULL DEFAULT now())`);
        const imported = await tx.query("SELECT 1 FROM kirana_demo_catalog_imports WHERE checksum=$1",[checksum]);
        if (!imported.rows.length) {
          await importCatalog({ one:async <T>(statement:string,params?:unknown[]) => (await tx.query<T>(statement,params)).rows[0] },{ directory:catalogDirectory });
          await tx.query("INSERT INTO kirana_demo_catalog_imports(checksum) VALUES($1)",[checksum]);
        }
      }
    });
  } catch (error) {
    await db.close();
    throw error;
  }
  return db;
}

export async function transaction<T>(work: (tx: Sql) => Promise<T>): Promise<T> {
  if (demoMode()) {
    const db = await (globals.kiranaDemo ??= initializeDemo().catch(error => {
      globals.kiranaDemo = undefined;
      throw error;
    }));
    return db.transaction(tx => work(sql(
      async (statement, params) => (await tx.query(statement, params)).rows,
      async statement => { await tx.exec(statement); },
    )));
  }
  pg.types.setTypeParser(20, safeNumber);
  const poolSize = Number(process.env.DB_POOL_MAX ?? 12);
  if (!Number.isInteger(poolSize) || poolSize < 1 || poolSize > 50) throw new Error("DB_POOL_MAX must be an integer from 1 to 50.");
  const databaseUrl = requireEnv("DATABASE_URL");
  const hosted = process.env.NODE_ENV === "production" || !!process.env.KIRANA_ENVIRONMENT || process.env.NETLIFY === "true";
  const pool = globals.kiranaPool ??= new pg.Pool({
    connectionString: hosted ? hostedDatabaseUrl(databaseUrl).href : databaseUrl,
    max:poolSize, connectionTimeoutMillis:5000,
  });
  const client = await pool.connect();
  try {
    await client.query("BEGIN; SET LOCAL statement_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='30s'");
    const result = await work(sql(
      async (statement, params) => (await client.query(statement, params)).rows,
      async statement => { await client.query(statement); },
    ));
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export function scopedRead<T>(actor: Actor | null, work: (tx: Sql) => Promise<T>) {
  return transaction(async tx => {
    if (tx.batch) await tx.batch("SET TRANSACTION READ ONLY; SET LOCAL ROLE kirana_runtime");
    else {
      await tx.run("SET TRANSACTION READ ONLY");
      await tx.run("SET LOCAL ROLE kirana_runtime");
    }
    await tx.run("SELECT set_config('kirana.actor',$1,true),set_config('kirana.role',$2,true)", [actor?.id ?? "", actor?.role ?? "guest"]);
    return work(tx);
  });
}

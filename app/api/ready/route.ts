import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { demoMode } from "@/lib/config";
import { scopedRead, transaction } from "@/lib/db";
import { migrationHashes, releaseMigrationNames } from "@/scripts/release-migrations.mjs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "no-store" };
type Migration = { name: string; sha256: string };
let releaseMigrations: ReturnType<typeof readReleaseMigrations> | undefined;

async function readReleaseMigrations() {
  const directory = path.join(process.cwd(), "database");
  const files = releaseMigrationNames(await readdir(directory));
  return Promise.all(files.map(async name => ({
    name,
    hashes: migrationHashes(await readFile(path.join(directory, name), "utf8")),
  })));
}

function unavailable() {
  return Response.json({ status: "not_ready" }, { status: 503, headers: noStore });
}

export async function GET() {
  try {
    if (!demoMode()) {
      const required = await (releaseMigrations ??= readReleaseMigrations());
      if (!required.length) return unavailable();
      const compatible = await transaction(async tx => {
        const rows = await tx.rows<Migration>("SELECT name, sha256 FROM public.kirana_schema_migrations");
        const postgis = await tx.one("SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'postgis'");
        const applied = new Map(rows.map(row => [row.name, row.sha256]));
        return postgis && required.every(row => row.hashes.matches(applied.get(row.name)));
      });
      if (!compatible) return unavailable();
    }
    // Exercise the request-scoped role and app schema using an anonymous probe.
    await scopedRead(null, tx => tx.one("SELECT id FROM public.stores LIMIT 1"));
    return Response.json({ status: "ready" }, { headers: noStore });
  } catch {
    return unavailable();
  }
}

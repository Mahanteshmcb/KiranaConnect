import { readFile, readdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { hostedDatabaseUrl } from "./database-tls.mjs";
import { migrationHashes, releaseMigrationNames } from "./release-migrations.mjs";

export function validateHostedEnvironment(env) {
  const errors = [];
  const required = [
    "KIRANA_ENVIRONMENT", "DEMO_MODE", "APP_ORIGIN", "DATABASE_URL", "AUTH_SESSION_KEY",
    "SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_STORAGE_KEY", "SUPABASE_PRIVATE_BUCKET",
    "RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET", "CRON_SECRET",
  ];
  for (const name of required) {
    if (!env[name]?.trim()) errors.push(`${name} is required.`);
  }
  if (env.KIRANA_ENVIRONMENT && !["staging", "production"].includes(env.KIRANA_ENVIRONMENT)) {
    errors.push("KIRANA_ENVIRONMENT must be staging or production.");
  }
  if (env.DEMO_MODE && env.DEMO_MODE !== "0") errors.push("Hosted mode requires DEMO_MODE=0.");
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === "0") errors.push("Hosted mode requires TLS certificate verification.");
  for (const name of ["APP_ORIGIN", "SUPABASE_URL"]) {
    if (!env[name]) continue;
    try {
      const url = new URL(env[name]);
      if (url.protocol !== "https:" || url.pathname !== "/" || url.search || url.hash ||
          url.username || url.password) throw new Error();
    } catch {
      errors.push(`${name} must be an HTTPS origin without a path, query, or credentials.`);
    }
  }
  const database = {};
  for (const name of ["DATABASE_URL", "DATABASE_MIGRATION_URL"]) {
    if (!env[name]) continue;
    try {
      database[name] = hostedDatabaseUrl(env[name]);
    } catch {
      errors.push(`${name} must be a PostgreSQL URL with sslmode=verify-full and the bundled Supabase CA.`);
    }
  }
  const writer = database.DATABASE_URL;
  const migrator = database.DATABASE_MIGRATION_URL;
  if (writer && migrator && writer.username === migrator.username) {
    errors.push("Database migrations and application traffic require distinct database users.");
  }
  const sessionKey = env.AUTH_SESSION_KEY;
  if (sessionKey && (!/^[A-Za-z0-9_-]{43}$/.test(sessionKey) ||
      Buffer.from(sessionKey, "base64url").toString("base64url") !== sessionKey)) {
    errors.push("AUTH_SESSION_KEY must be 32 random bytes encoded as unpadded base64url.");
  }
  const expectedKeyMode = { staging: "test", production: "live" }[env.KIRANA_ENVIRONMENT];
  if (env.RAZORPAY_KEY_ID && expectedKeyMode && !env.RAZORPAY_KEY_ID.startsWith(`rzp_${expectedKeyMode}_`)) {
    errors.push(`RAZORPAY_KEY_ID must use ${expectedKeyMode} mode for this environment.`);
  }
  if (env.SUPABASE_ANON_KEY && env.SUPABASE_ANON_KEY === env.SUPABASE_STORAGE_KEY) {
    errors.push("SUPABASE_ANON_KEY and SUPABASE_STORAGE_KEY must be distinct credentials.");
  }
  for (const name of ["CRON_SECRET", "RAZORPAY_WEBHOOK_SECRET"]) {
    if (env[name] && (env[name].length < 32 || /\s/.test(env[name]))) {
      errors.push(`${name} must contain at least 32 characters and no whitespace.`);
    }
  }
  if (env.CRON_SECRET && env.CRON_SECRET === env.RAZORPAY_WEBHOOK_SECRET) {
    errors.push("CRON_SECRET and RAZORPAY_WEBHOOK_SECRET must be distinct.");
  }
  const threshold = env.SUPPORT_REFUND_THRESHOLD_PAISE;
  if (threshold !== undefined && (!/^\d+$/.test(threshold) || !Number.isSafeInteger(Number(threshold)))) {
    errors.push("SUPPORT_REFUND_THRESHOLD_PAISE must be a nonnegative integer.");
  }
  return errors;
}

async function verifyDatabase(connectionString) {
  const migrations = new URL("../database/", import.meta.url);
  const names = releaseMigrationNames(await readdir(migrations));
  if (!names.length) throw new Error("Release SQL migrations are missing.");
  const client = new pg.Client({
    connectionString: hostedDatabaseUrl(connectionString).href,
    connectionTimeoutMillis: 6000, statement_timeout: 8000, query_timeout: 8000,
  });
  try {
    try {
      await client.connect();
    } catch {
      throw new Error("The hosted database could not be reached with verified TLS.");
    }
    // Supavisor's backend connection is separate from the verified client TLS socket.
    const tls = client.connection.stream.encrypted === true && client.connection.stream.authorized === true;
    const { rows: [role] } = await client.query(`SELECT
      pg_has_role(current_user, 'kirana_service', 'USAGE') AS inherits_service,
      NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls OR rolreplication)
        AND NOT has_schema_privilege('public', 'CREATE')
        AND NOT has_database_privilege(current_database(), 'CREATE') AS limited,
      EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'postgis') AS postgis
      FROM pg_roles WHERE rolname = current_user`);
    if (!role?.inherits_service || !role.limited) {
      throw new Error("DATABASE_URL must use the limited application login and inherit kirana_service.");
    }
    if (!tls || !role.postgis) throw new Error("The database requires verified TLS and PostGIS.");
    const { rows } = await client.query("SELECT name, sha256 FROM public.kirana_schema_migrations");
    const applied = new Map(rows.map(row => [row.name, row.sha256]));
    for (const name of names) {
      const hashes = migrationHashes(await readFile(new URL(name, migrations), "utf8"));
      if (!hashes.matches(applied.get(name))) throw new Error(`Missing or changed migration ${name}.`);
    }
    await client.query("BEGIN READ ONLY");
    await client.query("SET LOCAL ROLE kirana_runtime");
    await client.query("SELECT set_config('kirana.actor', '', true), set_config('kirana.role', 'guest', true)");
    await client.query("SELECT id FROM public.stores LIMIT 1");
    await client.query("COMMIT");
  } catch (error) {
    // PostgreSQL errors can include connection or request details. Publish only
    // known diagnostic messages from the checks above, never server responses.
    if (error instanceof Error && !("code" in error) &&
        /^(The hosted database|DATABASE_URL |The database|Missing or changed migration)/.test(error.message)) throw error;
    throw new Error("The database could not verify the deployed schema and request-scoped role.");
  } finally {
    await client.end().catch(() => {});
  }
}

async function verifyProvider(label, url, headers, checkResponse = () => true) {
  try {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(8000), redirect: "error" });
    if (!response.ok) throw new Error();
    if (!await checkResponse(response)) throw new Error();
  } catch {
    throw new Error(`${label} read-only connectivity check failed.`);
  }
  console.log(`${label} connection verified.`);
}

async function verifyProviders(env) {
  const credentials = Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString("base64");
  const id = encodeURIComponent(env.SUPABASE_PRIVATE_BUCKET);
  await Promise.all([
    verifyProvider("Supabase Auth email signup and confirmation", new URL("/auth/v1/settings", env.SUPABASE_URL), {
      apikey: env.SUPABASE_ANON_KEY,
    }, async response => {
      const settings = await response.json();
      return settings.external?.email === true && settings.disable_signup === false && settings.mailer_autoconfirm === false;
    }),
    verifyProvider("Supabase private Storage", new URL(`/storage/v1/bucket/${id}`, env.SUPABASE_URL), {
      apikey: env.SUPABASE_STORAGE_KEY, authorization: `Bearer ${env.SUPABASE_STORAGE_KEY}`,
    }, async response => (await response.json()).public === false),
    verifyProvider("Razorpay", "https://api.razorpay.com/v1/orders?count=1", {
      authorization: `Basic ${credentials}`,
    }),
  ]);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || args.some(arg => !["--config-only", "--providers"].includes(arg))) {
    console.error("Usage: node scripts/production-preflight.mjs [--config-only|--providers]");
    process.exitCode = 2;
    return;
  }
  const errors = validateHostedEnvironment(process.env);
  if (errors.length) {
    for (const error of errors) console.error(error);
    process.exitCode = 1;
    return;
  }
  console.log("Hosted configuration validated.");
  if (!args.includes("--config-only")) {
    await verifyDatabase(process.env.DATABASE_URL);
    console.log("Database TLS, application role, PostGIS, and migration checksums verified.");
  }
  if (args.includes("--providers")) await verifyProviders(process.env);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : "Hosted preflight failed.");
    process.exitCode = 1;
  });
}

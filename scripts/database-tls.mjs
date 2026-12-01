import path from "node:path";

const bundledCa = "certs/supabase-prod-ca-2021.crt";

/** @param {string} value */
export function hostedDatabaseUrl(value) {
  const invalid = "Hosted PostgreSQL requires sslmode=verify-full and the bundled Supabase CA.";
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(invalid);
  }
  const options = url.searchParams;
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname ||
      !url.username || !url.pathname.slice(1) || options.getAll("sslmode").length !== 1 ||
      options.get("sslmode") !== "verify-full" || options.getAll("sslrootcert").length > 1 ||
      (options.has("sslrootcert") && options.get("sslrootcert") !== bundledCa) ||
      options.has("sslcert") || options.has("sslkey") || options.has("host") || options.has("user") ||
      process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0") {
    throw new Error(invalid);
  }
  options.set("sslrootcert", path.resolve(bundledCa));
  return url;
}

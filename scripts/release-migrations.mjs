import { createHash } from "node:crypto";

/** @param {string[]} files */
export function releaseMigrationNames(files, environment = process.env.KIRANA_ENVIRONMENT) {
  return files.filter(name => /^\d{3}_.+\.sql$/.test(name) &&
    (environment === "staging" || name !== "024_staging_preview_stores.sql")).sort();
}

/** @param {string} source */
export function migrationHashes(source) {
  const normalized = source.replace(/\r\n/g, "\n");
  const hash = text => createHash("sha256").update(text).digest("hex");
  const canonical = hash(normalized);
  // Older releases recorded the working-tree bytes on Windows and Linux.
  const accepted = new Set([canonical, hash(source), hash(normalized.replace(/\n/g, "\r\n"))]);
  return {
    canonical,
    matches: (/** @type {string | undefined} */ saved) => saved !== undefined && accepted.has(saved),
  };
}

import { existsSync } from "node:fs";

const localFiles = [".env", ".env.local", ".env.production", ".env.production.local", "CREDENTIALS.md"];
const found = localFiles.filter(file => existsSync(file));
if (found.length) {
  console.error(`Build the Netlify release from a clean checkout. Local files found: ${found.join(", ")}.`);
  process.exitCode = 1;
}

import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const input = process.argv.slice(2);
const demo = input.includes("--demo");
if (demo && input.length !== 1) {
  throw new Error("The local demo uses a fixed loopback host. Run npm run dev:demo.");
}
const args = [];
for (const entry of demo ? [] : input) {
  if (entry === "--host") args.push("--hostname");
  else if (entry !== "--strictPort") args.push(entry);
}
if (!args.includes("--hostname")) args.push("--hostname", demo ? "127.0.0.1" : "0.0.0.0");
const require = createRequire(import.meta.url);
const server = spawn(process.execPath,[require.resolve("next/dist/bin/next"),"dev","--webpack",...args],{
  stdio:"inherit",
  env:demo ? { ...process.env, DEMO_MODE:"1", DATABASE_URL:"", APP_ORIGIN:"", PAYMENT_MODE:"demo" } : process.env,
});
for (const signal of ["SIGINT","SIGTERM"]) process.on(signal,() => server.kill(signal));
server.on("exit",(code,signal) => process.exit(code ?? (signal ? 1 : 0)));

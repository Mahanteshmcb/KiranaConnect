import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const input = process.argv.slice(2);
const args = [];
for (const entry of input) {
  if (entry === "--host") args.push("--hostname");
  else if (entry !== "--strictPort") args.push(entry);
}
if (!args.includes("--hostname")) args.push("--hostname", "0.0.0.0");
const require = createRequire(import.meta.url);
const server = spawn(process.execPath,[require.resolve("next/dist/bin/next"),"dev","--webpack",...args],{ stdio:"inherit" });
for (const signal of ["SIGINT","SIGTERM"]) process.on(signal,() => server.kill(signal));
server.on("exit",(code,signal) => process.exit(code ?? (signal ? 1 : 0)));

const origin = process.env.APP_ORIGIN;
const token = process.env.CRON_SECRET;
if (!origin || !token) throw new Error("Set APP_ORIGIN and CRON_SECRET.");
const url = new URL("/api/ops/reconcile",origin);
const loopback = ["localhost","127.0.0.1","[::1]"].includes(url.hostname);
if (url.protocol !== "https:" && (url.protocol !== "http:" || !loopback || process.env.DEMO_MODE !== "1")) {
  throw new Error("Use HTTPS for reconciliation outside the loopback demo.");
}
const response = await fetch(url,{
  method:"POST",
  headers:{ authorization:`Bearer ${token}` },
  redirect:"error",
  signal:AbortSignal.timeout(85_000),
});
console.log(await response.text());
if (!response.ok) process.exitCode = 1;

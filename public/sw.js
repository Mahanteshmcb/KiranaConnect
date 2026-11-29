/* Only the offline screen and public, immutable build assets are stored. */
const CACHE = "kiranaconnect-shell-v0.5.0";
const OFFLINE = "/offline.html";
const SHELL_ASSETS = [OFFLINE,"/app-icons/kirana-192.png","/app-icons/kirana-512.png","/app-icons/kirana-180.png","/app-icons/kirana-maskable-512.png"];
const STATIC = /^\/_next\/static\/.+\.(?:js|css|woff2|woff)$/;
const MAX_STATIC = 80;

self.addEventListener("install",event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL_ASSETS)));
});

self.addEventListener("activate",event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith("kiranaconnect-shell-") && name !== CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

async function staticAsset(request) {
  const cache = await caches.open(CACHE);
  const existing = await cache.match(request);
  if (existing) return existing;
  const response = await fetch(request);
  if (response.ok && response.type === "basic" && /\bimmutable\b/i.test(response.headers.get("Cache-Control") || "")) {
    try {
      await cache.put(request,response.clone());
      const keys = (await cache.keys()).filter(key => STATIC.test(new URL(key.url).pathname));
      await Promise.all(keys.slice(0,Math.max(0,keys.length-MAX_STATIC)).map(key => cache.delete(key)));
    } catch { /* Storage can be unavailable in private browsing. */ }
  }
  return response;
}

self.addEventListener("fetch",event => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(async () =>
      (await (await caches.open(CACHE)).match(OFFLINE)) ?? new Response("Reconnect to open KiranaConnect.",{ status:503 })));
  } else if (SHELL_ASSETS.includes(url.pathname) || (STATIC.test(url.pathname) && !url.search)) {
    event.respondWith(staticAsset(request));
  }
});

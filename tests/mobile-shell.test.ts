import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import manifest from "../app/manifest";
import { isEmbeddedInstallBrowser } from "../app/components/mobile-app";

test("embedded VS Code browsers are directed to a regular PWA-capable browser",() => {
  assert.equal(isEmbeddedInstallBrowser("Mozilla/5.0 Electron/38.0 VSCode"),true);
  assert.equal(isEmbeddedInstallBrowser("Mozilla/5.0 Chrome/136.0 Safari/537.36"),false);
});

test("all manifest and Apple icons exist at their published dimensions",async () => {
  const app = manifest();
  assert.equal(app.display,"standalone");
  assert.equal(app.start_url,"/");
  assert.equal(app.scope,"/");
  for (const icon of [...(app.icons ?? []),{ src:"/app-icons/kirana-180.png",sizes:"180x180" }]) {
    const bytes = await readFile(new URL(`../public${icon.src}`,import.meta.url));
    assert.equal(`${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`,icon.sizes);
  }
});

test("the service worker stores public build assets and uses a generic offline screen",async () => {
  const origin = "https://kirana.example";
  const entries = new Map<string,Response>();
  const deleted:string[] = [];
  let online = true;
  const listeners = new Map<string,(event:unknown)=>void>();
  const key = (request:{ url:string } | string) => new URL(typeof request==="string" ? request : request.url,origin).href;
  const cache = {
    async addAll(paths:string[]) {
      for (const path of paths) entries.set(key(path),new Response(path==="/offline.html" ? "Reconnect" : "icon"));
    },
    async match(request:{ url:string } | string) { return entries.get(key(request)); },
    async put(request:{ url:string },response:Response) { entries.set(key(request),response); },
    async keys() { return [...entries.keys()].map(url=>({ url })); },
  };
  const caches = { open:async()=>cache,keys:async()=>["kiranaconnect-shell-previous","unrelated"],delete:async(name:string)=>deleted.push(name) };
  runInNewContext(await readFile(new URL("../public/sw.js",import.meta.url),"utf8"),{
    self:{ location:{ origin },clients:{ claim:async()=>{} },addEventListener:(name:string,fn:(event:unknown)=>void)=>listeners.set(name,fn) },
    caches,URL,Response,
    fetch:async(request:{ url:string })=>{
      if (!online) throw new Error("Offline");
      const asset = request.url.includes("/_next/static/");
      const response = new Response(asset ? "build asset" : "private order",{
        headers:{ "Cache-Control":asset ? "public,max-age=31536000,immutable" : "private,no-store" },
      });
      Object.defineProperty(response,"type",{ value:"basic" });
      return response;
    },
  });

  for (const name of ["install","activate"]) {
    let work:Promise<unknown> | undefined;
    listeners.get(name)?.({ waitUntil:(promise:Promise<unknown>)=>{ work=promise; } });
    assert.ok(work);
    await work;
  }
  assert.deepEqual(deleted,["kiranaconnect-shell-previous"]);
  assert.equal(entries.size,5);
  function respond(path:string,mode="same-origin",method="GET") {
    let work:Promise<Response> | undefined;
    listeners.get("fetch")?.({ request:{ url:new URL(path,origin).href,mode,method },respondWith:(promise:Promise<Response>)=>{
      work=promise;
    } });
    return work;
  }
  assert.equal(respond("/api/workspace"),undefined);
  assert.equal(respond("/api/action","same-origin","POST"),undefined);
  assert.equal(respond("/orders","same-origin","POST"),undefined);
  assert.equal(respond("/orders?_rsc=example"),undefined);
  assert.equal(respond("https://another.example/_next/static/build.js"),undefined);
  assert.equal(respond("/images/sensitive-product.jpg"),undefined);
  assert.equal(await (await respond("/orders","navigate"))?.text(),"private order");
  assert.equal(entries.has(`${origin}/orders`),false);
  assert.equal(await (await respond("/_next/static/build.js"))?.text(),"build asset");
  online = false;
  assert.equal(await (await respond("/orders","navigate"))?.text(),"Reconnect");
  assert.equal(await (await respond("/_next/static/build.js"))?.text(),"build asset");
});

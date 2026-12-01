import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const exportsByFormat = new Map([
  ["catalog",{ name:"india-products.jsonl.gz",type:"application/gzip" }],
  ["manifest",{ name:"manifest.json",type:"application/json; charset=utf-8" }],
  ["odbl",{ name:"ODbL-1.0.txt",type:"text/plain; charset=utf-8" }],
  ["dbcl",{ name:"DbCL-1.0.txt",type:"text/plain; charset=utf-8" }],
]);

async function respond(request:Request, includeBody:boolean) {
  const format = new URL(request.url).searchParams.get("format") ?? "catalog";
  const selected = exportsByFormat.get(format);
  if (!selected) return Response.json({ error:"Unknown catalog export format." },{ status:400 });

  try {
    const data = await readFile(join(process.cwd(),"data","catalog",selected.name));
    const tag = `"${createHash("sha256").update(data).digest("hex")}"`;
    const headers = {
      "cache-control":"public, max-age=3600",
      "netlify-vary":"query=format",
      "etag":tag,
      "content-type":selected.type,
      "content-disposition":`attachment; filename="${selected.name}"`,
      "x-content-type-options":"nosniff",
      "link":'<https://opendatacommons.org/licenses/odbl/1-0/>; rel="license"',
    };
    const matching = request.headers.get("if-none-match")?.split(",")
      .some(value => ["*",tag].includes(value.trim().replace(/^W\//,"")));
    if (matching) return new Response(null,{ status:304,headers });
    return new Response(includeBody ? Uint8Array.from(data) : null,{
      headers:{ ...headers,"content-length":String(data.length) },
    });
  } catch (error) {
    console.error("Bundled catalog export unavailable",error instanceof Error ? error.name : "Unknown error");
    return Response.json({ error:"Catalog export temporarily unavailable." },{ status:503 });
  }
}

export function GET(request:Request) { return respond(request,true); }
export function HEAD(request:Request) { return respond(request,false); }

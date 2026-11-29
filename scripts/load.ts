import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import pg from "pg";
import { transaction } from "../lib/db";
import { executeAction } from "../lib/actions";
import type { Actor } from "../lib/domain";

const connectionString = process.env.DATABASE_URL;
const name = connectionString && new URL(connectionString).pathname.slice(1);
if (!name?.startsWith("kc_load")) throw new Error("Use a disposable DATABASE_URL whose name starts with kc_load.");
const sessions = Number(process.argv[2] ?? 50);
if (!Number.isInteger(sessions) || sessions < 2 || sessions > 200) throw new Error("Choose between 2 and 200 concurrent sessions.");
const slug = randomUUID();
process.env.DEMO_MODE = "0";
const store = randomUUID();
const stock = randomUUID();
const owner = randomUUID();
const actors = await transaction(async tx => {
  await tx.run("INSERT INTO profiles(id,full_name) VALUES($1,'Load test owner')",[owner]);
  await tx.run(`INSERT INTO stores(id,owner_id,name,slug,address_line,locality,latitude,longitude,is_active)
    VALUES($1,$2,'Load test store',$3,'Test address','Bengaluru',12.9352,77.616,true)`,[store,owner,slug]);
  await tx.run("INSERT INTO store_delivery_settings(store_id,max_radius_meters,min_order_paise,base_delivery_fee_paise) VALUES($1,4000,0,2500)",[store]);
  await tx.run(`INSERT INTO store_business_hours(store_id,day_of_week,open_time,close_time)
    SELECT $1,d,'00:00','23:59:59.999999' FROM generate_series(0,6) d`,[store]);
  const cat = await tx.one<{ id:string }>("INSERT INTO categories(name,slug) VALUES('Load test category',$1) RETURNING id",[slug]);
  const product = await tx.one<{ id:string }>(`INSERT INTO products(category_id,name,base_unit,mrp_paise)
    VALUES($1,'Load test item','1 pc',5000) RETURNING id`,[cat!.id]);
  await tx.run("INSERT INTO store_products(id,store_id,product_id,stock_quantity,selling_price_paise) VALUES($1,$2,$3,$4,5000)",
    [stock,store,product!.id,sessions-1]);
  const records = await tx.rows<{ id:string;address_id:string }>(`WITH people AS (
    INSERT INTO profiles(full_name) SELECT 'Load test customer '||g FROM generate_series(1,$1::int) g RETURNING id
    ), carts_created AS (INSERT INTO carts(user_id,store_id) SELECT id,$2 FROM people RETURNING id),
    cart_lines AS (INSERT INTO cart_items(cart_id,store_product_id,quantity) SELECT id,$3,1 FROM carts_created),
    customer_locations AS (INSERT INTO customer_addresses(user_id,label,address_line,latitude,longitude,is_default)
      SELECT id,'Test','Test address',12.9352,77.616,true FROM people RETURNING id,user_id)
    SELECT user_id AS id,id AS address_id FROM customer_locations`,[sessions,store,stock]);
  return records;
});
const start = performance.now();
const results = await Promise.all(actors.map(async record => {
  const began = performance.now();
  const actor:Actor = { id:record.id,role:"customer",name:"Load Test" };
  try {
    await executeAction(actor,{ kind:"checkout",storeId:store,addressId:record.address_id,total:7500,items:[{ id:stock,quantity:1,price:5000 }] },randomUUID());
    return { ok:true, ms:performance.now()-began };
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "STOCK_CHANGED") throw error;
    return { ok:false, ms:performance.now()-began };
  }
}));
const elapsed = performance.now()-start;
const sorted = results.map(result => result.ms).sort((a,b) => a-b);
const p95 = sorted[Math.ceil(sorted.length*0.95)-1];
const successful = results.filter(result => result.ok).length;
const pool = new pg.Pool({ connectionString });
try {
  const record = (await pool.query("SELECT stock_quantity,reserved_quantity FROM store_products WHERE id=$1",[stock])).rows[0];
  assert.equal(successful,sessions-1);
  assert.equal(record.reserved_quantity,record.stock_quantity);
  console.log(JSON.stringify({ sessions,successful,stockConflicts:sessions-successful,p95Ms:Math.round(p95),elapsedMs:Math.round(elapsed) }));
} finally { await pool.end(); }
const sharedPool = (globalThis as typeof globalThis & { kiranaPool?:pg.Pool }).kiranaPool;
await sharedPool?.end();

import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { executeAction, type Action } from "../lib/actions";
import { readCatalog } from "../lib/catalog";
import { executeCatalogMutation } from "../lib/catalog-mutations";
import { catalogFilters, catalogMutationSchema, type CatalogQuery } from "../lib/catalog-schemas";
import type { CatalogListing } from "../lib/catalog-types";
import { demoPeople, type Actor } from "../lib/domain";
import { AppError } from "../lib/errors";
import { readWorkspace } from "../lib/workspace";

process.env.DEMO_MODE = "1";
process.env.DEMO_DATABASE = ":memory:";
process.env.DEMO_CATALOG = "0";
delete process.env.DATABASE_URL;
const admin: Actor = { ...demoPeople.admin,role:"admin" };
const merchant: Actor = { ...demoPeople.retailer,role:"retailer" };
const customer: Actor = { ...demoPeople.customer,role:"customer" };
const driver: Actor = { ...demoPeople.delivery,role:"delivery" };
const limited: Actor = { id:"10000000-0000-4000-8000-000000000008",role:"retailer",name:"Neha Das" };
const storeId = "20000000-0000-4000-8000-000000000001";
const otherStore = "20000000-0000-4000-8000-000000000002";
const mutation = (actor: Actor, input: unknown, key = randomUUID()) =>
  executeCatalogMutation(actor,catalogMutationSchema.parse(input),key);
const record = async (actor: Actor, input: unknown) =>
  await mutation(actor,input) as { id:string; version:number };
const browse = (actor: Actor, options: Partial<CatalogQuery> = {}) => readCatalog(actor,catalogFilters.parse(options));
const action = (actor: Actor, input: Action) => executeAction(actor,input,randomUUID());
const error = (status:number,code?:string) => (value:unknown) =>
  value instanceof AppError && value.status === status && (!code || value.code === code);
const item = (productId:string, quantity=12, price=3500, available=true) => ({ productId,quantity,price,available });

async function category(name: string, slug: string, parentId?: string) {
  return record(admin,{ kind:"category-create",name,slug,parentId });
}
async function product(name: string, categoryId: string, brand?: string, barcode?: string) {
  return record(admin,{ kind:"product-create",name,unit:"100 g",categoryId,brand,barcode });
}

test("catalog searches brand and barcode and pages duplicate names without repeating products",async () => {
  const cat = await category("Catalog test search","catalog-test-search");
  const p1 = await product("Acacia Millet Token",cat.id,"Two Rivers Pantry","ACCT-001");
  const p2 = await product("Acacia Millet Token",cat.id,"Two Rivers Pantry","ACCT-002");
  await product("Acacia Rice Token",cat.id,"Hillside Market","ACCT-003");
  const filters = { q:"acac mil",brand:"rivers",categoryId:cat.id,limit:1 };
  const first = await browse(admin,filters);
  assert.equal(first.items.length,1);
  assert.ok(first.nextCursor);
  const second = await browse(admin,{ ...filters,cursor:first.nextCursor });
  assert.equal(second.items.length,1);
  assert.equal(second.nextCursor,null);
  assert.deepEqual(new Set([first.items[0].id,second.items[0].id]),new Set([p1.id,p2.id]));
  assert.equal(first.items[0].mrp_paise,null);
  assert.equal((await browse(admin,{ q:"ACCT-002" })).items[0].id,p2.id);
  await assert.rejects(browse(admin,{ cursor:"invalid" }),error(400,"CATALOG_CURSOR"));
  await assert.rejects(mutation(admin,{ kind:"product-create",categoryId:cat.id,name:"Duplicate barcode",unit:"1 g",barcode:"ACCT-002" }),error(409,"CATALOG_DUPLICATE"));
});

test("administrator owns category edits and archival protects live products and category hierarchy",async () => {
  const root = await category("Catalog category root","catalog-test-root");
  const child = await category("Catalog child","catalog-test-child",root.id);
  const active = await product("Catalog product in child",child.id);
  await assert.rejects(mutation(merchant,{ kind:"category-archive",...root }),error(403));
  await assert.rejects(mutation(admin,{ kind:"category-update",...root,name:"Cyclic root",slug:"catalog-test-root",parentId:child.id }),error(409,"CATEGORY_CYCLE"));
  await assert.rejects(mutation(admin,{ kind:"category-archive",...root }),error(409,"CATEGORY_IN_USE"));
  await assert.rejects(mutation(admin,{ kind:"category-archive",...child }),error(409,"CATEGORY_IN_USE"));
  const renamed = await record(admin,{ kind:"product-update",...active,name:"Renamed catalog product",unit:"50 g",categoryId:child.id,brand:"Independent",mrp:5000 });
  await assert.rejects(mutation(admin,{ kind:"product-archive",...active }),error(409,"STALE_CATALOG"));
  const inactive = await record(admin,{ kind:"product-archive",...renamed });
  const retiredChild = await record(admin,{ kind:"category-archive",...child });
  const retiredRoot = await record(admin,{ kind:"category-archive",...root });
  await assert.rejects(mutation(admin,{ kind:"category-restore",...retiredChild }),error(409));
  await assert.rejects(mutation(admin,{ kind:"product-restore",...inactive }),error(409));
  await record(admin,{ kind:"category-restore",...retiredRoot });
  await record(admin,{ kind:"category-restore",...retiredChild });
  await record(admin,{ kind:"product-restore",...inactive });
  assert.equal((await browse(admin,{ categoryId:child.id })).items[0].name,"Renamed catalog product");
});

test("bulk listing is idempotent and atomic and never exposes another retailer’s inventory",async () => {
  const cat = await category("Catalog test batch","catalog-test-batch");
  const first = await product("Catalog batch first",cat.id);
  const second = await product("Catalog batch second",cat.id);
  const blocked = await product("Catalog batch blocked",cat.id);
  const query = { storeId,categoryId:cat.id };
  await assert.rejects(browse(customer,query),error(403));
  await assert.rejects(browse(limited,query),error(403));
  await assert.rejects(browse(merchant,{ storeId:otherStore }),error(403));
  await assert.rejects(mutation(merchant,{ kind:"listings-add",storeId:otherStore,note:"cross store",items:[item(first.id)] }),error(403));
  const batch = { kind:"listings-add",storeId,note:"initial verified stock",items:[item(first.id),item(second.id,2,3000,false)] };
  const key = randomUUID();
  assert.deepEqual(await mutation(merchant,batch,key),{ count:2 });
  assert.deepEqual(await mutation(merchant,batch,key),{ count:2 });
  await assert.rejects(mutation(merchant,{ ...batch,note:"changed idempotent data" },key),error(409));
  await assert.rejects(mutation(admin,{ ...batch,items:[item(blocked.id),item(first.id)] }),error(409,"LISTING_EXISTS"));
  assert.deepEqual((await browse(admin,{ ...query,listing:"unlisted" })).items.map(p => p.id),[blocked.id]);
  assert.deepEqual((await browse(merchant,{ ...query,listing:"unavailable" })).items.map(p => p.id),[second.id]);
  const otherStorePage = await browse(admin,{ storeId:otherStore,categoryId:cat.id,listing:"unlisted" });
  assert.equal(otherStorePage.items.length,3);
  assert.ok(otherStorePage.items.every(product => product.listing === null));
});

test("archival prevents new purchases and retains reservations for existing orders",async () => {
  const cat = await category("Catalog test order","catalog-test-order");
  const productRow = await product("Catalog archive demo order",cat.id);
  await mutation(admin,{ kind:"listings-add",storeId,note:"listing for checkout",items:[item(productRow.id,5,3500)] });
  const getListing = async () => (await browse(admin,{ storeId,categoryId:cat.id,status:"all" })).items[0].listing as CatalogListing;
  const current = await getListing();
  const next = await record(admin,{ kind:"listing-update",storeId,id:current.id,version:current.version,quantity:6,price:3500,available:true,note:"correct counted stock" });
  await assert.rejects(mutation(merchant,{ kind:"listing-update",storeId,id:current.id,version:current.version,quantity:6,price:3500,available:true,note:"stale update" }),error(409,"STALE_STOCK"));
  const workspace = await readWorkspace(customer,storeId);
  const addressId = workspace.addresses[0].id;
  const fee = workspace.stores.find(store => store.id===storeId)!.fee;
  const checkout = { kind:"checkout" as const,storeId,addressId,total:3500+fee,items:[{ id:current.id,quantity:1,price:3500 }] };
  await action(customer,{ kind:"cart",storeId,productId:current.id,quantity:1 });
  const { orderId } = await action(customer,checkout) as { orderId:string };
  await action(customer,{ kind:"confirm-payment",orderId });
  assert.equal((await getListing()).reserved_quantity,1);
  await action(customer,{ kind:"cart",storeId,productId:current.id,quantity:1 });
  const gone = await record(admin,{ kind:"product-archive",...productRow });
  await assert.rejects(action(customer,checkout),error(409,"STOCK_CHANGED"));
  await assert.rejects(action(customer,{ kind:"cart",storeId,productId:current.id,quantity:2 }),error(409,"STOCK_CHANGED"));
  assert.equal((await browse(merchant,{ storeId,categoryId:cat.id,status:"all",listing:"unavailable" })).items.length,1);
  await action(customer,{ kind:"cart",storeId,productId:current.id,quantity:0 });
  const listing = await getListing();
  assert.ok(listing.version > next.version);
  const archived = await record(merchant,{ kind:"listing-archive",storeId,id:listing.id,version:listing.version,note:"retire listing" });
  assert.equal((await getListing()).reserved_quantity,1);
  await action(merchant,{ kind:"order-state",orderId,next:"accepted" });
  await action(merchant,{ kind:"order-state",orderId,next:"packed" });
  await action(merchant,{ kind:"assign",orderId,workerId:driver.id });
  await action(driver,{ kind:"delivery",orderId,next:"accepted" });
  await action(driver,{ kind:"delivery",orderId,next:"out_for_delivery" });
  await action(driver,{ kind:"delivery",orderId,next:"delivered",note:"Handoff confirmed" });
  assert.equal((await readWorkspace(customer,storeId)).orders.find(order => order.id === orderId)?.status,"delivered");
  const retired = await getListing();
  assert.equal(retired.reserved_quantity,0);
  assert.equal(retired.stock_quantity,5);
  assert.ok(retired.version > archived.version);
  await record(admin,{ kind:"product-restore",...gone });
  const restored = await record(admin,{ kind:"listing-restore",storeId,id:retired.id,version:retired.version,note:"review before resale" });
  assert.equal((await getListing()).is_available,false);
  await record(merchant,{ kind:"listing-update",storeId,id:restored.id,version:restored.version,quantity:6,price:3500,available:true,note:"ready for sale" });
  assert.equal((await getListing()).is_available,true);
  const audit = (await readWorkspace(admin)).audits;
  assert.ok(audit.some(row => row.action==="inventory.listing_archived" && row.target_entity===retired.id));
});

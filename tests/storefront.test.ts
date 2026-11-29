import assert from "node:assert/strict";
import { test } from "node:test";
import { transaction } from "../lib/db";
import { lookupStorefrontProduct, lookupStorefrontProducts } from "../lib/storefront";
import { readWorkspace } from "../lib/workspace";
import { demoPeople } from "../lib/domain";
import { executeAction } from "../lib/actions";
import { randomUUID } from "node:crypto";

process.env.DEMO_MODE = "1";
process.env.DEMO_DATABASE = ":memory:";
process.env.DEMO_CATALOG = "0";
delete process.env.DATABASE_URL;

test("storefront pages the listed assortment and resolves basket products outside the current page",async () => {
  const store = (await readWorkspace(null)).stores[0];
  const imported = await transaction(async tx => {
    const category = await tx.one<{ id:string }>("SELECT id FROM categories WHERE slug='pantry'");
    assert.ok(category);
    return tx.rows<{ id:string; product_id:string }>(`WITH added AS (
      INSERT INTO products(category_id,barcode,name,base_unit,brand,mrp_paise)
      SELECT $1,'PANTRY-'||n,'Z Pantry '||lpad(n::text,2,'0'),'1 pack','Scale Test',NULL
      FROM generate_series(1,31) n RETURNING id
      )
      INSERT INTO store_products(store_id,product_id,stock_quantity,selling_price_paise)
      SELECT $2,id,30,4500 FROM added RETURNING id,product_id`,[category.id,store.id]);
  });
  assert.equal(imported.length,31);
  const page = await lookupStorefrontProducts(null,store.id,{});
  assert.equal(page.items.length,24);
  assert.ok(page.nextCursor);
  const second = await lookupStorefrontProducts(null,store.id,{ cursor:page.nextCursor });
  const ids = new Set([...page.items,...second.items].map(item => item.id));
  assert.equal(ids.size,41);
  assert.equal(second.nextCursor,null);
  await transaction(tx => tx.run("UPDATE store_products SET stock_quantity=0 WHERE id=$1",[imported[0].id]));
  const matching = await lookupStorefrontProducts(null,store.id,{ category:"pantry",brand:"scale",minPrice:4500,maxPrice:4500,inStock:true });
  const more = await lookupStorefrontProducts(null,store.id,{ category:"pantry",brand:"scale",minPrice:4500,maxPrice:4500,inStock:true,cursor:matching.nextCursor! });
  assert.equal(matching.items.length+more.items.length,30);
  assert.ok([...matching.items,...more.items].every(item=>item.brand==="Scale Test" && item.selling_price_paise===4500 && item.available>0));
  assert.equal((await lookupStorefrontProducts(null,store.id,{ brand:"scale",maxPrice:4499 })).items.length,0);
  assert.equal((await lookupStorefrontProduct(null,store.id,imported[0].id)).available,0);
  const otherStore = (await readWorkspace(null)).stores.find(item=>item.id!==store.id)!;
  await assert.rejects(lookupStorefrontProduct(null,otherStore.id,imported[0].id),/unavailable/);
  await transaction(tx => tx.run("UPDATE store_products SET stock_quantity=30 WHERE id=$1",[imported[0].id]));

  const actor = { ...demoPeople.customer,role:"customer" as const };
  const item = second.items.at(-1)!;
  assert.match(item.name,/Z Pantry/);
  assert.equal(item.mrp_paise,null);
  await executeAction(actor,{ kind:"cart",storeId:store.id,productId:item.id,quantity:2 },randomUUID());
  const workspace = await readWorkspace(actor,store.id);
  assert.ok(workspace.products.every(product => product.id !== item.id));
  assert.equal(workspace.basketProducts.find(product => product.id === item.id)?.selling_price_paise,4500);

  const filtered = await lookupStorefrontProducts(null,store.id,{ search:"Scale Test 31",category:"pantry" });
  assert.equal(filtered.items.length,1);
  assert.equal(filtered.items[0].name,"Z Pantry 31");
  await transaction(tx => tx.run("UPDATE store_products SET archived_at=now(),is_available=false WHERE id=$1",[item.id]));
  const afterArchive = await readWorkspace(actor,store.id);
  assert.ok(afterArchive.cart.some(line => line.store_product_id === item.id));
  assert.ok(!afterArchive.basketProducts.some(product => product.id === item.id));
  await executeAction(actor,{ kind:"cart",storeId:store.id,productId:item.id,quantity:0 },randomUUID());
  assert.ok(!(await readWorkspace(actor,store.id)).cart.some(line => line.store_product_id === item.id));

  await assert.rejects(lookupStorefrontProducts(null,store.id,{ cursor:"invalid" }),/page link/);
  await assert.rejects(lookupStorefrontProducts(null,"20000000-0000-4000-8000-000000000003",{}),/unavailable/);
});

test("a customer manages saved addresses without altering previous order snapshots",async () => {
  const actor = { ...demoPeople.customer,role:"customer" as const };
  const first = await readWorkspace(actor);
  const original = first.addresses[0];
  const product = first.products[0];
  const store = first.stores.find(item => item.id === first.storeId)!;
  await executeAction(actor,{ kind:"cart",storeId:store.id,productId:product.id,quantity:1 },randomUUID());
  const placed = await executeAction(actor,{ kind:"checkout",storeId:store.id,addressId:original.id,
    items:[{ id:product.id,quantity:1,price:product.selling_price_paise }],total:product.selling_price_paise+store.fee },randomUUID()) as { orderId:string };

  const add = { kind:"address" as const,label:"Studio",address:"18, Updated studio, Koramangala",lat:original.latitude,lon:original.longitude,makeDefault:false };
  const studio = await executeAction(actor,add,randomUUID()) as { id:string };
  await executeAction(actor,{ ...add,id:studio.id,label:"Work" },randomUUID());
  await executeAction(actor,{ kind:"address-default",id:studio.id },randomUUID());
  assert.equal((await readWorkspace(actor)).addresses[0].id,studio.id);
  const other = { id:"10000000-0000-4000-8000-000000000007",name:"Rohan Jain",role:"customer" as const };
  await assert.rejects(executeAction(other,{ kind:"address-remove",id:studio.id },randomUUID()),/not found/);

  await executeAction(actor,{ kind:"address-remove",id:studio.id },randomUUID());
  assert.equal((await readWorkspace(actor)).addresses[0].id,original.id);
  await executeAction(actor,{ kind:"address-remove",id:original.id },randomUUID());
  const workspace = await readWorkspace(actor);
  assert.equal(workspace.addresses.length,0);
  assert.equal(workspace.orders.find(order => order.id === placed.orderId)?.delivery_address_snapshot.address_line,original.address_line);
});

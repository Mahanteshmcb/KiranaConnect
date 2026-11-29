import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import { executeAction, type Action } from "../lib/actions";
import { readWorkspace } from "../lib/workspace";
import { transaction } from "../lib/db";
import { demoPeople, type Actor, type ReorderResult } from "../lib/domain";
import { quoteSavedAddress } from "../lib/delivery-pricing";
import { uploadCatalogImage, setCatalogImage, setCatalogImages, fetchCatalogImage } from "../lib/catalog-media";
import { reviewProduct, submitProduct, submitProductSchema } from "../lib/catalog-submissions";
import { lookupStorefrontProducts } from "../lib/storefront";

process.env.DEMO_MODE = "1";
process.env.DEMO_DATABASE = ":memory:";
process.env.DEMO_CATALOG = "0";

const admin:Actor = { ...demoPeople.admin,role:"admin" };
const merchant:Actor = { ...demoPeople.retailer,role:"retailer" };
const shopper:Actor = { ...demoPeople.customer,role:"customer" };
const driver:Actor = { ...demoPeople.delivery,role:"delivery" };
const act = <T = unknown>(actor:Actor,input:Action) => executeAction(actor,input,randomUUID()) as Promise<T>;

test("nearest eligible stores, per-address quotes, and refreshed checkout amounts agree",async () => {
  const workspace = await readWorkspace(shopper);
  const store = workspace.nearbyStores![0];
  const address = workspace.addresses[0];
  assert.equal(store.slug,"green-basket");
  assert.ok(workspace.nearbyStores!.every((item,index,list) => !index || item.distance_meters >= list[index-1].distance_meters));
  assert.equal((await readWorkspace(shopper,store.id,{ lat:28.61,lon:77.21 })).stores.length,0);
  const moved = await readWorkspace(null,undefined,{ lat:12.9383,lon:77.6221 });
  assert.equal(moved.nearbyStores?.[0].slug,"sri-balaji");
  await act(merchant,{ kind:"store-settings",storeId:store.id,description:"Fixture",phone:"",radius:4000,minimum:0,
    fee:2500,perKm:1000,handling:300 });
  const quote = await quoteSavedAddress(shopper,store.id,address.id);
  assert.equal(quote.distance_fee,quote.distance_meters);
  assert.equal(quote.fee,2500+quote.distance_fee+300);
  assert.ok(quote.in_range);
  const item = workspace.products[0];
  await act(shopper,{ kind:"cart",storeId:store.id,productId:item.id,quantity:1 });
  const input = { kind:"checkout" as const,storeId:store.id,addressId:address.id,
    items:[{ id:item.id,quantity:1,price:item.selling_price_paise }],total:item.selling_price_paise+quote.fee };
  await assert.rejects(act(shopper,{ ...input,total:input.total-1 }),/Prices changed/);
  const placed = await act<{ orderId:string }>(shopper,input);
  const order = (await readWorkspace(shopper)).orders.find(item => item.id===placed.orderId)!;
  assert.equal(order.delivery_pricing?.handling_fee,300);
  assert.equal(order.delivery_pricing?.fee,order.delivery_fee_paise);
  await act(shopper,{ kind:"order-state",orderId:order.id,next:"cancelled" });
});

test("retailer submits a product and new category, replaces its image and verifies barcode pickup",async () => {
  const folder = await mkdtemp(path.join(tmpdir(),"kc-product-photos-"));
  process.env.DEMO_UPLOAD_DIRECTORY = folder;
  try {
    const storeId = (await readWorkspace(merchant)).storeId!;
    const createFile = async (background:string) => {
      const bytes = await sharp({ create:{ width:16,height:12,channels:3,background } }).png().toBuffer();
      return new File([Uint8Array.from(bytes)],"sample.png",{ type:"image/png" });
    };
    const defaultPhoto = await uploadCatalogImage(merchant,storeId,await createFile("#35754a"),randomUUID());
    await assert.rejects(fetchCatalogImage(defaultPhoto.id,null),/not found/);
    const input = submitProductSchema.parse({
      action:"submit",storeId,name:"Roasted Chickpea Mix",brand:"Kirana Fixture",baseUnit:"300 g",barcode:"8901234567890",
      mrp:9800,manufacturer:"Test producer",country:"India",description:"Packaged chickpeas.",
      categoryId:null,proposedCategory:"Regional snacks for pilot",imageId:defaultPhoto.id,
    });
    const submitted = await transaction(tx => submitProduct(tx,merchant,input));
    await assert.rejects(transaction(tx => reviewProduct(tx,merchant,{ action:"review",id:submitted.id,approve:true,note:"Unauthorized" })),/Administrator/);
    const approved = await transaction(tx => reviewProduct(tx,admin,{ action:"review",id:submitted.id,approve:true,note:"Label and image checked." }));
    assert.ok(approved.product);
    assert.ok(!(await readWorkspace(shopper)).categories.some(item => item.name==="Regional snacks for pilot"));
    await act(merchant,{ kind:"product-list",storeId,productId:approved.product,quantity:10,price:9600,note:"Opening stock" });
    assert.ok((await readWorkspace(shopper,storeId)).categories.some(item => item.name==="Regional snacks for pilot"));
    const page = await lookupStorefrontProducts(shopper,storeId,{ search:"8901234567890" });
    const listing = page.items[0];
    assert.equal(listing.image_id,defaultPhoto.id);
    assert.equal(listing.manufacturer,"Test producer");
    assert.equal((await fetchCatalogImage(defaultPhoto.id,null)).headers.get("Content-Type"),"image/webp");

    const override = await uploadCatalogImage(merchant,storeId,await createFile("#dc8b3e"),randomUUID());
    const version = await transaction(tx => tx.one<{ version:number }>("SELECT version FROM store_products WHERE id=$1",[listing.id]));
    await transaction(tx => setCatalogImage(tx,merchant,{ storeId,id:listing.id,version:version!.version,imageId:override.id }));
    assert.equal((await lookupStorefrontProducts(shopper,storeId,{ search:"8901234567890" })).items[0].image_id,override.id);
    await transaction(tx => setCatalogImage(tx,merchant,{ storeId,id:listing.id,version:version!.version+1,imageId:null }));
    assert.equal((await lookupStorefrontProducts(shopper,storeId,{ search:"8901234567890" })).items[0].image_id,defaultPhoto.id);
    await assert.rejects(fetchCatalogImage(override.id,null),/not found/);

    const workspace = await readWorkspace(shopper,storeId);
    await act(shopper,{ kind:"cart",storeId,productId:listing.id,quantity:2 });
    const { orderId } = await act<{ orderId:string }>(shopper,{ kind:"checkout",storeId,addressId:workspace.addresses[0].id,
      total:2*listing.selling_price_paise+workspace.stores[0].fee,items:[{ id:listing.id,quantity:2,price:listing.selling_price_paise }] });
    await act(shopper,{ kind:"confirm-payment",orderId });
    await act(merchant,{ kind:"order-state",orderId,next:"accepted" });
    await act(merchant,{ kind:"order-state",orderId,next:"packed" });
    await act(merchant,{ kind:"assign",orderId,workerId:driver.id });
    await act(driver,{ kind:"delivery",orderId,next:"accepted" });
    await assert.rejects(act(driver,{ kind:"delivery",orderId,next:"out_for_delivery" }),/Verify all required barcodes/);
    await assert.rejects(act(driver,{ kind:"delivery",orderId,next:"out_for_delivery",pickupScans:[{ code:"8901234567890",quantity:1 }] }),/Verify all required barcodes/);
    const task = (await readWorkspace(driver)).orders.find(item=>item.id===orderId)!;
    assert.equal(task.items[0].barcode_snapshot,"8901234567890");
    await act(driver,{ kind:"delivery",orderId,next:"out_for_delivery",pickupScans:[{ code:"08901234567890",quantity:2 }] });
    await act(driver,{ kind:"delivery",orderId,next:"delivered",note:"Order delivered to customer." });
    assert.equal((await readWorkspace(shopper)).orders.find(item=>item.id===orderId)?.status,"delivered");
    const record = await transaction(tx => tx.one<{ pickup_verification:{ scanned:{ quantity:number }[] } }>(
      "SELECT pickup_verification FROM delivery_tasks WHERE order_id=$1",[orderId]));
    assert.equal(record?.pickup_verification.scanned[0].quantity,2);

    await transaction(tx=>tx.run("UPDATE store_products SET stock_quantity=1,selling_price_paise=9000 WHERE id=$1",[listing.id]));
    const other = { id:"10000000-0000-4000-8000-000000000007",name:"Rohan Jain",role:"customer" as const };
    await assert.rejects(act(other,{ kind:"reorder",orderId }),/not found/);
    await assert.rejects(act(merchant,{ kind:"reorder",orderId }),/customer account/);
    const existing = workspace.products[0];
    await act(shopper,{ kind:"cart",storeId,productId:existing.id,quantity:1 });
    const repeat = { kind:"reorder" as const,orderId };
    const key = randomUUID();
    const copied = await executeAction(shopper,repeat,key) as ReorderResult;
    assert.deepEqual(copied,{ storeSlug:"green-basket",added:1,missed:[{ name:"Roasted Chickpea Mix",quantity:1 }] });
    assert.deepEqual(await executeAction(shopper,repeat,key),copied);
    assert.equal((await act<ReorderResult>(shopper,repeat)).added,0);
    const basket = await readWorkspace(shopper,undefined,{ lat:28.61,lon:77.21 },undefined,copied.storeSlug);
    assert.equal(basket.stores.length,0);
    assert.equal(basket.cartStore?.id,storeId);
    assert.deepEqual(basket.cart.find(item=>item.store_product_id===existing.id)?.quantity,1);
    assert.equal(basket.cart.find(item=>item.store_product_id===listing.id)?.quantity,1);
    assert.equal(basket.basketProducts.find(item=>item.id===listing.id)?.selling_price_paise,9000);
    assert.equal((await readWorkspace(other,undefined,undefined,undefined,copied.storeSlug)).cart.length,0);
    assert.equal((await readWorkspace(shopper)).orders.filter(item=>item.id===orderId).length,1);
  } finally {
    delete process.env.DEMO_UPLOAD_DIRECTORY;
    await rm(folder,{ recursive:true,force:true });
  }
});

test("customer categories show only active products listed by the selected store",async () => {
  const { stores } = await readWorkspace(shopper);
  const greenBasket = stores.find(store => store.slug==="green-basket")!;
  const sriBalaji = stores.find(store => store.slug==="sri-balaji")!;
  const greenCategories = (await readWorkspace(shopper,greenBasket.id)).categories.map(category => category.slug);
  const balajiCategories = (await readWorkspace(shopper,sriBalaji.id)).categories.map(category => category.slug);
  assert.ok(greenCategories.includes("vegetables"));
  assert.ok(greenCategories.includes("fruits"));
  assert.ok(!greenCategories.includes("snacks"));
  assert.ok(!balajiCategories.includes("vegetables"));
  assert.ok(balajiCategories.includes("snacks"));
  assert.ok(balajiCategories.includes("beverages"));
  assert.ok(balajiCategories.includes("home-care"));
});

test("global and store photo galleries preserve order and fall back to catalog photos",async () => {
  const folder = await mkdtemp(path.join(tmpdir(),"kc-product-gallery-"));
  process.env.DEMO_UPLOAD_DIRECTORY = folder;
  try {
    const storeId = (await readWorkspace(merchant)).storeId!;
    const otherStoreId = (await readWorkspace(shopper)).stores.find(store=>store.id!==storeId)!.id;
    const productId = (await transaction(tx=>tx.one<{ id:string }>(
      "SELECT id FROM products WHERE name='Fresh Toned Milk' ORDER BY id LIMIT 1")))!.id;
    const createFile = async (background:string) => {
      const bytes = await sharp({ create:{ width:16,height:12,channels:3,background } }).png().toBuffer();
      return new File([Uint8Array.from(bytes)],"gallery.png",{ type:"image/png" });
    };
    const globalFirst = await uploadCatalogImage(admin,null,await createFile("#35754a"),randomUUID());
    const globalSecond = await uploadCatalogImage(admin,null,await createFile("#dc8b3e"),randomUUID());
    const productVersion = (await transaction(tx=>tx.one<{ version:number }>(
      "SELECT version FROM products WHERE id=$1",[productId])))!.version;
    await transaction(tx=>setCatalogImages(tx,admin,{ id:productId,imageIds:[globalFirst.id,globalSecond.id],version:productVersion }));

    let listing = (await lookupStorefrontProducts(shopper,storeId,{ search:"Fresh Toned Milk" })).items[0];
    assert.deepEqual(listing.image_ids,[globalFirst.id,globalSecond.id]);
    assert.equal((await fetchCatalogImage(globalSecond.id,shopper)).status,200);

    const storeFirst = await uploadCatalogImage(merchant,storeId,await createFile("#4674a1"),randomUUID());
    const storeSecond = await uploadCatalogImage(merchant,storeId,await createFile("#be4564"),randomUUID());
    const listingVersion = (await transaction(tx=>tx.one<{ version:number }>(
      "SELECT version FROM store_products WHERE id=$1",[listing.id])))!.version;
    await transaction(tx=>setCatalogImages(tx,merchant,{ id:listing.id,storeId,imageIds:[storeFirst.id,storeSecond.id],version:listingVersion }));
    listing = (await lookupStorefrontProducts(shopper,storeId,{ search:"Fresh Toned Milk" })).items[0];
    assert.deepEqual(listing.image_ids,[storeFirst.id,storeSecond.id]);
    assert.equal(listing.image_id,storeFirst.id);

    const currentVersion = (await transaction(tx=>tx.one<{ version:number }>(
      "SELECT version FROM store_products WHERE id=$1",[listing.id])))!.version;
    await transaction(tx=>setCatalogImages(tx,merchant,{ id:listing.id,storeId,imageIds:[],version:currentVersion }));
    listing = (await lookupStorefrontProducts(shopper,storeId,{ search:"Fresh Toned Milk" })).items[0];
    assert.deepEqual(listing.image_ids,[globalFirst.id,globalSecond.id]);
    assert.equal((await fetchCatalogImage(globalSecond.id,shopper)).status,200);

    const restoredVersion = (await transaction(tx=>tx.one<{ version:number }>(
      "SELECT version FROM store_products WHERE id=$1",[listing.id])))!.version;
    await transaction(tx=>setCatalogImages(tx,merchant,{
      id:listing.id,storeId,imageIds:[storeFirst.id,storeSecond.id],version:restoredVersion,
    }));
    const otherListing = (await lookupStorefrontProducts(shopper,otherStoreId,{ search:"Fresh Toned Milk" })).items[0];
    const otherStorePhoto = await uploadCatalogImage(admin,otherStoreId,await createFile("#7654a1"),randomUUID());
    const otherVersion = (await transaction(tx=>tx.one<{ version:number }>(
      "SELECT version FROM store_products WHERE id=$1",[otherListing.id])))!.version;
    await transaction(tx=>setCatalogImages(tx,admin,{
      id:otherListing.id,storeId:otherStoreId,imageIds:[otherStorePhoto.id],version:otherVersion,
    }));
    await assert.rejects(fetchCatalogImage(globalSecond.id,shopper),/not found/);
    assert.equal((await fetchCatalogImage(storeFirst.id,shopper)).status,200);
    await assert.rejects(transaction(tx=>setCatalogImages(tx,merchant,{
      id:productId,imageIds:[globalFirst.id],version:productVersion+1,
    })),/administrator/);
  } finally {
    delete process.env.DEMO_UPLOAD_DIRECTORY;
    await rm(folder,{ recursive:true,force:true });
  }
});

test("retail and support queues keep older actionable orders visible beyond 100 newer records",async () => {
  const storeId = (await readWorkspace(merchant)).storeId!;
  const cashier:Actor = { id:"10000000-0000-4000-8000-000000000008",name:"Store cashier",role:"retailer" };
  const support:Actor = { ...demoPeople.support,role:"support" };
  const oldId = randomUUID();
  const inserts = `INSERT INTO orders(id,customer_id,store_id,status,subtotal_paise,delivery_fee_paise,total_paise,
    delivery_address_snapshot,created_at,reservation_expires_at,inventory_settled)`;
  await transaction(async tx=>{
    await tx.run(`${inserts} VALUES($1,$2,$3,'placed',1000,300,1300,'{}',now()-interval '40 days',now()-interval '39 days',false)`,[oldId,shopper.id,storeId]);
    await tx.run(`${inserts} SELECT gen_random_uuid(),$1,$2,'delivered',1000,300,1300,'{}',now(),now()+interval '15 minutes',true
      FROM generate_series(1,105)`,[shopper.id,storeId]);
  });
  await act(shopper,{ kind:"ticket",orderId:oldId,subject:"Older order",description:"Keep the order visible beside the support case." });
  const ownerView = await readWorkspace(merchant);
  assert.equal(ownerView.orders.length,100);
  assert.equal(ownerView.orders[0].id,oldId);
  assert.equal(ownerView.retailSummary?.new_orders,1);
  assert.ok((ownerView.retailSummary?.delivered ?? 0)>=105);
  assert.ok((ownerView.retailSummary?.merchandise_paise ?? 0)>=105000);
  assert.equal((await readWorkspace(cashier)).retailSummary?.merchandise_paise,null);
  assert.equal((await readWorkspace(support)).orders[0].id,oldId);
});

import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";

const origin = new URL(process.env.SMOKE_ORIGIN ?? "http://localhost:3000").origin;
let cookie = "";
async function api(path,{ body,key=randomUUID(),expected=200 } = {}) {
  const headers = new Headers({ origin });
  if (cookie) headers.set("cookie",cookie);
  if (body) {
    headers.set("Idempotency-Key",key);
    if (!(body instanceof FormData)) {
      headers.set("content-type","application/json");
      body = JSON.stringify(body);
    }
  }
  const response = await fetch(origin+path,{ method:body ? "POST" : "GET",headers,body });
  const content = await response.text();
  assert.equal(response.status,expected,`${path} ${response.status} ${content.slice(0,300)}`);
  const session = response.headers.get("set-cookie");
  if (session) cookie = session.split(";")[0];
  return /(?:\/|\+)json\b/i.test(response.headers.get("content-type") ?? "") ? JSON.parse(content) : content;
}
const view = () => api("/api/workspace");
const role = async name => {
  await api("/api/session",{ body:{ mode:"demo",role:name } });
  assert.equal((await view()).actor.role,name);
};
const action = (body,key) => api("/api/action",{ body,key });
const phase = (orderId,next) => action({ kind:"order-state",orderId,next });
const deliver = (orderId,next,note) => action({ kind:"delivery",orderId,next,note });

assert.match(await api("/"),/KiranaConnect/);
const mobile = await api("/manifest.webmanifest");
assert.equal(mobile.display,"standalone");
assert.equal(mobile.start_url,"/");
assert.ok(mobile.icons.some(icon=>icon.purpose==="maskable"));
const serviceWorker = await fetch(origin+"/sw.js");
assert.equal(serviceWorker.headers.get("service-worker-allowed"),"/");
assert.match(serviceWorker.headers.get("cache-control"),/no-cache/);
assert.match(await api("/install"),/Install KiranaConnect/);
for (const route of ["/shop","/shop/category/pantry","/nearby","/basket","/orders","/account","/addresses","/notifications","/workbench"]) {
  assert.match(await api(route),/KiranaConnect/);
}
assert.deepEqual(await api("/api/health"),{ status:"ok" });
assert.deepEqual(await api("/api/ready"),{ status:"ready" });
assert.equal((await view()).demo,true,"Use an isolated app in demo mode.");
await role("customer");
const data = await view();
for (const line of data.cart) await action({ kind:"cart",storeId:data.storeId,productId:line.store_product_id,quantity:0 });
const product = data.products.find(item => item.name === "Fresh Tomatoes");
const store = data.stores.find(item => item.id === data.storeId);
const otherStore = data.stores.find(item => item.id !== store.id);
const otherProduct = (await api(`/api/workspace?store=${otherStore.slug}`)).products[0];
assert.equal((await api(`/api/workspace?store=${store.slug}`)).storeId,store.id);
assert.match(await api(`/stores/${store.slug}/products/${product.id}`),/KiranaConnect/);
assert.equal((await api(`/api/shop/products/${product.id}?store=${store.id}`)).name,product.name);
assert.ok((await api(`/api/shop/products?store=${store.id}&inStock=1&maxPrice=${product.selling_price_paise}`)).items.some(item=>item.id===product.id));
await api(`/api/shop/products?store=${store.id}&minPrice=1000&maxPrice=10`,{ expected:400 });
await action({ kind:"cart",storeId:data.storeId,productId:product.id,quantity:1 });
await action({ kind:"cart",storeId:otherStore.id,productId:otherProduct.id,quantity:2 });
assert.match(await api(`/basket/${otherStore.slug}`),/Store basket/);
const secondBasket = await api(`/api/workspace?basket=${otherStore.slug}`);
assert.equal(secondBasket.baskets.length,2);
assert.equal(secondBasket.cartStore.id,otherStore.id);
assert.deepEqual(secondBasket.cart,[{ store_product_id:otherProduct.id,quantity:2 }]);
const quote = { kind:"checkout",storeId:data.storeId,addressId:data.addresses[0].id,total:product.selling_price_paise+store.fee,
  items:[{ id:product.id,quantity:1,price:product.selling_price_paise }] };
const key = randomUUID();
const order = await action(quote,key);
assert.deepEqual(await action(quote,key),order);
const { orderId } = order;
await action({ kind:"confirm-payment",orderId });
assert.equal((await view()).orders.find(item => item.id === orderId).status,"placed");
assert.match(await api(`/orders/${orderId}`),/Order tracking|Order details|KiranaConnect/);
assert.equal((await api(`/api/workspace?order=${orderId}`)).orders[0].id,orderId);
await role("retailer");
assert.ok((await view()).retailSummary.new_orders>=1);
await phase(orderId,"accepted");
await phase(orderId,"packed");
const worker = (await view()).workers.find(item => item.full_name === "Arjun Patil");
await action({ kind:"assign",orderId,workerId:worker.id });
await role("delivery");
await deliver(orderId,"accepted");
await deliver(orderId,"out_for_delivery");
const evidence = new FormData();
evidence.set("purpose","proof");
evidence.set("id",orderId);
evidence.set("label","Delivery evidence");
evidence.set("file",new File(["%PDF-1.4\nTest proof\n"],"test.pdf",{ type:"application/pdf" }));
await api("/api/files",{ body:evidence });
assert.match(await api(`/api/files?purpose=proof&id=${orderId}`),/Test proof/);
await deliver(orderId,"delivered","Handoff verified in smoke test");
assert.ok(!(await view()).orders.some(item => item.id === orderId));
await api(`/api/files?purpose=proof&id=${orderId}`,{ expected:404 });
await role("customer");
assert.equal((await view()).orders.find(item => item.id === orderId).status,"delivered");
const repeatKey = randomUUID();
const buyAgain = await action({ kind:"reorder",orderId },repeatKey);
assert.deepEqual(buyAgain,{ storeSlug:store.slug,added:1,missed:[] });
assert.deepEqual(await action({ kind:"reorder",orderId },repeatKey),buyAgain);
assert.equal((await api(`/api/workspace?basket=${store.slug}`)).cart[0].quantity,1);
assert.equal((await api(`/api/workspace?basket=${otherStore.slug}`)).cart[0].quantity,2);
await action({ kind:"cart",storeId:store.id,productId:product.id,quantity:0 });
await action({ kind:"cart",storeId:otherStore.id,productId:otherProduct.id,quantity:0 });
await action({ kind:"ticket",orderId,subject:"Order test",description:"Verify support can issue refund." });
await role("support");
const ticket = (await view()).tickets.find(item => item.order_id === orderId);
await action({ kind:"resolve",ticketId:ticket.id,note:"Smoke test passed",refund:100 });
await role("customer");
assert.equal((await view()).orders.find(item => item.id === orderId).payment_status,"partially_refunded");
assert.ok((await view()).notices.some(notice => notice.payload.orderId === orderId && notice.payload.title === "Delivered"));
await role("admin");
assert.ok((await view()).audits.some(item => item.action === "support.resolve"));
const manifest = await api("/api/catalog/open-data?format=manifest");
const exportResponse = await fetch(origin+"/api/catalog/open-data");
assert.ok(exportResponse.ok);
assert.match(exportResponse.headers.get("content-disposition"),/attachment/);
const archive = Buffer.from(await exportResponse.arrayBuffer());
assert.equal(createHash("sha256").update(archive).digest("hex"),manifest.catalogSha256);

const initial = await api("/api/catalog?q=8904043901015&limit=4");
const imported = initial.items.find(item => item.barcode === "8904043901015");
assert.equal(imported?.source_name,"Open Food Facts","Run the smoke check with the bundled demo catalog enabled.");
assert.equal(imported.mrp_paise,null);
const catalog = (body,expected=200) => api("/api/catalog",{ body,expected });
const storefront = (storeId,search) => api(`/api/shop/products?store=${storeId}&search=${encodeURIComponent(search)}`);
const listingValues = { quantity:9,price:3900,available:true };

await catalog({ kind:"listings-add",storeId:otherStore.id,note:"Smoke test selects a reference product",
  items:[{ productId:imported.id,...listingValues }] });
await role("retailer");
await catalog({ kind:"listings-add",storeId:store.id,note:"Smoke test publishes verified sample seller values",
  items:[{ productId:imported.id,...listingValues }] });
await api(`/api/catalog?storeId=${otherStore.id}`,{ expected:403 });
const storeView = await api(`/api/catalog?storeId=${store.id}&q=8904043901015&listing=listed`);
const saved = storeView.items.find(item => item.id === imported.id).listing;
await catalog({ kind:"listing-update",id:saved.id,storeId:store.id,version:saved.version,note:"Smoke test adjusts stock and price",
  quantity:12,price:3850,available:true });
await role("customer");
assert.equal((await storefront(store.id,imported.barcode)).items[0].selling_price_paise,3850);
assert.equal((await storefront(otherStore.id,imported.barcode)).items[0].selling_price_paise,3900);
await role("retailer");
const refreshed = (await api(`/api/catalog?storeId=${store.id}&q=8904043901015&listing=listed`)).items[0].listing;
await catalog({ kind:"listing-archive",storeId:store.id,id:refreshed.id,version:refreshed.version,note:"Smoke test archives one location" });
await role("customer");
assert.equal((await storefront(store.id,imported.barcode)).items.length,0);
assert.equal((await storefront(otherStore.id,imported.barcode)).items.length,1);
console.log("Production HTTP smoke passed for five roles, checkout through delivery and support, private proof, sourced catalog export, and independent store listing lifecycle.");
console.log("Direct store baskets, isolated item quantities, buy-again retries, and retailer order totals passed.");

const current = await api("/api/workspace",{ body:{ lat:12.9383,lon:77.6221 } });
assert.equal(current.nearbyStores[0].slug,"sri-balaji");
assert.equal((await api("/api/workspace",{ body:{ lat:28.61,lon:77.21 } })).nearbyStores.length,0);
const addressId = (await view()).addresses[0].id;
const costs = (storeId=store.id) => api(`/api/shop/quote?store=${storeId}&address=${addressId}`);
const initialFee = await costs();
assert.equal(initialFee.fee,initialFee.base_fee+initialFee.distance_fee+initialFee.handling_fee);

await role("retailer");
const barcode = `KC-DEMO-${randomUUID().slice(0,8)}`;
const sourceImage = async () => {
  const { readFile } = await import("node:fs/promises");
  const bytes = await readFile(new URL("../public/images/produce.webp",import.meta.url));
  const data = new FormData();
  data.set("storeId",store.id);data.set("file",new File([bytes],"product.webp",{ type:"image/webp" }));
  return (await api("/api/catalog/images",{ body:data })).id;
};
const imageId = await sourceImage();
const proposal = await api("/api/catalog/submissions",{ body:{
  action:"submit",storeId:store.id,name:`Regional snack ${barcode}`,brand:"Pilot brand",baseUnit:"250 g",barcode,mrp:9000,
  manufacturer:"Pilot manufacturer",country:"India",description:"Example label details.",
  categoryId:null,proposedCategory:`Regional Snacks ${barcode}`,imageId,
}});
assert.equal(proposal.status,"pending");
await api("/api/catalog/submissions",{ body:{ action:"review",id:proposal.id,approve:true,note:"Unauthorized" },expected:403 });
await role("admin");
const approvedSubmission = await api("/api/catalog/submissions",{ body:{ action:"review",id:proposal.id,approve:true,note:"Proof and label verified." } });
await role("retailer");
await catalog({ kind:"listings-add",storeId:store.id,note:"Initial inventory of the pilot SKU",
  items:[{ productId:approvedSubmission.product,quantity:12,price:8200,available:true }] });
const barcoded = (await api(`/api/catalog?storeId=${store.id}&q=${barcode}`)).items.find(item=>item.id===approvedSubmission.product);
const overrideId = await sourceImage();
const updatePhoto = async (newImage,version) => {
  const response = await fetch(origin+"/api/catalog/images",{ method:"PATCH",headers:{ origin,cookie,"content-type":"application/json","Idempotency-Key":randomUUID() },
    body:JSON.stringify({ id:barcoded.listing.id,storeId:store.id,imageId:newImage,version }) });
  assert.ok(response.ok,await response.text());
};
await updatePhoto(overrideId,barcoded.listing.version);
await role("customer");
assert.equal((await storefront(store.id,barcode)).items[0].image_id,overrideId);
assert.equal((await fetch(origin+`/api/catalog/images/${overrideId}`)).headers.get("content-type"),"image/webp");
await role("retailer");
await updatePhoto(null,barcoded.listing.version+1);
await role("customer");
const ordered = (await storefront(store.id,barcode)).items[0];
assert.equal(ordered.image_id,imageId);
assert.ok((await view()).categories.some(category=>category.name===`Regional Snacks ${barcode}`));
await action({ kind:"cart",storeId:store.id,productId:ordered.id,quantity:2 });
const confirmedFee = await costs();
const shipment = await action({ kind:"checkout",storeId:store.id,addressId,total:16400+confirmedFee.fee,
  items:[{ id:ordered.id,price:8200,quantity:2 }] });
await action({ kind:"confirm-payment",orderId:shipment.orderId });
await role("retailer");
await phase(shipment.orderId,"accepted");
await phase(shipment.orderId,"packed");
await action({ kind:"assign",orderId:shipment.orderId,workerId:worker.id });
await role("delivery");
await deliver(shipment.orderId,"accepted");
await api("/api/action",{ body:{ kind:"delivery",orderId:shipment.orderId,next:"out_for_delivery",pickupScans:[{ code:barcode,quantity:1 }] },expected:409 });
await action({ kind:"delivery",orderId:shipment.orderId,next:"out_for_delivery",pickupScans:[{ code:barcode,quantity:2 }],pickupCounts:[] });
await deliver(shipment.orderId,"delivered","Correct item quantities delivered.");
await role("customer");
assert.equal((await view()).orders.find(item=>item.id===shipment.orderId).status,"delivered");
console.log("Nearby store selection, address pricing, new category review, photo override and fallback, and barcode-verified pickup passed.");

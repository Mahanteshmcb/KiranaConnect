"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowLeft, ShoppingBasket, Store as ShopIcon } from "lucide-react";
import { money, type Product, type Workspace } from "@/lib/domain";
import { basketUrl, storeUrl } from "./market-navigation";
import { ProductPhoto, Quantity } from "./shop";
import { Empty, ErrorNote, Timestamp } from "./ui";

export function MarketProduct({ data,id,busy,change }:{
  data:Workspace;id:string;busy:boolean;change:(item:Product,quantity:number)=>void;
}) {
  const store = data.stores.find(item=>item.id===data.storeId);
  const [result,setResult] = useState<{ key:string; product?:Product;error?:string }>();
  const [retry,setRetry] = useState(0);
  const storeId = store?.id;
  const key = `${storeId}/${id}/${retry}`;
  useEffect(() => {
    if (!storeId) return;
    const controller = new AbortController();
    fetch(`/api/shop/products/${encodeURIComponent(id)}?store=${encodeURIComponent(storeId)}`,{
      cache:"no-store",signal:controller.signal,
    }).then(async response => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Product unavailable.");
      if (!controller.signal.aborted) setResult({ key,product:body });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ key,error:error.message ?? "The product could not load." });
    });
    return () => controller.abort();
  },[data,storeId,id,key]);
  const state = result?.key===key ? result : undefined;
  const product = state?.product;
  const amount = data.cart.find(line=>line.store_product_id===id)?.quantity ?? 0;
  return <main className="wrap market-main">
    <Link className="quiet-button" href={store ? storeUrl(store.slug) : "/shop"}><ArrowLeft size={17} /> Back to the catalog</Link>
    {!store ? <Empty title="Choose an eligible store" /> : state?.error
      ? <><ErrorNote>{state.error}</ErrorNote><button className="button outline" onClick={()=>setRetry(value=>value+1)}>Try again</button></>
      : !product ? <p role="status" className="subtle">Loading product…</p>
      : <section className="market-product panel">
        <ProductPhoto product={product} showThumbnails />
        <div className="market-product-content">
          <p className="subtle"><ShopIcon size={16} /> {store.name}</p>
          <h1>{product.name}</h1>
          <p>{[product.brand,product.base_unit].filter(Boolean).join(" · ")}</p>
          <div className="product-large-price">
            <strong>{money(product.selling_price_paise)}</strong>
            {product.mrp_paise !== null && product.mrp_paise > product.selling_price_paise && <del>{money(product.mrp_paise)}</del>}
          </div>
          <p className="subtle">{product.available>0 ? "In stock" : "Sold out"} · <Timestamp date={product.updated_at} /></p>
          <div className="actions">
            <Quantity amount={amount} limit={product.available} busy={busy} name={product.name} onChange={quantity=>change(product,quantity)} />
            <Link href={basketUrl(store.slug)} className="button outline"><ShoppingBasket size={17} /> View basket</Link>
          </div>
          {(product.manufacturer || product.country_of_origin || product.description) && <section className="market-product-description">
            <h2>Product details</h2>
            {product.description && <p>{product.description}</p>}
            {product.manufacturer && <p>Manufacturer · {product.manufacturer}</p>}
            {product.country_of_origin && <p>Country of origin · {product.country_of_origin}</p>}
          </section>}
        </div>
      </section>}
  </main>;
}

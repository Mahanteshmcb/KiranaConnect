"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { NearbyPreview } from "./nearby-stores";
import { listingUrl,storeUrl } from "./market-navigation";
import { BadgeCheck, ChevronLeft, ChevronRight, CircleCheck, Clock3, Leaf, MapPin, Minus, Plus, ShoppingBasket, Store as ShopIcon, Truck, X } from "lucide-react";
import { money, type Product, type Workspace } from "@/lib/domain";
import type { StorefrontPage } from "@/lib/storefront";
import { CategoryIcon, Empty, ErrorNote, shortDate } from "./ui";

export function ProductPhoto({ product }: { product:Product }) {
  const imageIds = product.image_ids?.length ? product.image_ids : product.image_id ? [product.image_id] : [];
  const [active,setActive] = useState(0);
  const touchStart = useRef<number | null>(null);
  const imageKey = imageIds.join(",");
  useEffect(() => setActive(0),[product.id,imageKey]);
  if (imageIds.length) return <div className="product-photo product-photo-uploaded" aria-label={`${product.name} photos`}
    onTouchStart={event=>{ touchStart.current=event.touches[0]?.clientX ?? null; }}
    onTouchEnd={event=>{
      const start = touchStart.current;
      const end = event.changedTouches[0]?.clientX;
      touchStart.current = null;
      if (start===null || end===undefined || Math.abs(start-end)<36 || imageIds.length<2) return;
      setActive(index=>(index+(start>end ? 1 : -1)+imageIds.length)%imageIds.length);
    }}>
    {/* Stored photos are re-encoded server-side and already sized for the catalog. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img alt={`${product.name}${imageIds.length > 1 ? `, photo ${active + 1} of ${imageIds.length}` : ""}`}
      src={`/api/catalog/images/${imageIds[active]}`} loading="lazy" />
    {imageIds.length > 1 && <>
      <button type="button" className="product-gallery-arrow product-gallery-previous" aria-label={`Previous ${product.name} photo`}
        onClick={() => setActive(index => (index + imageIds.length - 1) % imageIds.length)}><ChevronLeft size={17} /></button>
      <button type="button" className="product-gallery-arrow product-gallery-next" aria-label={`Next ${product.name} photo`}
        onClick={() => setActive(index => (index + 1) % imageIds.length)}><ChevronRight size={17} /></button>
      <span className="product-gallery-count" aria-live="polite">{active + 1} / {imageIds.length}</span>
    </>}
  </div>;
  return <div className={`product-photo photo-${product.image_path ?? "plain"}`} role="img" aria-label={product.name}>
    {!product.image_path && <CategoryIcon name={({ vegetables:"carrot",fruits:"apple",dairy:"milk",grains:"wheat",pulses:"beans",
      snacks:"cookie",beverages:"coffee","home-care":"spray-can" })[product.category] ?? "package"} size={44} />}
  </div>;
}

export function Quantity({ amount, limit, onChange, busy, name }: {
  amount:number; limit:number; onChange:(amount:number) => void; busy:boolean; name:string;
}) {
  if (!amount) return <button type="button" className="add-button" disabled={busy || limit < 1}
    aria-label={`Add ${name}`} onClick={() => onChange(1)}>{limit ? "Add" : "Sold out"} {limit > 0 && <Plus size={16} />}</button>;
  return <div className="quantity" aria-label={`${name} quantity`}>
    <button aria-label={`Remove one ${name}`} disabled={busy} onClick={() => onChange(amount-1)}><Minus size={15} /></button>
    <span>{amount}</span><button aria-label={`Add one ${name}`} disabled={busy || amount >= Math.min(limit,99)} onClick={() => onChange(amount+1)}><Plus size={15} /></button>
  </div>;
}

const emptyFilters = { brand:"",minPrice:"",maxPrice:"",inStock:false };

export function Shop({ data, search, clearSearch, selectStore, change, busy, onMap, section="home", categorySlug, onCategory }: {
  data:Workspace; search:string; clearSearch:() => void; selectStore:(id:string) => void;
  change:(product:Product,quantity:number) => void; busy:boolean; onMap:()=>void; section?:string;categorySlug?:string;onCategory?:(value:string)=>void;
}) {
  const category = categorySlug ?? "all";
  const home = section === "home";
  const [showAll,setShowAll] = useState(false);
  const [filters,setFilters] = useState(emptyFilters);
  const [filterError,setFilterError] = useState("");
  const { brand,minPrice,maxPrice,inStock } = filters;
  const hasFilters = Boolean(brand || minPrice || maxPrice || inStock);
  const store = data.stores.find(item => item.id === data.storeId);
  const query = search.trim();
  const filterKey = JSON.stringify([query,category,filters]);
  const [navigation,setNavigation] = useState<{ filter:string; pages:string[] }>({ filter:"", pages:[] });
  const pages = navigation.filter === filterKey ? navigation.pages : [];
  const cursor = pages.at(-1);
  const defaultPage = !query && category === "all" && !cursor && !hasFilters;
  const [results,setResults] = useState<{ key:string; page?:StorefrontPage; error?:string }>();
  const [retry,setRetry] = useState(0);
  const storeId = store?.id;
  const resultKey = JSON.stringify([storeId,filterKey,cursor,retry]);
  const [settled,setSettled] = useState({ query, key:resultKey });
  useEffect(() => {
    const delay = query === settled.query ? 0 : 250;
    const timeout = window.setTimeout(() => setSettled({ query,key:resultKey }),delay);
    return () => window.clearTimeout(timeout);
  },[query,resultKey,settled.query]);

  useEffect(() => {
    if (!storeId || defaultPage || settled.key !== resultKey) return;
    const abort = new AbortController();
    const parameters = new URLSearchParams({ store:storeId });
    if (query) parameters.set("search",query);
    if (category !== "all") parameters.set("category",category);
    if (cursor) parameters.set("cursor",cursor);
    if (brand) parameters.set("brand",brand);
    if (minPrice) parameters.set("minPrice",minPrice);
    if (maxPrice) parameters.set("maxPrice",maxPrice);
    if (inStock) parameters.set("inStock","1");
    fetch(`/api/shop/products?${parameters}`,{ signal:abort.signal,cache:"no-store" })
      .then(async response => {
        if (!response.ok) throw new Error("The store catalog couldn’t load. Try again.");
        const page:StorefrontPage = await response.json();
        if (!abort.signal.aborted) setResults({ key:resultKey,page });
      }).catch((cause:unknown) => {
        if (!abort.signal.aborted) setResults({ key:resultKey,error:cause instanceof Error ? cause.message : "Try again in a moment." });
      });
    return () => abort.abort();
  },[storeId,defaultPage,settled.key,resultKey,query,category,cursor,data,brand,minPrice,maxPrice,inStock]);

  const quantities = new Map(data.cart.map(item => [item.store_product_id,item.quantity]));
  const visiblePage = defaultPage ? { items:data.products,nextCursor:data.shopNextCursor } : results?.key === resultKey ? results.page : undefined;
  const loadError = results?.key === resultKey ? results.error : undefined;
  const featuredOnly = home && defaultPage && !showAll;
  const products = visiblePage ? featuredOnly ? visiblePage.items.slice(0,6) : visiblePage.items : [];
  function categoryChanged(next:string) {
    onCategory?.(next);
    setShowAll(next !== "all");
    setNavigation({ filter:"",pages:[] });
  }
  function go(next:string[]) {
    setShowAll(true);
    setNavigation({ filter:filterKey,pages:next });
    document.getElementById("catalog")?.scrollIntoView({ block:"start" });
  }
  function applyFilters(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const min = String(fields.get("minPrice") ?? "");
    const max = String(fields.get("maxPrice") ?? "");
    if (min && max && Number(min)>Number(max)) {
      setFilterError("Maximum price must be at least the minimum price.");return;
    }
    setFilterError("");
    setFilters({ brand:String(fields.get("brand") ?? "").trim(),minPrice:min ? String(Math.round(Number(min)*100)) : "",
      maxPrice:max ? String(Math.round(Number(max)*100)) : "",inStock:fields.has("inStock") });
    setNavigation({ filter:"",pages:[] });
  }
  return <main className="storefront wrap">
    {!home && <div className="market-heading">
      <p className="subtle"><Link href="/">Home</Link> / <Link href="/shop">Browse</Link>{category !== "all" && ` / ${data.categories.find(item=>item.slug===category)?.name ?? category}`}</p>
      <h1>{section==="stores" && store ? store.name : category !== "all" ? data.categories.find(item=>item.slug===category)?.name ?? "Category" : "Browse groceries"}</h1>
      {section==="stores" && store?.description && <p>{store.description}</p>}
    </div>}
    {home && <section className="hero" aria-labelledby="hero-title">
      <div className="hero-content">
        <div className="hero-label"><Leaf size={15} /> FRESH FROM AROUND THE CORNER</div>
        <h1 id="hero-title">Your neighbourhood<br />kirana, online.</h1>
        <p>Fresh groceries, everyday essentials, and the local<br className="desktop-break" /> shops you know. Delivered to your doorstep.</p>
        <button className="button hero-button" onClick={() => data.storeId ? document.getElementById("catalog")?.scrollIntoView({ behavior:"smooth" }) : onMap()}>{data.storeId ? "Shop groceries" : "Find stores near you"}</button>
      </div>
    </section>}
    <NearbyPreview data={data} onMap={onMap} />
    {home && <section className="benefits" aria-label="Shopping benefits">
      <div><span><ShopIcon size={20} /></span><div><strong>Shop local</strong><small>From trusted neighbourhood stores</small></div></div>
      <div><span><Truck size={21} /></span><div><strong>Doorstep delivery</strong><small>Within your kirana’s delivery area</small></div></div>
      <div><span><BadgeCheck size={20} /></span><div><strong>Checked at checkout</strong><small>Current stock and prices confirmed</small></div></div>
    </section>}
    <section className="category-section" aria-labelledby="category-title">
      <div className="section-head"><h2 id="category-title">Shop by category</h2>
        <label className="select-wrap"><span className="sr-only">Browse all categories</span>
          <select aria-label="Browse all categories" value={category} onChange={event => categoryChanged(event.target.value)}>
            <option value="all">All categories</option>
            {data.categories.map(item => <option key={item.id} value={item.slug}>{item.name}</option>)}
          </select>
        </label>
      </div>
      <div className="category-list">
        <button className={`category ${category === "all" ? "selected" : ""}`} aria-pressed={category === "all"} onClick={() => categoryChanged("all")}>
          <span><ShoppingBasket size={23} /></span>All products</button>
        {data.categories.slice(0,6).map(item => <button key={item.id} className={`category ${category === item.slug ? "selected" : ""}`}
          aria-pressed={category === item.slug} onClick={() => categoryChanged(item.slug)}>
          <span><CategoryIcon name={item.icon} /></span>{item.name}</button>)}
      </div>
      {data.categories.length>6 && <details className="category-directory">
        <summary>See all categories ({data.categories.length})</summary>
        <div>{data.categories.map(item=><Link key={item.id} href={`/shop/category/${encodeURIComponent(item.slug)}`} aria-current={item.slug===category ? "page" : undefined}>{item.name}</Link>)}</div>
      </details>}
    </section>
    <section id="catalog" className="catalog" aria-labelledby="catalog-title">
      <div className="section-head catalog-head">
        <div><h2 id="catalog-title">{query ? "Search results" : category === "all" ? featuredOnly ? "Everyday favourites" : "All store products" : data.categories.find(item => item.slug === category)?.name}</h2>
          {store && <p><ShopIcon size={15} /> <Link href={storeUrl(store.slug)}>{store.name}</Link> <span className="separator">·</span> <span className={store.is_open ? "open" : ""}>{store.is_open ? "Open now" : "Closed"}</span></p>}</div>
        <div className="catalog-actions">
          {data.stores.length > 1 && <label className="select-wrap"><span className="sr-only">Choose store</span><MapPin size={16} />
            <select value={store?.id ?? ""} onChange={event => selectStore(event.target.value)}>{data.stores.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
          </label>}
          {search && <button className="quiet-button" onClick={clearSearch}><X size={15} /> Clear search</button>}
        </div>
      </div>
      {!home && store && <details className="market-filters">
        <summary>Product filters{hasFilters && " · Applied"}</summary>
        <form className="catalog-filter-controls" onSubmit={applyFilters} onReset={()=>{
          setFilters(emptyFilters);setFilterError("");setNavigation({ filter:"",pages:[] });
        }}>
          <label className="field">Brand<input name="brand" placeholder="Any brand" maxLength={100} /></label>
          <label className="field">Min price (₹)<input type="number" name="minPrice" min={0} max={9999999.99} step="0.01" inputMode="decimal" /></label>
          <label className="field">Max price (₹)<input type="number" name="maxPrice" min={0} max={9999999.99} step="0.01" inputMode="decimal" /></label>
          <label className="check"><input type="checkbox" name="inStock" /> In stock only</label>
          <div className="actions"><button className="button small" disabled={busy}>Apply filters</button><button className="quiet-button" type="reset">Clear filters</button></div>
          {filterError && <p role="alert" className="filter-error">{filterError}</p>}
        </form>
      </details>}
      <div aria-live="polite" className="sr-only">{visiblePage && `${products.length} products displayed`}</div>
      {loadError ? <><ErrorNote>{loadError}</ErrorNote><button className="button outline" onClick={() => setRetry(value => value + 1)}>Retry</button></>
        : !visiblePage && store ? <div className="empty" role="status">Loading products…</div>
        : products.length ? <div className="products">
        {products.map(item => {
          const discount = item.mrp_paise !== null && item.mrp_paise > item.selling_price_paise
            ? Math.round((item.mrp_paise-item.selling_price_paise) / item.mrp_paise * 100) : 0;
          return <article className="product" key={item.id}>
            <div className="product-image-wrap"><ProductPhoto product={item} />
              {discount > 0 && <span className="offer">{discount}% off</span>}
            </div>
            <div className="product-body"><h3>{store ? <Link href={listingUrl(store.slug,item.id)}>{item.name}</Link> : item.name}</h3><p>{[item.brand,item.base_unit].filter(Boolean).join(" · ")}</p>
              {(item.description || item.manufacturer || item.country_of_origin) && <details className="product-details">
              <summary>Product details</summary>
              {item.manufacturer && <p>Manufacturer · {item.manufacturer}</p>}
              {item.country_of_origin && <p>Origin · {item.country_of_origin}</p>}
              {item.description && <p>{item.description}</p>}
            </details>}
            <div className="stock-caption" title={`Stock updated ${shortDate(item.updated_at)}`}><Clock3 size={12} /> <span>{shortDate(item.updated_at)}</span></div>
              <div className="product-price"><div><strong>{money(item.selling_price_paise)}</strong>{discount > 0 && item.mrp_paise !== null && <del>{money(item.mrp_paise)}</del>}</div>
                <Quantity amount={quantities.get(item.id) ?? 0} limit={item.available} busy={busy} name={item.name} onChange={quantity => change(item,quantity)} /></div>
            </div>
          </article>;
        })}
      </div> : <Empty title={store ? "No matching products" : "Choose a delivery point"}>{store ? "Try another category or compare nearby stores." : "The catalog shows only products offered by stores that serve your location."}</Empty>}
      {featuredOnly && visiblePage && (visiblePage.items.length > products.length || visiblePage.nextCursor) &&
        <button className="button outline browse-all" onClick={() => setShowAll(true)}>View all products</button>}
      {!featuredOnly && (pages.length > 0 || visiblePage?.nextCursor) &&
        <nav className="store-pagination" aria-label="Store product pages">
          <button className="button outline" disabled={!pages.length} onClick={() => go(pages.slice(0,-1))}>Previous</button>
          <span>Page {pages.length + 1}</span>
          <button className="button outline" disabled={!visiblePage?.nextCursor} onClick={() => {
            if (visiblePage?.nextCursor) go([...pages,visiblePage.nextCursor]);
          }}>Next</button>
        </nav>}

    </section>
    <footer className="shop-footer"><span><CircleCheck size={17} /> KiranaConnect</span><Link href="/catalog/sources">Catalog sources and licences</Link></footer>
  </main>;
}

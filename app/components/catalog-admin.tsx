"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Archive, Camera, CircleCheck, Layers3, ListChecks, LoaderCircle, Package, PencilLine, Plus, RotateCcw, Search, Store } from "lucide-react";
import { money } from "@/lib/domain";
import type { CatalogCategory, CatalogProduct } from "@/lib/catalog-types";
import type { Mutate } from "./customer";
import { Empty, ErrorNote, Timestamp } from "./ui";
import { catalogUrl, readField, useCatalogQuery } from "./catalog-client";
import { BulkEditor, CategoryEditor, CategoryStatusEditor, ListingEditor, ProductEditor, ProductStatusEditor, Source } from "./catalog-editors";
import { BarcodeButton } from "./barcode-scanner";
import { CatalogPhoto, PhotoEditor } from "./catalog-media-ui";
import { CatalogSubmissions } from "./catalog-submissions";
import "./catalog.css";

const limit = 24;
const maxSelection = 100;
const formatCount = new Intl.NumberFormat("en-IN");
const listingViews = {
  listed:"All current listings", unavailable:"Hidden or out of stock", archived:"Archived listings",
} as const;
const productStatuses = { active:"Active", archived:"Archived", all:"All statuses" } as const;

type ListingView = keyof typeof listingViews;
type ProductStatus = keyof typeof productStatuses;
type Mode = "manage" | "inventory" | "browse";
function CatalogPanel({ title,description,actions,children }: {
  title:string;description?:string;actions?:ReactNode;children:ReactNode;
}) {
  const id = useId();
  return <section className="kc-catalog-panel panel" aria-labelledby={id}>
    <div className="kc-catalog-head">
      <div><h2 id={id}>{title}</h2>{description && <p>{description}</p>}</div>
      {actions}
    </div>
    {children}
  </section>;
}

function QueryFeedback({ pending,error,reload }: { pending:boolean;error?:string;reload:() => void }) {
  if (pending) return <p className="kc-catalog-feedback" role="status"><LoaderCircle className="spin" size={18} aria-hidden /> Loading catalog…</p>;
  if (!error) return null;
  return <div className="kc-catalog-feedback kc-query-error">
    <ErrorNote>{error}</ErrorNote><button className="button small outline" onClick={reload}><RotateCcw size={16} aria-hidden /> Retry</button>
  </div>;
}

export function CatalogAdmin({ busy,onChanged }: { busy:boolean;onChanged:() => void }) {
  const [view,setView] = useState<"products"|"categories"|"stores"|"review">("products");
  return <div className="kc-catalog-workspace">
    <nav className="kc-catalog-nav" aria-label="Catalog management">
      <button type="button" className="kc-catalog-tab" aria-pressed={view === "products"} onClick={() => setView("products")}><Package size={17} aria-hidden /> Products</button>
      <button type="button" className="kc-catalog-tab" aria-pressed={view === "categories"} onClick={() => setView("categories")}><Layers3 size={17} aria-hidden /> Categories</button>
      <button type="button" className="kc-catalog-tab" aria-pressed={view === "stores"} onClick={() => setView("stores")}><Store size={17} aria-hidden /> Store listings</button>
      <button type="button" className="kc-catalog-tab" aria-pressed={view === "review"} onClick={() => setView("review")}><ListChecks size={17} /> Product submissions</button>
    </nav>
    {view === "review" && <CatalogSubmissions onChanged={onChanged} />}
    {view === "products" && <CatalogProducts mode="manage" busy={busy} onChanged={onChanged} />}
    {view === "categories" && <Categories busy={busy} onChanged={onChanged} />}
    {view === "stores" && <AdminStores busy={busy} onChanged={onChanged} />}
  </div>;
}

function AdminStores({ busy,onChanged }: { busy:boolean;onChanged:() => void }) {
  const query = useCatalogQuery(catalogUrl({ limit:1 }));
  const [choice,setChoice] = useState("");
  const stores = query.page?.stores ?? [];
  const store = stores.find(item => item.id === choice) ?? stores[0];
  if (!query.page) return <CatalogPanel title="Store listings"><QueryFeedback {...query} /></CatalogPanel>;
  if (!store) return <CatalogPanel title="Store listings"><Empty title="No stores available">Create a merchant store from the overview to start listing products.</Empty></CatalogPanel>;
  return <div className="kc-catalog-workspace">
    <label className="field kc-catalog-store">Store
      <select value={store.id} onChange={event => setChoice(event.target.value)} disabled={busy}>
        {stores.map(item => <option key={item.id} value={item.id}>{item.name}{item.locality ? ` · ${item.locality}` : ""}{item.is_active ? "" : " · inactive"}</option>)}
      </select>
    </label>
    <StoreCatalog key={store.id} storeId={store.id} busy={busy} onChanged={onChanged} />
  </div>;
}

export function StoreCatalog({ storeId,busy,onChanged }: { storeId:string;busy:boolean;onChanged:() => void }) {
  const [view,setView] = useState<"inventory"|"browse"|"submit">("inventory");
  const [lookup,setLookup] = useState("");
  return <div className="kc-catalog-workspace">
    <nav className="kc-catalog-nav" aria-label="Store catalog sections">
      <button type="button" className="kc-catalog-tab" aria-pressed={view === "inventory"} onClick={() => setView("inventory")}><ListChecks size={17} aria-hidden /> Store inventory</button>
      <button type="button" className="kc-catalog-tab" aria-pressed={view === "browse"} onClick={() => { setLookup("");setView("browse"); }}><Plus size={17} aria-hidden /> Add from catalog</button>
      <button type="button" className="kc-catalog-tab" aria-pressed={view === "submit"} onClick={() => setView("submit")}><Package size={17} /> Missing products</button>
    </nav>
    {view === "inventory" && <CatalogProducts key="inventory" mode="inventory" storeId={storeId} busy={busy} onChanged={onChanged} openBrowse={() => { setLookup("");setView("browse"); }} />}
    {view === "browse" && <CatalogProducts key={`browse-${lookup}`} initialQuery={lookup} mode="browse" storeId={storeId} busy={busy} onChanged={onChanged} />}
    {view === "submit" && <CatalogSubmissions storeId={storeId} onChanged={onChanged} findProduct={q => { setLookup(q);setView("browse"); }} />}
  </div>;
}

type Filters = { q:string;brand:string;categoryId:string;status:ProductStatus;listing:ListingView };
const initialFilters:Filters = { q:"",brand:"",categoryId:"",status:"active",listing:"listed" };
const titles = {
  manage:{ title:"Catalog products", description:"Create and maintain the shared products that stores can list." },
  inventory:{ title:"Store inventory", description:"Manage stock, selling prices and customer visibility. Changes are audited." },
  browse:{ title:"Add products to this store", description:"Select products, then enter each selling price and opening stock." },
};

function CatalogProducts({ mode,storeId,busy,onChanged,openBrowse,initialQuery }: {
  mode:Mode;storeId?:string;busy:boolean;onChanged:() => void;openBrowse?:() => void;initialQuery?:string;
}) {
  const [filters,setFilters] = useState(initialQuery ? { ...initialFilters,q:initialQuery } : initialFilters);
  const [cursors,setCursors] = useState<(string|null)[]>([null]);
  const [selected,setSelected] = useState(() => new Map<string,CatalogProduct>());
  const [editor,setEditor] = useState<{ type:"edit"|"status"|"photo";product?:CatalogProduct }>();
  const [bulk,setBulk] = useState(false);
  const [success,setSuccess] = useState("");
  const manage = mode === "manage";
  const browse = mode === "browse";
  const query = useCatalogQuery(catalogUrl({
    storeId,q:filters.q,brand:filters.brand,categoryId:filters.categoryId,
    status:manage ? filters.status : browse ? "active" : "all",
    listing:manage ? undefined : browse ? "unlisted" : filters.listing,
    cursor:cursors.at(-1),limit,
  }));
  const header = titles[mode];

  function apply(next:Filters) {
    setCursors([null]);
    setFilters(next);
  }
  function updateFilters(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    apply({
      q:readField(fields,"q"),brand:readField(fields,"brand"),categoryId:readField(fields,"categoryId"),
      status:(readField(fields,"status") || "active") as ProductStatus,
      listing:(readField(fields,"listing") || "listed") as ListingView,
    });
  }
  function saved(message:string) {
    setEditor(undefined);
    setSuccess(message);
    query.reload();
    onChanged();
  }
  function toggleProducts(items:CatalogProduct[], select:boolean) {
    setSelected(previous => {
      const next = new Map(previous);
      for (const item of items) {
        if (!select) next.delete(item.id);
        else if (next.size < maxSelection) next.set(item.id,item);
      }
      return next;
    });
  }

  const activeCategories = query.categories ?? [];
  return <CatalogPanel {...header} actions={
    manage ? <button className="button small" disabled={busy || !query.page} onClick={() => setEditor({ type:"edit" })}><Plus size={17} aria-hidden /> New product</button>
      : !browse ? <button className="button small" disabled={busy} onClick={openBrowse}><Plus size={17} aria-hidden /> Add products</button> : undefined
  }>
    <CatalogFilters onSubmit={updateFilters} categories={activeCategories} mode={mode} initialQuery={initialQuery}
      onReset={filters !== initialFilters ? () => apply(initialFilters) : undefined} />
    {success && <p role="status" className="kc-catalog-saved"><CircleCheck size={18} aria-hidden /> {success}</p>}
    {browse && selected.size > 0 && <div className="kc-selection" aria-label="Selected catalog products">
      <div><strong>{formatCount.format(selected.size)} selected</strong><span>Selections carry across pages. Add up to 100 products at a time.</span></div>
      <div className="actions">
        <button className="quiet-button" onClick={() => setSelected(new Map())}>Clear selection</button>
        <button className="button small" disabled={busy} onClick={() => setBulk(true)}>Set prices and stock</button>
      </div>
    </div>}
    <QueryFeedback {...query} />
    {query.page && !query.error && <>
      {query.page.items.length > 0
        ? <ProductTable items={query.page.items} mode={mode} disabled={busy || query.pending} selected={selected} toggleProducts={toggleProducts}
          edit={product => setEditor({ type:"edit",product })} changeStatus={product => setEditor({ type:"status",product })} editPhoto={product => setEditor({ type:"photo",product })} />
        : !query.pending && <Empty title={filters.q || filters.brand || filters.categoryId ? "No matching products" : browse ? "No unlisted products" : "No products in this view"} icon={<Package size={30} aria-hidden />}>
          {filters.q || filters.brand || filters.categoryId ? "Try a shorter search or change the category." : browse ? "Items already listed at this store are managed in store inventory." : "Choose a different status or add a product."}
        </Empty>}
      <Pagination page={cursors.length} count={query.page.items.length} next={query.page.nextCursor} disabled={query.pending}
        previous={() => setCursors(stack => stack.length > 1 ? stack.slice(0,-1) : stack)}
        forward={cursor => setCursors(stack => [...stack,cursor])} />
    </>}
    {editor?.type === "edit" && manage && <ProductEditor product={editor.product} categories={activeCategories}
      onClose={() => setEditor(undefined)} onSaved={() => saved(editor.product ? "Product updated." : "Product created.")} />}
    {editor?.type === "edit" && !manage && storeId && editor.product?.listing && <ListingEditor product={editor.product} storeId={storeId}
      onClose={() => setEditor(undefined)} onSaved={() => saved("Store listing updated.")} />}
    {editor?.type === "photo" && editor.product && <PhotoEditor product={editor.product} storeId={storeId}
      onClose={() => setEditor(undefined)} onSaved={() => saved("Product photo updated.")} />}
    {editor?.type === "status" && editor.product && <ProductStatusEditor product={editor.product} storeId={storeId}
      onClose={() => setEditor(undefined)} onSaved={saved} />}
    {bulk && storeId && <BulkEditor storeId={storeId} selected={[...selected.values()]} onClose={() => setBulk(false)}
      onSaved={() => {
        saved(`${formatCount.format(selected.size)} ${selected.size === 1 ? "product added" : "products added"} to the store.`);
        setCursors([null]);setSelected(new Map());setBulk(false);
      }} />}
  </CatalogPanel>;
}

function CatalogFilters({ categories,mode,onSubmit,onReset,initialQuery }: {
  categories:CatalogCategory[];mode:Mode;onSubmit:(event:FormEvent<HTMLFormElement>) => void;onReset?:() => void;initialQuery?:string;
}) {
  const queryField = useRef<HTMLInputElement>(null);
  return <form className="kc-catalog-filters" role="search" aria-label="Find catalog products" onSubmit={onSubmit} onReset={onReset}>
    <label className="field kc-query-field">Search products
      <span className="kc-search-control"><Search size={17} aria-hidden /><input ref={queryField} name="q" type="search" defaultValue={initialQuery} placeholder="Name, brand or barcode" maxLength={120} /></span>
    </label>
    <label className="field">Category<select name="categoryId"><option value="">All categories</option>
      {categories.filter(category => !category.archived_at || mode !== "browse").map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
    </select></label>
    <label className="field">Brand<input name="brand" placeholder="Any brand" maxLength={120} /></label>
    {mode === "manage" && <label className="field">Status<select name="status">
      {Object.entries(productStatuses).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
    </select></label>}
    {mode === "inventory" && <label className="field">Status<select name="listing">
      {Object.entries(listingViews).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
    </select></label>}
    <div className="kc-filter-actions">
      <BarcodeButton onCode={code => {
        if (queryField.current) { queryField.current.value=code;queryField.current.form?.requestSubmit(); }
      }} />
      <button className="button small outline" type="submit"><Search size={16} aria-hidden /> Search</button>
      {onReset && <button className="quiet-button" type="reset">Clear</button>}
    </div>
  </form>;
}

function Pagination({ page,count,next,disabled,previous,forward }: {
  page:number;count:number;next:string|null;disabled:boolean;previous:() => void;forward:(value:string) => void;
}) {
  if (!count && page === 1) return null;
  return <nav aria-label="Catalog pages" className="kc-catalog-pagination">
    <span aria-live="polite">Page {page} · {count} {count === 1 ? "result" : "results"}</span>
    <div className="actions">
      <button className="button small outline" disabled={disabled || page === 1} onClick={previous}>Previous</button>
      <button className="button small outline" disabled={disabled || !next} onClick={() => { if (next) forward(next); }}>Next</button>
    </div>
  </nav>;
}

function TogglePage({ all,some,disabled,onToggle }: { all:boolean;some:boolean;disabled:boolean;onToggle:(picked:boolean) => void }) {
  const checkbox = useRef<HTMLInputElement>(null);
  useEffect(() => { if (checkbox.current) checkbox.current.indeterminate = some && !all; },[all,some]);
  return <input ref={checkbox} type="checkbox" aria-label="Select products on this page" checked={all} disabled={disabled} onChange={event => onToggle(event.target.checked)} />;
}

function ProductTable({ items,mode,disabled,selected,toggleProducts,edit,changeStatus,editPhoto }: {
  items:CatalogProduct[];mode:Mode;disabled:boolean;selected:Map<string,CatalogProduct>;
  toggleProducts:(items:CatalogProduct[],select:boolean) => void;edit:(product:CatalogProduct) => void;changeStatus:(product:CatalogProduct) => void;editPhoto:(product:CatalogProduct)=>void;
}) {
  const browse = mode === "browse";
  const inventory = mode === "inventory";
  const numberSelected = items.filter(item => selected.has(item.id)).length;
  const all = numberSelected === items.length;
  return <div className={`kc-table-wrap ${browse ? "kc-table-select" : ""}`}>
    <table role="table" className="kc-catalog-table" aria-label={inventory ? "Store listings" : "Catalog products"}>
      <thead role="rowgroup"><tr role="row">
        {browse && <th role="columnheader" scope="col" className="kc-check-cell"><TogglePage all={all} some={numberSelected > 0} disabled={disabled || (!numberSelected && selected.size >= maxSelection)}
          onToggle={picked => toggleProducts(items,picked && selected.size < maxSelection)} /></th>}
        <th role="columnheader" scope="col">Product</th><th role="columnheader" scope="col">Category</th>
        {inventory ? <><th role="columnheader" scope="col">Stock</th><th role="columnheader" scope="col">Price</th></> : <><th role="columnheader" scope="col">MRP</th><th role="columnheader" scope="col">Source</th></>}
        {!browse && <><th role="columnheader" scope="col">Status</th><th role="columnheader" scope="col"><span className="sr-only">Actions</span></th></>}
      </tr></thead>
      <tbody role="rowgroup">{items.map(product => {
        const listing = product.listing;
        const archived = inventory ? !!listing?.archived_at : !!product.archived_at;
        const picked = selected.has(product.id);
        return <tr role="row" key={product.id} data-selected={picked || undefined}>
          {browse && <td role="cell" className="kc-check-cell"><input type="checkbox" aria-label={`Select ${product.name}`} checked={picked}
            disabled={disabled || (!picked && selected.size >= maxSelection)} onChange={event => toggleProducts([product],event.target.checked)} /></td>}
          <th role="rowheader" scope="row" className="kc-product-title">
            <CatalogPhoto imageId={(inventory ? listing?.image_ids?.[0] ?? listing?.image_override_id : null)
              ?? product.image_ids?.[0] ?? product.default_image_id} builtIn={product.image_path}
              categoryIcon={product.category_icon} name="" className="kc-product-thumbnail" />
            <strong>{product.name}</strong>
            <span>{[product.brand,product.base_unit].filter(Boolean).join(" · ")}{product.barcode && <small className="kc-product-code">{product.barcode}</small>}</span>
          </th>
          <td role="cell" data-label="Category">{product.category_name}</td>
          {inventory && listing ? <>
            <td role="cell" data-label="Stock"><strong>{formatCount.format(listing.stock_quantity - listing.reserved_quantity)} available</strong>
              <small>{formatCount.format(listing.stock_quantity)} on hand · {formatCount.format(listing.reserved_quantity)} reserved</small></td>
            <td role="cell" data-label="Price"><strong>{money(listing.selling_price_paise)}</strong><small><Timestamp date={listing.updated_at} /></small></td>
          </> : <>
            <td role="cell" data-label="MRP">{product.mrp_paise == null ? <span className="kc-muted">Unverified</span> : money(product.mrp_paise)}</td>
            <td role="cell" data-label="Source"><Source product={product} /></td>
          </>}
          {!browse && <>
            <td role="cell" data-label="Status"><StatusBadge product={product} inventory={inventory} /></td>
            <td role="cell" className="kc-table-actions"><div className="actions">
              {!archived && <button className="button small outline" disabled={disabled} aria-label={`Edit ${product.name}`} onClick={() => edit(product)}><PencilLine size={15} aria-hidden /> Edit</button>}
              {!archived && <button className="quiet-button" disabled={disabled} aria-label={`Change photo for ${product.name}`} onClick={() => editPhoto(product)}><Camera size={16} /> Photo</button>}
              <button className="quiet-button" disabled={disabled} aria-label={`${archived ? "Restore" : "Archive"} ${product.name}`} onClick={() => changeStatus(product)}>
                {archived ? <RotateCcw size={16} aria-hidden /> : <Archive size={16} aria-hidden />}{archived ? "Restore" : "Archive"}
              </button>
            </div></td>
          </>}
        </tr>;
      })}</tbody>
    </table>
  </div>;
}

function StatusBadge({ product,inventory }: { product:CatalogProduct;inventory:boolean }) {
  const listing = product.listing;
  if (inventory && listing?.archived_at || !inventory && product.archived_at) return <span className="status kc-archived">Archived</span>;
  if (inventory && product.archived_at) return <span className="status red">Catalog archived</span>;
  if (inventory && listing && !listing.is_available) return <span className="status warm">Hidden</span>;
  if (inventory && listing && listing.stock_quantity <= listing.reserved_quantity) return <span className="status warm">Out of stock</span>;
  return <span className="status green">{inventory ? "Available" : "Active"}</span>;
}
export function MerchantSetup({ mutate,busy }: { mutate:Mutate;busy:boolean }) {
  return <form className="form-stack panel-form" onSubmit={async event => {
    event.preventDefault();const form = event.currentTarget;const fields = new FormData(form);
    if (await mutate({ kind:"merchant-create",ownerEmail:String(fields.get("ownerEmail")),name:String(fields.get("name")),slug:String(fields.get("slug")),
      address:String(fields.get("address")),locality:String(fields.get("locality")),lat:Number(fields.get("lat")),lon:Number(fields.get("lon")) })) form.reset();
  }}>
    <label className="field">Confirmed retailer email<input name="ownerEmail" type="email" required maxLength={254} autoComplete="email" /></label>
    <div className="form-row"><label className="field">Store name<input name="name" required maxLength={120} /></label>
    <label className="field">Store slug<input name="slug" required maxLength={70} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" placeholder="store-name" /></label></div>
    <label className="field">Address<input name="address" required maxLength={800} /></label><label className="field">Locality<input name="locality" required maxLength={120} /></label>
    <div className="form-row"><label className="field">Latitude<input name="lat" type="number" step="any" min="-90" max="90" required /></label>
    <label className="field">Longitude<input name="lon" type="number" step="any" min="-180" max="180" required /></label></div>
    <button className="button small" disabled={busy}>Create store for verification</button>
  </form>;
}


function Categories({ busy,onChanged }: { busy:boolean;onChanged:() => void }) {
  const query = useCatalogQuery(catalogUrl({ limit:1,status:"all" }));
  const [editor,setEditor] = useState<{ type:"edit"|"status";category?:CatalogCategory }>();
  const [success,setSuccess] = useState("");
  const [filter,setFilter] = useState("");
  const categories = query.page?.categories ?? [];
  const filtered = categories.filter(category => `${category.name} ${category.slug}`.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()));
  const parentNames = new Map(categories.map(category => [category.id,category.name]));
  function saved(message:string) {
    setSuccess(message);
    setEditor(undefined);
    query.reload();
    onChanged();
  }
  return <CatalogPanel title="Catalog categories" description="Maintain the categories shoppers and store teams use to find products." actions={
    <button className="button small" disabled={busy || !query.page} onClick={() => setEditor({ type:"edit" })}><Plus size={17} aria-hidden /> New category</button>
  }>
    <label className="field kc-category-search">Filter categories<input type="search" value={filter} onChange={event => setFilter(event.target.value)} /></label>
    {success && <p role="status" className="kc-catalog-saved"><CircleCheck size={18} aria-hidden /> {success}</p>}
    <QueryFeedback {...query} />
    {!!filtered.length && <div className="kc-table-wrap">
      <table role="table" className="kc-catalog-table" aria-label="Catalog categories">
        <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Category</th><th role="columnheader" scope="col">Parent category</th><th role="columnheader" scope="col">Status</th><th role="columnheader" scope="col"><span className="sr-only">Actions</span></th></tr></thead>
        <tbody role="rowgroup">{filtered.map(category => <tr role="row" key={category.id}>
          <th role="rowheader" scope="row" className="kc-product-title"><strong>{category.name}</strong><small>{category.slug}</small></th>
          <td role="cell" data-label="Parent category">{category.parent_id ? parentNames.get(category.parent_id) ?? "—" : "—"}</td>
          <td role="cell" data-label="Status"><span className={`status ${category.archived_at ? "kc-archived" : "green"}`}>{category.archived_at ? "Archived" : "Active"}</span></td>
          <td role="cell" className="kc-table-actions"><div className="actions">
            {!category.archived_at && <button className="button small outline" disabled={busy || query.pending}
              aria-label={`Edit ${category.name}`} onClick={() => setEditor({ type:"edit",category })}><PencilLine size={15} aria-hidden /> Edit</button>}
            <button className="quiet-button" disabled={busy || query.pending} aria-label={`${category.archived_at ? "Restore" : "Archive"} ${category.name}`}
              onClick={() => setEditor({ type:"status",category })}>
              {category.archived_at ? <RotateCcw size={15} aria-hidden /> : <Archive size={15} aria-hidden />}{category.archived_at ? "Restore" : "Archive"}
            </button>
          </div></td>
        </tr>)}</tbody>
      </table>
    </div>}
    {!query.pending && !query.error && !filtered.length && <Empty title={filter ? "No matching categories" : "No categories"} icon={<Layers3 size={28} aria-hidden />} />}
    {editor?.type === "edit" && <CategoryEditor category={editor.category} categories={categories} onClose={() => setEditor(undefined)}
      onSaved={() => saved(editor.category ? "Category updated." : "Category created.")} />}
    {editor?.type === "status" && editor.category && <CategoryStatusEditor category={editor.category} onClose={() => setEditor(undefined)} onSaved={saved} />}
  </CatalogPanel>;
}


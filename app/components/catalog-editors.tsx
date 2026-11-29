"use client";

import { useState, type FormEvent } from "react";
import { Database } from "lucide-react";
import { money } from "@/lib/domain";
import type { CatalogMutation } from "@/lib/catalog-schemas";
import type { CatalogCategory, CatalogProduct } from "@/lib/catalog-types";
import { readField, useCatalogCommand, type CommandState } from "./catalog-client";
import { ErrorNote, Sheet } from "./ui";
import { BarcodeButton } from "./barcode-scanner";

type ProductFields = Omit<Extract<CatalogMutation,{ kind:"product-create" }>,"kind">;
const formatCount = new Intl.NumberFormat("en-IN");

function ModalError({ command }: { command:CommandState }) {
  return command.error ? <ErrorNote>{command.error}</ErrorNote> : null;
}

export function Source({ product }: { product:CatalogProduct }) {
  if (!product.source_name) return <span>Manual entry</span>;
  const url = product.source_url?.startsWith("https://") ? product.source_url : undefined;
  const label = product.source_name;
  return <span className="kc-source">
    {url ? <a href={url} target="_blank" rel="noreferrer" aria-label={`${label} source for ${product.name}`}>{label}</a> : <span>{label}</span>}
    {product.source_license && <small>{product.source_license}</small>}
  </span>;
}

export function ProductEditor({ product,categories,onSaved,onClose }: {
  product?:CatalogProduct;categories:CatalogCategory[];onSaved:() => void;onClose:() => void;
}) {
  const command = useCatalogCommand(onSaved);
  const [barcode,setBarcode] = useState(product?.barcode ?? "");
  const active = categories.filter(category => !category.archived_at);
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const mrp = readField(fields,"mrp");
    const values:ProductFields = {
      name:readField(fields,"name"),unit:readField(fields,"unit"),categoryId:readField(fields,"category"),
      manufacturer:readField(fields,"manufacturer") || null,countryOfOrigin:readField(fields,"countryOfOrigin") || null,
      description:readField(fields,"description") || null,brand:readField(fields,"brand") || null,barcode:readField(fields,"barcode") || null,mrp:mrp ? Math.round(Number(mrp)*100) : null,
    };
    await command.submit(product
      ? { ...values,kind:"product-update",id:product.id,version:product.version }
      : { ...values,kind:"product-create" });
  }
  return <Sheet title={product ? "Edit catalog product" : "New catalog product"} onClose={onClose} closeDisabled={command.pending}>
    <ModalError command={command} />
    {!active.length && <ErrorNote>Create an active category before saving a product.</ErrorNote>}
    <form className="form-stack kc-edit-form" onSubmit={save}>
      <fieldset disabled={command.pending}>
        <label className="field">Product name<input name="name" defaultValue={product?.name} required maxLength={120} autoFocus /></label>
        <label className="field">Category<select name="category" defaultValue={product?.category_id ?? ""} required>
          <option value="">Choose a category</option>
          {active.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
        </select></label>
        <div className="form-row">
          <label className="field">Unit or pack size<input name="unit" defaultValue={product?.base_unit} placeholder="500 g" required maxLength={80} /></label>
          <label className="field">Brand<input name="brand" defaultValue={product?.brand ?? ""} maxLength={120} /></label>
        </div>
        <div className="actions"><label className="field">Barcode or SKU<input name="barcode" value={barcode} maxLength={60}
            onChange={event => setBarcode(event.target.value)} /></label><BarcodeButton onCode={setBarcode} /></div>
        <label className="field">Verified MRP (₹)<input name="mrp" type="number" min="0" max="1000000" step=".01" defaultValue={product?.mrp_paise == null ? "" : product.mrp_paise/100} />
          <small>Use the MRP printed on the pack when you can verify it.</small>
        </label>
        <div className="form-row"><label className="field">Manufacturer<input name="manufacturer" maxLength={120} defaultValue={product?.manufacturer ?? ""} /></label>
          <label className="field">Country of origin<input name="countryOfOrigin" maxLength={100} defaultValue={product?.country_of_origin ?? ""} /></label></div>
        <label className="field">Product details<textarea name="description" rows={3} maxLength={2000} defaultValue={product?.description ?? ""}
          placeholder="Ingredients, allergens and storage instructions" /></label>
        {product?.source_name && <div className="kc-form-source"><Database size={16} aria-hidden /> <Source product={product} /></div>}
      </fieldset>
      <div className="actions">
        <button className="button" type="submit" disabled={command.pending || !active.length}>{command.pending ? "Saving…" : product ? "Save product" : "Create product"}</button>
        <button className="button outline" type="button" onClick={onClose} disabled={command.pending}>Cancel</button>
      </div>
    </form>
  </Sheet>;
}

export function ListingEditor({ product,storeId,onSaved,onClose }: {
  product:CatalogProduct;storeId:string;onSaved:() => void;onClose:() => void;
}) {
  const item = product.listing!;
  const command = useCatalogCommand(onSaved);
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    await command.submit({ kind:"listing-update",storeId,id:item.id,version:item.version,
      quantity:Number(fields.get("quantity")),price:Math.round(Number(fields.get("price"))*100),
      available:product.archived_at ? item.is_available : fields.has("available"),note:readField(fields,"reason"),
    });
  }
  return <Sheet title="Edit store listing" onClose={onClose} closeDisabled={command.pending}>
    <ModalError command={command} />
    <div className="kc-editor-context">
      <strong>{product.name}</strong>
      <span>{[product.brand,product.base_unit].filter(Boolean).join(" · ")}</span>
      <span>{formatCount.format(item.reserved_quantity)} reserved for existing orders</span>
    </div>
    <form className="form-stack kc-edit-form" onSubmit={save}>
      <fieldset disabled={command.pending}>
        <div className="form-row">
          <label className="field">On-hand stock<input type="number" name="quantity" min={item.reserved_quantity} max={1000000} step="1"
            defaultValue={item.stock_quantity} required autoFocus /></label>
          <label className="field">Selling price (₹)<input type="number" name="price" min="0" max="1000000" step=".01" defaultValue={item.selling_price_paise/100} required /></label>
        </div>
        {product.archived_at
          ? <p className="kc-muted">Catalog archive keeps this product hidden from shoppers.</p>
          : <label className="check"><input type="checkbox" name="available" defaultChecked={item.is_available} /> Show in this storefront</label>}
        <label className="field">Adjustment reason<input name="reason" required maxLength={800} placeholder="Stock count or price update" /></label>
      </fieldset>
      <div className="actions">
        <button className="button" type="submit" disabled={command.pending}>{command.pending ? "Saving…" : "Save listing"}</button>
        <button className="button outline" type="button" onClick={onClose} disabled={command.pending}>Cancel</button>
      </div>
    </form>
  </Sheet>;
}

export function ProductStatusEditor({ product,storeId,onSaved,onClose }: {
  product:CatalogProduct;storeId?:string;onSaved:(message:string) => void;onClose:() => void;
}) {
  const item = storeId ? product.listing : undefined;
  const target = item ?? product;
  const restore = !!target.archived_at;
  const noun = item ? "Store listing" : "Catalog product";
  const action = restore ? "Restore" : "Archive";
  const command = useCatalogCommand(() => onSaved(`${noun} ${restore ? "restored" : "archived"}.`));
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const identity = { id:target.id,version:target.version };
    await command.submit(item && storeId
      ? { ...identity,kind:restore ? "listing-restore" : "listing-archive",storeId,note:readField(fields,"reason") }
      : { ...identity,kind:restore ? "product-restore" : "product-archive" });
  }
  let effect = "This product will be hidden in every store. Existing orders and stock records will be preserved.";
  if (item) {
    effect = restore ? "The listing returns to inventory as hidden. Review the price and stock before making it visible to shoppers."
      : "This item will be hidden in this storefront. Existing order reservations stay intact.";
  } else if (restore) {
    effect = "This product will return to the shared catalog. Current store listings may become visible again according to their availability settings.";
  }
  return <Sheet title={`${action} ${noun.toLowerCase()}`} onClose={onClose} closeDisabled={command.pending}>
    <ModalError command={command} />
    <p className="kc-editor-context"><strong>{product.name}</strong><span>{effect}</span></p>
    <form className="form-stack" onSubmit={save}>
      {item && <label className="field">Reason<input name="reason" required maxLength={800} disabled={command.pending} autoFocus /></label>}
      <div className="actions">
        <button type="submit" className="button" disabled={command.pending}>{command.pending ? "Saving…" : action}</button>
        <button type="button" className="button outline" onClick={onClose}>Cancel</button>
      </div>
    </form>
  </Sheet>;
}

export function BulkEditor({ storeId,selected,onSaved,onClose }: {
  storeId:string;selected:CatalogProduct[];onSaved:() => void;onClose:() => void;
}) {
  const command = useCatalogCommand(onSaved);
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const items = selected.map(product => ({
      productId:product.id,quantity:Number(fields.get(`stock-${product.id}`)),
      price:Math.round(Number(fields.get(`price-${product.id}`))*100),available:fields.has(`available-${product.id}`),
    }));
    await command.submit({ kind:"listings-add",storeId,items,note:readField(fields,"reason") });
  }
  const title = selected.length === 1 ? "Set up store listing" : `Set up ${formatCount.format(selected.length)} store listings`;
  return <Sheet title={title} onClose={onClose} closeDisabled={command.pending}>
    <ModalError command={command} />
    <p className="kc-editor-context">Enter a selling price for each item. Choose which listings to show in your storefront.</p>
    <form className="form-stack kc-edit-form" onSubmit={save}>
      <fieldset disabled={command.pending}>
        {selected.map(product => <fieldset className="kc-bulk-item" key={product.id}>
          <legend>{product.name}</legend>
          <p className="kc-bulk-meta">{[product.brand,product.base_unit].filter(Boolean).join(" · ")}
            {product.mrp_paise != null && ` · MRP ${money(product.mrp_paise)}`}</p>
          <div className="form-row">
            <label className="field">Opening stock<input name={`stock-${product.id}`} type="number" min="0" max={1000000} step="1" defaultValue="0" required /></label>
            <label className="field">Selling price (₹)<input name={`price-${product.id}`} type="number" min="0" max="1000000" step=".01" required /></label>
          </div>
          <label className="check"><input type="checkbox" name={`available-${product.id}`} /> Show in this storefront</label>
        </fieldset>)}
        <label className="field">Listing reason<input name="reason" required maxLength={800} placeholder="Initial stock or seasonal assortment" /></label>
      </fieldset>
      <div className="actions">
        <button className="button" type="submit" disabled={command.pending}>{command.pending ? "Adding…" : selected.length === 1 ? "Add listing" : "Add listings"}</button>
        <button className="button outline" type="button" onClick={onClose} disabled={command.pending}>Cancel</button>
      </div>
    </form>
  </Sheet>;
}

const iconChoices = {
  package:"Package",carrot:"Vegetable",apple:"Fruit",milk:"Dairy",wheat:"Grain",beans:"Pulses",sandwich:"Prepared food","cup-soda":"Drink",
};
export function CategoryEditor({ category,categories,onSaved,onClose }: {
  category?:CatalogCategory;categories:CatalogCategory[];onSaved:() => void;onClose:() => void;
}) {
  const command = useCatalogCommand(onSaved);
  const [slug,setSlug] = useState(category?.slug ?? "");
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const selectedIcon = readField(fields,"icon");
    const values = { name:readField(fields,"name"),slug:readField(fields,"slug"),
      icon:Object.hasOwn(iconChoices,selectedIcon) ? selectedIcon as keyof typeof iconChoices : undefined,
      parentId:readField(fields,"parent") || null };
    await command.submit(category
      ? { ...values,kind:"category-update",id:category.id,version:category.version }
      : { ...values,kind:"category-create" });
  }
  return <Sheet title={category ? "Edit category" : "New category"} onClose={onClose} closeDisabled={command.pending}>
    <ModalError command={command} />
    <form className="form-stack kc-edit-form" onSubmit={save}>
      <fieldset disabled={command.pending}>
        <label className="field">Name<input name="name" defaultValue={category?.name} required maxLength={120} autoFocus onBlur={event => {
          if (!slug) setSlug(event.target.value.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,70).replace(/-$/,""));
        }} /></label>
        <label className="field">Slug<input name="slug" value={slug} onChange={event => setSlug(event.target.value)} required maxLength={70}
          pattern="[a-z0-9]+(?:-[a-z0-9]+)*" />
          <small>Use lowercase letters, numbers and hyphens.</small>
        </label>
        <label className="field">Parent category<select name="parent" defaultValue={category?.parent_id ?? ""}>
          <option value="">None</option>
          {categories.filter(item => item.id !== category?.id && !item.archived_at).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <label className="field">Icon<select name="icon" defaultValue={category?.icon ?? "package"}>
          {category?.icon && !(category.icon in iconChoices) && <option value={category.icon}>Keep current icon</option>}
          {Object.entries(iconChoices).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
      </fieldset>
      <div className="actions">
        <button className="button" type="submit" disabled={command.pending}>{command.pending ? "Saving…" : category ? "Save category" : "Create category"}</button>
        <button className="button outline" type="button" onClick={onClose} disabled={command.pending}>Cancel</button>
      </div>
    </form>
  </Sheet>;
}

export function CategoryStatusEditor({ category,onSaved,onClose }: {
  category:CatalogCategory;onSaved:(message:string) => void;onClose:() => void;
}) {
  const archived = !!category.archived_at;
  const command = useCatalogCommand(() => onSaved(archived ? "Category restored." : "Category archived."));
  return <Sheet title={archived ? "Restore category" : "Archive category"} onClose={onClose} closeDisabled={command.pending}>
    <ModalError command={command} />
    <p className="kc-editor-context">
      <strong>{category.name}</strong>
      <span>{archived ? "Restore this category to make it available for active catalog products."
        : "Move or archive active products and subcategories before archiving this category."}</span>
    </p>
    <div className="actions">
      <button className="button" type="button" disabled={command.pending} onClick={() => void command.submit({
        kind:archived ? "category-restore" : "category-archive",id:category.id,version:category.version,
      })}>{command.pending ? "Saving…" : archived ? "Restore" : "Archive"}</button>
      <button className="button outline" type="button" onClick={onClose} disabled={command.pending}>Cancel</button>
    </div>
  </Sheet>;
}

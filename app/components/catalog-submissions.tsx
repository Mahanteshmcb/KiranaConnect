"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { PackagePlus } from "lucide-react";
import { money } from "@/lib/domain";
import { BarcodeButton } from "./barcode-scanner";
import { CatalogPhoto, catalogWrite, uploadProductPhoto } from "./catalog-media-ui";
import { Empty, ErrorNote, Sheet, Status } from "./ui";

type Item = {
  id:string;name:string;brand?:string;barcode?:string;base_unit:string;mrp_paise?:number | null;
  manufacturer?:string;country_of_origin?:string;description:string;category_name?:string;proposed_category?:string;
  image_id?:string;status:string;review_note?:string;product_id?:string;store_name:string;
};
type Data = { categories:{ id:string;name:string }[];items:Item[] };

export function CatalogSubmissions({ storeId,onChanged,findProduct }:{ storeId?:string;onChanged:()=>void;findProduct?:(q:string)=>void }) {
  const [data,setData] = useState<Data>();
  const [revision,setRevision] = useState(0);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [adding,setAdding] = useState(false);
  useEffect(() => {
    const control = new AbortController();
    fetch(`/api/catalog/submissions${storeId ? `?store=${encodeURIComponent(storeId)}` : ""}`,{ signal:control.signal,cache:"no-store" })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        if (!control.signal.aborted) setData(data);
      }).catch(error => { if (!control.signal.aborted) setError(error.message ?? "Submissions are unavailable."); });
    return () => control.abort();
  },[storeId,revision]);
  function update() { setError("");setRevision(value=>value+1);onChanged(); }
  async function review(event:FormEvent<HTMLFormElement>,id:string) {
    event.preventDefault();const fields = new FormData(event.currentTarget);
    setBusy(true);setError("");
    try {
      await catalogWrite("/api/catalog/submissions","POST",{ action:"review",id,approve:fields.get("decision")==="approve",
        note:String(fields.get("note")) },crypto.randomUUID());
      update();
    } catch (error) { setError(error instanceof Error ? error.message : "The decision could not be saved."); }
    finally { setBusy(false); }
  }
  return <section className="panel">
    <div className="panel-head"><h2>{storeId ? "Products you submitted" : "Review retailer products"}</h2>
      <p>{storeId ? "Add missing products for catalog review before listing them in your store." : "Review packaging details, barcode and image rights before publishing a global product."}</p>
    </div>
    {storeId && <button className="button small" disabled={!data} onClick={() => setAdding(true)}><PackagePlus size={17} /> Submit missing product</button>}
    {error && <ErrorNote>{error}</ErrorNote>}
    {!data && !error && <p role="status">Loading submissions…</p>}
    {data && !data.items.length && <Empty title="No product submissions yet" />}
    {data && data.items.length > 0 && <div className="card-grid submissions-grid">{data.items.map(item => <article className="ops-card" key={item.id}>
      <header><div><h3>{item.name}</h3><small>{item.store_name} · {item.category_name ?? item.proposed_category}</small></div><Status value={item.status} /></header>
      {item.image_id && <CatalogPhoto imageId={item.image_id} name={item.name} />}
      <p>{[item.brand,item.base_unit,item.barcode,item.mrp_paise != null ? `MRP ${money(item.mrp_paise)}` : ""].filter(Boolean).join(" · ")}</p>
      <p>{item.description}</p>
      {(item.manufacturer || item.country_of_origin) && <small>{[item.manufacturer,item.country_of_origin].filter(Boolean).join(" · ")}</small>}
      {item.review_note && <p className="substitution">{item.review_note}</p>}
      {storeId && item.status==="approved" && findProduct && <button className="button small outline" onClick={() => findProduct(item.barcode ?? item.name)}>Find approved product</button>}
      {!storeId && item.status==="pending" && <form className="form-stack" onSubmit={event => void review(event,item.id)}>
        <label className="field">Decision<select name="decision"><option value="approve">Approve product</option><option value="reject">Reject submission</option></select></label>
        <label className="field">Review note<textarea name="note" required maxLength={800} rows={2} /></label>
        <button className="button small" disabled={busy}>Save decision</button>
      </form>}
    </article>)}</div>}
    {adding && data && storeId && <SubmissionForm categories={data.categories} storeId={storeId}
      onClose={() => setAdding(false)} onSaved={() => { setAdding(false);update(); }} />}
  </section>;
}

function SubmissionForm({ storeId,categories,onClose,onSaved }:{
  storeId:string;categories:Data["categories"];onClose:()=>void;onSaved:()=>void;
}) {
  const [category,setCategory] = useState("");
  const [barcode,setBarcode] = useState("");
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const upload = useRef<{ file:File; id?:string; key:string }>(undefined);
  const replay = useRef<{ body:string; key:string }>(undefined);
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();const fields = new FormData(event.currentTarget);
    const get = (name:string) => String(fields.get(name) ?? "").trim() || null;
    setBusy(true);setError("");
    try {
      const file = fields.get("file");
      let imageId:null|string = null;
      if (file instanceof File && file.size) {
        if (!upload.current || upload.current.file.name !== file.name || upload.current.file.lastModified !== file.lastModified || upload.current.file.size !== file.size) {
          upload.current = { file,key:crypto.randomUUID() };
        }
        upload.current.id ??= await uploadProductPhoto(file,storeId,upload.current.key);
        imageId = upload.current.id;
      }
      const mrp = get("mrp");
      const request = { action:"submit",storeId,name:get("name"),brand:get("brand"),baseUnit:get("unit"),barcode:barcode.trim() || null,
        mrp:mrp===null ? null : Math.round(Number(mrp)*100),manufacturer:get("manufacturer"),country:get("country"),
        description:get("details"),categoryId:category==="new" ? null : category,proposedCategory:category==="new" ? get("proposed") : null,imageId };
      const body = JSON.stringify(request);
      if (replay.current?.body !== body) replay.current = { body,key:crypto.randomUUID() };
      await catalogWrite("/api/catalog/submissions","POST",request,replay.current.key);
      onSaved();
    } catch (error) { setError(error instanceof Error ? error.message : "The product could not be submitted."); }
    finally { setBusy(false); }
  }
  return <Sheet title="Submit a missing product" onClose={onClose} closeDisabled={busy}>
    {error && <ErrorNote>{error}</ErrorNote>}
    <form className="form-stack" onSubmit={submit}>
      <label className="field">Product name<input name="name" required maxLength={120} /></label>
      <div className="form-row"><label className="field">Brand<input name="brand" maxLength={120} /></label>
        <label className="field">Unit or pack size<input name="unit" required maxLength={80} placeholder="500 g" /></label></div>
      <div className="actions"><label className="field">Barcode or SKU<input name="barcode" value={barcode} maxLength={60} onChange={event => setBarcode(event.target.value)} /></label>
        <BarcodeButton onCode={setBarcode} /></div>
      <label className="field">Category<select required value={category} onChange={event => setCategory(event.target.value)}>
        <option value="">Choose a category</option><option value="new">Propose a new category</option>
        {categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      {category==="new" && <label className="field">New category name<input name="proposed" required maxLength={120} /></label>}
      <div className="form-row"><label className="field">Manufacturer<input name="manufacturer" maxLength={120} /></label>
        <label className="field">Country of origin<input name="country" maxLength={100} /></label></div>
      <label className="field">Verified MRP (₹)<input name="mrp" type="number" min="0" max="1000000" step=".01" /></label>
      <label className="field">Product details<textarea name="details" required rows={4} maxLength={2000} placeholder="Key details from the label, such as ingredients, storage and allergens" /></label>
      <label className="field">Product photo<input name="file" type="file" accept="image/jpeg,image/png,image/webp" /></label>
      <small>Use an image you own or have permission to use.</small>
      <button className="button" disabled={busy}>{busy ? "Submitting…" : "Submit for catalog review"}</button>
    </form>
  </Sheet>;
}

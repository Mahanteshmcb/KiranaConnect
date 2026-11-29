"use client";

import { useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ImagePlus, Trash2 } from "lucide-react";
import { CategoryIcon, ErrorNote, Sheet } from "./ui";
import type { CatalogProduct } from "@/lib/catalog-types";

export async function catalogWrite<T>(endpoint:string,method:"POST"|"PATCH",body:FormData | object,key:string):Promise<T> {
  const headers = new Headers({ "Idempotency-Key":key });
  if (!(body instanceof FormData)) headers.set("Content-Type","application/json");
  const response = await fetch(endpoint,{ method,headers,body:body instanceof FormData ? body : JSON.stringify(body),cache:"no-store" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? "Your changes could not be saved.");
  return data as T;
}
export async function uploadProductPhoto(file:File,storeId:string | undefined,key:string) {
  const body = new FormData();
  body.set("file",file);
  if (storeId) body.set("storeId",storeId);
  return (await catalogWrite<{ id:string }>("/api/catalog/images","POST",body,key)).id;
}

export function CatalogPhoto({ imageId,builtIn,name,categoryIcon,className = "catalog-picture" }:{
  imageId?:string | null;builtIn?:string | null;name:string;categoryIcon?:string;className?:string;
}) {
  if (imageId) return <img className={className} src={`/api/catalog/images/${imageId}`} alt={name} loading="lazy" />;
  return <div role={name ? "img" : undefined} aria-label={name || undefined} aria-hidden={name ? undefined : true}
    className={`${className} product-photo photo-${builtIn || "plain"}`}>
    {!builtIn && <CategoryIcon name={categoryIcon || "package"} />}
  </div>;
}

export function PhotoEditor({ product,storeId,onClose,onSaved }:{
  product:CatalogProduct;storeId?:string;onClose:()=>void;onSaved:()=>void;
}) {
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [imageIds,setImageIds] = useState<string[]>(() => storeId
    ? product.listing?.image_ids ?? []
    : product.image_ids?.length ? product.image_ids : product.default_image_id ? [product.default_image_id] : []);
  const [active,setActive] = useState(0);
  const attempt = useRef(new WeakMap<File,{ key:string;imageId?:string }>());
  const replay = useRef<{ body:string;key:string } | undefined>(undefined);
  const inherited = storeId ? product.image_ids ?? [] : [];
  const displayed = imageIds.length ? imageIds : inherited;
  const activeImage = displayed[active];

  async function addFiles(files:FileList | null) {
    if (busy) return;
    const selected = Array.from(files ?? []);
    if (!selected.length) return;
    if (imageIds.length + selected.length > 8) {
      setError("A product can have up to eight photos.");
      return;
    }
    setBusy(true);setError("");
    try {
      const next = [...imageIds];
      for (const file of selected) {
        const upload = attempt.current.get(file) ?? { key:crypto.randomUUID() };
        attempt.current.set(file,upload);
        upload.imageId ??= await uploadProductPhoto(file,storeId,upload.key);
        if (!next.includes(upload.imageId)) next.push(upload.imageId);
        setImageIds([...next]);
      }
      setActive(next.length - 1);
    } catch (error) { setError(error instanceof Error ? error.message : "The photo could not be saved."); }
    finally { setBusy(false); }
  }

  async function saveGallery(next = imageIds) {
    if (busy) return;
    setBusy(true);setError("");
    const input = {
      id:storeId ? product.listing!.id : product.id,storeId,imageIds:next,
      version:storeId ? product.listing!.version : product.version,
    };
    const body = JSON.stringify(input);
    if (replay.current?.body !== body) replay.current = { body,key:crypto.randomUUID() };
    try {
      await catalogWrite("/api/catalog/images","PATCH",input,replay.current.key);
      replay.current = undefined;
      onSaved();
    } catch (error) { setError(error instanceof Error ? error.message : "The photos could not be saved."); }
    finally { setBusy(false); }
  }

  function removeImage(imageId:string) {
    const next = imageIds.filter(id=>id!==imageId);
    setImageIds(next);
    setActive(index=>Math.max(0,Math.min(index,next.length-1)));
  }

  function moveImage(direction:-1|1) {
    const target = active+direction;
    if (target<0 || target>=imageIds.length) return;
    const next = [...imageIds];
    [next[active],next[target]] = [next[target],next[active]];
    setImageIds(next);
    setActive(target);
  }

  return <Sheet title={storeId ? "Store product photo" : "Default catalog photo"} onClose={onClose} closeDisabled={busy}>
    <div className="sheet-stack">
      {error && <ErrorNote>{error}</ErrorNote>}
      <strong>{product.name}</strong>
      <div className="kc-photo-gallery">
        <div className="kc-photo-stage">
          <CatalogPhoto imageId={activeImage} builtIn={product.image_path} categoryIcon={product.category_icon} name={product.name} />
          {displayed.length > 1 && <>
            <button type="button" className="kc-photo-arrow kc-photo-prev" aria-label="Previous photo"
              onClick={() => setActive(index=>(index+displayed.length-1)%displayed.length)}><ChevronLeft size={19} /></button>
            <button type="button" className="kc-photo-arrow kc-photo-next" aria-label="Next photo"
              onClick={() => setActive(index=>(index+1)%displayed.length)}><ChevronRight size={19} /></button>
            <span className="kc-photo-count" aria-live="polite">{active+1} / {displayed.length}</span>
          </>}
        </div>
        {imageIds.length > 0 && <div className="kc-photo-tools">
          <div className="kc-photo-thumbnails" aria-label="Uploaded photos">
            {imageIds.map((id,index)=><div className="kc-photo-thumbnail" key={id}>
              <button type="button" aria-label={`Show photo ${index+1}`} aria-pressed={active===index} onClick={()=>setActive(index)}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/catalog/images/${id}`} alt="" />
              </button>
              <button type="button" aria-label={`Remove photo ${index+1}`} disabled={busy} onClick={()=>removeImage(id)}><Trash2 size={14} /></button>
            </div>)}
          </div>
          <div className="actions">
            <button type="button" className="button small outline" disabled={busy || active<=0} onClick={()=>moveImage(-1)}>Move earlier</button>
            <button type="button" className="button small outline" disabled={busy || active>=imageIds.length-1} onClick={()=>moveImage(1)}>Move later</button>
          </div>
        </div>}
      </div>
      {storeId && <p className="subtle">{imageIds.length ? "This store’s photos replace the catalog photos." : "This store uses the catalog photos when available."}</p>}
      <label className="field">Add photos
        <input type="file" multiple accept="image/jpeg,image/png,image/webp" disabled={busy || imageIds.length>=8}
          onChange={event=>void addFiles(event.currentTarget.files)} />
      </label>
      <small>Select up to {8-imageIds.length} more JPG, PNG or WebP photos. Each photo must be under 4 MB and you must have permission to use it.</small>
      <button type="button" className="button" disabled={busy} onClick={()=>void saveGallery()}>
        <ImagePlus size={17} /> {busy ? "Saving…" : "Save photo gallery"}
      </button>
      {storeId && imageIds.length>0 && <button type="button" className="button outline" disabled={busy} onClick={()=>void saveGallery([])}>Use catalog photos</button>}
      {!storeId && imageIds.length>0 && <button type="button" className="button outline" disabled={busy} onClick={()=>void saveGallery([])}>Remove all uploaded photos</button>}
    </div>
  </Sheet>;
}

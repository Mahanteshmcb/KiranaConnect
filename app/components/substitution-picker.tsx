"use client";

import { useState } from "react";
import { Search } from "lucide-react";
import { money } from "@/lib/domain";
import type { SubstitutionCandidate, SubstitutionPage } from "@/lib/substitution-candidates";
import { useResourceQuery } from "./catalog-client";
import { ErrorNote } from "./ui";

export function SubstitutionPicker({ orderId,itemId,busy }: { orderId:string;itemId:string;busy:boolean }) {
  const [draft,setDraft] = useState("");
  const [search,setSearch] = useState("");
  const [pages,setPages] = useState<(string|null)[]>([null]);
  const [picked,setPicked] = useState<SubstitutionCandidate | "remove" | null>(null);
  const params = new URLSearchParams({ orderId,itemId,q:search });
  const cursor = pages.at(-1);
  if (cursor) params.set("cursor",cursor);
  const query = useResourceQuery<SubstitutionPage>(`/api/orders/substitutions?${params}`);
  const found = query.page?.items ?? [];
  const options = picked && picked !== "remove" && !found.some(item => item.id === picked.id) ? [picked,...found] : found;
  const next = query.page?.nextCursor;
  function find() {
    setSearch(draft.trim());
    setPages([null]);
  }
  return <div className="kc-replacement-picker">
    <div className="kc-replacement-search">
      <label className="field">Find a replacement
        <input type="search" maxLength={120} placeholder="Name, brand or barcode" value={draft} onChange={event => setDraft(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter") { event.preventDefault();find(); } }} />
      </label>
      <button className="button small outline" type="button" disabled={busy} onClick={find}><Search size={16} aria-hidden /> Search</button>
    </div>
    {query.error && <ErrorNote>{query.error}</ErrorNote>}
    <label className="field">Replacement
      <select name="replacement" required value={picked === "remove" ? "remove" : picked?.id ?? ""} onChange={event => {
        const value = event.target.value;
        setPicked(value === "remove" ? "remove" : options.find(item => item.id === value) ?? null);
      }}>
        <option value="">Choose a resolution</option>
        <option value="remove">Remove item from order</option>
        {options.map(item => <option key={item.id} value={item.id}>
          {[item.name,item.brand,item.base_unit,money(item.selling_price_paise)].filter(Boolean).join(" · ")}
        </option>)}
      </select>
    </label>
    <div className="kc-catalog-pagination">
      <small role="status">{query.pending ? "Finding eligible replacements…" : query.error ? "Replacement search failed" : found.length ? `Page ${pages.length}` : "No eligible replacements found"}</small>
      {(next || pages.length > 1) && <div className="actions">
        <button className="button small outline" type="button" disabled={query.pending || pages.length === 1} onClick={() => setPages(previous => previous.slice(0,-1))}>Previous</button>
        <button className="button small outline" type="button" disabled={query.pending || !next} onClick={() => { if (next) setPages(previous => [...previous,next]); }}>Next</button>
      </div>}
      {query.error && <button className="button small outline" type="button" onClick={query.reload}>Retry</button>}
    </div>
  </div>;
}

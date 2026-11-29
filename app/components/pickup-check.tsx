"use client";

import { useState } from "react";
import { barcodeKey } from "@/lib/barcodes";
import type { Order } from "@/lib/domain";
import { BarcodeButton } from "./barcode-scanner";
import type { Mutate } from "./customer";
import { ErrorNote } from "./ui";

export function PickupCheck({ order,busy,mutate }:{ order:Order;busy:boolean;mutate:Mutate }) {
  const [scans,setScans] = useState<Record<string,number>>({});
  const [counts,setCounts] = useState<string[]>([]);
  const [entry,setEntry] = useState("");
  const [error,setError] = useState("");
  const items = order.items.filter(item => item.is_fulfilled);
  const expected = new Map<string,{ name:string; quantity:number }>();
  for (const item of items) if (item.barcode_snapshot) {
    const key = barcodeKey(item.barcode_snapshot);
    expected.set(key,{ name:item.product_name_snapshot,quantity:(expected.get(key)?.quantity ?? 0)+item.quantity });
  }
  const without = items.filter(item => !item.barcode_snapshot);
  const ready = counts.length === without.length && [...expected].every(([key,value]) => scans[key]===value.quantity);
  function scan(code:string) {
    const key = barcodeKey(code);
    const target = expected.get(key);
    const done = scans[key] ?? 0;
    if (!target) { setError("This code does not match the items assigned for pickup.");return; }
    if (done >= target.quantity) { setError("All units of this barcode have already been counted.");return; }
    setScans(previous => ({ ...previous,[key]:(previous[key] ?? 0)+1 }));
    setError("");setEntry("");
  }
  return <div className="form-stack">
    <h4>Verify pickup</h4>
    {expected.size > 0 && <>
      <form className="form-stack" onSubmit={event => { event.preventDefault();if (entry.trim()) scan(entry); }}>
        <label className="field">Handheld scanner or printed barcode<input value={entry} maxLength={60} onChange={event => setEntry(event.target.value)} /></label>
        <div className="actions"><button className="button small outline" type="submit" disabled={busy || !entry.trim()}>Add scan</button><BarcodeButton onCode={scan} /></div>
      </form>
      {error && <ErrorNote>{error}</ErrorNote>}
    </>}
    <div className="pickup-rows">
      {[...expected].map(([key,item]) => <div className="pickup-row" key={key}><span>{item.name}</span>
        <strong aria-live="polite">{scans[key] ?? 0} / {item.quantity}</strong></div>)}
      {without.map(item => <label className="check" key={item.id}><input type="checkbox" checked={counts.includes(item.id)}
        onChange={event => setCounts(previous => event.target.checked ? [...previous,item.id] : previous.filter(id=>id!==item.id))} />
        Counted {item.quantity} × {item.product_name_snapshot}</label>)}
    </div>
    {Object.keys(scans).length>0 && <button type="button" className="quiet-button" onClick={() => { setScans({});setError(""); }}>Reset barcode counts</button>}
    <button className="button small" disabled={busy || !ready} onClick={() => void mutate({
      kind:"delivery",orderId:order.id,next:"out_for_delivery",
      pickupScans:Object.entries(scans).map(([code,quantity]) => ({ code,quantity })),
      pickupCounts:without.map(item => ({ itemId:item.id,quantity:item.quantity })),
    })}>Confirm pickup and start delivery</button>
  </div>;
}

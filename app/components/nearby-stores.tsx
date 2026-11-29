"use client";

import { useState } from "react";
import { Crosshair, Map, MapPin, Store } from "lucide-react";
import { money, type DeliveryPricing, type NearbyStore, type Point, type Workspace } from "@/lib/domain";
import { LocationMap } from "./location-map";
import { Empty, ErrorNote } from "./ui";

export function distanceLabel(metres:number) {
  return metres < 1000 ? `${metres} m` : `${(metres/1000).toFixed(1)} km`;
}

export function FeeParts({ pricing }: { pricing:DeliveryPricing }) {
  return <div className="fee-parts">
    <div><span>Base delivery</span><span>{money(pricing.base_fee)}</span></div>
    {pricing.distance_fee > 0 && <div><span>Distance charge · {distanceLabel(pricing.distance_meters)}</span><span>{money(pricing.distance_fee)}</span></div>}
    {pricing.handling_fee > 0 && <div><span>Packing and handling</span><span>{money(pricing.handling_fee)}</span></div>}
  </div>;
}

function StoreChoice({ store, selected, choose }: { store:NearbyStore;selected:boolean;choose:() => void }) {
  return <article className={`nearby-card ${selected ? "chosen" : ""}`}>
    <span className="nearby-icon"><Store size={19} /></span><div>
      <h3>{store.name}</h3>
      <p>{distanceLabel(store.distance_meters)} · {store.locality} · {store.is_open ? "Open now" : "Closed"}</p>
      <details><summary>{money(store.fee)} delivery and handling</summary>
        <FeeParts pricing={store} />
        {store.minimum > 0 && <small>Minimum basket {money(store.minimum)}</small>}
      </details>
    </div>
    <button type="button" aria-pressed={selected} className="button small outline" onClick={choose}>{selected ? "Selected" : "Shop here"}</button>
  </article>;
}

export function NearbyPreview({ data,onMap }: { data:Workspace;onMap:() => void }) {
  const stores = data.nearbyStores ?? [];
  const selected = stores.find(store => store.id === data.storeId);
  return <section className="nearby-strip" aria-labelledby="nearby-title">
    <span className="nearby-icon"><MapPin size={23} /></span>
    <div><h2 id="nearby-title">{stores.length ? "Neighbourhood stores" : "Find stores that deliver to you"}</h2>
      <p>{selected ? `${selected.name} · ${distanceLabel(selected.distance_meters)} away · ${money(selected.fee)} delivery and handling`
        : data.shoppingPoint ? "No stores currently serve this point." : "Use your current location or place a pin on the map."}</p></div>
    <button type="button" className="button outline" onClick={onMap}><Map size={18} /> {stores.length ? "Compare nearby stores" : "Choose location"}</button>
  </section>;
}

export function NearbyStores({ data, locating, locationError, useLocation, selectStore }: {
  data:Workspace;locating:boolean;locationError?:string;useLocation:(point?:Point)=>void;selectStore:(id:string)=>void;
}) {
  const [pending,setPending] = useState<Point>();
  const stores = data.nearbyStores ?? [];
  const point = pending ?? data.shoppingPoint;
  return <div className="sheet-stack near-finder">
    <p className="subtle">Use your current location or tap the map to choose your delivery point. Stores are sorted by distance.</p>
    <div className="actions">
      <button type="button" className="button small" disabled={locating} onClick={() => { setPending(undefined);useLocation(); }}><Crosshair size={17} /> Use current location</button>
      <button type="button" className="button small outline" disabled={!pending || locating}
        onClick={() => { if (pending) { useLocation(pending);setPending(undefined); } }}>Find stores near this pin</button>
    </div>
    {locationError && <ErrorNote>{locationError}</ErrorNote>}
    <LocationMap point={point} stores={pending ? [] : stores} selected={data.storeId} onPick={setPending} onStore={selectStore} />
    {data.addresses.length > 0 && <label className="field">Or use a saved address
      <select value="" onChange={event => {
        const address = data.addresses.find(item => item.id === event.target.value);
        if (address) { setPending(undefined);useLocation({ lat:address.latitude,lon:address.longitude }); }
      }}><option value="">Choose a saved address</option>{data.addresses.map(item => <option key={item.id} value={item.id}>{item.label} · {item.address_line}</option>)}</select>
    </label>}
    {locating && <p role="status" className="subtle">Finding nearby stores…</p>}
    {!stores.length ? <Empty title={data.shoppingPoint ? "No stores deliver to this point" : "Choose a delivery location"}>Choose a different point to see eligible stores.</Empty>
      : stores.map(store => <StoreChoice key={store.id} store={store} selected={store.id === data.storeId} choose={() => selectStore(store.id)} />)}
    <small>Distance is measured from the store to the delivery pin. Your basket uses the fee for the saved address selected at checkout.</small>
  </div>;
}

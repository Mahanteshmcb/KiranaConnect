"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Bell, ClipboardList, CreditCard, Mail, MapPin, MessageCircle, Phone, RotateCcw, ShoppingBasket } from "lucide-react";
import { money, type Address, type DeliveryPricing, type Order, type Product, type ReorderResult, type Workspace } from "@/lib/domain";
import type { Action } from "@/lib/actions";
import { Empty, reference, Status, Timestamp } from "./ui";
import { ProductPhoto, Quantity } from "./shop";
import { FeeParts } from "./nearby-stores";
import { LocationMap } from "./location-map";
import { basketUrl } from "./market-navigation";

export type Mutate = (input:Action) => Promise<boolean>;

export function Basket({ data, busy, update, onAddress, pay, reordered, dismissReorder, storeRequested }: {
  data:Workspace; busy:boolean; update:(item:Product,quantity:number) => void; onAddress:() => void;
  pay:(addressId:string, items:{ id:string;quantity:number;price:number }[], total:number) => void;
  reordered?:ReorderResult; dismissReorder:()=>void; storeRequested:boolean;
}) {
  const [selected,setSelected] = useState("");
  const store = data.cartStore;
  const address = data.addresses.find(item => item.id === selected) ?? data.addresses[0];
  const products = new Map(data.basketProducts.map(product=>[product.id,product]));
  const lines = data.cart.map(line => ({ ...line,product:products.get(line.store_product_id) }));
  const subtotal = lines.reduce((sum,line) => sum+(line.product?.selling_price_paise ?? 0)*line.quantity,0);
  const [result,setResult] = useState<{ key:string; quote?:DeliveryPricing & { in_range:boolean; is_open:boolean; minimum:number }; error?:string }>();
  const id = address?.id;
  const storeId = store?.id;
  const quoteKey = `${storeId ?? ""}/${id ?? ""}`;
  useEffect(() => {
    if (!id || !storeId || !data.cart.length) return;
    const abort = new AbortController();
    fetch(`/api/shop/quote?${new URLSearchParams({ store:storeId,address:id })}`,{ signal:abort.signal,cache:"no-store" })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? "The fee could not be checked.");
        if (!abort.signal.aborted) setResult({ key:quoteKey,quote:data });
      }).catch(error => {
        if (!abort.signal.aborted) setResult({ key:quoteKey,error:error instanceof Error ? error.message : "The fee could not be checked." });
      });
    return () => abort.abort();
  },[id,storeId,quoteKey,data]);
  const quote = result?.key === quoteKey ? result.quote : undefined;
  const quoteError = result?.key === quoteKey ? result.error : undefined;
  const fee = quote?.fee ?? 0;
  return <div className="basket">
    {data.baskets.length>0 && <nav className="basket-stores" aria-label="Store baskets">
      {data.baskets.map(basket=><Link key={basket.id} href={basketUrl(basket.slug)} aria-current={basket.id===storeId ? "page" : undefined}>
        {basket.name}<small>{basket.items} {basket.items===1 ? "item" : "items"}</small>
      </Link>)}
    </nav>}
    {store && <h2 className="basket-store-title">{store.name}</h2>}
    {reordered && <div className="reorder-result">
      <div role="status"><strong>{reordered.added ? `${reordered.added} ${reordered.added===1 ? "item" : "items"} added from your order` : "Previous order checked"}</strong>
        {reordered.missed.length>0 && <><p>These quantities could not be added.</p><ul>
          {reordered.missed.map((item,index)=><li key={index}>{item.quantity} × {item.name}</li>)}
        </ul></>}
        <p>Review today’s prices and availability before payment.</p>
      </div>
      <button className="quiet-button" onClick={dismissReorder}>Dismiss</button>
    </div>}
    {!lines.length ? <Empty title={storeRequested && !store ? "Store basket unavailable" : "Your basket is empty"} icon={<ShoppingBasket size={29} />}>
      {storeRequested && !store ? "Choose another basket or find a store near you." : "Add groceries from the store to get started."}
    </Empty> : <>
    <div className="basket-lines">
      {lines.map(line => line.product ? <div className="basket-line" key={line.store_product_id}>
        <ProductPhoto product={line.product} /><div><strong>{line.product.name}</strong><small>{line.product.base_unit} · {money(line.product.selling_price_paise)}</small></div>
        <Quantity name={line.product.name} amount={line.quantity} limit={line.product.available} busy={busy} onChange={quantity => update(line.product!,quantity)} />
      </div> : <div className="basket-line" key={line.store_product_id}><span>Item unavailable</span><button className="quiet-button" disabled={busy}
        onClick={() => update({ id:line.store_product_id } as Product,0)}>Remove</button></div>)}
    </div>
    <div className="bill"><div><span>Subtotal</span><span>{money(subtotal)}</span></div>
      {quote?.in_range && <><FeeParts pricing={quote} /><div><strong>Total</strong><strong>{money(subtotal+fee)}</strong></div></>}
    </div>
    {data.addresses.length ? <label className="field">Deliver to<select value={address?.id ?? ""} onChange={event => setSelected(event.target.value)}>
      {data.addresses.map(item => <option key={item.id} value={item.id}>{item.label} · {item.address_line}</option>)}
    </select></label> : <button className="button outline wide" onClick={onAddress}><MapPin size={17} /> Add a delivery address</button>}
    {quoteError && <p role="alert">{quoteError}</p>}
    {id && !quote && !quoteError && <p role="status" className="subtle">Checking delivery and handling charges…</p>}
    {quote && !quote.in_range && <p role="alert">This store is outside the delivery range for this address.</p>}
    {quote?.in_range && !quote.is_open && <p role="alert">This store is currently closed.</p>}
    {quote?.in_range && subtotal < quote.minimum && <p className="subtle">Minimum basket {money(quote.minimum)}</p>}
    {data.paymentMode === "disabled" && <p role="status" className="subtle">Checkout is paused. No payment can be taken.</p>}
    <button className="button wide" disabled={busy || !address || !quote?.in_range || subtotal < (quote?.minimum ?? 0) ||
      !quote?.is_open || data.paymentMode === "disabled" || lines.some(line => !line.product || line.quantity > line.product.available)}
      onClick={() => address && pay(address.id,lines.map(line => ({ id:line.store_product_id,quantity:line.quantity,price:line.product!.selling_price_paise })),subtotal+fee)}>
      <CreditCard size={17} /> {data.demo ? "Place demo order" : "Continue to payment"} {quote?.in_range && `· ${money(subtotal+fee)}`}
    </button>
    </>}
  </div>;
}

export function Addresses({ data, busy, mutate }: { data:Workspace; busy:boolean; mutate:Mutate }) {
  const emptyCoordinates = data.demo ? { lat:"12.9352",lon:"77.616" } : { lat:"",lon:"" };
  const [coordinates,setCoordinates] = useState(emptyCoordinates);
  const [mapOpen,setMapOpen] = useState(false);
  const [editing,setEditing] = useState<Address>();
  const [removing,setRemoving] = useState<string>();
  const [locationError,setLocationError] = useState("");
  function selectAddress(address?:Address) {
    setEditing(address);
    setCoordinates(address ? { lat:String(address.latitude),lon:String(address.longitude) } : emptyCoordinates);
    setLocationError("");
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const saved = await mutate({ kind:"address",id:editing?.id,label:String(fields.get("label")),address:String(fields.get("address")),
      lat:Number(coordinates.lat),lon:Number(coordinates.lon),makeDefault:fields.has("default") });
    if (saved) { form.reset();selectAddress(); }
  }
  return <div className="sheet-stack">
    {data.addresses.map(item => <article className="address-card" key={item.id}><MapPin size={19} /><div>
      <strong>{item.label} {item.is_default && <span className="small-label">Default</span>}</strong><p>{item.address_line}</p>
      <div className="actions">
        <button className="quiet-button" disabled={busy} onClick={() => selectAddress(item)}>Edit</button>
        {!item.is_default && <button className="quiet-button" disabled={busy}
          onClick={() => mutate({ kind:"address-default",id:item.id })}>Make default</button>}
        <button className="quiet-button danger" disabled={busy} onClick={() => setRemoving(item.id)}>Remove</button>
      </div>
      {removing === item.id && <div className="alert-card">
        <p>Remove this address from your saved addresses?</p>
        <div className="actions">
          <button className="button small outline" disabled={busy} onClick={async () => {
            if (await mutate({ kind:"address-remove",id:item.id })) {
              setRemoving(undefined);
              if (editing?.id === item.id) selectAddress();
            }
          }}>Remove address</button>
          <button className="quiet-button" onClick={() => setRemoving(undefined)}>Keep address</button>
        </div>
      </div>}
    </div></article>)}
    <form key={editing?.id ?? "new"} onSubmit={save} className="form-stack">
      <h3>{editing ? `Edit ${editing.label}` : "Add an address"}</h3>
      <label className="field">Label<input name="label" defaultValue={editing?.label} placeholder="Home or work" required maxLength={120} /></label>
      <label className="field">Street address<textarea name="address" defaultValue={editing?.address_line} rows={2} required maxLength={800} placeholder="House or flat, street, locality and PIN code" /></label>
      <button type="button" className="quiet-button" onClick={() => {
        if (!navigator.geolocation) { setLocationError("Location is unavailable in this browser.");return; }
        navigator.geolocation.getCurrentPosition(position => {
          setCoordinates({ lat:String(position.coords.latitude),lon:String(position.coords.longitude) });setLocationError("");
        },() => setLocationError("Enter your latitude and longitude to check the delivery area."));
      }}><MapPin size={16} /> Use my location</button>
      {locationError && <small>{locationError}</small>}
      <button type="button" className="quiet-button" aria-expanded={mapOpen} onClick={() => setMapOpen(value => !value)}>
        {mapOpen ? "Hide map" : "Set pin on map"}
      </button>
      {mapOpen && <LocationMap point={coordinates.lat && coordinates.lon ? { lat:Number(coordinates.lat),lon:Number(coordinates.lon) } : data.shoppingPoint}
        onPick={point => setCoordinates({ lat:String(point.lat),lon:String(point.lon) })} />}
      <div className="form-row"><label className="field">Latitude<input type="number" step="any" min="-90" max="90" required value={coordinates.lat} onChange={e => setCoordinates({ ...coordinates,lat:e.target.value })} /></label>
        <label className="field">Longitude<input type="number" step="any" min="-180" max="180" required value={coordinates.lon} onChange={e => setCoordinates({ ...coordinates,lon:e.target.value })} /></label></div>
      {!editing?.is_default && <label className="check"><input type="checkbox" name="default" /> Make this my default address</label>}
      <div className="actions"><button className="button" disabled={busy}>Save address</button>
        {editing && <button className="quiet-button" type="button" onClick={() => selectAddress()}>Cancel edit</button>}
      </div>
    </form>
  </div>;
}

export function CustomerOrders({ data, busy, mutate, pay, selected, buyAgain }: {
  data:Workspace;busy:boolean;mutate:Mutate;pay:(id:string)=>void;selected?:string;buyAgain:(id:string)=>void;
}) {
  const [opened,setOpened] = useState<string | undefined>(selected);
  const [showHelp,setShowHelp] = useState<string>();
  const orders = selected ? data.orders.filter(order=>order.id===selected) : data.orders;
  if (!orders.length) return <Empty title={selected ? "Order unavailable" : "No orders yet"} icon={<ClipboardList size={28} />}>Your orders and delivery updates will appear here.</Empty>;
  return <div className="sheet-stack">
    {orders.map(order => <article className="order-card" key={order.id}>
      <button className="order-summary" aria-expanded={opened === order.id} onClick={() => setOpened(opened === order.id ? undefined : order.id)}>
        <div><strong>{order.store_name ?? reference(order.id)}</strong><small>{reference(order.id)} · <Timestamp date={order.created_at} /></small></div>
        <div><Status value={order.status} /><strong>{money(order.total_paise)}</strong></div></button>
      <div className="actions">
        {!selected && <Link className="quiet-button" href={`/orders/${order.id}`}>Open order</Link>}
        {order.status==="delivered" && <button className="button small outline" disabled={busy} onClick={()=>buyAgain(order.id)}><RotateCcw size={15} /> Buy again</button>}
        {order.status === "payment_pending" && order.payment_status !== "authorized" &&
          <button className="button small" disabled={busy} onClick={() => pay(order.id)}>Complete payment</button>}
        {order.status === "payment_pending" && order.payment_status === "authorized" &&
          <p className="subtle">Payment authorised. Waiting for confirmation.</p>}
        {["payment_pending","placed"].includes(order.status) && <button className="quiet-button danger" disabled={busy}
          onClick={() => mutate({ kind:"order-state",orderId:order.id,next:"cancelled" })}>Cancel order</button>}
        <button className="quiet-button" onClick={() => { setOpened(order.id);setShowHelp(showHelp === order.id ? undefined : order.id); }}><MessageCircle size={15} /> Get help</button>
      </div>
      {opened === order.id && <div className="order-detail">
        <OrderLines order={order} />{order.delivery_pricing && <FeeParts pricing={order.delivery_pricing} />}<OrderContact order={order} />
        <ol className="timeline">{order.history.map((entry,index) => <li key={index}><Status value={entry.status} /> <Timestamp date={entry.created_at} />{entry.note && <p>{entry.note}</p>}</li>)}</ol>
        {order.refunds?.map((item,index) => <p className="location-line" key={index}>Refund {money(item.amount_paise)} <Status value={item.status} /></p>)}
        {order.substitutions.filter(item => item.status === "pending").map(item => <div className="substitution" key={item.id}>
          <strong>Replace {order.items.find(line => line.id === item.order_item_id)?.product_name_snapshot} with {item.replacement}?</strong><p>{item.reason} · {money(item.unit_price_paise ?? 0)} per unit</p>
          <div className="actions"><button className="button small" disabled={busy} onClick={() => mutate({ kind:"decide",substitutionId:item.id,accept:true })}>Accept replacement</button>
            <button className="quiet-button" disabled={busy} onClick={() => mutate({ kind:"decide",substitutionId:item.id,accept:false })}>Decline</button></div>
        </div>)}
        {showHelp === order.id && <form className="form-stack" onSubmit={async event => {
          event.preventDefault();const form = event.currentTarget;const fields = new FormData(form);
          if (await mutate({ kind:"ticket",orderId:order.id,subject:String(fields.get("subject")),description:String(fields.get("description")) })) setShowHelp(undefined);
        }}><label className="field">Subject<input name="subject" required maxLength={120} /></label><label className="field">What happened?<textarea name="description" required maxLength={800} /></label>
          <button className="button small" disabled={busy}>Send to support</button></form>}
        {order.status === "delivered" && <form className="form-stack" onSubmit={async event => {
          event.preventDefault();const form = event.currentTarget;const values = new FormData(form);
          await mutate({ kind:"review",orderId:order.id,rating:Number(values.get("rating")),comment:String(values.get("comment")) });
        }}><label className="field">Rate this order<select name="rating" defaultValue={order.rating ?? 5}>{[5,4,3,2,1].map(value => <option key={value}>{value}</option>)}</select></label>
          <label className="field">Comment<input name="comment" maxLength={500} /></label><button className="button small" disabled={busy}>{order.rating ? "Update review" : "Save review"}</button></form>}
      </div>}
    </article>)}
    {data.tickets.some(ticket=>!selected || ticket.order_id===selected) && <div className="sheet-stack"><h3>Support requests</h3>{data.tickets.filter(ticket=>!selected || ticket.order_id===selected).map(ticket => <div className="address-card" key={ticket.id}><MessageCircle size={18} />
      <div><strong>{ticket.subject} · {reference(ticket.order_id)}</strong><p>{ticket.resolution ?? ticket.description}</p><Status value={ticket.status} /></div></div>)}</div>}
  </div>;
}

export function OrderLines({ order }: { order:Order }) {
  return <ul className="order-lines">{order.items.map(item => <li key={item.id} className={item.is_fulfilled ? "" : "unfulfilled"}>
    <span>{item.quantity} × {item.product_name_snapshot}{!item.is_fulfilled && " · Unavailable"}</span><span>{money(item.unit_price_paise*item.quantity)}</span>
  </li>)}</ul>;
}

export function OrderContact({ order }:{ order:Order }) {
  const contact=order.delivery_address_snapshot;
  return <div className="order-contact">
    <p className="location-line"><MapPin size={15} /> {contact.address_line}</p>
    {contact.phone_number && <p className="location-line"><Phone size={15} /> <a href={`tel:${contact.phone_number}`}>{contact.phone_number}</a></p>}
    {contact.email && <p className="location-line"><Mail size={15} /> <a href={`mailto:${contact.email}`}>{contact.email}</a></p>}
  </div>;
}

export function Notifications({ data, mutate, busy }: { data:Workspace; mutate:Mutate; busy:boolean }) {
  if (!data.notices.length) return <Empty title="You’re all caught up" icon={<Bell size={28} />}>Order updates will appear here.</Empty>;
  return <div className="sheet-stack">{data.notices.map(item => <article key={item.id} className="address-card"><Bell size={18} />
    <div><strong>{item.payload.title}</strong><p><Timestamp date={item.created_at} /></p><div className="actions">
      {item.payload.orderId && data.actor?.role==="customer" && <Link className="quiet-button" href={`/orders/${encodeURIComponent(item.payload.orderId)}`}>View order</Link>}
      {!item.is_read && <button className="quiet-button" disabled={busy} onClick={() => mutate({ kind:"notice-read",noticeId:item.id })}>Mark as read</button>}
    </div></div>
  </article>)}</div>;
}

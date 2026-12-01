"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { Activity, Banknote, ClipboardList, Clock3, FileCheck2, Headphones, LayoutGrid, Package, Settings, ShieldCheck, ShoppingBag, Store, Truck } from "lucide-react";
import { money, type Order, type Workspace } from "@/lib/domain";
import { type Mutate, OrderContact, OrderLines } from "./customer";
import { CatalogAdmin, MerchantSetup, StoreCatalog } from "./catalog-admin";
import { Empty, reference, Status, Timestamp } from "./ui";
import { SubstitutionPicker } from "./substitution-picker";
import { PaymentIncidents } from "./payment-incidents";
import { PickupCheck } from "./pickup-check";

function Stat({ label, value, icon }: { label:string;value:string|number;icon:ReactNode }) {
  return <article className="stat"><span>{icon}</span><div><p>{label}</p><strong>{value}</strong></div></article>;
}

function Section({ title, description, children }: { title:string;description?:string;children:ReactNode }) {
  return <section className="panel"><div className="panel-head"><h2>{title}</h2>{description && <p>{description}</p>}</div>{children}</section>;
}

export type Upload = (purpose:"merchant"|"proof",id:string,label:string,file:File) => Promise<boolean>;
const sectionIcons = { catalog:Package, orders:ClipboardList, inventory:Package, settings:Settings, deliveries:Truck, queue:Headphones, overview:LayoutGrid, audit:ShieldCheck };
const navLabels = { catalog:"Catalog", orders:"Orders", inventory:"Inventory", settings:"Store settings", deliveries:"Deliveries", queue:"Support queue", overview:"Overview", audit:"Audit log" };
type SectionName = keyof typeof sectionIcons;
const tabs: Record<string,SectionName[]> = {
  retailer:["orders","inventory","settings"],delivery:["deliveries"],support:["queue"],admin:["overview","catalog","queue","audit"],
};
const headings: Record<string,{ title:string;subtitle:string }> = {
  retailer:{ title:"Retailer dashboard",subtitle:"Manage orders, inventory and staff access for your kirana." },
  delivery:{ title:"Delivery workspace",subtitle:"Review assigned orders and record each delivery step." },
  support:{ title:"Support workspace",subtitle:"Review disputes, delivery issues and refund requests." },
  admin:{ title:"Platform dashboard",subtitle:"Review merchant onboarding, refunds and pilot activity." },
};

export function Operations({ data, busy, mutate, upload, selectStore }: {
  data:Workspace; busy:boolean; mutate:Mutate; upload:Upload; selectStore:(id:string) => void;
}) {
  const role = data.actor!.role;
  const [tab,setTab] = useState<SectionName>(tabs[role][0]);
  const store = data.stores.find(item => item.id === data.storeId);
  const stats = data.metrics;
  return <main className="operations wrap">
    <div className="ops-title"><div><div className="ops-kicker"><Store size={16} /> {role === "retailer" ? store?.name ?? "Your kirana" : "KiranaConnect operations"}</div>
      <h1>{headings[role].title}</h1><p>{headings[role].subtitle}</p></div>
      {data.stores.length > 1 && <label className="field">Store<select value={data.storeId ?? ""} onChange={event => selectStore(event.target.value)}>
        {data.stores.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
    </div>
    <nav className="ops-tabs" aria-label="Workspace sections">{tabs[role].map(item => {
      const Icon = sectionIcons[item];
      return <button key={item} className={item === tab ? "active" : ""} aria-current={item === tab ? "page" : undefined} onClick={() => setTab(item)}><Icon size={17} />{navLabels[item]}</button>;
    })}</nav>
    {tab === "orders" && <RetailOrderQueue key={data.storeId} data={data} busy={busy} mutate={mutate} />}
    {tab === "inventory" && (data.canEditInventory && data.storeId
      ? <StoreCatalog key={data.storeId} storeId={data.storeId} busy={busy} onChanged={() => selectStore(data.storeId!)} />
      : <Section title="Store inventory"><Empty title="Inventory access required">Ask the store owner to grant inventory access.</Empty></Section>)}
    {tab === "settings" && (store && store.owner_id === data.actor!.id
      ? <StoreSettings key={store.id} data={data} busy={busy} mutate={mutate} upload={upload} />
      : <Empty title="Store owner access required">Ask the store owner to update the store’s settings.</Empty>)}
    {tab === "deliveries" && <Section title="Active deliveries">
      {data.orders.length ? <div className="card-grid">{data.orders.map(order => <DeliveryOrder key={order.id} order={order} busy={busy} mutate={mutate} upload={upload} />)}</div>
        : <Empty title="No active deliveries" icon={<Truck size={29} />}>Assigned orders will appear here.</Empty>}
      {data.tasks.some(t => ["delivered","failed"].includes(t.status)) && <div className="task-history"><h3>Completed assignments</h3>
        {data.tasks.filter(t => ["delivered","failed"].includes(t.status)).map(task => <div className="record-row" key={task.id}><strong>{reference(task.order_id)}</strong><Status value={task.status} /></div>)}</div>}
    </Section>}
    {tab === "queue" && <Section title="Support tickets">
      {data.tickets.length ? <div className="card-grid">{data.tickets.map(ticket => {
        const order = data.orders.find(item => item.id === ticket.order_id);
        return <article className="ops-card" key={ticket.id}><header><div><small>{reference(ticket.order_id)} <Timestamp date={ticket.created_at} /></small><h3>{ticket.subject}</h3></div><Status value={ticket.status} /></header>
          <p>{ticket.description}</p>{order && <details><summary>Order details</summary><OrderLines order={order} /><OrderContact order={order} /><p>Total {money(order.total_paise)} · {order.store_name}</p>{order.pickup_verified && <p>Pickup quantities verified</p>}{order.has_proof && <FileLink purpose="proof" id={order.id} />}</details>}
          {ticket.resolution && <p className="substitution">{ticket.resolution}</p>}
          {ticket.status === "open" && <form className="form-stack" onSubmit={event => {
            event.preventDefault();const values = new FormData(event.currentTarget);
            const stock = values.get("stock");
            mutate({ kind:"resolve",ticketId:ticket.id,note:String(values.get("note")),refund:Math.round(Number(values.get("refund"))*100),
              ...(stock ? { restock:stock === "restock" } : {}) });
          }}>
            <label className="field">Resolution<textarea name="note" required maxLength={800} rows={2} /></label>
            {order?.status === "delivery_failed" && <label className="field">Reserved inventory<select name="stock" required><option value="">Choose an action</option>
              <option value="restock">Return to available stock</option><option value="consume">Record items as lost or consumed</option></select></label>}
            <label className="field">Refund amount (₹)<input name="refund" type="number" min="0" step=".01" defaultValue="0" required /></label>
            <button className="button small" disabled={busy}>Submit resolution</button>
          </form>}
        </article>;
      })}</div> : <Empty title="No open support activity" icon={<Headphones size={28} />}>Customer requests and failed delivery reports will appear here.</Empty>}
    </Section>}
    {tab === "catalog" && <CatalogAdmin busy={busy} onChanged={() => selectStore(data.storeId ?? "")} />}
    {tab === "overview" && <>
      {stats && <div className="stats">
        <Stat label="Orders" value={stats.orders} icon={<ShoppingBag size={19} />} /><Stat label="Delivered" value={stats.delivered} icon={<Truck size={19} />} />
        <Stat label="Fulfillment issues" value={stats.issues} icon={<Activity size={19} />} /><Stat label="Pending payments" value={stats.pending_payments} icon={<Banknote size={19} />} />
        <Stat label="Open tickets" value={stats.open_tickets} icon={<Headphones size={19} />} /><Stat label="Stock corrections" value={stats.stock_corrections} icon={<Package size={19} />} />
        <Stat label="Average delivery time" value={stats.delivered ? `${stats.average_delivery_minutes} min` : "—"} icon={<Clock3 size={19} />} />
        <Stat label="Queued notifications" value={stats.open_outbox} icon={<ClipboardList size={19} />} />
      </div>}
      <div className="admin-grid">
        <Section title="Merchant verification">{data.documents.length ? <div className="card-grid">{data.documents.map(document => <article className="ops-card" key={document.id}>
          <header><div><h3>{document.store_name}</h3><small>{document.document_type}</small></div><Status value={document.verification_status} /></header>
          {document.has_file && <FileLink purpose="merchant" id={document.id} />}
          {document.verification_status === "pending" && <ApprovalForm busy={busy} label="Review merchant" submit={(approve,note) => mutate({ kind:"verify-store",documentId:document.id,approve,note })} />}
        </article>)}</div> : <Empty title="No merchant applications" icon={<FileCheck2 size={27} />} />}</Section>
        <Section title="Assign a retailer or support role" description="The person first creates a customer account and confirms their email. They keep their own password; delivery access is added by a store owner.">
          <OperatorProvision busy={busy} mutate={mutate} />
        </Section>
        <Section title="Assign a store owner" description="Only a provisioned, email-confirmed retailer can own a store.">
          <StoreOwnerAssignment stores={data.managedStores ?? []} busy={busy} mutate={mutate} />
        </Section>
        <Section title="Refund approvals">{data.pendingRefunds.length ? <div className="card-grid">{data.pendingRefunds.map(refund => <article className="ops-card" key={refund.id}>
          <header><div><h3>{money(refund.amount_paise)} refund</h3><small>{reference(refund.order_id)}</small></div><Status value="needs_review" /></header>
          <ApprovalForm busy={busy} label="Review refund" submit={(approve,note) => mutate({ kind:"refund-review",refundId:refund.id,approve,note })} />
        </article>)}</div> : <Empty title="No refunds awaiting approval" icon={<Banknote size={28} />} />}</Section>
        <Section title="Add a merchant store"><MerchantSetup busy={busy} mutate={mutate} /></Section>
      </div>
      <PaymentIncidents incidents={data.paymentIncidents} busy={busy} mutate={mutate} />
    </>}
    {tab === "audit" && <Section title="Audit log" description="Recent inventory, merchant, support and assignment activity.">
      {data.audits.length ? <div className="records">{data.audits.map(entry => <details key={entry.id} className="record-row"><summary><strong>{entry.action.replaceAll("."," · ").replaceAll("_"," ")}</strong>
        <Timestamp date={entry.created_at} /></summary><p>Target {entry.target_entity}</p><pre>{JSON.stringify(entry.details,null,2)}</pre></details>)}</div>
        : <Empty title="No audit events yet" icon={<ShieldCheck size={27} />} />}
    </Section>}
  </main>;
}

function ApprovalForm({ busy, label, submit }: { busy:boolean; label:string; submit:(approve:boolean,note:string) => void }) {
  return <form className="form-stack" onSubmit={event => {
    event.preventDefault();const values = new FormData(event.currentTarget);
    submit(values.get("decision") === "approve",String(values.get("note")));
  }}><label className="field">Decision<select name="decision"><option value="approve">Approve</option><option value="decline">Decline</option></select></label>
    <label className="field">Review note<input name="note" required maxLength={800} /></label><button className="button small" disabled={busy}>{label}</button></form>;
}

const queueFilters = {
  active:{ label:"All active orders",statuses:["placed","accepted","packed","out_for_delivery"] },
  new:{ label:"New orders",statuses:["placed"] },
  fulfillment:{ label:"In fulfillment",statuses:["accepted","packed","out_for_delivery"] },
  history:{ label:"Recent order history",statuses:["delivered","cancelled","rejected","delivery_failed"] },
};

function RetailOrderQueue({ data,busy,mutate }:{ data:Workspace;busy:boolean;mutate:Mutate }) {
  const [filter,setFilter] = useState<keyof typeof queueFilters>("active");
  const summary = data.retailSummary;
  const orders = data.orders.filter(order=>queueFilters[filter].statuses.includes(order.status));
  return <>
    {summary && <div className="stats">
      <Stat label="New orders" value={summary.new_orders} icon={<ShoppingBag size={19} />} />
      <Stat label="In fulfillment" value={summary.in_fulfillment} icon={<Truck size={20} />} />
      <Stat label="Delivered orders" value={summary.delivered} icon={<FileCheck2 size={20} />} />
      {summary.merchandise_paise!==null && <Stat label="Delivered merchandise" value={money(summary.merchandise_paise)} icon={<Banknote size={20} />} />}
    </div>}
    <Section title="Order queue" description={summary && `Delivered totals cover orders placed in the last 30 days.${summary.merchandise_paise===null ? "" : " Merchandise totals exclude delivery fees and are shown before refunds."}`}>
      <label className="field queue-filter">Show orders<select value={filter} onChange={event=>setFilter(event.target.value as keyof typeof queueFilters)}>
        {Object.entries(queueFilters).map(([key,value])=><option key={key} value={key}>{value.label}</option>)}
      </select></label>
      {orders.length ? <div className="card-grid">{orders.map(order=><RetailOrder key={order.id} order={order} data={data} busy={busy} mutate={mutate} />)}</div>
        : <Empty title="No orders in this view" icon={<ClipboardList size={27} />}>New customer orders appear after payment.</Empty>}
    </Section>
  </>;
}

function RetailOrder({ order, data, busy, mutate }: { order:Order;data:Workspace;busy:boolean;mutate:Mutate }) {
  const [subItem,setSubItem] = useState("");
  const item = order.items.find(line => line.id === subItem);
  return <article className="ops-card">
    <header><div><h3>{reference(order.id)}</h3><Timestamp date={order.created_at} /></div><Status value={order.status} /></header>
    <OrderLines order={order} /><OrderContact order={order} />
    <strong>{money(order.total_paise)}</strong>
    {order.status === "placed" && <div className="actions"><button className="button small" disabled={busy} onClick={() => mutate({ kind:"order-state",orderId:order.id,next:"accepted" })}>Accept order</button>
      <button className="quiet-button danger" disabled={busy} onClick={() => mutate({ kind:"order-state",orderId:order.id,next:"rejected" })}>Reject order</button></div>}
    {order.status === "accepted" && <div className="form-stack">
      {order.substitutions.map(sub => <div className="substitution" key={sub.id}><strong>{sub.replacement ?? "Remove unavailable item"}</strong> <Status value={sub.status} /><p>{sub.reason}</p></div>)}
      <details><summary>Handle an unavailable item</summary><form className="form-stack nested" onSubmit={async event => {
        event.preventDefault();const form = event.currentTarget;const values = new FormData(form);
        const replacement = String(values.get("replacement") ?? "");
        if (await mutate({ kind:"propose",itemId:subItem,replacement:replacement && replacement !== "remove" ? replacement : null,reason:String(values.get("reason")) })) {
          form.reset();setSubItem("");
        }
      }}>
        <label className="field">Order item<select value={subItem} required onChange={event => setSubItem(event.target.value)}>
          <option value="">Select an item</option>{order.items.filter(line => !order.substitutions.some(sub => sub.order_item_id === line.id))
            .map(line => <option value={line.id} key={line.id}>{line.product_name_snapshot}</option>)}</select></label>
        {item && <SubstitutionPicker key={item.id} itemId={item.id} orderId={order.id} busy={busy} />}
        <label className="field">Reason<input name="reason" required maxLength={800} /></label><button className="button small" disabled={busy}>Save packing change</button>
      </form></details>
      <button className="button small" disabled={busy || order.substitutions.some(sub => sub.status === "pending")}
        onClick={() => mutate({ kind:"order-state",orderId:order.id,next:"packed" })}>Mark packed</button>
    </div>}
    {order.status === "packed" && ["assigned",undefined,null].includes(order.task_status) &&
      <form className="form-stack" onSubmit={event => {
        event.preventDefault();const values = new FormData(event.currentTarget);
        mutate({ kind:"assign",orderId:order.id,workerId:String(values.get("worker")) });
      }}><label className="field">Delivery worker<select name="worker" defaultValue={order.worker_id ?? ""} required><option value="">Choose a worker</option>
        {data.workers.map(worker => <option key={worker.id} value={worker.id}>{worker.full_name}</option>)}</select></label>
        <button className="button small" disabled={busy}>{order.worker_id ? "Update assignment" : "Assign delivery"}</button></form>}
    {order.task_status && <p className="location-line">Delivery <Status value={order.task_status} />{order.pickup_verified && <small>Pickup verified</small>}</p>}
  </article>;
}

function DeliveryOrder({ order, busy, mutate, upload }: { order:Order;busy:boolean;mutate:Mutate;upload:Upload }) {
  return <article className="ops-card"><header><div><h3>{reference(order.id)}</h3><p>{order.store_name}</p></div><Status value={order.task_status ?? order.status} /></header>
    <OrderContact order={order} /><OrderLines order={order} />
    {order.task_status === "assigned" && <button className="button small" disabled={busy} onClick={() => mutate({ kind:"delivery",orderId:order.id,next:"accepted" })}>Accept assignment</button>}
    {order.task_status === "accepted" && <PickupCheck order={order} busy={busy} mutate={mutate} />}
    {order.task_status === "out_for_delivery" && <><FileForm purpose="proof" id={order.id} upload={upload} busy={busy} />
      {order.has_proof && <FileLink purpose="proof" id={order.id} />}
      <form className="form-stack" onSubmit={event => {
      event.preventDefault();const values = new FormData(event.currentTarget);
      mutate({ kind:"delivery",orderId:order.id,next:values.get("outcome") === "failed" ? "failed" : "delivered",note:String(values.get("note")) });
    }}><label className="field">Outcome<select name="outcome"><option value="delivered">Delivered</option><option value="failed">Delivery attempt failed</option></select></label>
      <label className="field">Proof reference or failure reason<input name="note" required maxLength={800} /></label><button className="button small" disabled={busy}>Record delivery outcome</button></form></>}
  </article>;
}

const weekdays = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
function StoreSettings({ data, busy, mutate, upload }: { data:Workspace;busy:boolean;mutate:Mutate;upload:Upload }) {
  const store = data.stores.find(item => item.id === data.storeId)!;
  const [day,setDay] = useState(1);
  const selectedHour = data.hours.find(hour => hour.day_of_week === day);
  function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();const values = new FormData(event.currentTarget);
    mutate({ kind:"store-settings",storeId:store.id,description:String(values.get("description")),phone:String(values.get("phone")),
      radius:Number(values.get("radius")),minimum:Math.round(Number(values.get("minimum"))*100),fee:Math.round(Number(values.get("fee"))*100),perKm:Math.round(Number(values.get("perKm"))*100),handling:Math.round(Number(values.get("handling"))*100) });
  }
  return <div className="admin-grid settings-grid">
    <Section title="Storefront availability" description="Pause orders at any time. Administrator verification is separate and cannot be changed here.">
      {!store.is_active && <p className="subtle">This store needs administrator approval before it can accept orders.</p>}
      <label className="check"><input type="checkbox" checked={!!store.accepting_orders} disabled={busy || !store.is_active}
        onChange={event => mutate({ kind:"store-availability",storeId:store.id,accepting:event.target.checked })} />
        Accept customer orders</label>
      <p className="subtle">Business hours below control when the store is open each day.</p>
    </Section>
    <Section title="Store profile and delivery"><form className="form-stack panel-form" onSubmit={saveProfile}>
      <label className="field">Description<textarea name="description" defaultValue={store.description} maxLength={800} /></label>
      <label className="field">Store phone<input name="phone" type="tel" maxLength={30} defaultValue={store.phone_number ?? ""} /></label>
      <label className="field">Delivery radius (metres)<input name="radius" type="number" min={100} max={30000} defaultValue={store.radius} required /></label>
      <div className="form-row"><label className="field">Minimum basket (₹)<input name="minimum" type="number" min="0" step=".01" defaultValue={store.minimum/100} required /></label>
      <label className="field">Base delivery fee (₹)<input name="fee" type="number" min="0" step=".01" defaultValue={store.fee/100} required /></label></div>
      <div className="form-row"><label className="field">Distance charge per km (₹)<input name="perKm" type="number" min="0" max="1000" step=".01" defaultValue={(store.per_km ?? 0)/100} required /></label>
      <label className="field">Packing and handling (₹)<input name="handling" type="number" min="0" max="1000" step=".01" defaultValue={(store.handling_fee ?? 0)/100} required /></label></div>
      <button className="button small" disabled={busy}>Save store settings</button>
    </form></Section>
    <Section title="Business hours"><form className="form-stack panel-form" onSubmit={event => {
      event.preventDefault();const values = new FormData(event.currentTarget);
      mutate({ kind:"store-hours",storeId:store.id,day,open:String(values.get("open")),close:String(values.get("close")),closed:values.has("closed") });
    }}><label className="field">Day<select value={day} onChange={event => setDay(Number(event.target.value))}>{weekdays.map((name,index) => <option value={index} key={name}>{name}</option>)}</select></label>
      <div className="form-row" key={day}><label className="field">Opens<input name="open" type="time" defaultValue={selectedHour?.open_time?.slice(0,5) ?? "08:00"} required /></label>
      <label className="field">Closes<input name="close" type="time" defaultValue={selectedHour?.close_time?.slice(0,5) ?? "22:00"} required /></label></div>
      <label className="check" key={`closed:${day}`}><input type="checkbox" name="closed" defaultChecked={selectedHour?.is_closed} /> Closed that day</label>
      <button className="button small" disabled={busy}>Save business hours</button>
    </form></Section>
    <Section title="Staff access" description="Staff must already have a retailer account provisioned.">
      <div className="panel-form">{data.staff.map(person => <div className="record-row" key={person.id}><div><strong>{person.staff_role}</strong><small>{person.user_id}</small></div>
        <button className="quiet-button danger" disabled={busy} onClick={() => mutate({ kind:"store-staff",storeId:store.id,userId:person.user_id,role:"cashier",orders:false,inventory:false,remove:true })}>Remove</button></div>)}
      <form className="form-stack" onSubmit={event => {
        event.preventDefault();const values = new FormData(event.currentTarget);
        mutate({ kind:"store-staff",storeId:store.id,userId:String(values.get("id")),role:values.get("role") === "manager" ? "manager" : "cashier",
          orders:values.has("orders"),inventory:values.has("inventory"),remove:false });
      }}><label className="field">Account UUID<input name="id" required minLength={36} maxLength={36} /></label><label className="field">Staff role<select name="role"><option value="cashier">Cashier</option><option value="manager">Manager</option></select></label>
        <label className="check"><input type="checkbox" name="orders" defaultChecked /> Fulfill orders</label>
        <label className="check"><input type="checkbox" name="inventory" /> Manage inventory</label>
        <button className="button small" disabled={busy}>Save staff access</button></form></div>
    </Section>
    <Section title="Delivery team" description="Add an existing customer with a confirmed email. Their delivery access is limited to this store and they set their own password.">
      {data.workers.length ? <div className="panel-form">{data.workers.map(worker=><div className="record-row" key={worker.id}>
        <div><strong>{worker.full_name}</strong><small>Delivery access for this store</small></div>
      </div>)}</div> : <p className="subtle">No delivery workers are assigned to this store.</p>}
      <form className="form-stack panel-form" onSubmit={async event => {
        event.preventDefault();const form=event.currentTarget;const values=new FormData(form);
        if(await mutate({ kind:"delivery-provision",storeId:store.id,email:String(values.get("email")) })) form.reset();
      }}><label className="field">Confirmed customer email<input name="email" type="email" required maxLength={254} autoComplete="email" /></label>
        <button className="button small" disabled={busy}>Add delivery worker</button>
      </form>
    </Section>
    <Section title="Merchant verification documents">
      <div className="form-stack">
        {data.documents.map(document => <div className="record-row" key={document.id}>
          <div><strong>{document.document_type}</strong>{document.has_file && <FileLink purpose="merchant" id={document.id} />}</div>
          <Status value={document.verification_status} />
        </div>)}
        <FileForm purpose="merchant" id={store.id} upload={upload} busy={busy} />
      </div>
    </Section>
  </div>;
}

function OperatorProvision({ busy,mutate }:{ busy:boolean;mutate:Mutate }) {
  return <form className="form-stack panel-form" onSubmit={async event => {
    event.preventDefault();const form=event.currentTarget;const values=new FormData(form);
    if(await mutate({ kind:"operator-provision",email:String(values.get("email")),role:values.get("role") as "retailer"|"support" })) form.reset();
  }}>
    <label className="field">Confirmed customer email<input name="email" type="email" required maxLength={254} autoComplete="email" /></label>
    <label className="field">Role<select name="role"><option value="retailer">Retailer</option><option value="support">Support</option></select></label>
    <button className="button small" disabled={busy}>Assign role</button>
  </form>;
}

function StoreOwnerAssignment({ stores,busy,mutate }:{ stores:Workspace["managedStores"];busy:boolean;mutate:Mutate }) {
  if (!stores?.length) return <Empty title="No stores to assign">Create a store after a verified retailer account is provisioned.</Empty>;
  return <form className="form-stack panel-form" onSubmit={async event => {
    event.preventDefault();const values=new FormData(event.currentTarget);
    await mutate({ kind:"merchant-owner",storeId:String(values.get("storeId")),ownerEmail:String(values.get("ownerEmail")) });
  }}>
    <label className="field">Store<select name="storeId" required>{stores.map(store=><option key={store.id} value={store.id}>{store.name}</option>)}</select></label>
    <label className="field">Confirmed retailer email<input name="ownerEmail" type="email" required maxLength={254} autoComplete="email" /></label>
    <button className="button small" disabled={busy}>Assign store owner</button>
  </form>;
}

function FileLink({ purpose,id }: { purpose:"merchant"|"proof";id:string }) {
  return <a className="quiet-button" href={`/api/files?purpose=${purpose}&id=${id}`} download>
    <FileCheck2 size={15} /> {purpose === "merchant" ? "Download document" : "Download delivery proof"}</a>;
}

function FileForm({ purpose,id,upload,busy }: { purpose:"merchant"|"proof";id:string;upload:Upload;busy:boolean }) {
  return <form className="form-stack" onSubmit={async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const file = values.get("file");
    if (file instanceof File && await upload(purpose,id,purpose === "proof" ? "Delivery evidence" : String(values.get("label")),file)) form.reset();
  }}>
    {purpose === "merchant" && <label className="field">Document type<input name="label" required maxLength={120} placeholder="Pilot merchant application" /></label>}
    <label className="field">{purpose === "merchant" ? "Verification file" : "Delivery proof file (optional)"}<input name="file" type="file" accept=".pdf,.png,.jpg,.jpeg" required /></label>
    <button className="button small outline" disabled={busy}>{purpose === "merchant" ? "Upload document" : "Attach delivery proof"}</button>
  </form>;
}

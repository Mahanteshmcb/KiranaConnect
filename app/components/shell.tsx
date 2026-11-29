"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Bell, ChevronDown, CircleCheck, ClipboardList, Download, Leaf, LoaderCircle, MapPin, RefreshCw, Search, ShoppingBasket, UserRound, X } from "lucide-react";
import { demoPeople, roles, type Point, type Product, type ReorderResult, type Role, type Workspace } from "@/lib/domain";
import type { Action } from "@/lib/actions";
import { Addresses, Basket, CustomerOrders, Notifications } from "./customer";
import { Operations } from "./operations";
import { Shop } from "./shop";
import { BarcodeButton } from "./barcode-scanner";
import { NearbyStores } from "./nearby-stores";
import { Empty, ErrorNote, Sheet } from "./ui";
import { basketUrl, MobileNavigation, marketRoute, storeUrl } from "./market-navigation";
import { MarketProduct } from "./market-product";
import { OfflineNotice, useMobileApp } from "./mobile-app";

type Drawer = "Demo workspaces" | "Account";
const roleNames: Record<Role,string> = { customer:"Customer",retailer:"Retailer",delivery:"Delivery",support:"Support",admin:"Platform admin" };

class RequestError extends Error {
  constructor(message:string,public status:number) { super(message); }
}
async function request<T>(url:string, options?:RequestInit): Promise<T> {
  const response = await fetch(url,{ ...options,cache:"no-store" });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new RequestError(data?.error ?? "The request could not be completed.",response.status);
  return data as T;
}
function send<T>(url:string, body:unknown, key:string = crypto.randomUUID()) {
  return request<T>(url,{ method:"POST",headers:{ "Content-Type":"application/json","Idempotency-Key":key },body:JSON.stringify(body) });
}
function message(error:unknown) {
  return error instanceof Error ? error.message : "Try again in a moment.";
}

type RazorpayResult = { razorpay_order_id:string;razorpay_payment_id:string;razorpay_signature:string };
type RazorpayOptions = {
  key:string; order_id:string; amount:number;currency:string;name:string;
  handler:(result:RazorpayResult) => void; modal:{ ondismiss:() => void }; theme:{ color:string };
};
type RazorpayWindow = Window & { Razorpay?:new (options:RazorpayOptions) => { open:() => void } };
let gatewayLoading:Promise<void>|undefined;
function loadGateway() {
  if ((window as RazorpayWindow).Razorpay) return Promise.resolve();
  gatewayLoading ??= new Promise<void>((resolve,reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;script.onload = () => resolve();
    script.onerror = () => { gatewayLoading = undefined;script.remove();reject(new Error("Razorpay checkout could not load.")); };
    document.head.append(script);
  });
  return gatewayLoading;
}

export function Shell() {
  const router = useRouter();
  const view = marketRoute(usePathname());
  const app = useMobileApp();
  const route = useRef(view);
  route.current = view;
  const [data,setData] = useState<Workspace>();
  const [drawer,setDrawer] = useState<Drawer>();
  const [search,setSearch] = useState("");
  const [error,setError] = useState("");
  const [toast,setToast] = useState("");
  const [busy,setBusy] = useState(false);
  const [locationError,setLocationError] = useState("");
  const [locating,setLocating] = useState(false);
  const [loading,setLoading] = useState(true);
  const [resolvedStore,setResolvedStore] = useState<string>();
  const [resolvedBasket,setResolvedBasket] = useState<string>();
  const [reordered,setReordered] = useState<ReorderResult>();
  const [returnBasket,setReturnBasket] = useState("/basket");
  const sequence = useRef(0);
  const retryKeys = useRef(new Map<string,string>());
  const selectedStore = useRef<string | undefined>(undefined);
  const acting = useRef(false);
  const shoppingLocation = useRef<Point>(undefined);

  const refresh = useCallback(async (store?:string) => {
    const next = ++sequence.current;
    const chosen = store ?? route.current.store ?? selectedStore.current;
    const requestedStore = route.current.store;
    const requestedOrder = route.current.order;
    const basket = route.current.basket;
    const order = requestedOrder && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestedOrder) ? requestedOrder : undefined;
    const parameters = new URLSearchParams();
    if (chosen) parameters.set("store",chosen);
    if (order) parameters.set("order",order);
    if (basket!==undefined) parameters.set("basket",basket);
    const point = shoppingLocation.current;
    const loaded = point
      ? await request<Workspace>("/api/workspace",{ method:"POST",headers:{ "Content-Type":"application/json" },body:JSON.stringify({ ...point,store:chosen || undefined,order,basket }) })
      : await request<Workspace>(`/api/workspace${parameters.size ? `?${parameters}` : ""}`);
    if (next === sequence.current) {
      selectedStore.current = loaded.storeId;
      setResolvedStore(requestedStore);
      setResolvedBasket(basket);
      setData(loaded);
    }
    return loaded;
  },[]);

  useEffect(() => {
    if (!app.online) { setLoading(false);return; }
    setError("");
    let cancelled = false;
    refresh().catch(error => { if (!cancelled) setError(message(error)); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  },[refresh,app.online,view.store,view.order,view.basket]);

  const tracking = view.section==="orders" && data?.orders.some(order =>
    (!view.order || order.id===view.order) && ["payment_pending","placed","accepted","packed","out_for_delivery"].includes(order.status));
  useEffect(() => {
    if (!tracking || !app.online) return;
    const poll = window.setInterval(() => {
      if (document.visibilityState==="visible" && !acting.current) void refresh().catch(() => undefined);
    },25000);
    return () => window.clearInterval(poll);
  },[app.online,tracking,refresh]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(""),3000);
    return () => window.clearTimeout(timeout);
  },[toast]);

  async function submit<T>(input:Action): Promise<T> {
    const signature = JSON.stringify(input);
    const key = retryKeys.current.get(signature) ?? crypto.randomUUID();
    retryKeys.current.set(signature,key);
    try {
      const result = await send<T>("/api/action",input,key);
      retryKeys.current.delete(signature);
      return result;
    } catch (error) {
      if (error instanceof RequestError && error.status < 500) retryKeys.current.delete(signature);
      throw error;
    }
  }
  async function handle<T>(work:() => Promise<T>, success?:string) {
    if (acting.current) return false;
    if (!navigator.onLine) { setError("Reconnect before making changes.");return false; }
    acting.current = true;
    setBusy(true);setError("");
    try {
      await work();
      if (success) setToast(success);
      return true;
    } catch (error) {
      setError(message(error));
      return false;
    } finally {
      setBusy(false);acting.current = false;
    }
  }
  function mutate(input:Action) {
    return handle(async () => {
      try { await submit(input); } finally { await refresh().catch(() => undefined); }
    },input.kind === "cart" || input.kind === "notice-read" ? undefined : "Saved");
  }
  function upload(purpose:"merchant"|"proof",id:string,label:string,file:File) {
    return handle(async () => {
      const body = new FormData();
      body.set("purpose",purpose);body.set("id",id);body.set("label",label);body.set("file",file);
      const signature = JSON.stringify([purpose,id,label,file.name,file.size,file.lastModified]);
      const key = retryKeys.current.get(signature) ?? crypto.randomUUID();
      retryKeys.current.set(signature,key);
      try {
        await request("/api/files",{ method:"POST",headers:{ "Idempotency-Key":key },body });
        retryKeys.current.delete(signature);
      } catch (error) {
        if (error instanceof RequestError && error.status < 500) retryKeys.current.delete(signature);
        throw error;
      }
      await refresh();
    },"File saved");
  }
  function changeCart(product:Product, quantity:number) {
    if (!data?.actor) { setDrawer("Account");return; }
    const storeId = view.basket===undefined ? data.storeId : data.cartStore?.id;
    if (storeId) void mutate({ kind:"cart",storeId,productId:product.id,quantity });
  }
  function pickStore(id:string) {
    void handle(() => refresh(id));
  }
  function useLocation(point?:Point) {
    if (locating || !app.online) return;
    setLocationError("");
    setLocating(true);
    const load = async () => {
      const previousPoint = shoppingLocation.current;
      const previousStore = selectedStore.current;
      try {
        const position = point ?? await new Promise<Point>((resolve,reject) => {
          if (!navigator.geolocation) { reject(new Error("Location is unavailable in this browser. Choose a pin on the map."));return; }
          navigator.geolocation.getCurrentPosition(result => resolve({ lat:result.coords.latitude,lon:result.coords.longitude }),
            () => reject(new Error("Your location could not be read. Choose a pin on the map or use a saved address.")),{ timeout:12000 });
        });
        shoppingLocation.current = position;
        selectedStore.current = undefined;
        await refresh();
      } catch (error) {
        shoppingLocation.current = previousPoint;
        selectedStore.current = previousStore;
        setLocationError(message(error));
      } finally { setLocating(false); }
    };
    void load();
  }
  function browseStore(id:string) {
    const store = data?.stores.find(item=>item.id===id);
    if (store) {
      if (view.store!==store.slug || view.section==="nearby") router.push(storeUrl(store.slug));
      else pickStore(id);
    }
  }
  function open(next:Drawer) {
    setError("");setDrawer(next);
  }
  function selectRole(role:Role) {
    void handle(async () => {
      await send("/api/session",{ mode:"demo",role });
      selectedStore.current = undefined;shoppingLocation.current = undefined;retryKeys.current.clear();setReordered(undefined);setReturnBasket("/basket");
      await refresh("");setDrawer(undefined);setSearch("");router.push(role==="customer" ? "/" : "/workbench");
    });
  }

  async function payOrder(orderId:string) {
    if (data!.demo) {
      await submit({ kind:"confirm-payment",orderId });
      await refresh();
      router.push(`/orders/${orderId}`);setToast("Demo order placed");
      return;
    }
    const payment = await submit<{ mode:"razorpay"; key:string; gatewayOrderId:string; amount:number }>({ kind:"start-payment",orderId });
    await loadGateway();
    const Checkout = (window as RazorpayWindow).Razorpay;
    if (!Checkout) throw new Error("Razorpay checkout could not load.");
    setDrawer(undefined);
    const result = await new Promise<RazorpayResult | null>(resolve => {
      new Checkout({ key:payment.key,order_id:payment.gatewayOrderId,amount:payment.amount,currency:"INR",name:"KiranaConnect",theme:{ color:"#256148" },
        handler:resolve,modal:{ ondismiss:() => resolve(null) } }).open();
    });
    if (result) {
      const confirmation = await submit<{ status:string }>({ kind:"confirm-payment",orderId,values:{
        gatewayOrder:result.razorpay_order_id,gatewayPayment:result.razorpay_payment_id,signature:result.razorpay_signature,
      } });
      setToast(confirmation.status === "placed" ? "Order placed" : "Payment confirmation pending");
    }
    await refresh();
    router.push(`/orders/${orderId}`);
  }

  function checkout(addressId:string, items:{ id:string;quantity:number;price:number }[], total:number) {
    const storeId = data?.cartStore?.id;
    if (!storeId) return;
    void handle(async () => {
      let orderId:string | undefined;
      try {
        const reserved = await submit<{ orderId:string }>({ kind:"checkout",storeId,addressId,items,total });
        orderId = reserved.orderId;
        await payOrder(orderId);
      } catch (error) {
        await refresh().catch(() => undefined);
        if (orderId) router.push(`/orders/${orderId}`);
        throw error;
      }
    });
  }

  function buyAgain(orderId:string) {
    void handle(async () => {
      const result = await submit<ReorderResult>({ kind:"reorder",orderId });
      setReordered(result);
      router.push(basketUrl(result.storeSlug));
    });
  }

  async function sessionForm(event:FormEvent<HTMLFormElement>, register:boolean) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const identity = String(form.get("identity") ?? "");
    const password = String(form.get("password"));
    const otp = String(form.get("otp") ?? "").trim();
    await handle(async () => {
      const result = await send<{ confirmationRequired?:boolean;phone?:string }>("/api/session",register
        ? { mode:"register",phone:String(form.get("phone")),email:String(form.get("email") ?? ""),password,name:String(form.get("name")) }
        : { mode:"login",identity,password,...(otp ? { otp } : {}) });
      if (result.confirmationRequired) {
        router.push(`/account/phone-confirm?phone=${encodeURIComponent(result.phone ?? String(form.get("phone")))}`);
        return;
      }
      const next = await refresh();
      if (!next.actor) throw new Error("This account could not be signed in.");
      setDrawer(undefined);setSearch("");
    });
  }

  const customer = !data?.actor || data.actor.role === "customer";
  const disabled = busy || !app.online;
  const count = data?.baskets.reduce((sum,basket) => sum+basket.items,0) ?? 0;
  const unread = data?.notices.filter(item => !item.is_read).length ?? 0;
  const restricted = !data?.actor && ["basket","orders","addresses","notifications","workbench"].includes(view.section);
  const staffOnly = !customer && ["nearby","basket","orders","addresses"].includes(view.section);
  const storeMismatch = view.store && data?.stores.find(store=>store.id===data.storeId)?.slug !== view.store;
  const pageTitle:Record<string,string> = {
    nearby:"Nearby stores",basket:"Basket and checkout",orders:view.order ? "Order tracking" : "Your orders",
    account:"Your account",addresses:"Delivery addresses",notifications:"Notifications",
  };
  function signOut() {
    void handle(async () => {
      await send("/api/session",{ mode:"logout" });selectedStore.current=undefined;shoppingLocation.current=undefined;retryKeys.current.clear();setReordered(undefined);setReturnBasket("/basket");
      await refresh("");setDrawer(undefined);router.push("/");
    });
  }
  const accountForm = <AccountForm busy={disabled} submit={sessionForm} />;
  return <div className={customer ? "market-shell customer-shell" : "market-shell"}>
    <a className="skip-market" href="#market-content">Skip to content</a>
    <header className="topbar">
      <div className="header-inner wrap">
        <Link href="/" className="brand" aria-label="KiranaConnect home"><span className="brand-icon"><ShoppingBasket size={23} /></span><span>Kirana<span className="brand-accent">Connect</span></span></Link>
        {customer && <>
          <Link className="header-location" href="/nearby">
            <MapPin size={19} /><span><small>Shopping near</small><strong>{data?.stores.find(store => store.id === data.storeId)?.locality ?? "Choose a location"}</strong></span><ChevronDown size={15} /></Link>
          <label className="search-box"><Search size={18} /><span className="sr-only">Search groceries</span><input type="search" placeholder="Search for groceries…" maxLength={100} value={search} onChange={event => setSearch(event.target.value)}
            onKeyDown={event => { if (event.key==="Enter") { if (view.section!=="shop") router.push("/shop");else document.getElementById("catalog")?.scrollIntoView({ behavior:"smooth" }); } }} /></label>
          <span className="shop-scan"><BarcodeButton label="Scan to search" onCode={code => {
            setSearch(code);if (view.section!=="shop") router.push("/shop");
          }} /></span>
        </>}
        <nav className="header-actions" aria-label="Account and basket">
          {customer && <Link className="header-orders" aria-label="Orders" href="/orders"><ClipboardList size={18} /><span>Orders</span></Link>}
          {data?.actor && <Link className="icon-button notice-trigger" aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"} href="/notifications">
            <Bell size={19} />{unread > 0 && <span className="unread-dot" />}</Link>}
          {customer && <Link className="button basket-trigger" aria-label={`Basket, ${count} items`} href="/basket"><ShoppingBasket size={19} /><span>Basket</span><span className="basket-count">{count}</span></Link>}
        </nav>
      </div>
    </header>
    <div className="utility"><div className="wrap utility-inner">
      <span><Leaf size={15} /> {data?.demo ? "Koramangala pilot" : "Your neighbourhood market"}</span>
      <div>
        {!app.installed && <Link className="quiet-button install-entry" href="/install"><Download size={15} /> Install app</Link>}
        {data?.demo ? <button className="quiet-button" onClick={()=>open("Demo workspaces")}>
          <UserRound size={15} /> Demo · {roleNames[data.actor?.role ?? "customer"]} <ChevronDown size={13} />
        </button> : <Link className="quiet-button" href="/account"><UserRound size={15} /> {data?.actor?.name ?? "Account"}</Link>}
        {data && <button className="icon-button refresh-button" aria-label="Refresh workspace" title="Refresh workspace" disabled={disabled} onClick={() => void handle(() => refresh())}><RefreshCw size={15} /></button>}
      </div>
    </div></div>
    <div id="market-content" tabIndex={-1}>
      {!app.online && <OfflineNotice />}
      {loading && <main className="wrap loading" role="status"><LoaderCircle size={21} className="spin" /> Loading KiranaConnect…</main>}
      {!drawer && error && <div className="wrap banner-error"><ErrorNote>{error}</ErrorNote>
        {(!data || view.basket!==resolvedBasket) && <button className="button outline" disabled={disabled} onClick={() => void handle(() => refresh())}>Retry</button>}</div>}
      {data && (pageTitle[view.section] || restricted ? <main className="wrap market-main">
        <div className="market-heading">
          {view.order && <Link href="/orders" className="quiet-button">All orders</Link>}
          <h1>{pageTitle[view.section] ?? "Sign in"}</h1>
        </div>
        {restricted ? <section className="panel account-panel"><h2>Sign in to continue</h2>{accountForm}</section>
          : staffOnly ? <section className="panel account-panel"><p>This page is for customers.</p><Link className="quiet-button" href="/workbench">Open workspace</Link></section>
          : view.section==="nearby" ? <div className="panel market-nearby">
              <NearbyStores data={data} locating={locating || disabled} locationError={locationError} useLocation={useLocation} selectStore={browseStore} />
              {data.actor?.role==="customer" && <Link className="quiet-button" href="/addresses">Manage delivery addresses</Link>}
            </div>
          : view.section==="basket" ? customer && <section className="panel market-basket">
              {view.basket!==resolvedBasket ? !error && <p role="status" className="subtle">{app.online ? "Loading your basket…" : "Reconnect to open this basket."}</p> : <>
                <Basket key={data.cartStore?.id} data={data} busy={disabled} update={changeCart} onAddress={()=>{
                  setReturnBasket(data.cartStore ? basketUrl(data.cartStore.slug) : "/basket");router.push("/addresses");
                }} pay={checkout} reordered={reordered?.storeSlug===data.cartStore?.slug ? reordered : undefined}
                  dismissReorder={()=>setReordered(undefined)} storeRequested={!!view.basket} />
                <Link className="quiet-button" href="/shop">Keep shopping</Link>
              </>}
            </section>
          : view.section==="orders" ? customer && <section className="market-orders">
              <CustomerOrders key={view.order ?? "order-list"} selected={view.order} data={data} busy={disabled} mutate={mutate}
                pay={id=>void handle(()=>payOrder(id))} buyAgain={buyAgain} />
            </section>
          : view.section==="addresses" ? customer && <section className="panel account-panel"><Addresses data={data} busy={disabled} mutate={mutate} />
              <Link className="quiet-button" href={returnBasket}>Back to basket</Link></section>
          : view.section==="notifications" ? <section className="panel account-panel"><Notifications data={data} busy={disabled} mutate={mutate} /></section>
          : view.section==="account" && <section className="panel account-panel">
              {data.actor ? <div className="sheet-stack">
                <h2>{data.actor.name}</h2><p>{roleNames[data.actor.role]}</p>
                {!data.demo && <p className="subtle">Account ID: <code>{data.actor.id}</code></p>}
                {!data.demo && data.actor.role === "customer" && <AuthenticatorSetup busy={disabled} />}
                <div className="account-links">
                  {customer ? <><Link href="/addresses">Delivery addresses</Link><Link href="/orders">Order history and help</Link></> : <Link href="/workbench">Open workspace</Link>}
                  <Link href="/notifications">Notifications</Link><Link href="/install">Install KiranaConnect</Link>
                  <Link href="/catalog/sources">Catalog sources and licences</Link>
                </div>
                {!data.demo && <button className="button outline" disabled={disabled} onClick={signOut}>Sign out</button>}
              </div> : accountForm}
            </section>}
      </main> : customer
        ? view.store && view.store!==resolvedStore && app.online && !error ? <main className="wrap loading" role="status"><LoaderCircle size={21} className="spin" /> Loading store…</main>
          : storeMismatch ? <main className="wrap market-main"><Empty title="This store is outside your current delivery area">
            Update your location to see the stores that can deliver to you.</Empty><Link className="button" href="/nearby">Compare nearby stores</Link></main>
          : view.listing ? <MarketProduct data={data} id={view.listing} busy={disabled} change={changeCart} />
          : <Shop key={data.storeId ?? "no-store"} data={data} search={search} clearSearch={() => setSearch("")} selectStore={browseStore}
              change={changeCart} busy={disabled} onMap={() => router.push("/nearby")} section={view.section} categorySlug={view.category}
              onCategory={category=>router.push(category==="all" ? "/shop" : `/shop/category/${encodeURIComponent(category)}`)} />
        : <Operations key={data.actor?.role} data={data} busy={disabled} selectStore={pickStore} mutate={mutate} upload={upload} />)}
    </div>
    {customer && <MobileNavigation section={view.section} count={count} />}
    {drawer && data && <Sheet key={drawer} title={drawer} onClose={() => { setDrawer(undefined);setError(""); }}>
      {error && <ErrorNote>{error}</ErrorNote>}
      {drawer === "Demo workspaces" && <div className="sheet-stack"><p className="subtle">Switch roles to follow a demo order.</p>
        {roles.map(role => <button className="role-choice" key={role} disabled={disabled} aria-pressed={data.actor?.role === role} onClick={() => selectRole(role)}>
          <span><strong>{roleNames[role]}</strong><small>{demoPeople[role].name} · {demoPeople[role].description}</small></span>{data.actor?.role === role && <CircleCheck size={21} />}</button>)}
        </div>}
      {drawer === "Account" && accountForm}
    </Sheet>}
    {toast && <div role="status" className="toast"><CircleCheck size={19} /> {toast}<button className="icon-button" aria-label="Dismiss message" onClick={() => setToast("")}><X size={16} /></button></div>}
  </div>;
}

function AuthenticatorSetup({ busy }:{ busy:boolean }) {
  const [factor,setFactor] = useState<{ factorId:string;secret:string;uri:string }>();
  const [message,setMessage] = useState("");
  return <section className="panel">
    <h3>Secure your account with an authenticator</h3>
    <p className="subtle">An authenticator is required before an administrator can assign an operator role.</p>
    {!factor ? <button className="button small outline" disabled={busy} onClick={async () => {
      try { setMessage("");setFactor(await send("/api/session",{ mode:"mfa-enroll" })); }
      catch(error) { setMessage(messageOf(error)); }
    }}>Set up authenticator</button> : <>
      <p>Enter this setup key in your authenticator app. Keep it private.</p><code className="auth-secret">{factor.secret}</code>
      <details><summary>Manual setup URI</summary><code className="auth-secret">{factor.uri}</code></details>
      <form className="form-stack" onSubmit={async event => {
        event.preventDefault();const values=new FormData(event.currentTarget);
        try {
          await send("/api/session",{ mode:"mfa-verify",factorId:factor.factorId,code:String(values.get("code")) });
          setFactor(undefined);setMessage("Authenticator verified. Your account is ready for a verified operator role.");
        } catch(error) { setMessage(messageOf(error)); }
      }}>
        <label className="field">Six-digit authenticator code<input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" minLength={6} maxLength={6} required /></label>
        <button className="button small" disabled={busy}>Verify authenticator</button>
      </form>
    </>}
    {message && <p role="status" className="subtle">{message}</p>}
  </section>;
}

function messageOf(error:unknown) {
  return error instanceof Error ? error.message : "The request could not be completed.";
}

function AccountForm({ busy, submit }: { busy:boolean;submit:(event:FormEvent<HTMLFormElement>,register:boolean) => void }) {
  const [register,setRegister] = useState(false);
  return <form className="form-stack" onSubmit={event => submit(event,register)}>
    {register && <label className="field">Full name<input name="name" autoComplete="name" required maxLength={120} /></label>}
    {register
      ? <>
        <label className="field">Mobile number<input name="phone" type="tel" autoComplete="tel" placeholder="+91 98765 43210" required maxLength={32} /></label>
        <small>We’ll text a verification code. Use your mobile number and password to sign in.</small>
        <label className="field">Email address (optional)<input name="email" type="email" autoComplete="email" maxLength={254} /></label>
      </>
      : <label className="field">Email or mobile number<input name="identity" type="text" autoComplete="username" required maxLength={254} /></label>}
    <label className="field">{register ? "Password (12 characters or more)" : "Password"}<input name="password" type="password" autoComplete={register ? "new-password" : "current-password"} minLength={register ? 12 : undefined} maxLength={register ? 128 : 200} required /></label>
    {!register && <label className="field">Authenticator code (for support and admin)<input name="otp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" /></label>}
    <button className="button" disabled={busy}>{register ? "Create account" : "Sign in"}</button>
    {!register && <a className="quiet-button" href="/account/recover">Forgot password?</a>}
    <button className="quiet-button" type="button" onClick={() => setRegister(!register)}>{register ? "Already have an account? Sign in" : "Create a customer account"}</button>
  </form>;
}

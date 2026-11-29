"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Apple, Bean, Carrot, CircleAlert, Clock3, Coffee, Cookie, Milk, Package, ShoppingBasket, SprayCan, Wheat, X } from "lucide-react";
import { orderLabels } from "@/lib/domain";

export const iconMap = {
  apple:Apple, beans:Bean, carrot:Carrot, coffee:Coffee, cookie:Cookie, milk:Milk,
  package:Package, "spray-can":SprayCan, wheat:Wheat,
};

export function CategoryIcon({ name, size = 22 }: { name:string; size?:number }) {
  const Icon = iconMap[name as keyof typeof iconMap] ?? ShoppingBasket;
  return <Icon size={size} aria-hidden="true" />;
}

export function Status({ value }: { value:string }) {
  const red = ["cancelled","rejected","failed","delivery_failed"].includes(value);
  const warm = ["payment_pending","assigned","open","escalated","needs_review","pending","queued","processing"].includes(value);
  return <span className={`status ${red ? "red" : warm ? "warm" : "green"}`}>{orderLabels[value] ?? value.replaceAll("_"," ")}</span>;
}

export function Empty({ title, children, icon }: { title:string; children?:ReactNode; icon?:ReactNode }) {
  return <div className="empty">{icon ?? <ShoppingBasket size={28} />}<strong>{title}</strong>{children && <p>{children}</p>}</div>;
}

export function ErrorNote({ children }: { children:ReactNode }) {
  return <div role="alert" className="error-note"><CircleAlert size={17} />{children}</div>;
}

export function Sheet({ title, children, onClose,closeDisabled = false }: { title:string; children:ReactNode; onClose:() => void; closeDisabled?:boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog className="sheet" ref={dialog} aria-label={title} onCancel={event => {
    event.preventDefault();
    if (!closeDisabled) onClose();
  }} onClick={event => {
    if (event.target === dialog.current && !closeDisabled) onClose();
  }}>
    <div className="sheet-content">
      <header className="sheet-head"><h2>{title}</h2><button className="icon-button" aria-label="Close" onClick={onClose} disabled={closeDisabled}><X size={21} /></button></header>
      {children}
    </div>
  </dialog>;
}

export function shortDate(input: string) {
  return new Intl.DateTimeFormat("en-IN",{ day:"numeric",month:"short",hour:"numeric",minute:"2-digit",timeZone:"Asia/Kolkata" }).format(new Date(input));
}
export function Timestamp({ date }: { date:string }) {
  return <span className="timestamp"><Clock3 size={13} /> {shortDate(date)}</span>;
}
export function reference(id: string) { return `#KC-${id.slice(0,7).toUpperCase()}`; }

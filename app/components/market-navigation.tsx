"use client";

import Link from "next/link";
import { ClipboardList, House, Search, ShoppingBasket, UserRound } from "lucide-react";

export function marketRoute(pathname:string) {
  const [,section,first,second,third] = pathname.split("/");
  return {
    section:section || "home",
    store:section === "stores" ? first : undefined,
    listing:section === "stores" && second === "products" ? third : undefined,
    category:section === "shop" && first === "category" ? second : undefined,
    order:section === "orders" ? first : undefined,
    basket:section === "basket" ? first || "" : undefined,
  };
}

export const listingUrl = (slug:string,id:string) => `/stores/${encodeURIComponent(slug)}/products/${encodeURIComponent(id)}`;
export const storeUrl = (slug:string) => `/stores/${encodeURIComponent(slug)}`;
export const basketUrl = (slug:string) => `/basket/${encodeURIComponent(slug)}`;

export function MobileNavigation({ section,count }:{ section:string;count:number }) {
  const tabs = [
    { key:"home",href:"/",label:"Home",icon:House },
    { key:"shop",href:"/shop",label:"Browse",icon:Search },
    { key:"orders",href:"/orders",label:"Orders",icon:ClipboardList },
    { key:"basket",href:"/basket",label:"Basket",icon:ShoppingBasket },
    { key:"account",href:"/account",label:"Account",icon:UserRound },
  ];
  const active = section === "stores" ? "shop" : ["addresses","notifications"].includes(section) ? "account" : section;
  return <nav className="mobile-nav" aria-label="Main navigation">
    {tabs.map(({ key,href,label,icon:Icon }) =>
      <Link key={key} href={href} aria-current={active===key ? "page" : undefined}
        aria-label={key==="basket" && count ? `Basket, ${count} items` : label}>
        <span className="mobile-nav-icon"><Icon size={21} aria-hidden="true" />
          {key==="basket" && count>0 && <span className="mobile-count">{count>99 ? "99+" : count}</span>}</span>
        <span>{label}</span>
      </Link>)}
  </nav>;
}

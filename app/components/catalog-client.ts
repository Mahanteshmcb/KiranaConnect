"use client";

import { useEffect, useRef, useState } from "react";
import type { CatalogMutation } from "@/lib/catalog-schemas";
import type { CatalogPage } from "@/lib/catalog-types";

class CatalogError extends Error {
  constructor(message:string, public status:number) { super(message); }
}

async function catalogRequest<T>(url:string, options?:RequestInit) {
  const response = await fetch(url,{ ...options,cache:"no-store" });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) {
    throw new CatalogError(payload?.error ?? "The catalog could not be reached. Please try again.",response.status);
  }
  return payload as T;
}

export function catalogUrl(values:Record<string,string|number|undefined|null>) {
  const params = new URLSearchParams();
  for (const [name,value] of Object.entries(values)) {
    if (value !== "" && value != null) params.set(name,String(value));
  }
  return `/api/catalog?${params.toString()}`;
}

export function useResourceQuery<T>(url:string) {
  const [revision,setRevision] = useState(0);
  const [state,setState] = useState<{ url:string; revision:number; page?:T; error?:string }>();
  useEffect(() => {
    const controller = new AbortController();
    catalogRequest<T>(url,{ signal:controller.signal }).then(
      page => { if (!controller.signal.aborted) setState({ url,revision,page }); },
      (error:unknown) => {
        if (!controller.signal.aborted) setState({ url,revision,error:error instanceof Error ? error.message : "The catalog could not be loaded." });
      },
    );
    return () => controller.abort();
  },[url,revision]);
  return {
    page:state?.url === url ? state.page : undefined,
    lastPage:state?.page,
    error:state?.url === url && state.revision === revision ? state.error : undefined,
    pending:state?.url !== url || state.revision !== revision,
    reload:() => setRevision(value => value+1),
  };
}

export function useCatalogCommand(onSaved:() => void) {
  const [pending,setPending] = useState(false);
  const [error,setError] = useState("");
  const saving = useRef(false);
  const retry = useRef<{ body:string;key:string } | undefined>(undefined);
  async function submit(input:CatalogMutation) {
    if (saving.current) return false;
    saving.current = true;
    setPending(true);
    setError("");
    try {
      const body = JSON.stringify(input);
      const key = retry.current?.body === body ? retry.current.key : globalThis.crypto.randomUUID();
      retry.current = { body,key };
      await catalogRequest<unknown>("/api/catalog",{
        method:"POST",body,headers:{ "content-type":"application/json","idempotency-key":key },
      });
      retry.current = undefined;
      onSaved();
      return true;
    } catch (error) {
      if (error instanceof CatalogError && error.status < 500 && error.status !== 429) retry.current = undefined;
      setError(error instanceof Error ? error.message : "The changes could not be saved.");
      return false;
    } finally {
      saving.current = false;
      setPending(false);
    }
  }
  return { pending,error,submit };
}

export type CommandState = ReturnType<typeof useCatalogCommand>;

export function readField(fields:FormData,name:string) {
  return String(fields.get(name) ?? "").trim();
}

export function useCatalogQuery(url:string) {
  const result = useResourceQuery<CatalogPage>(url);
  return { ...result, categories:result.lastPage?.categories };
}

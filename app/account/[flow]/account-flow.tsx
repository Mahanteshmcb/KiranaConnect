"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

export type Flow = "recover" | "reset" | "confirm" | "resend";
const buttons:Record<Flow,string> = {
  recover:"Send reset link", reset:"Save new password", confirm:"Confirm email", resend:"Send confirmation email",
};
const successes:Record<Flow,string> = {
  recover:"If an account matches that email, a reset link is on its way.",
  reset:"Your password has been updated. Sign in with your new password.",
  confirm:"Your email is confirmed. You can now sign in.",
  resend:"If your email is waiting for confirmation, a new link is on its way.",
};

export function AccountFlow({ flow, invalid }: { flow:Flow; invalid:boolean }) {
  const [busy,setBusy] = useState(false);
  const [done,setDone] = useState(false);
  const [message,setMessage] = useState("");

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    if (flow === "reset" && password !== form.get("confirm")) {
      setMessage("The passwords don’t match.");
      return;
    }
    setMessage("");
    setBusy(true);
    try {
      const body = flow === "recover" ? { mode:"recovery-request",email }
        : flow === "reset" ? { mode:"reset-password",password }
        : flow === "resend" ? { mode:"resend-confirmation",email }
        : { mode:"confirm-email" };
      const response = await fetch("/api/session",{
        method:"POST",
        headers:{ "Content-Type":"application/json","Idempotency-Key":crypto.randomUUID() },
        body:JSON.stringify(body),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => null);
        setMessage(error?.error ?? "The request could not be completed. Try again.");
        return;
      }
      setDone(true);
    } catch {
      setMessage("The request could not be completed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    {invalid && <p className="account-screen-error" role="alert">This link is invalid or has expired. Request a new one to continue.</p>}
    {done && <p className="account-screen-success" role="status">{successes[flow]}</p>}
    {!invalid && !done && <form onSubmit={submit} className="account-screen-form">
      {(flow === "recover" || flow === "resend") && <label>Email address<input name="email" type="email" maxLength={254} autoComplete="email" required /></label>}
      {flow === "reset" && <>
        <label>New password<input name="password" type="password" minLength={12} maxLength={128} autoComplete="new-password" required /></label>
        <label>Confirm new password<input name="confirm" type="password" minLength={12} maxLength={128} autoComplete="new-password" required /></label>
      </>}
      {message && <p className="account-screen-error" role="alert">{message}</p>}
      <button className="button" disabled={busy}>{busy ? "Please wait…" : buttons[flow]}</button>
    </form>}
    <nav className="account-screen-links" aria-label="Account links">
      <Link href="/">Back to store</Link>
      {flow === "reset" && <Link href="/account/recover">Request another reset link</Link>}
      {flow === "confirm" && !done && <Link href="/account/resend">Resend confirmation email</Link>}
    </nav>
  </>;
}

"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

export type Flow = "recover" | "reset" | "confirm" | "resend" | "phone-confirm";
const buttons:Record<Flow,string> = {
  recover:"Send reset link", reset:"Save new password", confirm:"Confirm email", resend:"Send confirmation email", "phone-confirm":"Verify mobile number",
};
const successes:Record<Flow,string> = {
  recover:"If an account matches that email, a reset link is on its way.",
  reset:"Your password has been updated. Sign in with your new password.",
  confirm:"Your email is confirmed. You can now sign in.",
  resend:"If your email is waiting for confirmation, a new link is on its way.",
  "phone-confirm":"Your mobile number is verified. You can now sign in with your phone and password.",
};

export function AccountFlow({ flow, invalid, phone }: { flow:Flow; invalid:boolean; phone?:string }) {
  const [busy,setBusy] = useState(false);
  const [done,setDone] = useState(false);
  const [message,setMessage] = useState("");
  const [notice,setNotice] = useState("");
  const [phoneValue,setPhoneValue] = useState(phone ?? "");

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
    setNotice("");
    setBusy(true);
    try {
      const body = flow === "recover" ? { mode:"recovery-request",email }
        : flow === "reset" ? { mode:"reset-password",password }
        : flow === "resend" ? { mode:"resend-confirmation",email }
        : flow === "phone-confirm" ? { mode:"confirm-phone",phone:String(form.get("phone") ?? ""),token:String(form.get("token") ?? "") }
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
      {flow === "phone-confirm" && <>
        <label>Mobile number<input name="phone" type="tel" autoComplete="tel" value={phoneValue} onChange={event => setPhoneValue(event.target.value)} required maxLength={32} /></label>
        <label>SMS verification code<input name="token" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" minLength={6} maxLength={6} required /></label>
      </>}
      {flow === "reset" && <>
        <label>New password<input name="password" type="password" minLength={12} maxLength={128} autoComplete="new-password" required /></label>
        <label>Confirm new password<input name="confirm" type="password" minLength={12} maxLength={128} autoComplete="new-password" required /></label>
      </>}
      {message && <p className="account-screen-error" role="alert">{message}</p>}
      {notice && <p className="account-screen-success" role="status">{notice}</p>}
      <button className="button" disabled={busy}>{busy ? "Please wait…" : buttons[flow]}</button>
    </form>}
    <nav className="account-screen-links" aria-label="Account links">
      <Link href="/">Back to store</Link>
      {flow === "reset" && <Link href="/account/recover">Request another reset link</Link>}
      {flow === "confirm" && !done && <Link href="/account/resend">Resend confirmation email</Link>}
      {flow === "phone-confirm" && !done && <button className="quiet-button" type="button" disabled={busy} onClick={async () => {
        setBusy(true);setMessage("");setNotice("");
        try {
          const response = await fetch("/api/session",{
            method:"POST",headers:{ "Content-Type":"application/json","Idempotency-Key":crypto.randomUUID() },
            body:JSON.stringify({ mode:"resend-phone-confirmation",phone:phoneValue }),
          });
          if (!response.ok) {
            const error = await response.json().catch(() => null);
            setMessage(error?.error ?? "The code could not be sent. Try again.");
          } else setNotice("If this number is waiting for confirmation, a new code is on its way.");
        } catch {
          setMessage("The code could not be sent. Check your connection and try again.");
        } finally { setBusy(false); }
      }}>Send a new code</button>}
    </nav>
  </>;
}

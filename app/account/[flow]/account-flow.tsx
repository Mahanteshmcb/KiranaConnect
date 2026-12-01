"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { PhoneNumberInput } from "@/app/components/phone-number-input";

export type Flow = "recover" | "reset" | "confirm" | "resend" | "phone-confirm" | "phone-recover";
const buttons:Record<Flow,string> = {
  recover:"Send reset link", reset:"Save new password", confirm:"Accept and verify email", resend:"Send confirmation email", "phone-confirm":"Verify mobile number",
  "phone-recover":"Send recovery code",
};
const successes:Record<Flow,string> = {
  recover:"If an account matches that email, a reset link is on its way.",
  reset:"Your password has been updated. Sign in with your new password.",
  confirm:"Your email is verified. Your account is ready.",
  resend:"If your email is waiting for confirmation, a new link is on its way.",
  "phone-confirm":"Your mobile number is verified. You can now sign in with your phone and password.",
  "phone-recover":"Your password has been updated. Sign in with the new password.",
};

export function AccountFlow({ flow, invalid, phone, emailChange = false }: {
  flow:Flow; invalid:boolean; phone?:string; emailChange?:boolean;
}) {
  const [busy,setBusy] = useState(false);
  const [done,setDone] = useState(false);
  const [declined,setDeclined] = useState(false);
  const [codeSent,setCodeSent] = useState(false);
  const [message,setMessage] = useState("");
  const [notice,setNotice] = useState("");
  const [successMessage,setSuccessMessage] = useState("");
  const [phoneValue,setPhoneValue] = useState(phone ?? "");

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const submitter = event.nativeEvent instanceof SubmitEvent ? event.nativeEvent.submitter : null;
    const resendCode = submitter instanceof HTMLButtonElement && submitter.value === "resend";
    const declineSignup = flow === "confirm" && !emailChange && submitter instanceof HTMLButtonElement && submitter.value === "decline";
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    if (!resendCode && (flow === "reset" || flow === "phone-recover" && codeSent) && password !== form.get("confirm")) {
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
        : flow === "phone-recover" && (!codeSent || resendCode) ? { mode:"phone-recovery-request",phone:String(form.get("phone") ?? "") }
        : flow === "phone-recover" ? { mode:"phone-reset-password",phone:String(form.get("phone") ?? ""),
          token:String(form.get("token") ?? ""),password }
        : declineSignup ? { mode:"decline-email" }
        : { mode:"confirm-email",type:emailChange ? "email_change" : "signup" };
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
      const result = await response.json().catch(() => null);
      if (flow === "phone-recover" && (!codeSent || resendCode)) {
        setCodeSent(true);
        setNotice("If an account matches this number, a recovery code is on its way.");
        return;
      }
      if (flow === "phone-confirm" && result?.emailConfirmationRequired) {
        setSuccessMessage("Your phone is verified. Check your email for a separate verification link. You can sign in with your phone meanwhile.");
      }
      if (declineSignup) {
        setSuccessMessage("You declined email verification. Your account remains pending and cannot sign in. This link may still be used until it expires.");
        setDeclined(true);
      }
      if (flow === "confirm" && emailChange) setSuccessMessage("Your email address has been updated.");
      setDone(true);
    } catch {
      setMessage("The request could not be completed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    {invalid && <p className="account-screen-error" role="alert">This link is invalid or has expired. Request a new one to continue.</p>}
    {done && <p className="account-screen-success" role="status">{successMessage || successes[flow]}</p>}
    {!invalid && !done && <form onSubmit={submit} className="account-screen-form">
      {(flow === "recover" || flow === "resend") && <label>Email address<input name="email" type="email" maxLength={254} autoComplete="email" required /></label>}
      {flow === "phone-confirm" && <>
        <label>Mobile number<PhoneNumberInput name="phone" defaultValue={phoneValue} onChange={setPhoneValue} /></label>
        <label>SMS verification code<input name="token" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" minLength={6} maxLength={6} required /></label>
      </>}
      {flow === "phone-recover" && <>
        <label>Mobile number<PhoneNumberInput name="phone" onChange={value => {
          setPhoneValue(value);
          if (codeSent) { setCodeSent(false);setNotice(""); }
        }} /></label>
        {codeSent && <>
          <label>SMS recovery code<input name="token" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" minLength={6} maxLength={6} required /></label>
          <label>New password<input name="password" type="password" minLength={12} maxLength={128} autoComplete="new-password" required /></label>
          <label>Confirm new password<input name="confirm" type="password" minLength={12} maxLength={128} autoComplete="new-password" required /></label>
        </>}
      </>}
      {flow === "reset" && <>
        <label>New password<input name="password" type="password" minLength={12} maxLength={128} autoComplete="new-password" required /></label>
        <label>Confirm new password<input name="confirm" type="password" minLength={12} maxLength={128} autoComplete="new-password" required /></label>
      </>}
      {flow === "confirm" && !emailChange && <p className="account-screen-decision-note">
        Accept to verify your email and activate this account, or decline to leave the account unverified. Declining does not delete it.
      </p>}
      {message && <p className="account-screen-error" role="alert">{message}</p>}
      {notice && <p className="account-screen-success" role="status">{notice}</p>}
      <button className="button" disabled={busy}>{busy ? "Please wait…" : flow === "phone-recover" && codeSent ? "Set new password"
        : flow === "confirm" && emailChange ? "Confirm email change" : buttons[flow]}</button>
      {flow === "confirm" && !emailChange && <button className="quiet-button account-flow-decline" type="submit"
        value="decline" disabled={busy}>Decline for now</button>}
      {flow === "phone-recover" && codeSent && <button className="quiet-button" type="submit" value="resend" formNoValidate disabled={busy}>Send a new code</button>}
    </form>}
    <nav className="account-screen-links" aria-label="Account links">
      <Link href="/">Back to store</Link>
      {flow === "reset" && <Link href="/account/recover">Request another reset link</Link>}
      {flow === "phone-recover" && <Link href="/account/recover">Recover with email</Link>}
      {flow === "confirm" && (!done || declined) && !emailChange && <Link href="/account/resend">Request a confirmation email</Link>}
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
        } finally { setBusy(false);         }
      }}>Send a new code</button>}
    </nav>
  </>;
}

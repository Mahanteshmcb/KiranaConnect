import { notFound } from "next/navigation";
import Link from "next/link";
import { demoMode } from "@/lib/config";
import { AccountFlow, type Flow } from "./account-flow";
import "./account-flow.css";

export const dynamic = "force-dynamic";

const headings = {
  recover: { title:"Forgot your password?", description:"We’ll send a reset link to the address for your KiranaConnect account." },
  reset: { title:"Choose a new password", description:"Use a unique password of at least 12 characters." },
  resend: { title:"Resend your confirmation email", description:"Enter the email address you used to create your account." },
  confirm: { title:"Confirm your email", description:"Confirm this address to use your KiranaConnect account." },
};

function validFlow(value:string): value is Flow {
  return value === "recover" || value === "reset" || value === "confirm" || value === "resend";
}

export default async function AccountPage({ params, searchParams }: {
  params:Promise<{ flow:string }>; searchParams:Promise<{ invalid?:string }>;
}) {
  const [{ flow }, { invalid }] = await Promise.all([params,searchParams]);
  if (!validFlow(flow) || demoMode()) notFound();
  return <main className="account-screen">
    <div className="account-screen-card">
      <Link href="/" className="account-screen-brand">KiranaConnect</Link>
      <h1>{headings[flow].title}</h1>
      <p className="account-screen-intro">{headings[flow].description}</p>
      <AccountFlow flow={flow} invalid={invalid === "1"} />
    </div>
  </main>;
}

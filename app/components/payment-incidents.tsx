"use client";

import { Banknote } from "lucide-react";
import { money, type PaymentIncident } from "@/lib/domain";
import type { Mutate } from "./customer";
import { Empty, reference, Timestamp } from "./ui";

const descriptions:Record<PaymentIncident["kind"],string> = {
  duplicate_capture:"Duplicate payment capture",
  provider_refund_unlinked:"Unmatched provider refund",
  provider_refund_failed:"Provider refund failed",
};

export function PaymentIncidents({ incidents,busy,mutate }: {
  incidents:PaymentIncident[]; busy:boolean; mutate:Mutate;
}) {
  return <section className="panel">
    <div className="panel-head"><h2>Payment reconciliation</h2></div>
    {!incidents.length ? <Empty title="No open payment incidents" icon={<Banknote size={26} />} /> :
      <div className="card-grid">{incidents.map(item => <article className="ops-card" key={item.id}>
        <header><div><h3>{descriptions[item.kind]}</h3><small>{reference(item.order_id)}</small></div><strong>{money(item.amount_paise)}</strong></header>
        <p>{item.provider_reference} · <Timestamp date={item.created_at} /></p>
        <form className="form-stack" onSubmit={event => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          void mutate({ kind:"payment-incident-acknowledge",incidentId:item.id,note:String(values.get("note")) });
        }}>
          <label className="field">Investigation note<textarea name="note" rows={2} required maxLength={800} /></label>
          <button className="button small outline" disabled={busy}>Acknowledge</button>
        </form>
      </article>)}</div>}
  </section>;
}

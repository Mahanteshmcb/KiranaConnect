import type { Sql } from "./db";
import type { Actor } from "./domain";
import { invariant } from "./errors";

type AddressInput = { id?:string; label:string; address:string; lat:number; lon:number; makeDefault:boolean };
type SavedAddress = { id:string; is_default:boolean };

async function lockAddressBook(tx:Sql,actor:Actor) {
  invariant(actor.role === "customer",403,"This action requires a customer account.");
  await tx.run("SELECT id FROM profiles WHERE id=$1 FOR UPDATE",[actor.id]);
}

async function ownedAddress(tx:Sql,user:string,id:string) {
  const record = await tx.one<SavedAddress>("SELECT id,is_default FROM customer_addresses WHERE user_id=$1 AND id=$2",[user,id]);
  invariant(record,404,"This address was not found.");
  return record;
}

async function chooseDefault(tx:Sql,user:string,id:string) {
  await tx.run("UPDATE customer_addresses SET is_default=false WHERE user_id=$1 AND is_default AND id<>$2",[user,id]);
  await tx.run("UPDATE customer_addresses SET is_default=true WHERE user_id=$1 AND id=$2",[user,id]);
}

export async function saveDeliveryAddress(tx:Sql,actor:Actor,input:AddressInput) {
  await lockAddressBook(tx,actor);
  if (input.id) {
    await ownedAddress(tx,actor.id,input.id);
    await tx.run(`UPDATE customer_addresses SET label=$3,address_line=$4,latitude=$5,longitude=$6
      WHERE user_id=$1 AND id=$2`,[actor.id,input.id,input.label,input.address,input.lat,input.lon]);
    if (input.makeDefault) await chooseDefault(tx,actor.id,input.id);
    return { id:input.id };
  }
  const first = !await tx.one("SELECT 1 FROM customer_addresses WHERE user_id=$1 AND is_default",[actor.id]);
  const row = await tx.one<{ id:string }>(`INSERT INTO customer_addresses(user_id,label,address_line,latitude,longitude,is_default)
    VALUES($1,$2,$3,$4,$5,false) RETURNING id`,[actor.id,input.label,input.address,input.lat,input.lon]);
  if (first || input.makeDefault) await chooseDefault(tx,actor.id,row!.id);
  return row!;
}

export async function changeDeliveryAddress(tx:Sql,actor:Actor,id:string,remove:boolean) {
  await lockAddressBook(tx,actor);
  const existing = await ownedAddress(tx,actor.id,id);
  if (!remove) {
    await chooseDefault(tx,actor.id,id);
    return { id };
  }
  await tx.run("DELETE FROM customer_addresses WHERE user_id=$1 AND id=$2",[actor.id,id]);
  if (existing.is_default) {
    const next = await tx.one<{ id:string }>("SELECT id FROM customer_addresses WHERE user_id=$1 ORDER BY label,id LIMIT 1",[actor.id]);
    if (next) await chooseDefault(tx,actor.id,next.id);
  }
  return { id };
}

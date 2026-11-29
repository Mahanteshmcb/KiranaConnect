import type { Sql } from "./db";
import { invariant } from "./errors";
import { barcodeKey } from "./barcodes";

export type PickupChecks = { code:string; quantity:number }[];
export type ManualCounts = { itemId:string; quantity:number }[];

export async function verifyPickup(tx:Sql,orderId:string,scans?:PickupChecks,manual?:ManualCounts) {
  const items = await tx.rows<{ id:string; barcode_snapshot:string | null; quantity:number }>(
    "SELECT id,barcode_snapshot,quantity FROM order_items WHERE order_id=$1 AND is_fulfilled",[orderId]);
  const expected = new Map<string,number>();
  for (const item of items) {
    if (item.barcode_snapshot) {
      const code = barcodeKey(item.barcode_snapshot);
      expected.set(code,(expected.get(code) ?? 0)+item.quantity);
    }
  }
  if (!expected.size && !scans && !manual) return;
  const scanned = new Map<string,number>();
  for (const scan of scans ?? []) {
    const code = barcodeKey(scan.code);
    scanned.set(code,(scanned.get(code) ?? 0)+scan.quantity);
  }
  invariant(scanned.size === expected.size && [...expected].every(([code,count]) => scanned.get(code) === count),
    409,"Verify all required barcodes and quantities before leaving the store.","PICKUP_BARCODE");
  const unmarked = items.filter(item => !item.barcode_snapshot);
  const counted = new Map((manual ?? []).map(item => [item.itemId,item.quantity]));
  invariant(counted.size === unmarked.length && (manual?.length ?? 0) === unmarked.length &&
    unmarked.every(item => counted.get(item.id) === item.quantity),
  409,"Confirm the quantity of every item without a barcode.","PICKUP_COUNT");
  await tx.run("UPDATE delivery_tasks SET pickup_verification=$2 WHERE order_id=$1",[orderId,JSON.stringify({
    scanned:[...scanned].map(([code,quantity]) => ({ code,quantity })),manual:manual ?? [],
  })]);
}

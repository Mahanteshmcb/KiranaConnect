import type { Actor, DeliveryPricing, NearbyStore, Point } from "./domain";
import type { Sql } from "./db";
import { scopedRead } from "./db";
import { invariant } from "./errors";
import { demoMode } from "./config";

export const storeHoursSql = `EXISTS (SELECT 1 FROM store_business_hours h
  WHERE h.store_id=s.id AND NOT h.is_closed AND (
    h.day_of_week=extract(dow from (now() AT TIME ZONE 'Asia/Kolkata'))
      AND (now() AT TIME ZONE 'Asia/Kolkata')::time >= h.open_time
      AND (h.open_time > h.close_time OR (now() AT TIME ZONE 'Asia/Kolkata')::time < h.close_time)
    OR h.day_of_week=(extract(dow from (now() AT TIME ZONE 'Asia/Kolkata'))::int+6)%7
      AND h.open_time > h.close_time AND (now() AT TIME ZONE 'Asia/Kolkata')::time < h.close_time
  ))`;

export const demoPoint:Point = { lat:12.9352,lon:77.616 };

export async function deliveryQuote(tx:Sql,storeId:string,point:Point,lock=false) {
  return tx.one<DeliveryPricing & { in_range:boolean; is_open:boolean; minimum:number }>(`
    SELECT dst.metres AS distance_meters, d.base_delivery_fee_paise AS base_fee,
      kc_delivery_fee(0,d.per_km_paise,dst.metres) AS distance_fee, d.handling_fee_paise AS handling_fee,
      kc_delivery_fee(d.base_delivery_fee_paise,d.per_km_paise,dst.metres) + d.handling_fee_paise AS fee,
      kirana_in_range(s,$2,$3,d.max_radius_meters) AS in_range,
      ($4 OR ${storeHoursSql}) AS is_open,d.min_order_paise AS minimum
    FROM stores s JOIN store_delivery_settings d ON d.store_id=s.id
    CROSS JOIN LATERAL (SELECT ceil(kc_distance(s,$2,$3))::int AS metres) dst
    WHERE s.id=$1 AND s.is_active AND s.accepting_orders ${lock ? "FOR SHARE OF s,d" : ""}`,[storeId,point.lat,point.lon,demoMode()]);
}

export function quoteSavedAddress(actor:Actor,storeId:string,addressId:string) {
  invariant(actor.role === "customer",403,"Sign in as a customer to check delivery.");
  return scopedRead(actor,async tx => {
    const address = await tx.one<Point>("SELECT latitude AS lat,longitude AS lon FROM customer_addresses WHERE id=$1 AND user_id=$2",[addressId,actor.id]);
    invariant(address,404,"This address was not found.");
    const quote = await deliveryQuote(tx,storeId,address);
    invariant(quote,404,"This store is unavailable.");
    return quote;
  });
}

export const nearbyStoresQuery = `
  SELECT s.id,s.name,s.slug,s.locality,s.address_line,s.description,s.latitude AS lat,s.longitude AS lon,
    ($3 OR ${storeHoursSql}) AS is_open,d.min_order_paise AS minimum,d.max_radius_meters AS radius,
    d.base_delivery_fee_paise AS base_fee,kc_delivery_fee(0,d.per_km_paise,dst.metres) AS distance_fee,
    d.handling_fee_paise AS handling_fee,kc_delivery_fee(d.base_delivery_fee_paise,d.per_km_paise,dst.metres)+d.handling_fee_paise AS fee,
    dst.metres AS distance_meters
  FROM stores s JOIN store_delivery_settings d ON d.store_id=s.id
  CROSS JOIN LATERAL (SELECT ceil(kc_distance(s,$1,$2))::int AS metres) dst
  WHERE s.is_active AND s.accepting_orders AND kirana_in_range(s,$1,$2,d.max_radius_meters)
  ORDER BY dst.metres,s.id LIMIT 12`;

export function findNearbyStores(tx:Sql,point:Point) {
  return tx.rows<NearbyStore>(nearbyStoresQuery,[point.lat,point.lon,demoMode()]);
}

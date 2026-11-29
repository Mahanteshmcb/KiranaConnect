ALTER TABLE store_delivery_settings
  ADD COLUMN per_km_paise bigint NOT NULL DEFAULT 0 CHECK(per_km_paise BETWEEN 0 AND 100000),
  ADD COLUMN handling_fee_paise bigint NOT NULL DEFAULT 0 CHECK(handling_fee_paise BETWEEN 0 AND 100000);
ALTER TABLE orders ADD COLUMN delivery_pricing jsonb;

CREATE FUNCTION kc_distance(s stores, lat double precision, lon double precision)
RETURNS double precision LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT 6371000 * 2 * asin(sqrt(least(1.0,
    sin(radians(lat - s.latitude)/2)^2 +
    cos(radians(s.latitude)) * cos(radians(lat)) * sin(radians(lon - s.longitude)/2)^2
  )))
$$;
DO $$ BEGIN
  IF to_regprocedure('public.kirana_distance(public.stores,double precision,double precision)') IS NOT NULL THEN
    EXECUTE 'CREATE OR REPLACE FUNCTION kc_distance(s stores, lat double precision, lon double precision)
      RETURNS double precision LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public
      AS $f$ SELECT kirana_distance(s,lat,lon) $f$';
  END IF;
END $$;

CREATE FUNCTION kc_delivery_fee(base bigint, per_km bigint, metres integer)
RETURNS bigint LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT base + (per_km * metres + 999)/1000
$$;

-- Add distance pricing to the clean local sample only. Hosted store pricing defaults to the existing flat fee.

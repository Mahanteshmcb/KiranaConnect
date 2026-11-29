CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA extensions;
SET search_path = public, extensions, pg_catalog;
ALTER TABLE stores ADD COLUMN location geography(Point,4326)
  GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(longitude,latitude),4326)::geography) STORED;
ALTER TABLE customer_addresses ADD COLUMN location geography(Point,4326)
  GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(longitude,latitude),4326)::geography) STORED;
CREATE INDEX store_geography_idx ON stores USING gist(location);
CREATE FUNCTION kirana_distance(s stores, lat double precision, lon double precision)
RETURNS double precision LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, extensions AS $$
  SELECT ST_Distance(s.location,ST_SetSRID(ST_MakePoint(lon,lat),4326)::geography)
$$;
CREATE OR REPLACE FUNCTION kirana_in_range(s stores, lat double precision, lon double precision, radius int)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, extensions AS $$
  SELECT ST_DWithin(s.location,ST_SetSRID(ST_MakePoint(lon,lat),4326)::geography,radius)
$$;
RESET search_path;

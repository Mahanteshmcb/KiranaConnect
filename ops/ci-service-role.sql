-- Apply only to the disposable PostGIS database in CI.
DO $$
BEGIN
  IF current_database() NOT LIKE 'kc_load%' THEN
    RAISE EXCEPTION 'This fixture only runs in disposable kc_load databases';
  END IF;
END $$;

CREATE ROLE kirana_web_ci LOGIN INHERIT NOBYPASSRLS NOCREATEDB NOCREATEROLE
  PASSWORD 'ci-kirana-app-only';
GRANT kirana_service TO kirana_web_ci WITH INHERIT TRUE, SET FALSE;
GRANT kirana_runtime TO kirana_web_ci WITH INHERIT FALSE, SET TRUE;

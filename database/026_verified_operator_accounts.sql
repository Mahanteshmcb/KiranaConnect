-- Hosted identities are maintained by Supabase Auth. Give the app only the
-- answer to a specific verified-identity check.
CREATE FUNCTION public.kc_verified_auth_email(target_id uuid, target_email text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF to_regclass('auth.users') IS NULL THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM auth.users
    WHERE id = target_id AND lower(email) = lower(trim(target_email))
      AND email_confirmed_at IS NOT NULL AND deleted_at IS NULL
      AND (banned_until IS NULL OR banned_until <= now())
  );
END;
$$;

REVOKE ALL ON FUNCTION public.kc_verified_auth_email(uuid,text) FROM PUBLIC;
DO $$
DECLARE browser_role text;
BEGIN
  FOREACH browser_role IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=browser_role) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.kc_verified_auth_email(uuid,text) FROM %I',browser_role);
    END IF;
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.kc_verified_auth_email(uuid,text) TO kirana_service;

-- Older app versions still call these during rollout or rollback.
CREATE OR REPLACE FUNCTION public.kc_first_admin_available()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT false
$$;

CREATE OR REPLACE FUNCTION public.kc_claim_first_admin(actor_id uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT false
$$;

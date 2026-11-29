ALTER TABLE public.stores
  ADD COLUMN accepting_orders boolean NOT NULL DEFAULT false;

UPDATE public.stores SET accepting_orders=true WHERE is_active;

CREATE FUNCTION public.kc_provision_operator(admin_id uuid,target_id uuid,target_role text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF target_role IS NULL OR target_role NOT IN ('retailer','delivery','support') THEN
    RAISE EXCEPTION 'Unsupported operator role.' USING ERRCODE='22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id=admin_id AND role_name='admin'
  ) THEN
    RAISE EXCEPTION 'Administrator access is required.' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p JOIN public.user_roles r ON r.user_id=p.id
    WHERE p.id=target_id AND p.phone_number IS NOT NULL AND r.role_name='customer'
  ) THEN
    RAISE EXCEPTION 'A phone-verified customer account is required.' USING ERRCODE='23503';
  END IF;
  INSERT INTO public.user_roles(user_id,role_name) VALUES(target_id,target_role)
    ON CONFLICT(user_id,role_name) DO NOTHING;
END;
$$;

REVOKE ALL ON FUNCTION public.kc_provision_operator(uuid,uuid,text) FROM PUBLIC;
DO $$
DECLARE browser_role text;
BEGIN
  FOREACH browser_role IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=browser_role) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.kc_provision_operator(uuid,uuid,text) FROM %I',browser_role);
    END IF;
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.kc_provision_operator(uuid,uuid,text) TO kirana_service;

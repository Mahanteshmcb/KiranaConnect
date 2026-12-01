ALTER TABLE public.store_staff DROP CONSTRAINT IF EXISTS store_staff_staff_role_check;
ALTER TABLE public.store_staff ADD CONSTRAINT store_staff_staff_role_check
  CHECK (staff_role IN ('manager','cashier','delivery'));

DROP POLICY IF EXISTS self_profile ON public.profiles;
CREATE POLICY self_profile ON public.profiles FOR SELECT TO kirana_runtime USING (
  id = kirana_actor() OR kirana_role() = 'admin'
  OR (kirana_role() = 'retailer' AND EXISTS (
    SELECT 1 FROM public.store_staff ss
    WHERE ss.user_id = profiles.id AND ss.staff_role = 'delivery' AND kirana_store(ss.store_id)
  ))
);

DROP POLICY IF EXISTS roles_read ON public.user_roles;
CREATE POLICY roles_read ON public.user_roles FOR SELECT TO kirana_runtime USING (
  user_id = kirana_actor() OR kirana_role() = 'admin'
  OR (kirana_role() = 'retailer' AND role_name = 'delivery' AND EXISTS (
    SELECT 1 FROM public.store_staff ss
    WHERE ss.user_id = user_roles.user_id AND ss.staff_role = 'delivery' AND kirana_store(ss.store_id)
  ))
);

CREATE OR REPLACE FUNCTION public.kc_first_admin_available()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT NOT EXISTS (SELECT 1 FROM public.user_roles WHERE role_name = 'admin')
$$;

CREATE OR REPLACE FUNCTION public.kc_claim_first_admin(actor_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(15793128, 1);
  IF EXISTS (SELECT 1 FROM public.user_roles WHERE role_name = 'admin') THEN
    RETURN false;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
    JOIN public.user_roles r ON r.user_id = p.id
    WHERE p.id = actor_id AND p.email IS NOT NULL AND r.role_name = 'customer'
  ) THEN
    RETURN false;
  END IF;
  INSERT INTO public.user_roles(user_id,role_name) VALUES(actor_id,'admin')
    ON CONFLICT(user_id,role_name) DO NOTHING;
  INSERT INTO public.admin_audit_logs(admin_id,action,target_entity,details)
    VALUES(actor_id,'admin.bootstrap',actor_id::text,'{"method":"confirmed-owner-and-mfa"}'::jsonb);
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.kc_provision_delivery_for_store(retailer_id uuid, requested_store_id uuid, target_email text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  matching_users uuid[];
  target_id uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.stores s
    JOIN public.user_roles r ON r.user_id = s.owner_id AND r.role_name = 'retailer'
    WHERE s.id = requested_store_id AND s.owner_id = retailer_id
  ) THEN
    RETURN NULL;
  END IF;
  SELECT array_agg(p.id ORDER BY p.id) INTO matching_users
    FROM public.profiles p
    JOIN public.user_roles r ON r.user_id = p.id AND r.role_name = 'customer'
    WHERE p.email IS NOT NULL AND lower(p.email) = lower(trim(target_email));
  IF coalesce(cardinality(matching_users),0) <> 1 THEN
    RETURN NULL;
  END IF;
  target_id := matching_users[1];
  PERFORM pg_advisory_xact_lock(hashtext(requested_store_id::text),hashtext(target_id::text));
  IF EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = target_id AND role_name IN ('admin','support','retailer')
  ) OR EXISTS (
    SELECT 1 FROM public.store_staff WHERE store_staff.store_id = requested_store_id AND store_staff.user_id = target_id
  ) THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.user_roles(user_id,role_name) VALUES(target_id,'delivery')
    ON CONFLICT(user_id,role_name) DO NOTHING;
  INSERT INTO public.store_staff(store_id,user_id,staff_role,permissions)
    VALUES(requested_store_id,target_id,'delivery','{}'::jsonb);
  RETURN target_id;
END;
$$;

REVOKE ALL ON FUNCTION public.kc_first_admin_available() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.kc_claim_first_admin(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.kc_provision_delivery_for_store(uuid,uuid,text) FROM PUBLIC;
DO $$
DECLARE browser_role text;
BEGIN
  FOREACH browser_role IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=browser_role) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.kc_first_admin_available() FROM %I',browser_role);
      EXECUTE format('REVOKE ALL ON FUNCTION public.kc_claim_first_admin(uuid) FROM %I',browser_role);
      EXECUTE format('REVOKE ALL ON FUNCTION public.kc_provision_delivery_for_store(uuid,uuid,text) FROM %I',browser_role);
    END IF;
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.kc_first_admin_available() TO kirana_runtime,kirana_service;
GRANT EXECUTE ON FUNCTION public.kc_claim_first_admin(uuid) TO kirana_service;
GRANT EXECUTE ON FUNCTION public.kc_provision_delivery_for_store(uuid,uuid,text) TO kirana_service;

INSERT INTO public.store_staff(store_id,user_id,staff_role,permissions)
SELECT s.id,p.id,'delivery','{}'::jsonb
FROM public.stores s
JOIN public.profiles p ON p.id='10000000-0000-4000-8000-000000000003'
JOIN public.user_roles r ON r.user_id=p.id AND r.role_name='delivery'
WHERE s.slug IN ('green-basket','sri-balaji')
ON CONFLICT(store_id,user_id) DO NOTHING;

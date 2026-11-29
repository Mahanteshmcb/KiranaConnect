DO $$
BEGIN
  IF NOT pg_has_role(current_user, 'kirana_service', 'USAGE') THEN
    RAISE EXCEPTION 'The app login did not inherit the application role';
  END IF;
  IF has_schema_privilege(current_user, 'public', 'CREATE') OR
     has_table_privilege(current_user, 'public.kirana_schema_migrations', 'INSERT') OR
     has_table_privilege(current_user, 'public.admin_audit_logs', 'UPDATE, DELETE') OR
     has_table_privilege(current_user, 'public.order_status_history', 'UPDATE, DELETE') THEN
    RAISE EXCEPTION 'The app login has migration or audit administration privileges';
  END IF;
  IF NOT has_table_privilege(current_user, 'public.store_products', 'UPDATE') OR
     NOT has_table_privilege(current_user, 'public.auth_sessions', 'DELETE') THEN
    RAISE EXCEPTION 'The app login lacks required runtime access';
  END IF;
END $$;

BEGIN;
DO $$
DECLARE sample_id uuid;
BEGIN
  INSERT INTO public.profiles (full_name) VALUES ('CI role check') RETURNING id INTO sample_id;
  INSERT INTO public.user_roles (user_id, role_name) VALUES (sample_id, 'customer');
  BEGIN
    INSERT INTO public.user_roles (user_id, role_name) VALUES (sample_id, 'admin');
    RAISE EXCEPTION 'The application login could assign an administrative role';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;
SET LOCAL ROLE kirana_runtime;
SELECT set_config('kirana.actor', '', true), set_config('kirana.role', 'guest', true);
SELECT id FROM public.stores LIMIT 1;
DO $$
BEGIN
  IF has_table_privilege(current_user, 'public.store_products', 'UPDATE') OR
     has_table_privilege(current_user, 'public.auth_sessions', 'SELECT') OR
     has_table_privilege(current_user, 'public.kirana_schema_migrations', 'SELECT') THEN
    RAISE EXCEPTION 'The request-scoped role retained private service privileges';
  END IF;
END $$;
ROLLBACK;

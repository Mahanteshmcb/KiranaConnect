-- Run under the migration owner. The deployment's separate login inherits
-- kirana_service and can switch to kirana_runtime for request-scoped reads.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kirana_service') THEN
    CREATE ROLE kirana_service NOLOGIN NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO kirana_service;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'extensions') THEN
    GRANT USAGE ON SCHEMA extensions TO kirana_service;
  END IF;
END $$;

DO $$
DECLARE
  target record;
  browser_role text;
BEGIN
  FOR target IN
    SELECT * FROM (VALUES
      ('profiles', 'SELECT, INSERT, UPDATE'),
      ('stores', 'SELECT, INSERT, UPDATE'),
      ('store_staff', 'SELECT, INSERT, UPDATE, DELETE'),
      ('store_business_hours', 'SELECT, INSERT, UPDATE'),
      ('store_delivery_settings', 'SELECT, INSERT, UPDATE'),
      ('customer_addresses', 'SELECT, INSERT, UPDATE, DELETE'),
      ('categories', 'SELECT, INSERT, UPDATE'),
      ('products', 'SELECT, INSERT, UPDATE'),
      ('store_products', 'SELECT, INSERT, UPDATE'),
      ('carts', 'SELECT, INSERT, UPDATE'),
      ('cart_items', 'SELECT, INSERT, UPDATE, DELETE'),
      ('orders', 'SELECT, INSERT, UPDATE'),
      ('order_items', 'SELECT, INSERT, UPDATE'),
      ('order_status_history', 'SELECT, INSERT'),
      ('payments', 'SELECT, INSERT, UPDATE'),
      ('reviews', 'SELECT, INSERT, UPDATE'),
      ('notifications', 'SELECT, INSERT, UPDATE'),
      ('admin_audit_logs', 'SELECT, INSERT'),
      ('store_verification_documents', 'SELECT, INSERT, UPDATE'),
      ('refunds', 'SELECT, INSERT, UPDATE'),
      ('idempotency_keys', 'SELECT, INSERT, UPDATE'),
      ('webhook_events', 'SELECT, INSERT'),
      ('delivery_tasks', 'SELECT, INSERT, UPDATE'),
      ('support_tickets', 'SELECT, INSERT, UPDATE'),
      ('substitutions', 'SELECT, INSERT, UPDATE'),
      ('outbox', 'SELECT, INSERT, UPDATE'),
      ('payment_reconciliation_incidents', 'SELECT, INSERT, UPDATE'),
      ('auth_sessions', 'SELECT, INSERT, UPDATE, DELETE')
    ) AS grants(relation, permissions)
  LOOP
    EXECUTE format('GRANT %s ON TABLE public.%I TO kirana_service', target.permissions, target.relation);
    EXECUTE format(
      'CREATE POLICY service_access ON public.%I TO kirana_service USING (true) WITH CHECK (true)',
      target.relation
    );
    FOREACH browser_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = browser_role) THEN
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', target.relation, browser_role);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- Customer registration can provision its own role. Elevated roles are
-- assigned through the operator provisioning procedure.
GRANT SELECT, INSERT ON TABLE public.user_roles TO kirana_service;
CREATE POLICY service_roles_read ON public.user_roles FOR SELECT TO kirana_service USING (true);
CREATE POLICY service_customer_registration ON public.user_roles FOR INSERT TO kirana_service
  WITH CHECK (role_name = 'customer');

GRANT SELECT ON TABLE public.kirana_schema_migrations TO kirana_service;
REVOKE ALL ON TABLE public.kirana_schema_migrations FROM PUBLIC;
DO $$
DECLARE browser_role text;
BEGIN
  FOREACH browser_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = browser_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.kirana_schema_migrations FROM %I', browser_role);
    END IF;
  END LOOP;
END $$;

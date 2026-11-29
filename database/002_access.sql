DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kirana_runtime') THEN
    CREATE ROLE kirana_runtime NOLOGIN NOBYPASSRLS;
  END IF;
END $$;
GRANT kirana_runtime TO CURRENT_USER;
GRANT USAGE ON SCHEMA public TO kirana_runtime;
CREATE FUNCTION kirana_actor() RETURNS uuid LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT nullif(current_setting('kirana.actor',true),'')::uuid
$$;
CREATE FUNCTION kirana_role() RETURNS text LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT nullif(current_setting('kirana.role',true),'')
$$;
CREATE FUNCTION kirana_store(sid uuid, perm text DEFAULT null) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT kirana_role() = 'retailer' AND (
    EXISTS (SELECT 1 FROM stores WHERE id = sid AND owner_id = kirana_actor())
    OR EXISTS (SELECT 1 FROM store_staff WHERE store_id = sid AND user_id = kirana_actor()
               AND (perm IS NULL OR permissions @> jsonb_build_object(perm,true)))
  )
$$;
CREATE FUNCTION kirana_order(oid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (SELECT 1 FROM orders o WHERE o.id = oid AND (
    (kirana_role() = 'customer' AND o.customer_id = kirana_actor())
    OR kirana_store(o.store_id,'orders')
    OR kirana_role() IN ('admin','support')
    OR (kirana_role() = 'delivery' AND EXISTS (SELECT 1 FROM delivery_tasks d
       WHERE d.order_id = oid AND d.worker_id = kirana_actor()
       AND d.status IN ('assigned','accepted','out_for_delivery')))
  ))
$$;

DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'profiles','user_roles','stores','store_staff','store_business_hours','store_delivery_settings',
    'customer_addresses','categories','products','store_products','carts','cart_items','orders','order_items',
    'order_status_history','payments','reviews','notifications','admin_audit_logs','store_verification_documents',
    'refunds','idempotency_keys','webhook_events','delivery_tasks','support_tickets','substitutions','outbox'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('GRANT SELECT ON %I TO kirana_runtime', relation);
  END LOOP;
END $$;

CREATE POLICY self_profile ON profiles FOR SELECT TO kirana_runtime USING (id = kirana_actor() OR kirana_role() = 'admin'
  OR (kirana_role() = 'retailer' AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = profiles.id AND r.role_name = 'delivery')));
CREATE POLICY roles_read ON user_roles FOR SELECT TO kirana_runtime USING (
  user_id = kirana_actor() OR kirana_role() = 'admin' OR (kirana_role() = 'retailer' AND role_name = 'delivery'));
CREATE POLICY stores_read ON stores FOR SELECT TO kirana_runtime USING (is_active OR kirana_store(id) OR kirana_role() = 'admin');
CREATE POLICY staff_read ON store_staff FOR SELECT TO kirana_runtime USING (kirana_store(store_id) OR kirana_role() = 'admin');
CREATE POLICY hours_read ON store_business_hours FOR SELECT TO kirana_runtime USING (EXISTS (SELECT 1 FROM stores s WHERE s.id = store_id));
CREATE POLICY settings_read ON store_delivery_settings FOR SELECT TO kirana_runtime USING (EXISTS (SELECT 1 FROM stores s WHERE s.id = store_id));
CREATE POLICY addresses_read ON customer_addresses FOR SELECT TO kirana_runtime USING (user_id = kirana_actor() AND kirana_role() = 'customer');
CREATE POLICY categories_read ON categories FOR SELECT TO kirana_runtime USING (true);
CREATE POLICY products_read ON products FOR SELECT TO kirana_runtime USING (true);
CREATE POLICY stock_read ON store_products FOR SELECT TO kirana_runtime USING (
  (is_available AND EXISTS (SELECT 1 FROM stores s WHERE s.id = store_id AND s.is_active))
  OR kirana_store(store_id,'inventory') OR kirana_role() = 'admin');
CREATE POLICY carts_read ON carts FOR SELECT TO kirana_runtime USING (user_id = kirana_actor() AND kirana_role() = 'customer');
CREATE POLICY cart_items_read ON cart_items FOR SELECT TO kirana_runtime USING (EXISTS (SELECT 1 FROM carts c WHERE c.id = cart_id));
CREATE POLICY orders_read ON orders FOR SELECT TO kirana_runtime USING (kirana_order(id));
CREATE POLICY items_read ON order_items FOR SELECT TO kirana_runtime USING (kirana_order(order_id));
CREATE POLICY history_read ON order_status_history FOR SELECT TO kirana_runtime USING (kirana_order(order_id));
CREATE POLICY payments_read ON payments FOR SELECT TO kirana_runtime USING (kirana_role() IN ('customer','support','admin') AND kirana_order(order_id));
CREATE POLICY reviews_read ON reviews FOR SELECT TO kirana_runtime USING (kirana_order(order_id));
CREATE POLICY notifications_read ON notifications FOR SELECT TO kirana_runtime USING (user_id = kirana_actor());
CREATE POLICY audit_read ON admin_audit_logs FOR SELECT TO kirana_runtime USING (kirana_role() = 'admin');
CREATE POLICY documents_read ON store_verification_documents FOR SELECT TO kirana_runtime USING (kirana_store(store_id) OR kirana_role() = 'admin');
CREATE POLICY refunds_read ON refunds FOR SELECT TO kirana_runtime USING (EXISTS (SELECT 1 FROM payments p WHERE p.id = payment_id));
CREATE POLICY deliveries_read ON delivery_tasks FOR SELECT TO kirana_runtime USING (
  worker_id = kirana_actor() AND kirana_role() = 'delivery'
  OR kirana_role() IN ('support','admin')
  OR kirana_role() = 'retailer' AND kirana_order(order_id));
CREATE POLICY tickets_read ON support_tickets FOR SELECT TO kirana_runtime USING (
  kirana_role() IN ('support','admin') OR kirana_role() = 'customer' AND customer_id = kirana_actor());
CREATE POLICY substitutions_read ON substitutions FOR SELECT TO kirana_runtime USING (
  EXISTS (SELECT 1 FROM order_items i WHERE i.id = order_item_id));

-- Mutations only use server-side service transactions with explicit authorization checks.
-- Browser-facing Supabase roles receive no access to these tables or privileged helper functions.
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'profiles','user_roles','stores','store_staff','store_business_hours','store_delivery_settings',
    'customer_addresses','categories','products','store_products','carts','cart_items','orders','order_items',
    'order_status_history','payments','reviews','notifications','admin_audit_logs','store_verification_documents',
    'refunds','idempotency_keys','webhook_events','delivery_tasks','support_tickets','substitutions','outbox'
  ] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON %I FROM anon', relation);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON %I FROM authenticated', relation);
    END IF;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION kirana_store(uuid,text), kirana_order(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION kirana_store(uuid,text), kirana_order(uuid) TO kirana_runtime;
CREATE POLICY outbox_admin_read ON outbox FOR SELECT TO kirana_runtime USING (kirana_role() = 'admin');

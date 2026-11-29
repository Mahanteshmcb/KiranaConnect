CREATE TABLE profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_number text UNIQUE, full_name text NOT NULL,
  email text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id),
  role_name text NOT NULL CHECK (role_name IN ('customer','retailer','delivery','support','admin')),
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(user_id, role_name)
);
CREATE TABLE stores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES profiles(id), name text NOT NULL, slug text NOT NULL UNIQUE,
  phone_number text, address_line text NOT NULL, locality text NOT NULL,
  description text NOT NULL DEFAULT '', latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  is_active boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE store_staff (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES stores(id),
  user_id uuid NOT NULL REFERENCES profiles(id), staff_role text NOT NULL CHECK (staff_role IN ('manager','cashier')),
  permissions jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(store_id,user_id)
);
CREATE TABLE store_business_hours (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES stores(id),
  day_of_week int NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  open_time time, close_time time, is_closed boolean NOT NULL DEFAULT false,
  CHECK (is_closed OR (open_time IS NOT NULL AND close_time IS NOT NULL AND open_time <> close_time)),
  UNIQUE(store_id,day_of_week)
);
CREATE TABLE store_delivery_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL UNIQUE REFERENCES stores(id),
  max_radius_meters int NOT NULL CHECK (max_radius_meters > 0),
  min_order_paise bigint NOT NULL CHECK (min_order_paise >= 0),
  base_delivery_fee_paise bigint NOT NULL CHECK (base_delivery_fee_paise >= 0)
);
CREATE TABLE customer_addresses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES profiles(id),
  label text NOT NULL, address_line text NOT NULL,
  latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  is_default boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX customer_default_address ON customer_addresses(user_id) WHERE is_default;
CREATE TABLE categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, slug text NOT NULL UNIQUE,
  parent_id uuid REFERENCES categories(id), icon text NOT NULL DEFAULT 'package', sort_order int NOT NULL DEFAULT 0
);
CREATE TABLE products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), category_id uuid NOT NULL REFERENCES categories(id),
  barcode text UNIQUE, name text NOT NULL, base_unit text NOT NULL,
  mrp_paise bigint NOT NULL CHECK (mrp_paise >= 0), image_path text
);
CREATE TABLE store_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES stores(id),
  product_id uuid NOT NULL REFERENCES products(id), stock_quantity int NOT NULL CHECK (stock_quantity >= 0),
  reserved_quantity int NOT NULL DEFAULT 0 CHECK (reserved_quantity >= 0 AND reserved_quantity <= stock_quantity),
  selling_price_paise bigint NOT NULL CHECK (selling_price_paise >= 0), is_available boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1, UNIQUE(store_id,product_id)
);
CREATE TABLE carts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES profiles(id),
  store_id uuid NOT NULL REFERENCES stores(id), created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(user_id,store_id)
);
CREATE TABLE cart_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), cart_id uuid NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  store_product_id uuid NOT NULL REFERENCES store_products(id), quantity int NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  UNIQUE(cart_id,store_product_id)
);
CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), customer_id uuid NOT NULL REFERENCES profiles(id),
  store_id uuid NOT NULL REFERENCES stores(id),
  status text NOT NULL CHECK (status IN ('payment_pending','placed','accepted','packed','out_for_delivery','delivered','cancelled','rejected','delivery_failed')),
  subtotal_paise bigint NOT NULL CHECK (subtotal_paise >= 0),
  delivery_fee_paise bigint NOT NULL CHECK (delivery_fee_paise >= 0),
  total_paise bigint NOT NULL CHECK (total_paise = subtotal_paise + delivery_fee_paise),
  delivery_address_snapshot jsonb NOT NULL, reservation_expires_at timestamptz NOT NULL,
  inventory_settled boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX order_by_customer ON orders(customer_id, created_at DESC);
CREATE INDEX order_by_store ON orders(store_id, created_at DESC);
CREATE INDEX order_payment_expiry ON orders(reservation_expires_at) WHERE status = 'payment_pending';
CREATE TABLE order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES orders(id),
  product_id uuid NOT NULL REFERENCES products(id), store_product_id uuid NOT NULL REFERENCES store_products(id),
  product_name_snapshot text NOT NULL, unit_price_paise bigint NOT NULL CHECK (unit_price_paise >= 0),
  quantity int NOT NULL CHECK (quantity > 0), is_fulfilled boolean NOT NULL DEFAULT true
);
CREATE TABLE order_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES orders(id),
  status text NOT NULL, changed_by uuid REFERENCES profiles(id), note text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX order_history_by_order ON order_status_history(order_id,created_at);
CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL UNIQUE REFERENCES orders(id),
  gateway text NOT NULL CHECK (gateway IN ('demo','razorpay')), gateway_order_id text UNIQUE,
  gateway_transaction_id text UNIQUE, amount_paise bigint NOT NULL CHECK (amount_paise >= 0),
  status text NOT NULL CHECK (status IN ('pending','captured','failed','partially_refunded','refunded')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL UNIQUE REFERENCES orders(id),
  rating int NOT NULL CHECK (rating BETWEEN 1 AND 5), comment text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES profiles(id),
  type text NOT NULL, payload jsonb NOT NULL, is_read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notification_by_user ON notifications(user_id,created_at DESC);
CREATE TABLE admin_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), admin_id uuid NOT NULL REFERENCES profiles(id),
  action text NOT NULL, target_entity text NOT NULL, details jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE store_verification_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES stores(id),
  document_type text NOT NULL, file_url text NOT NULL,
  verification_status text NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending','approved','rejected')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), payment_id uuid NOT NULL REFERENCES payments(id),
  amount_paise bigint NOT NULL CHECK (amount_paise > 0), reason text NOT NULL, gateway_refund_id text UNIQUE,
  status text NOT NULL CHECK (status IN ('queued','processing','processed','failed','needs_review')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refunds_by_payment ON refunds(payment_id);
CREATE TABLE idempotency_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), key text NOT NULL,
  user_id uuid NOT NULL REFERENCES profiles(id), operation text NOT NULL, request_hash text NOT NULL,
  response_code int, response_body jsonb, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id,operation,key)
);
CREATE TABLE webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), event_id text NOT NULL, source text NOT NULL,
  payload jsonb NOT NULL, processed_at timestamptz NOT NULL DEFAULT now(), UNIQUE(source,event_id)
);
CREATE TABLE delivery_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL UNIQUE REFERENCES orders(id),
  worker_id uuid NOT NULL REFERENCES profiles(id),
  status text NOT NULL CHECK (status IN ('assigned','accepted','out_for_delivery','delivered','failed')),
  proof_reference text, failure_reason text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tasks_by_worker ON delivery_tasks(worker_id,status);
CREATE TABLE support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES orders(id),
  customer_id uuid NOT NULL REFERENCES profiles(id), subject text NOT NULL, description text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','escalated','resolved')),
  resolution text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tickets_by_customer ON support_tickets(customer_id,created_at DESC);
CREATE TABLE substitutions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_item_id uuid NOT NULL REFERENCES order_items(id),
  replacement_id uuid REFERENCES store_products(id),
  unit_price_paise bigint CHECK (unit_price_paise >= 0),
  reason text NOT NULL, status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','accepted','rejected','applied')),
  added_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX substitutions_open_item ON substitutions(order_item_id) WHERE status <> 'applied';
CREATE TABLE outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), event_type text NOT NULL, payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), available_at timestamptz NOT NULL DEFAULT now(),
  attempts int NOT NULL DEFAULT 0, processed_at timestamptz, last_error text
);
CREATE INDEX outbox_ready ON outbox(available_at,created_at) WHERE processed_at IS NULL;

CREATE FUNCTION kirana_in_range(s stores, lat double precision, lon double precision, radius int)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT 6371000 * 2 * asin(sqrt(least(1.0,
    sin(radians(lat - s.latitude) / 2)^2 +
    cos(radians(s.latitude)) * cos(radians(lat)) * sin(radians(lon - s.longitude) / 2)^2
  ))) <= radius
$$;

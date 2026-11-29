CREATE TABLE catalog_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  uploaded_by uuid NOT NULL REFERENCES profiles(id),
  store_id uuid REFERENCES stores(id),
  checksum text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE products
  ADD COLUMN default_image_id uuid REFERENCES catalog_images(id),
  ADD COLUMN manufacturer text,
  ADD COLUMN country_of_origin text,
  ADD COLUMN description text;
ALTER TABLE store_products ADD COLUMN image_override_id uuid REFERENCES catalog_images(id);
CREATE INDEX store_products_image_override ON store_products(image_override_id) WHERE image_override_id IS NOT NULL;
CREATE INDEX products_default_image ON products(default_image_id) WHERE default_image_id IS NOT NULL;

CREATE TABLE catalog_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES stores(id),
  submitted_by uuid NOT NULL REFERENCES profiles(id),
  name text NOT NULL,
  brand text,
  base_unit text NOT NULL,
  barcode text,
  mrp_paise bigint CHECK(mrp_paise >= 0),
  category_id uuid REFERENCES categories(id),
  proposed_category text,
  manufacturer text,
  country_of_origin text,
  description text NOT NULL,
  image_id uuid REFERENCES catalog_images(id),
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  review_note text,
  reviewed_by uuid REFERENCES profiles(id),
  product_id uuid REFERENCES products(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  CHECK(num_nonnulls(category_id,proposed_category)=1)
);
CREATE INDEX catalog_submissions_store ON catalog_submissions(store_id,created_at DESC);
CREATE INDEX catalog_submissions_pending ON catalog_submissions(created_at) WHERE status='pending';

ALTER TABLE catalog_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalog_submissions ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON catalog_submissions TO kirana_runtime;
CREATE POLICY submissions_read ON catalog_submissions FOR SELECT TO kirana_runtime USING (
  kirana_role()='admin' OR kirana_store(store_id,'inventory')
);
GRANT SELECT, INSERT ON catalog_images TO kirana_service;
GRANT SELECT, INSERT, UPDATE ON catalog_submissions TO kirana_service;
CREATE POLICY service_catalog_images ON catalog_images TO kirana_service USING (true) WITH CHECK (true);
CREATE POLICY service_catalog_submissions ON catalog_submissions TO kirana_service USING (true) WITH CHECK (true);

DO $$ DECLARE browser_role text;
BEGIN
  FOREACH browser_role IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=browser_role) THEN
      EXECUTE format('REVOKE ALL ON catalog_images,catalog_submissions FROM %I',browser_role);
    END IF;
  END LOOP;
END $$;

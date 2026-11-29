CREATE TABLE catalog_product_images (
  product_id uuid REFERENCES products(id) ON DELETE CASCADE,
  store_product_id uuid REFERENCES store_products(id) ON DELETE CASCADE,
  image_id uuid NOT NULL REFERENCES catalog_images(id),
  position smallint NOT NULL CHECK (position BETWEEN 0 AND 7),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(product_id,store_product_id)=1),
  UNIQUE(product_id,position),
  UNIQUE(store_product_id,position),
  UNIQUE(product_id,image_id),
  UNIQUE(store_product_id,image_id)
);

INSERT INTO catalog_product_images(product_id,image_id,position)
SELECT id,default_image_id,0 FROM products WHERE default_image_id IS NOT NULL;
INSERT INTO catalog_product_images(store_product_id,image_id,position)
SELECT id,image_override_id,0 FROM store_products WHERE image_override_id IS NOT NULL;

CREATE INDEX catalog_product_images_asset ON catalog_product_images(image_id);
ALTER TABLE catalog_product_images ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON catalog_product_images TO kirana_runtime;
CREATE POLICY catalog_product_images_read ON catalog_product_images FOR SELECT TO kirana_runtime USING (
  kirana_role() IN ('admin','retailer')
  OR EXISTS (
    SELECT 1 FROM products p JOIN store_products sp ON sp.product_id=p.id
      JOIN stores s ON s.id=sp.store_id JOIN categories c ON c.id=p.category_id
    WHERE catalog_product_images.product_id=p.id AND s.is_active AND sp.is_available
      AND sp.image_override_id IS NULL AND sp.archived_at IS NULL AND p.archived_at IS NULL AND c.archived_at IS NULL
  )
  OR EXISTS (
    SELECT 1 FROM store_products sp JOIN products p ON p.id=sp.product_id
      JOIN stores s ON s.id=sp.store_id JOIN categories c ON c.id=p.category_id
    WHERE catalog_product_images.store_product_id=sp.id AND p.archived_at IS NULL
      AND c.archived_at IS NULL AND sp.archived_at IS NULL
      AND ((s.is_active AND sp.is_available) OR kirana_store(sp.store_id,'inventory'))
  )
);
GRANT SELECT,INSERT,DELETE ON catalog_product_images TO kirana_service;
CREATE POLICY service_catalog_product_images ON catalog_product_images TO kirana_service
  USING (true) WITH CHECK (true);

DO $$ DECLARE browser_role text;
BEGIN
  FOREACH browser_role IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=browser_role) THEN
      EXECUTE format('REVOKE ALL ON catalog_product_images FROM %I',browser_role);
    END IF;
  END LOOP;
END $$;

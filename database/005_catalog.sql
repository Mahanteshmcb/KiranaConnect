ALTER TABLE categories
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;

ALTER TABLE products
  ALTER COLUMN mrp_paise DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS brand text,
  ADD COLUMN IF NOT EXISTS source_name text,
  ADD COLUMN IF NOT EXISTS source_record_id text,
  ADD COLUMN IF NOT EXISTS source_url text,
  ADD COLUMN IF NOT EXISTS source_license text,
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;

ALTER TABLE products ADD COLUMN IF NOT EXISTS search_document tsvector GENERATED ALWAYS AS (
  to_tsvector('simple'::regconfig, name || ' ' || coalesce(brand,'') || ' ' || coalesce(barcode,''))
) STORED;

ALTER TABLE store_products ADD COLUMN IF NOT EXISTS archived_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS products_source_record_idx ON products(source_name,source_record_id);
CREATE INDEX IF NOT EXISTS products_search_document_idx ON products USING gin(search_document);
CREATE INDEX IF NOT EXISTS products_name_page_idx ON products(lower(name),id);
CREATE INDEX IF NOT EXISTS products_category_name_page_idx ON products(category_id,lower(name),id);
CREATE INDEX IF NOT EXISTS categories_parent_idx ON categories(parent_id);
CREATE INDEX IF NOT EXISTS store_products_visible_idx ON store_products(store_id,product_id)
  WHERE is_available AND archived_at IS NULL;

DROP POLICY IF EXISTS categories_read ON categories;
CREATE POLICY categories_read ON categories FOR SELECT TO kirana_runtime USING (
  archived_at IS NULL OR kirana_role() IN ('admin','retailer')
);
DROP POLICY IF EXISTS products_read ON products;
CREATE POLICY products_read ON products FOR SELECT TO kirana_runtime USING (
  (archived_at IS NULL AND EXISTS (SELECT 1 FROM categories c WHERE c.id=category_id AND c.archived_at IS NULL))
  OR kirana_role() IN ('admin','retailer')
);
DROP POLICY IF EXISTS stock_read ON store_products;
CREATE POLICY stock_read ON store_products FOR SELECT TO kirana_runtime USING (
  (archived_at IS NULL AND is_available
    AND (kirana_store(store_id,'orders') OR EXISTS (SELECT 1 FROM stores s WHERE s.id=store_id AND s.is_active))
    AND EXISTS (SELECT 1 FROM products p JOIN categories c ON c.id=p.category_id
      WHERE p.id=product_id AND p.archived_at IS NULL AND c.archived_at IS NULL))
  OR kirana_store(store_id,'inventory') OR kirana_role() = 'admin'
);

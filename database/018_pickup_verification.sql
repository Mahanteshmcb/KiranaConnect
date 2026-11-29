ALTER TABLE order_items ADD COLUMN barcode_snapshot text;
ALTER TABLE delivery_tasks ADD COLUMN pickup_verification jsonb;

INSERT INTO profiles (id,full_name,email) VALUES
('10000000-0000-4000-8000-000000000001','Ananya Rao','ananya@example.test'),
('10000000-0000-4000-8000-000000000002','Meera Shah','meera@example.test'),
('10000000-0000-4000-8000-000000000003','Arjun Patil','arjun@example.test'),
('10000000-0000-4000-8000-000000000004','Priya Iyer','priya@example.test'),
('10000000-0000-4000-8000-000000000005','Dev Sharma','dev@example.test'),
('10000000-0000-4000-8000-000000000006','Kabir Verma','kabir@example.test'),
('10000000-0000-4000-8000-000000000007','Rohan Jain','rohan@example.test'),
('10000000-0000-4000-8000-000000000008','Neha Das','neha@example.test'),
('10000000-0000-4000-8000-000000000009','Vikram Sethi','vikram@example.test');
UPDATE profiles SET phone_number=CASE right(id::text,1)
  WHEN '1' THEN '+919000000001' WHEN '2' THEN '+919000000002' WHEN '3' THEN '+919000000003'
  WHEN '4' THEN '+919000000004' WHEN '5' THEN '+919000000005' WHEN '6' THEN '+919000000006'
  WHEN '7' THEN '+919000000007' WHEN '8' THEN '+919000000008' ELSE '+919000000009' END;
INSERT INTO user_roles (user_id,role_name)
SELECT id, (ARRAY['customer','retailer','delivery','support','admin','retailer','customer','retailer','delivery'])[right(id::text,1)::int]
FROM profiles;

INSERT INTO stores (id,owner_id,name,slug,phone_number,address_line,locality,description,latitude,longitude,is_active) VALUES
('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','Green Basket Kirana','green-basket',null,
  '12, 5th Block, Koramangala','Koramangala','Fresh produce and everyday staples.',12.9348,77.6145,true),
('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000006','Sri Balaji Stores','sri-balaji',null,
  '20, 6th Block, Koramangala','Koramangala','Your neighbourhood pantry and dairy shop.',12.9383,77.6221,true),
('20000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000006','Lakshmi Provision Store','lakshmi-provision',null,
  '44, Ejipura Main Road','Ejipura','Daily essentials from a family-run shop.',12.942,77.624,false);
INSERT INTO store_delivery_settings (store_id,max_radius_meters,min_order_paise,base_delivery_fee_paise)
SELECT id,4000,0,CASE WHEN slug='green-basket' THEN 2500 ELSE 3500 END FROM stores;
INSERT INTO store_business_hours (store_id,day_of_week,open_time,close_time)
SELECT id,d,'08:00','22:00' FROM stores CROSS JOIN generate_series(0,6) d;
INSERT INTO store_staff (store_id,user_id,staff_role,permissions) VALUES
('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000008','cashier','{"orders":true,"inventory":false}');
INSERT INTO store_verification_documents (store_id,document_type,file_url)
VALUES ('20000000-0000-4000-8000-000000000003','Pilot merchant application','demo/sample-application');

INSERT INTO customer_addresses (id,user_id,label,address_line,latitude,longitude,is_default) VALUES
('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','Home','18, 5th Block, Koramangala, Bengaluru 560095',12.9352,77.616,true),
('30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000007','Home','22, 6th Block, Koramangala, Bengaluru 560095',12.9384,77.621,true);

INSERT INTO categories (name,slug,icon,sort_order) VALUES
('Vegetables','vegetables','carrot',1),('Fruits','fruits','apple',2),('Dairy & Eggs','dairy','milk',3),
('Rice & Grains','grains','wheat',4),('Pulses & Dals','pulses','beans',5),('Pantry','pantry','package',6),
('Snacks & Sweets','snacks','cookie',7),('Beverages','beverages','coffee',8),('Home Care','home-care','spray-can',9);
INSERT INTO products (category_id,name,base_unit,mrp_paise,image_path)
SELECT c.id,v.name,v.unit,v.price,v.pic FROM
(VALUES ('vegetables','Fresh Tomatoes','500 g',4200,'tomatoes'),
        ('vegetables','Red Onions','1 kg',6500,'onions'),
        ('dairy','Fresh Toned Milk','500 ml',3400,'milk'),
        ('grains','Basmati Rice','1 kg',17900,'rice'),
        ('fruits','Robusta Bananas','6 pcs',6500,'bananas'),
        ('pulses','Toor Dal','500 g',10500,'dal'),
        ('pantry','Iodised Salt','1 kg',3000,null),
        ('pantry','Cold-Pressed Groundnut Oil','1 L',29500,null),
        ('dairy','Farm Fresh Eggs','6 pcs',6900,null),
        ('grains','Whole Wheat Atta','1 kg',6700,null),
        ('snacks','Banana Chips','150 g',5500,null),
        ('snacks','Peanut Chikki','100 g',4500,null),
        ('beverages','Assam Tea','250 g',14500,null),
        ('home-care','Dishwash Bar','200 g',3500,null),
        ('home-care','Detergent Powder','500 g',6500,null)) v(slug,name,unit,price,pic)
JOIN categories c ON c.slug = v.slug;
INSERT INTO store_products (store_id,product_id,stock_quantity,selling_price_paise)
SELECT s.id,p.id,45,CASE p.image_path WHEN 'tomatoes' THEN 3600 WHEN 'onions' THEN 5400
  WHEN 'milk' THEN 3200 WHEN 'rice' THEN 14900 WHEN 'bananas' THEN 5500 WHEN 'dal' THEN 9200 ELSE p.mrp_paise END
  + CASE WHEN s.slug='sri-balaji' THEN 200 ELSE 0 END
FROM stores s CROSS JOIN products p JOIN categories c ON c.id=p.category_id
WHERE (s.slug='green-basket' AND c.slug IN ('vegetables','fruits','dairy','grains','pulses','pantry'))
   OR (s.slug='sri-balaji' AND c.slug IN ('dairy','grains','pulses','pantry','snacks','beverages','home-care'));

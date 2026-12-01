-- These named staging pilot stores contain sample inventory and support the public storefront preview.
UPDATE public.stores
SET is_active = true, accepting_orders = true
WHERE slug IN ('green-basket','sri-balaji')
  AND locality = 'Koramangala'
  AND name IN ('Green Basket Kirana','Sri Balaji Stores');

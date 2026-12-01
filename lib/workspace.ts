import { scopedRead, type Sql } from "./db";
import { demoMode, paymentMode } from "./config";
import { demoPoint, nearbyStoresQuery, storeHoursSql } from "./delivery-pricing";
import { availableStorefrontItem, readBasketProducts, storefrontFeaturedOrder, storefrontPageLimit, storefrontProductColumns } from "./storefront";
import type { Actor, Address, Audit, BasketSummary, CartStore, Category, Document, Hour, Metrics, Notice, Order, Point, Product, RetailSummary, Staff, Store, Ticket, Workspace } from "./domain";

function emptyWorkspace(actor:Actor | null):Workspace {
  return {
    actor,demo:demoMode(),paymentMode:paymentMode(),stores:[],categories:[],products:[],shopNextCursor:null,basketProducts:[],addresses:[],
    cart:[],baskets:[],orders:[],notices:[],tickets:[],workers:[],tasks:[],documents:[],audits:[],pendingRefunds:[],hours:[],staff:[],
    canEditInventory:false,paymentIncidents:[],
  };
}

async function loadNearbyStorefront(tx:Sql,workspace:Workspace,requestedStore:string | undefined,point:Point) {
  const preview = await tx.one<{
    stores:Workspace["nearbyStores"];
    store_id:string | null;
    categories:Category[];
    products:(Product & { sort_rank:number })[];
  }>(`WITH nearby AS MATERIALIZED (${nearbyStoresQuery}),
    chosen_store AS MATERIALIZED (
      SELECT n.id FROM nearby n
      ORDER BY CASE WHEN $4::text IS NOT NULL AND (n.id::text=$4 OR n.slug=$4) THEN 0 ELSE 1 END,
        n.distance_meters,n.id LIMIT 1
    ),
    product_rows AS (
      SELECT ${storefrontProductColumns},${storefrontFeaturedOrder} AS sort_rank
      FROM store_products sp JOIN products p ON p.id=sp.product_id JOIN categories c ON c.id=p.category_id
      WHERE sp.store_id=(SELECT id FROM chosen_store) AND ${availableStorefrontItem}
      ORDER BY sort_rank,p.name,sp.id LIMIT ${storefrontPageLimit + 1}
    )
    SELECT
      coalesce((SELECT jsonb_agg(to_jsonb(n) ORDER BY n.distance_meters,n.id) FROM nearby n),'[]'::jsonb) AS stores,
      (SELECT id FROM chosen_store) AS store_id,
      coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'slug',c.slug,'icon',c.icon)
        ORDER BY c.sort_order,c.name,c.id)
        FROM categories c WHERE c.archived_at IS NULL AND EXISTS (
          SELECT 1 FROM products p JOIN store_products sp ON sp.product_id=p.id
          WHERE p.category_id=c.id AND p.archived_at IS NULL
            AND sp.store_id=(SELECT id FROM chosen_store) AND sp.archived_at IS NULL AND sp.is_available
        )),'[]'::jsonb) AS categories,
      coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.sort_rank,p.name,p.id) FROM product_rows p),'[]'::jsonb) AS products`,
  [point.lat,point.lon,demoMode(),requestedStore ?? null]);
  if (!preview) throw new Error("The storefront preview could not be loaded.");
  const stores = preview.stores ?? [];
  workspace.nearbyStores = stores;
  workspace.stores = stores;
  workspace.storeId = preview.store_id ?? undefined;
  workspace.categories = preview.categories;
  const rows = preview.products;
  workspace.products = rows.slice(0,storefrontPageLimit).map(({ sort_rank,...product }) => product);
  const last = rows[storefrontPageLimit - 1];
  workspace.shopNextCursor = rows.length > storefrontPageLimit && last
    ? Buffer.from(JSON.stringify([last.sort_rank,last.name,last.id])).toString("base64url") : null;
}

export function readWorkspace(actor: Actor | null, requestedStore?: string, location?:Point, requestedOrder?:string, basket?:string): Promise<Workspace> {
  return scopedRead(actor,async tx => {
    const workspace = emptyWorkspace(actor);
    const role = actor?.role ?? "customer";
    if (actor) {
      workspace.profile = await tx.one<{ full_name:string;email:string | null;phone_number:string | null }>(
        "SELECT full_name,email,phone_number FROM profiles WHERE id=$1",[actor.id]);
    }
    if (role === "customer" && actor) {
      workspace.addresses = await tx.rows<Address>("SELECT id,label,address_line,latitude,longitude,is_default FROM customer_addresses ORDER BY is_default DESC,label,id");
    }
    if (role === "customer" || role === "retailer") {
      if (role === "customer") {
        const address = workspace.addresses[0];
        workspace.isLocationPreview = !location && !address && !demoMode() && process.env.KIRANA_ENVIRONMENT === "staging";
        workspace.shoppingPoint = location ?? (address ? { lat:address.latitude,lon:address.longitude }
          : demoMode() || workspace.isLocationPreview ? demoPoint : undefined);
        workspace.nearbyStores = [];
        if (workspace.shoppingPoint) await loadNearbyStorefront(tx,workspace,requestedStore,workspace.shoppingPoint);
      } else {
        workspace.stores = await tx.rows<Store>(`SELECT s.id,s.name,s.slug,s.locality,s.address_line,s.description,
          s.owner_id,s.phone_number,s.is_active,s.accepting_orders,$1 OR ${storeHoursSql} AS is_open,d.base_delivery_fee_paise AS fee,
          d.min_order_paise AS minimum,d.max_radius_meters AS radius,d.per_km_paise AS per_km,d.handling_fee_paise AS handling_fee
          FROM stores s JOIN store_delivery_settings d ON d.store_id=s.id
          WHERE kirana_store(s.id) ORDER BY s.name,s.id`,[demoMode()]);
      }
      if (role === "retailer") workspace.storeId = (workspace.stores.find(store => store.id === requestedStore || store.slug === requestedStore) ?? workspace.stores[0])?.id;
      if (workspace.storeId && role === "retailer") {
        workspace.categories = await tx.rows<Category>("SELECT id,name,slug,icon FROM categories WHERE archived_at IS NULL ORDER BY sort_order,name");
        workspace.products = await tx.rows<Product>(`SELECT sp.id,sp.store_id,sp.product_id,p.name,p.brand,p.base_unit,c.slug AS category,p.image_path,
          p.mrp_paise,sp.selling_price_paise,sp.stock_quantity-sp.reserved_quantity AS available,sp.updated_at,
          CASE WHEN kirana_store(sp.store_id,'inventory') THEN sp.stock_quantity ELSE null END AS stock_quantity,
          CASE WHEN kirana_store(sp.store_id,'inventory') THEN sp.reserved_quantity ELSE null END AS reserved_quantity,
          CASE WHEN kirana_store(sp.store_id,'inventory') THEN sp.version ELSE null END AS version,sp.is_available
          FROM store_products sp JOIN products p ON p.id=sp.product_id JOIN categories c ON c.id=p.category_id
          WHERE sp.store_id=$1 AND sp.archived_at IS NULL AND sp.is_available AND p.archived_at IS NULL AND c.archived_at IS NULL
          ORDER BY p.name,sp.id LIMIT 80`,[workspace.storeId]);
      }
    }
    if (role === "admin") {
      workspace.managedStores = await tx.rows<Store>(`SELECT s.id,s.name,s.slug,s.locality,s.address_line,s.description,
        s.owner_id,s.phone_number,s.is_active,s.accepting_orders,${storeHoursSql} AS is_open,
        d.base_delivery_fee_paise AS fee,d.min_order_paise AS minimum,d.max_radius_meters AS radius,
        d.per_km_paise AS per_km,d.handling_fee_paise AS handling_fee
        FROM stores s JOIN store_delivery_settings d ON d.store_id=s.id ORDER BY s.name,s.id`);
    }
    if (!actor) return workspace;
    workspace.notices = await tx.rows<Notice>("SELECT id,type,payload,is_read,created_at FROM notifications ORDER BY created_at DESC LIMIT 35");
    if (role === "customer") {
      workspace.baskets = await tx.rows<BasketSummary>(`SELECT s.id,s.name,s.slug,sum(i.quantity)::int AS items
        FROM carts c JOIN stores s ON s.id=c.store_id AND s.is_active JOIN cart_items i ON i.cart_id=c.id
        WHERE c.user_id=$1 GROUP BY s.id,s.name,s.slug ORDER BY s.name,s.id`,[actor.id]);
      const current = workspace.stores.find(store=>store.id===workspace.storeId);
      const defaultBasket = workspace.baskets.find(store=>store.id===workspace.storeId) ?? workspace.baskets[0] ?? current;
      const chosen = basket
        ? await tx.one<CartStore>("SELECT id,name,slug FROM stores WHERE is_active AND (slug=$1 OR id::text=$1) ORDER BY (slug=$1) DESC LIMIT 1",[basket])
        : basket === "" ? defaultBasket : current;
      if (chosen) {
        workspace.cartStore = { id:chosen.id,name:chosen.name,slug:chosen.slug };
        workspace.cart = await tx.rows(`SELECT ci.store_product_id,ci.quantity FROM cart_items ci JOIN carts c ON c.id=ci.cart_id
          WHERE c.user_id=$1 AND c.store_id=$2 ORDER BY ci.id`,[actor.id,chosen.id]);
        workspace.basketProducts = await readBasketProducts(tx,chosen.id,workspace.cart.map(line => line.store_product_id));
      }
      workspace.tickets = await readTickets(tx);
    }
    if (role === "retailer" && workspace.storeId) {
      workspace.canEditInventory = !!(await tx.one<{ allowed:boolean }>("SELECT kirana_store($1,'inventory') AS allowed",[workspace.storeId]))?.allowed;
      const owner = workspace.stores.some(store=>store.id===workspace.storeId && store.owner_id===actor.id);
      workspace.retailSummary = await tx.one<RetailSummary>(`SELECT
        count(*) FILTER (WHERE status='placed') AS new_orders,
        count(*) FILTER (WHERE status IN ('accepted','packed','out_for_delivery')) AS in_fulfillment,
        count(*) FILTER (WHERE status='delivered') AS delivered,
        CASE WHEN $2::boolean THEN coalesce(sum(subtotal_paise) FILTER (WHERE status='delivered'),0)::bigint END AS merchandise_paise
        FROM orders WHERE store_id=$1 AND kirana_store($1,'orders')
        AND (created_at >= now()-interval '30 days' OR status IN ('placed','accepted','packed','out_for_delivery'))`,[workspace.storeId,owner]);
      workspace.workers = await tx.rows(`SELECT p.id,p.full_name FROM profiles p JOIN user_roles ur ON ur.user_id=p.id
        JOIN store_staff ss ON ss.user_id=p.id AND ss.store_id=$1 AND ss.staff_role='delivery'
        WHERE ur.role_name='delivery' ORDER BY p.full_name,p.id`,[workspace.storeId]);
      workspace.hours = await tx.rows<Hour>("SELECT store_id,day_of_week,open_time::text,close_time::text,is_closed FROM store_business_hours WHERE store_id=$1 ORDER BY day_of_week",[workspace.storeId]);
      workspace.staff = await tx.rows<Staff>("SELECT id,store_id,user_id,staff_role,permissions FROM store_staff WHERE store_id=$1 AND staff_role<>'delivery' ORDER BY staff_role",[workspace.storeId]);
    }
    if (role === "delivery") workspace.tasks = await tx.rows("SELECT id,order_id,status FROM delivery_tasks ORDER BY created_at DESC LIMIT 50");
    if (role === "support" || role === "admin") workspace.tickets = await readTickets(tx);
    if (role === "admin") workspace.categories = await tx.rows<Category>("SELECT id,name,slug,icon FROM categories ORDER BY sort_order,name");
    if (role === "admin" || role === "retailer") {
      workspace.documents = await tx.rows<Document>(`SELECT d.id,d.store_id,s.name AS store_name,d.document_type,d.verification_status,d.created_at,d.file_url LIKE 'merchant-%' AS has_file
        FROM store_verification_documents d JOIN stores s ON s.id=d.store_id
        WHERE ($1::uuid IS NULL OR d.store_id=$1) ORDER BY d.created_at DESC LIMIT 75`,[role === "retailer" ? workspace.storeId ?? null : null]);
    }
    if (role === "admin") {
      workspace.audits = await tx.rows<Audit>("SELECT id,action,target_entity,details,created_at FROM admin_audit_logs ORDER BY created_at DESC LIMIT 100");
      workspace.pendingRefunds = await tx.rows(`SELECT r.id,p.order_id,r.amount_paise,r.reason FROM refunds r JOIN payments p ON p.id=r.payment_id
        WHERE r.status='needs_review' ORDER BY r.created_at`);
      workspace.paymentIncidents = await tx.rows(`SELECT i.id,p.order_id,i.kind,i.provider_reference,i.amount_paise,i.created_at
        FROM payment_reconciliation_incidents i JOIN payments p ON p.id=i.payment_id
        WHERE i.acknowledged_at IS NULL ORDER BY i.created_at,i.id LIMIT 50`);
      workspace.metrics = await tx.one<Metrics>(`SELECT
        (SELECT count(*) FROM orders) AS orders,(SELECT count(*) FROM orders WHERE status='delivered') AS delivered,
        (SELECT count(*) FROM orders WHERE status IN ('delivery_failed','rejected')) AS issues,
        (SELECT count(*) FROM payments WHERE status='pending') AS pending_payments,
        (SELECT count(*) FROM support_tickets WHERE status<>'resolved') AS open_tickets,
        (SELECT count(*) FROM outbox WHERE processed_at IS NULL) AS open_outbox,
        (SELECT count(*) FROM admin_audit_logs WHERE action='inventory.adjust') AS stock_corrections,
        (SELECT coalesce(round(avg(extract(epoch FROM (h.created_at-o.created_at))/60)),0)::bigint
         FROM order_status_history h JOIN orders o ON o.id=h.order_id WHERE h.status='delivered') AS average_delivery_minutes`);
    }
    if (role !== "retailer" || workspace.storeId) {
      workspace.orders = await tx.rows<Order>(`SELECT o.id,o.store_id,s.name AS store_name,o.status,o.subtotal_paise,o.delivery_fee_paise,
        o.total_paise,o.delivery_pricing,o.created_at,o.delivery_address_snapshot - 'latitude' - 'longitude' - 'id' - 'user_id' AS delivery_address_snapshot,
        (SELECT CASE WHEN o.status='payment_pending' AND p.status='pending' AND p.authorization_id IS NOT NULL
          THEN 'authorized' ELSE p.status END FROM payments p WHERE p.order_id=o.id) AS payment_status,
        (SELECT d.status FROM delivery_tasks d WHERE d.order_id=o.id) AS task_status,
        (SELECT d.worker_id FROM delivery_tasks d WHERE d.order_id=o.id) AS worker_id,
        (SELECT d.proof_file_path IS NOT NULL FROM delivery_tasks d WHERE d.order_id=o.id) AS has_proof,
        (SELECT d.pickup_verification IS NOT NULL FROM delivery_tasks d WHERE d.order_id=o.id) AS pickup_verified,
        (SELECT r.rating FROM reviews r WHERE r.order_id=o.id) AS rating,
        (SELECT coalesce(jsonb_agg(jsonb_build_object('amount_paise',r.amount_paise,'status',r.status,'reason',r.reason) ORDER BY r.created_at),'[]')
           FROM refunds r JOIN payments p ON p.id=r.payment_id WHERE p.order_id=o.id) AS refunds,
        (SELECT coalesce(jsonb_agg(jsonb_build_object('id',i.id,'store_product_id',i.store_product_id,'product_name_snapshot',i.product_name_snapshot,
          'unit_price_paise',i.unit_price_paise,'quantity',i.quantity,'is_fulfilled',i.is_fulfilled,
          'barcode_snapshot',CASE WHEN kirana_role()='delivery' THEN i.barcode_snapshot ELSE null END) ORDER BY i.id),'[]')
          FROM order_items i WHERE i.order_id=o.id) AS items,
        (SELECT coalesce(jsonb_agg(jsonb_build_object('id',sub.id,'order_item_id',sub.order_item_id,'status',sub.status,
          'reason',sub.reason,'replacement',(SELECT p.name FROM store_products sp JOIN products p ON p.id=sp.product_id WHERE sp.id=sub.replacement_id),
          'unit_price_paise',sub.unit_price_paise) ORDER BY sub.added_at),'[]')
          FROM substitutions sub JOIN order_items i ON i.id=sub.order_item_id WHERE i.order_id=o.id) AS substitutions,
        (SELECT coalesce(jsonb_agg(jsonb_build_object('status',h.status,'note',h.note,'created_at',h.created_at) ORDER BY h.created_at),'[]')
          FROM order_status_history h WHERE h.order_id=o.id) AS history
        FROM orders o LEFT JOIN stores s ON s.id=o.store_id
        WHERE ($1::uuid IS NULL OR o.store_id=$1)
        ORDER BY (o.id=$2::uuid) DESC NULLS LAST,
          ($3::boolean AND o.status IN ('placed','accepted','packed','out_for_delivery')) DESC,
          (o.id=ANY($4::uuid[])) DESC,o.created_at DESC,o.id DESC LIMIT 100`,
      [role === "retailer" ? workspace.storeId : null,requestedOrder ?? null,role === "retailer",
        role === "support" || role === "admin" ? workspace.tickets.filter(ticket=>ticket.status!=="resolved").map(ticket=>ticket.order_id) : []]);
    }
    return workspace;
  });
}

function readTickets(tx: Sql) {
  return tx.rows<Ticket>("SELECT id,order_id,subject,description,status,resolution,created_at FROM support_tickets ORDER BY (status<>'resolved') DESC,created_at DESC,id DESC LIMIT 100");
}

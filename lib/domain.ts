export const roles = ["customer", "retailer", "delivery", "support", "admin"] as const;
export type Role = typeof roles[number];
export type Actor = { id: string; role: Role; name: string };

export const demoPeople: Record<Role, { id: string; name: string; description: string }> = {
  customer: { id: "10000000-0000-4000-8000-000000000001", name: "Ananya Rao", description: "Shop, track orders and get help" },
  retailer: { id: "10000000-0000-4000-8000-000000000002", name: "Meera Shah", description: "Manage stock and fulfill orders" },
  delivery: { id: "10000000-0000-4000-8000-000000000003", name: "Arjun Patil", description: "Pick up and deliver assignments" },
  support: { id: "10000000-0000-4000-8000-000000000004", name: "Priya Iyer", description: "Resolve issues and request refunds" },
  admin: { id: "10000000-0000-4000-8000-000000000005", name: "Dev Sharma", description: "Review merchants and pilot operations" },
};

export const orderLabels: Record<string, string> = {
  payment_pending: "Awaiting payment", placed: "Order placed", accepted: "Accepted", packed: "Packed",
  out_for_delivery: "Out for delivery", delivered: "Delivered", cancelled: "Cancelled", rejected: "Rejected",
  delivery_failed: "Delivery issue", assigned: "Assigned", failed: "Failed", open: "Open", escalated: "Escalated",
  resolved: "Resolved", needs_review: "Needs review", captured: "Paid",
};
export function money(paise: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency", currency: "INR", minimumFractionDigits: paise % 100 ? 2 : 0,
  }).format(paise / 100);
}

export type Point = { lat:number; lon:number };
export type DeliveryPricing = { distance_meters:number; base_fee:number; distance_fee:number; handling_fee:number; fee:number };
export type Store = {
  id: string; name: string; slug: string; locality: string; address_line: string; description: string; phone_number?: string;
  is_open: boolean; fee: number; minimum: number; radius: number; owner_id?: string; per_km?:number; handling_fee?:number;
  is_active?:boolean; accepting_orders?:boolean;
};
export type NearbyStore = Store & Point & DeliveryPricing;
export type CartStore = Pick<Store,"id"|"name"|"slug">;
export type BasketSummary = CartStore & { items:number };
export type ReorderResult = {
  storeSlug:string;
  added:number;
  missed:{ name:string; quantity:number }[];
};
export type Category = { id: string; name: string; slug: string; icon: string };
export type Product = {
  id: string; store_id: string; product_id: string; name: string; base_unit: string; category: string;
  image_path: string | null; brand?: string | null; mrp_paise: number | null; selling_price_paise: number; available: number;
  image_id?:string | null; description?:string | null; manufacturer?:string | null; country_of_origin?:string | null;
  image_ids?:string[];
  stock_quantity?: number; reserved_quantity?: number; version?: number; is_available?: boolean; updated_at: string;
};
export type Address = { id: string; label: string; address_line: string; latitude: number; longitude: number; is_default: boolean };
export type OrderItem = { id: string; store_product_id: string; product_name_snapshot: string; unit_price_paise: number; quantity: number; is_fulfilled: boolean; barcode_snapshot?:string | null };
export type Substitution = { id: string; order_item_id: string; status: string; reason: string; replacement: string | null; unit_price_paise: number | null };
export type Order = {
  id: string; store_id: string; store_name?: string; status: string; subtotal_paise: number; delivery_fee_paise: number;
  total_paise: number; delivery_pricing?:DeliveryPricing | null; created_at: string;
  delivery_address_snapshot: { label: string; address_line: string; phone_number?:string | null; email?:string | null };
  items: OrderItem[]; substitutions: Substitution[]; history: { status: string; created_at: string; note?: string }[];
  payment_status?: string; task_status?: string; has_proof?: boolean; pickup_verified?:boolean; worker_id?: string; rating?: number;
  refunds?: { amount_paise: number; status: string; reason: string }[];
};
export type Ticket = { id: string; order_id: string; subject: string; description: string; status: string; resolution: string | null; created_at: string };
export type Notice = { id: string; type: string; payload: { title: string; orderId?: string }; is_read: boolean; created_at: string };
export type Document = { id: string; store_id: string; store_name: string; document_type: string; verification_status: string; created_at: string; has_file: boolean };
export type Audit = { id: string; action: string; target_entity: string; details: unknown; created_at: string };
export type Metrics = { orders: number; delivered: number; issues: number; pending_payments: number; open_tickets: number; open_outbox: number; stock_corrections: number; average_delivery_minutes: number };
export type RetailSummary = { new_orders:number; in_fulfillment:number; delivered:number; merchandise_paise:number | null };
export type Staff = { id: string; store_id: string; user_id: string; staff_role: string; permissions: { orders?: boolean; inventory?: boolean } };
export type Hour = { store_id: string; day_of_week: number; open_time: string | null; close_time: string | null; is_closed: boolean };
export type PaymentIncident = {
  id:string; order_id:string; kind:"duplicate_capture" | "provider_refund_unlinked" | "provider_refund_failed";
  provider_reference:string; amount_paise:number; created_at:string;
};
export type Workspace = {
  actor: Actor | null; demo: boolean; paymentMode: "demo" | "razorpay" | "disabled";
  profile?: { full_name:string; email:string | null; phone_number:string | null };
  isLocationPreview?:boolean;
  stores: Store[]; storeId?: string; nearbyStores?:NearbyStore[]; shoppingPoint?:Point; categories: Category[]; products: Product[];
  managedStores?:Store[];
  shopNextCursor: string | null; basketProducts: Product[]; addresses: Address[]; cart: { store_product_id: string; quantity: number }[]; orders: Order[];
  baskets:BasketSummary[]; cartStore?:CartStore; retailSummary?:RetailSummary;
  notices: Notice[]; tickets: Ticket[]; workers: { id: string; full_name: string }[];
  tasks: { id: string; order_id: string; status: string }[]; documents: Document[];
  audits: Audit[]; metrics?: Metrics; pendingRefunds: { id: string; order_id: string; amount_paise: number; reason: string }[];
  hours: Hour[]; staff: Staff[]; canEditInventory: boolean; paymentIncidents: PaymentIncident[];
};

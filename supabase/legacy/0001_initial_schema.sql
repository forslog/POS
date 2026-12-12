-- ARCHIVED LEGACY SCHEMA — DO NOT APPLY TO THE CONNECTED POS PROJECT.
-- This Firebase-UID schema is superseded by the 7 timestamped migrations already
-- deployed in Supabase project mevzxtxsctuxmogywwyw. It is retained for historical
-- comparison only. The current remote schema has 62 public tables, 198 RLS
-- policies and 5 Storage buckets. Recover the canonical migration baseline with
-- Supabase CLI db pull before adding new migrations.

-- Migration initiale PostgreSQL / Supabase — POS Multi-Postes, E-Commerce, COD, Retours & Immutabilité
-- Respecte : isolation par organization_id, UID Firebase en text (claim sub), montants entiers (centimes DZD),
-- stock par dépôt via journal append-only, ventes finalisées immuables par triggers, Outbox durable.

create extension if not exists "pgcrypto";

-- 1. ORGANISATIONS, MAGASINS, CAISSES & MEMBRES
create table if not exists organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  currency text not null default 'DZD',
  country_code text not null default 'DZ',
  created_at timestamptz not null default now()
);

create table if not exists stores (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete restrict,
  name text not null,
  wilaya text not null,
  commune text not null,
  phone text not null,
  click_and_collect_enabled boolean not null default true,
  timezone text not null default 'Africa/Algiers',
  created_at timestamptz not null default now(),
  unique (organization_id, id)
);

create table if not exists warehouses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete restrict,
  store_id uuid not null,
  name text not null,
  foreign key (organization_id, store_id) references stores(organization_id, id) on delete restrict
);

create table if not exists organization_members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete restrict,
  firebase_uid text not null, -- Claim `sub` Firebase Auth (jamais supposé UUID)
  display_name text not null,
  role text not null check (role in ('owner', 'admin', 'manager', 'cashier', 'courier')),
  max_discount_bps integer not null default 0 check (max_discount_bps between 0 and 10000),
  max_refund_minor bigint not null default 0 check (max_refund_minor >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, firebase_uid)
);

-- 2. CATALOGUE & STOCK APPEND-ONLY
create table if not exists products (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete restrict,
  sku text not null,
  barcode text,
  name text not null,
  category text not null,
  unit_price_minor bigint not null check (unit_price_minor >= 0),
  cost_price_minor bigint not null default 0 check (cost_price_minor >= 0),
  tax_bps integer not null default 1900 check (tax_bps between 0 and 10000),
  allow_offline_sale boolean not null default true,
  is_public boolean not null default true,
  version integer not null default 1,
  deleted_at timestamptz,
  unique (organization_id, sku)
);

create table if not exists stock_movements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete restrict,
  warehouse_id uuid not null references warehouses(id) on delete restrict,
  product_id uuid not null references products(id) on delete restrict,
  delta numeric(12, 3) not null,
  reason text not null check (reason in ('purchase_receipt', 'pos_sale', 'web_reservation', 'web_release', 'return_restock', 'adjustment', 'transfer')),
  reference_type text not null,
  reference_id uuid not null,
  actor_uid text not null,
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  unique (organization_id, idempotency_key)
);

-- 3. VENTES POS IMMUABLES
create table if not exists sales (
  id uuid primary key,
  organization_id uuid not null references organizations(id) on delete restrict,
  store_id uuid not null,
  register_id text not null,
  session_id uuid not null,
  cashier_uid text not null,
  customer_id uuid,
  currency text not null default 'DZD',
  subtotal_minor bigint not null check (subtotal_minor >= 0),
  discount_minor bigint not null default 0 check (discount_minor >= 0),
  tax_minor bigint not null default 0 check (tax_minor >= 0),
  total_minor bigint not null check (total_minor >= 0),
  status text not null check (status in ('completed')),
  idempotency_key text not null,
  finalized_at timestamptz not null default now(),
  unique (organization_id, idempotency_key),
  foreign key (organization_id, store_id) references stores(organization_id, id) on delete restrict
);

create table if not exists sale_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete restrict,
  sale_id uuid not null references sales(id) on delete restrict,
  product_id uuid not null references products(id) on delete restrict,
  snapshot_name text not null,
  snapshot_sku text not null,
  unit_price_minor bigint not null check (unit_price_minor >= 0),
  quantity numeric(12, 3) not null check (quantity > 0),
  line_total_minor bigint not null check (line_total_minor >= 0)
);

-- INVARIANT ABSOLU : Interdire UPDATE / DELETE sur les ventes finalisées et leurs lignes
create or replace function prevent_finalized_sale_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Finalized sales are strictly immutable. Create a separate return or credit note instead.';
end;
$$;

drop trigger if exists trg_sales_immutable on sales;
create trigger trg_sales_immutable
  before update or delete on sales
  for each row execute function prevent_finalized_sale_mutation();

drop trigger if exists trg_sale_lines_immutable on sale_lines;
create trigger trg_sale_lines_immutable
  before update or delete on sale_lines
  for each row execute function prevent_finalized_sale_mutation();

-- 4. COMMANDES E-COMMERCE, LIVRAISONS & COD
create table if not exists delivery_zones (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete restrict,
  store_id uuid not null,
  wilaya text not null,
  commune text,
  fee_minor bigint not null check (fee_minor >= 0),
  free_threshold_minor bigint,
  min_order_minor bigint not null default 0,
  estimated_delay_label text,
  is_active boolean not null default true
);

create table if not exists web_orders (
  id uuid primary key,
  organization_id uuid not null references organizations(id) on delete restrict,
  store_id uuid not null,
  order_number text not null,
  tracking_token_hash text not null,
  customer_uid text,
  customer_name text not null,
  customer_phone text not null,
  wilaya text not null,
  commune text not null,
  address_line text not null,
  fulfillment_mode text not null check (fulfillment_mode in ('home_delivery', 'click_and_collect')),
  order_status text not null check (order_status in ('draft', 'placed', 'accepted', 'preparing', 'ready_for_dispatch', 'completed', 'cancelled', 'rejected')),
  delivery_status text not null check (delivery_status in ('not_scheduled', 'scheduled', 'assigned', 'picked_up', 'in_transit', 'out_for_delivery', 'delivered', 'delivery_failed', 'returned_to_store', 'return_in_progress')),
  payment_status text not null check (payment_status in ('pending_collection', 'partially_collected', 'collected', 'collection_failed', 'refunded', 'cancelled')),
  assigned_courier_uid text,
  subtotal_minor bigint not null check (subtotal_minor >= 0),
  delivery_fee_minor bigint not null check (delivery_fee_minor >= 0),
  total_minor bigint not null check (total_minor >= 0),
  currency text not null default 'DZD',
  created_at timestamptz not null default now(),
  unique (organization_id, order_number),
  unique (tracking_token_hash)
);

create table if not exists cod_collections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete restrict,
  order_id uuid not null references web_orders(id) on delete restrict,
  courier_uid text not null,
  amount_minor bigint not null check (amount_minor > 0),
  idempotency_key text not null,
  collected_at timestamptz not null default now(),
  unique (organization_id, idempotency_key)
);

-- 5. RETOURS & REMBOURSEMENTS COMPENSATOIRES
create table if not exists returns (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete restrict,
  source_type text not null check (source_type in ('pos_sale', 'web_order')),
  source_id uuid not null,
  status text not null check (status in ('requested', 'under_review', 'approved', 'rejected', 'awaiting_item', 'received', 'inspected', 'refund_pending', 'refunded', 'restocked', 'closed', 'cancelled')),
  reason text not null,
  refund_amount_minor bigint not null check (refund_amount_minor >= 0),
  created_by text not null,
  approved_by text,
  created_at timestamptz not null default now()
);

-- 6. OUTBOX DURABLE & JOURNAL D'AUDIT
create table if not exists cloud_outbox (
  event_id uuid primary key,
  organization_id uuid not null references organizations(id) on delete restrict,
  store_id uuid,
  device_id text not null,
  actor_uid text not null,
  entity_type text not null,
  entity_id uuid not null,
  operation text not null,
  payload_version integer not null default 1,
  payload jsonb not null,
  payload_hash text not null,
  status text not null default 'pending' check (status in ('pending', 'in_flight', 'acked', 'conflict', 'dead_letter')),
  attempt_count integer not null default 0,
  last_error text,
  created_at timestamptz not null default now()
);

-- 7. POLITIQUES RLS (Firebase JWT sub + claim role = 'authenticated')
alter table organizations enable row level security;
alter table stores enable row level security;
alter table organization_members enable row level security;
alter table products enable row level security;
alter table sales enable row level security;
alter table web_orders enable row level security;
alter table returns enable row level security;

create policy "org_member_isolation_products" on products
  for select using (
    is_public = true
    or exists (
      select 1 from organization_members m
      where m.organization_id = products.organization_id
        and m.firebase_uid = (auth.jwt() ->> 'sub')
        and m.is_active = true
    )
  );

create policy "org_member_isolation_sales" on sales
  for select using (
    exists (
      select 1 from organization_members m
      where m.organization_id = sales.organization_id
        and m.firebase_uid = (auth.jwt() ->> 'sub')
        and m.is_active = true
    )
  );

create policy "customer_or_staff_web_orders" on web_orders
  for select using (
    customer_uid = (auth.jwt() ->> 'sub')
    or exists (
      select 1 from organization_members m
      where m.organization_id = web_orders.organization_id
        and m.firebase_uid = (auth.jwt() ->> 'sub')
        and m.is_active = true
        and (m.role <> 'courier' or web_orders.assigned_courier_uid = m.firebase_uid)
    )
  );

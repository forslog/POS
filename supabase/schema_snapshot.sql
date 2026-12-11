-- Reproducible schema snapshot for POS Plomberie Supabase project.

-- Generated from the live PostgreSQL catalog on 2026-12-11; no business rows are included.

-- Apply only to a fresh Supabase project. This file is a schema snapshot, not a migration to replay on the provisioned project.

begin;

create extension if not exists pgcrypto;

create schema if not exists private;

revoke all on schema private from public;

grant usage on schema private to authenticated;

create table public."audit_logs" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "store_id" uuid,
  "actor_uid" text not null,
  "action" text not null,
  "entity_type" text not null,
  "entity_id" uuid,
  "before_data" jsonb,
  "after_data" jsonb,
  "ip_address" inet,
  "device_id" uuid
);

create table public."brands" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "name" text not null,
  "slug" text not null
);

create table public."cart_lines" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "cart_id" uuid not null,
  "product_id" uuid not null,
  "variant_id" uuid,
  "quantity" numeric(18,4) not null,
  "unit_price_minor" bigint not null
);

create table public."carts" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "customer_id" uuid,
  "session_key" text,
  "status" text default 'active'::text not null,
  "currency" character(3) default 'DZD'::bpchar not null,
  "expires_at" timestamp with time zone
);

create table public."cash_movements" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "register_session_id" uuid not null,
  "movement_type" text not null,
  "amount_minor" bigint not null,
  "currency" character(3) default 'DZD'::bpchar not null,
  "reason" text not null,
  "reference_type" text,
  "reference_id" uuid,
  "actor_uid" text not null
);

create table public."categories" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "parent_id" uuid,
  "name" text not null,
  "slug" text not null,
  "description" text,
  "sort_order" integer default 0 not null,
  "is_active" boolean default true not null,
  "deleted_at" timestamp with time zone
);

create table public."cloud_outbox" (
  "event_id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "store_id" uuid,
  "device_id" uuid,
  "actor_uid" text,
  "entity_type" text not null,
  "entity_id" uuid not null,
  "operation" text not null,
  "payload_version" integer default 1 not null,
  "payload" jsonb not null,
  "payload_hash" text not null,
  "aggregate_version" bigint default 1 not null,
  "status" text default 'pending'::text not null,
  "attempt_count" integer default 0 not null,
  "next_retry_at" timestamp with time zone default now() not null,
  "last_error" text,
  "created_at" timestamp with time zone default now() not null,
  "acked_at" timestamp with time zone
);

create table public."cod_collections" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "order_id" uuid not null,
  "courier_uid" text not null,
  "amount_minor" bigint not null,
  "idempotency_key" text not null,
  "collected_at" timestamp with time zone default now() not null
);

create table public."coupons" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "code" text not null,
  "discount_type" text not null,
  "discount_value" numeric(18,4) not null,
  "starts_at" timestamp with time zone,
  "ends_at" timestamp with time zone,
  "usage_limit" bigint,
  "usage_count" bigint default 0 not null,
  "is_active" boolean default true not null
);

create table public."customer_addresses" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "customer_id" uuid not null,
  "label" text,
  "recipient_name" text not null,
  "phone" text,
  "address_line1" text not null,
  "address_line2" text,
  "city" text,
  "region" text,
  "postal_code" text,
  "country_code" character(2) default 'DZ'::bpchar not null,
  "is_default" boolean default false not null
);

create table public."customers" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "firebase_uid" text,
  "customer_code" text,
  "full_name" text not null,
  "email" text,
  "phone" text,
  "notes" text,
  "metadata" jsonb default '{}'::jsonb not null,
  "is_active" boolean default true not null
);

create table public."delivery_zones" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "name" text not null,
  "country_code" character(2) default 'DZ'::bpchar not null,
  "regions" text[] default '{}'::text[] not null,
  "price_minor" bigint default 0 not null,
  "is_active" boolean default true not null
);

create table public."devices" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "store_id" uuid,
  "register_id" uuid,
  "device_uid" text not null,
  "name" text not null,
  "platform" text not null,
  "status" text default 'pending'::text not null,
  "last_seen_at" timestamp with time zone,
  "metadata" jsonb default '{}'::jsonb not null
);

create table public."discounts_applied" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "sale_id" uuid not null,
  "sale_line_id" uuid,
  "promotion_id" uuid,
  "discount_type" text not null,
  "amount_minor" bigint not null,
  "reason" text,
  "approved_by" text
);

create table public."entitlements" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "entitlement_key" text not null,
  "enabled" boolean default true not null,
  "quantity_limit" bigint,
  "metadata" jsonb default '{}'::jsonb not null
);

create table public."expenses" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "store_id" uuid,
  "register_session_id" uuid,
  "expense_number" text not null,
  "category" text not null,
  "description" text not null,
  "amount_minor" bigint not null,
  "currency" character(3) default 'DZD'::bpchar not null,
  "paid_by" text not null,
  "receipt_media_id" uuid,
  "occurred_at" timestamp with time zone default now() not null,
  "created_at" timestamp with time zone default now() not null
);

create table public."goods_receipts" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "purchase_order_id" uuid not null,
  "warehouse_id" uuid not null,
  "receipt_number" text not null,
  "status" text default 'posted'::text not null,
  "received_by" text not null,
  "received_at" timestamp with time zone default now() not null
);

create table public."media_assets" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "entity_type" text not null,
  "entity_id" uuid not null,
  "bucket_id" text not null,
  "object_path" text not null,
  "mime_type" text not null,
  "size_bytes" bigint not null,
  "width" integer,
  "height" integer,
  "sha256" text not null,
  "created_by" text not null,
  "sync_status" text default 'pending'::text not null
);

create table public."member_store_scopes" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "member_id" uuid not null,
  "store_id" uuid not null
);

create table public."mutation_receipts" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "idempotency_key" text not null,
  "payload_hash" text not null,
  "entity_type" text not null,
  "entity_id" uuid,
  "result" jsonb default '{}'::jsonb not null
);

create table public."order_status_history" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "order_id" uuid not null,
  "from_status" text,
  "to_status" text not null,
  "note" text,
  "changed_by" text
);

create table public."organization_members" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "firebase_uid" text not null,
  "email" text,
  "display_name" text,
  "role" text not null,
  "status" text default 'active'::text not null,
  "invited_by" text,
  "joined_at" timestamp with time zone,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "is_active" boolean default true not null,
  "max_discount_bps" integer default 0 not null,
  "max_refund_minor" bigint default 0 not null
);

create table public."organizations" (
  "id" uuid default gen_random_uuid() not null,
  "name" text not null,
  "slug" text not null,
  "status" text default 'active'::text not null,
  "owner_uid" text not null,
  "default_currency" character(3) default 'DZD'::bpchar not null,
  "timezone" text default 'Africa/Algiers'::text not null,
  "settings" jsonb default '{}'::jsonb not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "deleted_at" timestamp with time zone,
  "currency" character(3) default 'DZD'::bpchar not null,
  "country_code" character(2) default 'DZ'::bpchar not null
);

create table public."payments" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "sale_id" uuid not null,
  "payment_method" text not null,
  "status" text default 'captured'::text not null,
  "currency" character(3) default 'DZD'::bpchar not null,
  "amount_minor" bigint not null,
  "provider" text,
  "provider_reference" text,
  "idempotency_key" text not null,
  "received_by" text not null,
  "paid_at" timestamp with time zone default now() not null
);

create table public."permissions" (
  "permission_key" text not null,
  "module" text not null,
  "description" text not null
);

create table public."product_barcodes" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "product_id" uuid,
  "variant_id" uuid,
  "barcode" text not null,
  "barcode_type" text default 'EAN13'::text not null
);

create table public."product_images" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "product_id" uuid not null,
  "media_id" uuid,
  "is_primary" boolean default false not null,
  "sort_order" integer default 0 not null
);

create table public."product_prices" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "product_id" uuid,
  "variant_id" uuid,
  "store_id" uuid,
  "currency" character(3) default 'DZD'::bpchar not null,
  "price_minor" bigint not null,
  "compare_at_minor" bigint,
  "cost_minor" bigint,
  "valid_from" timestamp with time zone default now() not null,
  "valid_until" timestamp with time zone
);

create table public."product_variants" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "product_id" uuid not null,
  "sku" text not null,
  "name" text not null,
  "attributes" jsonb default '{}'::jsonb not null,
  "unit" text default 'unit'::text not null,
  "is_active" boolean default true not null,
  "version" bigint default 1 not null
);

create table public."products" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "category_id" uuid,
  "brand_id" uuid,
  "sku" text not null,
  "name" text not null,
  "description" text,
  "product_type" text default 'standard'::text not null,
  "unit" text default 'unit'::text not null,
  "track_stock" boolean default true not null,
  "allow_negative_stock" boolean default false not null,
  "is_active" boolean default true not null,
  "metadata" jsonb default '{}'::jsonb not null,
  "version" bigint default 1 not null,
  "deleted_at" timestamp with time zone,
  "barcode" text,
  "category" text,
  "unit_price_minor" bigint default 0 not null,
  "cost_price_minor" bigint default 0 not null,
  "tax_bps" integer default 1900 not null,
  "allow_offline_sale" boolean default true not null,
  "is_public" boolean default true not null
);

create table public."promotions" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "name" text not null,
  "promotion_type" text not null,
  "value_minor" bigint,
  "percentage" numeric(7,4),
  "starts_at" timestamp with time zone,
  "ends_at" timestamp with time zone,
  "is_active" boolean default true not null,
  "conditions" jsonb default '{}'::jsonb not null
);

create table public."purchase_order_lines" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "purchase_order_id" uuid not null,
  "product_id" uuid not null,
  "variant_id" uuid,
  "description_snapshot" text not null,
  "sku_snapshot" text,
  "quantity_ordered" numeric(18,4) not null,
  "quantity_received" numeric(18,4) default 0 not null,
  "unit_cost_minor" bigint not null,
  "tax_rate" numeric(7,4) default 0 not null
);

create table public."purchase_orders" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "store_id" uuid,
  "warehouse_id" uuid,
  "supplier_id" uuid not null,
  "order_number" text not null,
  "status" text default 'draft'::text not null,
  "currency" character(3) default 'DZD'::bpchar not null,
  "subtotal_minor" bigint default 0 not null,
  "tax_minor" bigint default 0 not null,
  "total_minor" bigint default 0 not null,
  "ordered_at" timestamp with time zone,
  "expected_at" timestamp with time zone,
  "created_by" text not null
);

create table public."receipts" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "sale_id" uuid not null,
  "receipt_number" text not null,
  "bucket_id" text default 'receipts'::text not null,
  "object_path" text,
  "mime_type" text,
  "sha256" text,
  "issued_at" timestamp with time zone default now() not null
);

create table public."refund_lines" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "refund_id" uuid not null,
  "sale_line_id" uuid not null,
  "quantity" numeric(18,4) not null,
  "amount_minor" bigint not null
);

create table public."refunds" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "sale_id" uuid not null,
  "refund_number" text not null,
  "status" text default 'posted'::text not null,
  "currency" character(3) default 'DZD'::bpchar not null,
  "total_minor" bigint not null,
  "reason" text,
  "created_by" text not null
);

create table public."register_sessions" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "store_id" uuid not null,
  "register_id" uuid not null,
  "device_id" uuid,
  "opened_by" text not null,
  "closed_by" text,
  "status" text default 'open'::text not null,
  "currency" character(3) default 'DZD'::bpchar not null,
  "opening_cash_minor" bigint default 0 not null,
  "closing_cash_minor" bigint,
  "expected_cash_minor" bigint,
  "opened_at" timestamp with time zone default now() not null,
  "closed_at" timestamp with time zone
);

create table public."registers" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "store_id" uuid not null,
  "code" text not null,
  "name" text not null,
  "status" text default 'active'::text not null,
  "settings" jsonb default '{}'::jsonb not null
);

create table public."returns" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "source_type" text not null,
  "source_id" uuid not null,
  "status" text not null,
  "reason" text not null,
  "refund_amount_minor" bigint default 0 not null,
  "created_by" text not null,
  "approved_by" text,
  "created_at" timestamp with time zone default now() not null
);

create table public."role_permissions" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "role_id" uuid not null,
  "permission_key" text not null,
  "allowed" boolean default true not null
);

create table public."roles" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "role_key" text not null,
  "name" text not null,
  "description" text,
  "is_system" boolean default false not null
);

create table public."sale_lines" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "sale_id" uuid not null,
  "product_id" uuid,
  "variant_id" uuid,
  "sku_snapshot" text,
  "name_snapshot" text not null,
  "tax_rate_snapshot" numeric(7,4) default 0 not null,
  "quantity" numeric(18,4) not null,
  "unit_price_minor" bigint not null,
  "discount_minor" bigint default 0 not null,
  "tax_minor" bigint default 0 not null,
  "line_total_minor" bigint not null,
  "metadata" jsonb default '{}'::jsonb not null
);

create table public."sales" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "store_id" uuid not null,
  "register_id" uuid,
  "register_session_id" uuid,
  "customer_id" uuid,
  "sale_number" text not null,
  "status" text default 'draft'::text not null,
  "channel" text default 'pos'::text not null,
  "currency" character(3) default 'DZD'::bpchar not null,
  "subtotal_minor" bigint default 0 not null,
  "discount_minor" bigint default 0 not null,
  "tax_minor" bigint default 0 not null,
  "total_minor" bigint default 0 not null,
  "customer_snapshot" jsonb default '{}'::jsonb not null,
  "notes" text,
  "idempotency_key" text not null,
  "created_by" text not null,
  "finalized_at" timestamp with time zone
);

create table public."schema_versions" (
  "version" text not null,
  "description" text,
  "applied_at" timestamp with time zone default now() not null,
  "checksum" text
);

create table public."shipping_methods" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "name" text not null,
  "code" text not null,
  "price_minor" bigint default 0 not null,
  "currency" character(3) default 'DZD'::bpchar not null,
  "is_active" boolean default true not null,
  "settings" jsonb default '{}'::jsonb not null
);

create table public."stock_balances" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "warehouse_id" uuid not null,
  "product_id" uuid not null,
  "variant_id" uuid,
  "quantity_on_hand" numeric(18,4) default 0 not null,
  "quantity_reserved" numeric(18,4) default 0 not null,
  "quantity_available" numeric(18,4) generated always as ((quantity_on_hand - quantity_reserved)) stored
);

create table public."stock_count_lines" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "stock_count_id" uuid not null,
  "product_id" uuid not null,
  "variant_id" uuid,
  "expected_quantity" numeric(18,4) not null,
  "counted_quantity" numeric(18,4),
  "counted_by" text,
  "counted_at" timestamp with time zone
);

create table public."stock_counts" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "warehouse_id" uuid not null,
  "count_number" text not null,
  "status" text default 'draft'::text not null,
  "started_by" text not null,
  "completed_by" text,
  "started_at" timestamp with time zone default now() not null,
  "completed_at" timestamp with time zone
);

create table public."stock_movements" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "warehouse_id" uuid not null,
  "product_id" uuid not null,
  "variant_id" uuid,
  "movement_type" text not null,
  "quantity_delta" numeric(18,4) not null,
  "unit_cost_minor" bigint,
  "currency" character(3) default 'DZD'::bpchar not null,
  "source_type" text,
  "source_id" uuid,
  "idempotency_key" text not null,
  "actor_uid" text not null,
  "occurred_at" timestamp with time zone default now() not null
);

create table public."stock_reservations" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "warehouse_id" uuid not null,
  "product_id" uuid not null,
  "variant_id" uuid,
  "source_type" text not null,
  "source_id" uuid not null,
  "quantity" numeric(18,4) not null,
  "status" text default 'active'::text not null,
  "expires_at" timestamp with time zone
);

create table public."stock_transfers" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "from_warehouse_id" uuid not null,
  "to_warehouse_id" uuid not null,
  "transfer_number" text not null,
  "status" text default 'draft'::text not null,
  "created_by" text not null,
  "shipped_at" timestamp with time zone,
  "received_at" timestamp with time zone
);

create table public."stores" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "code" text not null,
  "name" text not null,
  "phone" text,
  "email" text,
  "address" jsonb default '{}'::jsonb not null,
  "currency" character(3) default 'DZD'::bpchar not null,
  "timezone" text default 'Africa/Algiers'::text not null,
  "status" text default 'active'::text not null,
  "deleted_at" timestamp with time zone
);

create table public."subscriptions" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "plan_code" text default 'free'::text not null,
  "status" text default 'trial'::text not null,
  "starts_at" timestamp with time zone,
  "ends_at" timestamp with time zone,
  "provider" text,
  "provider_subscription_id" text
);

create table public."suppliers" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "name" text not null,
  "code" text,
  "email" text,
  "phone" text,
  "tax_number" text,
  "address" jsonb default '{}'::jsonb not null,
  "notes" text,
  "is_active" boolean default true not null
);

create table public."sync_conflicts" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "entity_type" text not null,
  "entity_id" uuid not null,
  "local_version" jsonb not null,
  "remote_version" jsonb not null,
  "device_id" uuid,
  "actor_uid" text,
  "status" text default 'open'::text not null,
  "resolution" jsonb,
  "resolved_by" text,
  "resolved_at" timestamp with time zone
);

create table public."sync_cursors" (
  "organization_id" uuid not null,
  "consumer_id" text not null,
  "cursor_value" text not null,
  "updated_at" timestamp with time zone default now() not null
);

create table public."sync_devices" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "device_id" uuid not null,
  "last_ack_sequence" bigint default 0 not null,
  "last_seen_at" timestamp with time zone,
  "status" text default 'active'::text not null
);

create table public."tax_rates" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "name" text not null,
  "rate" numeric(7,4) not null,
  "is_inclusive" boolean default false not null,
  "is_default" boolean default false not null,
  "is_active" boolean default true not null
);

create table public."usage_counters" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "counter_key" text not null,
  "period_start" date not null,
  "quantity" bigint default 0 not null
);

create table public."warehouses" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "store_id" uuid,
  "code" text not null,
  "name" text not null,
  "address" jsonb default '{}'::jsonb not null,
  "is_default" boolean default false not null,
  "status" text default 'active'::text not null
);

create table public."web_order_lines" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "order_id" uuid not null,
  "product_id" uuid,
  "variant_id" uuid,
  "sku_snapshot" text,
  "name_snapshot" text not null,
  "quantity" numeric(18,4) not null,
  "unit_price_minor" bigint not null,
  "tax_minor" bigint default 0 not null,
  "line_total_minor" bigint not null
);

create table public."web_orders" (
  "id" uuid default gen_random_uuid() not null,
  "organization_id" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "store_id" uuid,
  "customer_id" uuid,
  "address_id" uuid,
  "order_number" text not null,
  "status" text default 'pending'::text not null,
  "currency" character(3) default 'DZD'::bpchar not null,
  "subtotal_minor" bigint default 0 not null,
  "shipping_minor" bigint default 0 not null,
  "discount_minor" bigint default 0 not null,
  "tax_minor" bigint default 0 not null,
  "total_minor" bigint default 0 not null,
  "customer_snapshot" jsonb default '{}'::jsonb not null,
  "shipping_snapshot" jsonb default '{}'::jsonb not null,
  "idempotency_key" text not null,
  "customer_uid" text,
  "assigned_courier_uid" text,
  "tracking_token_hash" text,
  "fulfillment_mode" text,
  "delivery_status" text default 'not_scheduled'::text not null,
  "payment_status" text default 'pending_collection'::text not null,
  "address_snapshot" jsonb default '{}'::jsonb not null,
  "delivery_fee_minor" bigint default 0 not null
);

alter table public."audit_logs" add constraint "audit_logs_device_fk" FOREIGN KEY (organization_id, device_id) REFERENCES devices(organization_id, id);

alter table public."audit_logs" add constraint "audit_logs_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."audit_logs" add constraint "audit_logs_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."audit_logs" add constraint "audit_logs_pkey" PRIMARY KEY (id);

alter table public."audit_logs" add constraint "audit_logs_store_fk" FOREIGN KEY (organization_id, store_id) REFERENCES stores(organization_id, id);

alter table public."brands" add constraint "brands_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."brands" add constraint "brands_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."brands" add constraint "brands_organization_id_slug_key" UNIQUE (organization_id, slug);

alter table public."brands" add constraint "brands_pkey" PRIMARY KEY (id);

alter table public."cart_lines" add constraint "cart_lines_cart_fk" FOREIGN KEY (organization_id, cart_id) REFERENCES carts(organization_id, id);

alter table public."cart_lines" add constraint "cart_lines_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."cart_lines" add constraint "cart_lines_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."cart_lines" add constraint "cart_lines_pkey" PRIMARY KEY (id);

alter table public."cart_lines" add constraint "cart_lines_product_fk" FOREIGN KEY (organization_id, product_id) REFERENCES products(organization_id, id);

alter table public."cart_lines" add constraint "cart_lines_variant_fk" FOREIGN KEY (organization_id, variant_id) REFERENCES product_variants(organization_id, id);

alter table public."carts" add constraint "carts_customer_fk" FOREIGN KEY (organization_id, customer_id) REFERENCES customers(organization_id, id);

alter table public."carts" add constraint "carts_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."carts" add constraint "carts_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."carts" add constraint "carts_pkey" PRIMARY KEY (id);

alter table public."cash_movements" add constraint "cash_movements_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."cash_movements" add constraint "cash_movements_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."cash_movements" add constraint "cash_movements_pkey" PRIMARY KEY (id);

alter table public."cash_movements" add constraint "cash_movements_session_fk" FOREIGN KEY (organization_id, register_session_id) REFERENCES register_sessions(organization_id, id);

alter table public."categories" add constraint "categories_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."categories" add constraint "categories_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."categories" add constraint "categories_organization_id_slug_key" UNIQUE (organization_id, slug);

alter table public."categories" add constraint "categories_parent_fk" FOREIGN KEY (organization_id, parent_id) REFERENCES categories(organization_id, id);

alter table public."categories" add constraint "categories_pkey" PRIMARY KEY (id);

alter table public."cloud_outbox" add constraint "cloud_outbox_device_fk" FOREIGN KEY (organization_id, device_id) REFERENCES devices(organization_id, id);

alter table public."cloud_outbox" add constraint "cloud_outbox_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

alter table public."cloud_outbox" add constraint "cloud_outbox_pkey" PRIMARY KEY (event_id);

alter table public."cloud_outbox" add constraint "cloud_outbox_store_fk" FOREIGN KEY (organization_id, store_id) REFERENCES stores(organization_id, id);

alter table public."cod_collections" add constraint "cod_collections_amount_minor_check" CHECK (amount_minor > 0);

alter table public."cod_collections" add constraint "cod_collections_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."cod_collections" add constraint "cod_collections_organization_id_idempotency_key_key" UNIQUE (organization_id, idempotency_key);

alter table public."cod_collections" add constraint "cod_collections_organization_id_order_id_fkey" FOREIGN KEY (organization_id, order_id) REFERENCES web_orders(organization_id, id);

alter table public."cod_collections" add constraint "cod_collections_pkey" PRIMARY KEY (id);

alter table public."coupons" add constraint "coupons_organization_id_code_key" UNIQUE (organization_id, code);

alter table public."coupons" add constraint "coupons_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."coupons" add constraint "coupons_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."coupons" add constraint "coupons_pkey" PRIMARY KEY (id);

alter table public."customer_addresses" add constraint "customer_addresses_customer_fk" FOREIGN KEY (organization_id, customer_id) REFERENCES customers(organization_id, id);

alter table public."customer_addresses" add constraint "customer_addresses_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."customer_addresses" add constraint "customer_addresses_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."customer_addresses" add constraint "customer_addresses_pkey" PRIMARY KEY (id);

alter table public."customers" add constraint "customers_organization_id_customer_code_key" UNIQUE (organization_id, customer_code);

alter table public."customers" add constraint "customers_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."customers" add constraint "customers_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."customers" add constraint "customers_pkey" PRIMARY KEY (id);

alter table public."delivery_zones" add constraint "delivery_zones_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."delivery_zones" add constraint "delivery_zones_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."delivery_zones" add constraint "delivery_zones_pkey" PRIMARY KEY (id);

alter table public."devices" add constraint "devices_organization_id_device_uid_key" UNIQUE (organization_id, device_uid);

alter table public."devices" add constraint "devices_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."devices" add constraint "devices_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."devices" add constraint "devices_pkey" PRIMARY KEY (id);

alter table public."devices" add constraint "devices_platform_check" CHECK (platform = ANY (ARRAY['windows'::text, 'android'::text, 'web'::text, 'pwa'::text, 'linux'::text, 'macos'::text, 'other'::text]));

alter table public."devices" add constraint "devices_register_fk" FOREIGN KEY (organization_id, register_id) REFERENCES registers(organization_id, id);

alter table public."devices" add constraint "devices_status_check" CHECK (status = ANY (ARRAY['pending'::text, 'active'::text, 'revoked'::text, 'blocked'::text]));

alter table public."devices" add constraint "devices_store_fk" FOREIGN KEY (organization_id, store_id) REFERENCES stores(organization_id, id);

alter table public."discounts_applied" add constraint "discounts_applied_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."discounts_applied" add constraint "discounts_applied_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."discounts_applied" add constraint "discounts_applied_pkey" PRIMARY KEY (id);

alter table public."discounts_applied" add constraint "discounts_promotion_fk" FOREIGN KEY (organization_id, promotion_id) REFERENCES promotions(organization_id, id);

alter table public."discounts_applied" add constraint "discounts_sale_fk" FOREIGN KEY (organization_id, sale_id) REFERENCES sales(organization_id, id);

alter table public."discounts_applied" add constraint "discounts_sale_line_fk" FOREIGN KEY (organization_id, sale_line_id) REFERENCES sale_lines(organization_id, id);

alter table public."entitlements" add constraint "entitlements_organization_id_entitlement_key_key" UNIQUE (organization_id, entitlement_key);

alter table public."entitlements" add constraint "entitlements_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."entitlements" add constraint "entitlements_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."entitlements" add constraint "entitlements_pkey" PRIMARY KEY (id);

alter table public."expenses" add constraint "expenses_amount_minor_check" CHECK (amount_minor > 0);

alter table public."expenses" add constraint "expenses_organization_id_expense_number_key" UNIQUE (organization_id, expense_number);

alter table public."expenses" add constraint "expenses_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."expenses" add constraint "expenses_organization_id_receipt_media_id_fkey" FOREIGN KEY (organization_id, receipt_media_id) REFERENCES media_assets(organization_id, id);

alter table public."expenses" add constraint "expenses_organization_id_register_session_id_fkey" FOREIGN KEY (organization_id, register_session_id) REFERENCES register_sessions(organization_id, id);

alter table public."expenses" add constraint "expenses_organization_id_store_id_fkey" FOREIGN KEY (organization_id, store_id) REFERENCES stores(organization_id, id);

alter table public."expenses" add constraint "expenses_pkey" PRIMARY KEY (id);

alter table public."goods_receipts" add constraint "goods_receipts_order_fk" FOREIGN KEY (organization_id, purchase_order_id) REFERENCES purchase_orders(organization_id, id);

alter table public."goods_receipts" add constraint "goods_receipts_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."goods_receipts" add constraint "goods_receipts_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."goods_receipts" add constraint "goods_receipts_organization_id_receipt_number_key" UNIQUE (organization_id, receipt_number);

alter table public."goods_receipts" add constraint "goods_receipts_pkey" PRIMARY KEY (id);

alter table public."goods_receipts" add constraint "goods_receipts_warehouse_fk" FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouses(organization_id, id);

alter table public."media_assets" add constraint "media_assets_organization_id_bucket_id_object_path_key" UNIQUE (organization_id, bucket_id, object_path);

alter table public."media_assets" add constraint "media_assets_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."media_assets" add constraint "media_assets_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."media_assets" add constraint "media_assets_pkey" PRIMARY KEY (id);

alter table public."member_store_scopes" add constraint "member_store_scopes_member_fk" FOREIGN KEY (organization_id, member_id) REFERENCES organization_members(organization_id, id);

alter table public."member_store_scopes" add constraint "member_store_scopes_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."member_store_scopes" add constraint "member_store_scopes_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."member_store_scopes" add constraint "member_store_scopes_organization_id_member_id_store_id_key" UNIQUE (organization_id, member_id, store_id);

alter table public."member_store_scopes" add constraint "member_store_scopes_pkey" PRIMARY KEY (id);

alter table public."member_store_scopes" add constraint "member_store_scopes_store_fk" FOREIGN KEY (organization_id, store_id) REFERENCES stores(organization_id, id);

alter table public."mutation_receipts" add constraint "mutation_receipts_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."mutation_receipts" add constraint "mutation_receipts_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."mutation_receipts" add constraint "mutation_receipts_organization_id_idempotency_key_key" UNIQUE (organization_id, idempotency_key);

alter table public."mutation_receipts" add constraint "mutation_receipts_pkey" PRIMARY KEY (id);

alter table public."order_status_history" add constraint "order_status_history_order_fk" FOREIGN KEY (organization_id, order_id) REFERENCES web_orders(organization_id, id);

alter table public."order_status_history" add constraint "order_status_history_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."order_status_history" add constraint "order_status_history_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."order_status_history" add constraint "order_status_history_pkey" PRIMARY KEY (id);

alter table public."organization_members" add constraint "organization_members_max_discount_bps_check" CHECK (max_discount_bps >= 0 AND max_discount_bps <= 10000);

alter table public."organization_members" add constraint "organization_members_max_refund_minor_check" CHECK (max_refund_minor >= 0);

alter table public."organization_members" add constraint "organization_members_organization_id_firebase_uid_key" UNIQUE (organization_id, firebase_uid);

alter table public."organization_members" add constraint "organization_members_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."organization_members" add constraint "organization_members_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."organization_members" add constraint "organization_members_pkey" PRIMARY KEY (id);

alter table public."organization_members" add constraint "organization_members_role_check" CHECK (role = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text, 'cashier'::text, 'courier'::text]));

alter table public."organization_members" add constraint "organization_members_status_check" CHECK (status = ANY (ARRAY['invited'::text, 'active'::text, 'suspended'::text, 'revoked'::text]));

alter table public."organizations" add constraint "organizations_name_check" CHECK (length(TRIM(BOTH FROM name)) >= 2 AND length(TRIM(BOTH FROM name)) <= 160);

alter table public."organizations" add constraint "organizations_pkey" PRIMARY KEY (id);

alter table public."organizations" add constraint "organizations_slug_key" UNIQUE (slug);

alter table public."organizations" add constraint "organizations_status_check" CHECK (status = ANY (ARRAY['active'::text, 'suspended'::text, 'archived'::text]));

alter table public."payments" add constraint "payments_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."payments" add constraint "payments_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."payments" add constraint "payments_organization_id_idempotency_key_key" UNIQUE (organization_id, idempotency_key);

alter table public."payments" add constraint "payments_pkey" PRIMARY KEY (id);

alter table public."payments" add constraint "payments_sale_fk" FOREIGN KEY (organization_id, sale_id) REFERENCES sales(organization_id, id);

alter table public."permissions" add constraint "permissions_pkey" PRIMARY KEY (permission_key);

alter table public."product_barcodes" add constraint "product_barcodes_check" CHECK ((product_id IS NOT NULL) <> (variant_id IS NOT NULL));

alter table public."product_barcodes" add constraint "product_barcodes_organization_id_barcode_key" UNIQUE (organization_id, barcode);

alter table public."product_barcodes" add constraint "product_barcodes_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."product_barcodes" add constraint "product_barcodes_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."product_barcodes" add constraint "product_barcodes_pkey" PRIMARY KEY (id);

alter table public."product_barcodes" add constraint "product_barcodes_product_fk" FOREIGN KEY (organization_id, product_id) REFERENCES products(organization_id, id);

alter table public."product_barcodes" add constraint "product_barcodes_variant_fk" FOREIGN KEY (organization_id, variant_id) REFERENCES product_variants(organization_id, id);

alter table public."product_images" add constraint "product_images_media_fk" FOREIGN KEY (organization_id, media_id) REFERENCES media_assets(organization_id, id);

alter table public."product_images" add constraint "product_images_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."product_images" add constraint "product_images_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."product_images" add constraint "product_images_pkey" PRIMARY KEY (id);

alter table public."product_images" add constraint "product_images_product_fk" FOREIGN KEY (organization_id, product_id) REFERENCES products(organization_id, id);

alter table public."product_prices" add constraint "product_prices_check" CHECK ((product_id IS NOT NULL) <> (variant_id IS NOT NULL));

alter table public."product_prices" add constraint "product_prices_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."product_prices" add constraint "product_prices_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."product_prices" add constraint "product_prices_pkey" PRIMARY KEY (id);

alter table public."product_prices" add constraint "product_prices_price_minor_check" CHECK (price_minor >= 0);

alter table public."product_prices" add constraint "product_prices_product_fk" FOREIGN KEY (organization_id, product_id) REFERENCES products(organization_id, id);

alter table public."product_prices" add constraint "product_prices_store_fk" FOREIGN KEY (organization_id, store_id) REFERENCES stores(organization_id, id);

alter table public."product_prices" add constraint "product_prices_variant_fk" FOREIGN KEY (organization_id, variant_id) REFERENCES product_variants(organization_id, id);

alter table public."product_variants" add constraint "product_variants_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."product_variants" add constraint "product_variants_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."product_variants" add constraint "product_variants_organization_id_sku_key" UNIQUE (organization_id, sku);

alter table public."product_variants" add constraint "product_variants_pkey" PRIMARY KEY (id);

alter table public."product_variants" add constraint "product_variants_product_fk" FOREIGN KEY (organization_id, product_id) REFERENCES products(organization_id, id);

alter table public."products" add constraint "products_brand_fk" FOREIGN KEY (organization_id, brand_id) REFERENCES brands(organization_id, id);

alter table public."products" add constraint "products_category_fk" FOREIGN KEY (organization_id, category_id) REFERENCES categories(organization_id, id);

alter table public."products" add constraint "products_cost_price_minor_check" CHECK (cost_price_minor >= 0);

alter table public."products" add constraint "products_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."products" add constraint "products_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."products" add constraint "products_organization_id_sku_key" UNIQUE (organization_id, sku);

alter table public."products" add constraint "products_pkey" PRIMARY KEY (id);

alter table public."products" add constraint "products_tax_bps_check" CHECK (tax_bps >= 0 AND tax_bps <= 10000);

alter table public."products" add constraint "products_unit_price_minor_check" CHECK (unit_price_minor >= 0);

alter table public."promotions" add constraint "promotions_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."promotions" add constraint "promotions_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."promotions" add constraint "promotions_pkey" PRIMARY KEY (id);

alter table public."purchase_order_lines" add constraint "purchase_lines_order_fk" FOREIGN KEY (organization_id, purchase_order_id) REFERENCES purchase_orders(organization_id, id);

alter table public."purchase_order_lines" add constraint "purchase_lines_product_fk" FOREIGN KEY (organization_id, product_id) REFERENCES products(organization_id, id);

alter table public."purchase_order_lines" add constraint "purchase_lines_variant_fk" FOREIGN KEY (organization_id, variant_id) REFERENCES product_variants(organization_id, id);

alter table public."purchase_order_lines" add constraint "purchase_order_lines_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."purchase_order_lines" add constraint "purchase_order_lines_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."purchase_order_lines" add constraint "purchase_order_lines_pkey" PRIMARY KEY (id);

alter table public."purchase_orders" add constraint "purchase_orders_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."purchase_orders" add constraint "purchase_orders_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."purchase_orders" add constraint "purchase_orders_organization_id_order_number_key" UNIQUE (organization_id, order_number);

alter table public."purchase_orders" add constraint "purchase_orders_pkey" PRIMARY KEY (id);

alter table public."purchase_orders" add constraint "purchase_orders_store_fk" FOREIGN KEY (organization_id, store_id) REFERENCES stores(organization_id, id);

alter table public."purchase_orders" add constraint "purchase_orders_supplier_fk" FOREIGN KEY (organization_id, supplier_id) REFERENCES suppliers(organization_id, id);

alter table public."purchase_orders" add constraint "purchase_orders_warehouse_fk" FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouses(organization_id, id);

alter table public."receipts" add constraint "receipts_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."receipts" add constraint "receipts_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."receipts" add constraint "receipts_organization_id_receipt_number_key" UNIQUE (organization_id, receipt_number);

alter table public."receipts" add constraint "receipts_pkey" PRIMARY KEY (id);

alter table public."receipts" add constraint "receipts_sale_fk" FOREIGN KEY (organization_id, sale_id) REFERENCES sales(organization_id, id);

alter table public."refund_lines" add constraint "refund_lines_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."refund_lines" add constraint "refund_lines_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."refund_lines" add constraint "refund_lines_pkey" PRIMARY KEY (id);

alter table public."refund_lines" add constraint "refund_lines_refund_fk" FOREIGN KEY (organization_id, refund_id) REFERENCES refunds(organization_id, id);

alter table public."refund_lines" add constraint "refund_lines_sale_line_fk" FOREIGN KEY (organization_id, sale_line_id) REFERENCES sale_lines(organization_id, id);

alter table public."refunds" add constraint "refunds_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."refunds" add constraint "refunds_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."refunds" add constraint "refunds_organization_id_refund_number_key" UNIQUE (organization_id, refund_number);

alter table public."refunds" add constraint "refunds_pkey" PRIMARY KEY (id);

alter table public."refunds" add constraint "refunds_sale_fk" FOREIGN KEY (organization_id, sale_id) REFERENCES sales(organization_id, id);

alter table public."register_sessions" add constraint "register_sessions_device_fk" FOREIGN KEY (organization_id, device_id) REFERENCES devices(organization_id, id);

alter table public."register_sessions" add constraint "register_sessions_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."register_sessions" add constraint "register_sessions_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."register_sessions" add constraint "register_sessions_pkey" PRIMARY KEY (id);

alter table public."register_sessions" add constraint "register_sessions_register_fk" FOREIGN KEY (organization_id, register_id) REFERENCES registers(organization_id, id);

alter table public."register_sessions" add constraint "register_sessions_store_fk" FOREIGN KEY (organization_id, store_id) REFERENCES stores(organization_id, id);

alter table public."registers" add constraint "registers_organization_id_code_key" UNIQUE (organization_id, code);

alter table public."registers" add constraint "registers_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."registers" add constraint "registers_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."registers" add constraint "registers_pkey" PRIMARY KEY (id);

alter table public."registers" add constraint "registers_store_fk" FOREIGN KEY (organization_id, store_id) REFERENCES stores(organization_id, id);

alter table public."returns" add constraint "returns_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."returns" add constraint "returns_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."returns" add constraint "returns_pkey" PRIMARY KEY (id);

alter table public."returns" add constraint "returns_refund_amount_minor_check" CHECK (refund_amount_minor >= 0);

alter table public."returns" add constraint "returns_source_type_check" CHECK (source_type = ANY (ARRAY['pos_sale'::text, 'web_order'::text]));

alter table public."returns" add constraint "returns_status_check" CHECK (status = ANY (ARRAY['requested'::text, 'under_review'::text, 'approved'::text, 'rejected'::text, 'awaiting_item'::text, 'received'::text, 'inspected'::text, 'refund_pending'::text, 'refunded'::text, 'restocked'::text, 'closed'::text, 'cancelled'::text]));

alter table public."role_permissions" add constraint "role_permissions_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."role_permissions" add constraint "role_permissions_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."role_permissions" add constraint "role_permissions_organization_id_role_id_permission_key_key" UNIQUE (organization_id, role_id, permission_key);

alter table public."role_permissions" add constraint "role_permissions_permission_fk" FOREIGN KEY (permission_key) REFERENCES permissions(permission_key);

alter table public."role_permissions" add constraint "role_permissions_pkey" PRIMARY KEY (id);

alter table public."role_permissions" add constraint "role_permissions_role_fk" FOREIGN KEY (organization_id, role_id) REFERENCES roles(organization_id, id);

alter table public."roles" add constraint "roles_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."roles" add constraint "roles_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."roles" add constraint "roles_organization_id_role_key_key" UNIQUE (organization_id, role_key);

alter table public."roles" add constraint "roles_pkey" PRIMARY KEY (id);

alter table public."sale_lines" add constraint "sale_lines_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."sale_lines" add constraint "sale_lines_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."sale_lines" add constraint "sale_lines_pkey" PRIMARY KEY (id);

alter table public."sale_lines" add constraint "sale_lines_product_fk" FOREIGN KEY (organization_id, product_id) REFERENCES products(organization_id, id);

alter table public."sale_lines" add constraint "sale_lines_sale_fk" FOREIGN KEY (organization_id, sale_id) REFERENCES sales(organization_id, id);

alter table public."sale_lines" add constraint "sale_lines_variant_fk" FOREIGN KEY (organization_id, variant_id) REFERENCES product_variants(organization_id, id);

alter table public."sales" add constraint "sales_customer_fk" FOREIGN KEY (organization_id, customer_id) REFERENCES customers(organization_id, id);

alter table public."sales" add constraint "sales_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."sales" add constraint "sales_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."sales" add constraint "sales_organization_id_idempotency_key_key" UNIQUE (organization_id, idempotency_key);

alter table public."sales" add constraint "sales_organization_id_sale_number_key" UNIQUE (organization_id, sale_number);

alter table public."sales" add constraint "sales_pkey" PRIMARY KEY (id);

alter table public."sales" add constraint "sales_register_fk" FOREIGN KEY (organization_id, register_id) REFERENCES registers(organization_id, id);

alter table public."sales" add constraint "sales_session_fk" FOREIGN KEY (organization_id, register_session_id) REFERENCES register_sessions(organization_id, id);

alter table public."sales" add constraint "sales_store_fk" FOREIGN KEY (organization_id, store_id) REFERENCES stores(organization_id, id);

alter table public."schema_versions" add constraint "schema_versions_pkey" PRIMARY KEY (version);

alter table public."shipping_methods" add constraint "shipping_methods_organization_id_code_key" UNIQUE (organization_id, code);

alter table public."shipping_methods" add constraint "shipping_methods_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."shipping_methods" add constraint "shipping_methods_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."shipping_methods" add constraint "shipping_methods_pkey" PRIMARY KEY (id);

alter table public."stock_balances" add constraint "stock_balances_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."stock_balances" add constraint "stock_balances_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."stock_balances" add constraint "stock_balances_organization_id_warehouse_id_product_id_vari_key" UNIQUE (organization_id, warehouse_id, product_id, variant_id);

alter table public."stock_balances" add constraint "stock_balances_pkey" PRIMARY KEY (id);

alter table public."stock_balances" add constraint "stock_balances_product_fk" FOREIGN KEY (organization_id, product_id) REFERENCES products(organization_id, id);

alter table public."stock_balances" add constraint "stock_balances_variant_fk" FOREIGN KEY (organization_id, variant_id) REFERENCES product_variants(organization_id, id);

alter table public."stock_balances" add constraint "stock_balances_warehouse_fk" FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouses(organization_id, id);

alter table public."stock_count_lines" add constraint "stock_count_lines_count_fk" FOREIGN KEY (organization_id, stock_count_id) REFERENCES stock_counts(organization_id, id);

alter table public."stock_count_lines" add constraint "stock_count_lines_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."stock_count_lines" add constraint "stock_count_lines_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."stock_count_lines" add constraint "stock_count_lines_pkey" PRIMARY KEY (id);

alter table public."stock_count_lines" add constraint "stock_count_lines_product_fk" FOREIGN KEY (organization_id, product_id) REFERENCES products(organization_id, id);

alter table public."stock_count_lines" add constraint "stock_count_lines_variant_fk" FOREIGN KEY (organization_id, variant_id) REFERENCES product_variants(organization_id, id);

alter table public."stock_counts" add constraint "stock_counts_organization_id_count_number_key" UNIQUE (organization_id, count_number);

alter table public."stock_counts" add constraint "stock_counts_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."stock_counts" add constraint "stock_counts_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."stock_counts" add constraint "stock_counts_pkey" PRIMARY KEY (id);

alter table public."stock_counts" add constraint "stock_counts_warehouse_fk" FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouses(organization_id, id);

alter table public."stock_movements" add constraint "stock_movements_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."stock_movements" add constraint "stock_movements_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."stock_movements" add constraint "stock_movements_organization_id_idempotency_key_key" UNIQUE (organization_id, idempotency_key);

alter table public."stock_movements" add constraint "stock_movements_pkey" PRIMARY KEY (id);

alter table public."stock_movements" add constraint "stock_movements_product_fk" FOREIGN KEY (organization_id, product_id) REFERENCES products(organization_id, id);

alter table public."stock_movements" add constraint "stock_movements_quantity_delta_check" CHECK (quantity_delta <> 0::numeric);

alter table public."stock_movements" add constraint "stock_movements_variant_fk" FOREIGN KEY (organization_id, variant_id) REFERENCES product_variants(organization_id, id);

alter table public."stock_movements" add constraint "stock_movements_warehouse_fk" FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouses(organization_id, id);

alter table public."stock_reservations" add constraint "stock_reservations_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."stock_reservations" add constraint "stock_reservations_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."stock_reservations" add constraint "stock_reservations_pkey" PRIMARY KEY (id);

alter table public."stock_reservations" add constraint "stock_reservations_product_fk" FOREIGN KEY (organization_id, product_id) REFERENCES products(organization_id, id);

alter table public."stock_reservations" add constraint "stock_reservations_variant_fk" FOREIGN KEY (organization_id, variant_id) REFERENCES product_variants(organization_id, id);

alter table public."stock_reservations" add constraint "stock_reservations_warehouse_fk" FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouses(organization_id, id);

alter table public."stock_transfers" add constraint "stock_transfers_check" CHECK (from_warehouse_id <> to_warehouse_id);

alter table public."stock_transfers" add constraint "stock_transfers_from_fk" FOREIGN KEY (organization_id, from_warehouse_id) REFERENCES warehouses(organization_id, id);

alter table public."stock_transfers" add constraint "stock_transfers_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."stock_transfers" add constraint "stock_transfers_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."stock_transfers" add constraint "stock_transfers_organization_id_transfer_number_key" UNIQUE (organization_id, transfer_number);

alter table public."stock_transfers" add constraint "stock_transfers_pkey" PRIMARY KEY (id);

alter table public."stock_transfers" add constraint "stock_transfers_to_fk" FOREIGN KEY (organization_id, to_warehouse_id) REFERENCES warehouses(organization_id, id);

alter table public."stores" add constraint "stores_organization_id_code_key" UNIQUE (organization_id, code);

alter table public."stores" add constraint "stores_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."stores" add constraint "stores_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."stores" add constraint "stores_pkey" PRIMARY KEY (id);

alter table public."subscriptions" add constraint "subscriptions_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."subscriptions" add constraint "subscriptions_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."subscriptions" add constraint "subscriptions_pkey" PRIMARY KEY (id);

alter table public."suppliers" add constraint "suppliers_organization_id_code_key" UNIQUE (organization_id, code);

alter table public."suppliers" add constraint "suppliers_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."suppliers" add constraint "suppliers_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."suppliers" add constraint "suppliers_pkey" PRIMARY KEY (id);

alter table public."sync_conflicts" add constraint "sync_conflicts_device_fk" FOREIGN KEY (organization_id, device_id) REFERENCES devices(organization_id, id);

alter table public."sync_conflicts" add constraint "sync_conflicts_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."sync_conflicts" add constraint "sync_conflicts_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."sync_conflicts" add constraint "sync_conflicts_pkey" PRIMARY KEY (id);

alter table public."sync_cursors" add constraint "sync_cursors_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;

alter table public."sync_cursors" add constraint "sync_cursors_pkey" PRIMARY KEY (organization_id, consumer_id);

alter table public."sync_devices" add constraint "sync_devices_device_fk" FOREIGN KEY (organization_id, device_id) REFERENCES devices(organization_id, id);

alter table public."sync_devices" add constraint "sync_devices_organization_id_device_id_key" UNIQUE (organization_id, device_id);

alter table public."sync_devices" add constraint "sync_devices_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."sync_devices" add constraint "sync_devices_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."sync_devices" add constraint "sync_devices_pkey" PRIMARY KEY (id);

alter table public."tax_rates" add constraint "tax_rates_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."tax_rates" add constraint "tax_rates_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."tax_rates" add constraint "tax_rates_pkey" PRIMARY KEY (id);

alter table public."tax_rates" add constraint "tax_rates_rate_check" CHECK (rate >= 0::numeric AND rate <= 100::numeric);

alter table public."usage_counters" add constraint "usage_counters_organization_id_counter_key_period_start_key" UNIQUE (organization_id, counter_key, period_start);

alter table public."usage_counters" add constraint "usage_counters_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."usage_counters" add constraint "usage_counters_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."usage_counters" add constraint "usage_counters_pkey" PRIMARY KEY (id);

alter table public."usage_counters" add constraint "usage_counters_quantity_check" CHECK (quantity >= 0);

alter table public."warehouses" add constraint "warehouses_organization_id_code_key" UNIQUE (organization_id, code);

alter table public."warehouses" add constraint "warehouses_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."warehouses" add constraint "warehouses_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."warehouses" add constraint "warehouses_pkey" PRIMARY KEY (id);

alter table public."warehouses" add constraint "warehouses_store_fk" FOREIGN KEY (organization_id, store_id) REFERENCES stores(organization_id, id);

alter table public."web_order_lines" add constraint "web_order_lines_order_fk" FOREIGN KEY (organization_id, order_id) REFERENCES web_orders(organization_id, id);

alter table public."web_order_lines" add constraint "web_order_lines_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."web_order_lines" add constraint "web_order_lines_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."web_order_lines" add constraint "web_order_lines_pkey" PRIMARY KEY (id);

alter table public."web_order_lines" add constraint "web_order_lines_product_fk" FOREIGN KEY (organization_id, product_id) REFERENCES products(organization_id, id);

alter table public."web_order_lines" add constraint "web_order_lines_variant_fk" FOREIGN KEY (organization_id, variant_id) REFERENCES product_variants(organization_id, id);

alter table public."web_orders" add constraint "web_orders_address_fk" FOREIGN KEY (organization_id, address_id) REFERENCES customer_addresses(organization_id, id);

alter table public."web_orders" add constraint "web_orders_customer_fk" FOREIGN KEY (organization_id, customer_id) REFERENCES customers(organization_id, id);

alter table public."web_orders" add constraint "web_orders_delivery_fee_minor_check" CHECK (delivery_fee_minor >= 0);

alter table public."web_orders" add constraint "web_orders_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

alter table public."web_orders" add constraint "web_orders_organization_id_id_key" UNIQUE (organization_id, id);

alter table public."web_orders" add constraint "web_orders_organization_id_idempotency_key_key" UNIQUE (organization_id, idempotency_key);

alter table public."web_orders" add constraint "web_orders_organization_id_order_number_key" UNIQUE (organization_id, order_number);

alter table public."web_orders" add constraint "web_orders_pkey" PRIMARY KEY (id);

alter table public."web_orders" add constraint "web_orders_store_fk" FOREIGN KEY (organization_id, store_id) REFERENCES stores(organization_id, id);

CREATE OR REPLACE FUNCTION private.has_org_role(p_organization_id uuid, p_roles text[] DEFAULT NULL::text[])
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ select exists(select 1 from public.organization_members m
where m.organization_id=p_organization_id and m.firebase_uid=(select auth.jwt()->>'sub')
and m.status='active' and m.is_active=true and (p_roles is null or m.role=any(p_roles))) $function$
;

CREATE OR REPLACE FUNCTION private.has_store_access(p_organization_id uuid, p_store_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select exists(
  select 1 from public.organization_members m
  where m.organization_id=p_organization_id
   and m.firebase_uid=(select auth.jwt()->>'sub')
   and m.status='active' and m.is_active=true
   and (
    m.role in ('owner','admin')
    or exists(select 1 from public.member_store_scopes s where s.organization_id=m.organization_id and s.member_id=m.id and s.store_id=p_store_id)
   )
 )
$function$
;

CREATE OR REPLACE FUNCTION private.has_warehouse_access(p_organization_id uuid, p_warehouse_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select exists(
  select 1 from public.warehouses w
  where w.organization_id=p_organization_id and w.id=p_warehouse_id
   and (
    (w.store_id is not null and private.has_store_access(w.organization_id,w.store_id))
    or (w.store_id is null and private.has_org_role(w.organization_id,array['owner','admin','manager']))
   )
 )
$function$
;

CREATE OR REPLACE FUNCTION private.prevent_finalized_sale_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_status text;
begin
 if tg_table_name='sales' then
  if old.status <> 'draft' then
   raise exception 'finalized_sale_is_immutable' using errcode='55000';
  end if;
  if tg_op='DELETE' then return old; else return new; end if;
 end if;
 if tg_table_name='sale_lines' then
  select s.status into v_status from public.sales s
   where s.organization_id=old.organization_id and s.id=old.sale_id;
  if v_status is distinct from 'draft' then
   raise exception 'finalized_sale_lines_are_immutable' using errcode='55000';
  end if;
  if tg_op<>'DELETE' then
   select s.status into v_status from public.sales s
    where s.organization_id=new.organization_id and s.id=new.sale_id;
   if v_status is distinct from 'draft' then
    raise exception 'cannot_move_line_to_finalized_sale' using errcode='55000';
   end if;
   return new;
  end if;
  return old;
 end if;
 raise exception 'unsupported_immutable_table';
end;
$function$
;

CREATE OR REPLACE FUNCTION private.reject_ledger_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$ begin raise exception 'append_only_ledger: create a compensating operation instead of modifying history' using errcode='55000'; end $function$
;

CREATE OR REPLACE FUNCTION private.set_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$ begin new.updated_at=now(); return new; end $function$
;

CREATE OR REPLACE FUNCTION public.bootstrap_organization(p_auth_user_id text, p_organization_name text, p_display_name text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_org_id uuid; v_slug text; v_uid text; v_member_id uuid; v_email text; v_base text;
begin
 v_uid:=nullif(trim(p_auth_user_id),'');
 if v_uid is null or length(v_uid)>256 then raise exception 'invalid_auth_user_id'; end if;
 if length(trim(coalesce(p_organization_name,''))) not between 2 and 120 then raise exception 'invalid_organization_name'; end if;
 if coalesce((select auth.jwt()->>'role'),'')<>'service_role' and v_uid is distinct from (select auth.jwt()->>'sub') then raise exception 'auth_subject_mismatch'; end if;
 perform pg_advisory_xact_lock(hashtextextended(v_uid,0));
 if exists(select 1 from public.organization_members where firebase_uid=v_uid and is_active=true and status='active') then raise exception 'active_membership_already_exists'; end if;
 v_base:=nullif(trim(both '-' from regexp_replace(lower(trim(p_organization_name)),'[^a-z0-9]+','-','g')),'');
 if v_base is null then v_base:='org'; end if;
 v_slug:=left(v_base,55)||'-'||substr(gen_random_uuid()::text,1,8);
 v_email:=nullif((select auth.jwt()->>'email'),'');
 insert into public.organizations(name,slug,owner_uid) values(trim(p_organization_name),v_slug,v_uid) returning id into v_org_id;
 insert into public.organization_members(organization_id,firebase_uid,email,display_name,role,status,is_active,joined_at)
 values(v_org_id,v_uid,v_email,nullif(trim(p_display_name),''),'owner','active',true,now()) returning id into v_member_id;
 insert into public.roles(organization_id,role_key,name,is_system) values
 (v_org_id,'owner','Owner',true),(v_org_id,'admin','Admin',true),(v_org_id,'manager','Manager',true),
 (v_org_id,'cashier','Cashier',true),(v_org_id,'courier','Courier',true);
 insert into public.role_permissions(organization_id,role_id,permission_key,allowed)
 select v_org_id,r.id,p.permission_key,true from public.roles r cross join public.permissions p
 where r.organization_id=v_org_id and r.role_key='owner';
 insert into public.role_permissions(organization_id,role_id,permission_key,allowed)
 select v_org_id,r.id,p.permission_key,true from public.roles r join public.permissions p on
 (r.role_key='admin' and p.permission_key not in ('organization.manage','exports.manage'))
 or (r.role_key='manager' and p.permission_key in ('products.read','products.create','products.update','products.update_price','stock.read','stock.adjust','stock.transfer','purchases.manage','customers.read','customers.manage','sales.read','sales.create','sales.refund','payments.create','cash.manage','discount.apply','reports.read','orders.manage','media.manage'))
 or (r.role_key='cashier' and p.permission_key in ('products.read','stock.read','customers.read','sales.read','sales.create','payments.create','discount.apply'))
 or (r.role_key='courier' and p.permission_key in ('orders.manage'))
 where r.organization_id=v_org_id and r.role_key<>'owner';
 insert into public.subscriptions(organization_id,plan_code,status) values(v_org_id,'free','active');
 return jsonb_build_object('ok',true,'organization_id',v_org_id,'membership_id',v_member_id);
end;
$function$
;

create or replace view public."storefront_products" with (security_barrier=true,security_invoker=true) as
 SELECT p.id AS product_id,
    p.organization_id,
    p.sku,
    p.name,
    p.description,
    p.category,
    c.name AS category_name,
    b.name AS brand_name,
    p.unit,
    COALESCE(( SELECT pp.price_minor
           FROM product_prices pp
          WHERE pp.organization_id = p.organization_id AND pp.product_id = p.id AND pp.store_id IS NULL AND pp.valid_from <= now() AND (pp.valid_until IS NULL OR pp.valid_until > now())
          ORDER BY pp.valid_from DESC
         LIMIT 1), p.unit_price_minor) AS price_minor,
    o.currency,
    p.created_at,
    p.updated_at
   FROM products p
     JOIN organizations o ON o.id = p.organization_id AND o.status = 'active'::text
     LEFT JOIN categories c ON c.organization_id = p.organization_id AND c.id = p.category_id
     LEFT JOIN brands b ON b.organization_id = p.organization_id AND b.id = p.brand_id
  WHERE p.is_public = true AND p.is_active = true AND p.deleted_at IS NULL;;

CREATE INDEX audit_logs_org_date_idx ON public.audit_logs USING btree (organization_id, created_at DESC);

CREATE INDEX idx_audit_logs_audit_logs_device_fk_b80e9c7f ON public.audit_logs USING btree (organization_id, device_id);

CREATE INDEX idx_audit_logs_audit_logs_organization_id_fkey_754359c9 ON public.audit_logs USING btree (organization_id);

CREATE INDEX idx_audit_logs_audit_logs_store_fk_4fea57a7 ON public.audit_logs USING btree (organization_id, store_id);

CREATE INDEX idx_brands_brands_organization_id_fkey_ba7524df ON public.brands USING btree (organization_id);

CREATE INDEX idx_cart_lines_cart_lines_cart_fk_1ae55f0b ON public.cart_lines USING btree (organization_id, cart_id);

CREATE INDEX idx_cart_lines_cart_lines_organization_id_fkey_8612a1c9 ON public.cart_lines USING btree (organization_id);

CREATE INDEX idx_cart_lines_cart_lines_product_fk_daee5980 ON public.cart_lines USING btree (organization_id, product_id);

CREATE INDEX idx_cart_lines_cart_lines_variant_fk_ee5dad6b ON public.cart_lines USING btree (organization_id, variant_id);

CREATE INDEX idx_carts_carts_customer_fk_0d2284f0 ON public.carts USING btree (organization_id, customer_id);

CREATE INDEX idx_carts_carts_organization_id_fkey_dcfefaab ON public.carts USING btree (organization_id);

CREATE INDEX idx_cash_movements_cash_movements_organization_id__9247fa88 ON public.cash_movements USING btree (organization_id);

CREATE INDEX idx_cash_movements_cash_movements_session_fk_17dcf491 ON public.cash_movements USING btree (organization_id, register_session_id);

CREATE INDEX idx_categories_categories_organization_id_fkey_4d362d3c ON public.categories USING btree (organization_id);

CREATE INDEX idx_categories_categories_parent_fk_fda3bbc9 ON public.categories USING btree (organization_id, parent_id);

CREATE INDEX cloud_outbox_pending_idx ON public.cloud_outbox USING btree (status, next_retry_at, created_at) WHERE (status = ANY (ARRAY['pending'::text, 'in_flight'::text, 'conflict'::text]));

CREATE INDEX idx_cloud_outbox_cloud_outbox_device_fk_4e9e0426 ON public.cloud_outbox USING btree (organization_id, device_id);

CREATE INDEX idx_cloud_outbox_cloud_outbox_organization_id_fkey_18d32f82 ON public.cloud_outbox USING btree (organization_id);

CREATE INDEX idx_cloud_outbox_cloud_outbox_store_fk_a85fda27 ON public.cloud_outbox USING btree (organization_id, store_id);

CREATE INDEX idx_cod_collections_cod_collections_organization_i_52b285ee ON public.cod_collections USING btree (organization_id);

CREATE INDEX idx_cod_collections_cod_collections_organization_i_5d17b75a ON public.cod_collections USING btree (organization_id, order_id);

CREATE INDEX idx_coupons_coupons_organization_id_fkey_c5bdedda ON public.coupons USING btree (organization_id);

CREATE INDEX idx_customer_addresses_customer_addresses_customer_b425814c ON public.customer_addresses USING btree (organization_id, customer_id);

CREATE INDEX idx_customer_addresses_customer_addresses_organiza_b7ab9918 ON public.customer_addresses USING btree (organization_id);

CREATE INDEX idx_customers_customers_organization_id_fkey_a4ca56eb ON public.customers USING btree (organization_id);

CREATE INDEX idx_delivery_zones_delivery_zones_organization_id__b91b43c5 ON public.delivery_zones USING btree (organization_id);

CREATE INDEX idx_devices_devices_organization_id_fkey_f5eeda42 ON public.devices USING btree (organization_id);

CREATE INDEX idx_devices_devices_register_fk_36543b09 ON public.devices USING btree (organization_id, register_id);

CREATE INDEX idx_devices_devices_store_fk_ecee1259 ON public.devices USING btree (organization_id, store_id);

CREATE INDEX idx_discounts_applied_discounts_applied_organizati_bd75121a ON public.discounts_applied USING btree (organization_id);

CREATE INDEX idx_discounts_applied_discounts_promotion_fk_575497a7 ON public.discounts_applied USING btree (organization_id, promotion_id);

CREATE INDEX idx_discounts_applied_discounts_sale_fk_18edc42a ON public.discounts_applied USING btree (organization_id, sale_id);

CREATE INDEX idx_discounts_applied_discounts_sale_line_fk_ee178e5f ON public.discounts_applied USING btree (organization_id, sale_line_id);

CREATE INDEX idx_entitlements_entitlements_organization_id_fkey_3ba89302 ON public.entitlements USING btree (organization_id);

CREATE INDEX idx_expenses_expenses_organization_id_fkey_907da2e3 ON public.expenses USING btree (organization_id);

CREATE INDEX idx_expenses_expenses_organization_id_receipt_medi_f0768677 ON public.expenses USING btree (organization_id, receipt_media_id);

CREATE INDEX idx_expenses_expenses_organization_id_register_ses_1930e9ca ON public.expenses USING btree (organization_id, register_session_id);

CREATE INDEX idx_expenses_expenses_organization_id_store_id_fke_a88f4857 ON public.expenses USING btree (organization_id, store_id);

CREATE INDEX idx_goods_receipts_goods_receipts_order_fk_3743a8d7 ON public.goods_receipts USING btree (organization_id, purchase_order_id);

CREATE INDEX idx_goods_receipts_goods_receipts_organization_id__c2cfd1dd ON public.goods_receipts USING btree (organization_id);

CREATE INDEX idx_goods_receipts_goods_receipts_warehouse_fk_11b60ca9 ON public.goods_receipts USING btree (organization_id, warehouse_id);

CREATE INDEX idx_media_assets_media_assets_organization_id_fkey_cb8f86e2 ON public.media_assets USING btree (organization_id);

CREATE INDEX media_assets_entity_idx ON public.media_assets USING btree (organization_id, entity_type, entity_id);

CREATE INDEX idx_member_store_scopes_member_store_scopes_member_393d86ab ON public.member_store_scopes USING btree (organization_id, member_id);

CREATE INDEX idx_member_store_scopes_member_store_scopes_organi_97010fa7 ON public.member_store_scopes USING btree (organization_id);

CREATE INDEX idx_member_store_scopes_member_store_scopes_store__7bac54e1 ON public.member_store_scopes USING btree (organization_id, store_id);

CREATE INDEX idx_mutation_receipts_mutation_receipts_organizati_641577aa ON public.mutation_receipts USING btree (organization_id);

CREATE INDEX idx_order_status_history_order_status_history_orde_e466ec45 ON public.order_status_history USING btree (organization_id, order_id);

CREATE INDEX idx_order_status_history_order_status_history_orga_9b0079bb ON public.order_status_history USING btree (organization_id);

CREATE INDEX idx_organization_members_organization_members_orga_cc894845 ON public.organization_members USING btree (organization_id);

CREATE INDEX organization_members_org_role_idx ON public.organization_members USING btree (organization_id, role, status);

CREATE INDEX organization_members_uid_idx ON public.organization_members USING btree (firebase_uid, status);

CREATE INDEX idx_payments_payments_organization_id_fkey_ab602072 ON public.payments USING btree (organization_id);

CREATE INDEX idx_payments_payments_sale_fk_c5bc714b ON public.payments USING btree (organization_id, sale_id);

CREATE INDEX idx_product_barcodes_product_barcodes_organization_d4dadd8e ON public.product_barcodes USING btree (organization_id);

CREATE INDEX idx_product_barcodes_product_barcodes_product_fk_1fa36280 ON public.product_barcodes USING btree (organization_id, product_id);

CREATE INDEX idx_product_barcodes_product_barcodes_variant_fk_b161bcfd ON public.product_barcodes USING btree (organization_id, variant_id);

CREATE INDEX idx_product_images_product_images_media_fk_bcd5ca17 ON public.product_images USING btree (organization_id, media_id);

CREATE INDEX idx_product_images_product_images_organization_id__626f6873 ON public.product_images USING btree (organization_id);

CREATE INDEX idx_product_images_product_images_product_fk_74078d42 ON public.product_images USING btree (organization_id, product_id);

CREATE INDEX idx_product_prices_product_prices_organization_id__a4cfae36 ON public.product_prices USING btree (organization_id);

CREATE INDEX idx_product_prices_product_prices_product_fk_136fe28a ON public.product_prices USING btree (organization_id, product_id);

CREATE INDEX idx_product_prices_product_prices_store_fk_783ee98d ON public.product_prices USING btree (organization_id, store_id);

CREATE INDEX idx_product_prices_product_prices_variant_fk_b3fe726d ON public.product_prices USING btree (organization_id, variant_id);

CREATE INDEX idx_product_variants_product_variants_organization_8591a583 ON public.product_variants USING btree (organization_id);

CREATE INDEX idx_product_variants_product_variants_product_fk_9c3983c1 ON public.product_variants USING btree (organization_id, product_id);

CREATE INDEX idx_products_products_brand_fk_462ada02 ON public.products USING btree (organization_id, brand_id);

CREATE INDEX idx_products_products_category_fk_0ff0e298 ON public.products USING btree (organization_id, category_id);

CREATE INDEX idx_products_products_organization_id_fkey_0f1bc10f ON public.products USING btree (organization_id);

CREATE INDEX products_org_name_idx ON public.products USING btree (organization_id, name) WHERE (deleted_at IS NULL);

CREATE INDEX products_org_updated_idx ON public.products USING btree (organization_id, updated_at DESC);

CREATE INDEX idx_promotions_promotions_organization_id_fkey_f81f16f5 ON public.promotions USING btree (organization_id);

CREATE INDEX idx_purchase_order_lines_purchase_lines_order_fk_0a016b93 ON public.purchase_order_lines USING btree (organization_id, purchase_order_id);

CREATE INDEX idx_purchase_order_lines_purchase_lines_product_fk_bcdc357f ON public.purchase_order_lines USING btree (organization_id, product_id);

CREATE INDEX idx_purchase_order_lines_purchase_lines_variant_fk_09938a42 ON public.purchase_order_lines USING btree (organization_id, variant_id);

CREATE INDEX idx_purchase_order_lines_purchase_order_lines_orga_901b47e3 ON public.purchase_order_lines USING btree (organization_id);

CREATE INDEX idx_purchase_orders_purchase_orders_organization_i_20dedc3c ON public.purchase_orders USING btree (organization_id);

CREATE INDEX idx_purchase_orders_purchase_orders_store_fk_22c52016 ON public.purchase_orders USING btree (organization_id, store_id);

CREATE INDEX idx_purchase_orders_purchase_orders_supplier_fk_710d32f8 ON public.purchase_orders USING btree (organization_id, supplier_id);

CREATE INDEX idx_purchase_orders_purchase_orders_warehouse_fk_cfbce87f ON public.purchase_orders USING btree (organization_id, warehouse_id);

CREATE INDEX idx_receipts_receipts_organization_id_fkey_55cac91b ON public.receipts USING btree (organization_id);

CREATE INDEX idx_receipts_receipts_sale_fk_dba35716 ON public.receipts USING btree (organization_id, sale_id);

CREATE INDEX idx_refund_lines_refund_lines_organization_id_fkey_4ce9a17c ON public.refund_lines USING btree (organization_id);

CREATE INDEX idx_refund_lines_refund_lines_refund_fk_4a754703 ON public.refund_lines USING btree (organization_id, refund_id);

CREATE INDEX idx_refund_lines_refund_lines_sale_line_fk_b86dd3a7 ON public.refund_lines USING btree (organization_id, sale_line_id);

CREATE INDEX idx_refunds_refunds_organization_id_fkey_7f508a91 ON public.refunds USING btree (organization_id);

CREATE INDEX idx_refunds_refunds_sale_fk_84571352 ON public.refunds USING btree (organization_id, sale_id);

CREATE INDEX idx_register_sessions_register_sessions_device_fk_97df1916 ON public.register_sessions USING btree (organization_id, device_id);

CREATE INDEX idx_register_sessions_register_sessions_organizati_fd3cd419 ON public.register_sessions USING btree (organization_id);

CREATE INDEX idx_register_sessions_register_sessions_register_f_c647dac4 ON public.register_sessions USING btree (organization_id, register_id);

CREATE INDEX idx_register_sessions_register_sessions_store_fk_7b752672 ON public.register_sessions USING btree (organization_id, store_id);

CREATE UNIQUE INDEX register_sessions_one_open_idx ON public.register_sessions USING btree (organization_id, register_id) WHERE (status = 'open'::text);

CREATE INDEX idx_registers_registers_organization_id_fkey_a0c1c8cc ON public.registers USING btree (organization_id);

CREATE INDEX idx_registers_registers_store_fk_6ad004f2 ON public.registers USING btree (organization_id, store_id);

CREATE INDEX idx_returns_returns_organization_id_fkey_a76538a3 ON public.returns USING btree (organization_id);

CREATE INDEX idx_role_permissions_role_permissions_organization_322779b1 ON public.role_permissions USING btree (organization_id);

CREATE INDEX idx_role_permissions_role_permissions_permission_f_31b4ea26 ON public.role_permissions USING btree (permission_key);

CREATE INDEX idx_role_permissions_role_permissions_role_fk_e5231c83 ON public.role_permissions USING btree (organization_id, role_id);

CREATE INDEX idx_roles_roles_organization_id_fkey_f44500fc ON public.roles USING btree (organization_id);

CREATE INDEX idx_sale_lines_sale_lines_organization_id_fkey_1cdd5eb2 ON public.sale_lines USING btree (organization_id);

CREATE INDEX idx_sale_lines_sale_lines_product_fk_6abe373d ON public.sale_lines USING btree (organization_id, product_id);

CREATE INDEX idx_sale_lines_sale_lines_sale_fk_c6fb1ec7 ON public.sale_lines USING btree (organization_id, sale_id);

CREATE INDEX idx_sale_lines_sale_lines_variant_fk_ab5b114a ON public.sale_lines USING btree (organization_id, variant_id);

CREATE INDEX idx_sales_sales_customer_fk_bb64ddd7 ON public.sales USING btree (organization_id, customer_id);

CREATE INDEX idx_sales_sales_organization_id_fkey_ea397ba7 ON public.sales USING btree (organization_id);

CREATE INDEX idx_sales_sales_register_fk_0d6a5f9c ON public.sales USING btree (organization_id, register_id);

CREATE INDEX idx_sales_sales_session_fk_50db5dd6 ON public.sales USING btree (organization_id, register_session_id);

CREATE INDEX idx_sales_sales_store_fk_2d5e58ea ON public.sales USING btree (organization_id, store_id);

CREATE INDEX sales_org_store_date_idx ON public.sales USING btree (organization_id, store_id, created_at DESC);

CREATE INDEX idx_shipping_methods_shipping_methods_organization_e86045dd ON public.shipping_methods USING btree (organization_id);

CREATE INDEX idx_stock_balances_stock_balances_organization_id__a3639d6e ON public.stock_balances USING btree (organization_id);

CREATE INDEX idx_stock_balances_stock_balances_product_fk_0f10c092 ON public.stock_balances USING btree (organization_id, product_id);

CREATE INDEX idx_stock_balances_stock_balances_variant_fk_8a63f203 ON public.stock_balances USING btree (organization_id, variant_id);

CREATE INDEX idx_stock_balances_stock_balances_warehouse_fk_f9811ae0 ON public.stock_balances USING btree (organization_id, warehouse_id);

CREATE INDEX idx_stock_count_lines_stock_count_lines_count_fk_08fea869 ON public.stock_count_lines USING btree (organization_id, stock_count_id);

CREATE INDEX idx_stock_count_lines_stock_count_lines_organizati_91ee0565 ON public.stock_count_lines USING btree (organization_id);

CREATE INDEX idx_stock_count_lines_stock_count_lines_product_fk_d591ddab ON public.stock_count_lines USING btree (organization_id, product_id);

CREATE INDEX idx_stock_count_lines_stock_count_lines_variant_fk_c6cd058b ON public.stock_count_lines USING btree (organization_id, variant_id);

CREATE INDEX idx_stock_counts_stock_counts_organization_id_fkey_9ee7b3df ON public.stock_counts USING btree (organization_id);

CREATE INDEX idx_stock_counts_stock_counts_warehouse_fk_d4429c22 ON public.stock_counts USING btree (organization_id, warehouse_id);

CREATE INDEX idx_stock_movements_stock_movements_organization_i_acd221e9 ON public.stock_movements USING btree (organization_id);

CREATE INDEX idx_stock_movements_stock_movements_product_fk_e4409181 ON public.stock_movements USING btree (organization_id, product_id);

CREATE INDEX idx_stock_movements_stock_movements_variant_fk_498d19a3 ON public.stock_movements USING btree (organization_id, variant_id);

CREATE INDEX idx_stock_movements_stock_movements_warehouse_fk_12662a12 ON public.stock_movements USING btree (organization_id, warehouse_id);

CREATE INDEX stock_movements_product_date_idx ON public.stock_movements USING btree (organization_id, warehouse_id, product_id, occurred_at DESC);

CREATE INDEX idx_stock_reservations_stock_reservations_organiza_da8b1b0c ON public.stock_reservations USING btree (organization_id);

CREATE INDEX idx_stock_reservations_stock_reservations_product__237fa380 ON public.stock_reservations USING btree (organization_id, product_id);

CREATE INDEX idx_stock_reservations_stock_reservations_variant__a0d7bc88 ON public.stock_reservations USING btree (organization_id, variant_id);

CREATE INDEX idx_stock_reservations_stock_reservations_warehous_f44a7569 ON public.stock_reservations USING btree (organization_id, warehouse_id);

CREATE INDEX idx_stock_transfers_stock_transfers_from_fk_581ea740 ON public.stock_transfers USING btree (organization_id, from_warehouse_id);

CREATE INDEX idx_stock_transfers_stock_transfers_organization_i_d42907e0 ON public.stock_transfers USING btree (organization_id);

CREATE INDEX idx_stock_transfers_stock_transfers_to_fk_d10b61f8 ON public.stock_transfers USING btree (organization_id, to_warehouse_id);

CREATE INDEX idx_stores_stores_organization_id_fkey_c455e3b8 ON public.stores USING btree (organization_id);

CREATE INDEX idx_subscriptions_subscriptions_organization_id_fk_a671b83c ON public.subscriptions USING btree (organization_id);

CREATE INDEX idx_suppliers_suppliers_organization_id_fkey_3fd7cf04 ON public.suppliers USING btree (organization_id);

CREATE INDEX idx_sync_conflicts_sync_conflicts_device_fk_d9e487dd ON public.sync_conflicts USING btree (organization_id, device_id);

CREATE INDEX idx_sync_conflicts_sync_conflicts_organization_id__a6734c3f ON public.sync_conflicts USING btree (organization_id);

CREATE INDEX idx_sync_cursors_sync_cursors_organization_id_fkey_ea2d7d08 ON public.sync_cursors USING btree (organization_id);

CREATE INDEX idx_sync_devices_sync_devices_device_fk_83878684 ON public.sync_devices USING btree (organization_id, device_id);

CREATE INDEX idx_sync_devices_sync_devices_organization_id_fkey_687848e7 ON public.sync_devices USING btree (organization_id);

CREATE INDEX idx_tax_rates_tax_rates_organization_id_fkey_28f069f6 ON public.tax_rates USING btree (organization_id);

CREATE INDEX idx_usage_counters_usage_counters_organization_id__ad71a4e3 ON public.usage_counters USING btree (organization_id);

CREATE INDEX idx_warehouses_warehouses_organization_id_fkey_ab4af292 ON public.warehouses USING btree (organization_id);

CREATE INDEX idx_warehouses_warehouses_store_fk_b1bb5d42 ON public.warehouses USING btree (organization_id, store_id);

CREATE INDEX idx_web_order_lines_web_order_lines_order_fk_f87548fb ON public.web_order_lines USING btree (organization_id, order_id);

CREATE INDEX idx_web_order_lines_web_order_lines_organization_i_d64b204d ON public.web_order_lines USING btree (organization_id);

CREATE INDEX idx_web_order_lines_web_order_lines_product_fk_3c1b8389 ON public.web_order_lines USING btree (organization_id, product_id);

CREATE INDEX idx_web_order_lines_web_order_lines_variant_fk_737be1a2 ON public.web_order_lines USING btree (organization_id, variant_id);

CREATE INDEX idx_web_orders_web_orders_address_fk_c36547e8 ON public.web_orders USING btree (organization_id, address_id);

CREATE INDEX idx_web_orders_web_orders_customer_fk_9e677d5a ON public.web_orders USING btree (organization_id, customer_id);

CREATE INDEX idx_web_orders_web_orders_organization_id_fkey_e76b3d1e ON public.web_orders USING btree (organization_id);

CREATE INDEX idx_web_orders_web_orders_store_fk_2e717d1b ON public.web_orders USING btree (organization_id, store_id);

CREATE INDEX web_orders_org_status_date_idx ON public.web_orders USING btree (organization_id, status, created_at DESC);

alter table public."audit_logs" enable row level security;

alter table public."brands" enable row level security;

alter table public."cart_lines" enable row level security;

alter table public."carts" enable row level security;

alter table public."cash_movements" enable row level security;

alter table public."categories" enable row level security;

alter table public."cloud_outbox" enable row level security;

alter table public."cod_collections" enable row level security;

alter table public."coupons" enable row level security;

alter table public."customer_addresses" enable row level security;

alter table public."customers" enable row level security;

alter table public."delivery_zones" enable row level security;

alter table public."devices" enable row level security;

alter table public."discounts_applied" enable row level security;

alter table public."entitlements" enable row level security;

alter table public."expenses" enable row level security;

alter table public."goods_receipts" enable row level security;

alter table public."media_assets" enable row level security;

alter table public."member_store_scopes" enable row level security;

alter table public."mutation_receipts" enable row level security;

alter table public."order_status_history" enable row level security;

alter table public."organization_members" enable row level security;

alter table public."organizations" enable row level security;

alter table public."payments" enable row level security;

alter table public."permissions" enable row level security;

alter table public."product_barcodes" enable row level security;

alter table public."product_images" enable row level security;

alter table public."product_prices" enable row level security;

alter table public."product_variants" enable row level security;

alter table public."products" enable row level security;

alter table public."promotions" enable row level security;

alter table public."purchase_order_lines" enable row level security;

alter table public."purchase_orders" enable row level security;

alter table public."receipts" enable row level security;

alter table public."refund_lines" enable row level security;

alter table public."refunds" enable row level security;

alter table public."register_sessions" enable row level security;

alter table public."registers" enable row level security;

alter table public."returns" enable row level security;

alter table public."role_permissions" enable row level security;

alter table public."roles" enable row level security;

alter table public."sale_lines" enable row level security;

alter table public."sales" enable row level security;

alter table public."schema_versions" enable row level security;

alter table public."shipping_methods" enable row level security;

alter table public."stock_balances" enable row level security;

alter table public."stock_count_lines" enable row level security;

alter table public."stock_counts" enable row level security;

alter table public."stock_movements" enable row level security;

alter table public."stock_reservations" enable row level security;

alter table public."stock_transfers" enable row level security;

alter table public."stores" enable row level security;

alter table public."subscriptions" enable row level security;

alter table public."suppliers" enable row level security;

alter table public."sync_conflicts" enable row level security;

alter table public."sync_cursors" enable row level security;

alter table public."sync_devices" enable row level security;

alter table public."tax_rates" enable row level security;

alter table public."usage_counters" enable row level security;

alter table public."warehouses" enable row level security;

alter table public."web_order_lines" enable row level security;

alter table public."web_orders" enable row level security;

create policy "audit_logs_select_admin" on public."audit_logs" as permissive for select to "authenticated" using ((((store_id IS NOT NULL) AND ( SELECT private.has_store_access(audit_logs.organization_id, audit_logs.store_id) AS has_store_access) AND ( SELECT private.has_org_role(audit_logs.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) OR ((store_id IS NULL) AND ( SELECT private.has_org_role(audit_logs.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role))));

create policy "brands_delete_admin" on public."brands" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(brands.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "brands_insert_manager" on public."brands" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(brands.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "brands_public_catalog" on public."brands" as permissive for select to "anon" using ((EXISTS ( SELECT 1
   FROM products p
  WHERE ((p.organization_id = brands.organization_id) AND (p.brand_id = brands.id) AND (p.is_public = true) AND (p.is_active = true) AND (p.deleted_at IS NULL)))));

create policy "brands_select_member" on public."brands" as permissive for select to "authenticated" using (( SELECT private.has_org_role(brands.organization_id, NULL::text[]) AS has_org_role));

create policy "brands_update_manager" on public."brands" as permissive for update to "authenticated" using (( SELECT private.has_org_role(brands.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(brands.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "cart_lines_delete_admin" on public."cart_lines" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(cart_lines.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "cart_lines_insert_manager" on public."cart_lines" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(cart_lines.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "cart_lines_select_member" on public."cart_lines" as permissive for select to "authenticated" using (( SELECT private.has_org_role(cart_lines.organization_id, NULL::text[]) AS has_org_role));

create policy "cart_lines_update_manager" on public."cart_lines" as permissive for update to "authenticated" using (( SELECT private.has_org_role(cart_lines.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(cart_lines.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "carts_delete_admin" on public."carts" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(carts.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "carts_insert_manager" on public."carts" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(carts.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "carts_select_member" on public."carts" as permissive for select to "authenticated" using (( SELECT private.has_org_role(carts.organization_id, NULL::text[]) AS has_org_role));

create policy "carts_update_manager" on public."carts" as permissive for update to "authenticated" using (( SELECT private.has_org_role(carts.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(carts.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "cash_movements_insert_allowed" on public."cash_movements" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(cash_movements.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "cash_movements_select_member" on public."cash_movements" as permissive for select to "authenticated" using (( SELECT private.has_org_role(cash_movements.organization_id, NULL::text[]) AS has_org_role));

create policy "categories_delete_admin" on public."categories" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(categories.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "categories_insert_manager" on public."categories" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(categories.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "categories_public_catalog" on public."categories" as permissive for select to "anon" using (((is_active = true) AND (EXISTS ( SELECT 1
   FROM products p
  WHERE ((p.organization_id = categories.organization_id) AND (p.category_id = categories.id) AND (p.is_public = true) AND (p.is_active = true) AND (p.deleted_at IS NULL))))));

create policy "categories_select_member" on public."categories" as permissive for select to "authenticated" using (( SELECT private.has_org_role(categories.organization_id, NULL::text[]) AS has_org_role));

create policy "categories_update_manager" on public."categories" as permissive for update to "authenticated" using (( SELECT private.has_org_role(categories.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(categories.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "cod_collections_insert_courier" on public."cod_collections" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(cod_collections.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text, 'courier'::text]) AS has_org_role));

create policy "cod_collections_select_member" on public."cod_collections" as permissive for select to "authenticated" using (( SELECT private.has_org_role(cod_collections.organization_id, NULL::text[]) AS has_org_role));

create policy "coupons_delete_admin" on public."coupons" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(coupons.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "coupons_insert_manager" on public."coupons" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(coupons.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "coupons_select_member" on public."coupons" as permissive for select to "authenticated" using (( SELECT private.has_org_role(coupons.organization_id, NULL::text[]) AS has_org_role));

create policy "coupons_update_manager" on public."coupons" as permissive for update to "authenticated" using (( SELECT private.has_org_role(coupons.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(coupons.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "customer_addresses_delete_admin" on public."customer_addresses" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(customer_addresses.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "customer_addresses_insert_manager" on public."customer_addresses" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(customer_addresses.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "customer_addresses_select_member" on public."customer_addresses" as permissive for select to "authenticated" using (( SELECT private.has_org_role(customer_addresses.organization_id, NULL::text[]) AS has_org_role));

create policy "customer_addresses_update_manager" on public."customer_addresses" as permissive for update to "authenticated" using (( SELECT private.has_org_role(customer_addresses.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(customer_addresses.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "customers_delete_admin" on public."customers" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(customers.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "customers_insert_manager" on public."customers" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(customers.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "customers_select_member" on public."customers" as permissive for select to "authenticated" using (( SELECT private.has_org_role(customers.organization_id, NULL::text[]) AS has_org_role));

create policy "customers_update_manager" on public."customers" as permissive for update to "authenticated" using (( SELECT private.has_org_role(customers.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(customers.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "delivery_zones_delete_admin" on public."delivery_zones" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(delivery_zones.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "delivery_zones_insert_manager" on public."delivery_zones" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(delivery_zones.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "delivery_zones_select_member" on public."delivery_zones" as permissive for select to "authenticated" using (( SELECT private.has_org_role(delivery_zones.organization_id, NULL::text[]) AS has_org_role));

create policy "delivery_zones_update_manager" on public."delivery_zones" as permissive for update to "authenticated" using (( SELECT private.has_org_role(delivery_zones.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(delivery_zones.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "devices_manage_admin" on public."devices" as permissive for all to "authenticated" using (( SELECT private.has_org_role(devices.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(devices.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "devices_select_scoped" on public."devices" as permissive for select to "authenticated" using ((((store_id IS NOT NULL) AND ( SELECT private.has_store_access(devices.organization_id, devices.store_id) AS has_store_access)) OR ((store_id IS NULL) AND ( SELECT private.has_org_role(devices.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role))));

create policy "discounts_insert_scoped" on public."discounts_applied" as permissive for insert to "authenticated" with check ((EXISTS ( SELECT 1
   FROM sales s
  WHERE ((s.organization_id = discounts_applied.organization_id) AND (s.id = discounts_applied.sale_id) AND private.has_store_access(s.organization_id, s.store_id)))));

create policy "discounts_select_scoped" on public."discounts_applied" as permissive for select to "authenticated" using ((EXISTS ( SELECT 1
   FROM sales s
  WHERE ((s.organization_id = discounts_applied.organization_id) AND (s.id = discounts_applied.sale_id) AND private.has_store_access(s.organization_id, s.store_id)))));

create policy "entitlements_delete_admin" on public."entitlements" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(entitlements.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "entitlements_insert_manager" on public."entitlements" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(entitlements.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "entitlements_select_member" on public."entitlements" as permissive for select to "authenticated" using (( SELECT private.has_org_role(entitlements.organization_id, NULL::text[]) AS has_org_role));

create policy "entitlements_update_manager" on public."entitlements" as permissive for update to "authenticated" using (( SELECT private.has_org_role(entitlements.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(entitlements.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "expenses_insert_scoped" on public."expenses" as permissive for insert to "authenticated" with check (((((store_id IS NOT NULL) AND ( SELECT private.has_store_access(expenses.organization_id, expenses.store_id) AS has_store_access)) OR ((store_id IS NULL) AND ( SELECT private.has_org_role(expenses.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role))) AND ( SELECT private.has_org_role(expenses.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "expenses_select_scoped" on public."expenses" as permissive for select to "authenticated" using ((((store_id IS NOT NULL) AND ( SELECT private.has_store_access(expenses.organization_id, expenses.store_id) AS has_store_access)) OR ((store_id IS NULL) AND ( SELECT private.has_org_role(expenses.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role))));

create policy "expenses_update_scoped" on public."expenses" as permissive for update to "authenticated" using (((((store_id IS NOT NULL) AND ( SELECT private.has_store_access(expenses.organization_id, expenses.store_id) AS has_store_access)) OR ((store_id IS NULL) AND ( SELECT private.has_org_role(expenses.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role))) AND ( SELECT private.has_org_role(expenses.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role))) with check (((((store_id IS NOT NULL) AND ( SELECT private.has_store_access(expenses.organization_id, expenses.store_id) AS has_store_access)) OR ((store_id IS NULL) AND ( SELECT private.has_org_role(expenses.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role))) AND ( SELECT private.has_org_role(expenses.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "goods_receipts_insert_scoped" on public."goods_receipts" as permissive for insert to "authenticated" with check ((( SELECT private.has_warehouse_access(goods_receipts.organization_id, goods_receipts.warehouse_id) AS has_warehouse_access) AND ( SELECT private.has_org_role(goods_receipts.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "goods_receipts_select_scoped" on public."goods_receipts" as permissive for select to "authenticated" using (( SELECT private.has_warehouse_access(goods_receipts.organization_id, goods_receipts.warehouse_id) AS has_warehouse_access));

create policy "media_assets_delete_admin" on public."media_assets" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(media_assets.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "media_assets_insert_manager" on public."media_assets" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(media_assets.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "media_assets_select_member" on public."media_assets" as permissive for select to "authenticated" using (( SELECT private.has_org_role(media_assets.organization_id, NULL::text[]) AS has_org_role));

create policy "media_assets_update_manager" on public."media_assets" as permissive for update to "authenticated" using (( SELECT private.has_org_role(media_assets.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(media_assets.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "member_store_scopes_delete_admin" on public."member_store_scopes" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(member_store_scopes.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "member_store_scopes_insert_manager" on public."member_store_scopes" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(member_store_scopes.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "member_store_scopes_select_member" on public."member_store_scopes" as permissive for select to "authenticated" using (( SELECT private.has_org_role(member_store_scopes.organization_id, NULL::text[]) AS has_org_role));

create policy "member_store_scopes_update_manager" on public."member_store_scopes" as permissive for update to "authenticated" using (( SELECT private.has_org_role(member_store_scopes.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(member_store_scopes.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "order_status_history_delete_admin" on public."order_status_history" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(order_status_history.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "order_status_history_insert_manager" on public."order_status_history" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(order_status_history.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "order_status_history_select_member" on public."order_status_history" as permissive for select to "authenticated" using (( SELECT private.has_org_role(order_status_history.organization_id, NULL::text[]) AS has_org_role));

create policy "order_status_history_update_manager" on public."order_status_history" as permissive for update to "authenticated" using (( SELECT private.has_org_role(order_status_history.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(order_status_history.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "members_delete_owner" on public."organization_members" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(organization_members.organization_id, ARRAY['owner'::text]) AS has_org_role));

create policy "members_insert_admin" on public."organization_members" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(organization_members.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "members_select_self_or_admin" on public."organization_members" as permissive for select to "authenticated" using (((firebase_uid = ( SELECT (auth.jwt() ->> 'sub'::text))) OR ( SELECT private.has_org_role(organization_members.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role)));

create policy "members_update_admin" on public."organization_members" as permissive for update to "authenticated" using (( SELECT private.has_org_role(organization_members.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(organization_members.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "organizations_public_catalog" on public."organizations" as permissive for select to "anon" using ((status = 'active'::text));

create policy "organizations_select_member" on public."organizations" as permissive for select to "authenticated" using (( SELECT private.has_org_role(organizations.id, NULL::text[]) AS has_org_role));

create policy "organizations_update_admin" on public."organizations" as permissive for update to "authenticated" using (( SELECT private.has_org_role(organizations.id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(organizations.id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "payments_insert_scoped" on public."payments" as permissive for insert to "authenticated" with check ((EXISTS ( SELECT 1
   FROM sales s
  WHERE ((s.organization_id = payments.organization_id) AND (s.id = payments.sale_id) AND private.has_store_access(s.organization_id, s.store_id)))));

create policy "payments_select_scoped" on public."payments" as permissive for select to "authenticated" using ((EXISTS ( SELECT 1
   FROM sales s
  WHERE ((s.organization_id = payments.organization_id) AND (s.id = payments.sale_id) AND private.has_store_access(s.organization_id, s.store_id)))));

create policy "permissions_read_authenticated" on public."permissions" as permissive for select to "authenticated" using (true);

create policy "product_barcodes_delete_admin" on public."product_barcodes" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(product_barcodes.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "product_barcodes_insert_manager" on public."product_barcodes" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(product_barcodes.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "product_barcodes_select_member" on public."product_barcodes" as permissive for select to "authenticated" using (( SELECT private.has_org_role(product_barcodes.organization_id, NULL::text[]) AS has_org_role));

create policy "product_barcodes_update_manager" on public."product_barcodes" as permissive for update to "authenticated" using (( SELECT private.has_org_role(product_barcodes.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(product_barcodes.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "product_images_delete_admin" on public."product_images" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(product_images.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "product_images_insert_manager" on public."product_images" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(product_images.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "product_images_select_member" on public."product_images" as permissive for select to "authenticated" using (( SELECT private.has_org_role(product_images.organization_id, NULL::text[]) AS has_org_role));

create policy "product_images_update_manager" on public."product_images" as permissive for update to "authenticated" using (( SELECT private.has_org_role(product_images.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(product_images.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "product_prices_delete_admin" on public."product_prices" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(product_prices.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "product_prices_insert_manager" on public."product_prices" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(product_prices.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "product_prices_public_catalog" on public."product_prices" as permissive for select to "anon" using (((valid_from <= now()) AND ((valid_until IS NULL) OR (valid_until > now())) AND (EXISTS ( SELECT 1
   FROM products p
  WHERE ((p.organization_id = product_prices.organization_id) AND (p.id = product_prices.product_id) AND (p.is_public = true) AND (p.is_active = true) AND (p.deleted_at IS NULL))))));

create policy "product_prices_select_member" on public."product_prices" as permissive for select to "authenticated" using (( SELECT private.has_org_role(product_prices.organization_id, NULL::text[]) AS has_org_role));

create policy "product_prices_update_manager" on public."product_prices" as permissive for update to "authenticated" using (( SELECT private.has_org_role(product_prices.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(product_prices.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "product_variants_delete_admin" on public."product_variants" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(product_variants.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "product_variants_insert_manager" on public."product_variants" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(product_variants.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "product_variants_select_member" on public."product_variants" as permissive for select to "authenticated" using (( SELECT private.has_org_role(product_variants.organization_id, NULL::text[]) AS has_org_role));

create policy "product_variants_update_manager" on public."product_variants" as permissive for update to "authenticated" using (( SELECT private.has_org_role(product_variants.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(product_variants.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "products_delete_admin" on public."products" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(products.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "products_insert_manager" on public."products" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(products.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "products_public_catalog" on public."products" as permissive for select to "anon" using (((is_public = true) AND (is_active = true) AND (deleted_at IS NULL) AND (EXISTS ( SELECT 1
   FROM organizations o
  WHERE ((o.id = products.organization_id) AND (o.status = 'active'::text))))));

create policy "products_select_member" on public."products" as permissive for select to "authenticated" using (( SELECT private.has_org_role(products.organization_id, NULL::text[]) AS has_org_role));

create policy "products_update_manager" on public."products" as permissive for update to "authenticated" using (( SELECT private.has_org_role(products.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(products.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "promotions_delete_admin" on public."promotions" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(promotions.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "promotions_insert_manager" on public."promotions" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(promotions.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "promotions_select_member" on public."promotions" as permissive for select to "authenticated" using (( SELECT private.has_org_role(promotions.organization_id, NULL::text[]) AS has_org_role));

create policy "promotions_update_manager" on public."promotions" as permissive for update to "authenticated" using (( SELECT private.has_org_role(promotions.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(promotions.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "purchase_order_lines_delete_admin" on public."purchase_order_lines" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(purchase_order_lines.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "purchase_order_lines_insert_scoped" on public."purchase_order_lines" as permissive for insert to "authenticated" with check ((EXISTS ( SELECT 1
   FROM purchase_orders p
  WHERE ((p.organization_id = purchase_order_lines.organization_id) AND (p.id = purchase_order_lines.purchase_order_id) AND (((p.store_id IS NOT NULL) AND private.has_store_access(p.organization_id, p.store_id)) OR ((p.store_id IS NULL) AND private.has_org_role(p.organization_id, ARRAY['owner'::text, 'admin'::text]))) AND private.has_org_role(p.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text])))));

create policy "purchase_order_lines_select_scoped" on public."purchase_order_lines" as permissive for select to "authenticated" using ((EXISTS ( SELECT 1
   FROM purchase_orders p
  WHERE ((p.organization_id = purchase_order_lines.organization_id) AND (p.id = purchase_order_lines.purchase_order_id) AND (((p.store_id IS NOT NULL) AND private.has_store_access(p.organization_id, p.store_id)) OR ((p.store_id IS NULL) AND private.has_org_role(p.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text])))))));

create policy "purchase_order_lines_update_scoped" on public."purchase_order_lines" as permissive for update to "authenticated" using ((EXISTS ( SELECT 1
   FROM purchase_orders p
  WHERE ((p.organization_id = purchase_order_lines.organization_id) AND (p.id = purchase_order_lines.purchase_order_id) AND (((p.store_id IS NOT NULL) AND private.has_store_access(p.organization_id, p.store_id)) OR ((p.store_id IS NULL) AND private.has_org_role(p.organization_id, ARRAY['owner'::text, 'admin'::text]))) AND private.has_org_role(p.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) with check ((EXISTS ( SELECT 1
   FROM purchase_orders p
  WHERE ((p.organization_id = purchase_order_lines.organization_id) AND (p.id = purchase_order_lines.purchase_order_id) AND (((p.store_id IS NOT NULL) AND private.has_store_access(p.organization_id, p.store_id)) OR ((p.store_id IS NULL) AND private.has_org_role(p.organization_id, ARRAY['owner'::text, 'admin'::text]))) AND private.has_org_role(p.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text])))));

create policy "purchase_orders_delete_admin" on public."purchase_orders" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(purchase_orders.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "purchase_orders_insert_scoped" on public."purchase_orders" as permissive for insert to "authenticated" with check (((((store_id IS NOT NULL) AND ( SELECT private.has_store_access(purchase_orders.organization_id, purchase_orders.store_id) AS has_store_access)) OR ((store_id IS NULL) AND ( SELECT private.has_org_role(purchase_orders.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role))) AND ( SELECT private.has_org_role(purchase_orders.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "purchase_orders_select_scoped" on public."purchase_orders" as permissive for select to "authenticated" using ((((store_id IS NOT NULL) AND ( SELECT private.has_store_access(purchase_orders.organization_id, purchase_orders.store_id) AS has_store_access)) OR ((store_id IS NULL) AND ( SELECT private.has_org_role(purchase_orders.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role))));

create policy "purchase_orders_update_scoped" on public."purchase_orders" as permissive for update to "authenticated" using (((((store_id IS NOT NULL) AND ( SELECT private.has_store_access(purchase_orders.organization_id, purchase_orders.store_id) AS has_store_access)) OR ((store_id IS NULL) AND ( SELECT private.has_org_role(purchase_orders.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role))) AND ( SELECT private.has_org_role(purchase_orders.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role))) with check (((((store_id IS NOT NULL) AND ( SELECT private.has_store_access(purchase_orders.organization_id, purchase_orders.store_id) AS has_store_access)) OR ((store_id IS NULL) AND ( SELECT private.has_org_role(purchase_orders.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role))) AND ( SELECT private.has_org_role(purchase_orders.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "receipts_insert_scoped" on public."receipts" as permissive for insert to "authenticated" with check ((EXISTS ( SELECT 1
   FROM sales s
  WHERE ((s.organization_id = receipts.organization_id) AND (s.id = receipts.sale_id) AND private.has_store_access(s.organization_id, s.store_id)))));

create policy "receipts_select_scoped" on public."receipts" as permissive for select to "authenticated" using ((EXISTS ( SELECT 1
   FROM sales s
  WHERE ((s.organization_id = receipts.organization_id) AND (s.id = receipts.sale_id) AND private.has_store_access(s.organization_id, s.store_id)))));

create policy "refund_lines_insert_scoped" on public."refund_lines" as permissive for insert to "authenticated" with check (((EXISTS ( SELECT 1
   FROM (refunds r
     JOIN sales s ON (((s.organization_id = r.organization_id) AND (s.id = r.sale_id))))
  WHERE ((r.organization_id = refund_lines.organization_id) AND (r.id = refund_lines.refund_id) AND private.has_store_access(s.organization_id, s.store_id)))) AND ( SELECT private.has_org_role(refund_lines.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "refund_lines_select_scoped" on public."refund_lines" as permissive for select to "authenticated" using ((EXISTS ( SELECT 1
   FROM (refunds r
     JOIN sales s ON (((s.organization_id = r.organization_id) AND (s.id = r.sale_id))))
  WHERE ((r.organization_id = refund_lines.organization_id) AND (r.id = refund_lines.refund_id) AND private.has_store_access(s.organization_id, s.store_id)))));

create policy "refunds_insert_manager_scoped" on public."refunds" as permissive for insert to "authenticated" with check (((EXISTS ( SELECT 1
   FROM sales s
  WHERE ((s.organization_id = refunds.organization_id) AND (s.id = refunds.sale_id) AND private.has_store_access(s.organization_id, s.store_id)))) AND ( SELECT private.has_org_role(refunds.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "refunds_select_scoped" on public."refunds" as permissive for select to "authenticated" using ((EXISTS ( SELECT 1
   FROM sales s
  WHERE ((s.organization_id = refunds.organization_id) AND (s.id = refunds.sale_id) AND private.has_store_access(s.organization_id, s.store_id)))));

create policy "register_sessions_insert_cashier" on public."register_sessions" as permissive for insert to "authenticated" with check (( SELECT private.has_store_access(register_sessions.organization_id, register_sessions.store_id) AS has_store_access));

create policy "register_sessions_select_scoped" on public."register_sessions" as permissive for select to "authenticated" using (( SELECT private.has_store_access(register_sessions.organization_id, register_sessions.store_id) AS has_store_access));

create policy "register_sessions_update_manager" on public."register_sessions" as permissive for update to "authenticated" using (( SELECT private.has_store_access(register_sessions.organization_id, register_sessions.store_id) AS has_store_access)) with check (( SELECT private.has_store_access(register_sessions.organization_id, register_sessions.store_id) AS has_store_access));

create policy "registers_delete_scoped" on public."registers" as permissive for delete to "authenticated" using ((( SELECT private.has_store_access(registers.organization_id, registers.store_id) AS has_store_access) AND ( SELECT private.has_org_role(registers.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role)));

create policy "registers_insert_scoped" on public."registers" as permissive for insert to "authenticated" with check ((( SELECT private.has_store_access(registers.organization_id, registers.store_id) AS has_store_access) AND ( SELECT private.has_org_role(registers.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "registers_select_scoped" on public."registers" as permissive for select to "authenticated" using (( SELECT private.has_store_access(registers.organization_id, registers.store_id) AS has_store_access));

create policy "registers_update_scoped" on public."registers" as permissive for update to "authenticated" using ((( SELECT private.has_store_access(registers.organization_id, registers.store_id) AS has_store_access) AND ( SELECT private.has_org_role(registers.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role))) with check ((( SELECT private.has_store_access(registers.organization_id, registers.store_id) AS has_store_access) AND ( SELECT private.has_org_role(registers.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "returns_insert_manager" on public."returns" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(returns.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "returns_select_member" on public."returns" as permissive for select to "authenticated" using (( SELECT private.has_org_role(returns.organization_id, NULL::text[]) AS has_org_role));

create policy "role_permissions_delete_admin" on public."role_permissions" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(role_permissions.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "role_permissions_insert_manager" on public."role_permissions" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(role_permissions.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "role_permissions_select_member" on public."role_permissions" as permissive for select to "authenticated" using (( SELECT private.has_org_role(role_permissions.organization_id, NULL::text[]) AS has_org_role));

create policy "role_permissions_update_manager" on public."role_permissions" as permissive for update to "authenticated" using (( SELECT private.has_org_role(role_permissions.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(role_permissions.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "roles_delete_admin" on public."roles" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(roles.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "roles_insert_manager" on public."roles" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(roles.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "roles_select_member" on public."roles" as permissive for select to "authenticated" using (( SELECT private.has_org_role(roles.organization_id, NULL::text[]) AS has_org_role));

create policy "roles_update_manager" on public."roles" as permissive for update to "authenticated" using (( SELECT private.has_org_role(roles.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(roles.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "sale_lines_insert_scoped" on public."sale_lines" as permissive for insert to "authenticated" with check ((EXISTS ( SELECT 1
   FROM sales s
  WHERE ((s.organization_id = sale_lines.organization_id) AND (s.id = sale_lines.sale_id) AND (s.status = 'draft'::text) AND private.has_store_access(s.organization_id, s.store_id)))));

create policy "sale_lines_select_scoped" on public."sale_lines" as permissive for select to "authenticated" using ((EXISTS ( SELECT 1
   FROM sales s
  WHERE ((s.organization_id = sale_lines.organization_id) AND (s.id = sale_lines.sale_id) AND private.has_store_access(s.organization_id, s.store_id)))));

create policy "sale_lines_update_scoped" on public."sale_lines" as permissive for update to "authenticated" using ((EXISTS ( SELECT 1
   FROM sales s
  WHERE ((s.organization_id = sale_lines.organization_id) AND (s.id = sale_lines.sale_id) AND (s.status = 'draft'::text) AND private.has_store_access(s.organization_id, s.store_id))))) with check ((EXISTS ( SELECT 1
   FROM sales s
  WHERE ((s.organization_id = sale_lines.organization_id) AND (s.id = sale_lines.sale_id) AND (s.status = 'draft'::text) AND private.has_store_access(s.organization_id, s.store_id)))));

create policy "sales_insert_scoped" on public."sales" as permissive for insert to "authenticated" with check (( SELECT private.has_store_access(sales.organization_id, sales.store_id) AS has_store_access));

create policy "sales_select_scoped" on public."sales" as permissive for select to "authenticated" using (( SELECT private.has_store_access(sales.organization_id, sales.store_id) AS has_store_access));

create policy "sales_update_draft_scoped" on public."sales" as permissive for update to "authenticated" using (((status = 'draft'::text) AND ( SELECT private.has_store_access(sales.organization_id, sales.store_id) AS has_store_access))) with check (((status = 'draft'::text) AND ( SELECT private.has_store_access(sales.organization_id, sales.store_id) AS has_store_access)));

create policy "shipping_methods_delete_admin" on public."shipping_methods" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(shipping_methods.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "shipping_methods_insert_manager" on public."shipping_methods" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(shipping_methods.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "shipping_methods_select_member" on public."shipping_methods" as permissive for select to "authenticated" using (( SELECT private.has_org_role(shipping_methods.organization_id, NULL::text[]) AS has_org_role));

create policy "shipping_methods_update_manager" on public."shipping_methods" as permissive for update to "authenticated" using (( SELECT private.has_org_role(shipping_methods.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(shipping_methods.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "stock_balances_select_scoped" on public."stock_balances" as permissive for select to "authenticated" using (( SELECT private.has_warehouse_access(stock_balances.organization_id, stock_balances.warehouse_id) AS has_warehouse_access));

create policy "stock_count_lines_insert_manager" on public."stock_count_lines" as permissive for insert to "authenticated" with check (((EXISTS ( SELECT 1
   FROM stock_counts c
  WHERE ((c.organization_id = stock_count_lines.organization_id) AND (c.id = stock_count_lines.stock_count_id) AND private.has_warehouse_access(c.organization_id, c.warehouse_id)))) AND ( SELECT private.has_org_role(stock_count_lines.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "stock_count_lines_select_scoped" on public."stock_count_lines" as permissive for select to "authenticated" using ((EXISTS ( SELECT 1
   FROM stock_counts c
  WHERE ((c.organization_id = stock_count_lines.organization_id) AND (c.id = stock_count_lines.stock_count_id) AND private.has_warehouse_access(c.organization_id, c.warehouse_id)))));

create policy "stock_count_lines_update_manager" on public."stock_count_lines" as permissive for update to "authenticated" using (((EXISTS ( SELECT 1
   FROM stock_counts c
  WHERE ((c.organization_id = stock_count_lines.organization_id) AND (c.id = stock_count_lines.stock_count_id) AND private.has_warehouse_access(c.organization_id, c.warehouse_id)))) AND ( SELECT private.has_org_role(stock_count_lines.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role))) with check (((EXISTS ( SELECT 1
   FROM stock_counts c
  WHERE ((c.organization_id = stock_count_lines.organization_id) AND (c.id = stock_count_lines.stock_count_id) AND private.has_warehouse_access(c.organization_id, c.warehouse_id)))) AND ( SELECT private.has_org_role(stock_count_lines.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "stock_counts_delete_admin" on public."stock_counts" as permissive for delete to "authenticated" using ((( SELECT private.has_warehouse_access(stock_counts.organization_id, stock_counts.warehouse_id) AS has_warehouse_access) AND ( SELECT private.has_org_role(stock_counts.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role)));

create policy "stock_counts_insert_manager" on public."stock_counts" as permissive for insert to "authenticated" with check ((( SELECT private.has_warehouse_access(stock_counts.organization_id, stock_counts.warehouse_id) AS has_warehouse_access) AND ( SELECT private.has_org_role(stock_counts.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "stock_counts_select_scoped" on public."stock_counts" as permissive for select to "authenticated" using (( SELECT private.has_warehouse_access(stock_counts.organization_id, stock_counts.warehouse_id) AS has_warehouse_access));

create policy "stock_counts_update_manager" on public."stock_counts" as permissive for update to "authenticated" using ((( SELECT private.has_warehouse_access(stock_counts.organization_id, stock_counts.warehouse_id) AS has_warehouse_access) AND ( SELECT private.has_org_role(stock_counts.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role))) with check ((( SELECT private.has_warehouse_access(stock_counts.organization_id, stock_counts.warehouse_id) AS has_warehouse_access) AND ( SELECT private.has_org_role(stock_counts.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "stock_movements_insert_scoped" on public."stock_movements" as permissive for insert to "authenticated" with check ((( SELECT private.has_warehouse_access(stock_movements.organization_id, stock_movements.warehouse_id) AS has_warehouse_access) AND ( SELECT private.has_org_role(stock_movements.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "stock_movements_select_scoped" on public."stock_movements" as permissive for select to "authenticated" using (( SELECT private.has_warehouse_access(stock_movements.organization_id, stock_movements.warehouse_id) AS has_warehouse_access));

create policy "stock_reservations_delete_admin" on public."stock_reservations" as permissive for delete to "authenticated" using ((( SELECT private.has_warehouse_access(stock_reservations.organization_id, stock_reservations.warehouse_id) AS has_warehouse_access) AND ( SELECT private.has_org_role(stock_reservations.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role)));

create policy "stock_reservations_insert_manager" on public."stock_reservations" as permissive for insert to "authenticated" with check ((( SELECT private.has_warehouse_access(stock_reservations.organization_id, stock_reservations.warehouse_id) AS has_warehouse_access) AND ( SELECT private.has_org_role(stock_reservations.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "stock_reservations_select_scoped" on public."stock_reservations" as permissive for select to "authenticated" using (( SELECT private.has_warehouse_access(stock_reservations.organization_id, stock_reservations.warehouse_id) AS has_warehouse_access));

create policy "stock_reservations_update_manager" on public."stock_reservations" as permissive for update to "authenticated" using ((( SELECT private.has_warehouse_access(stock_reservations.organization_id, stock_reservations.warehouse_id) AS has_warehouse_access) AND ( SELECT private.has_org_role(stock_reservations.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role))) with check ((( SELECT private.has_warehouse_access(stock_reservations.organization_id, stock_reservations.warehouse_id) AS has_warehouse_access) AND ( SELECT private.has_org_role(stock_reservations.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "stock_transfers_delete_admin" on public."stock_transfers" as permissive for delete to "authenticated" using ((( SELECT private.has_warehouse_access(stock_transfers.organization_id, stock_transfers.from_warehouse_id) AS has_warehouse_access) AND ( SELECT private.has_warehouse_access(stock_transfers.organization_id, stock_transfers.to_warehouse_id) AS has_warehouse_access) AND ( SELECT private.has_org_role(stock_transfers.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role)));

create policy "stock_transfers_insert_manager" on public."stock_transfers" as permissive for insert to "authenticated" with check ((( SELECT private.has_warehouse_access(stock_transfers.organization_id, stock_transfers.from_warehouse_id) AS has_warehouse_access) AND ( SELECT private.has_warehouse_access(stock_transfers.organization_id, stock_transfers.to_warehouse_id) AS has_warehouse_access) AND ( SELECT private.has_org_role(stock_transfers.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "stock_transfers_select_scoped" on public."stock_transfers" as permissive for select to "authenticated" using ((( SELECT private.has_warehouse_access(stock_transfers.organization_id, stock_transfers.from_warehouse_id) AS has_warehouse_access) AND ( SELECT private.has_warehouse_access(stock_transfers.organization_id, stock_transfers.to_warehouse_id) AS has_warehouse_access)));

create policy "stock_transfers_update_manager" on public."stock_transfers" as permissive for update to "authenticated" using ((( SELECT private.has_warehouse_access(stock_transfers.organization_id, stock_transfers.from_warehouse_id) AS has_warehouse_access) AND ( SELECT private.has_warehouse_access(stock_transfers.organization_id, stock_transfers.to_warehouse_id) AS has_warehouse_access) AND ( SELECT private.has_org_role(stock_transfers.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role))) with check ((( SELECT private.has_warehouse_access(stock_transfers.organization_id, stock_transfers.from_warehouse_id) AS has_warehouse_access) AND ( SELECT private.has_warehouse_access(stock_transfers.organization_id, stock_transfers.to_warehouse_id) AS has_warehouse_access) AND ( SELECT private.has_org_role(stock_transfers.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "stores_delete_admin" on public."stores" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(stores.organization_id, ARRAY['owner'::text]) AS has_org_role));

create policy "stores_insert_admin" on public."stores" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(stores.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "stores_select_scoped" on public."stores" as permissive for select to "authenticated" using (( SELECT private.has_store_access(stores.organization_id, stores.id) AS has_store_access));

create policy "stores_update_admin" on public."stores" as permissive for update to "authenticated" using (( SELECT private.has_org_role(stores.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(stores.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "subscriptions_delete_admin" on public."subscriptions" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(subscriptions.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "subscriptions_insert_manager" on public."subscriptions" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(subscriptions.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "subscriptions_select_member" on public."subscriptions" as permissive for select to "authenticated" using (( SELECT private.has_org_role(subscriptions.organization_id, NULL::text[]) AS has_org_role));

create policy "subscriptions_update_manager" on public."subscriptions" as permissive for update to "authenticated" using (( SELECT private.has_org_role(subscriptions.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(subscriptions.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "suppliers_delete_admin" on public."suppliers" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(suppliers.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "suppliers_insert_manager" on public."suppliers" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(suppliers.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "suppliers_select_member" on public."suppliers" as permissive for select to "authenticated" using (( SELECT private.has_org_role(suppliers.organization_id, NULL::text[]) AS has_org_role));

create policy "suppliers_update_manager" on public."suppliers" as permissive for update to "authenticated" using (( SELECT private.has_org_role(suppliers.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(suppliers.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "sync_conflicts_delete_admin" on public."sync_conflicts" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(sync_conflicts.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "sync_conflicts_insert_manager" on public."sync_conflicts" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(sync_conflicts.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "sync_conflicts_select_member" on public."sync_conflicts" as permissive for select to "authenticated" using (( SELECT private.has_org_role(sync_conflicts.organization_id, NULL::text[]) AS has_org_role));

create policy "sync_conflicts_update_manager" on public."sync_conflicts" as permissive for update to "authenticated" using (( SELECT private.has_org_role(sync_conflicts.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(sync_conflicts.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "sync_devices_delete_admin" on public."sync_devices" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(sync_devices.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "sync_devices_insert_manager" on public."sync_devices" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(sync_devices.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "sync_devices_select_member" on public."sync_devices" as permissive for select to "authenticated" using (( SELECT private.has_org_role(sync_devices.organization_id, NULL::text[]) AS has_org_role));

create policy "sync_devices_update_manager" on public."sync_devices" as permissive for update to "authenticated" using (( SELECT private.has_org_role(sync_devices.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(sync_devices.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "tax_rates_delete_admin" on public."tax_rates" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(tax_rates.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "tax_rates_insert_manager" on public."tax_rates" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(tax_rates.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "tax_rates_select_member" on public."tax_rates" as permissive for select to "authenticated" using (( SELECT private.has_org_role(tax_rates.organization_id, NULL::text[]) AS has_org_role));

create policy "tax_rates_update_manager" on public."tax_rates" as permissive for update to "authenticated" using (( SELECT private.has_org_role(tax_rates.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(tax_rates.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "usage_counters_delete_admin" on public."usage_counters" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(usage_counters.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "usage_counters_insert_manager" on public."usage_counters" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(usage_counters.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "usage_counters_select_member" on public."usage_counters" as permissive for select to "authenticated" using (( SELECT private.has_org_role(usage_counters.organization_id, NULL::text[]) AS has_org_role));

create policy "usage_counters_update_manager" on public."usage_counters" as permissive for update to "authenticated" using (( SELECT private.has_org_role(usage_counters.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(usage_counters.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "warehouses_delete_admin" on public."warehouses" as permissive for delete to "authenticated" using (((((store_id IS NOT NULL) AND ( SELECT private.has_store_access(warehouses.organization_id, warehouses.store_id) AS has_store_access)) OR ((store_id IS NULL) AND ( SELECT private.has_org_role(warehouses.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role))) AND ( SELECT private.has_org_role(warehouses.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role)));

create policy "warehouses_insert_scoped" on public."warehouses" as permissive for insert to "authenticated" with check (((((store_id IS NOT NULL) AND ( SELECT private.has_store_access(warehouses.organization_id, warehouses.store_id) AS has_store_access)) OR ((store_id IS NULL) AND ( SELECT private.has_org_role(warehouses.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role))) AND ( SELECT private.has_org_role(warehouses.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "warehouses_select_scoped" on public."warehouses" as permissive for select to "authenticated" using ((((store_id IS NOT NULL) AND ( SELECT private.has_store_access(warehouses.organization_id, warehouses.store_id) AS has_store_access)) OR ((store_id IS NULL) AND ( SELECT private.has_org_role(warehouses.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role))));

create policy "warehouses_update_scoped" on public."warehouses" as permissive for update to "authenticated" using (((((store_id IS NOT NULL) AND ( SELECT private.has_store_access(warehouses.organization_id, warehouses.store_id) AS has_store_access)) OR ((store_id IS NULL) AND ( SELECT private.has_org_role(warehouses.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role))) AND ( SELECT private.has_org_role(warehouses.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role))) with check (((((store_id IS NOT NULL) AND ( SELECT private.has_store_access(warehouses.organization_id, warehouses.store_id) AS has_store_access)) OR ((store_id IS NULL) AND ( SELECT private.has_org_role(warehouses.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role))) AND ( SELECT private.has_org_role(warehouses.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "web_order_lines_delete_admin" on public."web_order_lines" as permissive for delete to "authenticated" using (( SELECT private.has_org_role(web_order_lines.organization_id, ARRAY['owner'::text, 'admin'::text]) AS has_org_role));

create policy "web_order_lines_insert_manager" on public."web_order_lines" as permissive for insert to "authenticated" with check (( SELECT private.has_org_role(web_order_lines.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "web_order_lines_select_member" on public."web_order_lines" as permissive for select to "authenticated" using (( SELECT private.has_org_role(web_order_lines.organization_id, NULL::text[]) AS has_org_role));

create policy "web_order_lines_update_manager" on public."web_order_lines" as permissive for update to "authenticated" using (( SELECT private.has_org_role(web_order_lines.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) with check (( SELECT private.has_org_role(web_order_lines.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role));

create policy "web_orders_insert_manager" on public."web_orders" as permissive for insert to "authenticated" with check (((store_id IS NOT NULL) AND ( SELECT private.has_store_access(web_orders.organization_id, web_orders.store_id) AS has_store_access) AND ( SELECT private.has_org_role(web_orders.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "web_orders_select_scoped" on public."web_orders" as permissive for select to "authenticated" using (((customer_uid = ( SELECT (auth.jwt() ->> 'sub'::text))) OR ((store_id IS NOT NULL) AND ( SELECT private.has_store_access(web_orders.organization_id, web_orders.store_id) AS has_store_access)) OR ((assigned_courier_uid = ( SELECT (auth.jwt() ->> 'sub'::text))) AND ( SELECT private.has_org_role(web_orders.organization_id, ARRAY['courier'::text]) AS has_org_role))));

create policy "web_orders_update_scoped" on public."web_orders" as permissive for update to "authenticated" using ((((store_id IS NOT NULL) AND ( SELECT private.has_store_access(web_orders.organization_id, web_orders.store_id) AS has_store_access) AND ( SELECT private.has_org_role(web_orders.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) OR ((assigned_courier_uid = ( SELECT (auth.jwt() ->> 'sub'::text))) AND ( SELECT private.has_org_role(web_orders.organization_id, ARRAY['courier'::text]) AS has_org_role)))) with check ((((store_id IS NOT NULL) AND ( SELECT private.has_store_access(web_orders.organization_id, web_orders.store_id) AS has_store_access) AND ( SELECT private.has_org_role(web_orders.organization_id, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)) OR ((assigned_courier_uid = ( SELECT (auth.jwt() ->> 'sub'::text))) AND ( SELECT private.has_org_role(web_orders.organization_id, ARRAY['courier'::text]) AS has_org_role))));

grant select,insert,update,delete on all tables in schema public to authenticated;

revoke all on public.cloud_outbox,public.mutation_receipts,public.sync_cursors,public.schema_versions from anon,authenticated;

grant all on public.cloud_outbox,public.mutation_receipts,public.sync_cursors,public.schema_versions to service_role;

revoke insert,update,delete on public.permissions from authenticated;

revoke insert,update,delete on public.stock_balances from authenticated;

revoke insert,update,delete on public.audit_logs from authenticated;

revoke all on function public.bootstrap_organization(text,text,text) from public,anon,authenticated; grant execute on function public.bootstrap_organization(text,text,text) to service_role;

revoke all on function private.has_org_role(uuid,text[]) from public,anon; grant execute on function private.has_org_role(uuid,text[]) to authenticated,service_role;

revoke all on function private.has_store_access(uuid,uuid) from public,anon; grant execute on function private.has_store_access(uuid,uuid) to authenticated,service_role;

revoke all on function private.has_warehouse_access(uuid,uuid) from public,anon; grant execute on function private.has_warehouse_access(uuid,uuid) to authenticated,service_role;

revoke all on function private.set_updated_at() from public,anon,authenticated;

revoke all on function private.prevent_finalized_sale_mutation() from public,anon,authenticated;

revoke all on function private.reject_ledger_mutation() from public,anon,authenticated;

grant select on public.storefront_products to anon,authenticated;

grant select(id,currency,status) on public.organizations to anon;

grant select(id,organization_id,sku,name,description,category,category_id,brand_id,unit,unit_price_minor,is_public,is_active,deleted_at,created_at,updated_at) on public.products to anon;

grant select(id,organization_id,name,is_active) on public.categories to anon;

grant select(id,organization_id,name) on public.brands to anon;

grant select(organization_id,product_id,store_id,price_minor,valid_from,valid_until) on public.product_prices to anon;

insert into public.permissions(permission_key,module,description) values ('cash.manage','cash','Manage cash'),('customers.manage','customers','Manage customers'),('customers.read','customers','Read customers'),('devices.manage','devices','Manage devices'),('discount.apply','sales','Apply discounts'),('exports.manage','exports','Export data'),('media.manage','media','Manage media'),('members.manage','organization','Manage members'),('orders.manage','ecommerce','Manage orders'),('organization.manage','organization','Manage organization settings'),('payments.create','payments','Record payments'),('products.create','catalog','Create products'),('products.read','catalog','Read products'),('products.update','catalog','Update products'),('products.update_price','catalog','Change product prices'),('purchases.manage','purchases','Manage purchases'),('reports.read','reports','Read reports'),('roles.manage','organization','Manage roles'),('sales.create','sales','Create sales'),('sales.read','sales','Read sales'),('sales.refund','sales','Refund sales'),('stock.adjust','stock','Adjust stock'),('stock.read','stock','Read stock'),('stock.transfer','stock','Transfer stock'),('stores.manage','stores','Manage stores') on conflict do nothing;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values ('documents','documents',false,26214400,array['application/pdf','image/jpeg','image/png','image/webp','text/plain']) on conflict(id) do update set public=excluded.public,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values ('imports-exports','imports-exports',false,104857600,array['text/csv','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/pdf','application/zip']) on conflict(id) do update set public=excluded.public,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values ('organization-assets','organization-assets',false,10485760,array['image/jpeg','image/png','image/webp','image/svg+xml']) on conflict(id) do update set public=excluded.public,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values ('product-images','product-images',true,10485760,array['image/jpeg','image/png','image/webp','image/avif']) on conflict(id) do update set public=excluded.public,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values ('receipts','receipts',false,20971520,array['application/pdf','image/jpeg','image/png','image/webp']) on conflict(id) do update set public=excluded.public,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

create policy "documents_delete_admin" on storage."objects" as permissive for delete to "authenticated" using (((bucket_id = 'documents'::text) AND ((storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'::text) AND ( SELECT private.has_org_role(((storage.foldername(objects.name))[1])::uuid, ARRAY['owner'::text, 'admin'::text]) AS has_org_role)));

create policy "documents_insert_manager" on storage."objects" as permissive for insert to "authenticated" with check (((bucket_id = 'documents'::text) AND ((storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'::text) AND ( SELECT private.has_org_role(((storage.foldername(objects.name))[1])::uuid, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "documents_select_member" on storage."objects" as permissive for select to "authenticated" using (((bucket_id = 'documents'::text) AND ((storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'::text) AND ( SELECT private.has_org_role(((storage.foldername(objects.name))[1])::uuid, NULL::text[]) AS has_org_role)));

create policy "documents_update_manager" on storage."objects" as permissive for update to "authenticated" using (((bucket_id = 'documents'::text) AND ((storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'::text) AND ( SELECT private.has_org_role(((storage.foldername(objects.name))[1])::uuid, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role))) with check (((bucket_id = 'documents'::text) AND ((storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'::text) AND ( SELECT private.has_org_role(((storage.foldername(objects.name))[1])::uuid, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "imports-exports_delete_admin" on storage."objects" as permissive for delete to "authenticated" using (((bucket_id = 'imports-exports'::text) AND ((storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'::text) AND ( SELECT private.has_org_role(((storage.foldername(objects.name))[1])::uuid, ARRAY['owner'::text, 'admin'::text]) AS has_org_role)));

create policy "imports-exports_insert_manager" on storage."objects" as permissive for insert to "authenticated" with check (((bucket_id = 'imports-exports'::text) AND ((storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'::text) AND ( SELECT private.has_org_role(((storage.foldername(objects.name))[1])::uuid, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "imports-exports_select_member" on storage."objects" as permissive for select to "authenticated" using (((bucket_id = 'imports-exports'::text) AND ((storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'::text) AND ( SELECT private.has_org_role(((storage.foldername(objects.name))[1])::uuid, NULL::text[]) AS has_org_role)));

create policy "imports-exports_update_manager" on storage."objects" as permissive for update to "authenticated" using (((bucket_id = 'imports-exports'::text) AND ((storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'::text) AND ( SELECT private.has_org_role(((storage.foldername(objects.name))[1])::uuid, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role))) with check (((bucket_id = 'imports-exports'::text) AND ((storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'::text) AND ( SELECT private.has_org_role(((storage.foldername(objects.name))[1])::uuid, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "organization-assets_delete_admin" on storage."objects" as permissive for delete to "authenticated" using (((bucket_id = 'organization-assets'::text) AND ((storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'::text) AND ( SELECT private.has_org_role(((storage.foldername(objects.name))[1])::uuid, ARRAY['owner'::text, 'admin'::text]) AS has_org_role)));

create policy "organization-assets_insert_manager" on storage."objects" as permissive for insert to "authenticated" with check (((bucket_id = 'organization-assets'::text) AND ((storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'::text) AND ( SELECT private.has_org_role(((storage.foldername(objects.name))[1])::uuid, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "organization-assets_select_member" on storage."objects" as permissive for select to "authenticated" using (((bucket_id = 'organization-assets'::text) AND ((storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'::text) AND ( SELECT private.has_org_role(((storage.foldername(objects.name))[1])::uuid, NULL::text[]) AS has_org_role)));

create policy "organization-assets_update_manager" on storage."objects" as permissive for update to "authenticated" using (((bucket_id = 'organization-assets'::text) AND ((storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'::text) AND ( SELECT private.has_org_role(((storage.foldername(objects.name))[1])::uuid, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role))) with check (((bucket_id = 'organization-assets'::text) AND ((storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'::text) AND ( SELECT private.has_org_role(((storage.foldername(objects.name))[1])::uuid, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "product_images_delete_manager" on storage."objects" as permissive for delete to "authenticated" using (((bucket_id = 'product-images'::text) AND ((storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'::text) AND ( SELECT private.has_org_role(((storage.foldername(objects.name))[1])::uuid, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "product_images_update_manager" on storage."objects" as permissive for update to "authenticated" using (((bucket_id = 'product-images'::text) AND ((storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'::text) AND ( SELECT private.has_org_role(((storage.foldername(objects.name))[1])::uuid, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role))) with check (((bucket_id = 'product-images'::text) AND ((storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'::text) AND ( SELECT private.has_org_role(((storage.foldername(objects.name))[1])::uuid, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "product_images_upload_manager" on storage."objects" as permissive for insert to "authenticated" with check (((bucket_id = 'product-images'::text) AND ((storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'::text) AND ( SELECT private.has_org_role(((storage.foldername(objects.name))[1])::uuid, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "receipts_delete_admin" on storage."objects" as permissive for delete to "authenticated" using (((bucket_id = 'receipts'::text) AND ((storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'::text) AND ( SELECT private.has_org_role(((storage.foldername(objects.name))[1])::uuid, ARRAY['owner'::text, 'admin'::text]) AS has_org_role)));

create policy "receipts_insert_manager" on storage."objects" as permissive for insert to "authenticated" with check (((bucket_id = 'receipts'::text) AND ((storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'::text) AND ( SELECT private.has_org_role(((storage.foldername(objects.name))[1])::uuid, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

create policy "receipts_select_member" on storage."objects" as permissive for select to "authenticated" using (((bucket_id = 'receipts'::text) AND ((storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'::text) AND ( SELECT private.has_org_role(((storage.foldername(objects.name))[1])::uuid, NULL::text[]) AS has_org_role)));

create policy "receipts_update_manager" on storage."objects" as permissive for update to "authenticated" using (((bucket_id = 'receipts'::text) AND ((storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'::text) AND ( SELECT private.has_org_role(((storage.foldername(objects.name))[1])::uuid, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role))) with check (((bucket_id = 'receipts'::text) AND ((storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'::text) AND ( SELECT private.has_org_role(((storage.foldername(objects.name))[1])::uuid, ARRAY['owner'::text, 'admin'::text, 'manager'::text]) AS has_org_role)));

CREATE TRIGGER audit_logs_append_only BEFORE DELETE OR UPDATE ON audit_logs FOR EACH ROW EXECUTE FUNCTION private.reject_ledger_mutation();

CREATE TRIGGER audit_logs_set_updated_at BEFORE UPDATE ON audit_logs FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER brands_set_updated_at BEFORE UPDATE ON brands FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER cart_lines_set_updated_at BEFORE UPDATE ON cart_lines FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER carts_set_updated_at BEFORE UPDATE ON carts FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER cash_movements_append_only BEFORE DELETE OR UPDATE ON cash_movements FOR EACH ROW EXECUTE FUNCTION private.reject_ledger_mutation();

CREATE TRIGGER cash_movements_set_updated_at BEFORE UPDATE ON cash_movements FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER categories_set_updated_at BEFORE UPDATE ON categories FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER coupons_set_updated_at BEFORE UPDATE ON coupons FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER customer_addresses_set_updated_at BEFORE UPDATE ON customer_addresses FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER customers_set_updated_at BEFORE UPDATE ON customers FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER delivery_zones_set_updated_at BEFORE UPDATE ON delivery_zones FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER devices_set_updated_at BEFORE UPDATE ON devices FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER discounts_applied_append_only BEFORE DELETE OR UPDATE ON discounts_applied FOR EACH ROW EXECUTE FUNCTION private.reject_ledger_mutation();

CREATE TRIGGER discounts_applied_set_updated_at BEFORE UPDATE ON discounts_applied FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER entitlements_set_updated_at BEFORE UPDATE ON entitlements FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER goods_receipts_set_updated_at BEFORE UPDATE ON goods_receipts FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER media_assets_set_updated_at BEFORE UPDATE ON media_assets FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER member_store_scopes_set_updated_at BEFORE UPDATE ON member_store_scopes FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER mutation_receipts_set_updated_at BEFORE UPDATE ON mutation_receipts FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER order_status_history_set_updated_at BEFORE UPDATE ON order_status_history FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER organization_members_set_updated_at BEFORE UPDATE ON organization_members FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER organizations_set_updated_at BEFORE UPDATE ON organizations FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER payments_append_only BEFORE DELETE OR UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION private.reject_ledger_mutation();

CREATE TRIGGER payments_set_updated_at BEFORE UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER product_barcodes_set_updated_at BEFORE UPDATE ON product_barcodes FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER product_images_set_updated_at BEFORE UPDATE ON product_images FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER product_prices_set_updated_at BEFORE UPDATE ON product_prices FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER product_variants_set_updated_at BEFORE UPDATE ON product_variants FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER products_set_updated_at BEFORE UPDATE ON products FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER promotions_set_updated_at BEFORE UPDATE ON promotions FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER purchase_order_lines_set_updated_at BEFORE UPDATE ON purchase_order_lines FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER purchase_orders_set_updated_at BEFORE UPDATE ON purchase_orders FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER receipts_append_only BEFORE DELETE OR UPDATE ON receipts FOR EACH ROW EXECUTE FUNCTION private.reject_ledger_mutation();

CREATE TRIGGER receipts_set_updated_at BEFORE UPDATE ON receipts FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER refund_lines_append_only BEFORE DELETE OR UPDATE ON refund_lines FOR EACH ROW EXECUTE FUNCTION private.reject_ledger_mutation();

CREATE TRIGGER refund_lines_set_updated_at BEFORE UPDATE ON refund_lines FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER refunds_append_only BEFORE DELETE OR UPDATE ON refunds FOR EACH ROW EXECUTE FUNCTION private.reject_ledger_mutation();

CREATE TRIGGER refunds_set_updated_at BEFORE UPDATE ON refunds FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER register_sessions_set_updated_at BEFORE UPDATE ON register_sessions FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER registers_set_updated_at BEFORE UPDATE ON registers FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER role_permissions_set_updated_at BEFORE UPDATE ON role_permissions FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER roles_set_updated_at BEFORE UPDATE ON roles FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER sale_lines_prevent_finalized_mutation BEFORE DELETE OR UPDATE ON sale_lines FOR EACH ROW EXECUTE FUNCTION private.prevent_finalized_sale_mutation();

CREATE TRIGGER sale_lines_set_updated_at BEFORE UPDATE ON sale_lines FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER sales_prevent_finalized_mutation BEFORE DELETE OR UPDATE ON sales FOR EACH ROW EXECUTE FUNCTION private.prevent_finalized_sale_mutation();

CREATE TRIGGER sales_set_updated_at BEFORE UPDATE ON sales FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER shipping_methods_set_updated_at BEFORE UPDATE ON shipping_methods FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER stock_balances_set_updated_at BEFORE UPDATE ON stock_balances FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER stock_count_lines_set_updated_at BEFORE UPDATE ON stock_count_lines FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER stock_counts_set_updated_at BEFORE UPDATE ON stock_counts FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER stock_movements_append_only BEFORE DELETE OR UPDATE ON stock_movements FOR EACH ROW EXECUTE FUNCTION private.reject_ledger_mutation();

CREATE TRIGGER stock_movements_set_updated_at BEFORE UPDATE ON stock_movements FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER stock_reservations_set_updated_at BEFORE UPDATE ON stock_reservations FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER stock_transfers_set_updated_at BEFORE UPDATE ON stock_transfers FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER stores_set_updated_at BEFORE UPDATE ON stores FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER subscriptions_set_updated_at BEFORE UPDATE ON subscriptions FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER suppliers_set_updated_at BEFORE UPDATE ON suppliers FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER sync_conflicts_set_updated_at BEFORE UPDATE ON sync_conflicts FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER sync_cursors_set_updated_at BEFORE UPDATE ON sync_cursors FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER sync_devices_set_updated_at BEFORE UPDATE ON sync_devices FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER tax_rates_set_updated_at BEFORE UPDATE ON tax_rates FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER usage_counters_set_updated_at BEFORE UPDATE ON usage_counters FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER warehouses_set_updated_at BEFORE UPDATE ON warehouses FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER web_order_lines_set_updated_at BEFORE UPDATE ON web_order_lines FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER web_orders_set_updated_at BEFORE UPDATE ON web_orders FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

alter publication supabase_realtime add table public."categories";

alter publication supabase_realtime add table public."order_status_history";

alter publication supabase_realtime add table public."product_prices";

alter publication supabase_realtime add table public."product_variants";

alter publication supabase_realtime add table public."products";

alter publication supabase_realtime add table public."sales";

alter publication supabase_realtime add table public."stock_balances";

alter publication supabase_realtime add table public."stores";

alter publication supabase_realtime add table public."web_orders";

commit;

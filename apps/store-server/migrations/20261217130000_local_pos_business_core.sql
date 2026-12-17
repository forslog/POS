-- Local POS transactional business schema: warehouses, registers, catalog,
-- immutable stock ledger & projections, suppliers, purchase orders, stock counts,
-- register sessions, immutable sales & lines, returns, web orders, COD & reconciliations.
-- Applied exclusively by the migration owner role; runtime (pos_app) receives
-- least-privilege DML grants without DDL or mutation privileges on immutable ledgers.

-- Keep pos_tenants synchronized with pos_local_organizations so pos_outbox_events
-- and pos_inbox_events FK constraints hold for locally bootstrapped organizations.
INSERT INTO pos_tenants (id, name, currency)
SELECT o.id, o.name, 'DZD'
FROM pos_local_organizations o
ON CONFLICT (id) DO NOTHING;

GRANT SELECT, INSERT ON pos_tenants TO pos_app;

-- Stores: warehouses and registers
CREATE TABLE IF NOT EXISTS pos_local_warehouses (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL,
    store_id UUID NOT NULL,
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (organization_id, id),
    FOREIGN KEY (organization_id, store_id)
        REFERENCES pos_local_stores(organization_id, id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS pos_local_warehouses_default_uniq
    ON pos_local_warehouses(organization_id, store_id)
    WHERE is_default = TRUE;

CREATE TABLE IF NOT EXISTS pos_local_registers (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL,
    store_id UUID NOT NULL,
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (organization_id, id),
    FOREIGN KEY (organization_id, store_id)
        REFERENCES pos_local_stores(organization_id, id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS pos_local_registers_default_uniq
    ON pos_local_registers(organization_id, store_id)
    WHERE is_default = TRUE;

-- Backfill one default warehouse and one default register for existing stores.
INSERT INTO pos_local_warehouses (id, organization_id, store_id, name, is_default, is_active)
SELECT gen_random_uuid(), s.organization_id, s.id, 'Entrepôt principal', TRUE, TRUE
FROM pos_local_stores s
WHERE NOT EXISTS (
    SELECT 1 FROM pos_local_warehouses w
    WHERE w.organization_id = s.organization_id AND w.store_id = s.id AND w.is_default = TRUE
);

INSERT INTO pos_local_registers (id, organization_id, store_id, name, is_default, is_active)
SELECT gen_random_uuid(), s.organization_id, s.id, 'Caisse 1', TRUE, TRUE
FROM pos_local_stores s
WHERE NOT EXISTS (
    SELECT 1 FROM pos_local_registers r
    WHERE r.organization_id = s.organization_id AND r.store_id = s.id AND r.is_default = TRUE
);

-- Catalog: products & categories/taxes
CREATE TABLE IF NOT EXISTS pos_local_products (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL REFERENCES pos_local_organizations(id) ON DELETE CASCADE,
    sku TEXT NOT NULL CHECK (sku = upper(trim(sku)) AND length(sku) BETWEEN 1 AND 80),
    barcode TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 200),
    name_ar TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'Quincaillerie',
    description TEXT NOT NULL DEFAULT '',
    unit TEXT NOT NULL DEFAULT 'pièce',
    unit_price_minor BIGINT NOT NULL CHECK (unit_price_minor >= 0),
    cost_price_minor BIGINT NOT NULL DEFAULT 0 CHECK (cost_price_minor >= 0),
    tax_bps BIGINT NOT NULL DEFAULT 1900 CHECK (tax_bps BETWEEN 0 AND 10000),
    image_url TEXT,
    image_license_source TEXT,
    is_exact_photo BOOLEAN NOT NULL DEFAULT FALSE,
    allow_offline_sale BOOLEAN NOT NULL DEFAULT TRUE,
    is_public BOOLEAN NOT NULL DEFAULT TRUE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    version BIGINT NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (organization_id, id),
    UNIQUE (organization_id, sku)
);

CREATE UNIQUE INDEX IF NOT EXISTS pos_local_products_barcode_uniq
    ON pos_local_products(organization_id, barcode)
    WHERE length(trim(barcode)) > 0 AND is_active = TRUE;

CREATE INDEX IF NOT EXISTS pos_local_products_org_cat_idx
    ON pos_local_products(organization_id, category, name)
    WHERE is_active = TRUE;

-- Immutable stock movement ledger & balance projection
CREATE TABLE IF NOT EXISTS pos_local_stock_movements (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL,
    warehouse_id UUID NOT NULL,
    product_id UUID NOT NULL,
    delta DOUBLE PRECISION NOT NULL CHECK (delta <> 0),
    reason TEXT NOT NULL CHECK (
        reason IN (
            'purchase_receipt',
            'pos_sale',
            'web_reservation',
            'web_release',
            'return_restock',
            'adjustment',
            'transfer'
        )
    ),
    reference_type TEXT NOT NULL CHECK (
        reference_type IN ('pos_sale', 'web_order', 'return', 'manual', 'seed', 'stock_count', 'purchase_order')
    ),
    reference_id TEXT NOT NULL CHECK (length(trim(reference_id)) > 0),
    actor_user_id UUID REFERENCES pos_local_users(id) ON DELETE SET NULL,
    actor_uid TEXT NOT NULL,
    idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 4 AND 240),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (organization_id, idempotency_key),
    FOREIGN KEY (organization_id, warehouse_id)
        REFERENCES pos_local_warehouses(organization_id, id),
    FOREIGN KEY (organization_id, product_id)
        REFERENCES pos_local_products(organization_id, id)
);

CREATE INDEX IF NOT EXISTS pos_local_stock_movements_lookup_idx
    ON pos_local_stock_movements(organization_id, warehouse_id, product_id, created_at DESC);

CREATE TABLE IF NOT EXISTS pos_local_stock_balances (
    organization_id UUID NOT NULL,
    warehouse_id UUID NOT NULL,
    product_id UUID NOT NULL,
    quantity_on_hand DOUBLE PRECISION NOT NULL DEFAULT 0,
    quantity_reserved DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (quantity_reserved >= 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, warehouse_id, product_id),
    FOREIGN KEY (organization_id, warehouse_id)
        REFERENCES pos_local_warehouses(organization_id, id),
    FOREIGN KEY (organization_id, product_id)
        REFERENCES pos_local_products(organization_id, id)
);

-- Suppliers & purchase orders
CREATE TABLE IF NOT EXISTS pos_local_suppliers (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL REFERENCES pos_local_organizations(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
    contact_name TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    wilaya TEXT NOT NULL DEFAULT '',
    nif TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (organization_id, id)
);

CREATE TABLE IF NOT EXISTS pos_local_purchase_orders (
    id UUID PRIMARY KEY,
    po_number TEXT NOT NULL CHECK (length(trim(po_number)) > 0),
    organization_id UUID NOT NULL,
    store_id UUID NOT NULL,
    warehouse_id UUID NOT NULL,
    supplier_id UUID NOT NULL,
    supplier_name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ordered'
        CHECK (status IN ('draft', 'ordered', 'partially_received', 'received', 'cancelled')),
    total_cost_minor BIGINT NOT NULL DEFAULT 0 CHECK (total_cost_minor >= 0),
    note TEXT,
    cancellation_reason TEXT,
    created_by_user_id UUID REFERENCES pos_local_users(id) ON DELETE SET NULL,
    created_by_uid TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    received_at TIMESTAMPTZ,
    cancelled_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (organization_id, id),
    UNIQUE (organization_id, po_number),
    FOREIGN KEY (organization_id, store_id)
        REFERENCES pos_local_stores(organization_id, id),
    FOREIGN KEY (organization_id, warehouse_id)
        REFERENCES pos_local_warehouses(organization_id, id),
    FOREIGN KEY (organization_id, supplier_id)
        REFERENCES pos_local_suppliers(organization_id, id)
);

CREATE TABLE IF NOT EXISTS pos_local_purchase_order_lines (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL,
    purchase_order_id UUID NOT NULL,
    product_id UUID NOT NULL,
    snapshot_name TEXT NOT NULL,
    snapshot_sku TEXT NOT NULL,
    quantity DOUBLE PRECISION NOT NULL CHECK (quantity > 0),
    received_quantity DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (received_quantity >= 0),
    unit_cost_minor BIGINT NOT NULL CHECK (unit_cost_minor >= 0),
    FOREIGN KEY (organization_id, purchase_order_id)
        REFERENCES pos_local_purchase_orders(organization_id, id) ON DELETE CASCADE,
    FOREIGN KEY (organization_id, product_id)
        REFERENCES pos_local_products(organization_id, id)
);

-- Stock counts (inventaires)
CREATE TABLE IF NOT EXISTS pos_local_stock_counts (
    id UUID PRIMARY KEY,
    count_number TEXT NOT NULL,
    organization_id UUID NOT NULL,
    store_id UUID NOT NULL,
    warehouse_id UUID NOT NULL,
    status TEXT NOT NULL DEFAULT 'in_progress'
        CHECK (status IN ('in_progress', 'completed', 'cancelled')),
    notes TEXT,
    created_by_user_id UUID REFERENCES pos_local_users(id) ON DELETE SET NULL,
    created_by_uid TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at TIMESTAMPTZ,
    cancelled_at TIMESTAMPTZ,
    UNIQUE (organization_id, id),
    FOREIGN KEY (organization_id, store_id)
        REFERENCES pos_local_stores(organization_id, id),
    FOREIGN KEY (organization_id, warehouse_id)
        REFERENCES pos_local_warehouses(organization_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS pos_local_stock_counts_active_warehouse_uniq
    ON pos_local_stock_counts(organization_id, warehouse_id)
    WHERE status = 'in_progress';

CREATE TABLE IF NOT EXISTS pos_local_stock_count_lines (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL,
    stock_count_id UUID NOT NULL,
    product_id UUID NOT NULL,
    snapshot_sku TEXT NOT NULL,
    snapshot_name TEXT NOT NULL,
    expected_quantity DOUBLE PRECISION NOT NULL,
    counted_quantity DOUBLE PRECISION CHECK (counted_quantity IS NULL OR counted_quantity >= 0),
    note TEXT,
    UNIQUE (organization_id, stock_count_id, product_id),
    FOREIGN KEY (organization_id, stock_count_id)
        REFERENCES pos_local_stock_counts(organization_id, id) ON DELETE CASCADE,
    FOREIGN KEY (organization_id, product_id)
        REFERENCES pos_local_products(organization_id, id)
);

-- Register sessions & immutable POS sales
CREATE TABLE IF NOT EXISTS pos_local_register_sessions (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL,
    store_id UUID NOT NULL,
    register_id UUID NOT NULL,
    opened_by_user_id UUID REFERENCES pos_local_users(id) ON DELETE SET NULL,
    opened_by_uid TEXT NOT NULL,
    opened_by_name TEXT NOT NULL,
    opening_cash_minor BIGINT NOT NULL CHECK (opening_cash_minor >= 0),
    closing_cash_minor BIGINT CHECK (closing_cash_minor IS NULL OR closing_cash_minor >= 0),
    expected_cash_minor BIGINT,
    variance_minor BIGINT,
    variance_note TEXT,
    closed_by_user_id UUID REFERENCES pos_local_users(id) ON DELETE SET NULL,
    closed_by_uid TEXT,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
    opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    closed_at TIMESTAMPTZ,
    UNIQUE (organization_id, id),
    FOREIGN KEY (organization_id, store_id)
        REFERENCES pos_local_stores(organization_id, id),
    FOREIGN KEY (organization_id, register_id)
        REFERENCES pos_local_registers(organization_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS pos_local_register_sessions_open_uniq
    ON pos_local_register_sessions(organization_id, register_id)
    WHERE status = 'open';

CREATE TABLE IF NOT EXISTS pos_local_sales (
    id UUID PRIMARY KEY,
    receipt_number TEXT NOT NULL,
    organization_id UUID NOT NULL,
    store_id UUID NOT NULL,
    register_id UUID NOT NULL,
    session_id UUID NOT NULL,
    cashier_user_id UUID REFERENCES pos_local_users(id) ON DELETE SET NULL,
    cashier_uid TEXT NOT NULL,
    cashier_name TEXT NOT NULL,
    customer_id TEXT,
    customer_name TEXT,
    currency CHAR(3) NOT NULL DEFAULT 'DZD',
    payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'card', 'mixed')),
    amount_tendered_minor BIGINT NOT NULL CHECK (amount_tendered_minor >= 0),
    change_due_minor BIGINT NOT NULL CHECK (change_due_minor >= 0),
    subtotal_minor BIGINT NOT NULL CHECK (subtotal_minor >= 0),
    discount_minor BIGINT NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
    tax_minor BIGINT NOT NULL CHECK (tax_minor >= 0),
    total_minor BIGINT NOT NULL CHECK (total_minor >= 0),
    status TEXT NOT NULL DEFAULT 'completed' CHECK (status = 'completed'),
    idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 8 AND 200),
    payload_hash TEXT NOT NULL CHECK (length(trim(payload_hash)) > 0),
    finalized_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (organization_id, id),
    UNIQUE (organization_id, receipt_number),
    UNIQUE (organization_id, idempotency_key),
    FOREIGN KEY (organization_id, store_id)
        REFERENCES pos_local_stores(organization_id, id),
    FOREIGN KEY (organization_id, register_id)
        REFERENCES pos_local_registers(organization_id, id),
    FOREIGN KEY (organization_id, session_id)
        REFERENCES pos_local_register_sessions(organization_id, id)
);

CREATE INDEX IF NOT EXISTS pos_local_sales_store_time_idx
    ON pos_local_sales(organization_id, store_id, finalized_at DESC);

CREATE TABLE IF NOT EXISTS pos_local_sale_lines (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL,
    sale_id UUID NOT NULL,
    product_id UUID NOT NULL,
    snapshot_name TEXT NOT NULL,
    snapshot_sku TEXT NOT NULL,
    unit_price_minor BIGINT NOT NULL CHECK (unit_price_minor >= 0),
    quantity DOUBLE PRECISION NOT NULL CHECK (quantity > 0),
    tax_bps BIGINT NOT NULL DEFAULT 1900 CHECK (tax_bps BETWEEN 0 AND 10000),
    line_total_minor BIGINT NOT NULL CHECK (line_total_minor >= 0),
    FOREIGN KEY (organization_id, sale_id)
        REFERENCES pos_local_sales(organization_id, id),
    FOREIGN KEY (organization_id, product_id)
        REFERENCES pos_local_products(organization_id, id)
);

-- Returns & refunds (append-only financial return records after initial creation,
-- transitions update status/audit timestamps via controlled state columns)
CREATE TABLE IF NOT EXISTS pos_local_returns (
    id UUID PRIMARY KEY,
    return_number TEXT NOT NULL,
    organization_id UUID NOT NULL,
    store_id UUID NOT NULL,
    source_type TEXT NOT NULL CHECK (source_type IN ('pos_sale', 'web_order')),
    source_id UUID NOT NULL,
    source_reference TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'requested' CHECK (
        status IN (
            'requested',
            'under_review',
            'approved',
            'rejected',
            'awaiting_item',
            'received',
            'inspected',
            'refund_pending',
            'refunded',
            'restocked',
            'closed',
            'cancelled'
        )
    ),
    reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
    inspection_condition TEXT NOT NULL DEFAULT 'to_inspect'
        CHECK (inspection_condition IN ('resellable', 'damaged', 'incomplete', 'to_inspect')),
    refund_amount_minor BIGINT NOT NULL CHECK (refund_amount_minor >= 0),
    requires_approval BOOLEAN NOT NULL DEFAULT FALSE,
    approved_by_uid TEXT,
    refund_idempotency_key TEXT UNIQUE,
    refunded_at TIMESTAMPTZ,
    restocked_at TIMESTAMPTZ,
    created_by_user_id UUID REFERENCES pos_local_users(id) ON DELETE SET NULL,
    created_by_uid TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (organization_id, id),
    UNIQUE (organization_id, return_number),
    FOREIGN KEY (organization_id, store_id)
        REFERENCES pos_local_stores(organization_id, id)
);

CREATE TABLE IF NOT EXISTS pos_local_return_lines (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL,
    return_id UUID NOT NULL,
    product_id UUID NOT NULL,
    snapshot_name TEXT NOT NULL,
    quantity DOUBLE PRECISION NOT NULL CHECK (quantity > 0),
    unit_price_minor BIGINT NOT NULL CHECK (unit_price_minor >= 0),
    line_refund_minor BIGINT NOT NULL CHECK (line_refund_minor >= 0),
    FOREIGN KEY (organization_id, return_id)
        REFERENCES pos_local_returns(organization_id, id) ON DELETE CASCADE,
    FOREIGN KEY (organization_id, product_id)
        REFERENCES pos_local_products(organization_id, id)
);

-- Delivery zones, local/web orders, COD collections & reconciliations
CREATE TABLE IF NOT EXISTS pos_local_delivery_zones (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL,
    store_id UUID NOT NULL,
    wilaya TEXT NOT NULL,
    commune TEXT NOT NULL DEFAULT 'Toutes communes',
    fee_minor BIGINT NOT NULL CHECK (fee_minor >= 0),
    free_threshold_minor BIGINT CHECK (free_threshold_minor IS NULL OR free_threshold_minor >= 0),
    min_order_minor BIGINT NOT NULL DEFAULT 0 CHECK (min_order_minor >= 0),
    estimated_delay_label TEXT NOT NULL DEFAULT '24–48 h',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (organization_id, id),
    FOREIGN KEY (organization_id, store_id)
        REFERENCES pos_local_stores(organization_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS pos_local_web_orders (
    id UUID PRIMARY KEY,
    order_number TEXT NOT NULL,
    tracking_token TEXT NOT NULL,
    organization_id UUID NOT NULL,
    store_id UUID NOT NULL,
    customer_uid TEXT,
    customer_name TEXT NOT NULL,
    customer_phone TEXT NOT NULL,
    wilaya TEXT NOT NULL,
    commune TEXT NOT NULL,
    address_line TEXT NOT NULL,
    landmark TEXT,
    fulfillment_mode TEXT NOT NULL CHECK (fulfillment_mode IN ('home_delivery', 'click_and_collect')),
    payment_method TEXT NOT NULL DEFAULT 'cash_on_delivery',
    order_status TEXT NOT NULL DEFAULT 'placed' CHECK (
        order_status IN ('draft', 'placed', 'accepted', 'preparing', 'ready_for_dispatch', 'completed', 'cancelled', 'rejected')
    ),
    delivery_status TEXT NOT NULL DEFAULT 'scheduled' CHECK (
        delivery_status IN (
            'not_scheduled', 'scheduled', 'assigned', 'picked_up', 'in_transit',
            'out_for_delivery', 'delivered', 'delivery_failed', 'returned_to_store', 'return_in_progress'
        )
    ),
    payment_status TEXT NOT NULL DEFAULT 'pending_collection' CHECK (
        payment_status IN ('pending_collection', 'partially_collected', 'collected', 'collection_failed', 'refunded', 'cancelled')
    ),
    assigned_courier_uid TEXT,
    assigned_courier_name TEXT,
    subtotal_minor BIGINT NOT NULL CHECK (subtotal_minor >= 0),
    discount_minor BIGINT NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
    delivery_fee_minor BIGINT NOT NULL DEFAULT 0 CHECK (delivery_fee_minor >= 0),
    total_minor BIGINT NOT NULL CHECK (total_minor >= 0),
    cod_collected_minor BIGINT,
    currency CHAR(3) NOT NULL DEFAULT 'DZD',
    delivery_otp TEXT NOT NULL,
    timeline JSONB NOT NULL DEFAULT '[]'::jsonb,
    attempts JSONB NOT NULL DEFAULT '[]'::jsonb,
    idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 4 AND 200),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (organization_id, id),
    UNIQUE (organization_id, order_number),
    UNIQUE (organization_id, idempotency_key),
    FOREIGN KEY (organization_id, store_id)
        REFERENCES pos_local_stores(organization_id, id)
);

CREATE TABLE IF NOT EXISTS pos_local_web_order_lines (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL,
    order_id UUID NOT NULL,
    product_id UUID NOT NULL,
    snapshot_name TEXT NOT NULL,
    snapshot_sku TEXT NOT NULL,
    unit_price_minor BIGINT NOT NULL CHECK (unit_price_minor >= 0),
    quantity DOUBLE PRECISION NOT NULL CHECK (quantity > 0),
    line_total_minor BIGINT NOT NULL CHECK (line_total_minor >= 0),
    FOREIGN KEY (organization_id, order_id)
        REFERENCES pos_local_web_orders(organization_id, id) ON DELETE CASCADE,
    FOREIGN KEY (organization_id, product_id)
        REFERENCES pos_local_products(organization_id, id)
);

CREATE TABLE IF NOT EXISTS pos_local_courier_reconciliations (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL,
    store_id UUID NOT NULL,
    courier_uid TEXT NOT NULL,
    courier_name TEXT NOT NULL,
    expected_minor BIGINT NOT NULL CHECK (expected_minor >= 0),
    handed_over_minor BIGINT NOT NULL CHECK (handed_over_minor >= 0),
    variance_minor BIGINT NOT NULL,
    justification TEXT,
    verified_by_uid TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (organization_id, id),
    FOREIGN KEY (organization_id, store_id)
        REFERENCES pos_local_stores(organization_id, id)
);

CREATE TABLE IF NOT EXISTS pos_local_cod_collections (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL,
    store_id UUID NOT NULL,
    order_id UUID NOT NULL,
    order_number TEXT NOT NULL,
    courier_uid TEXT NOT NULL,
    courier_name TEXT NOT NULL,
    device_id TEXT NOT NULL,
    amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
    recipient_name TEXT NOT NULL,
    signature_sha256 TEXT NOT NULL,
    idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 8 AND 200),
    payload_hash TEXT NOT NULL,
    recorded_by_uid TEXT NOT NULL,
    collected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (organization_id, id),
    UNIQUE (organization_id, idempotency_key),
    FOREIGN KEY (organization_id, store_id)
        REFERENCES pos_local_stores(organization_id, id),
    FOREIGN KEY (organization_id, order_id)
        REFERENCES pos_local_web_orders(organization_id, id)
);

CREATE TABLE IF NOT EXISTS pos_local_courier_reconciliation_items (
    organization_id UUID NOT NULL,
    reconciliation_id UUID NOT NULL,
    collection_id UUID NOT NULL,
    PRIMARY KEY (organization_id, collection_id),
    FOREIGN KEY (organization_id, reconciliation_id)
        REFERENCES pos_local_courier_reconciliations(organization_id, id),
    FOREIGN KEY (organization_id, collection_id)
        REFERENCES pos_local_cod_collections(organization_id, id)
);

-- Financial & ledger immutability triggers
CREATE OR REPLACE FUNCTION pos_reject_immutable_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'ERR_IMMUTABLE_RECORD: % rows are append-only and cannot be modified or deleted', TG_TABLE_NAME
        USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_pos_local_sales_immutable ON pos_local_sales;
CREATE TRIGGER trg_pos_local_sales_immutable
    BEFORE UPDATE OR DELETE ON pos_local_sales
    FOR EACH ROW EXECUTE FUNCTION pos_reject_immutable_mutation();

DROP TRIGGER IF EXISTS trg_pos_local_sale_lines_immutable ON pos_local_sale_lines;
CREATE TRIGGER trg_pos_local_sale_lines_immutable
    BEFORE UPDATE OR DELETE ON pos_local_sale_lines
    FOR EACH ROW EXECUTE FUNCTION pos_reject_immutable_mutation();

DROP TRIGGER IF EXISTS trg_pos_local_stock_movements_immutable ON pos_local_stock_movements;
CREATE TRIGGER trg_pos_local_stock_movements_immutable
    BEFORE UPDATE OR DELETE ON pos_local_stock_movements
    FOR EACH ROW EXECUTE FUNCTION pos_reject_immutable_mutation();

DROP TRIGGER IF EXISTS trg_pos_local_cod_collections_immutable ON pos_local_cod_collections;
CREATE TRIGGER trg_pos_local_cod_collections_immutable
    BEFORE UPDATE OR DELETE ON pos_local_cod_collections
    FOR EACH ROW EXECUTE FUNCTION pos_reject_immutable_mutation();

-- Least-privilege runtime grants for pos_app
GRANT SELECT, INSERT, UPDATE ON
    pos_local_warehouses,
    pos_local_registers,
    pos_local_products,
    pos_local_stock_balances,
    pos_local_suppliers,
    pos_local_purchase_orders,
    pos_local_purchase_order_lines,
    pos_local_stock_counts,
    pos_local_stock_count_lines,
    pos_local_register_sessions,
    pos_local_returns,
    pos_local_return_lines,
    pos_local_delivery_zones,
    pos_local_web_orders,
    pos_local_web_order_lines
    TO pos_app;

-- Strictly append-only ledgers: no UPDATE, no DELETE
GRANT SELECT, INSERT ON
    pos_local_stock_movements,
    pos_local_sales,
    pos_local_sale_lines,
    pos_local_cod_collections,
    pos_local_courier_reconciliations,
    pos_local_courier_reconciliation_items
    TO pos_app;

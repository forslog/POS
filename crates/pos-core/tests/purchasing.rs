use pos_core::types::*;
use pos_core::*;
use serde_json::json;

fn member(id: &str, role: StaffRole, max_refund_minor: i64) -> OrganizationMember {
    OrganizationMember {
        id: id.to_string(),
        organization_id: "org-1".to_string(),
        auth_user_id: format!("uid-{id}"),
        display_name: format!("Membre {id}"),
        email: format!("{id}@test.dz"),
        role,
        store_ids: vec!["store-1".to_string()],
        max_discount_bps: 1000,
        max_refund_minor,
        is_active: true,
        updated_at: None,
    }
}

fn product(id: &str, cost: i64) -> Product {
    Product {
        id: id.to_string(),
        organization_id: "org-1".to_string(),
        sku: "SKU-1".to_string(),
        barcode: "6130001".to_string(),
        name: "Tube multicouche".to_string(),
        name_ar: String::new(),
        category: "Plomberie".to_string(),
        description: String::new(),
        unit: "pièce".to_string(),
        unit_price_minor: 1190,
        cost_price_minor: cost,
        tax_bps: 1900,
        image_url: None,
        image_license_source: None,
        is_exact_photo: false,
        allow_offline_sale: true,
        is_public: true,
        version: 1,
    }
}

fn sale(product_id: &str, total: i64, tax: i64, qty: f64) -> Sale {
    Sale {
        id: "sale-1".to_string(),
        receipt_number: "T-001".to_string(),
        organization_id: "org-1".to_string(),
        store_id: "store-1".to_string(),
        register_id: "reg-1".to_string(),
        session_id: "session-1".to_string(),
        cashier_uid: "uid-1".to_string(),
        cashier_name: String::new(),
        customer_id: None,
        customer_name: None,
        currency: "DZD".to_string(),
        payment_method: PaymentMethod::Cash,
        amount_tendered_minor: total,
        change_due_minor: 0,
        subtotal_minor: total,
        discount_minor: 0,
        tax_minor: tax,
        total_minor: total,
        status: SaleStatus::Completed,
        immutable: true,
        idempotency_key: "ik".to_string(),
        payload_hash: String::new(),
        lines: vec![SaleLine {
            id: "l1".to_string(),
            product_id: product_id.to_string(),
            snapshot_name: "Tube".to_string(),
            snapshot_sku: "SKU-1".to_string(),
            unit_price_minor: total / qty as i64,
            quantity: qty,
            line_total_minor: total,
        }],
        finalized_at: "2026-12-13T10:00:00Z".to_string(),
        sync_state: SyncState::Synced,
    }
}

#[test]
fn margin_report_missing_cost_is_not_invented() {
    let report = compute_sales_margin_report(
        &[sale("product-1", 11_900, 1_900, 1.0)],
        &[product("product-1", 0)],
    );
    assert_eq!(report.revenue_ht_minor, 10_000);
    assert_eq!(report.cogs_minor, 0);
    assert!(!report.cost_data_complete);
    assert_eq!(report.cost_missing_products, 1);
    assert_eq!(report.gross_margin_minor, 0);
    assert_eq!(report.margin_percent, 0.0);
}

#[test]
fn margin_report_with_real_cost() {
    let report = compute_sales_margin_report(
        &[sale("product-1", 11_900, 1_900, 1.0)],
        &[product("product-1", 4_000)],
    );
    assert!(report.cost_data_complete);
    assert_eq!(report.cost_missing_products, 0);
    assert_eq!(report.cogs_minor, 4_000);
    assert_eq!(report.gross_margin_minor, 6_000);
    assert_eq!(report.margin_percent, 60.0);
}

#[test]
fn margin_report_flags_product_missing_from_catalogue() {
    let report = compute_sales_margin_report(&[sale("missing-product", 11_900, 1_900, 1.0)], &[]);
    assert!(!report.cost_data_complete);
    assert_eq!(report.cost_missing_products, 1);
    assert_eq!(report.gross_margin_minor, 0);
}

fn movement(id: &str, delta: f64) -> StockMovement {
    StockMovement {
        id: id.to_string(),
        organization_id: "org-1".to_string(),
        warehouse_id: "warehouse-1".to_string(),
        product_id: "product-1".to_string(),
        delta,
        reason: StockMovementReason::PurchaseReceipt,
        reference_type: StockReferenceType::Manual,
        reference_id: "purchase-1".to_string(),
        actor_uid: "user-1".to_string(),
        idempotency_key: format!("key-{id}"),
        created_at: "2026-12-13T09:00:00Z".to_string(),
    }
}

fn web_order(status: OrderStatus, delivery: DeliveryStatus, qty: f64, total: i64) -> WebOrder {
    WebOrder {
        id: format!("ord-{qty}"),
        order_number: "CMD-1".to_string(),
        tracking_token: String::new(),
        organization_id: "org-1".to_string(),
        store_id: "store-1".to_string(),
        customer_uid: None,
        customer_name: "Client".to_string(),
        customer_phone: "0551".to_string(),
        wilaya: "Alger".to_string(),
        commune: "Hydra".to_string(),
        address_line: "Rue".to_string(),
        landmark: None,
        fulfillment_mode: FulfillmentMode::HomeDelivery,
        payment_method: "cash_on_delivery".to_string(),
        order_status: status,
        delivery_status: delivery,
        payment_status: PaymentStatus::PendingCollection,
        assigned_courier_uid: None,
        assigned_courier_name: None,
        subtotal_minor: total,
        discount_minor: 0,
        delivery_fee_minor: 0,
        total_minor: total,
        cod_collected_minor: None,
        currency: "DZD".to_string(),
        lines: vec![WebOrderLine {
            id: "wl".to_string(),
            product_id: "product-1".to_string(),
            snapshot_name: "Tube".to_string(),
            snapshot_sku: "SKU-1".to_string(),
            unit_price_minor: 1190,
            quantity: qty,
            line_total_minor: total,
        }],
        timeline: Vec::new(),
        attempts: Vec::new(),
        delivery_otp: String::new(),
        idempotency_key: "ik".to_string(),
        created_at: "2026-12-13T10:00:00Z".to_string(),
        updated_at: "2026-12-13T10:00:00Z".to_string(),
        sync_state: SyncState::Synced,
    }
}

#[test]
fn demand_analytics_separates_stock_active_and_delivered() {
    let p = product("product-1", 400);
    let movements = vec![
        movement("movement-in", 12.0),
        movement("movement-out", -3.0),
    ];
    let sale = sale("product-1", 3_570, 570, 3.0);
    let orders = vec![
        web_order(OrderStatus::Accepted, DeliveryStatus::Assigned, 4.0, 4_760),
        web_order(
            OrderStatus::Completed,
            DeliveryStatus::Delivered,
            2.0,
            2_380,
        ),
        web_order(
            OrderStatus::Cancelled,
            DeliveryStatus::NotScheduled,
            100.0,
            119_000,
        ),
    ];
    let analytics =
        compute_product_demand_profit_analytics(&[p], &movements, "warehouse-1", &[sale], &orders);
    let row = &analytics.rows[0];
    assert_eq!(row.available_stock, 9.0);
    assert_eq!(row.active_order_units, 4.0);
    assert_eq!(row.units_purchased, 5.0);
    assert_eq!(row.pos_order_frequency, 1);
    assert_eq!(row.web_order_frequency, 2);
    assert_eq!(row.total_order_frequency, 3);
    assert!(row.cost_data_complete);
    assert_eq!(row.revenue_ht_minor, 5_000);
    assert_eq!(row.cogs_minor, 2_000);
    assert_eq!(row.profit_minor, 3_000);
    assert_eq!(row.margin_percent, 60.0);
    assert_eq!(analytics.total_profit_minor, 3_000);
    assert_eq!(analytics.total_orders_count, 3);

    let rec = &analytics.recommendations[0];
    assert_eq!(rec.kind, RecommendationKind::ScaleWinner);
    assert_eq!(rec.priority, RecommendationPriority::Growth);
    assert_eq!(rec.recommended_increase_units, 5);
}

#[test]
fn create_and_update_product_records() {
    let actor = member("owner", StaffRole::Owner, 10_000_000);
    let input = CreateProductInput {
        id: "p-new".to_string(),
        organization_id: "org-1".to_string(),
        warehouse_id: "wh-1".to_string(),
        sku: " rob-001 ".to_string(),
        barcode: String::new(),
        name: " Mitigeur ".to_string(),
        name_ar: None,
        category: String::new(),
        description: String::new(),
        unit: String::new(),
        unit_price_minor: 125_000,
        cost_price_minor: 80_000,
        tax_bps: None,
        image_url: None,
        image_license_source: None,
        is_exact_photo: false,
        allow_offline_sale: true,
        is_public: true,
        initial_stock: Some(12.0),
        existing_products: Vec::new(),
        actor: actor.clone(),
        now_iso: "2026-12-14T10:00:00Z".to_string(),
    };
    let created = create_product_record(input.clone()).expect("create");
    assert_eq!(created.product.sku, "ROB-001");
    assert_eq!(created.product.barcode, "ROB-001"); // falls back to SKU
    assert_eq!(created.product.category, "Quincaillerie");
    assert_eq!(created.product.tax_bps, 1900);
    assert_eq!(created.initial_movement.as_ref().unwrap().delta, 12.0);
    assert_eq!(
        created.initial_movement.as_ref().unwrap().reason,
        StockMovementReason::PurchaseReceipt
    );

    // Duplicate SKU.
    let dup = CreateProductInput {
        existing_products: vec![created.product.clone()],
        ..input.clone()
    };
    assert_eq!(
        create_product_record(dup).unwrap_err().code,
        "ERR_DUPLICATE_SKU"
    );

    // Price change requires products.update_price (manager lacks it).
    let manager = member("manager", StaffRole::Manager, 2_000_000);
    let updated = update_product_record(UpdateProductInput {
        existing: created.product.clone(),
        patch: ProductPatch {
            unit_price_minor: Some(130_000),
            ..Default::default()
        },
        all_products: vec![created.product.clone()],
        actor: manager,
        now_iso: "2026-12-14T11:00:00Z".to_string(),
    });
    assert_eq!(updated.unwrap_err().code, "ERR_FORBIDDEN");

    let updated = update_product_record(UpdateProductInput {
        existing: created.product.clone(),
        patch: ProductPatch {
            unit_price_minor: Some(130_000),
            ..Default::default()
        },
        all_products: vec![created.product.clone()],
        actor: actor.clone(),
        now_iso: "2026-12-14T11:00:00Z".to_string(),
    })
    .expect("update");
    assert_eq!(updated.product.version, 2);
    assert_eq!(updated.product.unit_price_minor, 130_000);
}

fn purchase_order(status: PurchaseOrderStatus) -> PurchaseOrder {
    PurchaseOrder {
        id: "po-1".to_string(),
        po_number: "BC-2026-001".to_string(),
        organization_id: "org-1".to_string(),
        store_id: "store-1".to_string(),
        warehouse_id: "wh-1".to_string(),
        supplier_id: "sup-1".to_string(),
        supplier_name: "Fourniture DZ".to_string(),
        status,
        lines: vec![
            PurchaseOrderLine {
                id: Some("l1".to_string()),
                variant_id: None,
                product_id: "p1".to_string(),
                snapshot_name: "Tube".to_string(),
                snapshot_sku: "SKU-1".to_string(),
                quantity: 10.0,
                received_quantity: Some(0.0),
                unit_cost_minor: 500,
            },
            PurchaseOrderLine {
                id: Some("l2".to_string()),
                variant_id: None,
                product_id: "p2".to_string(),
                snapshot_name: "Joint".to_string(),
                snapshot_sku: "SKU-2".to_string(),
                quantity: 4.0,
                received_quantity: None,
                unit_cost_minor: 250,
            },
        ],
        total_cost_minor: 6_000,
        created_by_uid: "uid-owner".to_string(),
        created_at: "2026-12-14T09:00:00Z".to_string(),
        received_at: None,
        note: None,
        updated_at: None,
        cancellation_reason: None,
        cancelled_at: None,
    }
}

#[test]
fn receive_purchase_order_movements_and_guards() {
    let res = receive_purchase_order(ReceivePurchaseOrderInput {
        po: purchase_order(PurchaseOrderStatus::Ordered),
        actor: member("owner", StaffRole::Owner, 0),
        is_online: true,
        device_id: "dev-1".to_string(),
        now_iso: "2026-12-14T12:00:00Z".to_string(),
    })
    .expect("receive");
    assert_eq!(res.updated_po.status, PurchaseOrderStatus::Received);
    assert!(res.updated_po.received_at.is_some());
    assert_eq!(res.movements.len(), 2);
    assert_eq!(res.movements[0].delta, 10.0);
    assert_eq!(res.movements[1].idempotency_key, "po-rcpt-po-1-2");
    assert_eq!(res.outbox_event.status, OutboxStatus::Acked);
    assert_eq!(res.outbox_event.attempt_count, 1);

    let already = receive_purchase_order(ReceivePurchaseOrderInput {
        po: purchase_order(PurchaseOrderStatus::Received),
        actor: member("owner", StaffRole::Owner, 0),
        is_online: true,
        device_id: "dev-1".to_string(),
        now_iso: "2026-12-14T12:00:00Z".to_string(),
    })
    .unwrap_err();
    assert_eq!(already.code, "ERR_PO_ALREADY_RECEIVED");

    let cancelled = receive_purchase_order(ReceivePurchaseOrderInput {
        po: purchase_order(PurchaseOrderStatus::Cancelled),
        actor: member("owner", StaffRole::Owner, 0),
        is_online: false,
        device_id: "dev-1".to_string(),
        now_iso: "2026-12-14T12:00:00Z".to_string(),
    })
    .unwrap_err();
    assert_eq!(cancelled.code, "ERR_PO_CANCELLED");

    let offline = receive_purchase_order(ReceivePurchaseOrderInput {
        po: purchase_order(PurchaseOrderStatus::Ordered),
        actor: member("owner", StaffRole::Owner, 0),
        is_online: false,
        device_id: "dev-1".to_string(),
        now_iso: "2026-12-14T12:00:00Z".to_string(),
    })
    .expect("offline receive");
    assert_eq!(offline.outbox_event.status, OutboxStatus::Pending);
    assert_eq!(offline.outbox_event.attempt_count, 0);
}

#[test]
fn csv_content_escapes_and_bom() {
    let csv = generate_csv_content(
        &["Ref", "Nom"],
        &[
            vec![
                CsvCell::Text("SKU-1".into()),
                CsvCell::Text("Tube, \"XL\"".into()),
            ],
            vec![CsvCell::Text("SKU-2".into()), CsvCell::Int(42)],
            vec![CsvCell::Null, CsvCell::Bool(true)],
        ],
    );
    assert!(csv.starts_with('\u{feff}'));
    assert!(csv.contains("\"Tube, \"\"XL\"\"\""));
    assert!(csv.ends_with("\r\n"));
    assert_eq!(csv.matches("\r\n").count(), 4);
}

#[test]
fn workspace_backup_validation() {
    assert!(validate_workspace_backup(&json!(null)).is_err());
    assert!(validate_workspace_backup(
        &json!({"schemaVersion": 2, "products": [], "stockMovements": [], "sales": []})
    )
    .is_err());
    assert!(validate_workspace_backup(&json!({"schemaVersion": 1, "products": []})).is_err());
    let ok = validate_workspace_backup(
        &json!({"schemaVersion": 1, "products": [], "stockMovements": [], "sales": []}),
    );
    assert!(ok.is_ok());
}

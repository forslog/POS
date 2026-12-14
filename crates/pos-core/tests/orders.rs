use pos_core::types::*;
use pos_core::*;

fn member(
    id: &str,
    role: StaffRole,
    max_discount_bps: i64,
    max_refund_minor: i64,
) -> OrganizationMember {
    OrganizationMember {
        id: id.to_string(),
        organization_id: "org-1".to_string(),
        auth_user_id: format!("uid-{id}"),
        display_name: format!("Membre {id}"),
        email: format!("{id}@test.dz"),
        role,
        store_ids: vec!["store-1".to_string()],
        max_discount_bps,
        max_refund_minor,
        is_active: true,
        updated_at: None,
    }
}

fn owner() -> OrganizationMember {
    member("owner", StaffRole::Owner, 5000, 10_000_000)
}
fn cashier() -> OrganizationMember {
    member("cashier", StaffRole::Cashier, 500, 500_000)
}
fn courier() -> OrganizationMember {
    member("courier", StaffRole::Courier, 0, 0)
}

fn product(price: i64) -> Product {
    Product {
        id: "prod-1".to_string(),
        organization_id: "org-1".to_string(),
        sku: "SKU-1".to_string(),
        barcode: "6130001".to_string(),
        name: "Mitigeur".to_string(),
        name_ar: String::new(),
        category: "Robinetterie".to_string(),
        description: String::new(),
        unit: "pièce".to_string(),
        unit_price_minor: price,
        cost_price_minor: price / 2,
        tax_bps: 1900,
        image_url: None,
        image_license_source: None,
        is_exact_photo: false,
        allow_offline_sale: true,
        is_public: true,
        version: 1,
    }
}

fn zone(
    id: &str,
    wilaya: &str,
    commune: &str,
    fee: i64,
    free: Option<i64>,
    min: i64,
) -> DeliveryZone {
    DeliveryZone {
        id: id.to_string(),
        organization_id: "org-1".to_string(),
        store_id: "store-1".to_string(),
        wilaya: wilaya.to_string(),
        commune: commune.to_string(),
        fee_minor: fee,
        free_threshold_minor: free,
        min_order_minor: min,
        estimated_delay_label: "24–48 h".to_string(),
        is_active: true,
    }
}

fn placed_order(total: i64, otp: &str) -> WebOrder {
    WebOrder {
        id: "ord-1".to_string(),
        order_number: "CMD-2026-001".to_string(),
        tracking_token: "tok".to_string(),
        organization_id: "org-1".to_string(),
        store_id: "store-1".to_string(),
        customer_uid: None,
        customer_name: "Meriem Z".to_string(),
        customer_phone: "0551842210".to_string(),
        wilaya: "Alger".to_string(),
        commune: "Hydra".to_string(),
        address_line: "12 rue test".to_string(),
        landmark: None,
        fulfillment_mode: FulfillmentMode::HomeDelivery,
        payment_method: "cash_on_delivery".to_string(),
        order_status: OrderStatus::Placed,
        delivery_status: DeliveryStatus::Assigned,
        payment_status: PaymentStatus::PendingCollection,
        assigned_courier_uid: Some("uid-courier".to_string()),
        assigned_courier_name: Some("Membre courier".to_string()),
        subtotal_minor: total,
        discount_minor: 0,
        delivery_fee_minor: 0,
        total_minor: total,
        cod_collected_minor: None,
        currency: "DZD".to_string(),
        lines: vec![WebOrderLine {
            id: "wl-1".to_string(),
            product_id: "prod-1".to_string(),
            snapshot_name: "Mitigeur".to_string(),
            snapshot_sku: "SKU-1".to_string(),
            unit_price_minor: total,
            quantity: 1.0,
            line_total_minor: total,
        }],
        timeline: Vec::new(),
        attempts: Vec::new(),
        delivery_otp: otp.to_string(),
        idempotency_key: "idem-ord-1".to_string(),
        created_at: "2026-12-14T09:00:00Z".to_string(),
        updated_at: "2026-12-14T09:00:00Z".to_string(),
        sync_state: SyncState::Synced,
    }
}

#[test]
fn delivery_fee_rules() {
    let zones = vec![
        zone(
            "z1",
            "Alger",
            "Toutes communes",
            60_000,
            Some(500_000),
            100_000,
        ),
        zone("z2", "Alger", "Hydra", 40_000, None, 0),
    ];
    // Click & collect is always free with no zone.
    let (fee, zone) = calculate_delivery_fee(
        &zones,
        "store-1",
        "Alger",
        0,
        FulfillmentMode::ClickAndCollect,
        "",
    )
    .unwrap();
    assert_eq!(fee, 0);
    assert!(zone.is_none());

    // Commune-specific zone wins.
    let (fee, z) = calculate_delivery_fee(
        &zones,
        "store-1",
        "alger",
        50_000,
        FulfillmentMode::HomeDelivery,
        "Hydra",
    )
    .unwrap();
    assert_eq!(fee, 40_000);
    assert_eq!(z.unwrap().id, "z2");

    // Free above threshold on the generic zone.
    let (fee, _) = calculate_delivery_fee(
        &zones,
        "store-1",
        "Alger",
        600_000,
        FulfillmentMode::HomeDelivery,
        "Kouba",
    )
    .unwrap();
    assert_eq!(fee, 0);

    // Below minimum order on generic zone.
    let err = calculate_delivery_fee(
        &zones,
        "store-1",
        "Alger",
        50_000,
        FulfillmentMode::HomeDelivery,
        "Kouba",
    )
    .unwrap_err();
    assert_eq!(err.code, "ERR_MIN_ORDER_NOT_MET");

    // Unknown wilaya.
    let err = calculate_delivery_fee(
        &zones,
        "store-1",
        "Oran",
        600_000,
        FulfillmentMode::HomeDelivery,
        "",
    )
    .unwrap_err();
    assert_eq!(err.code, "ERR_ZONE_UNAVAILABLE");
}

#[test]
fn place_web_order_totals_and_validation() {
    let zones = vec![zone("z1", "Alger", "Toutes communes", 60_000, None, 0)];
    let input = PlaceWebOrderInput {
        order_id: "ord-9".to_string(),
        order_number: "CMD-9".to_string(),
        organization_id: "org-1".to_string(),
        store_id: "store-1".to_string(),
        customer_uid: None,
        customer_name: "  Meriem Zerrouki ".to_string(),
        customer_phone: "0551842210".to_string(),
        wilaya: "Alger".to_string(),
        commune: "Hydra".to_string(),
        address_line: "22 Chemin Sidi Yahia".to_string(),
        landmark: None,
        fulfillment_mode: FulfillmentMode::HomeDelivery,
        items: vec![PlaceWebOrderItem {
            product: product(480_000),
            quantity: 2.0,
        }],
        zones,
        idempotency_key: "idem-9".to_string(),
        now_iso: "2026-12-14T10:00:00Z".to_string(),
    };
    let res = place_web_order(input).expect("order");
    assert_eq!(res.order.subtotal_minor, 960_000);
    assert_eq!(res.order.delivery_fee_minor, 60_000);
    assert_eq!(res.order.total_minor, 1_020_000);
    assert_eq!(res.order.order_status, OrderStatus::Placed);
    assert_eq!(res.order.delivery_status, DeliveryStatus::Scheduled);
    assert_eq!(res.order.payment_status, PaymentStatus::PendingCollection);
    assert_eq!(res.order.sync_state, SyncState::PendingCloud);
    assert_eq!(res.order.customer_name, "Meriem Zerrouki");
    assert_eq!(res.order.timeline.len(), 1);
    assert_eq!(res.order.timeline[0].to_state, "placed");
    assert_eq!(res.order.delivery_otp.len(), 4);
    assert!(res.order.delivery_otp.bytes().all(|b| b.is_ascii_digit()));
    assert_eq!(res.order.tracking_token.len(), 24);
    assert_eq!(res.outbox_event.entity_type, OutboxEntityType::WebOrder);
    assert_eq!(res.outbox_event.status, OutboxStatus::Pending);

    // Validation errors.
    let mut bad = place_web_order_input_base();
    bad.customer_name = "   ".to_string();
    assert_eq!(place_web_order(bad).unwrap_err().code, "ERR_VALIDATION");

    let mut bad = place_web_order_input_base();
    bad.customer_phone = "123".to_string();
    assert_eq!(place_web_order(bad).unwrap_err().code, "ERR_VALIDATION");

    let mut bad = place_web_order_input_base();
    bad.items = Vec::new();
    assert_eq!(place_web_order(bad).unwrap_err().code, "ERR_EMPTY_CART");
}

fn place_web_order_input_base() -> PlaceWebOrderInput {
    PlaceWebOrderInput {
        order_id: "ord-b".to_string(),
        order_number: "CMD-B".to_string(),
        organization_id: "org-1".to_string(),
        store_id: "store-1".to_string(),
        customer_uid: None,
        customer_name: "Test".to_string(),
        customer_phone: "0551842210".to_string(),
        wilaya: "Alger".to_string(),
        commune: "Hydra".to_string(),
        address_line: "Adresse".to_string(),
        landmark: None,
        fulfillment_mode: FulfillmentMode::HomeDelivery,
        items: vec![PlaceWebOrderItem {
            product: product(100_000),
            quantity: 1.0,
        }],
        zones: vec![zone("z1", "Alger", "Toutes communes", 0, None, 0)],
        idempotency_key: "idem-b".to_string(),
        now_iso: "2026-12-14T10:00:00Z".to_string(),
    }
}

#[test]
fn order_and_delivery_transitions() {
    let order = placed_order(100_000, "1234");
    let accepted = transition_order_status(
        &order,
        OrderStatus::Accepted,
        &owner(),
        "2026-12-14T10:00:00Z",
        None,
    )
    .expect("accepted");
    assert_eq!(accepted.order_status, OrderStatus::Accepted);
    assert_eq!(accepted.timeline.len(), 1);
    assert_eq!(accepted.timeline[0].dimension, TimelineDimension::Order);

    let err = transition_order_status(
        &order,
        OrderStatus::Preparing,
        &owner(),
        "2026-12-14T10:00:00Z",
        None,
    )
    .unwrap_err();
    assert_eq!(err.code, "ERR_INVALID_ORDER_TRANSITION");

    // Courier scope: another courier cannot move this delivery.
    let other = member("courier2", StaffRole::Courier, 0, 0);
    let err = transition_delivery_status(
        &order,
        DeliveryStatus::PickedUp,
        &other,
        "2026-12-14T10:00:00Z",
        None,
    )
    .unwrap_err();
    assert_eq!(err.code, "ERR_COURIER_SCOPE");

    let picked = transition_delivery_status(
        &order,
        DeliveryStatus::PickedUp,
        &courier(),
        "2026-12-14T10:00:00Z",
        None,
    )
    .expect("picked");
    assert_eq!(picked.delivery_status, DeliveryStatus::PickedUp);

    let err = transition_delivery_status(
        &order,
        DeliveryStatus::Delivered,
        &courier(),
        "2026-12-14T10:00:00Z",
        None,
    )
    .unwrap_err();
    assert_eq!(err.code, "ERR_INVALID_DELIVERY_TRANSITION");

    assert!(valid_order_transitions(OrderStatus::Completed).is_empty());
    assert!(valid_delivery_transitions(DeliveryStatus::Delivered).is_empty());
}

fn cod_input(
    order: WebOrder,
    amount: i64,
    otp: &str,
    key: &str,
    existing: Vec<CodCollection>,
) -> RecordCodInput {
    RecordCodInput {
        order,
        courier: courier(),
        amount_minor: amount,
        recipient_name: "Meriem Z".to_string(),
        otp_input: otp.to_string(),
        signature_data_url: "data:image/png;base64,iVBORw0KGgo=".to_string(),
        device_id: "dev-1".to_string(),
        idempotency_key: key.to_string(),
        existing_collections: existing,
        is_online: true,
        now_iso: "2026-12-14T11:00:00Z".to_string(),
        now_ms: 1_700_000_000_000,
    }
}

#[test]
fn cod_collection_full_partial_replay_and_guards() {
    let order = placed_order(100_000, "4242");

    // Full collection.
    let res = record_cod_collection(cod_input(
        order.clone(),
        100_000,
        "4242",
        "cod-key-1",
        Vec::new(),
    ))
    .expect("cod");
    assert!(!res.replayed);
    assert_eq!(res.updated_order.payment_status, PaymentStatus::Collected);
    assert_eq!(res.updated_order.delivery_status, DeliveryStatus::Delivered);
    assert_eq!(res.updated_order.order_status, OrderStatus::Completed);
    assert_eq!(res.updated_order.attempts.len(), 1);
    assert_eq!(res.updated_order.attempts[0].otp_verified, Some(true));
    assert_eq!(res.collection.amount_minor, 100_000);

    // Idempotent replay with same key and payload.
    let replay = record_cod_collection(cod_input(
        order.clone(),
        100_000,
        "4242",
        "cod-key-1",
        vec![res.collection.clone()],
    ))
    .expect("replay");
    assert!(replay.replayed);
    assert_eq!(replay.collection.id, res.collection.id);

    // Conflict: same key, different amount.
    let err = record_cod_collection(cod_input(
        order.clone(),
        50_000,
        "4242",
        "cod-key-1",
        vec![res.collection.clone()],
    ))
    .unwrap_err();
    assert_eq!(err.code, "ERR_IDEMPOTENCY_CONFLICT");

    // Partial collection.
    let partial = record_cod_collection(cod_input(
        order.clone(),
        40_000,
        "4242",
        "cod-key-2",
        Vec::new(),
    ))
    .expect("partial");
    assert_eq!(
        partial.updated_order.payment_status,
        PaymentStatus::PartiallyCollected
    );

    // Amount above remaining balance.
    let err = record_cod_collection(cod_input(
        order.clone(),
        100_001,
        "4242",
        "cod-key-3",
        Vec::new(),
    ))
    .unwrap_err();
    assert_eq!(err.code, "ERR_INVALID_COD_AMOUNT");

    // Wrong OTP.
    let err = record_cod_collection(cod_input(
        order.clone(),
        100_000,
        "0000",
        "cod-key-4",
        Vec::new(),
    ))
    .unwrap_err();
    assert_eq!(err.code, "ERR_INVALID_DELIVERY_OTP");

    // Offline forbidden.
    let mut offline = cod_input(order.clone(), 100_000, "4242", "cod-key-5", Vec::new());
    offline.is_online = false;
    assert_eq!(
        record_cod_collection(offline).unwrap_err().code,
        "ERR_COD_ONLINE_REQUIRED"
    );

    // Cashier lacks cod.record_collection.
    let mut by_cashier = cod_input(order.clone(), 100_000, "4242", "cod-key-6", Vec::new());
    by_cashier.courier = cashier();
    assert_eq!(
        record_cod_collection(by_cashier).unwrap_err().code,
        "ERR_FORBIDDEN"
    );
}

#[test]
fn reconcile_courier_cash_rules() {
    let collections = vec![
        CodCollection {
            id: "c1".into(),
            organization_id: "org-1".into(),
            store_id: "store-1".into(),
            order_id: "o1".into(),
            order_number: "CMD-1".into(),
            courier_uid: "uid-courier".into(),
            courier_name: "Membre courier".into(),
            device_id: "d".into(),
            amount_minor: 30_000,
            idempotency_key: "k1".into(),
            payload_hash: "h".into(),
            reconciled: false,
            reconciliation_id: None,
            collected_at: "2026-12-14T10:00:00Z".into(),
            recipient_name: None,
            recorded_by_uid: None,
            signature_storage_path: None,
            signature_url: None,
        },
        CodCollection {
            id: "c2".into(),
            organization_id: "org-1".into(),
            store_id: "store-1".into(),
            order_id: "o2".into(),
            order_number: "CMD-2".into(),
            courier_uid: "uid-courier".into(),
            courier_name: "Membre courier".into(),
            device_id: "d".into(),
            amount_minor: 20_000,
            idempotency_key: "k2".into(),
            payload_hash: "h".into(),
            reconciled: true,
            reconciliation_id: Some("r0".into()),
            collected_at: "2026-12-14T10:00:00Z".into(),
            recipient_name: None,
            recorded_by_uid: None,
            signature_storage_path: None,
            signature_url: None,
        },
    ];

    let base = ReconcileCourierCashInput {
        id: "rec-1".to_string(),
        organization_id: "org-1".to_string(),
        store_id: "store-1".to_string(),
        courier_uid: "uid-courier".to_string(),
        courier_name: "Membre courier".to_string(),
        collections: collections.clone(),
        handed_over_minor: 30_000,
        justification: None,
        verified_by: member("manager", StaffRole::Manager, 1500, 2_000_000),
        now_iso: "2026-12-14T12:00:00Z".to_string(),
    };
    let rec = reconcile_courier_cash(base.clone()).expect("reconcile");
    assert_eq!(rec.expected_minor, 30_000);
    assert_eq!(rec.variance_minor, 0);
    assert_eq!(rec.collection_ids, vec!["c1".to_string()]);

    // Variance without justification.
    let mut short = base.clone();
    short.handed_over_minor = 25_000;
    assert_eq!(
        reconcile_courier_cash(short).unwrap_err().code,
        "ERR_VARIANCE_JUSTIFICATION_REQUIRED"
    );

    // With justification it passes.
    let mut justified = base.clone();
    justified.handed_over_minor = 25_000;
    justified.justification = Some("Manque constaté".to_string());
    let rec = reconcile_courier_cash(justified).expect("justified");
    assert_eq!(rec.variance_minor, -5_000);

    // Nothing pending for another courier.
    let mut none = base.clone();
    none.courier_uid = "uid-personne".to_string();
    assert_eq!(
        reconcile_courier_cash(none).unwrap_err().code,
        "ERR_NOTHING_TO_RECONCILE"
    );
}

#[test]
fn returns_flow_and_restock_gate() {
    let mut order = placed_order(100_000, "1234");
    order.payment_status = PaymentStatus::Collected;
    order.delivery_status = DeliveryStatus::Delivered;
    order.lines[0].quantity = 3.0;
    order.lines[0].unit_price_minor = 100_000;

    let input = CreateReturnRequestInput {
        return_id: "ret-1".to_string(),
        return_number: "RET-1".to_string(),
        source_type: ReturnSourceType::WebOrder,
        source_sale: None,
        source_order: Some(order.clone()),
        requested_items: vec![ReturnRequestItem {
            product_id: "prod-1".to_string(),
            quantity: 2.0,
        }],
        existing_returns: Vec::new(),
        reason: "Dimension non compatible".to_string(),
        actor_uid: "uid-cashier".to_string(),
        actor_member: Some(cashier()),
        now_iso: "2026-12-14T12:00:00Z".to_string(),
    };
    let ret = create_return_request(input).expect("return");
    assert_eq!(ret.refund_amount_minor, 200_000);
    assert_eq!(ret.status, ReturnStatus::Requested);
    assert!(!ret.requires_approval); // 200_000 <= cashier cap of 500_000

    // Quantity exceeded across existing returns.
    let mut input2 = CreateReturnRequestInput {
        return_id: "ret-2".to_string(),
        return_number: "RET-2".to_string(),
        source_type: ReturnSourceType::WebOrder,
        source_sale: None,
        source_order: Some(order.clone()),
        requested_items: vec![ReturnRequestItem {
            product_id: "prod-1".to_string(),
            quantity: 2.0,
        }],
        existing_returns: vec![ret.clone()],
        reason: "Retour suite".to_string(),
        actor_uid: "uid-cashier".to_string(),
        actor_member: Some(cashier()),
        now_iso: "2026-12-14T12:05:00Z".to_string(),
    };
    assert_eq!(
        create_return_request(input2.clone()).unwrap_err().code,
        "ERR_RETURN_QTY_EXCEEDED"
    );
    input2.requested_items[0].quantity = 1.0;
    assert!(create_return_request(input2).is_ok());

    // Approval requires sales.refund (owner has it, courier does not).
    let approved = process_return_step(ProcessReturnStepInput {
        ret: ret.clone(),
        next_status: ReturnStatus::Approved,
        actor: owner(),
        warehouse_id: "wh-1".to_string(),
        condition: None,
        now_iso: "2026-12-14T12:10:00Z".to_string(),
    })
    .expect("approved");
    assert_eq!(
        approved.updated_return.approved_by_uid.as_deref(),
        Some("uid-owner")
    );

    let err = process_return_step(ProcessReturnStepInput {
        ret: ret.clone(),
        next_status: ReturnStatus::Approved,
        actor: courier(),
        warehouse_id: "wh-1".to_string(),
        condition: None,
        now_iso: "2026-12-14T12:10:00Z".to_string(),
    })
    .unwrap_err();
    assert_eq!(err.code, "ERR_FORBIDDEN");

    // Restock blocked until inspected resellable.
    let err = process_return_step(ProcessReturnStepInput {
        ret: ret.clone(),
        next_status: ReturnStatus::Restocked,
        actor: owner(),
        warehouse_id: "wh-1".to_string(),
        condition: None,
        now_iso: "2026-12-14T12:15:00Z".to_string(),
    })
    .unwrap_err();
    assert_eq!(err.code, "ERR_NOT_RESELLABLE");

    let inspected = process_return_step(ProcessReturnStepInput {
        ret: approved.updated_return.clone(),
        next_status: ReturnStatus::Inspected,
        actor: owner(),
        warehouse_id: "wh-1".to_string(),
        condition: Some(InspectionCondition::Resellable),
        now_iso: "2026-12-14T12:20:00Z".to_string(),
    })
    .expect("inspected");
    let restocked = process_return_step(ProcessReturnStepInput {
        ret: inspected.updated_return,
        next_status: ReturnStatus::Restocked,
        actor: owner(),
        warehouse_id: "wh-1".to_string(),
        condition: None,
        now_iso: "2026-12-14T12:25:00Z".to_string(),
    })
    .expect("restocked");
    assert_eq!(restocked.restock_movements.len(), 1);
    assert_eq!(restocked.restock_movements[0].delta, 2.0);
    assert_eq!(
        restocked.restock_movements[0].reason,
        StockMovementReason::ReturnRestock
    );
}

#[test]
fn zone_and_member_upserts() {
    let zones = vec![zone("z1", "Alger", "Hydra", 40_000, None, 0)];
    let input = UpsertDeliveryZoneInput {
        zone_id: None,
        organization_id: "org-1".to_string(),
        store_id: "store-1".to_string(),
        wilaya: "alger".to_string(),
        commune: "Kouba".to_string(),
        fee_minor: 50_000,
        free_threshold_minor: None,
        min_order_minor: 0,
        estimated_delay_label: String::new(),
        is_active: true,
        existing_zones: zones.clone(),
        actor: owner(),
        now_iso: "2026-12-14T12:00:00Z".to_string(),
        now_ms: 42,
    };
    // Duplicate wilaya on same store (case-insensitive) is rejected.
    assert_eq!(
        upsert_delivery_zone(input).unwrap_err().code,
        "ERR_DUPLICATE_ZONE"
    );

    // Manager lacks deliveries.manage_zones.
    let mut by_manager = UpsertDeliveryZoneInput {
        wilaya: "Blida".to_string(),
        actor: member("manager", StaffRole::Manager, 1500, 2_000_000),
        ..UpsertDeliveryZoneInput {
            zone_id: None,
            organization_id: "org-1".to_string(),
            store_id: "store-1".to_string(),
            wilaya: "Blida".to_string(),
            commune: String::new(),
            fee_minor: 30_000,
            free_threshold_minor: None,
            min_order_minor: 0,
            estimated_delay_label: String::new(),
            is_active: true,
            existing_zones: zones.clone(),
            actor: owner(),
            now_iso: "2026-12-14T12:00:00Z".to_string(),
            now_ms: 43,
        }
    };
    assert_eq!(
        upsert_delivery_zone(by_manager.clone()).unwrap_err().code,
        "ERR_FORBIDDEN"
    );
    by_manager.actor = owner();
    let created = upsert_delivery_zone(by_manager).expect("zone");
    assert_eq!(created.zone.commune, "Toutes communes");
    assert_eq!(created.zone.estimated_delay_label, "24–48 h");
    assert_eq!(created.zones.len(), 2);

    // Members: duplicate email, owner attribution, last owner.
    let members = vec![owner(), cashier()];
    let base = UpsertOrganizationMemberInput {
        member_id: None,
        organization_id: "org-1".to_string(),
        display_name: "Nouveau".to_string(),
        email: "UPPER@Test.dz".to_string(),
        role: StaffRole::Cashier,
        store_ids: vec!["store-1".to_string()],
        max_discount_bps: 9_999,
        max_refund_minor: -5,
        is_active: true,
        existing_members: members.clone(),
        actor: owner(),
        now_iso: "2026-12-14T12:00:00Z".to_string(),
        now_ms: 7,
    };
    let created = upsert_organization_member(base.clone()).expect("member");
    assert_eq!(created.member.email, "upper@test.dz");
    assert_eq!(created.member.max_discount_bps, 5000); // clamped
    assert_eq!(created.member.max_refund_minor, 0); // clamped

    let mut dup = base.clone();
    dup.email = "OWNER@test.dz".to_string();
    assert_eq!(
        upsert_organization_member(dup).unwrap_err().code,
        "ERR_DUPLICATE_EMAIL"
    );

    let mut as_owner = base.clone();
    as_owner.role = StaffRole::Owner;
    as_owner.actor = member("admin", StaffRole::Admin, 2500, 5_000_000);
    assert_eq!(
        upsert_organization_member(as_owner).unwrap_err().code,
        "ERR_FORBIDDEN"
    );

    // Demoting the only owner is blocked.
    let mut demote = base.clone();
    demote.member_id = Some("owner".to_string());
    demote.email = "owner@test.dz".to_string();
    demote.role = StaffRole::Admin;
    assert_eq!(
        upsert_organization_member(demote).unwrap_err().code,
        "ERR_LAST_OWNER"
    );
}

#[test]
fn customer_addresses_add_remove() {
    let added = add_customer_address(
        &[],
        CustomerAddressPayload {
            label: "Domicile".to_string(),
            wilaya: "Alger".to_string(),
            commune: "Hydra".to_string(),
            address_line: "22 Chemin".to_string(),
            landmark: Some("  ".to_string()),
        },
        99,
    )
    .expect("address");
    assert_eq!(added.len(), 1);
    assert_eq!(added[0].id, "addr-99");
    assert_eq!(added[0].landmark, None);

    let removed = remove_customer_address(&added, "addr-99");
    assert!(removed.is_empty());

    let err = add_customer_address(
        &[],
        CustomerAddressPayload {
            label: String::new(),
            wilaya: "Alger".to_string(),
            commune: "Hydra".to_string(),
            address_line: "x".to_string(),
            landmark: None,
        },
        1,
    )
    .unwrap_err();
    assert_eq!(err.code, "ERR_VALIDATION");
}

#[test]
fn outbox_flush_never_fabricates_ack() {
    let events = vec![OutboxEvent {
        event_id: "evt-1".to_string(),
        organization_id: "org-1".to_string(),
        store_id: Some("store-1".to_string()),
        device_id: "d".to_string(),
        actor_uid: "u".to_string(),
        entity_type: OutboxEntityType::Sale,
        entity_id: "s1".to_string(),
        operation: "sale.finalized".to_string(),
        payload_version: 1,
        payload_hash: "h".to_string(),
        status: OutboxStatus::Pending,
        attempt_count: 0,
        last_error: None,
        created_at: "2026-12-14T10:00:00Z".to_string(),
    }];
    let flushed = flush_outbox_batch(&events);
    assert_eq!(flushed, events);
    assert_eq!(flushed[0].status, OutboxStatus::Pending);
}

//! Rust mirrors of the TypeScript domain tests
//! (`src/domain/rules.test.ts` + `tests/fixtures/domain.ts`).
//! Expected hashes/tax amounts were cross-checked against the TS
//! implementation executed under Node.

use pos_core::types::*;
use pos_core::*;

fn member(
    id: &str,
    role: StaffRole,
    max_discount_bps: i64,
    store_ids: &[&str],
) -> OrganizationMember {
    OrganizationMember {
        id: id.to_string(),
        organization_id: "org-selsebil".to_string(),
        auth_user_id: format!("uid-{id}"),
        display_name: format!("Membre {id}"),
        email: format!("{id}@selsebil.dz"),
        role,
        store_ids: store_ids.iter().map(|s| s.to_string()).collect(),
        max_discount_bps,
        max_refund_minor: 5_000_000,
        is_active: true,
        updated_at: None,
    }
}

fn owner() -> OrganizationMember {
    member(
        "mem-owner",
        StaffRole::Owner,
        5000,
        &["store-alger", "store-blida"],
    )
}

fn cashier() -> OrganizationMember {
    member("mem-cashier", StaffRole::Cashier, 500, &["store-alger"])
}

fn courier() -> OrganizationMember {
    member("mem-courier", StaffRole::Courier, 0, &["store-alger"])
}

fn product(id: &str, sku: &str, barcode: &str, name: &str, price: i64, tax_bps: i64) -> Product {
    Product {
        id: id.to_string(),
        organization_id: "org-selsebil".to_string(),
        sku: sku.to_string(),
        barcode: barcode.to_string(),
        name: name.to_string(),
        name_ar: String::new(),
        category: "Test".to_string(),
        description: String::new(),
        unit: "pièce".to_string(),
        unit_price_minor: price,
        cost_price_minor: price / 2,
        tax_bps,
        image_url: None,
        image_license_source: None,
        is_exact_photo: false,
        allow_offline_sale: true,
        is_public: true,
        version: 1,
    }
}

fn faucet() -> Product {
    product(
        "prod-faucet-brass",
        "ROB-LAIT-001",
        "6130001000011",
        "Mitigeur Lavabo Laiton",
        1_250_000,
        1900,
    )
}

fn seed_movement(product_id: &str, delta: f64) -> StockMovement {
    StockMovement {
        id: format!("seed-{product_id}"),
        organization_id: "org-selsebil".to_string(),
        warehouse_id: "wh-alger".to_string(),
        product_id: product_id.to_string(),
        delta,
        reason: StockMovementReason::PurchaseReceipt,
        reference_type: StockReferenceType::Seed,
        reference_id: "seed".to_string(),
        actor_uid: "uid-mem-owner".to_string(),
        idempotency_key: format!("seed-{product_id}-key"),
        created_at: "2026-12-11T08:00:00Z".to_string(),
    }
}

fn open_session() -> RegisterSession {
    RegisterSession {
        id: "sess-test-1".to_string(),
        organization_id: "org-selsebil".to_string(),
        store_id: "store-alger".to_string(),
        register_id: "reg-alger-1".to_string(),
        opened_by_uid: "uid-mem-owner".to_string(),
        opened_by_name: "Yacine Benali".to_string(),
        opening_cash_minor: 2_000_000,
        closing_cash_minor: None,
        expected_cash_minor: None,
        variance_minor: None,
        variance_note: None,
        status: RegisterSessionStatus::Open,
        opened_at: "2026-12-11T08:00:00Z".to_string(),
        closed_at: None,
    }
}

fn sale_input(
    actor: OrganizationMember,
    items: Vec<FinalizePosSaleItem>,
    tendered: i64,
) -> FinalizePosSaleInput {
    FinalizePosSaleInput {
        sale_id: "sale-unit-1".to_string(),
        receipt_number: "TK-9001".to_string(),
        organization_id: "org-selsebil".to_string(),
        store_id: "store-alger".to_string(),
        warehouse_id: "wh-alger".to_string(),
        register_id: "reg-alger-1".to_string(),
        session: Some(open_session()),
        actor,
        customer_id: None,
        customer_name: None,
        payment_method: PaymentMethod::Cash,
        amount_tendered_minor: tendered,
        discount_minor: 0,
        items,
        existing_sales: Vec::new(),
        stock_movements: vec![seed_movement("prod-faucet-brass", 100.0)],
        is_online: true,
        device_id: "pos-1".to_string(),
        idempotency_key: "idem-sale-1".to_string(),
        now_iso: "2026-12-11T10:00:00Z".to_string(),
    }
}

#[test]
fn deterministic_hash_matches_typescript() {
    assert_eq!(deterministic_hash(""), "bdcb81aee8d83");
    assert_eq!(deterministic_hash("abc"), "1099588f6f1534");
    assert_eq!(deterministic_hash("café"), "16404404a22a00");
    assert_eq!(
        deterministic_hash(
            "{\"storeId\":\"store-alger\",\"lines\":[[\"prod-faucet-brass\",2,1250000]],\"discountMinor\":0,\"totalMinor\":2500000,\"paymentMethod\":\"cash\"}"
        ),
        "1d05416b558ddb"
    );
}

#[test]
fn format_money_dzd_matches_fr_dz() {
    assert_eq!(format_money_dzd(0), "0 DZD");
    assert_eq!(format_money_dzd(1_250_000), "12\u{202f}500 DZD");
    assert_eq!(
        format_money_dzd(123_456_789),
        "1\u{202f}234\u{202f}567,89 DZD"
    );
    assert_eq!(format_money_dzd(-250), "-2,50 DZD");
    assert_eq!(format_money_dzd(5), "0,05 DZD");
}

#[test]
fn permissions_and_spaces_match_ts_table() {
    let owner = owner();
    assert!(has_permission(Some(&owner), Permission::SyncManage));
    assert!(has_permission(Some(&owner), Permission::SalesRefund));
    assert!(has_permission(Some(&owner), Permission::SignageView));
    assert!(has_permission(Some(&owner), Permission::SignageManage));

    let admin = member("mem-admin", StaffRole::Admin, 3000, &["store-alger"]);
    assert!(has_permission(Some(&admin), Permission::SignageView));
    assert!(has_permission(Some(&admin), Permission::SignageManage));

    let manager = member("mem-manager", StaffRole::Manager, 1000, &["store-alger"]);
    assert!(has_permission(Some(&manager), Permission::SignageView));
    assert!(!has_permission(Some(&manager), Permission::SignageManage));

    let cash = cashier();
    assert!(has_permission(Some(&cash), Permission::SalesCreate));
    assert!(!has_permission(Some(&cash), Permission::SalesRefund));
    assert!(!has_permission(Some(&cash), Permission::ProductsManage));

    let courier = courier();
    assert!(has_permission(
        Some(&courier),
        Permission::CodRecordCollection
    ));
    assert!(!has_permission(Some(&courier), Permission::PosAccess));
    assert!(!has_permission(None, Permission::SalesCreate));

    assert!(can_access_space(ActorRole::Cashier, AppSpace::Pos));
    assert!(!can_access_space(ActorRole::Cashier, AppSpace::Backoffice));
    assert!(can_access_space(ActorRole::Customer, AppSpace::Storefront));
    assert!(can_access_space(ActorRole::Guest, AppSpace::Client));
    assert!(can_access_space(ActorRole::Manager, AppSpace::Pos));
    assert!(!can_access_space(ActorRole::Admin, AppSpace::Pos));

    assert_eq!(
        get_default_space_for_role(ActorRole::Cashier),
        AppSpace::Pos
    );
    assert_eq!(
        get_default_space_for_role(ActorRole::Courier),
        AppSpace::Courier
    );
    assert_eq!(
        get_default_space_for_role(ActorRole::Owner),
        AppSpace::Backoffice
    );
    assert_eq!(
        get_default_space_for_role(ActorRole::Guest),
        AppSpace::Storefront
    );
}

#[test]
fn vat_breakdown_matches_ts_test() {
    let res = compute_inclusive_vat_breakdown(
        &[
            VatLineInput {
                id: "b-9".into(),
                unit_price_minor: 10_900,
                quantity: 1.0,
                tax_bps: 900,
            },
            VatLineInput {
                id: "a-19".into(),
                unit_price_minor: 11_900,
                quantity: 1.5,
                tax_bps: 1900,
            },
            VatLineInput {
                id: "c-0".into(),
                unit_price_minor: 5_000,
                quantity: 2.0,
                tax_bps: 0,
            },
        ],
        2_500,
    );
    assert_eq!(res.subtotal_minor, 38_750);
    assert_eq!(res.applied_discount_minor, 2_500);
    assert_eq!(res.total_minor, 36_250);
    assert_eq!(res.tax_minor, 3_508);

    let zero = compute_inclusive_vat_breakdown(&[], 500);
    assert_eq!(
        zero,
        VatBreakdown {
            subtotal_minor: 0,
            applied_discount_minor: 0,
            total_minor: 0,
            tax_minor: 0
        }
    );
}

#[test]
fn finalize_sale_creates_immutable_sale_and_stock_movement() {
    let faucet = faucet();
    let input = sale_input(
        cashier(),
        vec![FinalizePosSaleItem {
            product: faucet.clone(),
            quantity: 2.0,
        }],
        faucet.unit_price_minor * 2,
    );
    let res = finalize_pos_sale(input).expect("sale should finalize");

    assert_eq!(res.sale.status, SaleStatus::Completed);
    assert!(res.sale.immutable);
    assert_eq!(res.sale.total_minor, faucet.unit_price_minor * 2);
    assert_eq!(res.sale.tax_minor, 399_160);
    assert_eq!(res.sale.sync_state, SyncState::PendingServer);
    assert_eq!(res.sale.payload_hash, "1d05416b558ddb");
    assert_eq!(res.outbox_event.status, OutboxStatus::Pending);
    assert!(!res.replayed);

    let mut movements = vec![seed_movement("prod-faucet-brass", 100.0)];
    movements.extend(res.movements.iter().cloned());
    assert_eq!(
        compute_stock_balance(&movements, "wh-alger", "prod-faucet-brass"),
        98.0
    );

    // Absolute immutability for every role, owner included.
    let own = owner();
    assert_eq!(
        attempt_mutate_finalized_sale(&res.sale, &own)
            .unwrap_err()
            .code,
        "ERR_SALE_IMMUTABLE"
    );
    assert_eq!(
        attempt_delete_finalized_sale(&res.sale, &own)
            .unwrap_err()
            .code,
        "ERR_SALE_IMMUTABLE"
    );
}

#[test]
fn finalize_sale_idempotent_replay_and_conflict() {
    let faucet = faucet();
    let first = finalize_pos_sale(sale_input(
        cashier(),
        vec![FinalizePosSaleItem {
            product: faucet.clone(),
            quantity: 2.0,
        }],
        faucet.unit_price_minor * 2,
    ))
    .expect("first sale");

    let mut replay_input = sale_input(
        cashier(),
        vec![FinalizePosSaleItem {
            product: faucet.clone(),
            quantity: 2.0,
        }],
        faucet.unit_price_minor * 2,
    );
    replay_input.sale_id = "sale-unit-1b".to_string();
    replay_input.existing_sales = vec![first.sale.clone()];
    let replay = finalize_pos_sale(replay_input).expect("replay should succeed");
    assert!(replay.replayed);
    assert_eq!(replay.sale.id, first.sale.id);
    assert!(replay.movements.is_empty());

    let mut conflict_input = sale_input(
        cashier(),
        vec![FinalizePosSaleItem {
            product: faucet.clone(),
            quantity: 3.0,
        }],
        faucet.unit_price_minor * 3,
    );
    conflict_input.existing_sales = vec![first.sale.clone()];
    let err = finalize_pos_sale(conflict_input).unwrap_err();
    assert_eq!(err.code, "ERR_IDEMPOTENCY_CONFLICT");
}

#[test]
fn finalize_sale_business_errors() {
    let faucet = faucet();

    // Insufficient tender (cash).
    let err = finalize_pos_sale(sale_input(
        cashier(),
        vec![FinalizePosSaleItem {
            product: faucet.clone(),
            quantity: 1.0,
        }],
        faucet.unit_price_minor - 1,
    ))
    .unwrap_err();
    assert_eq!(err.code, "ERR_INSUFFICIENT_TENDER");

    // No open session.
    let mut no_session = sale_input(
        cashier(),
        vec![FinalizePosSaleItem {
            product: faucet.clone(),
            quantity: 1.0,
        }],
        faucet.unit_price_minor,
    );
    no_session.session = None;
    assert_eq!(
        finalize_pos_sale(no_session).unwrap_err().code,
        "ERR_NO_OPEN_SESSION"
    );

    // Empty cart.
    let mut empty = sale_input(cashier(), Vec::new(), faucet.unit_price_minor);
    empty.items = Vec::new();
    assert_eq!(finalize_pos_sale(empty).unwrap_err().code, "ERR_EMPTY_CART");

    // Discount cap: cashier is capped at 5 %.
    let mut capped = sale_input(
        cashier(),
        vec![FinalizePosSaleItem {
            product: faucet.clone(),
            quantity: 1.0,
        }],
        faucet.unit_price_minor,
    );
    capped.discount_minor = 100_000; // 8 % of 1 250 000 > 5 % cap
    assert_eq!(
        finalize_pos_sale(capped).unwrap_err().code,
        "ERR_DISCOUNT_CAP_EXCEEDED"
    );

    // Negative discount.
    let mut negative = sale_input(
        cashier(),
        vec![FinalizePosSaleItem {
            product: faucet.clone(),
            quantity: 1.0,
        }],
        faucet.unit_price_minor,
    );
    negative.discount_minor = -1;
    assert_eq!(
        finalize_pos_sale(negative).unwrap_err().code,
        "ERR_NEGATIVE_DISCOUNT"
    );

    // Insufficient stock while online.
    let mut low_stock = sale_input(
        cashier(),
        vec![FinalizePosSaleItem {
            product: faucet.clone(),
            quantity: 101.0,
        }],
        faucet.unit_price_minor * 101,
    );
    low_stock.stock_movements = vec![seed_movement("prod-faucet-brass", 100.0)];
    assert_eq!(
        finalize_pos_sale(low_stock).unwrap_err().code,
        "ERR_INSUFFICIENT_STOCK"
    );
}

#[test]
fn offline_sale_allowed_only_when_product_opted_in() {
    let mut item_product = faucet();
    item_product.allow_offline_sale = true;
    let mut input = sale_input(
        cashier(),
        vec![FinalizePosSaleItem {
            product: item_product,
            quantity: 5.0,
        }],
        1_250_000 * 5,
    );
    input.is_online = false;
    input.stock_movements = vec![seed_movement("prod-faucet-brass", 0.0)];
    assert!(finalize_pos_sale(input).is_ok());

    let mut strict = faucet();
    strict.allow_offline_sale = false;
    let mut input = sale_input(
        cashier(),
        vec![FinalizePosSaleItem {
            product: strict,
            quantity: 5.0,
        }],
        1_250_000 * 5,
    );
    input.is_online = false;
    input.stock_movements = vec![seed_movement("prod-faucet-brass", 0.0)];
    assert_eq!(
        finalize_pos_sale(input).unwrap_err().code,
        "ERR_INSUFFICIENT_STOCK"
    );
}

#[test]
fn stock_balance_uses_three_decimal_rounding() {
    let movements = vec![
        seed_movement("prod-faucet-brass", 0.1),
        seed_movement("prod-faucet-brass", 0.2),
    ];
    assert_eq!(
        compute_stock_balance(&movements, "wh-alger", "prod-faucet-brass"),
        0.3
    );
    assert_eq!(
        compute_stock_balance(&movements, "wh-blida", "prod-faucet-brass"),
        0.0
    );
}

#[test]
fn scan_resolution_plain_json_url_and_ambiguity() {
    let products = vec![
        faucet(),
        product(
            "prod-other",
            "ROB-LAIT-002",
            "6130001000028",
            "Autre",
            480_000,
            1900,
        ),
    ];
    assert_eq!(
        resolve_product_from_scan(&products, "6130001000011").map(|p| p.id.as_str()),
        Some("prod-faucet-brass")
    );
    assert_eq!(
        resolve_product_from_scan(&products, "rob-lait-001").map(|p| p.id.as_str()),
        Some("prod-faucet-brass")
    );
    assert_eq!(
        resolve_product_from_scan(&products, "{\"sku\":\"ROB-LAIT-002\"}").map(|p| p.id.as_str()),
        Some("prod-other")
    );
    assert_eq!(
        resolve_product_from_scan(&products, "https://shop.local/p?barcode=6130001000028")
            .map(|p| p.id.as_str()),
        Some("prod-other")
    );
    assert!(resolve_product_from_scan(&products, "   ").is_none());
    assert!(resolve_product_from_scan(&products, "INCONNU").is_none());

    let duplicated = vec![
        faucet(),
        product(
            "prod-copy",
            "ROB-LAIT-001",
            "6130001000011",
            "Copie",
            100,
            1900,
        ),
    ];
    assert!(resolve_product_from_scan(&duplicated, "6130001000011").is_none());
}

#[test]
fn duplicate_scan_burst_window() {
    let last = LastScan {
        code: "6130001000011".to_string(),
        at_ms: 1_000,
    };
    assert!(should_ignore_duplicate_scan_burst(
        Some(&last),
        "6130001000011",
        1_050,
        120
    ));
    assert!(!should_ignore_duplicate_scan_burst(
        Some(&last),
        "6130001000011",
        1_200,
        120
    ));
    assert!(!should_ignore_duplicate_scan_burst(
        Some(&last),
        "AUTRE",
        1_050,
        120
    ));
    assert!(!should_ignore_duplicate_scan_burst(
        None,
        "6130001000011",
        1_050,
        120
    ));
}

#[test]
fn sanitize_shop_config_enforces_permission_and_limits() {
    let current = ShopBrandConfig {
        shop_name: "Boutique".to_string(),
        tagline: String::new(),
        logo_url: String::new(),
        wilaya: "Alger".to_string(),
        commune: "Alger Centre".to_string(),
        address: String::new(),
        phone: String::new(),
        email: String::new(),
        nif: String::new(),
        rc: String::new(),
        receipt_header_note: String::new(),
        receipt_footer_note: String::new(),
        show_logo_on_receipt: false,
        updated_at: String::new(),
    };

    let patch = ShopConfigPatch {
        shop_name: Some("  Maison Test  ".to_string()),
        ..Default::default()
    };
    // Cashier lacks store.manage.
    assert_eq!(
        sanitize_shop_config(&patch, &current, &cashier(), "2026-12-14T00:00:00Z")
            .unwrap_err()
            .code,
        "ERR_FORBIDDEN"
    );
    let ok = sanitize_shop_config(&patch, &current, &owner(), "2026-12-14T00:00:00Z")
        .expect("owner may configure shop");
    assert_eq!(ok.shop_name, "Maison Test");
    assert_eq!(ok.updated_at, "2026-12-14T00:00:00Z");

    let bad_logo = ShopConfigPatch {
        logo_url: Some("http://evil.example/logo.png".to_string()),
        ..Default::default()
    };
    assert_eq!(
        sanitize_shop_config(&bad_logo, &current, &owner(), "2026-12-14T00:00:00Z")
            .unwrap_err()
            .code,
        "ERR_INVALID_LOGO_URL"
    );
}

#[test]
fn sale_serializes_to_ts_json_shape() {
    let faucet = faucet();
    let res = finalize_pos_sale(sale_input(
        cashier(),
        vec![FinalizePosSaleItem {
            product: faucet,
            quantity: 2.0,
        }],
        2_500_000,
    ))
    .expect("sale");
    let json = serde_json::to_value(&res.sale).expect("json");
    assert_eq!(json["status"], "completed");
    assert_eq!(json["syncState"], "pending_server");
    assert_eq!(json["paymentMethod"], "cash");
    assert_eq!(json["totalMinor"], 2_500_000);
    assert_eq!(json["immutable"], true);
    assert_eq!(json["currency"], "DZD");
    assert!(json.get("customerId").is_none());
}

#[test]
fn vat_is_computed_after_discount() {
    let item = faucet();
    let mut input = sale_input(
        owner(),
        vec![FinalizePosSaleItem {
            product: item,
            quantity: 1.0,
        }],
        1_250_000,
    );
    input.stock_movements = vec![seed_movement("prod-faucet-brass", 10.0)];
    input.discount_minor = 250_000;
    let res = finalize_pos_sale(input).expect("sale");
    // 1 000 000 TTC at 19 %
    assert_eq!(res.sale.tax_minor, 159_664);
}

#[test]
fn stock_check_adds_up_lines_of_the_same_product() {
    let line = FinalizePosSaleItem {
        product: faucet(),
        quantity: 3.0,
    };
    let mut input = sale_input(cashier(), vec![line.clone(), line], 1_250_000 * 6);
    input.stock_movements = vec![seed_movement("prod-faucet-brass", 5.0)];
    assert_eq!(
        finalize_pos_sale(input).unwrap_err().code,
        "ERR_INSUFFICIENT_STOCK"
    );
}

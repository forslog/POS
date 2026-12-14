use pos_core::types::*;
use pos_core::*;

fn sale(
    id: &str,
    session_id: &str,
    method: PaymentMethod,
    total: i64,
    discount: i64,
    tax: i64,
) -> Sale {
    Sale {
        id: id.to_string(),
        receipt_number: format!("TK-{id}"),
        organization_id: "org-1".to_string(),
        store_id: "store-1".to_string(),
        register_id: "reg-1".to_string(),
        session_id: session_id.to_string(),
        cashier_uid: "uid-1".to_string(),
        cashier_name: "Caissier".to_string(),
        customer_id: None,
        customer_name: None,
        currency: "DZD".to_string(),
        payment_method: method,
        amount_tendered_minor: total,
        change_due_minor: 0,
        subtotal_minor: total + discount,
        discount_minor: discount,
        tax_minor: tax,
        total_minor: total,
        status: SaleStatus::Completed,
        immutable: true,
        idempotency_key: format!("idem-{id}"),
        payload_hash: String::new(),
        lines: Vec::new(),
        finalized_at: "2026-12-14T10:00:00Z".to_string(),
        sync_state: SyncState::Synced,
    }
}

fn session(closing: Option<i64>) -> RegisterSession {
    RegisterSession {
        id: "sess-1".to_string(),
        organization_id: "org-1".to_string(),
        store_id: "store-1".to_string(),
        register_id: "reg-1".to_string(),
        opened_by_uid: "uid-1".to_string(),
        opened_by_name: "Lina".to_string(),
        opening_cash_minor: 10_000,
        closing_cash_minor: closing,
        expected_cash_minor: None,
        variance_minor: None,
        variance_note: None,
        status: if closing.is_some() {
            RegisterSessionStatus::Closed
        } else {
            RegisterSessionStatus::Open
        },
        opened_at: "2026-12-14T08:00:00Z".to_string(),
        closed_at: None,
    }
}

#[test]
fn z_report_sums_session_sales_only() {
    let sales = vec![
        sale("1", "sess-1", PaymentMethod::Cash, 11_900, 0, 1_900),
        sale("2", "sess-1", PaymentMethod::Card, 5_000, 500, 900),
        sale("3", "sess-1", PaymentMethod::Mixed, 2_000, 0, 0),
        sale("x", "sess-other", PaymentMethod::Cash, 999_999, 0, 0),
    ];
    let report = compute_session_z_report(&session(None), &sales);
    assert_eq!(report.ticket_count, 3);
    assert_eq!(report.gross_ttc_minor, 18_900);
    assert_eq!(report.discount_minor, 500);
    assert_eq!(report.vat_minor, 2_800);
    assert_eq!(report.net_ht_minor, 16_100);
    assert_eq!(report.cash_sales_minor, 11_900);
    assert_eq!(report.card_sales_minor, 5_000);
    assert_eq!(report.mixed_sales_minor, 2_000);
    assert_eq!(report.expected_cash_minor, 21_900);
    assert_eq!(report.variance_minor, 0);
    assert_eq!(report.counted_cash_minor, None);
    assert_eq!(report.status, "open");
}

#[test]
fn z_report_variance_when_closed() {
    let sales = vec![sale("1", "sess-1", PaymentMethod::Cash, 11_900, 0, 1_900)];
    let report = compute_session_z_report(&session(Some(20_000)), &sales);
    assert_eq!(report.expected_cash_minor, 21_900);
    assert_eq!(report.counted_cash_minor, Some(20_000));
    assert_eq!(report.variance_minor, -1_900);
    assert_eq!(report.status, "closed");
}

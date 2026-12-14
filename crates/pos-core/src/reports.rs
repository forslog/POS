//! Session Z report. Pure-Rust port of `computeSessionZReport`
//! from `src/domain/reports.ts` (semantics preserved exactly,
//! including `grossTtcMinor` summing the already-discounted totals).

use crate::types::{PaymentMethod, RegisterSession, Sale};

#[derive(Debug, Clone, PartialEq)]
pub struct SessionZReport {
    pub session_id: String,
    pub register_id: String,
    pub opened_by_name: String,
    pub opened_at: String,
    pub closed_at: Option<String>,
    pub status: String,
    pub ticket_count: usize,
    pub opening_cash_minor: i64,
    pub gross_ttc_minor: i64,
    pub discount_minor: i64,
    pub vat_minor: i64,
    pub net_ht_minor: i64,
    pub cash_sales_minor: i64,
    pub card_sales_minor: i64,
    pub mixed_sales_minor: i64,
    pub expected_cash_minor: i64,
    pub counted_cash_minor: Option<i64>,
    pub variance_minor: i64,
}

pub fn compute_session_z_report(session: &RegisterSession, sales: &[Sale]) -> SessionZReport {
    let session_sales: Vec<&Sale> = sales
        .iter()
        .filter(|s| s.session_id == session.id)
        .collect();

    let mut gross_ttc_minor: i64 = 0;
    let mut discount_minor: i64 = 0;
    let mut vat_minor: i64 = 0;
    let mut cash_sales_minor: i64 = 0;
    let mut card_sales_minor: i64 = 0;
    let mut mixed_sales_minor: i64 = 0;

    for s in &session_sales {
        gross_ttc_minor += s.total_minor;
        discount_minor += s.discount_minor;
        vat_minor += s.tax_minor;
        match s.payment_method {
            PaymentMethod::Cash => cash_sales_minor += s.total_minor,
            PaymentMethod::Card => card_sales_minor += s.total_minor,
            PaymentMethod::Mixed => mixed_sales_minor += s.total_minor,
        }
    }

    let net_ht_minor = (gross_ttc_minor - vat_minor).max(0);
    let expected_cash_minor = session.opening_cash_minor + cash_sales_minor;
    let variance_minor = match session.closing_cash_minor {
        Some(closing) => closing - expected_cash_minor,
        None => 0,
    };

    SessionZReport {
        session_id: session.id.clone(),
        register_id: session.register_id.clone(),
        opened_by_name: session.opened_by_name.clone(),
        opened_at: session.opened_at.clone(),
        closed_at: session.closed_at.clone(),
        status: match session.status {
            crate::types::RegisterSessionStatus::Open => "open".to_string(),
            crate::types::RegisterSessionStatus::Closed => "closed".to_string(),
        },
        ticket_count: session_sales.len(),
        opening_cash_minor: session.opening_cash_minor,
        gross_ttc_minor,
        discount_minor,
        vat_minor,
        net_ht_minor,
        cash_sales_minor,
        card_sales_minor,
        mixed_sales_minor,
        expected_cash_minor,
        counted_cash_minor: session.closing_cash_minor,
        variance_minor,
    }
}

use axum::{
    extract::{Path, Query, State},
    http::{
        header::{CONTENT_DISPOSITION, CONTENT_TYPE},
        StatusCode,
    },
    response::{IntoResponse, Response},
    Extension, Json,
};
use pos_core::{
    purchasing::{
        compute_product_demand_profit_analytics, compute_sales_margin_report, generate_csv_content,
        CsvCell,
    },
    types::{
        DeliveryAttempt, DeliveryStatus, FulfillmentMode, OrderStatus, OrderTimelineEntry,
        PaymentMethod, PaymentStatus, Permission, Product, Sale, SaleLine, SaleStatus,
        StockMovement, StockMovementReason, StockReferenceType, SyncState, WebOrder, WebOrderLine,
    },
};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

use crate::{
    auth::AuthenticatedActor,
    context::{append_audit_event, append_outbox_event, json_error, resolve_store_scope},
    AppState,
};

#[derive(Clone, Debug, Serialize)]
pub struct StoreSettingsDto {
    pub organization_id: Uuid,
    pub store_id: Uuid,
    pub store_name: String,
    pub receipt_header: Option<String>,
    pub receipt_footer: Option<String>,
    pub nif: Option<String>,
    pub rc: Option<String>,
    pub nis: Option<String>,
    pub art: Option<String>,
    pub phone: Option<String>,
    pub address: Option<String>,
    pub default_tax_bps: i64,
    pub updated_at: Option<String>,
}

#[derive(Deserialize)]
pub struct UpdateStoreSettingsRequest {
    pub receipt_header: Option<String>,
    pub receipt_footer: Option<String>,
    pub nif: Option<String>,
    pub rc: Option<String>,
    pub nis: Option<String>,
    pub art: Option<String>,
    pub phone: Option<String>,
    pub address: Option<String>,
    pub default_tax_bps: Option<i64>,
}

#[derive(Deserialize, Default)]
pub struct SalesReportQuery {
    pub from: Option<String>,
    pub to: Option<String>,
    pub session_id: Option<Uuid>,
}

#[derive(Deserialize, Default)]
pub struct StoreAuditQuery {
    pub limit: Option<i64>,
    pub action: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct SalesMarginByMethodDto {
    pub cash_minor: i64,
    pub card_minor: i64,
    pub mixed_minor: i64,
}

#[derive(Clone, Debug, Serialize)]
pub struct MarginReportDto {
    pub store_id: Uuid,
    pub from: Option<String>,
    pub to: Option<String>,
    pub session_id: Option<Uuid>,
    pub ticket_count: usize,
    pub revenue_ttc_minor: i64,
    pub vat_minor: i64,
    pub revenue_ht_minor: i64,
    pub cogs_minor: i64,
    pub gross_margin_minor: i64,
    pub margin_percent: f64,
    pub cost_data_complete: bool,
    pub cost_missing_products: usize,
    pub by_method: SalesMarginByMethodDto,
    pub returns_count: i64,
    pub refunded_total_minor: i64,
    pub net_revenue_ttc_minor: i64,
}

#[derive(Clone, Debug, Serialize)]
pub struct ProductAnalyticsRowDto {
    pub product_id: String,
    pub sku: String,
    pub name: String,
    pub category: String,
    pub available_stock: f64,
    pub active_order_units: f64,
    pub pos_order_frequency: usize,
    pub web_order_frequency: usize,
    pub total_order_frequency: usize,
    pub units_purchased: f64,
    pub revenue_ttc_minor: i64,
    pub revenue_ht_minor: i64,
    pub cogs_minor: i64,
    pub profit_minor: i64,
    pub margin_percent: f64,
    pub cost_data_complete: bool,
    pub stock_cover_ratio: f64,
}

#[derive(Clone, Debug, Serialize)]
pub struct RecommendationDto {
    pub product_id: String,
    pub sku: String,
    pub name: String,
    pub kind: String,
    pub priority: String,
    pub available_stock: f64,
    pub active_order_units: f64,
    pub total_order_frequency: usize,
    pub units_purchased: f64,
    pub profit_minor: i64,
    pub margin_percent: f64,
    pub recommended_increase_units: i64,
    pub reason: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct AnalyticsReportDto {
    pub store_id: Uuid,
    pub warehouse_id: Uuid,
    pub total_profit_minor: i64,
    pub cost_missing_products: usize,
    pub total_revenue_ht_minor: i64,
    pub total_units_purchased: f64,
    pub total_orders_count: usize,
    pub rows: Vec<ProductAnalyticsRowDto>,
    pub recommendations: Vec<RecommendationDto>,
}

#[derive(Clone, Debug, Serialize)]
pub struct StoreAuditEventDto {
    pub id: Uuid,
    pub actor_id: Option<String>,
    pub action: String,
    pub entity_type: String,
    pub entity_id: Option<Uuid>,
    pub details: serde_json::Value,
    pub occurred_at: String,
}

fn clean_opt(raw: Option<String>, max_len: usize) -> Option<String> {
    raw.map(|s| s.trim().chars().take(max_len).collect::<String>())
        .filter(|s| !s.is_empty())
}

fn validate_tax_bps(bps: i64) -> Result<i64, String> {
    if !(0..=5000).contains(&bps) {
        return Err(
            "Le taux de TVA par défaut doit être compris entre 0 et 5000 bps (0% à 50%).".into(),
        );
    }
    Ok(bps)
}

fn normalize_iso_filter(raw: Option<&str>, end_of_day: bool) -> Result<Option<String>, String> {
    let Some(val) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if val.len() == 10
        && val.bytes().enumerate().all(|(idx, b)| match idx {
            4 | 7 => b == b'-',
            _ => b.is_ascii_digit(),
        })
    {
        return Ok(Some(if end_of_day {
            format!("{val}T23:59:59.999Z")
        } else {
            format!("{val}T00:00:00Z")
        }));
    }
    if val.len() >= 19
        && val.len() <= 40
        && val
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'-' | b':' | b'T' | b'Z' | b'.' | b'+'))
        && val.contains('T')
    {
        return Ok(Some(val.to_string()));
    }
    Err(format!(
        "Format de date invalide ({val}). Attendu : YYYY-MM-DD ou ISO-8601."
    ))
}

pub(crate) async fn load_store_settings(
    pool: &PgPool,
    organization_id: Uuid,
    store_id: Uuid,
    store_name: &str,
) -> Result<StoreSettingsDto, sqlx::Error> {
    let row = sqlx::query_as::<
        _,
        (
            String,
            String,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            i64,
            String,
        ),
    >(
        "SELECT receipt_header, receipt_footer, nif, rc, nis, art, phone, address, default_tax_bps,
                to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')
         FROM pos_local_store_settings
         WHERE organization_id = $1 AND store_id = $2",
    )
    .bind(organization_id)
    .bind(store_id)
    .fetch_optional(pool)
    .await?;

    if let Some(r) = row {
        return Ok(StoreSettingsDto {
            organization_id,
            store_id,
            store_name: store_name.to_string(),
            receipt_header: clean_opt(Some(r.0), 500),
            receipt_footer: clean_opt(Some(r.1), 500),
            nif: r.2,
            rc: r.3,
            nis: r.4,
            art: r.5,
            phone: r.6,
            address: r.7,
            default_tax_bps: r.8,
            updated_at: Some(r.9),
        });
    }

    let store_meta = sqlx::query_as::<_, (String, String, String)>(
        "SELECT phone, wilaya, commune FROM pos_local_stores WHERE organization_id = $1 AND id = $2",
    )
    .bind(organization_id)
    .bind(store_id)
    .fetch_optional(pool)
    .await?;

    let (phone, address) = match store_meta {
        Some((ph, wilaya, commune)) => (
            if ph.trim().is_empty() { None } else { Some(ph) },
            Some(format!("{commune}, {wilaya}")),
        ),
        None => (None, None),
    };

    Ok(StoreSettingsDto {
        organization_id,
        store_id,
        store_name: store_name.to_string(),
        receipt_header: None,
        receipt_footer: None,
        nif: None,
        rc: None,
        nis: None,
        art: None,
        phone,
        address,
        default_tax_bps: 1900,
        updated_at: None,
    })
}

pub async fn get_store_settings(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::PosAccess, Permission::StoreManage],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    match load_store_settings(
        &state.pool,
        scope.organization_id,
        scope.store_id,
        &scope.store_name,
    )
    .await
    {
        Ok(dto) => (StatusCode::OK, Json(dto)).into_response(),
        Err(error) => json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            &format!("Chargement des paramètres magasin impossible : {error}"),
        ),
    }
}

pub async fn update_store_settings(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
    Json(input): Json<UpdateStoreSettingsRequest>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::StoreManage],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    let current = match load_store_settings(
        &state.pool,
        scope.organization_id,
        scope.store_id,
        &scope.store_name,
    )
    .await
    {
        Ok(c) => c,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Lecture des paramètres actuels impossible : {error}"),
            );
        }
    };

    let default_tax_bps = match input.default_tax_bps {
        Some(v) => match validate_tax_bps(v) {
            Ok(valid) => valid,
            Err(msg) => {
                return json_error(StatusCode::UNPROCESSABLE_ENTITY, "ERR_VALIDATION", &msg)
            }
        },
        None => current.default_tax_bps,
    };

    let receipt_header = if input.receipt_header.is_some() {
        clean_opt(input.receipt_header, 500)
    } else {
        current.receipt_header
    };
    let receipt_footer = if input.receipt_footer.is_some() {
        clean_opt(input.receipt_footer, 500)
    } else {
        current.receipt_footer
    };
    let nif = if input.nif.is_some() {
        clean_opt(input.nif, 64)
    } else {
        current.nif
    };
    let rc = if input.rc.is_some() {
        clean_opt(input.rc, 64)
    } else {
        current.rc
    };
    let nis = if input.nis.is_some() {
        clean_opt(input.nis, 64)
    } else {
        current.nis
    };
    let art = if input.art.is_some() {
        clean_opt(input.art, 64)
    } else {
        current.art
    };
    let phone = if input.phone.is_some() {
        clean_opt(input.phone, 40)
    } else {
        current.phone
    };
    let address = if input.address.is_some() {
        clean_opt(input.address, 250)
    } else {
        current.address
    };

    let mut tx = match state.pool.begin().await {
        Ok(tx) => tx,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Base locale indisponible : {error}"),
            );
        }
    };

    let updated_at = match sqlx::query_scalar::<_, String>(
        "INSERT INTO pos_local_store_settings (
            organization_id, store_id, receipt_header, receipt_footer,
            nif, rc, nis, art, phone, address, default_tax_bps, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now())
         ON CONFLICT (organization_id, store_id) DO UPDATE SET
            receipt_header = EXCLUDED.receipt_header,
            receipt_footer = EXCLUDED.receipt_footer,
            nif = EXCLUDED.nif,
            rc = EXCLUDED.rc,
            nis = EXCLUDED.nis,
            art = EXCLUDED.art,
            phone = EXCLUDED.phone,
            address = EXCLUDED.address,
            default_tax_bps = EXCLUDED.default_tax_bps,
            updated_at = now()
         RETURNING to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')",
    )
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(receipt_header.as_deref().unwrap_or(""))
    .bind(receipt_footer.as_deref().unwrap_or(""))
    .bind(&nif)
    .bind(&rc)
    .bind(&nis)
    .bind(&art)
    .bind(&phone)
    .bind(&address)
    .bind(default_tax_bps)
    .fetch_one(&mut *tx)
    .await
    {
        Ok(ts) => ts,
        Err(error) => {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "store_settings_persist_failed",
                &format!("Enregistrement des paramètres magasin impossible : {error}"),
            );
        }
    };

    let dto = StoreSettingsDto {
        organization_id: scope.organization_id,
        store_id: scope.store_id,
        store_name: scope.store_name.clone(),
        receipt_header,
        receipt_footer,
        nif,
        rc,
        nis,
        art,
        phone,
        address,
        default_tax_bps,
        updated_at: Some(updated_at),
    };

    if let Err(error) = append_audit_event(
        &mut tx,
        scope.organization_id,
        &actor.user_id.to_string(),
        "store.settings_updated",
        "store",
        Some(scope.store_id),
        serde_json::json!({
            "store_id": scope.store_id,
            "default_tax_bps": dto.default_tax_bps,
            "has_nif": dto.nif.is_some(),
            "has_rc": dto.rc.is_some(),
        }),
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "store_settings_audit_failed",
            &format!("Journalisation des paramètres impossible : {error}"),
        );
    }

    let payload = serde_json::to_value(&dto).unwrap_or_default();
    if let Err(error) = append_outbox_event(
        &mut tx,
        scope.organization_id,
        "store",
        scope.store_id,
        "store.settings_updated",
        payload,
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "store_settings_outbox_failed",
            &format!("Mise en file des paramètres impossible : {error}"),
        );
    }

    if let Err(error) = tx.commit().await {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "store_settings_commit_failed",
            &format!("Validation des paramètres impossible : {error}"),
        );
    }

    (StatusCode::OK, Json(dto)).into_response()
}

#[derive(sqlx::FromRow)]
struct ReportProductRow {
    id: Uuid,
    sku: String,
    barcode: String,
    name: String,
    name_ar: String,
    category: String,
    description: String,
    unit: String,
    unit_price_minor: i64,
    cost_price_minor: i64,
    tax_bps: i64,
    allow_offline_sale: bool,
    is_public: bool,
    version: i64,
}

#[derive(sqlx::FromRow)]
struct ReportSaleRow {
    id: Uuid,
    receipt_number: String,
    store_id: Uuid,
    register_id: Uuid,
    session_id: Uuid,
    cashier_uid: String,
    cashier_name: String,
    customer_id: Option<String>,
    customer_name: Option<String>,
    currency: String,
    payment_method: String,
    amount_tendered_minor: i64,
    change_due_minor: i64,
    subtotal_minor: i64,
    discount_minor: i64,
    tax_minor: i64,
    total_minor: i64,
    idempotency_key: String,
    payload_hash: String,
    finalized_at: String,
}

#[derive(sqlx::FromRow)]
struct ReportSaleLineRow {
    id: Uuid,
    sale_id: Uuid,
    product_id: Uuid,
    snapshot_name: String,
    snapshot_sku: String,
    unit_price_minor: i64,
    quantity: f64,
    line_total_minor: i64,
}

#[derive(sqlx::FromRow)]
struct ReportOrderRow {
    id: Uuid,
    order_number: String,
    tracking_token: String,
    store_id: Uuid,
    customer_uid: Option<String>,
    customer_name: String,
    customer_phone: String,
    wilaya: String,
    commune: String,
    address_line: String,
    landmark: Option<String>,
    fulfillment_mode: String,
    payment_method: String,
    order_status: String,
    delivery_status: String,
    payment_status: String,
    assigned_courier_uid: Option<String>,
    assigned_courier_name: Option<String>,
    subtotal_minor: i64,
    discount_minor: i64,
    delivery_fee_minor: i64,
    total_minor: i64,
    cod_collected_minor: Option<i64>,
    currency: String,
    delivery_otp: String,
    idempotency_key: String,
    timeline: serde_json::Value,
    attempts: serde_json::Value,
    created_at: String,
    updated_at: String,
}

async fn load_products_for_reports(
    pool: &PgPool,
    organization_id: Uuid,
) -> Result<Vec<Product>, sqlx::Error> {
    let rows = sqlx::query_as::<_, ReportProductRow>(
        "SELECT id, sku, barcode, name, name_ar, category, description, unit,
                unit_price_minor, cost_price_minor, tax_bps,
                allow_offline_sale, is_public, version
         FROM pos_local_products
         WHERE organization_id = $1
         ORDER BY name ASC",
    )
    .bind(organization_id)
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(|p| Product {
            id: p.id.to_string(),
            organization_id: organization_id.to_string(),
            sku: p.sku,
            barcode: p.barcode,
            name: p.name,
            name_ar: p.name_ar,
            category: p.category,
            description: p.description,
            unit: p.unit,
            unit_price_minor: p.unit_price_minor,
            cost_price_minor: p.cost_price_minor,
            tax_bps: p.tax_bps,
            image_url: None,
            image_license_source: None,
            is_exact_photo: false,
            allow_offline_sale: p.allow_offline_sale,
            is_public: p.is_public,
            version: p.version,
        })
        .collect())
}

async fn load_sales_for_reports(
    pool: &PgPool,
    organization_id: Uuid,
    store_id: Uuid,
    from: Option<&str>,
    to: Option<&str>,
    session_id: Option<Uuid>,
) -> Result<Vec<Sale>, sqlx::Error> {
    let sale_rows = sqlx::query_as::<_, ReportSaleRow>(
        "SELECT id, receipt_number, store_id, register_id, session_id,
                cashier_uid, cashier_name, customer_id, customer_name, currency,
                payment_method, amount_tendered_minor, change_due_minor,
                subtotal_minor, discount_minor, tax_minor, total_minor,
                idempotency_key, payload_hash,
                to_char(finalized_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS finalized_at
         FROM pos_local_sales
         WHERE organization_id = $1
           AND store_id = $2
           AND ($3::uuid IS NULL OR session_id = $3)
           AND ($4::text IS NULL OR finalized_at >= NULLIF($4::text, '')::timestamptz)
           AND ($5::text IS NULL OR finalized_at <= NULLIF($5::text, '')::timestamptz)
         ORDER BY finalized_at DESC",
    )
    .bind(organization_id)
    .bind(store_id)
    .bind(session_id)
    .bind(from)
    .bind(to)
    .fetch_all(pool)
    .await?;

    if sale_rows.is_empty() {
        return Ok(Vec::new());
    }

    let sale_ids: Vec<Uuid> = sale_rows.iter().map(|s| s.id).collect();
    let line_rows = sqlx::query_as::<_, ReportSaleLineRow>(
        "SELECT id, sale_id, product_id, snapshot_name, snapshot_sku,
                unit_price_minor, quantity, line_total_minor
         FROM pos_local_sale_lines
         WHERE organization_id = $1 AND sale_id = ANY($2)
         ORDER BY id ASC",
    )
    .bind(organization_id)
    .bind(&sale_ids)
    .fetch_all(pool)
    .await?;

    let mut lines_by_sale: std::collections::HashMap<Uuid, Vec<SaleLine>> =
        std::collections::HashMap::new();
    for l in line_rows {
        lines_by_sale.entry(l.sale_id).or_default().push(SaleLine {
            id: l.id.to_string(),
            product_id: l.product_id.to_string(),
            snapshot_name: l.snapshot_name,
            snapshot_sku: l.snapshot_sku,
            unit_price_minor: l.unit_price_minor,
            quantity: l.quantity,
            line_total_minor: l.line_total_minor,
        });
    }

    Ok(sale_rows
        .into_iter()
        .map(|r| {
            let pm = match r.payment_method.as_str() {
                "card" => PaymentMethod::Card,
                "mixed" => PaymentMethod::Mixed,
                _ => PaymentMethod::Cash,
            };
            Sale {
                id: r.id.to_string(),
                receipt_number: r.receipt_number,
                organization_id: organization_id.to_string(),
                store_id: r.store_id.to_string(),
                register_id: r.register_id.to_string(),
                session_id: r.session_id.to_string(),
                cashier_uid: r.cashier_uid,
                cashier_name: r.cashier_name,
                customer_id: r.customer_id,
                customer_name: r.customer_name,
                currency: r.currency,
                payment_method: pm,
                amount_tendered_minor: r.amount_tendered_minor,
                change_due_minor: r.change_due_minor,
                subtotal_minor: r.subtotal_minor,
                discount_minor: r.discount_minor,
                tax_minor: r.tax_minor,
                total_minor: r.total_minor,
                status: SaleStatus::Completed,
                immutable: true,
                idempotency_key: r.idempotency_key,
                payload_hash: r.payload_hash,
                lines: lines_by_sale.remove(&r.id).unwrap_or_default(),
                finalized_at: r.finalized_at,
                sync_state: SyncState::PendingServer,
            }
        })
        .collect())
}

fn parse_movement_reason(raw: &str) -> StockMovementReason {
    match raw {
        "purchase_receipt" => StockMovementReason::PurchaseReceipt,
        "pos_sale" => StockMovementReason::PosSale,
        "web_reservation" => StockMovementReason::WebReservation,
        "web_release" => StockMovementReason::WebRelease,
        "return_restock" => StockMovementReason::ReturnRestock,
        "transfer" => StockMovementReason::Transfer,
        _ => StockMovementReason::Adjustment,
    }
}

fn parse_reference_type(raw: &str) -> StockReferenceType {
    match raw {
        "pos_sale" => StockReferenceType::PosSale,
        "web_order" => StockReferenceType::WebOrder,
        "return" => StockReferenceType::Return,
        "seed" => StockReferenceType::Seed,
        _ => StockReferenceType::Manual,
    }
}

pub async fn get_margin_report(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
    Query(query): Query<SalesReportQuery>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::SalesViewAll, Permission::PosAccess],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    let from = match normalize_iso_filter(query.from.as_deref(), false) {
        Ok(v) => v,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, "invalid_date_filter", &msg),
    };
    let to = match normalize_iso_filter(query.to.as_deref(), true) {
        Ok(v) => v,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, "invalid_date_filter", &msg),
    };

    let sales = match load_sales_for_reports(
        &state.pool,
        scope.organization_id,
        scope.store_id,
        from.as_deref(),
        to.as_deref(),
        query.session_id,
    )
    .await
    {
        Ok(s) => s,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Chargement des ventes pour le rapport impossible : {error}"),
            );
        }
    };

    let products = match load_products_for_reports(&state.pool, scope.organization_id).await {
        Ok(p) => p,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Chargement du catalogue pour le rapport impossible : {error}"),
            );
        }
    };

    let (returns_count, refunded_total_minor) = match sqlx::query_as::<_, (i64, i64)>(
        "SELECT COUNT(*)::bigint, COALESCE(SUM(refund_amount_minor), 0)::bigint
         FROM pos_local_returns
         WHERE organization_id = $1
           AND store_id = $2
           AND status IN ('refunded', 'restocked', 'closed')
           AND ($3::text IS NULL OR COALESCE(refunded_at, created_at) >= NULLIF($3::text, '')::timestamptz)
           AND ($4::text IS NULL OR COALESCE(refunded_at, created_at) <= NULLIF($4::text, '')::timestamptz)",
    )
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(from.as_deref())
    .bind(to.as_deref())
    .fetch_one(&state.pool)
    .await
    {
        Ok(pair) => pair,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Calcul des remboursements impossible : {error}"),
            );
        }
    };

    let report = compute_sales_margin_report(&sales, &products);
    let net_revenue_ttc_minor = report.revenue_ttc_minor - refunded_total_minor;

    (
        StatusCode::OK,
        Json(MarginReportDto {
            store_id: scope.store_id,
            from,
            to,
            session_id: query.session_id,
            ticket_count: report.ticket_count,
            revenue_ttc_minor: report.revenue_ttc_minor,
            vat_minor: report.vat_minor,
            revenue_ht_minor: report.revenue_ht_minor,
            cogs_minor: report.cogs_minor,
            gross_margin_minor: report.gross_margin_minor,
            margin_percent: report.margin_percent,
            cost_data_complete: report.cost_data_complete,
            cost_missing_products: report.cost_missing_products,
            by_method: SalesMarginByMethodDto {
                cash_minor: report.by_method.cash_minor,
                card_minor: report.by_method.card_minor,
                mixed_minor: report.by_method.mixed_minor,
            },
            returns_count,
            refunded_total_minor,
            net_revenue_ttc_minor,
        }),
    )
        .into_response()
}

pub async fn get_demand_profit_analytics(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[
            Permission::SalesViewAll,
            Permission::ProductsManage,
            Permission::StockAdjust,
        ],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    let products = match load_products_for_reports(&state.pool, scope.organization_id).await {
        Ok(p) => p,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Chargement des produits impossible : {error}"),
            );
        }
    };

    let sales = match load_sales_for_reports(
        &state.pool,
        scope.organization_id,
        scope.store_id,
        None,
        None,
        None,
    )
    .await
    {
        Ok(s) => s,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Chargement des ventes impossible : {error}"),
            );
        }
    };

    // Hydrate stock movements using current warehouse stock balances + movements
    // so compute_storefront_product_stats matches actual warehouse balance.
    let balance_rows = match sqlx::query_as::<_, (Uuid, f64, f64)>(
        "SELECT product_id, quantity_on_hand, quantity_reserved
         FROM pos_local_stock_balances
         WHERE organization_id = $1 AND warehouse_id = $2",
    )
    .bind(scope.organization_id)
    .bind(scope.default_warehouse_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Chargement des soldes de stock impossible : {error}"),
            );
        }
    };

    let mut stock_movements = Vec::new();
    for (pid, on_hand, reserved) in balance_rows {
        let available = ((on_hand - reserved) * 1000.0).round() / 1000.0;
        if available != 0.0 {
            stock_movements.push(StockMovement {
                id: format!("snap-{pid}"),
                organization_id: scope.organization_id.to_string(),
                warehouse_id: scope.default_warehouse_id.to_string(),
                product_id: pid.to_string(),
                delta: available,
                reason: parse_movement_reason("adjustment"),
                reference_type: parse_reference_type("manual"),
                reference_id: "snapshot".to_string(),
                actor_uid: actor.user_id.to_string(),
                idempotency_key: format!("snap-{pid}"),
                created_at: String::new(),
            });
        }
    }

    let order_rows = match sqlx::query_as::<_, ReportOrderRow>(
        "SELECT id, order_number, tracking_token, store_id, customer_uid,
                customer_name, customer_phone, wilaya, commune, address_line, landmark,
                fulfillment_mode, payment_method, order_status, delivery_status, payment_status,
                assigned_courier_uid, assigned_courier_name,
                subtotal_minor, discount_minor, delivery_fee_minor, total_minor, cod_collected_minor,
                currency, delivery_otp, idempotency_key, timeline, attempts,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created_at,
                to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS updated_at
         FROM pos_local_web_orders
         WHERE organization_id = $1 AND store_id = $2
         ORDER BY created_at DESC",
    )
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Chargement des commandes web impossible : {error}"),
            );
        }
    };

    let mut order_lines_map: std::collections::HashMap<Uuid, Vec<WebOrderLine>> =
        std::collections::HashMap::new();
    if !order_rows.is_empty() {
        let order_ids: Vec<Uuid> = order_rows.iter().map(|o| o.id).collect();
        let line_rows =
            match sqlx::query_as::<_, (Uuid, Uuid, Uuid, String, String, i64, f64, i64)>(
                "SELECT id, order_id, product_id, snapshot_name, snapshot_sku,
                    unit_price_minor, quantity, line_total_minor
             FROM pos_local_web_order_lines
             WHERE organization_id = $1 AND order_id = ANY($2)
             ORDER BY id ASC",
            )
            .bind(scope.organization_id)
            .bind(&order_ids)
            .fetch_all(&state.pool)
            .await
            {
                Ok(rows) => rows,
                Err(error) => {
                    return json_error(
                        StatusCode::SERVICE_UNAVAILABLE,
                        "database_unavailable",
                        &format!("Chargement des lignes de commandes impossible : {error}"),
                    );
                }
            };

        for l in line_rows {
            order_lines_map.entry(l.1).or_default().push(WebOrderLine {
                id: l.0.to_string(),
                product_id: l.2.to_string(),
                snapshot_name: l.3,
                snapshot_sku: l.4,
                unit_price_minor: l.5,
                quantity: l.6,
                line_total_minor: l.7,
            });
        }
    }

    let orders: Vec<WebOrder> = order_rows
        .into_iter()
        .map(|r| {
            let timeline: Vec<OrderTimelineEntry> =
                serde_json::from_value(r.timeline).unwrap_or_default();
            let attempts: Vec<DeliveryAttempt> =
                serde_json::from_value(r.attempts).unwrap_or_default();
            WebOrder {
                id: r.id.to_string(),
                order_number: r.order_number,
                tracking_token: r.tracking_token,
                organization_id: scope.organization_id.to_string(),
                store_id: r.store_id.to_string(),
                customer_uid: r.customer_uid,
                customer_name: r.customer_name,
                customer_phone: r.customer_phone,
                wilaya: r.wilaya,
                commune: r.commune,
                address_line: r.address_line,
                landmark: r.landmark,
                fulfillment_mode: if r.fulfillment_mode == "click_and_collect" {
                    FulfillmentMode::ClickAndCollect
                } else {
                    FulfillmentMode::HomeDelivery
                },
                payment_method: r.payment_method,
                order_status: OrderStatus::from_str(&r.order_status).unwrap_or(OrderStatus::Placed),
                delivery_status: DeliveryStatus::from_str(&r.delivery_status)
                    .unwrap_or(DeliveryStatus::Scheduled),
                payment_status: PaymentStatus::from_str(&r.payment_status)
                    .unwrap_or(PaymentStatus::PendingCollection),
                assigned_courier_uid: r.assigned_courier_uid,
                assigned_courier_name: r.assigned_courier_name,
                subtotal_minor: r.subtotal_minor,
                discount_minor: r.discount_minor,
                delivery_fee_minor: r.delivery_fee_minor,
                total_minor: r.total_minor,
                cod_collected_minor: r.cod_collected_minor,
                currency: r.currency,
                lines: order_lines_map.remove(&r.id).unwrap_or_default(),
                timeline,
                attempts,
                delivery_otp: r.delivery_otp,
                idempotency_key: r.idempotency_key,
                created_at: r.created_at,
                updated_at: r.updated_at,
                sync_state: SyncState::PendingServer,
            }
        })
        .collect();

    let analytics = compute_product_demand_profit_analytics(
        &products,
        &stock_movements,
        &scope.default_warehouse_id.to_string(),
        &sales,
        &orders,
    );

    (
        StatusCode::OK,
        Json(AnalyticsReportDto {
            store_id: scope.store_id,
            warehouse_id: scope.default_warehouse_id,
            total_profit_minor: analytics.total_profit_minor,
            cost_missing_products: analytics.cost_missing_products,
            total_revenue_ht_minor: analytics.total_revenue_ht_minor,
            total_units_purchased: analytics.total_units_purchased,
            total_orders_count: analytics.total_orders_count,
            rows: analytics
                .rows
                .into_iter()
                .map(|r| ProductAnalyticsRowDto {
                    product_id: r.product_id,
                    sku: r.sku,
                    name: r.name,
                    category: r.category,
                    available_stock: r.available_stock,
                    active_order_units: r.active_order_units,
                    pos_order_frequency: r.pos_order_frequency,
                    web_order_frequency: r.web_order_frequency,
                    total_order_frequency: r.total_order_frequency,
                    units_purchased: r.units_purchased,
                    revenue_ttc_minor: r.revenue_ttc_minor,
                    revenue_ht_minor: r.revenue_ht_minor,
                    cogs_minor: r.cogs_minor,
                    profit_minor: r.profit_minor,
                    margin_percent: r.margin_percent,
                    cost_data_complete: r.cost_data_complete,
                    stock_cover_ratio: r.stock_cover_ratio,
                })
                .collect(),
            recommendations: analytics
                .recommendations
                .into_iter()
                .map(|rec| RecommendationDto {
                    product_id: rec.product_id,
                    sku: rec.sku,
                    name: rec.name,
                    kind: rec.kind.as_str().to_string(),
                    priority: rec.priority.as_str().to_string(),
                    available_stock: rec.available_stock,
                    active_order_units: rec.active_order_units,
                    total_order_frequency: rec.total_order_frequency,
                    units_purchased: rec.units_purchased,
                    profit_minor: rec.profit_minor,
                    margin_percent: rec.margin_percent,
                    recommended_increase_units: rec.recommended_increase_units,
                    reason: rec.reason,
                })
                .collect(),
        }),
    )
        .into_response()
}

pub async fn export_sales_csv(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
    Query(query): Query<SalesReportQuery>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::SalesViewAll],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    let from = match normalize_iso_filter(query.from.as_deref(), false) {
        Ok(v) => v,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, "invalid_date_filter", &msg),
    };
    let to = match normalize_iso_filter(query.to.as_deref(), true) {
        Ok(v) => v,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, "invalid_date_filter", &msg),
    };

    let sales = match load_sales_for_reports(
        &state.pool,
        scope.organization_id,
        scope.store_id,
        from.as_deref(),
        to.as_deref(),
        query.session_id,
    )
    .await
    {
        Ok(s) => s,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Export CSV des ventes impossible : {error}"),
            );
        }
    };

    let headers = [
        "Ticket",
        "Date",
        "Caissier",
        "Client",
        "Paiement",
        "Sous-total (DA)",
        "Remise (DA)",
        "TVA (DA)",
        "Total TTC (DA)",
        "Nb articles",
        "Devise",
    ];
    let rows: Vec<Vec<CsvCell>> = sales
        .iter()
        .map(|s| {
            vec![
                CsvCell::from(s.receipt_number.as_str()),
                CsvCell::from(s.finalized_at.as_str()),
                CsvCell::from(s.cashier_name.as_str()),
                CsvCell::from(s.customer_name.as_deref().unwrap_or("")),
                CsvCell::from(s.payment_method.as_str()),
                CsvCell::Float(s.subtotal_minor as f64 / 100.0),
                CsvCell::Float(s.discount_minor as f64 / 100.0),
                CsvCell::Float(s.tax_minor as f64 / 100.0),
                CsvCell::Float(s.total_minor as f64 / 100.0),
                CsvCell::Int(s.lines.len() as i64),
                CsvCell::from(s.currency.as_str()),
            ]
        })
        .collect();

    let csv = generate_csv_content(&headers, &rows);
    (
        StatusCode::OK,
        [
            (CONTENT_TYPE, "text/csv; charset=utf-8"),
            (
                CONTENT_DISPOSITION,
                "attachment; filename=\"sales-export.csv\"",
            ),
        ],
        csv,
    )
        .into_response()
}

pub async fn list_store_audit(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
    Query(query): Query<StoreAuditQuery>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::StoreManage, Permission::SalesViewAll],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    let limit = query.limit.unwrap_or(50).clamp(1, 200);
    let action_filter = query
        .action
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);

    let rows = sqlx::query_as::<
        _,
        (
            Uuid,
            Option<String>,
            String,
            String,
            Option<Uuid>,
            serde_json::Value,
            String,
        ),
    >(
        "SELECT id, actor_id, action, entity_type, entity_id, details,
                to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')
         FROM pos_audit_events
         WHERE tenant_id = $1
           AND ($2::text IS NULL OR action = $2)
         ORDER BY occurred_at DESC
         LIMIT $3",
    )
    .bind(scope.organization_id)
    .bind(action_filter)
    .bind(limit)
    .fetch_all(&state.pool)
    .await;

    match rows {
        Ok(items) => {
            let events: Vec<StoreAuditEventDto> = items
                .into_iter()
                .map(|r| StoreAuditEventDto {
                    id: r.0,
                    actor_id: r.1,
                    action: r.2,
                    entity_type: r.3,
                    entity_id: r.4,
                    details: r.5,
                    occurred_at: r.6,
                })
                .collect();
            (StatusCode::OK, Json(events)).into_response()
        }
        Err(error) => json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            &format!("Journal d'audit indisponible : {error}"),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_store_tax_bps_bounds() {
        assert_eq!(validate_tax_bps(1900), Ok(1900));
        assert_eq!(validate_tax_bps(0), Ok(0));
        assert!(validate_tax_bps(-1).is_err());
        assert!(validate_tax_bps(5001).is_err());
    }

    #[test]
    fn normalizes_date_and_iso_filters() {
        assert_eq!(
            normalize_iso_filter(Some("2026-12-17"), false),
            Ok(Some("2026-12-17T00:00:00Z".into()))
        );
        assert_eq!(
            normalize_iso_filter(Some("2026-12-17"), true),
            Ok(Some("2026-12-17T23:59:59.999Z".into()))
        );
        assert!(normalize_iso_filter(Some("17/12/2026"), false).is_err());
        assert_eq!(normalize_iso_filter(None, false), Ok(None));
    }
}

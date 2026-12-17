use axum::{
    extract::{Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    Extension, Json,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::{auth::AuthenticatedActor, AppState};

#[derive(Deserialize)]
pub struct BackupQuery {
    pub organization_id: Uuid,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct BackupPayload {
    pub schema_version: u32,
    pub installation_id: String,
    pub organization_id: Uuid,
    pub organization_name: String,
    pub stores: Vec<BackupStore>,
    pub warehouses: Vec<BackupWarehouse>,
    pub registers: Vec<BackupRegister>,
    pub products: Vec<BackupProduct>,
    pub suppliers: Vec<BackupSupplier>,
    pub stock_movements: Vec<BackupStockMovement>,
    pub stock_balances: Vec<BackupStockBalance>,
    pub register_sessions: Vec<BackupRegisterSession>,
    pub sales: Vec<BackupSale>,
    pub returns: Vec<BackupReturn>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sale_lines: Vec<BackupSaleLine>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub return_lines: Vec<BackupReturnLine>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub purchase_orders: Vec<BackupPurchaseOrder>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub purchase_order_lines: Vec<BackupPurchaseOrderLine>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub stock_counts: Vec<BackupStockCount>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub stock_count_lines: Vec<BackupStockCountLine>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub delivery_zones: Vec<BackupDeliveryZone>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub web_orders: Vec<BackupWebOrder>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub web_order_lines: Vec<BackupWebOrderLine>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub cod_collections: Vec<BackupCodCollection>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub courier_reconciliations: Vec<BackupCourierReconciliation>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub reconciliation_items: Vec<BackupReconciliationItem>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub register_cash_movements: Vec<BackupRegisterCashMovement>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub store_settings: Vec<BackupStoreSettings>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct BackupStore {
    pub id: Uuid,
    pub name: String,
    pub is_active: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct BackupWarehouse {
    pub id: Uuid,
    pub store_id: Uuid,
    pub name: String,
    pub is_default: bool,
    pub is_active: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct BackupRegister {
    pub id: Uuid,
    pub store_id: Uuid,
    pub name: String,
    pub is_default: bool,
    pub is_active: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct BackupProduct {
    pub id: Uuid,
    pub sku: String,
    pub barcode: String,
    pub name: String,
    pub name_ar: String,
    pub category: String,
    pub description: String,
    pub unit: String,
    pub unit_price_minor: i64,
    pub cost_price_minor: i64,
    pub tax_bps: i64,
    pub allow_offline_sale: bool,
    pub is_public: bool,
    pub is_active: bool,
    pub version: i64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct BackupSupplier {
    pub id: Uuid,
    pub name: String,
    pub contact_name: String,
    pub phone: String,
    pub email: String,
    pub wilaya: String,
    pub nif: Option<String>,
    pub is_active: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct BackupStockMovement {
    pub id: Uuid,
    pub warehouse_id: Uuid,
    pub product_id: Uuid,
    pub delta: f64,
    pub reason: String,
    pub reference_type: String,
    pub reference_id: String,
    pub actor_uid: String,
    pub idempotency_key: String,
    pub created_at: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct BackupStockBalance {
    pub warehouse_id: Uuid,
    pub product_id: Uuid,
    pub quantity_on_hand: f64,
    pub quantity_reserved: f64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct BackupRegisterSession {
    pub id: Uuid,
    pub store_id: Uuid,
    pub register_id: Uuid,
    pub opened_by_uid: String,
    pub opened_by_name: String,
    pub opening_cash_minor: i64,
    pub closing_cash_minor: Option<i64>,
    pub expected_cash_minor: Option<i64>,
    pub variance_minor: Option<i64>,
    pub status: String,
    pub opened_at: String,
    pub closed_at: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize, sqlx::FromRow)]
pub struct BackupSale {
    pub id: Uuid,
    pub receipt_number: String,
    pub store_id: Uuid,
    pub register_id: Uuid,
    pub session_id: Uuid,
    pub cashier_uid: String,
    pub cashier_name: String,
    pub payment_method: String,
    pub amount_tendered_minor: i64,
    pub change_due_minor: i64,
    pub subtotal_minor: i64,
    pub discount_minor: i64,
    pub tax_minor: i64,
    pub total_minor: i64,
    pub idempotency_key: String,
    pub payload_hash: String,
    pub finalized_at: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, sqlx::FromRow)]
pub struct BackupSaleLine {
    pub id: Uuid,
    pub sale_id: Uuid,
    pub product_id: Uuid,
    pub snapshot_name: String,
    pub snapshot_sku: String,
    pub unit_price_minor: i64,
    pub quantity: f64,
    pub tax_bps: i64,
    pub line_total_minor: i64,
}

#[derive(Clone, Debug, Deserialize, Serialize, sqlx::FromRow)]
pub struct BackupReturn {
    pub id: Uuid,
    pub return_number: String,
    pub store_id: Uuid,
    pub source_type: String,
    pub source_id: Uuid,
    pub source_reference: String,
    pub status: String,
    pub reason: String,
    pub inspection_condition: String,
    pub refund_amount_minor: i64,
    pub created_by_uid: String,
    pub created_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub requires_approval: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approved_by_uid: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub refund_idempotency_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub refunded_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub restocked_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub create_idempotency_key: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize, sqlx::FromRow)]
pub struct BackupReturnLine {
    pub id: Uuid,
    pub return_id: Uuid,
    pub product_id: Uuid,
    pub snapshot_name: String,
    pub quantity: f64,
    pub unit_price_minor: i64,
    pub line_refund_minor: i64,
}

#[derive(Clone, Debug, Deserialize, Serialize, sqlx::FromRow)]
pub struct BackupPurchaseOrder {
    pub id: Uuid,
    pub po_number: String,
    pub store_id: Uuid,
    pub warehouse_id: Uuid,
    pub supplier_id: Uuid,
    pub supplier_name: String,
    pub status: String,
    pub total_cost_minor: i64,
    pub note: Option<String>,
    pub cancellation_reason: Option<String>,
    pub created_by_uid: String,
    pub created_at: String,
    pub received_at: Option<String>,
    pub cancelled_at: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize, sqlx::FromRow)]
pub struct BackupPurchaseOrderLine {
    pub id: Uuid,
    pub purchase_order_id: Uuid,
    pub product_id: Uuid,
    pub snapshot_name: String,
    pub snapshot_sku: String,
    pub quantity: f64,
    pub received_quantity: f64,
    pub unit_cost_minor: i64,
}

#[derive(Clone, Debug, Deserialize, Serialize, sqlx::FromRow)]
pub struct BackupStockCount {
    pub id: Uuid,
    pub count_number: String,
    pub store_id: Uuid,
    pub warehouse_id: Uuid,
    pub status: String,
    pub notes: Option<String>,
    pub created_by_uid: String,
    pub created_at: String,
    pub completed_at: Option<String>,
    pub cancelled_at: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize, sqlx::FromRow)]
pub struct BackupStockCountLine {
    pub id: Uuid,
    pub stock_count_id: Uuid,
    pub product_id: Uuid,
    pub snapshot_sku: String,
    pub snapshot_name: String,
    pub expected_quantity: f64,
    pub counted_quantity: Option<f64>,
    pub note: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize, sqlx::FromRow)]
pub struct BackupDeliveryZone {
    pub id: Uuid,
    pub store_id: Uuid,
    pub wilaya: String,
    pub commune: String,
    pub fee_minor: i64,
    pub free_threshold_minor: Option<i64>,
    pub min_order_minor: i64,
    pub estimated_delay_label: String,
    pub is_active: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize, sqlx::FromRow)]
pub struct BackupWebOrder {
    pub id: Uuid,
    pub order_number: String,
    pub tracking_token: String,
    pub store_id: Uuid,
    pub customer_uid: Option<String>,
    pub customer_name: String,
    pub customer_phone: String,
    pub wilaya: String,
    pub commune: String,
    pub address_line: String,
    pub landmark: Option<String>,
    pub fulfillment_mode: String,
    pub payment_method: String,
    pub order_status: String,
    pub delivery_status: String,
    pub payment_status: String,
    pub assigned_courier_uid: Option<String>,
    pub assigned_courier_name: Option<String>,
    pub subtotal_minor: i64,
    pub discount_minor: i64,
    pub delivery_fee_minor: i64,
    pub total_minor: i64,
    pub cod_collected_minor: Option<i64>,
    pub currency: String,
    pub delivery_otp: String,
    pub timeline: serde_json::Value,
    pub attempts: serde_json::Value,
    pub idempotency_key: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, sqlx::FromRow)]
pub struct BackupWebOrderLine {
    pub id: Uuid,
    pub order_id: Uuid,
    pub product_id: Uuid,
    pub snapshot_name: String,
    pub snapshot_sku: String,
    pub unit_price_minor: i64,
    pub quantity: f64,
    pub line_total_minor: i64,
}

#[derive(Clone, Debug, Deserialize, Serialize, sqlx::FromRow)]
pub struct BackupCodCollection {
    pub id: Uuid,
    pub store_id: Uuid,
    pub order_id: Uuid,
    pub order_number: String,
    pub courier_uid: String,
    pub courier_name: String,
    pub device_id: String,
    pub amount_minor: i64,
    pub recipient_name: String,
    pub signature_sha256: String,
    pub idempotency_key: String,
    pub payload_hash: String,
    pub recorded_by_uid: String,
    pub collected_at: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, sqlx::FromRow)]
pub struct BackupCourierReconciliation {
    pub id: Uuid,
    pub store_id: Uuid,
    pub courier_uid: String,
    pub courier_name: String,
    pub expected_minor: i64,
    pub handed_over_minor: i64,
    pub variance_minor: i64,
    pub justification: Option<String>,
    pub verified_by_uid: String,
    pub created_at: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, sqlx::FromRow)]
pub struct BackupReconciliationItem {
    pub reconciliation_id: Uuid,
    pub collection_id: Uuid,
}

#[derive(Clone, Debug, Deserialize, Serialize, sqlx::FromRow)]
pub struct BackupRegisterCashMovement {
    pub id: Uuid,
    pub store_id: Uuid,
    pub register_id: Uuid,
    pub session_id: Uuid,
    pub movement_type: String,
    pub amount_minor: i64,
    pub reason: String,
    pub actor_user_id: Uuid,
    pub actor_uid: String,
    pub actor_name: String,
    pub idempotency_key: String,
    pub created_at: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, sqlx::FromRow)]
pub struct BackupStoreSettings {
    pub store_id: Uuid,
    pub receipt_header: String,
    pub receipt_footer: String,
    pub nif: Option<String>,
    pub rc: Option<String>,
    pub nis: Option<String>,
    pub art: Option<String>,
    pub phone: Option<String>,
    pub address: Option<String>,
    pub default_tax_bps: i64,
    pub updated_at: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct BackupEnvelope {
    pub checksum_sha256: String,
    pub payload: BackupPayload,
}

#[derive(Serialize)]
pub struct BackupVerifySummary {
    pub valid: bool,
    pub organization_id: Uuid,
    pub organization_name: String,
    pub stores: usize,
    pub products: usize,
    pub stock_movements: usize,
    pub sales: usize,
    pub returns: usize,
    pub purchase_orders: usize,
    pub web_orders: usize,
    pub cod_collections: usize,
    pub register_cash_movements: usize,
}

fn recovery_error(status: StatusCode, code: &'static str, message: &str) -> Response {
    (
        status,
        Json(serde_json::json!({
            "code": code,
            "error": code,
            "message": message,
        })),
    )
        .into_response()
}

pub fn compute_payload_checksum(payload: &BackupPayload) -> anyhow::Result<String> {
    let serialized = serde_json::to_vec(payload)?;
    let digest = Sha256::digest(&serialized);
    Ok(digest.iter().map(|b| format!("{b:02x}")).collect())
}

fn compute_payload_checksum_canonical_json(payload: &BackupPayload) -> anyhow::Result<String> {
    let canonical = serde_json::to_value(payload)?;
    let serialized = serde_json::to_vec(&canonical)?;
    let digest = Sha256::digest(&serialized);
    Ok(digest.iter().map(|b| format!("{b:02x}")).collect())
}

pub fn verify_backup_envelope(envelope: &BackupEnvelope) -> Result<BackupVerifySummary, String> {
    if envelope.payload.schema_version != 1 {
        return Err(
            "Version de sauvegarde non prise en charge (schema_version = 1 requis).".into(),
        );
    }
    let expected = compute_payload_checksum(&envelope.payload)
        .map_err(|e| format!("Sérialisation de vérification impossible : {e}"))?;
    let supplied_checksum = envelope.checksum_sha256.trim();
    let canonical_expected = compute_payload_checksum_canonical_json(&envelope.payload)
        .map_err(|e| format!("Sérialisation de vérification impossible : {e}"))?;
    if !crate::constant_time_token_eq(&expected, supplied_checksum)
        && !crate::constant_time_token_eq(&canonical_expected, supplied_checksum)
    {
        return Err("Empreinte SHA-256 invalide : sauvegarde corrompue ou altérée.".into());
    }
    Ok(BackupVerifySummary {
        valid: true,
        organization_id: envelope.payload.organization_id,
        organization_name: envelope.payload.organization_name.clone(),
        stores: envelope.payload.stores.len(),
        products: envelope.payload.products.len(),
        stock_movements: envelope.payload.stock_movements.len(),
        sales: envelope.payload.sales.len(),
        returns: envelope.payload.returns.len(),
        purchase_orders: envelope.payload.purchase_orders.len(),
        web_orders: envelope.payload.web_orders.len(),
        cod_collections: envelope.payload.cod_collections.len(),
        register_cash_movements: envelope.payload.register_cash_movements.len(),
    })
}

fn db_export_error(label: &str, error: sqlx::Error) -> Response {
    recovery_error(
        StatusCode::SERVICE_UNAVAILABLE,
        "database_unavailable",
        &format!("Export sauvegarde ({label}) impossible : {error}"),
    )
}

pub async fn export_backup(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Query(query): Query<BackupQuery>,
) -> Response {
    if !actor.is_org_owner(query.organization_id) {
        return recovery_error(
            StatusCode::FORBIDDEN,
            "owner_role_required",
            "Seul un propriétaire peut exporter une sauvegarde complète.",
        );
    }

    let org_name = match sqlx::query_scalar::<_, String>(
        "SELECT name FROM pos_local_organizations WHERE id = $1",
    )
    .bind(query.organization_id)
    .fetch_optional(&state.pool)
    .await
    {
        Ok(Some(name)) => name,
        Ok(None) => {
            return recovery_error(
                StatusCode::NOT_FOUND,
                "organization_not_found",
                "Organisation introuvable.",
            );
        }
        Err(error) => {
            return recovery_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Base locale indisponible : {error}"),
            );
        }
    };

    let stores = match sqlx::query_as::<_, (Uuid, String, bool)>(
        "SELECT id, name, is_active FROM pos_local_stores WHERE organization_id = $1 ORDER BY id",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows
            .into_iter()
            .map(|(id, name, is_active)| BackupStore {
                id,
                name,
                is_active,
            })
            .collect(),
        Err(error) => return db_export_error("magasins", error),
    };

    let warehouses = match sqlx::query_as::<_, (Uuid, Uuid, String, bool, bool)>(
        "SELECT id, store_id, name, is_default, is_active
         FROM pos_local_warehouses WHERE organization_id = $1 ORDER BY id",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows
            .into_iter()
            .map(
                |(id, store_id, name, is_default, is_active)| BackupWarehouse {
                    id,
                    store_id,
                    name,
                    is_default,
                    is_active,
                },
            )
            .collect(),
        Err(error) => return db_export_error("entrepôts", error),
    };

    let registers = match sqlx::query_as::<_, (Uuid, Uuid, String, bool, bool)>(
        "SELECT id, store_id, name, is_default, is_active
         FROM pos_local_registers WHERE organization_id = $1 ORDER BY id",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows
            .into_iter()
            .map(
                |(id, store_id, name, is_default, is_active)| BackupRegister {
                    id,
                    store_id,
                    name,
                    is_default,
                    is_active,
                },
            )
            .collect(),
        Err(error) => return db_export_error("caisses", error),
    };

    let products = match sqlx::query_as::<
        _,
        (
            Uuid,
            String,
            String,
            String,
            String,
            String,
            String,
            String,
            i64,
            i64,
            i64,
            bool,
            bool,
            bool,
            i64,
        ),
    >(
        "SELECT id, sku, barcode, name, name_ar, category, description, unit,
                unit_price_minor, cost_price_minor, tax_bps,
                allow_offline_sale, is_public, is_active, version
         FROM pos_local_products WHERE organization_id = $1 ORDER BY sku",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows
            .into_iter()
            .map(|r| BackupProduct {
                id: r.0,
                sku: r.1,
                barcode: r.2,
                name: r.3,
                name_ar: r.4,
                category: r.5,
                description: r.6,
                unit: r.7,
                unit_price_minor: r.8,
                cost_price_minor: r.9,
                tax_bps: r.10,
                allow_offline_sale: r.11,
                is_public: r.12,
                is_active: r.13,
                version: r.14,
            })
            .collect(),
        Err(error) => return db_export_error("produits", error),
    };

    let suppliers = match sqlx::query_as::<
        _,
        (
            Uuid,
            String,
            String,
            String,
            String,
            String,
            Option<String>,
            bool,
        ),
    >(
        "SELECT id, name, contact_name, phone, email, wilaya, nif, is_active
         FROM pos_local_suppliers WHERE organization_id = $1 ORDER BY name",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows
            .into_iter()
            .map(|r| BackupSupplier {
                id: r.0,
                name: r.1,
                contact_name: r.2,
                phone: r.3,
                email: r.4,
                wilaya: r.5,
                nif: r.6,
                is_active: r.7,
            })
            .collect(),
        Err(error) => return db_export_error("fournisseurs", error),
    };

    let stock_movements = match sqlx::query_as::<
        _,
        (
            Uuid,
            Uuid,
            Uuid,
            f64,
            String,
            String,
            String,
            String,
            String,
            String,
        ),
    >(
        "SELECT id, warehouse_id, product_id, delta, reason, reference_type, reference_id,
                actor_uid, idempotency_key,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')
         FROM pos_local_stock_movements WHERE organization_id = $1 ORDER BY created_at ASC, id ASC",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows
            .into_iter()
            .map(|r| BackupStockMovement {
                id: r.0,
                warehouse_id: r.1,
                product_id: r.2,
                delta: r.3,
                reason: r.4,
                reference_type: r.5,
                reference_id: r.6,
                actor_uid: r.7,
                idempotency_key: r.8,
                created_at: r.9,
            })
            .collect(),
        Err(error) => return db_export_error("mouvements stock", error),
    };

    let stock_balances = match sqlx::query_as::<_, (Uuid, Uuid, f64, f64)>(
        "SELECT warehouse_id, product_id, quantity_on_hand, quantity_reserved
         FROM pos_local_stock_balances WHERE organization_id = $1 ORDER BY warehouse_id, product_id",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows
            .into_iter()
            .map(|r| BackupStockBalance {
                warehouse_id: r.0,
                product_id: r.1,
                quantity_on_hand: r.2,
                quantity_reserved: r.3,
            })
            .collect(),
        Err(error) => return db_export_error("soldes stock", error),
    };

    let register_sessions = match sqlx::query_as::<
        _,
        (
            Uuid,
            Uuid,
            Uuid,
            String,
            String,
            i64,
            Option<i64>,
            Option<i64>,
            Option<i64>,
            String,
            String,
            Option<String>,
        ),
    >(
        "SELECT id, store_id, register_id, opened_by_uid, opened_by_name, opening_cash_minor,
                closing_cash_minor, expected_cash_minor, variance_minor, status,
                to_char(opened_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
                CASE WHEN closed_at IS NULL THEN NULL
                     ELSE to_char(closed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') END
         FROM pos_local_register_sessions WHERE organization_id = $1 ORDER BY opened_at ASC",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows
            .into_iter()
            .map(|r| BackupRegisterSession {
                id: r.0,
                store_id: r.1,
                register_id: r.2,
                opened_by_uid: r.3,
                opened_by_name: r.4,
                opening_cash_minor: r.5,
                closing_cash_minor: r.6,
                expected_cash_minor: r.7,
                variance_minor: r.8,
                status: r.9,
                opened_at: r.10,
                closed_at: r.11,
            })
            .collect(),
        Err(error) => return db_export_error("sessions caisse", error),
    };

    let sales = match sqlx::query_as::<_, BackupSale>(
        "SELECT id, receipt_number, store_id, register_id, session_id, cashier_uid, cashier_name,
                payment_method, amount_tendered_minor, change_due_minor, subtotal_minor,
                discount_minor, tax_minor, total_minor, idempotency_key, payload_hash,
                to_char(finalized_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS finalized_at
         FROM pos_local_sales WHERE organization_id = $1 ORDER BY finalized_at ASC",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows,
        Err(error) => return db_export_error("ventes", error),
    };

    let sale_lines = match sqlx::query_as::<_, BackupSaleLine>(
        "SELECT id, sale_id, product_id, snapshot_name, snapshot_sku,
                unit_price_minor, quantity, tax_bps, line_total_minor
         FROM pos_local_sale_lines WHERE organization_id = $1 ORDER BY sale_id ASC, id ASC",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows,
        Err(error) => return db_export_error("lignes de vente", error),
    };

    let returns = match sqlx::query_as::<_, BackupReturn>(
        "SELECT id, return_number, store_id, source_type, source_id, source_reference,
                status, reason, inspection_condition, refund_amount_minor, created_by_uid,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created_at,
                requires_approval, approved_by_uid, refund_idempotency_key,
                CASE WHEN refunded_at IS NULL THEN NULL
                     ELSE to_char(refunded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') END AS refunded_at,
                CASE WHEN restocked_at IS NULL THEN NULL
                     ELSE to_char(restocked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') END AS restocked_at,
                create_idempotency_key
         FROM pos_local_returns WHERE organization_id = $1 ORDER BY created_at ASC",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows,
        Err(error) => return db_export_error("retours", error),
    };

    let return_lines = match sqlx::query_as::<_, BackupReturnLine>(
        "SELECT id, return_id, product_id, snapshot_name, quantity, unit_price_minor, line_refund_minor
         FROM pos_local_return_lines WHERE organization_id = $1 ORDER BY return_id ASC, id ASC",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows,
        Err(error) => return db_export_error("lignes de retour", error),
    };

    let purchase_orders = match sqlx::query_as::<_, BackupPurchaseOrder>(
        "SELECT id, po_number, store_id, warehouse_id, supplier_id, supplier_name, status,
                total_cost_minor, note, cancellation_reason, created_by_uid,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created_at,
                CASE WHEN received_at IS NULL THEN NULL
                     ELSE to_char(received_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') END AS received_at,
                CASE WHEN cancelled_at IS NULL THEN NULL
                     ELSE to_char(cancelled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') END AS cancelled_at
         FROM pos_local_purchase_orders WHERE organization_id = $1 ORDER BY created_at ASC",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows,
        Err(error) => return db_export_error("bons de commande", error),
    };

    let purchase_order_lines = match sqlx::query_as::<_, BackupPurchaseOrderLine>(
        "SELECT id, purchase_order_id, product_id, snapshot_name, snapshot_sku,
                quantity, received_quantity, unit_cost_minor
         FROM pos_local_purchase_order_lines WHERE organization_id = $1 ORDER BY purchase_order_id ASC, id ASC",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows,
        Err(error) => return db_export_error("lignes bons de commande", error),
    };

    let stock_counts = match sqlx::query_as::<_, BackupStockCount>(
        "SELECT id, count_number, store_id, warehouse_id, status, notes, created_by_uid,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created_at,
                CASE WHEN completed_at IS NULL THEN NULL
                     ELSE to_char(completed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') END AS completed_at,
                CASE WHEN cancelled_at IS NULL THEN NULL
                     ELSE to_char(cancelled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') END AS cancelled_at
         FROM pos_local_stock_counts WHERE organization_id = $1 ORDER BY created_at ASC",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows,
        Err(error) => return db_export_error("inventaires", error),
    };

    let stock_count_lines = match sqlx::query_as::<_, BackupStockCountLine>(
        "SELECT id, stock_count_id, product_id, snapshot_sku, snapshot_name,
                expected_quantity, counted_quantity, note
         FROM pos_local_stock_count_lines WHERE organization_id = $1 ORDER BY stock_count_id ASC, id ASC",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows,
        Err(error) => return db_export_error("lignes inventaire", error),
    };

    let delivery_zones = match sqlx::query_as::<_, BackupDeliveryZone>(
        "SELECT id, store_id, wilaya, commune, fee_minor, free_threshold_minor,
                min_order_minor, estimated_delay_label, is_active
         FROM pos_local_delivery_zones WHERE organization_id = $1 ORDER BY wilaya ASC, commune ASC",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows,
        Err(error) => return db_export_error("zones livraison", error),
    };

    let web_orders = match sqlx::query_as::<_, BackupWebOrder>(
        "SELECT id, order_number, tracking_token, store_id, customer_uid, customer_name, customer_phone,
                wilaya, commune, address_line, landmark, fulfillment_mode, payment_method,
                order_status, delivery_status, payment_status,
                assigned_courier_uid, assigned_courier_name,
                subtotal_minor, discount_minor, delivery_fee_minor, total_minor, cod_collected_minor,
                currency::text AS currency, delivery_otp, timeline, attempts, idempotency_key,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created_at,
                to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS updated_at
         FROM pos_local_web_orders WHERE organization_id = $1 ORDER BY created_at ASC",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows,
        Err(error) => return db_export_error("commandes web", error),
    };

    let web_order_lines = match sqlx::query_as::<_, BackupWebOrderLine>(
        "SELECT id, order_id, product_id, snapshot_name, snapshot_sku,
                unit_price_minor, quantity, line_total_minor
         FROM pos_local_web_order_lines WHERE organization_id = $1 ORDER BY order_id ASC, id ASC",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows,
        Err(error) => return db_export_error("lignes commandes web", error),
    };

    let cod_collections = match sqlx::query_as::<_, BackupCodCollection>(
        "SELECT id, store_id, order_id, order_number, courier_uid, courier_name,
                device_id, amount_minor, recipient_name, signature_sha256,
                idempotency_key, payload_hash, recorded_by_uid,
                to_char(collected_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS collected_at
         FROM pos_local_cod_collections WHERE organization_id = $1 ORDER BY collected_at ASC",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows,
        Err(error) => return db_export_error("encaissements COD", error),
    };

    let courier_reconciliations = match sqlx::query_as::<_, BackupCourierReconciliation>(
        "SELECT id, store_id, courier_uid, courier_name, expected_minor,
                handed_over_minor, variance_minor, justification, verified_by_uid,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created_at
         FROM pos_local_courier_reconciliations WHERE organization_id = $1 ORDER BY created_at ASC",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows,
        Err(error) => return db_export_error("rapprochements COD", error),
    };

    let reconciliation_items = match sqlx::query_as::<_, BackupReconciliationItem>(
        "SELECT reconciliation_id, collection_id
         FROM pos_local_courier_reconciliation_items
         WHERE organization_id = $1
         ORDER BY reconciliation_id ASC, collection_id ASC",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows,
        Err(error) => return db_export_error("détails rapprochements COD", error),
    };

    let register_cash_movements = match sqlx::query_as::<_, BackupRegisterCashMovement>(
        "SELECT id, store_id, register_id, session_id, movement_type, amount_minor,
                reason, actor_user_id, actor_uid, actor_name, idempotency_key,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created_at
         FROM pos_local_register_cash_movements WHERE organization_id = $1 ORDER BY created_at ASC",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows,
        Err(error) => return db_export_error("mouvements de caisse", error),
    };

    let store_settings = match sqlx::query_as::<_, BackupStoreSettings>(
        "SELECT store_id, receipt_header, receipt_footer, nif, rc, nis, art,
                phone, address, default_tax_bps,
                to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS updated_at
         FROM pos_local_store_settings WHERE organization_id = $1 ORDER BY store_id ASC",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows,
        Err(error) => return db_export_error("paramètres magasin", error),
    };

    let payload = BackupPayload {
        schema_version: 1,
        installation_id: state.installation.snapshot().installation_id,
        organization_id: query.organization_id,
        organization_name: org_name,
        stores,
        warehouses,
        registers,
        products,
        suppliers,
        stock_movements,
        stock_balances,
        register_sessions,
        sales,
        returns,
        sale_lines,
        return_lines,
        purchase_orders,
        purchase_order_lines,
        stock_counts,
        stock_count_lines,
        delivery_zones,
        web_orders,
        web_order_lines,
        cod_collections,
        courier_reconciliations,
        reconciliation_items,
        register_cash_movements,
        store_settings,
    };

    let checksum_sha256 = match compute_payload_checksum(&payload) {
        Ok(sum) => sum,
        Err(error) => {
            return recovery_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "backup_checksum_failed",
                &format!("Calcul de somme de contrôle impossible : {error}"),
            );
        }
    };

    let _ = sqlx::query(
        "INSERT INTO pos_local_audit_events (organization_id, actor_user_id, action, details)
         VALUES ($1, $2, 'recovery_backup_exported', $3)",
    )
    .bind(query.organization_id)
    .bind(actor.user_id)
    .bind(serde_json::json!({
        "checksum_sha256": checksum_sha256,
        "products": payload.products.len(),
        "sales": payload.sales.len(),
        "stock_movements": payload.stock_movements.len(),
        "purchase_orders": payload.purchase_orders.len(),
        "web_orders": payload.web_orders.len(),
        "cod_collections": payload.cod_collections.len(),
        "register_cash_movements": payload.register_cash_movements.len(),
    }))
    .execute(&state.pool)
    .await;

    (
        StatusCode::OK,
        Json(BackupEnvelope {
            checksum_sha256,
            payload,
        }),
    )
        .into_response()
}

pub async fn verify_backup(
    Extension(actor): Extension<AuthenticatedActor>,
    Json(envelope): Json<BackupEnvelope>,
) -> Response {
    if !actor.is_org_owner(envelope.payload.organization_id) {
        return recovery_error(
            StatusCode::FORBIDDEN,
            "owner_role_required",
            "Seul un propriétaire de l'organisation peut vérifier une sauvegarde.",
        );
    }

    match verify_backup_envelope(&envelope) {
        Ok(summary) => (StatusCode::OK, Json(summary)).into_response(),
        Err(message) => recovery_error(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_backup_envelope",
            &message,
        ),
    }
}

pub async fn restore_backup(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Json(envelope): Json<BackupEnvelope>,
) -> Response {
    let org_id = envelope.payload.organization_id;
    if !actor.is_org_owner(org_id) {
        return recovery_error(
            StatusCode::FORBIDDEN,
            "owner_role_required",
            "Seul un propriétaire peut restaurer une sauvegarde locale.",
        );
    }

    let summary = match verify_backup_envelope(&envelope) {
        Ok(summary) => summary,
        Err(message) => {
            return recovery_error(
                StatusCode::UNPROCESSABLE_ENTITY,
                "invalid_backup_envelope",
                &message,
            );
        }
    };

    let mut tx = match state.pool.begin().await {
        Ok(tx) => tx,
        Err(error) => {
            return recovery_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Base locale indisponible : {error}"),
            );
        }
    };

    for store in &envelope.payload.stores {
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_stores (id, organization_id, name, is_active)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, is_active = EXCLUDED.is_active",
        )
        .bind(store.id)
        .bind(org_id)
        .bind(&store.name)
        .bind(store.is_active)
        .execute(&mut *tx)
        .await
        {
            return recovery_error(
                StatusCode::BAD_REQUEST,
                "restore_store_failed",
                &format!("Restauration magasin impossible : {error}"),
            );
        }
    }

    for warehouse in &envelope.payload.warehouses {
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_warehouses (id, organization_id, store_id, name, is_default, is_active)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT DO NOTHING",
        )
        .bind(warehouse.id)
        .bind(org_id)
        .bind(warehouse.store_id)
        .bind(&warehouse.name)
        .bind(warehouse.is_default)
        .bind(warehouse.is_active)
        .execute(&mut *tx)
        .await
        {
            return recovery_error(
                StatusCode::BAD_REQUEST,
                "restore_warehouse_failed",
                &format!("Restauration entrepôt impossible : {error}"),
            );
        }
    }

    for register in &envelope.payload.registers {
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_registers (id, organization_id, store_id, name, is_default, is_active)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT DO NOTHING",
        )
        .bind(register.id)
        .bind(org_id)
        .bind(register.store_id)
        .bind(&register.name)
        .bind(register.is_default)
        .bind(register.is_active)
        .execute(&mut *tx)
        .await
        {
            return recovery_error(
                StatusCode::BAD_REQUEST,
                "restore_register_failed",
                &format!("Restauration caisse impossible : {error}"),
            );
        }
    }

    for setting in &envelope.payload.store_settings {
        if let Err(error) = sqlx::query(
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
                updated_at = now()",
        )
        .bind(org_id)
        .bind(setting.store_id)
        .bind(&setting.receipt_header)
        .bind(&setting.receipt_footer)
        .bind(&setting.nif)
        .bind(&setting.rc)
        .bind(&setting.nis)
        .bind(&setting.art)
        .bind(&setting.phone)
        .bind(&setting.address)
        .bind(setting.default_tax_bps)
        .execute(&mut *tx)
        .await
        {
            return recovery_error(
                StatusCode::BAD_REQUEST,
                "restore_settings_failed",
                &format!("Restauration paramètres magasin impossible : {error}"),
            );
        }
    }

    for product in &envelope.payload.products {
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_products (
                id, organization_id, sku, barcode, name, name_ar, category, description,
                unit, unit_price_minor, cost_price_minor, tax_bps, allow_offline_sale,
                is_public, is_active, version
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
             ON CONFLICT (id) DO UPDATE SET
                sku = EXCLUDED.sku,
                barcode = EXCLUDED.barcode,
                name = EXCLUDED.name,
                name_ar = EXCLUDED.name_ar,
                category = EXCLUDED.category,
                description = EXCLUDED.description,
                unit = EXCLUDED.unit,
                unit_price_minor = EXCLUDED.unit_price_minor,
                cost_price_minor = EXCLUDED.cost_price_minor,
                tax_bps = EXCLUDED.tax_bps,
                allow_offline_sale = EXCLUDED.allow_offline_sale,
                is_public = EXCLUDED.is_public,
                is_active = EXCLUDED.is_active,
                version = GREATEST(pos_local_products.version, EXCLUDED.version),
                updated_at = now()",
        )
        .bind(product.id)
        .bind(org_id)
        .bind(product.sku.trim().to_uppercase())
        .bind(&product.barcode)
        .bind(&product.name)
        .bind(&product.name_ar)
        .bind(&product.category)
        .bind(&product.description)
        .bind(&product.unit)
        .bind(product.unit_price_minor)
        .bind(product.cost_price_minor)
        .bind(product.tax_bps)
        .bind(product.allow_offline_sale)
        .bind(product.is_public)
        .bind(product.is_active)
        .bind(product.version)
        .execute(&mut *tx)
        .await
        {
            return recovery_error(
                StatusCode::BAD_REQUEST,
                "restore_product_failed",
                &format!("Restauration produit impossible : {error}"),
            );
        }
    }

    for supplier in &envelope.payload.suppliers {
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_suppliers (
                id, organization_id, name, contact_name, phone, email, wilaya, nif, is_active
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             ON CONFLICT (id) DO UPDATE SET
                name = EXCLUDED.name,
                contact_name = EXCLUDED.contact_name,
                phone = EXCLUDED.phone,
                email = EXCLUDED.email,
                wilaya = EXCLUDED.wilaya,
                nif = EXCLUDED.nif,
                is_active = EXCLUDED.is_active,
                updated_at = now()",
        )
        .bind(supplier.id)
        .bind(org_id)
        .bind(&supplier.name)
        .bind(&supplier.contact_name)
        .bind(&supplier.phone)
        .bind(&supplier.email)
        .bind(&supplier.wilaya)
        .bind(&supplier.nif)
        .bind(supplier.is_active)
        .execute(&mut *tx)
        .await
        {
            return recovery_error(
                StatusCode::BAD_REQUEST,
                "restore_supplier_failed",
                &format!("Restauration fournisseur impossible : {error}"),
            );
        }
    }

    for po in &envelope.payload.purchase_orders {
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_purchase_orders (
                id, po_number, organization_id, store_id, warehouse_id, supplier_id,
                supplier_name, status, total_cost_minor, note, cancellation_reason,
                created_by_uid, created_at, received_at, cancelled_at
             ) VALUES (
                $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
                COALESCE(NULLIF($13, '')::timestamptz, now()),
                NULLIF($14, '')::timestamptz,
                NULLIF($15, '')::timestamptz
             )
             ON CONFLICT DO NOTHING",
        )
        .bind(po.id)
        .bind(&po.po_number)
        .bind(org_id)
        .bind(po.store_id)
        .bind(po.warehouse_id)
        .bind(po.supplier_id)
        .bind(&po.supplier_name)
        .bind(&po.status)
        .bind(po.total_cost_minor)
        .bind(&po.note)
        .bind(&po.cancellation_reason)
        .bind(&po.created_by_uid)
        .bind(&po.created_at)
        .bind(po.received_at.as_deref().unwrap_or(""))
        .bind(po.cancelled_at.as_deref().unwrap_or(""))
        .execute(&mut *tx)
        .await
        {
            return recovery_error(
                StatusCode::BAD_REQUEST,
                "restore_purchase_order_failed",
                &format!("Restauration bon de commande impossible : {error}"),
            );
        }
    }

    for line in &envelope.payload.purchase_order_lines {
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_purchase_order_lines (
                id, organization_id, purchase_order_id, product_id, snapshot_name,
                snapshot_sku, quantity, received_quantity, unit_cost_minor
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             ON CONFLICT DO NOTHING",
        )
        .bind(line.id)
        .bind(org_id)
        .bind(line.purchase_order_id)
        .bind(line.product_id)
        .bind(&line.snapshot_name)
        .bind(&line.snapshot_sku)
        .bind(line.quantity)
        .bind(line.received_quantity)
        .bind(line.unit_cost_minor)
        .execute(&mut *tx)
        .await
        {
            return recovery_error(
                StatusCode::BAD_REQUEST,
                "restore_purchase_order_line_failed",
                &format!("Restauration ligne bon de commande impossible : {error}"),
            );
        }
    }

    for sc in &envelope.payload.stock_counts {
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_stock_counts (
                id, count_number, organization_id, store_id, warehouse_id, status,
                notes, created_by_uid, created_at, completed_at, cancelled_at
             ) VALUES (
                $1, $2, $3, $4, $5, $6, $7, $8,
                COALESCE(NULLIF($9, '')::timestamptz, now()),
                NULLIF($10, '')::timestamptz,
                NULLIF($11, '')::timestamptz
             )
             ON CONFLICT DO NOTHING",
        )
        .bind(sc.id)
        .bind(&sc.count_number)
        .bind(org_id)
        .bind(sc.store_id)
        .bind(sc.warehouse_id)
        .bind(&sc.status)
        .bind(&sc.notes)
        .bind(&sc.created_by_uid)
        .bind(&sc.created_at)
        .bind(sc.completed_at.as_deref().unwrap_or(""))
        .bind(sc.cancelled_at.as_deref().unwrap_or(""))
        .execute(&mut *tx)
        .await
        {
            return recovery_error(
                StatusCode::BAD_REQUEST,
                "restore_stock_count_failed",
                &format!("Restauration inventaire impossible : {error}"),
            );
        }
    }

    for scl in &envelope.payload.stock_count_lines {
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_stock_count_lines (
                id, organization_id, stock_count_id, product_id, snapshot_sku,
                snapshot_name, expected_quantity, counted_quantity, note
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             ON CONFLICT DO NOTHING",
        )
        .bind(scl.id)
        .bind(org_id)
        .bind(scl.stock_count_id)
        .bind(scl.product_id)
        .bind(&scl.snapshot_sku)
        .bind(&scl.snapshot_name)
        .bind(scl.expected_quantity)
        .bind(scl.counted_quantity)
        .bind(&scl.note)
        .execute(&mut *tx)
        .await
        {
            return recovery_error(
                StatusCode::BAD_REQUEST,
                "restore_stock_count_line_failed",
                &format!("Restauration ligne inventaire impossible : {error}"),
            );
        }
    }

    for session in &envelope.payload.register_sessions {
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_register_sessions (
                id, organization_id, store_id, register_id, opened_by_uid, opened_by_name,
                opening_cash_minor, closing_cash_minor, expected_cash_minor, variance_minor,
                status, opened_at, closed_at
             ) VALUES (
                $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
                COALESCE(NULLIF($12, '')::timestamptz, now()),
                NULLIF($13, '')::timestamptz
             )
             ON CONFLICT DO NOTHING",
        )
        .bind(session.id)
        .bind(org_id)
        .bind(session.store_id)
        .bind(session.register_id)
        .bind(&session.opened_by_uid)
        .bind(&session.opened_by_name)
        .bind(session.opening_cash_minor)
        .bind(session.closing_cash_minor)
        .bind(session.expected_cash_minor)
        .bind(session.variance_minor)
        .bind(&session.status)
        .bind(&session.opened_at)
        .bind(session.closed_at.as_deref().unwrap_or(""))
        .execute(&mut *tx)
        .await
        {
            return recovery_error(
                StatusCode::BAD_REQUEST,
                "restore_register_session_failed",
                &format!("Restauration session caisse impossible : {error}"),
            );
        }
    }

    for cash_mov in &envelope.payload.register_cash_movements {
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_register_cash_movements (
                id, organization_id, store_id, register_id, session_id, movement_type,
                amount_minor, reason, actor_user_id, actor_uid, actor_name, idempotency_key, created_at
             ) VALUES (
                $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
                COALESCE(NULLIF($13, '')::timestamptz, now())
             )
             ON CONFLICT DO NOTHING",
        )
        .bind(cash_mov.id)
        .bind(org_id)
        .bind(cash_mov.store_id)
        .bind(cash_mov.register_id)
        .bind(cash_mov.session_id)
        .bind(&cash_mov.movement_type)
        .bind(cash_mov.amount_minor)
        .bind(&cash_mov.reason)
        .bind(cash_mov.actor_user_id)
        .bind(&cash_mov.actor_uid)
        .bind(&cash_mov.actor_name)
        .bind(&cash_mov.idempotency_key)
        .bind(&cash_mov.created_at)
        .execute(&mut *tx)
        .await
        {
            return recovery_error(
                StatusCode::BAD_REQUEST,
                "restore_cash_movement_failed",
                &format!("Restauration mouvement caisse impossible : {error}"),
            );
        }
    }

    for sale in &envelope.payload.sales {
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_sales (
                id, receipt_number, organization_id, store_id, register_id, session_id,
                cashier_uid, cashier_name, payment_method, amount_tendered_minor, change_due_minor,
                subtotal_minor, discount_minor, tax_minor, total_minor, idempotency_key,
                payload_hash, finalized_at
             ) VALUES (
                $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
                COALESCE(NULLIF($18, '')::timestamptz, now())
             )
             ON CONFLICT DO NOTHING",
        )
        .bind(sale.id)
        .bind(&sale.receipt_number)
        .bind(org_id)
        .bind(sale.store_id)
        .bind(sale.register_id)
        .bind(sale.session_id)
        .bind(&sale.cashier_uid)
        .bind(&sale.cashier_name)
        .bind(&sale.payment_method)
        .bind(sale.amount_tendered_minor)
        .bind(sale.change_due_minor)
        .bind(sale.subtotal_minor)
        .bind(sale.discount_minor)
        .bind(sale.tax_minor)
        .bind(sale.total_minor)
        .bind(&sale.idempotency_key)
        .bind(&sale.payload_hash)
        .bind(&sale.finalized_at)
        .execute(&mut *tx)
        .await
        {
            return recovery_error(
                StatusCode::BAD_REQUEST,
                "restore_sale_failed",
                &format!("Restauration vente impossible : {error}"),
            );
        }
    }

    for line in &envelope.payload.sale_lines {
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_sale_lines (
                id, organization_id, sale_id, product_id, snapshot_name, snapshot_sku,
                unit_price_minor, quantity, tax_bps, line_total_minor
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
             ON CONFLICT DO NOTHING",
        )
        .bind(line.id)
        .bind(org_id)
        .bind(line.sale_id)
        .bind(line.product_id)
        .bind(&line.snapshot_name)
        .bind(&line.snapshot_sku)
        .bind(line.unit_price_minor)
        .bind(line.quantity)
        .bind(line.tax_bps)
        .bind(line.line_total_minor)
        .execute(&mut *tx)
        .await
        {
            return recovery_error(
                StatusCode::BAD_REQUEST,
                "restore_sale_line_failed",
                &format!("Restauration ligne de vente impossible : {error}"),
            );
        }
    }

    for ret in &envelope.payload.returns {
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_returns (
                id, return_number, organization_id, store_id, source_type, source_id,
                source_reference, status, reason, inspection_condition, refund_amount_minor,
                requires_approval, approved_by_uid, refund_idempotency_key,
                refunded_at, restocked_at, create_idempotency_key, created_by_uid, created_at
             ) VALUES (
                $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
                NULLIF($15, '')::timestamptz,
                NULLIF($16, '')::timestamptz,
                $17, $18,
                COALESCE(NULLIF($19, '')::timestamptz, now())
             )
             ON CONFLICT DO NOTHING",
        )
        .bind(ret.id)
        .bind(&ret.return_number)
        .bind(org_id)
        .bind(ret.store_id)
        .bind(&ret.source_type)
        .bind(ret.source_id)
        .bind(&ret.source_reference)
        .bind(&ret.status)
        .bind(&ret.reason)
        .bind(&ret.inspection_condition)
        .bind(ret.refund_amount_minor)
        .bind(ret.requires_approval.unwrap_or(false))
        .bind(&ret.approved_by_uid)
        .bind(&ret.refund_idempotency_key)
        .bind(ret.refunded_at.as_deref().unwrap_or(""))
        .bind(ret.restocked_at.as_deref().unwrap_or(""))
        .bind(&ret.create_idempotency_key)
        .bind(&ret.created_by_uid)
        .bind(&ret.created_at)
        .execute(&mut *tx)
        .await
        {
            return recovery_error(
                StatusCode::BAD_REQUEST,
                "restore_return_failed",
                &format!("Restauration retour impossible : {error}"),
            );
        }
    }

    for rl in &envelope.payload.return_lines {
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_return_lines (
                id, organization_id, return_id, product_id, snapshot_name,
                quantity, unit_price_minor, line_refund_minor
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             ON CONFLICT DO NOTHING",
        )
        .bind(rl.id)
        .bind(org_id)
        .bind(rl.return_id)
        .bind(rl.product_id)
        .bind(&rl.snapshot_name)
        .bind(rl.quantity)
        .bind(rl.unit_price_minor)
        .bind(rl.line_refund_minor)
        .execute(&mut *tx)
        .await
        {
            return recovery_error(
                StatusCode::BAD_REQUEST,
                "restore_return_line_failed",
                &format!("Restauration ligne retour impossible : {error}"),
            );
        }
    }

    for zone in &envelope.payload.delivery_zones {
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_delivery_zones (
                id, organization_id, store_id, wilaya, commune, fee_minor,
                free_threshold_minor, min_order_minor, estimated_delay_label, is_active
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
             ON CONFLICT DO NOTHING",
        )
        .bind(zone.id)
        .bind(org_id)
        .bind(zone.store_id)
        .bind(&zone.wilaya)
        .bind(&zone.commune)
        .bind(zone.fee_minor)
        .bind(zone.free_threshold_minor)
        .bind(zone.min_order_minor)
        .bind(&zone.estimated_delay_label)
        .bind(zone.is_active)
        .execute(&mut *tx)
        .await
        {
            return recovery_error(
                StatusCode::BAD_REQUEST,
                "restore_delivery_zone_failed",
                &format!("Restauration zone livraison impossible : {error}"),
            );
        }
    }

    for ord in &envelope.payload.web_orders {
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_web_orders (
                id, order_number, tracking_token, organization_id, store_id, customer_uid,
                customer_name, customer_phone, wilaya, commune, address_line, landmark,
                fulfillment_mode, payment_method, order_status, delivery_status, payment_status,
                assigned_courier_uid, assigned_courier_name, subtotal_minor, discount_minor,
                delivery_fee_minor, total_minor, cod_collected_minor, currency, delivery_otp,
                timeline, attempts, idempotency_key, created_at, updated_at
             ) VALUES (
                $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
                $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29,
                COALESCE(NULLIF($30, '')::timestamptz, now()),
                COALESCE(NULLIF($31, '')::timestamptz, now())
             )
             ON CONFLICT DO NOTHING",
        )
        .bind(ord.id)
        .bind(&ord.order_number)
        .bind(&ord.tracking_token)
        .bind(org_id)
        .bind(ord.store_id)
        .bind(&ord.customer_uid)
        .bind(&ord.customer_name)
        .bind(&ord.customer_phone)
        .bind(&ord.wilaya)
        .bind(&ord.commune)
        .bind(&ord.address_line)
        .bind(&ord.landmark)
        .bind(&ord.fulfillment_mode)
        .bind(&ord.payment_method)
        .bind(&ord.order_status)
        .bind(&ord.delivery_status)
        .bind(&ord.payment_status)
        .bind(&ord.assigned_courier_uid)
        .bind(&ord.assigned_courier_name)
        .bind(ord.subtotal_minor)
        .bind(ord.discount_minor)
        .bind(ord.delivery_fee_minor)
        .bind(ord.total_minor)
        .bind(ord.cod_collected_minor)
        .bind(&ord.currency)
        .bind(&ord.delivery_otp)
        .bind(&ord.timeline)
        .bind(&ord.attempts)
        .bind(&ord.idempotency_key)
        .bind(&ord.created_at)
        .bind(&ord.updated_at)
        .execute(&mut *tx)
        .await
        {
            return recovery_error(
                StatusCode::BAD_REQUEST,
                "restore_web_order_failed",
                &format!("Restauration commande web impossible : {error}"),
            );
        }
    }

    for wl in &envelope.payload.web_order_lines {
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_web_order_lines (
                id, organization_id, order_id, product_id, snapshot_name, snapshot_sku,
                unit_price_minor, quantity, line_total_minor
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             ON CONFLICT DO NOTHING",
        )
        .bind(wl.id)
        .bind(org_id)
        .bind(wl.order_id)
        .bind(wl.product_id)
        .bind(&wl.snapshot_name)
        .bind(&wl.snapshot_sku)
        .bind(wl.unit_price_minor)
        .bind(wl.quantity)
        .bind(wl.line_total_minor)
        .execute(&mut *tx)
        .await
        {
            return recovery_error(
                StatusCode::BAD_REQUEST,
                "restore_web_order_line_failed",
                &format!("Restauration ligne commande web impossible : {error}"),
            );
        }
    }

    for cod in &envelope.payload.cod_collections {
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_cod_collections (
                id, organization_id, store_id, order_id, order_number, courier_uid,
                courier_name, device_id, amount_minor, recipient_name, signature_sha256,
                idempotency_key, payload_hash, recorded_by_uid, collected_at
             ) VALUES (
                $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
                COALESCE(NULLIF($15, '')::timestamptz, now())
             )
             ON CONFLICT DO NOTHING",
        )
        .bind(cod.id)
        .bind(org_id)
        .bind(cod.store_id)
        .bind(cod.order_id)
        .bind(&cod.order_number)
        .bind(&cod.courier_uid)
        .bind(&cod.courier_name)
        .bind(&cod.device_id)
        .bind(cod.amount_minor)
        .bind(&cod.recipient_name)
        .bind(&cod.signature_sha256)
        .bind(&cod.idempotency_key)
        .bind(&cod.payload_hash)
        .bind(&cod.recorded_by_uid)
        .bind(&cod.collected_at)
        .execute(&mut *tx)
        .await
        {
            return recovery_error(
                StatusCode::BAD_REQUEST,
                "restore_cod_collection_failed",
                &format!("Restauration encaissement COD impossible : {error}"),
            );
        }
    }

    for rec in &envelope.payload.courier_reconciliations {
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_courier_reconciliations (
                id, organization_id, store_id, courier_uid, courier_name,
                expected_minor, handed_over_minor, variance_minor, justification,
                verified_by_uid, created_at
             ) VALUES (
                $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
                COALESCE(NULLIF($11, '')::timestamptz, now())
             )
             ON CONFLICT DO NOTHING",
        )
        .bind(rec.id)
        .bind(org_id)
        .bind(rec.store_id)
        .bind(&rec.courier_uid)
        .bind(&rec.courier_name)
        .bind(rec.expected_minor)
        .bind(rec.handed_over_minor)
        .bind(rec.variance_minor)
        .bind(&rec.justification)
        .bind(&rec.verified_by_uid)
        .bind(&rec.created_at)
        .execute(&mut *tx)
        .await
        {
            return recovery_error(
                StatusCode::BAD_REQUEST,
                "restore_reconciliation_failed",
                &format!("Restauration rapprochement COD impossible : {error}"),
            );
        }
    }

    for item in &envelope.payload.reconciliation_items {
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_courier_reconciliation_items (
                organization_id, reconciliation_id, collection_id
             ) VALUES ($1, $2, $3)
             ON CONFLICT DO NOTHING",
        )
        .bind(org_id)
        .bind(item.reconciliation_id)
        .bind(item.collection_id)
        .execute(&mut *tx)
        .await
        {
            return recovery_error(
                StatusCode::BAD_REQUEST,
                "restore_reconciliation_item_failed",
                &format!("Restauration détail rapprochement COD impossible : {error}"),
            );
        }
    }

    // Re-insert missing immutable stock movements idempotently, then rebuild balance projections.
    for movement in &envelope.payload.stock_movements {
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_stock_movements (
                id, organization_id, warehouse_id, product_id, delta, reason,
                reference_type, reference_id, actor_uid, idempotency_key, created_at
             ) VALUES (
                $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
                COALESCE(NULLIF($11, '')::timestamptz, now())
             )
             ON CONFLICT DO NOTHING",
        )
        .bind(movement.id)
        .bind(org_id)
        .bind(movement.warehouse_id)
        .bind(movement.product_id)
        .bind(movement.delta)
        .bind(&movement.reason)
        .bind(&movement.reference_type)
        .bind(&movement.reference_id)
        .bind(&movement.actor_uid)
        .bind(&movement.idempotency_key)
        .bind(&movement.created_at)
        .execute(&mut *tx)
        .await
        {
            return recovery_error(
                StatusCode::BAD_REQUEST,
                "restore_movement_failed",
                &format!("Restauration mouvement de stock impossible : {error}"),
            );
        }
    }

    if let Err(error) = sqlx::query(
        "INSERT INTO pos_local_stock_balances (organization_id, warehouse_id, product_id, quantity_on_hand, quantity_reserved, updated_at)
         SELECT m.organization_id, m.warehouse_id, m.product_id, COALESCE(SUM(m.delta), 0), 0, now()
         FROM pos_local_stock_movements m
         WHERE m.organization_id = $1
         GROUP BY m.organization_id, m.warehouse_id, m.product_id
         ON CONFLICT (organization_id, warehouse_id, product_id)
         DO UPDATE SET quantity_on_hand = EXCLUDED.quantity_on_hand, updated_at = now()",
    )
    .bind(org_id)
    .execute(&mut *tx)
    .await
    {
        return recovery_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "restore_balance_rebuild_failed",
            &format!("Recalcul des soldes de stock impossible : {error}"),
        );
    }

    let _ = sqlx::query(
        "INSERT INTO pos_local_audit_events (organization_id, actor_user_id, action, details)
         VALUES ($1, $2, 'recovery_backup_restored', $3)",
    )
    .bind(org_id)
    .bind(actor.user_id)
    .bind(serde_json::json!({
        "checksum_sha256": envelope.checksum_sha256,
        "stores": summary.stores,
        "products": summary.products,
        "stock_movements": summary.stock_movements,
        "purchase_orders": summary.purchase_orders,
        "web_orders": summary.web_orders,
        "cod_collections": summary.cod_collections,
        "register_cash_movements": summary.register_cash_movements,
    }))
    .execute(&mut *tx)
    .await;

    if let Err(error) = tx.commit().await {
        return recovery_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "restore_commit_failed",
            &format!("Validation de restauration impossible : {error}"),
        );
    }

    (
        StatusCode::OK,
        Json(serde_json::json!({
            "restored": true,
            "summary": summary,
        })),
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_payload() -> BackupPayload {
        BackupPayload {
            schema_version: 1,
            installation_id: "pos_test_install".to_string(),
            organization_id: Uuid::new_v4(),
            organization_name: "Quincaillerie Centrale".to_string(),
            stores: vec![],
            warehouses: vec![],
            registers: vec![],
            products: vec![],
            suppliers: vec![],
            stock_movements: vec![],
            stock_balances: vec![],
            register_sessions: vec![],
            sales: vec![],
            returns: vec![],
            sale_lines: vec![],
            return_lines: vec![],
            purchase_orders: vec![],
            purchase_order_lines: vec![],
            stock_counts: vec![],
            stock_count_lines: vec![],
            delivery_zones: vec![],
            web_orders: vec![],
            web_order_lines: vec![],
            cod_collections: vec![],
            courier_reconciliations: vec![],
            reconciliation_items: vec![],
            register_cash_movements: vec![],
            store_settings: vec![],
        }
    }

    #[test]
    fn checksum_verification_detects_tampering_and_bad_schema() {
        let payload = sample_payload();
        let checksum_sha256 = compute_payload_checksum(&payload).expect("checksum");
        let envelope = BackupEnvelope {
            checksum_sha256,
            payload,
        };
        assert!(verify_backup_envelope(&envelope).is_ok());

        let mut tampered = envelope.clone();
        tampered.payload.organization_name = "Autre Entreprise".to_string();
        assert!(verify_backup_envelope(&tampered).is_err());

        let mut wrong_version = envelope;
        wrong_version.payload.schema_version = 99;
        assert!(verify_backup_envelope(&wrong_version).is_err());
    }

    #[test]
    fn legacy_v1_payload_without_extended_fields_still_verifies_checksum() {
        let org_id = Uuid::new_v4();
        let legacy_json = serde_json::json!({
            "schema_version": 1,
            "installation_id": "pos_legacy_1",
            "organization_id": org_id,
            "organization_name": "Quincaillerie Historique",
            "stores": [],
            "warehouses": [],
            "registers": [],
            "products": [],
            "suppliers": [],
            "stock_movements": [],
            "stock_balances": [],
            "register_sessions": [],
            "sales": [],
            "returns": []
        });
        let legacy_bytes = serde_json::to_vec(&legacy_json).expect("serialize legacy");
        let digest = Sha256::digest(&legacy_bytes);
        let checksum_sha256: String = digest.iter().map(|b| format!("{b:02x}")).collect();

        let payload: BackupPayload = serde_json::from_value(legacy_json).expect("decode legacy");
        let envelope = BackupEnvelope {
            checksum_sha256,
            payload,
        };
        let summary = verify_backup_envelope(&envelope).expect("legacy v1 checksum matches");
        assert!(summary.valid);
        assert_eq!(summary.purchase_orders, 0);
        assert_eq!(summary.web_orders, 0);
        assert_eq!(summary.cod_collections, 0);
        assert_eq!(summary.register_cash_movements, 0);
    }

    #[test]
    fn full_v1_payload_roundtrip_verifies_all_counts() {
        let mut payload = sample_payload();
        let store_id = Uuid::new_v4();
        let warehouse_id = Uuid::new_v4();
        let supplier_id = Uuid::new_v4();
        let po_id = Uuid::new_v4();
        let order_id = Uuid::new_v4();
        let cod_id = Uuid::new_v4();
        let reg_id = Uuid::new_v4();
        let sess_id = Uuid::new_v4();

        payload.purchase_orders.push(BackupPurchaseOrder {
            id: po_id,
            po_number: "PO-001".to_string(),
            store_id,
            warehouse_id,
            supplier_id,
            supplier_name: "Fournisseur Test".to_string(),
            status: "ordered".to_string(),
            total_cost_minor: 50000,
            note: None,
            cancellation_reason: None,
            created_by_uid: "u1".to_string(),
            created_at: "2026-12-17T00:00:00Z".to_string(),
            received_at: None,
            cancelled_at: None,
        });
        payload.web_orders.push(BackupWebOrder {
            id: order_id,
            order_number: "CMD-001".to_string(),
            tracking_token: "tok".to_string(),
            store_id,
            customer_uid: None,
            customer_name: "Client".to_string(),
            customer_phone: "0550112233".to_string(),
            wilaya: "Alger".to_string(),
            commune: "Hydra".to_string(),
            address_line: "Rue 1".to_string(),
            landmark: None,
            fulfillment_mode: "home_delivery".to_string(),
            payment_method: "cash_on_delivery".to_string(),
            order_status: "placed".to_string(),
            delivery_status: "scheduled".to_string(),
            payment_status: "pending_collection".to_string(),
            assigned_courier_uid: None,
            assigned_courier_name: None,
            subtotal_minor: 10000,
            discount_minor: 0,
            delivery_fee_minor: 5000,
            total_minor: 15000,
            cod_collected_minor: None,
            currency: "DZD".to_string(),
            delivery_otp: "1234".to_string(),
            timeline: serde_json::json!([]),
            attempts: serde_json::json!([]),
            idempotency_key: "ord-key-001".to_string(),
            created_at: "2026-12-17T00:00:00Z".to_string(),
            updated_at: "2026-12-17T00:00:00Z".to_string(),
        });
        payload.cod_collections.push(BackupCodCollection {
            id: cod_id,
            store_id,
            order_id,
            order_number: "CMD-001".to_string(),
            courier_uid: "cour-1".to_string(),
            courier_name: "Karim".to_string(),
            device_id: "dev-1".to_string(),
            amount_minor: 15000,
            recipient_name: "Client".to_string(),
            signature_sha256: "abc".to_string(),
            idempotency_key: "cod-key-001".to_string(),
            payload_hash: "def".to_string(),
            recorded_by_uid: "cour-1".to_string(),
            collected_at: "2026-12-17T00:00:00Z".to_string(),
        });
        payload
            .register_cash_movements
            .push(BackupRegisterCashMovement {
                id: Uuid::new_v4(),
                store_id,
                register_id: reg_id,
                session_id: sess_id,
                movement_type: "pay_in".to_string(),
                amount_minor: 20000,
                reason: "Fond de caisse".to_string(),
                actor_user_id: Uuid::new_v4(),
                actor_uid: "u1".to_string(),
                actor_name: "Admin".to_string(),
                idempotency_key: "cash-in-001".to_string(),
                created_at: "2026-12-17T00:00:00Z".to_string(),
            });

        let checksum_sha256 = compute_payload_checksum(&payload).expect("checksum");
        let envelope = BackupEnvelope {
            checksum_sha256,
            payload,
        };
        let summary = verify_backup_envelope(&envelope).expect("valid summary");
        assert_eq!(summary.purchase_orders, 1);
        assert_eq!(summary.web_orders, 1);
        assert_eq!(summary.cod_collections, 1);
        assert_eq!(summary.register_cash_movements, 1);
    }
}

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

#[derive(Clone, Debug, Deserialize, Serialize)]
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

#[derive(Clone, Debug, Deserialize, Serialize)]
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

pub fn verify_backup_envelope(envelope: &BackupEnvelope) -> Result<BackupVerifySummary, String> {
    if envelope.payload.schema_version != 1 {
        return Err(
            "Version de sauvegarde non prise en charge (schema_version = 1 requis).".into(),
        );
    }
    let expected = compute_payload_checksum(&envelope.payload)
        .map_err(|e| format!("Sérialisation de vérification impossible : {e}"))?;
    if !crate::constant_time_token_eq(&expected, envelope.checksum_sha256.trim()) {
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
    })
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

    let stores = sqlx::query_as::<_, (Uuid, String, bool)>(
        "SELECT id, name, is_active FROM pos_local_stores WHERE organization_id = $1 ORDER BY id",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    .map(|rows| {
        rows.into_iter()
            .map(|(id, name, is_active)| BackupStore {
                id,
                name,
                is_active,
            })
            .collect()
    })
    .unwrap_or_default();

    let warehouses = sqlx::query_as::<_, (Uuid, Uuid, String, bool, bool)>(
        "SELECT id, store_id, name, is_default, is_active
         FROM pos_local_warehouses WHERE organization_id = $1 ORDER BY id",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    .map(|rows| {
        rows.into_iter()
            .map(
                |(id, store_id, name, is_default, is_active)| BackupWarehouse {
                    id,
                    store_id,
                    name,
                    is_default,
                    is_active,
                },
            )
            .collect()
    })
    .unwrap_or_default();

    let registers = sqlx::query_as::<_, (Uuid, Uuid, String, bool, bool)>(
        "SELECT id, store_id, name, is_default, is_active
         FROM pos_local_registers WHERE organization_id = $1 ORDER BY id",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    .map(|rows| {
        rows.into_iter()
            .map(
                |(id, store_id, name, is_default, is_active)| BackupRegister {
                    id,
                    store_id,
                    name,
                    is_default,
                    is_active,
                },
            )
            .collect()
    })
    .unwrap_or_default();

    let products = sqlx::query_as::<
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
    .map(|rows| {
        rows.into_iter()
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
            .collect()
    })
    .unwrap_or_default();

    let suppliers = sqlx::query_as::<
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
    .map(|rows| {
        rows.into_iter()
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
            .collect()
    })
    .unwrap_or_default();

    let stock_movements = sqlx::query_as::<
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
    .map(|rows| {
        rows.into_iter()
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
            .collect()
    })
    .unwrap_or_default();

    let stock_balances = sqlx::query_as::<_, (Uuid, Uuid, f64, f64)>(
        "SELECT warehouse_id, product_id, quantity_on_hand, quantity_reserved
         FROM pos_local_stock_balances WHERE organization_id = $1 ORDER BY warehouse_id, product_id",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    .map(|rows| {
        rows.into_iter()
            .map(|r| BackupStockBalance {
                warehouse_id: r.0,
                product_id: r.1,
                quantity_on_hand: r.2,
                quantity_reserved: r.3,
            })
            .collect()
    })
    .unwrap_or_default();

    let register_sessions = sqlx::query_as::<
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
    .map(|rows| {
        rows.into_iter()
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
            .collect()
    })
    .unwrap_or_default();

    let sales = sqlx::query_as::<
        _,
        (
            Uuid,
            String,
            Uuid,
            Uuid,
            Uuid,
            String,
            String,
            String,
            i64,
            i64,
            i64,
            i64,
            i64,
            i64,
            String,
            String,
            String,
        ),
    >(
        "SELECT id, receipt_number, store_id, register_id, session_id, cashier_uid, cashier_name,
                payment_method, amount_tendered_minor, change_due_minor, subtotal_minor,
                discount_minor, tax_minor, total_minor, idempotency_key, payload_hash,
                to_char(finalized_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')
         FROM pos_local_sales WHERE organization_id = $1 ORDER BY finalized_at ASC",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    .map(|rows| {
        rows.into_iter()
            .map(|r| BackupSale {
                id: r.0,
                receipt_number: r.1,
                store_id: r.2,
                register_id: r.3,
                session_id: r.4,
                cashier_uid: r.5,
                cashier_name: r.6,
                payment_method: r.7,
                amount_tendered_minor: r.8,
                change_due_minor: r.9,
                subtotal_minor: r.10,
                discount_minor: r.11,
                tax_minor: r.12,
                total_minor: r.13,
                idempotency_key: r.14,
                payload_hash: r.15,
                finalized_at: r.16,
            })
            .collect()
    })
    .unwrap_or_default();

    let returns = sqlx::query_as::<
        _,
        (
            Uuid,
            String,
            Uuid,
            String,
            Uuid,
            String,
            String,
            String,
            String,
            i64,
            String,
            String,
        ),
    >(
        "SELECT id, return_number, store_id, source_type, source_id, source_reference,
                status, reason, inspection_condition, refund_amount_minor, created_by_uid,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')
         FROM pos_local_returns WHERE organization_id = $1 ORDER BY created_at ASC",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    .map(|rows| {
        rows.into_iter()
            .map(|r| BackupReturn {
                id: r.0,
                return_number: r.1,
                store_id: r.2,
                source_type: r.3,
                source_id: r.4,
                source_reference: r.5,
                status: r.6,
                reason: r.7,
                inspection_condition: r.8,
                refund_amount_minor: r.9,
                created_by_uid: r.10,
                created_at: r.11,
            })
            .collect()
    })
    .unwrap_or_default();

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
             ON CONFLICT (id) DO NOTHING",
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
             ON CONFLICT (id) DO NOTHING",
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
             ON CONFLICT (id) DO NOTHING",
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

    // Re-insert missing immutable stock movements idempotently, then rebuild balance projections.
    for movement in &envelope.payload.stock_movements {
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_stock_movements (
                id, organization_id, warehouse_id, product_id, delta, reason,
                reference_type, reference_id, actor_uid, idempotency_key
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
             ON CONFLICT (organization_id, idempotency_key) DO NOTHING",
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
}

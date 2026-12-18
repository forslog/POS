use std::{collections::BTreeMap, str::FromStr};

use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Extension, Json,
};
use pos_core::{
    orders::{
        create_return_request, process_return_step, CreateReturnRequestInput,
        ProcessReturnStepInput, ReturnRequestItem,
    },
    reports::compute_session_z_report,
    rules::{
        attempt_mutate_finalized_sale, finalize_pos_sale, has_permission, FinalizePosSaleInput,
        FinalizePosSaleItem,
    },
    types::{
        InspectionCondition, PaymentMethod, Permission, Product, RegisterSession,
        RegisterSessionStatus, ReturnLine, ReturnRecord, ReturnSourceType, ReturnStatus, Sale,
        SaleLine, SaleStatus, StockMovement, StockMovementReason, StockReferenceType, SyncState,
    },
};
use serde::{Deserialize, Serialize};
use sqlx::Postgres;
use uuid::Uuid;

use crate::{
    auth::AuthenticatedActor,
    context::{
        append_audit_event, append_outbox_event, domain_error_response, has_any_store_permission,
        json_error, resolve_store_scope, unix_seconds_now,
    },
    orders::load_order_by_id_tx,
    AppState,
};

#[derive(Serialize)]
pub struct RegisterOverviewReply {
    pub store_id: Uuid,
    pub store_name: String,
    pub warehouse_id: Uuid,
    pub register_id: Uuid,
    pub register_name: String,
    pub open_session: Option<RegisterSessionDto>,
}

#[derive(Clone, Debug, Serialize)]
pub struct RegisterDto {
    pub id: Uuid,
    pub organization_id: Uuid,
    pub store_id: Uuid,
    pub name: String,
    pub is_default: bool,
    pub is_active: bool,
    pub open_session_id: Option<Uuid>,
    pub created_at: String,
}

#[derive(Deserialize)]
pub struct CreateRegisterInput {
    pub name: String,
    #[serde(default)]
    pub is_default: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct CashMovementDto {
    pub id: Uuid,
    pub organization_id: Uuid,
    pub store_id: Uuid,
    pub register_id: Uuid,
    pub session_id: Uuid,
    pub movement_type: String,
    pub amount_minor: i64,
    pub reason: String,
    pub actor_uid: String,
    pub actor_name: String,
    pub idempotency_key: String,
    pub created_at: String,
}

#[derive(Deserialize)]
pub struct RecordCashMovementInput {
    pub session_id: Option<Uuid>,
    pub register_id: Option<Uuid>,
    pub movement_type: String,
    pub amount_minor: i64,
    pub reason: String,
    pub idempotency_key: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct RegisterSessionDto {
    pub id: Uuid,
    pub organization_id: Uuid,
    pub store_id: Uuid,
    pub register_id: Uuid,
    pub opened_by_uid: String,
    pub opened_by_name: String,
    pub opening_cash_minor: i64,
    pub closing_cash_minor: Option<i64>,
    pub expected_cash_minor: Option<i64>,
    pub variance_minor: Option<i64>,
    pub variance_note: Option<String>,
    pub status: String,
    pub opened_at: String,
    pub closed_at: Option<String>,
}

#[derive(Serialize)]
pub struct ZReportDto {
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
    pub pay_in_minor: i64,
    pub pay_out_minor: i64,
    pub expected_cash_minor: i64,
    pub counted_cash_minor: Option<i64>,
    pub variance_minor: i64,
}

#[derive(Deserialize)]
pub struct OpenRegisterInput {
    pub register_id: Option<Uuid>,
    pub opening_cash_minor: i64,
}

#[derive(Deserialize)]
pub struct CloseRegisterInput {
    pub session_id: Option<Uuid>,
    pub closing_cash_minor: i64,
    pub variance_note: Option<String>,
}

#[derive(Deserialize)]
pub struct SaleLineInput {
    pub product_id: Uuid,
    pub quantity: f64,
}

#[derive(Deserialize)]
pub struct FinalizeSaleRequest {
    pub idempotency_key: String,
    pub register_id: Option<Uuid>,
    pub payment_method: String,
    pub amount_tendered_minor: i64,
    #[serde(default)]
    pub discount_minor: i64,
    pub customer_id: Option<String>,
    pub customer_name: Option<String>,
    #[serde(default)]
    pub is_online: Option<bool>,
    pub items: Vec<SaleLineInput>,
}

#[derive(Deserialize)]
pub struct SalesQuery {
    pub limit: Option<i64>,
    pub session_id: Option<Uuid>,
}

#[derive(Deserialize)]
pub struct CreateReturnInput {
    #[serde(default)]
    pub source_type: Option<String>,
    #[serde(default)]
    pub source_id: Option<Uuid>,
    #[serde(default)]
    pub source_sale_id: Option<Uuid>,
    #[serde(default)]
    pub idempotency_key: Option<String>,
    pub reason: String,
    pub items: Vec<ReturnItemInput>,
    #[serde(default)]
    pub condition: Option<String>,
    #[serde(default)]
    pub restock: Option<bool>,
    #[serde(default)]
    pub auto_process: Option<bool>,
}

#[derive(Deserialize)]
pub struct TransitionReturnInput {
    pub next_status: String,
    #[serde(default)]
    pub condition: Option<String>,
    #[serde(default)]
    pub restock: Option<bool>,
    #[serde(default)]
    pub note: Option<String>,
}

#[derive(Deserialize)]
pub struct ReturnItemInput {
    pub product_id: Uuid,
    pub quantity: f64,
}

fn parse_payment_method(raw: &str) -> Option<PaymentMethod> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "cash" => Some(PaymentMethod::Cash),
        "card" => Some(PaymentMethod::Card),
        "mixed" => Some(PaymentMethod::Mixed),
        _ => None,
    }
}

fn map_session_row(
    row: (
        Uuid,
        Uuid,
        Uuid,
        Uuid,
        String,
        String,
        i64,
        Option<i64>,
        Option<i64>,
        Option<i64>,
        Option<String>,
        String,
        String,
        Option<String>,
    ),
) -> RegisterSessionDto {
    RegisterSessionDto {
        id: row.0,
        organization_id: row.1,
        store_id: row.2,
        register_id: row.3,
        opened_by_uid: row.4,
        opened_by_name: row.5,
        opening_cash_minor: row.6,
        closing_cash_minor: row.7,
        expected_cash_minor: row.8,
        variance_minor: row.9,
        variance_note: row.10,
        status: row.11,
        opened_at: row.12,
        closed_at: row.13,
    }
}

fn session_dto_to_core(dto: &RegisterSessionDto) -> RegisterSession {
    RegisterSession {
        id: dto.id.to_string(),
        organization_id: dto.organization_id.to_string(),
        store_id: dto.store_id.to_string(),
        register_id: dto.register_id.to_string(),
        opened_by_uid: dto.opened_by_uid.clone(),
        opened_by_name: dto.opened_by_name.clone(),
        opening_cash_minor: dto.opening_cash_minor,
        closing_cash_minor: dto.closing_cash_minor,
        expected_cash_minor: dto.expected_cash_minor,
        variance_minor: dto.variance_minor,
        variance_note: dto.variance_note.clone(),
        status: if dto.status == "open" {
            RegisterSessionStatus::Open
        } else {
            RegisterSessionStatus::Closed
        },
        opened_at: dto.opened_at.clone(),
        closed_at: dto.closed_at.clone(),
    }
}

#[derive(sqlx::FromRow)]
struct SaleDbRow {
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

pub(crate) async fn load_sales_for_session(
    executor: impl sqlx::Executor<'_, Database = Postgres>,
    organization_id: Uuid,
    session_id: Uuid,
) -> Result<Vec<Sale>, sqlx::Error> {
    let rows = sqlx::query_as::<_, SaleDbRow>(
        "SELECT id, receipt_number, store_id, register_id, session_id,
                cashier_uid, cashier_name, customer_id, customer_name, currency,
                payment_method, amount_tendered_minor, change_due_minor,
                subtotal_minor, discount_minor, tax_minor, total_minor,
                idempotency_key, payload_hash,
                to_char(finalized_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS finalized_at
         FROM pos_local_sales
         WHERE organization_id = $1 AND session_id = $2
         ORDER BY finalized_at ASC",
    )
    .bind(organization_id)
    .bind(session_id)
    .fetch_all(executor)
    .await?;

    Ok(rows
        .into_iter()
        .map(|r| Sale {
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
            payment_method: parse_payment_method(&r.payment_method).unwrap_or(PaymentMethod::Cash),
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
            lines: Vec::new(),
            finalized_at: r.finalized_at,
            sync_state: SyncState::PendingServer,
        })
        .collect())
}

pub(crate) async fn load_sale_with_lines_tx(
    conn: &mut sqlx::PgConnection,
    organization_id: Uuid,
    sale_id: Uuid,
) -> Result<Option<Sale>, sqlx::Error> {
    let row = sqlx::query_as::<_, SaleDbRow>(
        "SELECT id, receipt_number, store_id, register_id, session_id,
                cashier_uid, cashier_name, customer_id, customer_name, currency,
                payment_method, amount_tendered_minor, change_due_minor,
                subtotal_minor, discount_minor, tax_minor, total_minor,
                idempotency_key, payload_hash,
                to_char(finalized_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS finalized_at
         FROM pos_local_sales
         WHERE organization_id = $1 AND id = $2",
    )
    .bind(organization_id)
    .bind(sale_id)
    .fetch_optional(&mut *conn)
    .await?;

    let Some(r) = row else {
        return Ok(None);
    };

    let line_rows = sqlx::query_as::<_, (Uuid, Uuid, String, String, i64, f64, i64)>(
        "SELECT id, product_id, snapshot_name, snapshot_sku, unit_price_minor, quantity, line_total_minor
         FROM pos_local_sale_lines
         WHERE organization_id = $1 AND sale_id = $2
         ORDER BY id ASC",
    )
    .bind(organization_id)
    .bind(sale_id)
    .fetch_all(&mut *conn)
    .await?;

    let lines = line_rows
        .into_iter()
        .map(|l| SaleLine {
            id: l.0.to_string(),
            product_id: l.1.to_string(),
            snapshot_name: l.2,
            snapshot_sku: l.3,
            unit_price_minor: l.4,
            quantity: l.5,
            line_total_minor: l.6,
        })
        .collect();

    Ok(Some(Sale {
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
        payment_method: parse_payment_method(&r.payment_method).unwrap_or(PaymentMethod::Cash),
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
        lines,
        finalized_at: r.finalized_at,
        sync_state: SyncState::PendingServer,
    }))
}

pub(crate) async fn load_sale_with_lines(
    pool: &sqlx::PgPool,
    organization_id: Uuid,
    sale_id: Uuid,
) -> Result<Option<Sale>, sqlx::Error> {
    let mut conn = pool.acquire().await?;
    load_sale_with_lines_tx(&mut conn, organization_id, sale_id).await
}

pub(crate) async fn load_session_cash_totals(
    executor: impl sqlx::Executor<'_, Database = Postgres>,
    organization_id: Uuid,
    session_id: Uuid,
) -> Result<(i64, i64), sqlx::Error> {
    sqlx::query_as::<_, (i64, i64)>(
        "SELECT COALESCE(SUM(CASE WHEN movement_type = 'pay_in' THEN amount_minor ELSE 0 END), 0)::bigint,
                COALESCE(SUM(CASE WHEN movement_type = 'pay_out' THEN amount_minor ELSE 0 END), 0)::bigint
         FROM pos_local_register_cash_movements
         WHERE organization_id = $1 AND session_id = $2",
    )
    .bind(organization_id)
    .bind(session_id)
    .fetch_one(executor)
    .await
}

pub(crate) fn apply_cash_movements_to_expected(
    base_expected_minor: i64,
    pay_in_minor: i64,
    pay_out_minor: i64,
    counted_cash_minor: Option<i64>,
) -> (i64, i64) {
    let expected = base_expected_minor + pay_in_minor - pay_out_minor;
    let variance = counted_cash_minor.map(|c| c - expected).unwrap_or(0);
    (expected, variance)
}

pub async fn list_registers(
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

    let rows = sqlx::query_as::<_, (Uuid, Uuid, Uuid, String, bool, bool, Option<Uuid>, String)>(
        "SELECT r.id, r.organization_id, r.store_id, r.name, r.is_default, r.is_active,
                s.id AS open_session_id,
                to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')
         FROM pos_local_registers r
         LEFT JOIN pos_local_register_sessions s
           ON s.organization_id = r.organization_id
          AND s.register_id = r.id
          AND s.status = 'open'
         WHERE r.organization_id = $1 AND r.store_id = $2
         ORDER BY r.is_default DESC, r.created_at ASC",
    )
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .fetch_all(&state.pool)
    .await;

    match rows {
        Ok(list) => (
            StatusCode::OK,
            Json(
                list.into_iter()
                    .map(|r| RegisterDto {
                        id: r.0,
                        organization_id: r.1,
                        store_id: r.2,
                        name: r.3,
                        is_default: r.4,
                        is_active: r.5,
                        open_session_id: r.6,
                        created_at: r.7,
                    })
                    .collect::<Vec<_>>(),
            ),
        )
            .into_response(),
        Err(error) => json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            &format!("Liste des caisses indisponible : {error}"),
        ),
    }
}

pub async fn create_register(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
    Json(input): Json<CreateRegisterInput>,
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

    let name = input.name.trim().to_string();
    if name.is_empty() || name.len() > 120 {
        return json_error(
            StatusCode::UNPROCESSABLE_ENTITY,
            "ERR_VALIDATION",
            "Le nom de la caisse doit contenir entre 1 et 120 caractères.",
        );
    }

    let installation_id = state.installation.snapshot().installation_id;
    let license_status = state
        .license
        .lock()
        .await
        .status(&installation_id, crate::context::unix_seconds_now() as i64);
    let max_registers = license_status.max_registers.unwrap_or(1);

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
    if sqlx::query("SELECT id FROM pos_local_organizations WHERE id=$1 FOR UPDATE")
        .bind(scope.organization_id)
        .fetch_optional(&mut *tx)
        .await
        .ok()
        .flatten()
        .is_none()
    {
        return json_error(
            StatusCode::NOT_FOUND,
            "ERR_ORGANIZATION_NOT_FOUND",
            "Organisation locale introuvable.",
        );
    }
    let register_count = match sqlx::query_scalar::<_, i64>(
        "SELECT count(*) FROM pos_local_registers WHERE organization_id=$1 AND is_active=TRUE",
    )
    .bind(scope.organization_id)
    .fetch_one(&mut *tx)
    .await
    {
        Ok(count) => count,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Comptage des caisses impossible : {error}"),
            )
        }
    };
    if register_count >= i64::from(max_registers) {
        return json_error(
            StatusCode::CONFLICT,
            "ERR_REGISTER_QUOTA_EXCEEDED",
            "La licence a atteint son nombre maximal de caisses POS.",
        );
    }

    if input.is_default {
        if let Err(error) = sqlx::query(
            "UPDATE pos_local_registers SET is_default = FALSE
             WHERE organization_id = $1 AND store_id = $2 AND is_default = TRUE",
        )
        .bind(scope.organization_id)
        .bind(scope.store_id)
        .execute(&mut *tx)
        .await
        {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "register_create_failed",
                &format!("Réinitialisation de la caisse par défaut impossible : {error}"),
            );
        }
    }

    let register_id = Uuid::new_v4();
    let created_at = match sqlx::query_scalar::<_, String>(
        "INSERT INTO pos_local_registers (id, organization_id, store_id, name, is_default, is_active)
         VALUES ($1, $2, $3, $4, $5, TRUE)
         RETURNING to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')",
    )
    .bind(register_id)
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(&name)
    .bind(input.is_default)
    .fetch_one(&mut *tx)
    .await
    {
        Ok(ts) => ts,
        Err(error) => {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "register_create_failed",
                &format!("Création de la caisse impossible : {error}"),
            );
        }
    };

    let dto = RegisterDto {
        id: register_id,
        organization_id: scope.organization_id,
        store_id: scope.store_id,
        name: name.clone(),
        is_default: input.is_default,
        is_active: true,
        open_session_id: None,
        created_at,
    };

    if let Err(error) = append_audit_event(
        &mut tx,
        scope.organization_id,
        &actor.user_id.to_string(),
        "register.created",
        "register",
        Some(register_id),
        serde_json::json!({
            "store_id": scope.store_id,
            "name": name,
            "is_default": input.is_default,
        }),
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "register_audit_failed",
            &format!("Journalisation de la caisse impossible : {error}"),
        );
    }

    let payload = serde_json::to_value(&dto).unwrap_or_default();
    if let Err(error) = append_outbox_event(
        &mut tx,
        scope.organization_id,
        "register",
        register_id,
        "register.created",
        payload,
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "register_outbox_failed",
            &format!("Mise en file de synchronisation impossible : {error}"),
        );
    }

    if let Err(error) = tx.commit().await {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "register_commit_failed",
            &format!("Validation création caisse impossible : {error}"),
        );
    }

    (StatusCode::CREATED, Json(dto)).into_response()
}

pub async fn list_cash_movements(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path((raw_store_id, raw_session_id)): Path<(String, String)>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::PosAccess, Permission::SalesViewAll],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    let Ok(session_id) = Uuid::from_str(&raw_session_id) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_session_id",
            "Identifiant de session invalide.",
        );
    };

    let session_exists = match sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(
            SELECT 1 FROM pos_local_register_sessions
            WHERE organization_id = $1 AND store_id = $2 AND id = $3
        )",
    )
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(session_id)
    .fetch_one(&state.pool)
    .await
    {
        Ok(v) => v,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Vérification de session impossible : {error}"),
            );
        }
    };

    if !session_exists {
        return json_error(
            StatusCode::NOT_FOUND,
            "session_not_found",
            "Session de caisse introuvable.",
        );
    }

    let rows = sqlx::query_as::<
        _,
        (
            Uuid,
            Uuid,
            Uuid,
            Uuid,
            Uuid,
            String,
            i64,
            String,
            String,
            String,
            String,
            String,
        ),
    >(
        "SELECT id, organization_id, store_id, register_id, session_id,
                movement_type, amount_minor, reason, actor_uid, actor_name,
                idempotency_key,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')
         FROM pos_local_register_cash_movements
         WHERE organization_id = $1 AND store_id = $2 AND session_id = $3
         ORDER BY created_at ASC",
    )
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(session_id)
    .fetch_all(&state.pool)
    .await;

    match rows {
        Ok(list) => (
            StatusCode::OK,
            Json(
                list.into_iter()
                    .map(|r| CashMovementDto {
                        id: r.0,
                        organization_id: r.1,
                        store_id: r.2,
                        register_id: r.3,
                        session_id: r.4,
                        movement_type: r.5,
                        amount_minor: r.6,
                        reason: r.7,
                        actor_uid: r.8,
                        actor_name: r.9,
                        idempotency_key: r.10,
                        created_at: r.11,
                    })
                    .collect::<Vec<_>>(),
            ),
        )
            .into_response(),
        Err(error) => json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            &format!("Chargement des mouvements de caisse impossible : {error}"),
        ),
    }
}

pub async fn record_cash_movement(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
    Json(input): Json<RecordCashMovementInput>,
) -> Response {
    let scope =
        match resolve_store_scope(&state.pool, &actor, &raw_store_id, &[Permission::PosAccess])
            .await
        {
            Ok(scope) => scope,
            Err(resp) => return resp,
        };

    let movement_type = input.movement_type.trim().to_ascii_lowercase();
    if movement_type != "pay_in" && movement_type != "pay_out" {
        return json_error(
            StatusCode::UNPROCESSABLE_ENTITY,
            "ERR_VALIDATION",
            "Type de mouvement invalide (pay_in ou pay_out attendu).",
        );
    }
    if input.amount_minor <= 0 {
        return json_error(
            StatusCode::UNPROCESSABLE_ENTITY,
            "ERR_VALIDATION",
            "Le montant du mouvement de caisse doit être strictement positif.",
        );
    }
    let reason = input.reason.trim().to_string();
    if reason.is_empty() || reason.len() > 240 {
        return json_error(
            StatusCode::UNPROCESSABLE_ENTITY,
            "ERR_VALIDATION",
            "Le motif du mouvement de caisse est obligatoire.",
        );
    }
    let idempotency_key = input.idempotency_key.trim().to_string();
    if !(4..=200).contains(&idempotency_key.len()) {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_idempotency_key",
            "Clé d'idempotence requise (4 à 200 caractères).",
        );
    }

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

    if let Err(error) = sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 6))")
        .bind(format!("cm:{}:{}", scope.organization_id, idempotency_key))
        .execute(&mut *tx)
        .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "cash_movement_lock_failed",
            &format!("Verrouillage du mouvement impossible : {error}"),
        );
    }

    let existing = match sqlx::query_as::<
        _,
        (
            Uuid,
            Uuid,
            Uuid,
            Uuid,
            Uuid,
            String,
            i64,
            String,
            String,
            String,
            String,
            String,
        ),
    >(
        "SELECT id, organization_id, store_id, register_id, session_id,
                movement_type, amount_minor, reason, actor_uid, actor_name,
                idempotency_key,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')
         FROM pos_local_register_cash_movements
         WHERE organization_id = $1 AND idempotency_key = $2",
    )
    .bind(scope.organization_id)
    .bind(&idempotency_key)
    .fetch_optional(&mut *tx)
    .await
    {
        Ok(found) => found,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Vérification d'idempotence impossible : {error}"),
            );
        }
    };

    if let Some(r) = existing {
        if r.2 != scope.store_id
            || r.5 != movement_type
            || r.6 != input.amount_minor
            || input.session_id.is_some_and(|sid| sid != r.4)
        {
            return json_error(
                StatusCode::CONFLICT,
                "ERR_IDEMPOTENCY_CONFLICT",
                "Conflit d'idempotence sur le mouvement de caisse.",
            );
        }
        return (
            StatusCode::OK,
            Json(serde_json::json!({
                "replayed": true,
                "movement": CashMovementDto {
                    id: r.0,
                    organization_id: r.1,
                    store_id: r.2,
                    register_id: r.3,
                    session_id: r.4,
                    movement_type: r.5,
                    amount_minor: r.6,
                    reason: r.7,
                    actor_uid: r.8,
                    actor_name: r.9,
                    idempotency_key: r.10,
                    created_at: r.11,
                },
            })),
        )
            .into_response();
    }

    let register_id = input.register_id.unwrap_or(scope.default_register_id);
    let session_target = match input.session_id {
        Some(sid) => {
            sqlx::query_as::<_, (Uuid, Uuid)>(
                "SELECT id, register_id
                 FROM pos_local_register_sessions
                 WHERE organization_id = $1 AND store_id = $2 AND id = $3 AND status = 'open'
                 FOR UPDATE",
            )
            .bind(scope.organization_id)
            .bind(scope.store_id)
            .bind(sid)
            .fetch_optional(&mut *tx)
            .await
        }
        None => {
            sqlx::query_as::<_, (Uuid, Uuid)>(
                "SELECT id, register_id
                 FROM pos_local_register_sessions
                 WHERE organization_id = $1 AND store_id = $2 AND register_id = $3 AND status = 'open'
                 FOR UPDATE",
            )
            .bind(scope.organization_id)
            .bind(scope.store_id)
            .bind(register_id)
            .fetch_optional(&mut *tx)
            .await
        }
    };

    let Some((session_id, resolved_register_id)) = (match session_target {
        Ok(found) => found,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Lecture session ouverte impossible : {error}"),
            );
        }
    }) else {
        return json_error(
            StatusCode::NOT_FOUND,
            "ERR_NO_OPEN_SESSION",
            "Aucune session de caisse ouverte pour enregistrer ce mouvement.",
        );
    };

    let movement_id = Uuid::new_v4();
    let created_at = match sqlx::query_scalar::<_, String>(
        "INSERT INTO pos_local_register_cash_movements (
            id, organization_id, store_id, register_id, session_id,
            movement_type, amount_minor, reason, actor_user_id, actor_uid,
            actor_name, idempotency_key
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')",
    )
    .bind(movement_id)
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(resolved_register_id)
    .bind(session_id)
    .bind(&movement_type)
    .bind(input.amount_minor)
    .bind(&reason)
    .bind(actor.user_id)
    .bind(actor.user_id.to_string())
    .bind(&actor.display_name)
    .bind(&idempotency_key)
    .fetch_one(&mut *tx)
    .await
    {
        Ok(ts) => ts,
        Err(error) => {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "cash_movement_persist_failed",
                &format!("Enregistrement du mouvement de caisse impossible : {error}"),
            );
        }
    };

    let dto = CashMovementDto {
        id: movement_id,
        organization_id: scope.organization_id,
        store_id: scope.store_id,
        register_id: resolved_register_id,
        session_id,
        movement_type: movement_type.clone(),
        amount_minor: input.amount_minor,
        reason: reason.clone(),
        actor_uid: actor.user_id.to_string(),
        actor_name: actor.display_name.clone(),
        idempotency_key,
        created_at,
    };

    if let Err(error) = append_audit_event(
        &mut tx,
        scope.organization_id,
        &actor.user_id.to_string(),
        "register.cash_movement",
        "register_session",
        Some(session_id),
        serde_json::json!({
            "movement_id": movement_id,
            "movement_type": movement_type,
            "amount_minor": input.amount_minor,
            "reason": reason,
        }),
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "cash_movement_audit_failed",
            &format!("Journalisation du mouvement impossible : {error}"),
        );
    }

    let payload = serde_json::to_value(&dto).unwrap_or_default();
    if let Err(error) = append_outbox_event(
        &mut tx,
        scope.organization_id,
        "register_session",
        session_id,
        "register.cash_movement",
        payload,
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "cash_movement_outbox_failed",
            &format!("Mise en file du mouvement impossible : {error}"),
        );
    }

    if let Err(error) = tx.commit().await {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "cash_movement_commit_failed",
            &format!("Validation du mouvement impossible : {error}"),
        );
    }

    (
        StatusCode::CREATED,
        Json(serde_json::json!({
            "replayed": false,
            "movement": dto,
        })),
    )
        .into_response()
}

pub async fn get_current_register(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
) -> Response {
    let scope =
        match resolve_store_scope(&state.pool, &actor, &raw_store_id, &[Permission::PosAccess])
            .await
        {
            Ok(scope) => scope,
            Err(resp) => return resp,
        };

    let register_name = sqlx::query_scalar::<_, String>(
        "SELECT name FROM pos_local_registers WHERE organization_id = $1 AND id = $2",
    )
    .bind(scope.organization_id)
    .bind(scope.default_register_id)
    .fetch_optional(&state.pool)
    .await
    .ok()
    .flatten()
    .unwrap_or_else(|| "Caisse 1".to_string());

    let session_row = sqlx::query_as::<
        _,
        (
            Uuid,
            Uuid,
            Uuid,
            Uuid,
            String,
            String,
            i64,
            Option<i64>,
            Option<i64>,
            Option<i64>,
            Option<String>,
            String,
            String,
            Option<String>,
        ),
    >(
        "SELECT id, organization_id, store_id, register_id, opened_by_uid, opened_by_name,
                opening_cash_minor, closing_cash_minor, expected_cash_minor, variance_minor,
                variance_note, status,
                to_char(opened_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
                CASE WHEN closed_at IS NULL THEN NULL
                     ELSE to_char(closed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') END
         FROM pos_local_register_sessions
         WHERE organization_id = $1 AND store_id = $2 AND register_id = $3 AND status = 'open'
         LIMIT 1",
    )
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(scope.default_register_id)
    .fetch_optional(&state.pool)
    .await;

    let open_session = match session_row {
        Ok(found) => found.map(map_session_row),
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Impossible de lire la session de caisse : {error}"),
            );
        }
    };

    (
        StatusCode::OK,
        Json(RegisterOverviewReply {
            store_id: scope.store_id,
            store_name: scope.store_name,
            warehouse_id: scope.default_warehouse_id,
            register_id: scope.default_register_id,
            register_name,
            open_session,
        }),
    )
        .into_response()
}

pub async fn open_register(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
    Json(input): Json<OpenRegisterInput>,
) -> Response {
    let scope =
        match resolve_store_scope(&state.pool, &actor, &raw_store_id, &[Permission::PosAccess])
            .await
        {
            Ok(scope) => scope,
            Err(resp) => return resp,
        };

    if input.opening_cash_minor < 0 {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_opening_cash",
            "Le fond de caisse initial ne peut pas être négatif.",
        );
    }

    let register_id = input.register_id.unwrap_or(scope.default_register_id);
    let register_valid = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(
            SELECT 1 FROM pos_local_registers
            WHERE organization_id = $1 AND store_id = $2 AND id = $3 AND is_active = TRUE
        )",
    )
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(register_id)
    .fetch_one(&state.pool)
    .await
    .unwrap_or(false);

    if !register_valid {
        return json_error(
            StatusCode::NOT_FOUND,
            "register_not_found",
            "Caisse introuvable ou inactive pour ce magasin.",
        );
    }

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

    let session_id = Uuid::new_v4();
    let insert_result = sqlx::query_as::<
        _,
        (
            Uuid,
            Uuid,
            Uuid,
            Uuid,
            String,
            String,
            i64,
            Option<i64>,
            Option<i64>,
            Option<i64>,
            Option<String>,
            String,
            String,
            Option<String>,
        ),
    >(
        "INSERT INTO pos_local_register_sessions (
            id, organization_id, store_id, register_id, opened_by_user_id,
            opened_by_uid, opened_by_name, opening_cash_minor, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'open')
         RETURNING id, organization_id, store_id, register_id, opened_by_uid, opened_by_name,
                   opening_cash_minor, closing_cash_minor, expected_cash_minor, variance_minor,
                   variance_note, status,
                   to_char(opened_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
                   NULL::text",
    )
    .bind(session_id)
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(register_id)
    .bind(actor.user_id)
    .bind(actor.user_id.to_string())
    .bind(&actor.display_name)
    .bind(input.opening_cash_minor)
    .fetch_one(&mut *tx)
    .await;

    let session_row = match insert_result {
        Ok(row) => row,
        Err(sqlx::Error::Database(db_err)) if db_err.code().as_deref() == Some("23505") => {
            return json_error(
                StatusCode::CONFLICT,
                "register_already_open",
                "Une session de caisse est déjà ouverte sur ce poste.",
            );
        }
        Err(error) => {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "register_open_failed",
                &format!("Ouverture de caisse impossible : {error}"),
            );
        }
    };

    let dto = map_session_row(session_row);
    let _ = append_audit_event(
        &mut tx,
        scope.organization_id,
        &actor.user_id.to_string(),
        "register.opened",
        "register_session",
        Some(dto.id),
        serde_json::json!({
            "store_id": scope.store_id,
            "register_id": register_id,
            "opening_cash_minor": input.opening_cash_minor,
        }),
    )
    .await;

    let _ = append_outbox_event(
        &mut tx,
        scope.organization_id,
        "register_session",
        dto.id,
        "register_session.opened",
        serde_json::to_value(&dto).unwrap_or_default(),
    )
    .await;

    if let Err(error) = tx.commit().await {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "register_open_failed",
            &format!("Validation d'ouverture de caisse impossible : {error}"),
        );
    }

    (StatusCode::CREATED, Json(dto)).into_response()
}

pub async fn close_register(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
    Json(input): Json<CloseRegisterInput>,
) -> Response {
    let scope =
        match resolve_store_scope(&state.pool, &actor, &raw_store_id, &[Permission::PosAccess])
            .await
        {
            Ok(scope) => scope,
            Err(resp) => return resp,
        };

    if input.closing_cash_minor < 0 {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_closing_cash",
            "Le montant compté en caisse ne peut pas être négatif.",
        );
    }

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

    let target_session = match input.session_id {
        Some(sid) => {
            sqlx::query_as::<
                _,
                (
                    Uuid,
                    Uuid,
                    Uuid,
                    Uuid,
                    String,
                    String,
                    i64,
                    Option<i64>,
                    Option<i64>,
                    Option<i64>,
                    Option<String>,
                    String,
                    String,
                    Option<String>,
                ),
            >(
                "SELECT id, organization_id, store_id, register_id, opened_by_uid, opened_by_name,
                        opening_cash_minor, closing_cash_minor, expected_cash_minor, variance_minor,
                        variance_note, status,
                        to_char(opened_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
                        NULL::text
                 FROM pos_local_register_sessions
                 WHERE organization_id = $1 AND store_id = $2 AND id = $3 AND status = 'open'
                 FOR UPDATE",
            )
            .bind(scope.organization_id)
            .bind(scope.store_id)
            .bind(sid)
            .fetch_optional(&mut *tx)
            .await
        }
        None => {
            sqlx::query_as::<
                _,
                (
                    Uuid,
                    Uuid,
                    Uuid,
                    Uuid,
                    String,
                    String,
                    i64,
                    Option<i64>,
                    Option<i64>,
                    Option<i64>,
                    Option<String>,
                    String,
                    String,
                    Option<String>,
                ),
            >(
                "SELECT id, organization_id, store_id, register_id, opened_by_uid, opened_by_name,
                        opening_cash_minor, closing_cash_minor, expected_cash_minor, variance_minor,
                        variance_note, status,
                        to_char(opened_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
                        NULL::text
                 FROM pos_local_register_sessions
                 WHERE organization_id = $1 AND store_id = $2 AND register_id = $3 AND status = 'open'
                 FOR UPDATE",
            )
            .bind(scope.organization_id)
            .bind(scope.store_id)
            .bind(scope.default_register_id)
            .fetch_optional(&mut *tx)
            .await
        }
    };

    let Some(existing_row) = (match target_session {
        Ok(found) => found,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Lecture session impossible : {error}"),
            );
        }
    }) else {
        return json_error(
            StatusCode::NOT_FOUND,
            "open_session_not_found",
            "Aucune session de caisse ouverte à clôturer.",
        );
    };

    let mut dto = map_session_row(existing_row);
    let sales = match load_sales_for_session(&mut *tx, scope.organization_id, dto.id).await {
        Ok(sales) => sales,
        Err(error) => {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "session_sales_load_failed",
                &format!("Chargement des ventes de session impossible : {error}"),
            );
        }
    };

    dto.closing_cash_minor = Some(input.closing_cash_minor);
    let z = compute_session_z_report(&session_dto_to_core(&dto), &sales);
    let (pay_in_minor, pay_out_minor) =
        match load_session_cash_totals(&mut *tx, scope.organization_id, dto.id).await {
            Ok(totals) => totals,
            Err(error) => {
                return json_error(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "session_cash_movements_load_failed",
                    &format!("Chargement des mouvements de caisse impossible : {error}"),
                );
            }
        };
    let (expected_cash_minor, variance_minor) = apply_cash_movements_to_expected(
        z.expected_cash_minor,
        pay_in_minor,
        pay_out_minor,
        z.counted_cash_minor,
    );

    let variance_note = input
        .variance_note
        .as_ref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let updated_row = sqlx::query_as::<
        _,
        (
            Uuid,
            Uuid,
            Uuid,
            Uuid,
            String,
            String,
            i64,
            Option<i64>,
            Option<i64>,
            Option<i64>,
            Option<String>,
            String,
            String,
            Option<String>,
        ),
    >(
        "UPDATE pos_local_register_sessions
         SET status = 'closed',
             closing_cash_minor = $3,
             expected_cash_minor = $4,
             variance_minor = $5,
             variance_note = $6,
             closed_by_user_id = $7,
             closed_by_uid = $8,
             closed_at = now()
         WHERE organization_id = $1 AND id = $2
         RETURNING id, organization_id, store_id, register_id, opened_by_uid, opened_by_name,
                   opening_cash_minor, closing_cash_minor, expected_cash_minor, variance_minor,
                   variance_note, status,
                   to_char(opened_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
                   to_char(closed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')",
    )
    .bind(scope.organization_id)
    .bind(dto.id)
    .bind(input.closing_cash_minor)
    .bind(expected_cash_minor)
    .bind(variance_minor)
    .bind(&variance_note)
    .bind(actor.user_id)
    .bind(actor.user_id.to_string())
    .fetch_one(&mut *tx)
    .await;

    let closed_dto = match updated_row {
        Ok(row) => map_session_row(row),
        Err(error) => {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "register_close_failed",
                &format!("Clôture de caisse impossible : {error}"),
            );
        }
    };

    let z_dto = ZReportDto {
        session_id: z.session_id,
        register_id: z.register_id,
        opened_by_name: z.opened_by_name,
        opened_at: closed_dto.opened_at.clone(),
        closed_at: closed_dto.closed_at.clone(),
        status: "closed".to_string(),
        ticket_count: z.ticket_count,
        opening_cash_minor: z.opening_cash_minor,
        gross_ttc_minor: z.gross_ttc_minor,
        discount_minor: z.discount_minor,
        vat_minor: z.vat_minor,
        net_ht_minor: z.net_ht_minor,
        cash_sales_minor: z.cash_sales_minor,
        card_sales_minor: z.card_sales_minor,
        mixed_sales_minor: z.mixed_sales_minor,
        pay_in_minor,
        pay_out_minor,
        expected_cash_minor,
        counted_cash_minor: z.counted_cash_minor,
        variance_minor,
    };

    if let Err(error) = append_audit_event(
        &mut tx,
        scope.organization_id,
        &actor.user_id.to_string(),
        "register.closed",
        "register_session",
        Some(closed_dto.id),
        serde_json::json!({
            "expected_cash_minor": z_dto.expected_cash_minor,
            "counted_cash_minor": z_dto.counted_cash_minor,
            "variance_minor": z_dto.variance_minor,
            "pay_in_minor": pay_in_minor,
            "pay_out_minor": pay_out_minor,
            "ticket_count": z_dto.ticket_count,
        }),
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "register_audit_failed",
            &format!("Journalisation clôture impossible : {error}"),
        );
    }

    if let Err(error) = append_outbox_event(
        &mut tx,
        scope.organization_id,
        "register_session",
        closed_dto.id,
        "register_session.closed",
        serde_json::to_value(&z_dto).unwrap_or_default(),
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "register_outbox_failed",
            &format!("Mise en file clôture impossible : {error}"),
        );
    }

    if let Err(error) = tx.commit().await {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "register_close_failed",
            &format!("Validation de clôture impossible : {error}"),
        );
    }

    (
        StatusCode::OK,
        Json(serde_json::json!({
            "session": closed_dto,
            "z_report": z_dto,
        })),
    )
        .into_response()
}

pub async fn list_register_sessions(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::PosAccess, Permission::SalesViewAll],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    let rows = sqlx::query_as::<
        _,
        (
            Uuid,
            Uuid,
            Uuid,
            Uuid,
            String,
            String,
            i64,
            Option<i64>,
            Option<i64>,
            Option<i64>,
            Option<String>,
            String,
            String,
            Option<String>,
        ),
    >(
        "SELECT id, organization_id, store_id, register_id, opened_by_uid, opened_by_name,
                opening_cash_minor, closing_cash_minor, expected_cash_minor, variance_minor,
                variance_note, status,
                to_char(opened_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
                CASE WHEN closed_at IS NULL THEN NULL
                     ELSE to_char(closed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') END
         FROM pos_local_register_sessions
         WHERE organization_id = $1 AND store_id = $2
         ORDER BY opened_at DESC
         LIMIT 50",
    )
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .fetch_all(&state.pool)
    .await;

    match rows {
        Ok(list) => (
            StatusCode::OK,
            Json(list.into_iter().map(map_session_row).collect::<Vec<_>>()),
        )
            .into_response(),
        Err(error) => json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            &format!("Historique des caisses indisponible : {error}"),
        ),
    }
}

pub async fn get_session_z_report(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path((raw_store_id, raw_session_id)): Path<(String, String)>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::PosAccess, Permission::SalesViewAll],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };
    let Ok(session_id) = Uuid::from_str(&raw_session_id) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_session_id",
            "Identifiant de session invalide.",
        );
    };

    let session_row = sqlx::query_as::<
        _,
        (
            Uuid,
            Uuid,
            Uuid,
            Uuid,
            String,
            String,
            i64,
            Option<i64>,
            Option<i64>,
            Option<i64>,
            Option<String>,
            String,
            String,
            Option<String>,
        ),
    >(
        "SELECT id, organization_id, store_id, register_id, opened_by_uid, opened_by_name,
                opening_cash_minor, closing_cash_minor, expected_cash_minor, variance_minor,
                variance_note, status,
                to_char(opened_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
                CASE WHEN closed_at IS NULL THEN NULL
                     ELSE to_char(closed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') END
         FROM pos_local_register_sessions
         WHERE organization_id = $1 AND store_id = $2 AND id = $3",
    )
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(session_id)
    .fetch_optional(&state.pool)
    .await;

    let Some(row) = (match session_row {
        Ok(found) => found,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Lecture session impossible : {error}"),
            );
        }
    }) else {
        return json_error(
            StatusCode::NOT_FOUND,
            "session_not_found",
            "Session de caisse introuvable.",
        );
    };

    let dto = map_session_row(row);
    let sales = match load_sales_for_session(&state.pool, scope.organization_id, session_id).await {
        Ok(sales) => sales,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Chargement des ventes impossible : {error}"),
            );
        }
    };
    let z = compute_session_z_report(&session_dto_to_core(&dto), &sales);
    let (pay_in_minor, pay_out_minor) =
        match load_session_cash_totals(&state.pool, scope.organization_id, session_id).await {
            Ok(totals) => totals,
            Err(error) => {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "database_unavailable",
                    &format!("Chargement des mouvements de caisse impossible : {error}"),
                );
            }
        };
    let (expected_cash_minor, variance_minor) = apply_cash_movements_to_expected(
        z.expected_cash_minor,
        pay_in_minor,
        pay_out_minor,
        z.counted_cash_minor,
    );

    (
        StatusCode::OK,
        Json(ZReportDto {
            session_id: z.session_id,
            register_id: z.register_id,
            opened_by_name: z.opened_by_name,
            opened_at: z.opened_at,
            closed_at: z.closed_at,
            status: z.status,
            ticket_count: z.ticket_count,
            opening_cash_minor: z.opening_cash_minor,
            gross_ttc_minor: z.gross_ttc_minor,
            discount_minor: z.discount_minor,
            vat_minor: z.vat_minor,
            net_ht_minor: z.net_ht_minor,
            cash_sales_minor: z.cash_sales_minor,
            card_sales_minor: z.card_sales_minor,
            mixed_sales_minor: z.mixed_sales_minor,
            pay_in_minor,
            pay_out_minor,
            expected_cash_minor,
            counted_cash_minor: z.counted_cash_minor,
            variance_minor,
        }),
    )
        .into_response()
}

pub async fn finalize_sale(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    headers: HeaderMap,
    Path(raw_store_id): Path<String>,
    Json(input): Json<FinalizeSaleRequest>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::SalesCreate],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    let idempotency_key = input.idempotency_key.trim().to_string();
    if !(8..=200).contains(&idempotency_key.len()) {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_idempotency_key",
            "Clé d'idempotence requise (8 à 200 caractères).",
        );
    }
    let Some(payment_method) = parse_payment_method(&input.payment_method) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_payment_method",
            "Mode de paiement invalide (cash, card ou mixed).",
        );
    };
    if input.items.is_empty() {
        return json_error(
            StatusCode::UNPROCESSABLE_ENTITY,
            "ERR_EMPTY_CART",
            "Le panier est vide.",
        );
    }
    let device_id = headers
        .get("x-pos-device-id")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("local-terminal")
        .to_string();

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

    // Lock per (organization_id, idempotency_key) to prevent concurrent duplicate sales.
    let lock_key = format!("{}:{}", scope.organization_id, idempotency_key);
    if let Err(error) = sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 1))")
        .bind(&lock_key)
        .execute(&mut *tx)
        .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "sale_idempotency_lock_failed",
            &format!("Verrou d'idempotence de la vente indisponible : {error}"),
        );
    }

    // Fetch existing sale if already processed under this idempotency key.
    let existing_id = sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM pos_local_sales WHERE organization_id = $1 AND idempotency_key = $2",
    )
    .bind(scope.organization_id)
    .bind(&idempotency_key)
    .fetch_optional(&mut *tx)
    .await;

    let existing_sale_opt = match existing_id {
        Ok(Some(id)) => match load_sale_with_lines_tx(&mut *tx, scope.organization_id, id).await {
            Ok(s) => s,
            Err(error) => {
                return json_error(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "sale_replay_load_failed",
                    &format!("Lecture de la vente existante impossible : {error}"),
                );
            }
        },
        Ok(None) => None,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Vérification d'idempotence impossible : {error}"),
            );
        }
    };

    // Load open session FOR UPDATE
    let register_id = input.register_id.unwrap_or(scope.default_register_id);
    let open_session_row = sqlx::query_as::<
        _,
        (
            Uuid,
            Uuid,
            Uuid,
            Uuid,
            String,
            String,
            i64,
            Option<i64>,
            Option<i64>,
            Option<i64>,
            Option<String>,
            String,
            String,
            Option<String>,
        ),
    >(
        "SELECT id, organization_id, store_id, register_id, opened_by_uid, opened_by_name,
                opening_cash_minor, closing_cash_minor, expected_cash_minor, variance_minor,
                variance_note, status,
                to_char(opened_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
                NULL::text
         FROM pos_local_register_sessions
         WHERE organization_id = $1 AND store_id = $2 AND register_id = $3 AND status = 'open'
         FOR UPDATE",
    )
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(register_id)
    .fetch_optional(&mut *tx)
    .await;

    let open_session = match open_session_row {
        Ok(found) => found.map(map_session_row),
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Vérification session caisse impossible : {error}"),
            );
        }
    };

    // Block sale mutations during an active inventory count if not replaying
    if existing_sale_opt.is_none() {
        let count_in_progress = match sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(
                SELECT 1 FROM pos_local_stock_counts
                WHERE organization_id = $1 AND warehouse_id = $2 AND status = 'in_progress'
            )",
        )
        .bind(scope.organization_id)
        .bind(scope.default_warehouse_id)
        .fetch_one(&mut *tx)
        .await
        {
            Ok(flag) => flag,
            Err(error) => {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "database_unavailable",
                    &format!("Vérification inventaire impossible : {error}"),
                );
            }
        };
        if count_in_progress {
            return json_error(
                StatusCode::CONFLICT,
                "ERR_STOCK_COUNT_IN_PROGRESS",
                "Un inventaire est en cours sur cet entrepôt ; finalisez ou annulez l'inventaire avant d'encaisser.",
            );
        }
    }

    // Collect distinct sorted product UUIDs for deterministic row locking.
    let mut distinct_product_ids: Vec<Uuid> =
        input.items.iter().map(|item| item.product_id).collect();
    distinct_product_ids.sort();
    distinct_product_ids.dedup();

    let mut product_map: BTreeMap<Uuid, Product> = BTreeMap::new();
    let mut balance_movements: Vec<StockMovement> = Vec::new();
    let now_secs = unix_seconds_now();
    let now_iso = format!("unix:{now_secs}");

    for pid in &distinct_product_ids {
        let prod_row = sqlx::query_as::<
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
             FROM pos_local_products
             WHERE organization_id = $1 AND id = $2
             FOR SHARE",
        )
        .bind(scope.organization_id)
        .bind(*pid)
        .fetch_optional(&mut *tx)
        .await;

        let Some(p) = (match prod_row {
            Ok(found) => found,
            Err(error) => {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "database_unavailable",
                    &format!("Lecture produit impossible : {error}"),
                );
            }
        }) else {
            return json_error(
                StatusCode::NOT_FOUND,
                "ERR_PRODUCT_NOT_FOUND",
                &format!("Article introuvable ({pid})."),
            );
        };

        if !p.13 && existing_sale_opt.is_none() {
            return json_error(
                StatusCode::UNPROCESSABLE_ENTITY,
                "ERR_PRODUCT_INACTIVE",
                &format!("L'article {} est désactivé.", p.3),
            );
        }

        // Lock balance row FOR UPDATE in deterministic order
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_stock_balances (organization_id, warehouse_id, product_id, quantity_on_hand, quantity_reserved)
             VALUES ($1, $2, $3, 0, 0)
             ON CONFLICT (organization_id, warehouse_id, product_id) DO NOTHING",
        )
        .bind(scope.organization_id)
        .bind(scope.default_warehouse_id)
        .bind(*pid)
        .execute(&mut *tx)
        .await
        {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "stock_balance_prepare_failed",
                &format!("Préparation du stock impossible : {error}"),
            );
        }

        let (on_hand, reserved) = match sqlx::query_as::<_, (f64, f64)>(
            "SELECT quantity_on_hand, quantity_reserved
             FROM pos_local_stock_balances
             WHERE organization_id = $1 AND warehouse_id = $2 AND product_id = $3
             FOR UPDATE",
        )
        .bind(scope.organization_id)
        .bind(scope.default_warehouse_id)
        .bind(*pid)
        .fetch_one(&mut *tx)
        .await
        {
            Ok(balance) => balance,
            Err(error) => {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "stock_balance_lock_failed",
                    &format!("Verrouillage du stock impossible : {error}"),
                );
            }
        };

        let available = ((on_hand - reserved) * 1000.0).round() / 1000.0;
        if available != 0.0 {
            balance_movements.push(StockMovement {
                id: format!("bal-snap-{pid}"),
                organization_id: scope.organization_id.to_string(),
                warehouse_id: scope.default_warehouse_id.to_string(),
                product_id: pid.to_string(),
                delta: available,
                reason: StockMovementReason::Adjustment,
                reference_type: StockReferenceType::Manual,
                reference_id: "snapshot".to_string(),
                actor_uid: actor.user_id.to_string(),
                idempotency_key: format!("snap-{pid}"),
                created_at: now_iso.clone(),
            });
        }

        product_map.insert(
            *pid,
            Product {
                id: p.0.to_string(),
                organization_id: scope.organization_id.to_string(),
                sku: p.1,
                barcode: p.2,
                name: p.3,
                name_ar: p.4,
                category: p.5,
                description: p.6,
                unit: p.7,
                unit_price_minor: p.8,
                cost_price_minor: p.9,
                tax_bps: p.10,
                image_url: None,
                image_license_source: None,
                is_exact_photo: false,
                allow_offline_sale: p.11,
                is_public: p.12,
                version: p.14,
            },
        );
    }

    let domain_items: Vec<FinalizePosSaleItem> = input
        .items
        .iter()
        .filter_map(|item| {
            product_map
                .get(&item.product_id)
                .map(|product| FinalizePosSaleItem {
                    product: product.clone(),
                    quantity: item.quantity,
                })
        })
        .collect();

    let sale_uuid = Uuid::new_v4();
    let short_suffix: String = sale_uuid.to_string().chars().take(6).collect();
    let receipt_number = format!("POS-{}-{}", now_secs, short_suffix.to_ascii_uppercase());

    let result = finalize_pos_sale(FinalizePosSaleInput {
        sale_id: sale_uuid.to_string(),
        receipt_number,
        organization_id: scope.organization_id.to_string(),
        store_id: scope.store_id.to_string(),
        warehouse_id: scope.default_warehouse_id.to_string(),
        register_id: register_id.to_string(),
        session: open_session.as_ref().map(session_dto_to_core),
        actor: scope.member.clone(),
        customer_id: input.customer_id.clone(),
        customer_name: input.customer_name.clone(),
        payment_method,
        amount_tendered_minor: input.amount_tendered_minor,
        discount_minor: input.discount_minor,
        items: domain_items,
        existing_sales: existing_sale_opt.into_iter().collect(),
        stock_movements: balance_movements,
        is_online: input.is_online.unwrap_or(false),
        device_id,
        idempotency_key: idempotency_key.clone(),
        now_iso,
    });

    let finalized = match result {
        Ok(res) => res,
        Err(domain_err) => return domain_error_response(domain_err),
    };

    if finalized.replayed {
        return (
            StatusCode::OK,
            Json(serde_json::json!({
                "replayed": true,
                "sale": finalized.sale,
            })),
        )
            .into_response();
    }

    let Some(ref open_sess) = open_session else {
        return json_error(
            StatusCode::NOT_FOUND,
            "ERR_NO_OPEN_SESSION",
            "Ouvrez d'abord une session de caisse pour encaisser.",
        );
    };
    let session_uuid = open_sess.id;
    if let Err(error) = sqlx::query(
        "INSERT INTO pos_local_sales (
            id, receipt_number, organization_id, store_id, register_id, session_id,
            cashier_user_id, cashier_uid, cashier_name, customer_id, customer_name,
            currency, payment_method, amount_tendered_minor, change_due_minor,
            subtotal_minor, discount_minor, tax_minor, total_minor, status,
            idempotency_key, payload_hash
         ) VALUES (
            $1, $2, $3, $4, $5, $6,
            $7, $8, $9, $10, $11,
            'DZD', $12, $13, $14,
            $15, $16, $17, $18, 'completed',
            $19, $20
         )",
    )
    .bind(sale_uuid)
    .bind(&finalized.sale.receipt_number)
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(register_id)
    .bind(session_uuid)
    .bind(actor.user_id)
    .bind(&finalized.sale.cashier_uid)
    .bind(&finalized.sale.cashier_name)
    .bind(&finalized.sale.customer_id)
    .bind(&finalized.sale.customer_name)
    .bind(finalized.sale.payment_method.as_str())
    .bind(finalized.sale.amount_tendered_minor)
    .bind(finalized.sale.change_due_minor)
    .bind(finalized.sale.subtotal_minor)
    .bind(finalized.sale.discount_minor)
    .bind(finalized.sale.tax_minor)
    .bind(finalized.sale.total_minor)
    .bind(&finalized.sale.idempotency_key)
    .bind(&finalized.sale.payload_hash)
    .execute(&mut *tx)
    .await
    {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "sale_persist_failed",
            &format!("Enregistrement de la vente impossible : {error}"),
        );
    }

    for (idx, line) in finalized.sale.lines.iter().enumerate() {
        let Ok(pid) = Uuid::from_str(&line.product_id) else {
            continue;
        };
        let tax_bps = product_map.get(&pid).map(|p| p.tax_bps).unwrap_or(1900);
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_sale_lines (
                id, organization_id, sale_id, product_id, snapshot_name, snapshot_sku,
                unit_price_minor, quantity, tax_bps, line_total_minor
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
        )
        .bind(Uuid::new_v4())
        .bind(scope.organization_id)
        .bind(sale_uuid)
        .bind(pid)
        .bind(&line.snapshot_name)
        .bind(&line.snapshot_sku)
        .bind(line.unit_price_minor)
        .bind(line.quantity)
        .bind(tax_bps)
        .bind(line.line_total_minor)
        .execute(&mut *tx)
        .await
        {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "sale_line_persist_failed",
                &format!("Enregistrement ligne de vente impossible : {error}"),
            );
        }

        let mov_key = format!("{}-stk-{}", finalized.sale.idempotency_key, idx + 1);
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_stock_movements (
                id, organization_id, warehouse_id, product_id, delta, reason,
                reference_type, reference_id, actor_user_id, actor_uid, idempotency_key
             ) VALUES ($1, $2, $3, $4, $5, 'pos_sale', 'pos_sale', $6, $7, $8, $9)",
        )
        .bind(Uuid::new_v4())
        .bind(scope.organization_id)
        .bind(scope.default_warehouse_id)
        .bind(pid)
        .bind(-line.quantity)
        .bind(&finalized.sale.id)
        .bind(actor.user_id)
        .bind(&finalized.sale.cashier_uid)
        .bind(&mov_key)
        .execute(&mut *tx)
        .await
        {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "stock_movement_failed",
                &format!("Mouvement de stock impossible : {error}"),
            );
        }

        if let Err(error) = sqlx::query(
            "UPDATE pos_local_stock_balances
             SET quantity_on_hand = quantity_on_hand - $4, updated_at = now()
             WHERE organization_id = $1 AND warehouse_id = $2 AND product_id = $3",
        )
        .bind(scope.organization_id)
        .bind(scope.default_warehouse_id)
        .bind(pid)
        .bind(line.quantity)
        .execute(&mut *tx)
        .await
        {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "stock_balance_update_failed",
                &format!("Mise à jour du stock impossible : {error}"),
            );
        }
    }

    if let Err(error) = append_audit_event(
        &mut tx,
        scope.organization_id,
        &finalized.sale.cashier_uid,
        "sale.finalized",
        "sale",
        Some(sale_uuid),
        serde_json::json!({
            "receipt_number": finalized.sale.receipt_number,
            "total_minor": finalized.sale.total_minor,
            "payment_method": finalized.sale.payment_method.as_str(),
        }),
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "sale_audit_failed",
            &format!("Journalisation de la vente impossible : {error}"),
        );
    }

    let sale_payload = match serde_json::to_value(&finalized.sale) {
        Ok(payload) => payload,
        Err(error) => {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "sale_serialization_failed",
                &format!("Sérialisation de la vente impossible : {error}"),
            );
        }
    };
    if let Err(error) = append_outbox_event(
        &mut tx,
        scope.organization_id,
        "sale",
        sale_uuid,
        "sale.finalized",
        sale_payload,
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "sale_outbox_failed",
            &format!("Mise en file de synchronisation de la vente impossible : {error}"),
        );
    }

    if let Err(error) = tx.commit().await {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "sale_commit_failed",
            &format!("Validation transactionnelle de la vente impossible : {error}"),
        );
    }

    // Re-read persisted finalized_at timestamp
    let persisted_sale = load_sale_with_lines(&state.pool, scope.organization_id, sale_uuid)
        .await
        .ok()
        .flatten()
        .unwrap_or(finalized.sale);

    (
        StatusCode::CREATED,
        Json(serde_json::json!({
            "replayed": false,
            "sale": persisted_sale,
        })),
    )
        .into_response()
}

pub async fn list_sales(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
    Query(query): Query<SalesQuery>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::PosAccess, Permission::SalesViewAll],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    let can_view_all = has_any_store_permission(
        &actor,
        scope.organization_id,
        scope.store_id,
        &[Permission::SalesViewAll],
    );
    let limit = query.limit.unwrap_or(40).clamp(1, 200);

    let rows = sqlx::query_as::<_, SaleDbRow>(
        "SELECT id, receipt_number, store_id, register_id, session_id,
                cashier_uid, cashier_name, customer_id, customer_name, currency,
                payment_method, amount_tendered_minor, change_due_minor,
                subtotal_minor, discount_minor, tax_minor, total_minor,
                idempotency_key, payload_hash,
                to_char(finalized_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS finalized_at
         FROM pos_local_sales
         WHERE organization_id = $1
           AND store_id = $2
           AND ($3 OR cashier_uid = $4)
           AND ($5::uuid IS NULL OR session_id = $5)
         ORDER BY finalized_at DESC
         LIMIT $6",
    )
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(can_view_all)
    .bind(actor.user_id.to_string())
    .bind(query.session_id)
    .bind(limit)
    .fetch_all(&state.pool)
    .await;

    let sale_rows = match rows {
        Ok(rows) => rows,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Chargement des ventes impossible : {error}"),
            );
        }
    };

    let mut sales = Vec::with_capacity(sale_rows.len());
    for r in sale_rows {
        if let Ok(Some(full)) = load_sale_with_lines(&state.pool, scope.organization_id, r.id).await
        {
            sales.push(full);
        }
    }

    (StatusCode::OK, Json(sales)).into_response()
}

pub async fn get_sale_receipt(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path((raw_store_id, raw_sale_id)): Path<(String, String)>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::PosAccess, Permission::SalesViewAll],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };
    let Ok(sale_id) = Uuid::from_str(&raw_sale_id) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_sale_id",
            "Identifiant de vente invalide.",
        );
    };

    let Ok(Some(sale)) = load_sale_with_lines(&state.pool, scope.organization_id, sale_id).await
    else {
        return json_error(
            StatusCode::NOT_FOUND,
            "sale_not_found",
            "Vente introuvable.",
        );
    };
    if sale.store_id != scope.store_id.to_string() {
        return json_error(
            StatusCode::FORBIDDEN,
            "ERR_STORE_SCOPE",
            "Cette vente appartient à un autre magasin.",
        );
    }

    let can_view_all = has_any_store_permission(
        &actor,
        scope.organization_id,
        scope.store_id,
        &[Permission::SalesViewAll],
    );
    if !can_view_all && sale.cashier_uid != actor.user_id.to_string() {
        return json_error(
            StatusCode::FORBIDDEN,
            "ERR_FORBIDDEN",
            "Accès refusé à ce ticket.",
        );
    }

    (
        StatusCode::OK,
        Json(serde_json::json!({
            "store_name": scope.store_name,
            "sale": sale,
        })),
    )
        .into_response()
}

/// Finalized sales are strictly immutable for all roles, including Owner and Admin.
pub async fn reject_sale_mutation(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path((raw_store_id, raw_sale_id)): Path<(String, String)>,
) -> Response {
    let scope = match resolve_store_scope(&state.pool, &actor, &raw_store_id, &[]).await {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };
    let Ok(sale_id) = Uuid::from_str(&raw_sale_id) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_sale_id",
            "Identifiant de vente invalide.",
        );
    };
    let Ok(Some(sale)) = load_sale_with_lines(&state.pool, scope.organization_id, sale_id).await
    else {
        return json_error(
            StatusCode::NOT_FOUND,
            "sale_not_found",
            "Vente introuvable.",
        );
    };
    if sale.store_id != scope.store_id.to_string() {
        return json_error(
            StatusCode::FORBIDDEN,
            "ERR_STORE_SCOPE",
            "Cette vente appartient à un autre magasin.",
        );
    }

    match attempt_mutate_finalized_sale(&sale, &scope.member) {
        Ok(()) => StatusCode::FORBIDDEN.into_response(),
        Err(err) => domain_error_response(err),
    }
}

#[derive(sqlx::FromRow)]
struct ReturnDbRow {
    id: Uuid,
    return_number: String,
    source_type: String,
    source_id: Uuid,
    source_reference: String,
    status: String,
    reason: String,
    inspection_condition: String,
    refund_amount_minor: i64,
    requires_approval: bool,
    approved_by_uid: Option<String>,
    refund_idempotency_key: Option<String>,
    refunded_at: Option<String>,
    restocked_at: Option<String>,
    created_by_uid: String,
    created_at: String,
}

async fn load_return_lines_conn(
    conn: &mut sqlx::PgConnection,
    organization_id: Uuid,
    return_id: Uuid,
) -> Result<Vec<ReturnLine>, sqlx::Error> {
    let rows = sqlx::query_as::<_, (Uuid, String, f64, i64, i64)>(
        "SELECT product_id, snapshot_name, quantity, unit_price_minor, line_refund_minor
         FROM pos_local_return_lines
         WHERE organization_id = $1 AND return_id = $2
         ORDER BY id ASC",
    )
    .bind(organization_id)
    .bind(return_id)
    .fetch_all(&mut *conn)
    .await?;

    Ok(rows
        .into_iter()
        .map(|l| ReturnLine {
            product_id: l.0.to_string(),
            snapshot_name: l.1,
            quantity: l.2,
            unit_price_minor: l.3,
            line_refund_minor: l.4,
        })
        .collect())
}

fn map_return_record(
    organization_id: Uuid,
    store_id: Uuid,
    r: ReturnDbRow,
    lines: Vec<ReturnLine>,
) -> ReturnRecord {
    ReturnRecord {
        id: r.id.to_string(),
        return_number: r.return_number,
        organization_id: organization_id.to_string(),
        store_id: store_id.to_string(),
        source_type: if r.source_type == "web_order" {
            ReturnSourceType::WebOrder
        } else {
            ReturnSourceType::PosSale
        },
        source_id: r.source_id.to_string(),
        source_reference: r.source_reference,
        status: parse_return_status(&r.status),
        reason: r.reason,
        inspection_condition: parse_condition(&r.inspection_condition),
        refund_amount_minor: r.refund_amount_minor,
        requires_approval: r.requires_approval,
        approved_by_uid: r.approved_by_uid,
        refund_idempotency_key: r.refund_idempotency_key,
        refunded_at: r.refunded_at,
        restocked_at: r.restocked_at,
        lines,
        created_by_uid: r.created_by_uid,
        created_at: r.created_at,
    }
}

async fn load_return_by_id_tx(
    conn: &mut sqlx::PgConnection,
    organization_id: Uuid,
    store_id: Uuid,
    return_id: Uuid,
    for_update: bool,
) -> Result<Option<ReturnRecord>, sqlx::Error> {
    let sql = if for_update {
        "SELECT id, return_number, source_type, source_id, source_reference, status, reason,
                inspection_condition, refund_amount_minor, requires_approval, approved_by_uid,
                refund_idempotency_key,
                CASE WHEN refunded_at IS NULL THEN NULL
                     ELSE to_char(refunded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') END AS refunded_at,
                CASE WHEN restocked_at IS NULL THEN NULL
                     ELSE to_char(restocked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') END AS restocked_at,
                created_by_uid,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created_at
         FROM pos_local_returns
         WHERE organization_id = $1 AND store_id = $2 AND id = $3
         FOR UPDATE"
    } else {
        "SELECT id, return_number, source_type, source_id, source_reference, status, reason,
                inspection_condition, refund_amount_minor, requires_approval, approved_by_uid,
                refund_idempotency_key,
                CASE WHEN refunded_at IS NULL THEN NULL
                     ELSE to_char(refunded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') END AS refunded_at,
                CASE WHEN restocked_at IS NULL THEN NULL
                     ELSE to_char(restocked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') END AS restocked_at,
                created_by_uid,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created_at
         FROM pos_local_returns
         WHERE organization_id = $1 AND store_id = $2 AND id = $3"
    };
    let row = sqlx::query_as::<_, ReturnDbRow>(sql)
        .bind(organization_id)
        .bind(store_id)
        .bind(return_id)
        .fetch_optional(&mut *conn)
        .await?;
    let Some(r) = row else {
        return Ok(None);
    };
    let lines = load_return_lines_conn(&mut *conn, organization_id, return_id).await?;
    Ok(Some(map_return_record(organization_id, store_id, r, lines)))
}

pub async fn list_returns(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::PosAccess, Permission::SalesRefund],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    let rows = sqlx::query_as::<_, ReturnDbRow>(
        "SELECT id, return_number, source_type, source_id, source_reference, status, reason,
                inspection_condition, refund_amount_minor, requires_approval, approved_by_uid,
                refund_idempotency_key,
                CASE WHEN refunded_at IS NULL THEN NULL
                     ELSE to_char(refunded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') END AS refunded_at,
                CASE WHEN restocked_at IS NULL THEN NULL
                     ELSE to_char(restocked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') END AS restocked_at,
                created_by_uid,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created_at
         FROM pos_local_returns
         WHERE organization_id = $1 AND store_id = $2
         ORDER BY created_at DESC
         LIMIT 50",
    )
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .fetch_all(&state.pool)
    .await;

    let Ok(return_rows) = rows else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            "Liste des retours indisponible.",
        );
    };

    let mut conn = match state.pool.acquire().await {
        Ok(c) => c,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Connexion locale indisponible : {error}"),
            );
        }
    };

    let mut out = Vec::with_capacity(return_rows.len());
    for r in return_rows {
        let lines = match load_return_lines_conn(&mut conn, scope.organization_id, r.id).await {
            Ok(l) => l,
            Err(error) => {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "database_unavailable",
                    &format!("Lignes de retour indisponibles : {error}"),
                );
            }
        };
        out.push(map_return_record(
            scope.organization_id,
            scope.store_id,
            r,
            lines,
        ));
    }

    (StatusCode::OK, Json(out)).into_response()
}

fn parse_return_status(raw: &str) -> ReturnStatus {
    parse_return_status_strict(raw).unwrap_or(ReturnStatus::Requested)
}

fn parse_return_status_strict(raw: &str) -> Option<ReturnStatus> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "requested" => Some(ReturnStatus::Requested),
        "under_review" => Some(ReturnStatus::UnderReview),
        "approved" => Some(ReturnStatus::Approved),
        "rejected" => Some(ReturnStatus::Rejected),
        "awaiting_item" => Some(ReturnStatus::AwaitingItem),
        "received" => Some(ReturnStatus::Received),
        "inspected" => Some(ReturnStatus::Inspected),
        "refund_pending" => Some(ReturnStatus::RefundPending),
        "refunded" => Some(ReturnStatus::Refunded),
        "restocked" => Some(ReturnStatus::Restocked),
        "closed" => Some(ReturnStatus::Closed),
        "cancelled" => Some(ReturnStatus::Cancelled),
        _ => None,
    }
}

fn parse_condition(raw: &str) -> InspectionCondition {
    match raw.trim().to_ascii_lowercase().as_str() {
        "resellable" => InspectionCondition::Resellable,
        "damaged" => InspectionCondition::Damaged,
        "incomplete" => InspectionCondition::Incomplete,
        _ => InspectionCondition::ToInspect,
    }
}

fn is_valid_return_transition(from: ReturnStatus, to: ReturnStatus) -> bool {
    match from {
        ReturnStatus::Requested => matches!(
            to,
            ReturnStatus::UnderReview
                | ReturnStatus::Approved
                | ReturnStatus::Rejected
                | ReturnStatus::Cancelled
        ),
        ReturnStatus::UnderReview => matches!(
            to,
            ReturnStatus::Approved | ReturnStatus::Rejected | ReturnStatus::Cancelled
        ),
        ReturnStatus::Approved => matches!(
            to,
            ReturnStatus::AwaitingItem
                | ReturnStatus::Received
                | ReturnStatus::Inspected
                | ReturnStatus::RefundPending
                | ReturnStatus::Refunded
                | ReturnStatus::Cancelled
        ),
        ReturnStatus::AwaitingItem => {
            matches!(to, ReturnStatus::Received | ReturnStatus::Cancelled)
        }
        ReturnStatus::Received => matches!(to, ReturnStatus::Inspected | ReturnStatus::Cancelled),
        ReturnStatus::Inspected => matches!(
            to,
            ReturnStatus::RefundPending
                | ReturnStatus::Refunded
                | ReturnStatus::Restocked
                | ReturnStatus::Rejected
                | ReturnStatus::Closed
        ),
        ReturnStatus::RefundPending => {
            matches!(to, ReturnStatus::Refunded | ReturnStatus::Cancelled)
        }
        ReturnStatus::Refunded => matches!(to, ReturnStatus::Restocked | ReturnStatus::Closed),
        ReturnStatus::Restocked => matches!(to, ReturnStatus::Closed),
        ReturnStatus::Closed | ReturnStatus::Rejected | ReturnStatus::Cancelled => false,
    }
}

pub async fn create_pos_return(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
    Json(input): Json<CreateReturnInput>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::PosAccess, Permission::SalesRefund],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    let source_type = match input.source_type.as_deref().map(str::trim) {
        None | Some("") | Some("pos_sale") => ReturnSourceType::PosSale,
        Some("web_order") => ReturnSourceType::WebOrder,
        Some(_) => {
            return json_error(
                StatusCode::BAD_REQUEST,
                "invalid_source_type",
                "Type de document source invalide (pos_sale ou web_order).",
            );
        }
    };

    let Some(source_id) = input.source_id.or(input.source_sale_id) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "missing_source_id",
            "Identifiant de vente ou commande source requis.",
        );
    };

    let create_idem_key = match input.idempotency_key.as_deref().map(str::trim) {
        Some(k) if !k.is_empty() => {
            if !(4..=200).contains(&k.len()) {
                return json_error(
                    StatusCode::BAD_REQUEST,
                    "invalid_idempotency_key",
                    "Clé d'idempotence retour invalide (4 à 200 caractères).",
                );
            }
            Some(k.to_string())
        }
        _ => None,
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

    if let Some(ref idem) = create_idem_key {
        if let Err(error) = sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 7))")
            .bind(format!("ret-idem:{}:{}", scope.organization_id, idem))
            .execute(&mut *tx)
            .await
        {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "return_idempotency_lock_failed",
                &format!("Verrouillage d'idempotence du retour impossible : {error}"),
            );
        }

        let existing_id = match sqlx::query_scalar::<_, Uuid>(
            "SELECT id FROM pos_local_returns
             WHERE organization_id = $1 AND create_idempotency_key = $2",
        )
        .bind(scope.organization_id)
        .bind(idem)
        .fetch_optional(&mut *tx)
        .await
        {
            Ok(id) => id,
            Err(error) => {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "database_unavailable",
                    &format!("Vérification d'idempotence retour impossible : {error}"),
                );
            }
        };

        if let Some(rid) = existing_id {
            let existing = match load_return_by_id_tx(
                &mut tx,
                scope.organization_id,
                scope.store_id,
                rid,
                false,
            )
            .await
            {
                Ok(Some(ret)) => ret,
                Ok(None) => {
                    return json_error(
                        StatusCode::CONFLICT,
                        "ERR_IDEMPOTENCY_CONFLICT",
                        "Conflit d'idempotence sur le retour.",
                    );
                }
                Err(error) => {
                    return json_error(
                        StatusCode::SERVICE_UNAVAILABLE,
                        "database_unavailable",
                        &format!("Relecture du retour existant impossible : {error}"),
                    );
                }
            };
            if existing.source_id != source_id.to_string() || existing.source_type != source_type {
                return json_error(
                    StatusCode::CONFLICT,
                    "ERR_IDEMPOTENCY_CONFLICT",
                    "Conflit d'idempotence sur le retour (document source différent).",
                );
            }
            return (StatusCode::OK, Json(existing)).into_response();
        }
    }

    // Serialize concurrent return requests against the same source document
    if let Err(error) = sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 2))")
        .bind(format!("ret:{}:{}", scope.organization_id, source_id))
        .execute(&mut *tx)
        .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "return_idempotency_lock_failed",
            &format!("Verrouillage du retour impossible : {error}"),
        );
    }

    let (source_sale, source_order, source_reference) = match source_type {
        ReturnSourceType::PosSale => {
            let sale =
                match load_sale_with_lines_tx(&mut *tx, scope.organization_id, source_id).await {
                    Ok(Some(s)) => s,
                    Ok(None) => {
                        return json_error(
                            StatusCode::NOT_FOUND,
                            "ERR_NOT_FOUND",
                            "Vente d'origine introuvable.",
                        );
                    }
                    Err(error) => {
                        return json_error(
                            StatusCode::SERVICE_UNAVAILABLE,
                            "database_unavailable",
                            &format!("Lecture vente d'origine impossible : {error}"),
                        );
                    }
                };
            if sale.store_id != scope.store_id.to_string() {
                return json_error(
                    StatusCode::FORBIDDEN,
                    "ERR_STORE_SCOPE",
                    "Cette vente appartient à un autre magasin.",
                );
            }
            let reference = sale.receipt_number.clone();
            (Some(sale), None, reference)
        }
        ReturnSourceType::WebOrder => {
            let order = match load_order_by_id_tx(
                &mut *tx,
                scope.organization_id,
                scope.store_id,
                source_id,
            )
            .await
            {
                Ok(Some(o)) => o,
                Ok(None) => {
                    return json_error(
                        StatusCode::NOT_FOUND,
                        "ERR_NOT_FOUND",
                        "Commande d'origine introuvable.",
                    );
                }
                Err(error) => {
                    return json_error(
                        StatusCode::SERVICE_UNAVAILABLE,
                        "database_unavailable",
                        &format!("Lecture commande d'origine impossible : {error}"),
                    );
                }
            };
            let reference = order.order_number.clone();
            (None, Some(order), reference)
        }
    };

    let prior_ids = match sqlx::query_as::<_, (Uuid, String)>(
        "SELECT id, status FROM pos_local_returns
         WHERE organization_id = $1 AND source_id = $2",
    )
    .bind(scope.organization_id)
    .bind(source_id)
    .fetch_all(&mut *tx)
    .await
    {
        Ok(rows) => rows,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "return_history_unavailable",
                &format!("Historique des retours indisponible : {error}"),
            );
        }
    };

    let mut existing_returns = Vec::with_capacity(prior_ids.len());
    for (rid, rstatus) in prior_ids {
        let lines = match load_return_lines_conn(&mut tx, scope.organization_id, rid).await {
            Ok(rows) => rows,
            Err(error) => {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "return_lines_unavailable",
                    &format!("Lignes d'un retour existant indisponibles : {error}"),
                );
            }
        };
        existing_returns.push(ReturnRecord {
            id: rid.to_string(),
            return_number: String::new(),
            organization_id: scope.organization_id.to_string(),
            store_id: scope.store_id.to_string(),
            source_type,
            source_id: source_id.to_string(),
            source_reference: source_reference.clone(),
            status: parse_return_status(&rstatus),
            reason: String::new(),
            inspection_condition: InspectionCondition::ToInspect,
            refund_amount_minor: 0,
            requires_approval: false,
            approved_by_uid: None,
            refund_idempotency_key: None,
            refunded_at: None,
            restocked_at: None,
            lines,
            created_by_uid: String::new(),
            created_at: String::new(),
        });
    }

    let ret_uuid = Uuid::new_v4();
    let now_secs = unix_seconds_now();
    let now_iso = format!("unix:{now_secs}");
    let short_suffix: String = ret_uuid.to_string().chars().take(6).collect();
    let return_number = format!("RET-{}-{}", now_secs, short_suffix.to_ascii_uppercase());

    let mut ret = match create_return_request(CreateReturnRequestInput {
        return_id: ret_uuid.to_string(),
        return_number,
        source_type,
        source_sale,
        source_order,
        requested_items: input
            .items
            .iter()
            .map(|i| ReturnRequestItem {
                product_id: i.product_id.to_string(),
                quantity: i.quantity,
            })
            .collect(),
        existing_returns,
        reason: input.reason,
        actor_uid: actor.user_id.to_string(),
        actor_member: Some(scope.member.clone()),
        now_iso: now_iso.clone(),
    }) {
        Ok(r) => r,
        Err(err) => return domain_error_response(err),
    };

    let can_refund = has_permission(Some(&scope.member), Permission::SalesRefund);
    let needs_approval =
        ret.requires_approval && scope.member.max_refund_minor < ret.refund_amount_minor;
    let should_auto_process = input.auto_process.unwrap_or(true) && can_refund && !needs_approval;

    let mut restock_movements = Vec::new();
    let mut is_refunded_now = false;
    let mut is_restocked_now = false;

    if should_auto_process {
        let condition = parse_condition(input.condition.as_deref().unwrap_or("resellable"));
        let inspected = match process_return_step(ProcessReturnStepInput {
            ret,
            next_status: ReturnStatus::Inspected,
            actor: scope.member.clone(),
            warehouse_id: scope.default_warehouse_id.to_string(),
            condition: Some(condition),
            now_iso: now_iso.clone(),
        }) {
            Ok(res) => res.updated_return,
            Err(err) => return domain_error_response(err),
        };

        ret = match process_return_step(ProcessReturnStepInput {
            ret: inspected,
            next_status: ReturnStatus::Refunded,
            actor: scope.member.clone(),
            warehouse_id: scope.default_warehouse_id.to_string(),
            condition: Some(condition),
            now_iso: now_iso.clone(),
        }) {
            Ok(res) => res.updated_return,
            Err(err) => return domain_error_response(err),
        };
        is_refunded_now = true;

        if input
            .restock
            .unwrap_or(condition == InspectionCondition::Resellable)
            && condition == InspectionCondition::Resellable
        {
            let count_in_progress = match sqlx::query_scalar::<_, bool>(
                "SELECT EXISTS(
                    SELECT 1 FROM pos_local_stock_counts
                    WHERE organization_id = $1 AND warehouse_id = $2 AND status = 'in_progress'
                )",
            )
            .bind(scope.organization_id)
            .bind(scope.default_warehouse_id)
            .fetch_one(&mut *tx)
            .await
            {
                Ok(v) => v,
                Err(error) => {
                    return json_error(
                        StatusCode::SERVICE_UNAVAILABLE,
                        "database_unavailable",
                        &format!("Vérification inventaire impossible : {error}"),
                    );
                }
            };
            if count_in_progress {
                return json_error(
                    StatusCode::CONFLICT,
                    "ERR_STOCK_COUNT_IN_PROGRESS",
                    "Un inventaire est en cours sur cet entrepôt ; finalisez-le avant de remettre en stock.",
                );
            }

            match process_return_step(ProcessReturnStepInput {
                ret: ret.clone(),
                next_status: ReturnStatus::Restocked,
                actor: scope.member.clone(),
                warehouse_id: scope.default_warehouse_id.to_string(),
                condition: Some(condition),
                now_iso: now_iso.clone(),
            }) {
                Ok(res) => {
                    ret = res.updated_return;
                    restock_movements = res.restock_movements;
                    is_restocked_now = true;
                }
                Err(err) => return domain_error_response(err),
            }
        }
    }

    if let Err(error) = sqlx::query(
        "INSERT INTO pos_local_returns (
            id, return_number, organization_id, store_id, source_type, source_id,
            source_reference, status, reason, inspection_condition, refund_amount_minor,
            requires_approval, approved_by_uid, refund_idempotency_key,
            refunded_at, restocked_at, created_by_user_id, created_by_uid,
            create_idempotency_key
         ) VALUES (
            $1, $2, $3, $4, $5, $6,
            $7, $8, $9, $10, $11,
            $12, $13, $14,
            CASE WHEN $15 THEN now() ELSE NULL END,
            CASE WHEN $16 THEN now() ELSE NULL END,
            $17, $18, $19
         )",
    )
    .bind(ret_uuid)
    .bind(&ret.return_number)
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(source_type.as_str())
    .bind(source_id)
    .bind(&ret.source_reference)
    .bind(ret.status.as_str())
    .bind(&ret.reason)
    .bind(ret.inspection_condition.as_str())
    .bind(ret.refund_amount_minor)
    .bind(ret.requires_approval)
    .bind(&ret.approved_by_uid)
    .bind(&ret.refund_idempotency_key)
    .bind(is_refunded_now)
    .bind(is_restocked_now)
    .bind(actor.user_id)
    .bind(&ret.created_by_uid)
    .bind(&create_idem_key)
    .execute(&mut *tx)
    .await
    {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "return_persist_failed",
            &format!("Enregistrement du retour impossible : {error}"),
        );
    }

    for line in &ret.lines {
        let Ok(pid) = Uuid::from_str(&line.product_id) else {
            continue;
        };
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_return_lines (
                id, organization_id, return_id, product_id, snapshot_name,
                quantity, unit_price_minor, line_refund_minor
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
        )
        .bind(Uuid::new_v4())
        .bind(scope.organization_id)
        .bind(ret_uuid)
        .bind(pid)
        .bind(&line.snapshot_name)
        .bind(line.quantity)
        .bind(line.unit_price_minor)
        .bind(line.line_refund_minor)
        .execute(&mut *tx)
        .await
        {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "return_line_persist_failed",
                &format!("Enregistrement ligne retour impossible : {error}"),
            );
        }
    }

    for mov in &restock_movements {
        let pid = match Uuid::from_str(&mov.product_id) {
            Ok(pid) => pid,
            Err(error) => {
                return json_error(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "return_restock_product_invalid",
                    &format!("Identifiant produit de remise en stock invalide : {error}"),
                );
            }
        };
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_stock_balances (organization_id, warehouse_id, product_id, quantity_on_hand, quantity_reserved)
             VALUES ($1, $2, $3, 0, 0)
             ON CONFLICT (organization_id, warehouse_id, product_id) DO NOTHING",
        )
        .bind(scope.organization_id)
        .bind(scope.default_warehouse_id)
        .bind(pid)
        .execute(&mut *tx)
        .await
        {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "return_stock_balance_prepare_failed",
                &format!("Préparation du stock de retour impossible : {error}"),
            );
        }

        let inserted_mov = sqlx::query(
            "INSERT INTO pos_local_stock_movements (
                id, organization_id, warehouse_id, product_id, delta, reason,
                reference_type, reference_id, actor_user_id, actor_uid, idempotency_key
             ) VALUES ($1, $2, $3, $4, $5, 'return_restock', 'return', $6, $7, $8, $9)
             ON CONFLICT (organization_id, idempotency_key) DO NOTHING",
        )
        .bind(Uuid::new_v4())
        .bind(scope.organization_id)
        .bind(scope.default_warehouse_id)
        .bind(pid)
        .bind(mov.delta)
        .bind(&ret.id)
        .bind(actor.user_id)
        .bind(&actor.user_id.to_string())
        .bind(&mov.idempotency_key)
        .execute(&mut *tx)
        .await;

        let applied = match inserted_mov {
            Ok(r) => r.rows_affected() == 1,
            Err(error) => {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "return_stock_movement_failed",
                    &format!("Mouvement de remise en stock impossible : {error}"),
                );
            }
        };

        if applied {
            let updated = sqlx::query(
                "UPDATE pos_local_stock_balances
                 SET quantity_on_hand = quantity_on_hand + $4, updated_at = now()
                 WHERE organization_id = $1 AND warehouse_id = $2 AND product_id = $3",
            )
            .bind(scope.organization_id)
            .bind(scope.default_warehouse_id)
            .bind(pid)
            .bind(mov.delta)
            .execute(&mut *tx)
            .await;
            match updated {
                Ok(result) if result.rows_affected() == 1 => {}
                Ok(_) => {
                    return json_error(
                        StatusCode::CONFLICT,
                        "return_stock_balance_missing",
                        "Solde de stock absent pendant la remise en stock du retour.",
                    );
                }
                Err(error) => {
                    return json_error(
                        StatusCode::SERVICE_UNAVAILABLE,
                        "return_stock_balance_update_failed",
                        &format!("Mise à jour du stock après retour impossible : {error}"),
                    );
                }
            }
        }
    }

    let event_name = if is_refunded_now {
        "return.refunded"
    } else {
        "return.requested"
    };

    if let Err(error) = append_audit_event(
        &mut tx,
        scope.organization_id,
        &actor.user_id.to_string(),
        event_name,
        "return",
        Some(ret_uuid),
        serde_json::json!({
            "return_number": ret.return_number,
            "source_type": source_type.as_str(),
            "source_id": source_id,
            "status": ret.status.as_str(),
            "refund_amount_minor": ret.refund_amount_minor,
            "restocked": !restock_movements.is_empty(),
        }),
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "return_audit_failed",
            &format!("Journalisation du retour impossible : {error}"),
        );
    }

    let return_payload = match serde_json::to_value(&ret) {
        Ok(payload) => payload,
        Err(error) => {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "return_serialization_failed",
                &format!("Sérialisation du retour impossible : {error}"),
            );
        }
    };
    if let Err(error) = append_outbox_event(
        &mut tx,
        scope.organization_id,
        "return",
        ret_uuid,
        event_name,
        return_payload,
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "return_outbox_failed",
            &format!("Mise en file de synchronisation du retour impossible : {error}"),
        );
    }

    if let Err(error) = tx.commit().await {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "return_commit_failed",
            &format!("Validation du retour impossible : {error}"),
        );
    }

    (StatusCode::CREATED, Json(ret)).into_response()
}

pub async fn transition_return_handler(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path((raw_store_id, raw_return_id)): Path<(String, String)>,
    Json(input): Json<TransitionReturnInput>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[
            Permission::PosAccess,
            Permission::SalesRefund,
            Permission::StockAdjust,
        ],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    let Ok(return_id) = Uuid::from_str(&raw_return_id) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_return_id",
            "Identifiant de retour invalide.",
        );
    };

    let Some(next_status) = parse_return_status_strict(&input.next_status) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_return_status",
            "Statut de retour cible invalide.",
        );
    };

    if matches!(
        next_status,
        ReturnStatus::Approved | ReturnStatus::Rejected | ReturnStatus::Refunded
    ) && !has_permission(Some(&scope.member), Permission::SalesRefund)
    {
        return json_error(
            StatusCode::FORBIDDEN,
            "ERR_FORBIDDEN",
            "Permission sales.refund requise pour approuver, rejeter ou rembourser un retour.",
        );
    }

    if next_status == ReturnStatus::Restocked
        && !has_permission(Some(&scope.member), Permission::StockAdjust)
        && !has_permission(Some(&scope.member), Permission::SalesRefund)
    {
        return json_error(
            StatusCode::FORBIDDEN,
            "ERR_FORBIDDEN",
            "Permission stock.adjust ou sales.refund requise pour remettre en stock.",
        );
    }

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

    let existing = match load_return_by_id_tx(
        &mut tx,
        scope.organization_id,
        scope.store_id,
        return_id,
        true,
    )
    .await
    {
        Ok(Some(ret)) => ret,
        Ok(None) => {
            return json_error(
                StatusCode::NOT_FOUND,
                "ERR_NOT_FOUND",
                "Retour introuvable.",
            );
        }
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Lecture du retour impossible : {error}"),
            );
        }
    };

    if !is_valid_return_transition(existing.status, next_status) {
        return json_error(
            StatusCode::CONFLICT,
            "ERR_INVALID_RETURN_TRANSITION",
            &format!(
                "Transition retour interdite : {} -> {}.",
                existing.status.as_str(),
                next_status.as_str()
            ),
        );
    }

    if next_status == ReturnStatus::Refunded && existing.refunded_at.is_some() {
        return json_error(
            StatusCode::CONFLICT,
            "ERR_RETURN_ALREADY_REFUNDED",
            "Ce retour a déjà été remboursé.",
        );
    }

    if next_status == ReturnStatus::Restocked && existing.restocked_at.is_some() {
        return json_error(
            StatusCode::CONFLICT,
            "ERR_RETURN_ALREADY_RESTOCKED",
            "Ce retour a déjà été remis en stock.",
        );
    }

    if next_status == ReturnStatus::Approved
        && scope.member.max_refund_minor < existing.refund_amount_minor
        && scope.member.role != pos_core::types::StaffRole::Owner
        && scope.member.role != pos_core::types::StaffRole::Admin
    {
        return json_error(
            StatusCode::FORBIDDEN,
            "ERR_APPROVAL_REQUIRED",
            "Le montant de ce remboursement dépasse votre plafond autorisé.",
        );
    }

    let condition_opt = input.condition.as_deref().map(parse_condition);
    let now_iso = format!("unix:{}", unix_seconds_now());

    let step_res = match process_return_step(ProcessReturnStepInput {
        ret: existing.clone(),
        next_status,
        actor: scope.member.clone(),
        warehouse_id: scope.default_warehouse_id.to_string(),
        condition: condition_opt,
        now_iso: now_iso.clone(),
    }) {
        Ok(res) => res,
        Err(err) => return domain_error_response(err),
    };

    let mut updated = step_res.updated_return;
    let mut movements = step_res.restock_movements;

    // Optional immediate restock during Refunded transition when requested and resellable
    if next_status == ReturnStatus::Refunded
        && input.restock.unwrap_or(false)
        && updated.inspection_condition == InspectionCondition::Resellable
        && existing.restocked_at.is_none()
    {
        let restock_step = match process_return_step(ProcessReturnStepInput {
            ret: updated,
            next_status: ReturnStatus::Restocked,
            actor: scope.member.clone(),
            warehouse_id: scope.default_warehouse_id.to_string(),
            condition: Some(InspectionCondition::Resellable),
            now_iso,
        }) {
            Ok(res) => res,
            Err(err) => return domain_error_response(err),
        };
        updated = restock_step.updated_return;
        movements = restock_step.restock_movements;
    }

    if !movements.is_empty() {
        let count_in_progress = match sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(
                SELECT 1 FROM pos_local_stock_counts
                WHERE organization_id = $1 AND warehouse_id = $2 AND status = 'in_progress'
            )",
        )
        .bind(scope.organization_id)
        .bind(scope.default_warehouse_id)
        .fetch_one(&mut *tx)
        .await
        {
            Ok(v) => v,
            Err(error) => {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "database_unavailable",
                    &format!("Vérification inventaire impossible : {error}"),
                );
            }
        };
        if count_in_progress {
            return json_error(
                StatusCode::CONFLICT,
                "ERR_STOCK_COUNT_IN_PROGRESS",
                "Un inventaire est en cours sur cet entrepôt ; finalisez-le avant remise en stock.",
            );
        }

        for mov in &movements {
            let pid = match Uuid::from_str(&mov.product_id) {
                Ok(pid) => pid,
                Err(error) => {
                    return json_error(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "return_restock_product_invalid",
                        &format!("Identifiant produit invalide : {error}"),
                    );
                }
            };

            if let Err(error) = sqlx::query(
                "INSERT INTO pos_local_stock_balances (organization_id, warehouse_id, product_id, quantity_on_hand, quantity_reserved)
                 VALUES ($1, $2, $3, 0, 0)
                 ON CONFLICT (organization_id, warehouse_id, product_id) DO NOTHING",
            )
            .bind(scope.organization_id)
            .bind(scope.default_warehouse_id)
            .bind(pid)
            .execute(&mut *tx)
            .await
            {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "return_stock_balance_prepare_failed",
                    &format!("Préparation stock retour impossible : {error}"),
                );
            }

            let mov_res = sqlx::query(
                "INSERT INTO pos_local_stock_movements (
                    id, organization_id, warehouse_id, product_id, delta, reason,
                    reference_type, reference_id, actor_user_id, actor_uid, idempotency_key
                 ) VALUES ($1, $2, $3, $4, $5, 'return_restock', 'return', $6, $7, $8, $9)
                 ON CONFLICT (organization_id, idempotency_key) DO NOTHING",
            )
            .bind(Uuid::new_v4())
            .bind(scope.organization_id)
            .bind(scope.default_warehouse_id)
            .bind(pid)
            .bind(mov.delta)
            .bind(&updated.id)
            .bind(actor.user_id)
            .bind(&actor.user_id.to_string())
            .bind(&mov.idempotency_key)
            .execute(&mut *tx)
            .await;

            let inserted = match mov_res {
                Ok(res) => res.rows_affected() == 1,
                Err(error) => {
                    return json_error(
                        StatusCode::SERVICE_UNAVAILABLE,
                        "return_stock_movement_failed",
                        &format!("Mouvement remise en stock impossible : {error}"),
                    );
                }
            };

            if inserted {
                if let Err(error) = sqlx::query(
                    "UPDATE pos_local_stock_balances
                     SET quantity_on_hand = quantity_on_hand + $4, updated_at = now()
                     WHERE organization_id = $1 AND warehouse_id = $2 AND product_id = $3",
                )
                .bind(scope.organization_id)
                .bind(scope.default_warehouse_id)
                .bind(pid)
                .bind(mov.delta)
                .execute(&mut *tx)
                .await
                {
                    return json_error(
                        StatusCode::SERVICE_UNAVAILABLE,
                        "return_stock_balance_update_failed",
                        &format!("Mise à jour stock après retour impossible : {error}"),
                    );
                }
            }
        }
    }

    let set_refunded_ts = existing.refunded_at.is_none() && updated.refunded_at.is_some();
    let set_restocked_ts = existing.restocked_at.is_none() && updated.restocked_at.is_some();

    if let Err(error) = sqlx::query(
        "UPDATE pos_local_returns
         SET status = $3,
             inspection_condition = $4,
             approved_by_uid = $5,
             refund_idempotency_key = $6,
             refunded_at = COALESCE(refunded_at, CASE WHEN $7 THEN now() ELSE NULL END),
             restocked_at = COALESCE(restocked_at, CASE WHEN $8 THEN now() ELSE NULL END),
             updated_at = now()
         WHERE organization_id = $1 AND id = $2",
    )
    .bind(scope.organization_id)
    .bind(return_id)
    .bind(updated.status.as_str())
    .bind(updated.inspection_condition.as_str())
    .bind(&updated.approved_by_uid)
    .bind(&updated.refund_idempotency_key)
    .bind(set_refunded_ts)
    .bind(set_restocked_ts)
    .execute(&mut *tx)
    .await
    {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "return_transition_persist_failed",
            &format!("Mise à jour du retour impossible : {error}"),
        );
    }

    if let Err(error) = append_audit_event(
        &mut tx,
        scope.organization_id,
        &actor.user_id.to_string(),
        "return.transitioned",
        "return",
        Some(return_id),
        serde_json::json!({
            "return_number": updated.return_number,
            "from": existing.status.as_str(),
            "to": updated.status.as_str(),
            "condition": updated.inspection_condition.as_str(),
            "note": input.note,
            "restocked": !movements.is_empty(),
        }),
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "return_audit_failed",
            &format!("Journalisation de transition retour impossible : {error}"),
        );
    }

    let return_payload = serde_json::to_value(&updated).unwrap_or_default();
    if let Err(error) = append_outbox_event(
        &mut tx,
        scope.organization_id,
        "return",
        return_id,
        &format!("return.{}", updated.status.as_str()),
        return_payload,
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "return_outbox_failed",
            &format!("Mise en file du retour impossible : {error}"),
        );
    }

    let reloaded = match load_return_by_id_tx(
        &mut tx,
        scope.organization_id,
        scope.store_id,
        return_id,
        false,
    )
    .await
    {
        Ok(Some(ret)) => ret,
        _ => updated,
    };

    if let Err(error) = tx.commit().await {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "return_commit_failed",
            &format!("Validation transition retour impossible : {error}"),
        );
    }

    (StatusCode::OK, Json(reloaded)).into_response()
}

#[derive(Serialize)]
pub struct PosTicketDraftDto {
    pub id: Uuid,
    pub label: String,
    pub payload: serde_json::Value,
    pub revision: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Deserialize)]
pub struct SavePosTicketDraftInput {
    pub id: Uuid,
    pub label: String,
    pub payload: serde_json::Value,
    #[serde(default)]
    pub expected_revision: i64,
}

pub async fn list_ticket_drafts(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
) -> Response {
    let scope =
        match resolve_store_scope(&state.pool, &actor, &raw_store_id, &[Permission::PosAccess])
            .await
        {
            Ok(scope) => scope,
            Err(resp) => return resp,
        };

    let rows = sqlx::query_as::<_, (Uuid, String, serde_json::Value, i64, String, String)>(
        "SELECT id, label, payload, revision, created_at::text, updated_at::text
         FROM pos_local_ticket_drafts
         WHERE organization_id = $1 AND store_id = $2 AND actor_user_id = $3
         ORDER BY updated_at DESC",
    )
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(actor.user_id)
    .fetch_all(&state.pool)
    .await;

    match rows {
        Ok(rows) => (
            StatusCode::OK,
            Json(
                rows.into_iter()
                    .map(|row| PosTicketDraftDto {
                        id: row.0,
                        label: row.1,
                        payload: row.2,
                        revision: row.3,
                        created_at: row.4,
                        updated_at: row.5,
                    })
                    .collect::<Vec<_>>(),
            ),
        )
            .into_response(),
        Err(error) => json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "ticket_drafts_unavailable",
            &format!("Lecture des tickets suspendus impossible : {error}"),
        ),
    }
}

pub async fn save_ticket_draft(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
    Json(input): Json<SavePosTicketDraftInput>,
) -> Response {
    let scope =
        match resolve_store_scope(&state.pool, &actor, &raw_store_id, &[Permission::PosAccess])
            .await
        {
            Ok(scope) => scope,
            Err(resp) => return resp,
        };

    let label = input.label.trim();
    if label.is_empty()
        || label.chars().count() > 160
        || !input.payload.is_object()
        || input.expected_revision < 0
    {
        return json_error(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_ticket_draft",
            "Le ticket doit avoir un libellé valide, un contenu objet et une révision valide.",
        );
    }

    let row = sqlx::query_as::<_, (Uuid, String, serde_json::Value, i64, String, String)>(
        "INSERT INTO pos_local_ticket_drafts
            (id, organization_id, store_id, actor_user_id, label, payload, revision)
         SELECT $1, $2, $3, $4, $5, $6, 1
         WHERE $7::BIGINT = 0
         ON CONFLICT (id) DO UPDATE
         SET label = EXCLUDED.label,
             payload = EXCLUDED.payload,
             revision = pos_local_ticket_drafts.revision + 1,
             updated_at = now()
         WHERE pos_local_ticket_drafts.organization_id = $2
           AND pos_local_ticket_drafts.store_id = $3
           AND pos_local_ticket_drafts.actor_user_id = $4
           AND pos_local_ticket_drafts.revision = $7
         RETURNING id, label, payload, revision, created_at::text, updated_at::text",
    )
    .bind(input.id)
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(actor.user_id)
    .bind(label)
    .bind(input.payload)
    .bind(input.expected_revision)
    .fetch_optional(&state.pool)
    .await;

    match row {
        Ok(Some(row)) => (
            StatusCode::OK,
            Json(PosTicketDraftDto {
                id: row.0,
                label: row.1,
                payload: row.2,
                revision: row.3,
                created_at: row.4,
                updated_at: row.5,
            }),
        )
            .into_response(),
        Ok(None) => json_error(
            StatusCode::CONFLICT,
            "ticket_draft_revision_conflict",
            "Ce ticket a été modifié ou supprimé ailleurs. Rechargez la liste avant de réessayer.",
        ),
        Err(error) => json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "ticket_draft_save_failed",
            &format!("Enregistrement du ticket suspendu impossible : {error}"),
        ),
    }
}

pub async fn delete_ticket_draft(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path((raw_store_id, raw_draft_id)): Path<(String, String)>,
) -> Response {
    let scope =
        match resolve_store_scope(&state.pool, &actor, &raw_store_id, &[Permission::PosAccess])
            .await
        {
            Ok(scope) => scope,
            Err(resp) => return resp,
        };

    let Ok(draft_id) = Uuid::from_str(&raw_draft_id) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_ticket_draft_id",
            "Identifiant de ticket suspendu invalide.",
        );
    };

    match sqlx::query(
        "DELETE FROM pos_local_ticket_drafts
         WHERE id = $1 AND organization_id = $2 AND store_id = $3 AND actor_user_id = $4",
    )
    .bind(draft_id)
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(actor.user_id)
    .execute(&state.pool)
    .await
    {
        Ok(result) if result.rows_affected() == 1 => {
            (StatusCode::OK, Json(serde_json::json!({ "deleted": true }))).into_response()
        }
        Ok(_) => json_error(
            StatusCode::NOT_FOUND,
            "ticket_draft_not_found",
            "Ticket suspendu introuvable.",
        ),
        Err(error) => json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "ticket_draft_delete_failed",
            &format!("Suppression du ticket suspendu impossible : {error}"),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pos_core::rules::deterministic_hash;

    #[test]
    fn payment_method_parsing_matches_domain_values() {
        assert_eq!(parse_payment_method("cash"), Some(PaymentMethod::Cash));
        assert_eq!(parse_payment_method(" CARD "), Some(PaymentMethod::Card));
        assert_eq!(parse_payment_method("mixed"), Some(PaymentMethod::Mixed));
        assert_eq!(parse_payment_method("crypto"), None);
    }

    #[test]
    fn deterministic_hash_matches_cross_layer_expectation() {
        let h1 = deterministic_hash("{\"storeId\":\"s1\"}");
        let h2 = deterministic_hash("{\"storeId\":\"s1\"}");
        assert_eq!(h1, "1a2d9c9bc9ee55");
        assert_eq!(h1, h2);
    }

    #[test]
    fn cash_movements_adjust_z_report_expected_and_variance() {
        // Opening 10_000 + cash sales 5_000 + pay_in 2_500 - pay_out 1_000 = 16_500
        let (expected, variance) =
            apply_cash_movements_to_expected(15_000, 2_500, 1_000, Some(16_200));
        assert_eq!(expected, 16_500);
        assert_eq!(variance, -300);

        let (expected_open, variance_open) =
            apply_cash_movements_to_expected(15_000, 2_500, 1_000, None);
        assert_eq!(expected_open, 16_500);
        assert_eq!(variance_open, 0);
    }

    #[test]
    fn return_state_machine_blocks_invalid_and_terminal_transitions() {
        assert!(is_valid_return_transition(
            ReturnStatus::Requested,
            ReturnStatus::Approved
        ));
        assert!(is_valid_return_transition(
            ReturnStatus::Approved,
            ReturnStatus::Refunded
        ));
        assert!(is_valid_return_transition(
            ReturnStatus::Refunded,
            ReturnStatus::Restocked
        ));
        assert!(!is_valid_return_transition(
            ReturnStatus::Requested,
            ReturnStatus::Restocked
        ));
        assert!(!is_valid_return_transition(
            ReturnStatus::Closed,
            ReturnStatus::Refunded
        ));
        assert!(!is_valid_return_transition(
            ReturnStatus::Rejected,
            ReturnStatus::Approved
        ));
    }
}

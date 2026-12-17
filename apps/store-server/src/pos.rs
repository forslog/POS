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
        attempt_mutate_finalized_sale, finalize_pos_sale, FinalizePosSaleInput, FinalizePosSaleItem,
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
    pub source_sale_id: Uuid,
    pub reason: String,
    pub items: Vec<ReturnItemInput>,
    #[serde(default)]
    pub condition: Option<String>,
    #[serde(default)]
    pub restock: Option<bool>,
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
                to_char(finalized_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')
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

pub(crate) async fn load_sale_with_lines(
    pool: &sqlx::PgPool,
    organization_id: Uuid,
    sale_id: Uuid,
) -> Result<Option<Sale>, sqlx::Error> {
    let row = sqlx::query_as::<_, SaleDbRow>(
        "SELECT id, receipt_number, store_id, register_id, session_id,
                cashier_uid, cashier_name, customer_id, customer_name, currency,
                payment_method, amount_tendered_minor, change_due_minor,
                subtotal_minor, discount_minor, tax_minor, total_minor,
                idempotency_key, payload_hash,
                to_char(finalized_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')
         FROM pos_local_sales
         WHERE organization_id = $1 AND id = $2",
    )
    .bind(organization_id)
    .bind(sale_id)
    .fetch_optional(pool)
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
    .fetch_all(pool)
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
    .await;
    let register_valid = match register_valid {
        Ok(valid) => valid,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "register_validation_unavailable",
                &format!("Vérification de la caisse impossible : {error}"),
            )
        }
    };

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
    if let Err(error) = append_audit_event(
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
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "register_open_audit_failed",
            &format!("Journalisation de l'ouverture de caisse impossible : {error}"),
        );
    }

    let payload = match serde_json::to_value(&dto) {
        Ok(payload) => payload,
        Err(error) => {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "register_open_serialization_failed",
                &format!("Sérialisation de l'ouverture de caisse impossible : {error}"),
            )
        }
    };
    if let Err(error) = append_outbox_event(
        &mut tx,
        scope.organization_id,
        "register_session",
        dto.id,
        "register_session.opened",
        payload,
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "register_open_outbox_failed",
            &format!("Mise en file de synchronisation de l'ouverture impossible : {error}"),
        );
    }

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
    .bind(z.expected_cash_minor)
    .bind(z.variance_minor)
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
        expected_cash_minor: z.expected_cash_minor,
        counted_cash_minor: z.counted_cash_minor,
        variance_minor: z.variance_minor,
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
            "ticket_count": z_dto.ticket_count,
        }),
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "register_close_audit_failed",
            &format!("Journalisation de la clôture de caisse impossible : {error}"),
        );
    }

    let payload = match serde_json::to_value(&z_dto) {
        Ok(payload) => payload,
        Err(error) => {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "register_close_serialization_failed",
                &format!("Sérialisation du rapport Z impossible : {error}"),
            )
        }
    };
    if let Err(error) = append_outbox_event(
        &mut tx,
        scope.organization_id,
        "register_session",
        closed_dto.id,
        "register_session.closed",
        payload,
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "register_close_outbox_failed",
            &format!("Mise en file de synchronisation de la clôture impossible : {error}"),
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
            expected_cash_minor: z.expected_cash_minor,
            counted_cash_minor: z.counted_cash_minor,
            variance_minor: z.variance_minor,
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
        Ok(Some(id)) => match load_sale_with_lines(&state.pool, scope.organization_id, id).await {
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
        let count_in_progress = sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(
                SELECT 1 FROM pos_local_stock_counts
                WHERE organization_id = $1 AND warehouse_id = $2 AND status = 'in_progress'
            )",
        )
        .bind(scope.organization_id)
        .bind(scope.default_warehouse_id)
        .fetch_one(&mut *tx)
        .await;
        let count_in_progress = match count_in_progress {
            Ok(in_progress) => in_progress,
            Err(error) => {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "stock_count_check_failed",
                    &format!("Vérification de l'inventaire en cours impossible : {error}"),
                )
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

    let session_uuid = open_session.as_ref().map(|s| s.id).unwrap_or_default();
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
                to_char(finalized_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')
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
    for row in sale_rows {
        match load_sale_with_lines(&state.pool, scope.organization_id, row.id).await {
            Ok(Some(full)) => sales.push(full),
            Ok(None) => {}
            Err(error) => {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "sale_details_unavailable",
                    &format!("Détails d'une vente indisponibles : {error}"),
                );
            }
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

    match attempt_mutate_finalized_sale(&sale, &scope.member) {
        Ok(()) => StatusCode::FORBIDDEN.into_response(),
        Err(err) => domain_error_response(err),
    }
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

    let rows = sqlx::query_as::<
        _,
        (
            Uuid,
            String,
            String,
            Uuid,
            String,
            String,
            String,
            String,
            i64,
            bool,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            String,
            String,
        ),
    >(
        "SELECT id, return_number, source_type, source_id, source_reference, status, reason,
                inspection_condition, refund_amount_minor, requires_approval, approved_by_uid,
                refund_idempotency_key,
                CASE WHEN refunded_at IS NULL THEN NULL
                     ELSE to_char(refunded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') END,
                CASE WHEN restocked_at IS NULL THEN NULL
                     ELSE to_char(restocked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') END,
                created_by_uid,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')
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

    let mut out = Vec::with_capacity(return_rows.len());
    for r in return_rows {
        let lines = sqlx::query_as::<_, (Uuid, String, f64, i64, i64)>(
            "SELECT product_id, snapshot_name, quantity, unit_price_minor, line_refund_minor
             FROM pos_local_return_lines
             WHERE organization_id = $1 AND return_id = $2",
        )
        .bind(scope.organization_id)
        .bind(r.0)
        .fetch_all(&state.pool)
        .await;
        let lines = match lines {
            Ok(lines) => lines
                .into_iter()
                .map(|l| ReturnLine {
                    product_id: l.0.to_string(),
                    snapshot_name: l.1,
                    quantity: l.2,
                    unit_price_minor: l.3,
                    line_refund_minor: l.4,
                })
                .collect(),
            Err(error) => {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "return_lines_unavailable",
                    &format!("Lignes du retour indisponibles : {error}"),
                )
            }
        };

        out.push(ReturnRecord {
            id: r.0.to_string(),
            return_number: r.1,
            organization_id: scope.organization_id.to_string(),
            store_id: scope.store_id.to_string(),
            source_type: if r.2 == "web_order" {
                ReturnSourceType::WebOrder
            } else {
                ReturnSourceType::PosSale
            },
            source_id: r.3.to_string(),
            source_reference: r.4,
            status: parse_return_status(&r.5),
            reason: r.6,
            inspection_condition: parse_condition(&r.7),
            refund_amount_minor: r.8,
            requires_approval: r.9,
            approved_by_uid: r.10,
            refund_idempotency_key: r.11,
            refunded_at: r.12,
            restocked_at: r.13,
            lines,
            created_by_uid: r.14,
            created_at: r.15,
        });
    }

    (StatusCode::OK, Json(out)).into_response()
}

fn parse_return_status(raw: &str) -> ReturnStatus {
    match raw {
        "under_review" => ReturnStatus::UnderReview,
        "approved" => ReturnStatus::Approved,
        "rejected" => ReturnStatus::Rejected,
        "awaiting_item" => ReturnStatus::AwaitingItem,
        "received" => ReturnStatus::Received,
        "inspected" => ReturnStatus::Inspected,
        "refund_pending" => ReturnStatus::RefundPending,
        "refunded" => ReturnStatus::Refunded,
        "restocked" => ReturnStatus::Restocked,
        "closed" => ReturnStatus::Closed,
        "cancelled" => ReturnStatus::Cancelled,
        _ => ReturnStatus::Requested,
    }
}

fn parse_condition(raw: &str) -> InspectionCondition {
    match raw {
        "resellable" => InspectionCondition::Resellable,
        "damaged" => InspectionCondition::Damaged,
        "incomplete" => InspectionCondition::Incomplete,
        _ => InspectionCondition::ToInspect,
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
        &[Permission::SalesRefund],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    let Ok(Some(sale)) =
        load_sale_with_lines(&state.pool, scope.organization_id, input.source_sale_id).await
    else {
        return json_error(
            StatusCode::NOT_FOUND,
            "ERR_NOT_FOUND",
            "Vente d'origine introuvable.",
        );
    };
    if sale.store_id != scope.store_id.to_string() {
        return json_error(
            StatusCode::FORBIDDEN,
            "ERR_STORE_SCOPE",
            "Cette vente appartient à un autre magasin.",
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

    // Serialize concurrent return requests against the same sale
    if let Err(error) = sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 2))")
        .bind(format!(
            "ret:{}:{}",
            scope.organization_id, input.source_sale_id
        ))
        .execute(&mut *tx)
        .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "return_idempotency_lock_failed",
            &format!("Verrouillage du retour impossible : {error}"),
        );
    }

    let prior_ids = match sqlx::query_as::<_, (Uuid, String)>(
        "SELECT id, status FROM pos_local_returns
         WHERE organization_id = $1 AND source_id = $2",
    )
    .bind(scope.organization_id)
    .bind(input.source_sale_id)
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
        let lines = match sqlx::query_as::<_, (Uuid, String, f64, i64, i64)>(
            "SELECT product_id, snapshot_name, quantity, unit_price_minor, line_refund_minor
             FROM pos_local_return_lines
             WHERE organization_id = $1 AND return_id = $2",
        )
        .bind(scope.organization_id)
        .bind(rid)
        .fetch_all(&mut *tx)
        .await
        {
            Ok(rows) => rows,
            Err(error) => {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "return_lines_unavailable",
                    &format!("Lignes d'un retour existant indisponibles : {error}"),
                );
            }
        }
        .into_iter()
        .map(|l| ReturnLine {
            product_id: l.0.to_string(),
            snapshot_name: l.1,
            quantity: l.2,
            unit_price_minor: l.3,
            line_refund_minor: l.4,
        })
        .collect();
        existing_returns.push(ReturnRecord {
            id: rid.to_string(),
            return_number: String::new(),
            organization_id: scope.organization_id.to_string(),
            store_id: scope.store_id.to_string(),
            source_type: ReturnSourceType::PosSale,
            source_id: input.source_sale_id.to_string(),
            source_reference: sale.receipt_number.clone(),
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
        source_type: ReturnSourceType::PosSale,
        source_sale: Some(sale),
        source_order: None,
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

    let mut restock_movements = Vec::new();
    if input
        .restock
        .unwrap_or(condition == InspectionCondition::Resellable)
        && condition == InspectionCondition::Resellable
    {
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
            }
            Err(err) => return domain_error_response(err),
        }
    }

    if let Err(error) = sqlx::query(
        "INSERT INTO pos_local_returns (
            id, return_number, organization_id, store_id, source_type, source_id,
            source_reference, status, reason, inspection_condition, refund_amount_minor,
            requires_approval, approved_by_uid, refund_idempotency_key,
            refunded_at, restocked_at, created_by_user_id, created_by_uid
         ) VALUES (
            $1, $2, $3, $4, 'pos_sale', $5,
            $6, $7, $8, $9, $10,
            $11, $12, $13,
            now(), CASE WHEN $7 = 'restocked' THEN now() ELSE NULL END, $14, $15
         )",
    )
    .bind(ret_uuid)
    .bind(&ret.return_number)
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(input.source_sale_id)
    .bind(&ret.source_reference)
    .bind(ret.status.as_str())
    .bind(&ret.reason)
    .bind(ret.inspection_condition.as_str())
    .bind(ret.refund_amount_minor)
    .bind(ret.requires_approval)
    .bind(&ret.approved_by_uid)
    .bind(&ret.refund_idempotency_key)
    .bind(actor.user_id)
    .bind(&ret.created_by_uid)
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

        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_stock_movements (
                id, organization_id, warehouse_id, product_id, delta, reason,
                reference_type, reference_id, actor_user_id, actor_uid, idempotency_key
             ) VALUES ($1, $2, $3, $4, $5, 'return_restock', 'return', $6, $7, $8, $9)",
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
        .await
        {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "return_stock_movement_failed",
                &format!("Mouvement de remise en stock impossible : {error}"),
            );
        }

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

    if let Err(error) = append_audit_event(
        &mut tx,
        scope.organization_id,
        &actor.user_id.to_string(),
        "return.refunded",
        "return",
        Some(ret_uuid),
        serde_json::json!({
            "return_number": ret.return_number,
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
        "return.refunded",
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
        assert_eq!(h1.len(), 12);
        assert_eq!(h1, h2);
    }
}

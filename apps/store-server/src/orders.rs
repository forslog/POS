use std::{collections::BTreeMap, str::FromStr};

use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Extension, Json,
};
use pos_core::{
    orders::{
        place_web_order, reconcile_courier_cash, record_cod_collection, transition_delivery_status,
        transition_order_status, upsert_delivery_zone, PlaceWebOrderInput, PlaceWebOrderItem,
        ReconcileCourierCashInput, RecordCodInput, UpsertDeliveryZoneInput,
    },
    rules::has_permission,
    types::{
        CodCollection, CourierReconciliation, DeliveryAttempt, DeliveryStatus, DeliveryZone,
        FulfillmentMode, OrderStatus, OrderTimelineEntry, PaymentStatus, Permission, Product,
        StaffRole, SyncState, TimelineDimension, WebOrder, WebOrderLine,
    },
};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::{
    auth::AuthenticatedActor,
    context::{
        append_audit_event, append_outbox_event, domain_error_response, has_any_store_permission,
        json_error, resolve_store_scope, unix_seconds_now,
    },
    AppState,
};

#[derive(Deserialize)]
pub struct UpsertZoneRequest {
    pub zone_id: Option<Uuid>,
    pub wilaya: String,
    #[serde(default)]
    pub commune: String,
    pub fee_minor: i64,
    pub free_threshold_minor: Option<i64>,
    #[serde(default)]
    pub min_order_minor: i64,
    #[serde(default)]
    pub estimated_delay_label: String,
    pub is_active: Option<bool>,
}

#[derive(Deserialize)]
pub struct CreateOrderItemInput {
    pub product_id: Uuid,
    pub quantity: f64,
}

#[derive(Deserialize)]
pub struct CreateOrderRequest {
    pub idempotency_key: String,
    pub customer_name: String,
    pub customer_phone: String,
    #[serde(default)]
    pub wilaya: String,
    #[serde(default)]
    pub commune: String,
    #[serde(default)]
    pub address_line: String,
    pub landmark: Option<String>,
    #[serde(default)]
    pub fulfillment_mode: Option<String>,
    pub items: Vec<CreateOrderItemInput>,
}

#[derive(Deserialize)]
pub struct OrderTransitionRequest {
    pub next_status: String,
    pub note: Option<String>,
}

#[derive(Deserialize)]
pub struct DeliveryTransitionRequest {
    pub next_status: String,
    pub assigned_courier_uid: Option<String>,
    pub assigned_courier_name: Option<String>,
    pub note: Option<String>,
}

#[derive(Deserialize)]
pub struct RecordCodRequest {
    pub idempotency_key: String,
    pub amount_minor: i64,
    pub recipient_name: String,
    pub otp_input: String,
    pub signature_data_url: String,
    pub is_online: Option<bool>,
}

#[derive(Deserialize)]
pub struct ReconcileCodRequest {
    pub courier_uid: String,
    pub courier_name: Option<String>,
    pub handed_over_minor: i64,
    pub justification: Option<String>,
}

#[derive(Deserialize)]
pub struct DeliveryAttemptRequest {
    pub outcome: Option<String>,
    pub reason: String,
    pub note: Option<String>,
}

fn ensure_courier_order_scope(
    role: StaffRole,
    assigned_courier_uid: Option<&str>,
    actor_uid: &str,
) -> Result<(), Response> {
    if role == StaffRole::Courier && assigned_courier_uid != Some(actor_uid) {
        return Err(json_error(
            StatusCode::FORBIDDEN,
            "ERR_COURIER_SCOPE",
            "Cette commande ne vous est pas affectée.",
        ));
    }
    Ok(())
}

fn normalize_delivery_attempt_request(
    outcome: Option<&str>,
    reason: &str,
) -> Result<(&'static str, String), (&'static str, &'static str)> {
    let trimmed_reason = reason.trim();
    if trimmed_reason.is_empty() {
        return Err((
            "ERR_VALIDATION",
            "Le motif de l'échec de livraison est obligatoire.",
        ));
    }
    let normalized_outcome = match outcome.map(str::trim).filter(|s| !s.is_empty()) {
        None | Some("failed") => "failed",
        Some("attempt_failed") => "attempt_failed",
        Some(_) => {
            return Err((
                "ERR_VALIDATION",
                "Statut de tentative invalide (valeurs acceptées : failed, attempt_failed).",
            ));
        }
    };
    Ok((normalized_outcome, trimmed_reason.to_string()))
}

async fn load_zones_for_store(
    executor: impl sqlx::Executor<'_, Database = sqlx::Postgres>,
    organization_id: Uuid,
    store_id: Uuid,
) -> Result<Vec<DeliveryZone>, sqlx::Error> {
    let rows = sqlx::query_as::<_, (Uuid, String, String, i64, Option<i64>, i64, String, bool)>(
        "SELECT id, wilaya, commune, fee_minor, free_threshold_minor, min_order_minor,
                estimated_delay_label, is_active
         FROM pos_local_delivery_zones
         WHERE organization_id = $1 AND store_id = $2
         ORDER BY wilaya ASC, commune ASC",
    )
    .bind(organization_id)
    .bind(store_id)
    .fetch_all(executor)
    .await?;

    Ok(rows
        .into_iter()
        .map(|r| DeliveryZone {
            id: r.0.to_string(),
            organization_id: organization_id.to_string(),
            store_id: store_id.to_string(),
            wilaya: r.1,
            commune: r.2,
            fee_minor: r.3,
            free_threshold_minor: r.4,
            min_order_minor: r.5,
            estimated_delay_label: r.6,
            is_active: r.7,
        })
        .collect())
}

#[derive(sqlx::FromRow)]
struct WebOrderRow {
    id: Uuid,
    order_number: String,
    tracking_token: String,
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
    timeline: serde_json::Value,
    attempts: serde_json::Value,
    idempotency_key: String,
    created_at: String,
    updated_at: String,
}

pub(crate) async fn load_order_by_id_tx(
    conn: &mut sqlx::PgConnection,
    organization_id: Uuid,
    store_id: Uuid,
    order_id: Uuid,
) -> Result<Option<WebOrder>, sqlx::Error> {
    let row = sqlx::query_as::<_, WebOrderRow>(
        "SELECT id, order_number, tracking_token, customer_uid, customer_name, customer_phone,
                wilaya, commune, address_line, landmark, fulfillment_mode, payment_method,
                order_status, delivery_status, payment_status,
                assigned_courier_uid, assigned_courier_name,
                subtotal_minor, discount_minor, delivery_fee_minor, total_minor, cod_collected_minor,
                currency, delivery_otp, timeline, attempts, idempotency_key,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created_at,
                to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS updated_at
         FROM pos_local_web_orders
         WHERE organization_id = $1 AND store_id = $2 AND id = $3",
    )
    .bind(organization_id)
    .bind(store_id)
    .bind(order_id)
    .fetch_optional(&mut *conn)
    .await?;

    let Some(r) = row else {
        return Ok(None);
    };

    let line_rows = sqlx::query_as::<_, (Uuid, Uuid, String, String, i64, f64, i64)>(
        "SELECT id, product_id, snapshot_name, snapshot_sku, unit_price_minor, quantity, line_total_minor
         FROM pos_local_web_order_lines
         WHERE organization_id = $1 AND order_id = $2
         ORDER BY id ASC",
    )
    .bind(organization_id)
    .bind(order_id)
    .fetch_all(&mut *conn)
    .await?;

    let lines = line_rows
        .into_iter()
        .map(|l| WebOrderLine {
            id: l.0.to_string(),
            product_id: l.1.to_string(),
            snapshot_name: l.2,
            snapshot_sku: l.3,
            unit_price_minor: l.4,
            quantity: l.5,
            line_total_minor: l.6,
        })
        .collect();

    let timeline: Vec<OrderTimelineEntry> = serde_json::from_value(r.timeline).unwrap_or_default();
    let attempts: Vec<DeliveryAttempt> = serde_json::from_value(r.attempts).unwrap_or_default();

    Ok(Some(WebOrder {
        id: r.id.to_string(),
        order_number: r.order_number,
        tracking_token: r.tracking_token,
        organization_id: organization_id.to_string(),
        store_id: store_id.to_string(),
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
        lines,
        timeline,
        attempts,
        delivery_otp: r.delivery_otp,
        idempotency_key: r.idempotency_key,
        created_at: r.created_at,
        updated_at: r.updated_at,
        sync_state: SyncState::PendingServer,
    }))
}

async fn load_order_by_id(
    pool: &sqlx::PgPool,
    organization_id: Uuid,
    store_id: Uuid,
    order_id: Uuid,
) -> Result<Option<WebOrder>, sqlx::Error> {
    let mut conn = pool.acquire().await?;
    load_order_by_id_tx(&mut conn, organization_id, store_id, order_id).await
}

pub async fn list_delivery_zones(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[
            Permission::OrdersView,
            Permission::DeliveriesView,
            Permission::DeliveriesManageZones,
        ],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    match load_zones_for_store(&state.pool, scope.organization_id, scope.store_id).await {
        Ok(zones) => (StatusCode::OK, Json(zones)).into_response(),
        Err(error) => json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            &format!("Zones de livraison indisponibles : {error}"),
        ),
    }
}

pub async fn upsert_delivery_zone_handler(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
    Json(input): Json<UpsertZoneRequest>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::DeliveriesManageZones],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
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

    let existing_zones = load_zones_for_store(&mut *tx, scope.organization_id, scope.store_id)
        .await
        .unwrap_or_default();

    let now_secs = unix_seconds_now();
    let res = match upsert_delivery_zone(UpsertDeliveryZoneInput {
        zone_id: input.zone_id.map(|z| z.to_string()),
        organization_id: scope.organization_id.to_string(),
        store_id: scope.store_id.to_string(),
        wilaya: input.wilaya,
        commune: input.commune,
        fee_minor: input.fee_minor,
        free_threshold_minor: input.free_threshold_minor,
        min_order_minor: input.min_order_minor,
        estimated_delay_label: input.estimated_delay_label,
        is_active: input.is_active.unwrap_or(true),
        existing_zones,
        actor: scope.member.clone(),
        now_iso: format!("unix:{now_secs}"),
        now_ms: now_secs * 1000,
    }) {
        Ok(res) => res,
        Err(domain_err) => return domain_error_response(domain_err),
    };

    let zone_uuid = input.zone_id.unwrap_or_else(Uuid::new_v4);
    if let Err(error) = sqlx::query(
        "INSERT INTO pos_local_delivery_zones (
            id, organization_id, store_id, wilaya, commune, fee_minor,
            free_threshold_minor, min_order_minor, estimated_delay_label, is_active
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (id) DO UPDATE SET
            wilaya = EXCLUDED.wilaya,
            commune = EXCLUDED.commune,
            fee_minor = EXCLUDED.fee_minor,
            free_threshold_minor = EXCLUDED.free_threshold_minor,
            min_order_minor = EXCLUDED.min_order_minor,
            estimated_delay_label = EXCLUDED.estimated_delay_label,
            is_active = EXCLUDED.is_active",
    )
    .bind(zone_uuid)
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(&res.zone.wilaya)
    .bind(&res.zone.commune)
    .bind(res.zone.fee_minor)
    .bind(res.zone.free_threshold_minor)
    .bind(res.zone.min_order_minor)
    .bind(&res.zone.estimated_delay_label)
    .bind(res.zone.is_active)
    .execute(&mut *tx)
    .await
    {
        return json_error(
            StatusCode::BAD_REQUEST,
            "zone_persist_failed",
            &format!("Enregistrement zone impossible : {error}"),
        );
    }

    let _ = append_audit_event(
        &mut tx,
        scope.organization_id,
        &actor.user_id.to_string(),
        &res.audit_log.action,
        "delivery_zone",
        Some(zone_uuid),
        serde_json::json!({ "wilaya": res.zone.wilaya, "fee_minor": res.zone.fee_minor }),
    )
    .await;

    if let Err(error) = tx.commit().await {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "zone_commit_failed",
            &format!("Validation zone impossible : {error}"),
        );
    }

    let mut zone_out = res.zone;
    zone_out.id = zone_uuid.to_string();
    (StatusCode::OK, Json(zone_out)).into_response()
}

pub async fn list_orders(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::OrdersView, Permission::DeliveriesView],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    let can_view_orders = has_permission(Some(&scope.member), Permission::OrdersView);
    let actor_uid = actor.user_id.to_string();

    let ids = sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM pos_local_web_orders
         WHERE organization_id = $1
           AND store_id = $2
           AND ($3 OR assigned_courier_uid = $4)
         ORDER BY created_at DESC
         LIMIT 50",
    )
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(can_view_orders)
    .bind(&actor_uid)
    .fetch_all(&state.pool)
    .await;

    let Ok(order_ids) = ids else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            "Commandes locales indisponibles.",
        );
    };

    let mut orders = Vec::with_capacity(order_ids.len());
    for oid in order_ids {
        match load_order_by_id(&state.pool, scope.organization_id, scope.store_id, oid).await {
            Ok(Some(ord)) => orders.push(ord),
            Ok(None) => {}
            Err(error) => {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "database_unavailable",
                    &format!("Lecture commande locale impossible : {error}"),
                );
            }
        }
    }
    (StatusCode::OK, Json(orders)).into_response()
}

pub async fn get_order(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path((raw_store_id, raw_order_id)): Path<(String, String)>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::OrdersView, Permission::DeliveriesView],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    let Ok(order_id) = Uuid::from_str(&raw_order_id) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_order_id",
            "Identifiant commande invalide.",
        );
    };

    let order = match load_order_by_id(&state.pool, scope.organization_id, scope.store_id, order_id)
        .await
    {
        Ok(Some(ord)) => ord,
        Ok(None) => {
            return json_error(
                StatusCode::NOT_FOUND,
                "ERR_NOT_FOUND",
                "Commande introuvable.",
            );
        }
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Commande indisponible : {error}"),
            );
        }
    };

    let can_view_orders = has_any_store_permission(
        &actor,
        scope.organization_id,
        scope.store_id,
        &[Permission::OrdersView],
    );
    let actor_uid = actor.user_id.to_string();
    if !can_view_orders && order.assigned_courier_uid.as_deref() != Some(actor_uid.as_str()) {
        return json_error(
            StatusCode::FORBIDDEN,
            "ERR_COURIER_SCOPE",
            "Cette commande ne vous est pas affectée.",
        );
    }

    (StatusCode::OK, Json(order)).into_response()
}

pub async fn create_order(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
    Json(input): Json<CreateOrderRequest>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::OrdersView, Permission::SalesCreate],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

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

    if let Err(error) = sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 4))")
        .bind(format!("{}:{}", scope.organization_id, idempotency_key))
        .execute(&mut *tx)
        .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            &format!("Verrou commande indisponible : {error}"),
        );
    }

    match sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM pos_local_web_orders WHERE organization_id = $1 AND idempotency_key = $2",
    )
    .bind(scope.organization_id)
    .bind(&idempotency_key)
    .fetch_optional(&mut *tx)
    .await
    {
        Ok(Some(existing_id)) => {
            return match load_order_by_id_tx(
                &mut tx,
                scope.organization_id,
                scope.store_id,
                existing_id,
            )
            .await
            {
                Ok(Some(existing)) => (
                    StatusCode::OK,
                    Json(serde_json::json!({
                        "replayed": true,
                        "order": existing,
                    })),
                )
                    .into_response(),
                _ => json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "existing_order_unavailable",
                    "La commande existante n'a pas pu être rechargée.",
                ),
            };
        }
        Ok(None) => {}
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Vérification idempotence commande impossible : {error}"),
            );
        }
    }

    let zones = match load_zones_for_store(&mut *tx, scope.organization_id, scope.store_id).await {
        Ok(zones) => zones,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Zones de livraison indisponibles : {error}"),
            );
        }
    };

    let mut domain_items = Vec::with_capacity(input.items.len());
    for item in &input.items {
        let row = sqlx::query_as::<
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
                i64,
            ),
        >(
            "SELECT id, sku, barcode, name, name_ar, category, description, unit,
                    unit_price_minor, cost_price_minor, tax_bps, allow_offline_sale,
                    is_public, version
             FROM pos_local_products
             WHERE organization_id = $1 AND id = $2 AND is_active = TRUE",
        )
        .bind(scope.organization_id)
        .bind(item.product_id)
        .fetch_optional(&mut *tx)
        .await
        .ok()
        .flatten();

        let Some(p) = row else {
            return json_error(
                StatusCode::NOT_FOUND,
                "ERR_PRODUCT_NOT_FOUND",
                &format!("Article introuvable ou inactif ({}).", item.product_id),
            );
        };

        domain_items.push(PlaceWebOrderItem {
            product: Product {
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
                version: p.13,
            },
            quantity: item.quantity,
        });
    }

    let order_id = Uuid::new_v4();
    let now_secs = unix_seconds_now();
    let short_suffix: String = order_id.to_string().chars().take(6).collect();
    let order_number = format!("CMD-{}-{}", now_secs, short_suffix.to_ascii_uppercase());
    let fulfillment_mode = match input.fulfillment_mode.as_deref() {
        Some("click_and_collect") => FulfillmentMode::ClickAndCollect,
        _ => FulfillmentMode::HomeDelivery,
    };

    let placed = match place_web_order(PlaceWebOrderInput {
        order_id: order_id.to_string(),
        order_number,
        organization_id: scope.organization_id.to_string(),
        store_id: scope.store_id.to_string(),
        customer_uid: Some(actor.user_id.to_string()),
        customer_name: input.customer_name,
        customer_phone: input.customer_phone,
        wilaya: input.wilaya,
        commune: input.commune,
        address_line: input.address_line,
        landmark: input.landmark,
        fulfillment_mode,
        items: domain_items,
        zones,
        idempotency_key,
        now_iso: format!("unix:{now_secs}"),
    }) {
        Ok(res) => res,
        Err(domain_err) => return domain_error_response(domain_err),
    };

    let timeline_json = serde_json::to_value(&placed.order.timeline).unwrap_or_default();
    let attempts_json = serde_json::to_value(&placed.order.attempts).unwrap_or_default();

    if let Err(error) = sqlx::query(
        "INSERT INTO pos_local_web_orders (
            id, order_number, tracking_token, organization_id, store_id, customer_uid,
            customer_name, customer_phone, wilaya, commune, address_line, landmark,
            fulfillment_mode, payment_method, order_status, delivery_status, payment_status,
            subtotal_minor, discount_minor, delivery_fee_minor, total_minor, currency,
            delivery_otp, timeline, attempts, idempotency_key
         ) VALUES (
            $1, $2, $3, $4, $5, $6,
            $7, $8, $9, $10, $11, $12,
            $13, $14, $15, $16, $17,
            $18, $19, $20, $21, 'DZD',
            $22, $23, $24, $25
         )",
    )
    .bind(order_id)
    .bind(&placed.order.order_number)
    .bind(&placed.order.tracking_token)
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(&placed.order.customer_uid)
    .bind(&placed.order.customer_name)
    .bind(&placed.order.customer_phone)
    .bind(&placed.order.wilaya)
    .bind(&placed.order.commune)
    .bind(&placed.order.address_line)
    .bind(&placed.order.landmark)
    .bind(placed.order.fulfillment_mode.as_str())
    .bind(&placed.order.payment_method)
    .bind(placed.order.order_status.as_str())
    .bind(placed.order.delivery_status.as_str())
    .bind(placed.order.payment_status.as_str())
    .bind(placed.order.subtotal_minor)
    .bind(placed.order.discount_minor)
    .bind(placed.order.delivery_fee_minor)
    .bind(placed.order.total_minor)
    .bind(&placed.order.delivery_otp)
    .bind(timeline_json)
    .bind(attempts_json)
    .bind(&placed.order.idempotency_key)
    .execute(&mut *tx)
    .await
    {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "order_persist_failed",
            &format!("Création commande impossible : {error}"),
        );
    }

    for line in &placed.order.lines {
        let Ok(pid) = Uuid::from_str(&line.product_id) else {
            return json_error(
                StatusCode::BAD_REQUEST,
                "invalid_product_id",
                "Identifiant article invalide dans la commande.",
            );
        };
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_web_order_lines (
                id, organization_id, order_id, product_id, snapshot_name, snapshot_sku,
                unit_price_minor, quantity, line_total_minor
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
        )
        .bind(Uuid::new_v4())
        .bind(scope.organization_id)
        .bind(order_id)
        .bind(pid)
        .bind(&line.snapshot_name)
        .bind(&line.snapshot_sku)
        .bind(line.unit_price_minor)
        .bind(line.quantity)
        .bind(line.line_total_minor)
        .execute(&mut *tx)
        .await
        {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "order_line_persist_failed",
                &format!("Enregistrement ligne commande impossible : {error}"),
            );
        }
    }

    if let Err(error) = append_audit_event(
        &mut tx,
        scope.organization_id,
        &actor.user_id.to_string(),
        "web_order.placed",
        "web_order",
        Some(order_id),
        serde_json::json!({
            "order_number": placed.order.order_number,
            "total_minor": placed.order.total_minor,
        }),
    )
    .await
    {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "order_audit_failed",
            &format!("Journalisation commande impossible : {error}"),
        );
    }

    if let Err(error) = append_outbox_event(
        &mut tx,
        scope.organization_id,
        "web_order",
        order_id,
        "web_order.placed",
        serde_json::to_value(&placed.order).unwrap_or_default(),
    )
    .await
    {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "order_outbox_failed",
            &format!("File d'attente synchro indisponible : {error}"),
        );
    }

    if let Err(error) = tx.commit().await {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "order_commit_failed",
            &format!("Validation commande impossible : {error}"),
        );
    }

    let loaded = load_order_by_id(&state.pool, scope.organization_id, scope.store_id, order_id)
        .await
        .ok()
        .flatten()
        .unwrap_or(placed.order);

    (
        StatusCode::CREATED,
        Json(serde_json::json!({
            "replayed": false,
            "order": loaded,
        })),
    )
        .into_response()
}

pub async fn transition_order_handler(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path((raw_store_id, raw_order_id)): Path<(String, String)>,
    Json(input): Json<OrderTransitionRequest>,
) -> Response {
    let Some(next_status) = OrderStatus::from_str(input.next_status.trim()) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_order_status",
            "Statut de commande invalide.",
        );
    };

    let required_perm = match next_status {
        OrderStatus::Accepted => Permission::OrdersAccept,
        OrderStatus::Rejected => Permission::OrdersReject,
        OrderStatus::Preparing | OrderStatus::ReadyForDispatch | OrderStatus::Completed => {
            Permission::OrdersPrepare
        }
        OrderStatus::Cancelled => Permission::OrdersCancel,
        _ => Permission::OrdersView,
    };

    let scope =
        match resolve_store_scope(&state.pool, &actor, &raw_store_id, &[required_perm]).await {
            Ok(scope) => scope,
            Err(resp) => return resp,
        };
    let Ok(order_id) = Uuid::from_str(&raw_order_id) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_order_id",
            "Identifiant commande invalide.",
        );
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

    match sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM pos_local_web_orders
         WHERE organization_id = $1 AND store_id = $2 AND id = $3
         FOR UPDATE",
    )
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(order_id)
    .fetch_optional(&mut *tx)
    .await
    {
        Ok(Some(_)) => {}
        Ok(None) => {
            return json_error(
                StatusCode::NOT_FOUND,
                "ERR_NOT_FOUND",
                "Commande introuvable.",
            );
        }
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Verrouillage commande impossible : {error}"),
            );
        }
    }

    let order = match load_order_by_id_tx(&mut tx, scope.organization_id, scope.store_id, order_id)
        .await
    {
        Ok(Some(ord)) => ord,
        Ok(None) => {
            return json_error(
                StatusCode::NOT_FOUND,
                "ERR_NOT_FOUND",
                "Commande introuvable.",
            );
        }
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Chargement commande impossible : {error}"),
            );
        }
    };

    let prev_status = order.order_status;
    let now_secs = unix_seconds_now();
    let updated = match transition_order_status(
        &order,
        next_status,
        &scope.member,
        &format!("unix:{now_secs}"),
        input.note.clone(),
    ) {
        Ok(ord) => ord,
        Err(domain_err) => return domain_error_response(domain_err),
    };

    // Aggregate quantities per sorted product_id for deadlock-free reservation/release.
    let mut qty_by_product: BTreeMap<Uuid, f64> = BTreeMap::new();
    for line in &order.lines {
        if let Ok(pid) = Uuid::from_str(&line.product_id) {
            *qty_by_product.entry(pid).or_insert(0.0) += line.quantity;
        }
    }

    let should_reserve = next_status == OrderStatus::Accepted;
    let was_reserved = matches!(
        prev_status,
        OrderStatus::Accepted | OrderStatus::Preparing | OrderStatus::ReadyForDispatch
    );
    let should_release =
        was_reserved && matches!(next_status, OrderStatus::Cancelled | OrderStatus::Rejected);

    if should_reserve || should_release {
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
                "Un inventaire est en cours sur cet entrepôt ; clôturez l'inventaire d'abord.",
            );
        }

        for (pid, qty) in &qty_by_product {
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
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "stock_balance_init_failed",
                    &format!("Initialisation stock impossible : {error}"),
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
                Ok(row) => row,
                Err(error) => {
                    return json_error(
                        StatusCode::SERVICE_UNAVAILABLE,
                        "database_unavailable",
                        &format!("Lecture solde stock impossible : {error}"),
                    );
                }
            };

            let available = ((on_hand - reserved) * 1000.0).round() / 1000.0;
            if should_reserve && available + 0.0001 < *qty {
                return json_error(
                    StatusCode::CONFLICT,
                    "ERR_INSUFFICIENT_STOCK",
                    &format!(
                        "Stock insuffisant pour réserver la commande (disponible : {available})."
                    ),
                );
            }

            let (delta, reason, mov_key) = if should_reserve {
                (
                    -*qty,
                    "web_reservation",
                    format!("ord-res-{order_id}-{pid}"),
                )
            } else {
                (*qty, "web_release", format!("ord-rel-{order_id}-{pid}"))
            };

            let insert_res = match sqlx::query(
                "INSERT INTO pos_local_stock_movements (
                    id, organization_id, warehouse_id, product_id, delta, reason,
                    reference_type, reference_id, actor_user_id, actor_uid, idempotency_key
                 ) VALUES ($1, $2, $3, $4, $5, $6, 'web_order', $7, $8, $9, $10)
                 ON CONFLICT (organization_id, idempotency_key) DO NOTHING",
            )
            .bind(Uuid::new_v4())
            .bind(scope.organization_id)
            .bind(scope.default_warehouse_id)
            .bind(*pid)
            .bind(delta)
            .bind(reason)
            .bind(&order.order_number)
            .bind(actor.user_id)
            .bind(actor.user_id.to_string())
            .bind(&mov_key)
            .execute(&mut *tx)
            .await
            {
                Ok(res) => res,
                Err(error) => {
                    return json_error(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "stock_movement_persist_failed",
                        &format!("Mouvement stock commande impossible : {error}"),
                    );
                }
            };

            if insert_res.rows_affected() > 0 {
                if let Err(error) = sqlx::query(
                    "UPDATE pos_local_stock_balances
                     SET quantity_on_hand = quantity_on_hand + $4, updated_at = now()
                     WHERE organization_id = $1 AND warehouse_id = $2 AND product_id = $3",
                )
                .bind(scope.organization_id)
                .bind(scope.default_warehouse_id)
                .bind(*pid)
                .bind(delta)
                .execute(&mut *tx)
                .await
                {
                    return json_error(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "stock_balance_update_failed",
                        &format!("Mise à jour solde stock impossible : {error}"),
                    );
                }
            }
        }
    }

    let next_payment_status =
        if matches!(next_status, OrderStatus::Cancelled | OrderStatus::Rejected)
            && order.payment_status == PaymentStatus::PendingCollection
        {
            "cancelled"
        } else {
            order.payment_status.as_str()
        };

    let timeline_json = serde_json::to_value(&updated.timeline).unwrap_or_default();
    if let Err(error) = sqlx::query(
        "UPDATE pos_local_web_orders
         SET order_status = $3,
             payment_status = $4,
             timeline = $5,
             updated_at = now()
         WHERE organization_id = $1 AND id = $2",
    )
    .bind(scope.organization_id)
    .bind(order_id)
    .bind(updated.order_status.as_str())
    .bind(next_payment_status)
    .bind(timeline_json)
    .execute(&mut *tx)
    .await
    {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "order_update_failed",
            &format!("Mise à jour statut commande impossible : {error}"),
        );
    }

    if let Err(error) = append_audit_event(
        &mut tx,
        scope.organization_id,
        &actor.user_id.to_string(),
        "web_order.transitioned",
        "web_order",
        Some(order_id),
        serde_json::json!({
            "order_number": order.order_number,
            "from": prev_status.as_str(),
            "to": updated.order_status.as_str(),
        }),
    )
    .await
    {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "order_audit_failed",
            &format!("Journalisation commande impossible : {error}"),
        );
    }

    if let Err(error) = append_outbox_event(
        &mut tx,
        scope.organization_id,
        "web_order",
        order_id,
        "web_order.updated",
        serde_json::to_value(&updated).unwrap_or_default(),
    )
    .await
    {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "order_outbox_failed",
            &format!("File d'attente synchro indisponible : {error}"),
        );
    }

    if let Err(error) = tx.commit().await {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "order_commit_failed",
            &format!("Validation transition impossible : {error}"),
        );
    }

    let reloaded = load_order_by_id(&state.pool, scope.organization_id, scope.store_id, order_id)
        .await
        .ok()
        .flatten()
        .unwrap_or(updated);

    (StatusCode::OK, Json(reloaded)).into_response()
}

pub async fn transition_delivery_handler(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path((raw_store_id, raw_order_id)): Path<(String, String)>,
    Json(input): Json<DeliveryTransitionRequest>,
) -> Response {
    let Some(next_status) = DeliveryStatus::from_str(input.next_status.trim()) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_delivery_status",
            "Statut de livraison invalide.",
        );
    };

    let required_perm = if next_status == DeliveryStatus::Assigned {
        Permission::DeliveriesAssign
    } else {
        Permission::DeliveriesUpdateStatus
    };
    let scope =
        match resolve_store_scope(&state.pool, &actor, &raw_store_id, &[required_perm]).await {
            Ok(scope) => scope,
            Err(resp) => return resp,
        };
    let Ok(order_id) = Uuid::from_str(&raw_order_id) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_order_id",
            "Identifiant commande invalide.",
        );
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

    match sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM pos_local_web_orders
         WHERE organization_id = $1 AND store_id = $2 AND id = $3
         FOR UPDATE",
    )
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(order_id)
    .fetch_optional(&mut *tx)
    .await
    {
        Ok(Some(_)) => {}
        Ok(None) => {
            return json_error(
                StatusCode::NOT_FOUND,
                "ERR_NOT_FOUND",
                "Commande introuvable.",
            );
        }
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Verrouillage livraison impossible : {error}"),
            );
        }
    }

    let mut order =
        match load_order_by_id_tx(&mut tx, scope.organization_id, scope.store_id, order_id).await {
            Ok(Some(ord)) => ord,
            Ok(None) => {
                return json_error(
                    StatusCode::NOT_FOUND,
                    "ERR_NOT_FOUND",
                    "Commande introuvable.",
                );
            }
            Err(error) => {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "database_unavailable",
                    &format!("Chargement commande impossible : {error}"),
                );
            }
        };

    let prev_delivery_status = order.delivery_status;
    let actor_uid = actor.user_id.to_string();
    if let Err(resp) = ensure_courier_order_scope(
        scope.role,
        order.assigned_courier_uid.as_deref(),
        &actor_uid,
    ) {
        return resp;
    }

    if next_status == DeliveryStatus::Assigned {
        let uid = input
            .assigned_courier_uid
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .unwrap_or_else(|| actor.user_id.to_string());
        let name = input
            .assigned_courier_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .unwrap_or_else(|| actor.display_name.clone());
        order.assigned_courier_uid = Some(uid);
        order.assigned_courier_name = Some(name);
    }

    let now_secs = unix_seconds_now();
    let updated = match transition_delivery_status(
        &order,
        next_status,
        &scope.member,
        &format!("unix:{now_secs}"),
        input.note.clone(),
    ) {
        Ok(ord) => ord,
        Err(domain_err) => return domain_error_response(domain_err),
    };

    // Restock reserved items if failed delivery returned back to store.
    if next_status == DeliveryStatus::ReturnedToStore
        && prev_delivery_status != DeliveryStatus::ReturnedToStore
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
                "Un inventaire est en cours sur cet entrepôt ; clôturez l'inventaire d'abord.",
            );
        }

        let mut qty_by_product: BTreeMap<Uuid, f64> = BTreeMap::new();
        for line in &updated.lines {
            if let Ok(pid) = Uuid::from_str(&line.product_id) {
                *qty_by_product.entry(pid).or_insert(0.0) += line.quantity;
            }
        }
        for (pid, qty) in qty_by_product {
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
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "stock_balance_init_failed",
                    &format!("Initialisation solde retour impossible : {error}"),
                );
            }

            let mov_res = match sqlx::query(
                "INSERT INTO pos_local_stock_movements (
                    id, organization_id, warehouse_id, product_id, delta, reason,
                    reference_type, reference_id, actor_user_id, actor_uid, idempotency_key
                 ) VALUES ($1, $2, $3, $4, $5, 'web_release', 'web_order', $6, $7, $8, $9)
                 ON CONFLICT (organization_id, idempotency_key) DO NOTHING",
            )
            .bind(Uuid::new_v4())
            .bind(scope.organization_id)
            .bind(scope.default_warehouse_id)
            .bind(pid)
            .bind(qty)
            .bind(&updated.order_number)
            .bind(actor.user_id)
            .bind(actor.user_id.to_string())
            .bind(format!("ord-rts-{order_id}-{pid}"))
            .execute(&mut *tx)
            .await
            {
                Ok(res) => res,
                Err(error) => {
                    return json_error(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "stock_movement_persist_failed",
                        &format!("Mouvement remise en stock livraison impossible : {error}"),
                    );
                }
            };

            if mov_res.rows_affected() > 0 {
                if let Err(error) = sqlx::query(
                    "UPDATE pos_local_stock_balances
                     SET quantity_on_hand = quantity_on_hand + $4, updated_at = now()
                     WHERE organization_id = $1 AND warehouse_id = $2 AND product_id = $3",
                )
                .bind(scope.organization_id)
                .bind(scope.default_warehouse_id)
                .bind(pid)
                .bind(qty)
                .execute(&mut *tx)
                .await
                {
                    return json_error(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "stock_balance_update_failed",
                        &format!("Mise à jour solde remise en stock impossible : {error}"),
                    );
                }
            }
        }
    }

    let timeline_json = serde_json::to_value(&updated.timeline).unwrap_or_default();
    if let Err(error) = sqlx::query(
        "UPDATE pos_local_web_orders
         SET delivery_status = $3,
             assigned_courier_uid = $4,
             assigned_courier_name = $5,
             timeline = $6,
             updated_at = now()
         WHERE organization_id = $1 AND id = $2",
    )
    .bind(scope.organization_id)
    .bind(order_id)
    .bind(updated.delivery_status.as_str())
    .bind(&updated.assigned_courier_uid)
    .bind(&updated.assigned_courier_name)
    .bind(timeline_json)
    .execute(&mut *tx)
    .await
    {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "delivery_update_failed",
            &format!("Mise à jour livraison impossible : {error}"),
        );
    }

    if let Err(error) = append_audit_event(
        &mut tx,
        scope.organization_id,
        &actor.user_id.to_string(),
        "delivery.transitioned",
        "web_order",
        Some(order_id),
        serde_json::json!({
            "order_number": updated.order_number,
            "from": prev_delivery_status.as_str(),
            "to": updated.delivery_status.as_str(),
            "assigned_courier_uid": updated.assigned_courier_uid,
        }),
    )
    .await
    {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "delivery_audit_failed",
            &format!("Journalisation livraison impossible : {error}"),
        );
    }

    if let Err(error) = append_outbox_event(
        &mut tx,
        scope.organization_id,
        "delivery",
        order_id,
        "delivery.updated",
        serde_json::to_value(&updated).unwrap_or_default(),
    )
    .await
    {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "delivery_outbox_failed",
            &format!("File d'attente synchro indisponible : {error}"),
        );
    }

    if let Err(error) = tx.commit().await {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "delivery_commit_failed",
            &format!("Validation livraison impossible : {error}"),
        );
    }

    let reloaded = load_order_by_id(&state.pool, scope.organization_id, scope.store_id, order_id)
        .await
        .ok()
        .flatten()
        .unwrap_or(updated);

    (StatusCode::OK, Json(reloaded)).into_response()
}

pub async fn record_delivery_attempt_handler(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path((raw_store_id, raw_order_id)): Path<(String, String)>,
    Json(input): Json<DeliveryAttemptRequest>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[
            Permission::DeliveriesRecordAttempt,
            Permission::DeliveriesAssign,
            Permission::DeliveriesUpdateStatus,
        ],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    let Ok(order_id) = Uuid::from_str(&raw_order_id) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_order_id",
            "Identifiant commande invalide.",
        );
    };

    let (outcome, reason) =
        match normalize_delivery_attempt_request(input.outcome.as_deref(), &input.reason) {
            Ok(parsed) => parsed,
            Err((code, msg)) => return json_error(StatusCode::UNPROCESSABLE_ENTITY, code, msg),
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

    match sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM pos_local_web_orders
         WHERE organization_id = $1 AND store_id = $2 AND id = $3
         FOR UPDATE",
    )
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(order_id)
    .fetch_optional(&mut *tx)
    .await
    {
        Ok(Some(_)) => {}
        Ok(None) => {
            return json_error(
                StatusCode::NOT_FOUND,
                "ERR_NOT_FOUND",
                "Commande introuvable.",
            );
        }
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Verrouillage livraison impossible : {error}"),
            );
        }
    }

    let order =
        match load_order_by_id_tx(&mut tx, scope.organization_id, scope.store_id, order_id).await {
            Ok(Some(ord)) => ord,
            Ok(None) => {
                return json_error(
                    StatusCode::NOT_FOUND,
                    "ERR_NOT_FOUND",
                    "Commande introuvable.",
                );
            }
            Err(error) => {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "database_unavailable",
                    &format!("Chargement commande impossible : {error}"),
                );
            }
        };

    let actor_uid = actor.user_id.to_string();
    if let Err(resp) = ensure_courier_order_scope(
        scope.role,
        order.assigned_courier_uid.as_deref(),
        &actor_uid,
    ) {
        return resp;
    }

    let now_iso = format!("unix:{}", unix_seconds_now());
    let note_value = input
        .note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .or_else(|| Some(reason.clone()));

    let mut updated = match order.delivery_status {
        DeliveryStatus::OutForDelivery => match transition_delivery_status(
            &order,
            DeliveryStatus::DeliveryFailed,
            &scope.member,
            &now_iso,
            note_value.clone(),
        ) {
            Ok(ord) => ord,
            Err(domain_err) => return domain_error_response(domain_err),
        },
        DeliveryStatus::DeliveryFailed => {
            let mut next = order.clone();
            next.updated_at = now_iso.clone();
            next.timeline.push(OrderTimelineEntry {
                id: format!("tl-{}-{}", order.id, order.timeline.len() + 1),
                timestamp: now_iso.clone(),
                actor_uid: actor_uid.clone(),
                actor_name: actor.display_name.clone(),
                dimension: TimelineDimension::Delivery,
                from_state: DeliveryStatus::DeliveryFailed.as_str().to_string(),
                to_state: DeliveryStatus::DeliveryFailed.as_str().to_string(),
                note: note_value.clone(),
            });
            next
        }
        _ => {
            return json_error(
                StatusCode::UNPROCESSABLE_ENTITY,
                "ERR_INVALID_DELIVERY_TRANSITION",
                "Une tentative de livraison ne peut être enregistrée que lorsque la livraison est en cours ou déjà en échec.",
            );
        }
    };

    updated.attempts.push(DeliveryAttempt {
        id: format!("att-{}", Uuid::new_v4()),
        timestamp: now_iso,
        courier_uid: actor_uid.clone(),
        outcome: outcome.to_string(),
        reason: Some(reason.clone()),
        recipient_name: None,
        otp_verified: None,
        signature_data_url: None,
    });

    let timeline_json = serde_json::to_value(&updated.timeline).unwrap_or_default();
    let attempts_json = serde_json::to_value(&updated.attempts).unwrap_or_default();
    if let Err(error) = sqlx::query(
        "UPDATE pos_local_web_orders
         SET delivery_status = $3,
             timeline = $4,
             attempts = $5,
             updated_at = now()
         WHERE organization_id = $1 AND id = $2",
    )
    .bind(scope.organization_id)
    .bind(order_id)
    .bind(updated.delivery_status.as_str())
    .bind(timeline_json)
    .bind(attempts_json)
    .execute(&mut *tx)
    .await
    {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "delivery_attempt_update_failed",
            &format!("Enregistrement tentative impossible : {error}"),
        );
    }

    if let Err(error) = append_audit_event(
        &mut tx,
        scope.organization_id,
        &actor_uid,
        "delivery.attempt_failed",
        "web_order",
        Some(order_id),
        serde_json::json!({
            "order_number": updated.order_number,
            "outcome": outcome,
            "reason": reason,
            "attempt_count": updated.attempts.len(),
        }),
    )
    .await
    {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "delivery_audit_failed",
            &format!("Journalisation tentative impossible : {error}"),
        );
    }

    if let Err(error) = append_outbox_event(
        &mut tx,
        scope.organization_id,
        "delivery",
        order_id,
        "delivery.updated",
        serde_json::to_value(&updated).unwrap_or_default(),
    )
    .await
    {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "delivery_outbox_failed",
            &format!("File d'attente synchro indisponible : {error}"),
        );
    }

    if let Err(error) = tx.commit().await {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "delivery_commit_failed",
            &format!("Validation tentative impossible : {error}"),
        );
    }

    let reloaded = load_order_by_id(&state.pool, scope.organization_id, scope.store_id, order_id)
        .await
        .ok()
        .flatten()
        .unwrap_or(updated);

    (StatusCode::OK, Json(reloaded)).into_response()
}

async fn load_cod_collections_for_store(
    executor: impl sqlx::Executor<'_, Database = sqlx::Postgres>,
    organization_id: Uuid,
    store_id: Uuid,
) -> Result<Vec<CodCollection>, sqlx::Error> {
    let rows = sqlx::query_as::<
        _,
        (
            Uuid,
            Uuid,
            String,
            String,
            String,
            String,
            i64,
            String,
            String,
            String,
            String,
            String,
            Option<Uuid>,
        ),
    >(
        "SELECT c.id, c.order_id, c.order_number, c.courier_uid, c.courier_name,
                c.device_id, c.amount_minor, c.idempotency_key, c.payload_hash,
                c.recipient_name, c.recorded_by_uid,
                to_char(c.collected_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS collected_at,
                ri.reconciliation_id
         FROM pos_local_cod_collections c
         LEFT JOIN pos_local_courier_reconciliation_items ri
           ON ri.organization_id = c.organization_id AND ri.collection_id = c.id
         WHERE c.organization_id = $1 AND c.store_id = $2
         ORDER BY c.collected_at DESC
         LIMIT 100",
    )
    .bind(organization_id)
    .bind(store_id)
    .fetch_all(executor)
    .await?;

    Ok(rows
        .into_iter()
        .map(|r| CodCollection {
            id: r.0.to_string(),
            organization_id: organization_id.to_string(),
            store_id: store_id.to_string(),
            order_id: r.1.to_string(),
            order_number: r.2,
            courier_uid: r.3,
            courier_name: r.4,
            device_id: r.5,
            amount_minor: r.6,
            idempotency_key: r.7,
            payload_hash: r.8,
            reconciled: r.12.is_some(),
            reconciliation_id: r.12.map(|id| id.to_string()),
            collected_at: r.11,
            recipient_name: Some(r.9),
            recorded_by_uid: Some(r.10),
            signature_storage_path: None,
            signature_url: None,
        })
        .collect())
}

pub async fn record_cod_handler(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    headers: HeaderMap,
    Path((raw_store_id, raw_order_id)): Path<(String, String)>,
    Json(input): Json<RecordCodRequest>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::CodRecordCollection],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };
    let Ok(order_id) = Uuid::from_str(&raw_order_id) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_order_id",
            "Identifiant commande invalide.",
        );
    };

    let idempotency_key = input.idempotency_key.trim().to_string();
    if !(8..=200).contains(&idempotency_key.len()) {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_idempotency_key",
            "Clé d'idempotence COD requise (8 à 200 caractères).",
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

    if let Err(error) = sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 5))")
        .bind(format!("{}:{}", scope.organization_id, idempotency_key))
        .execute(&mut *tx)
        .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            &format!("Verrouillage COD impossible : {error}"),
        );
    }

    match sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM pos_local_web_orders
         WHERE organization_id = $1 AND store_id = $2 AND id = $3
         FOR UPDATE",
    )
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(order_id)
    .fetch_optional(&mut *tx)
    .await
    {
        Ok(Some(_)) => {}
        Ok(None) => {
            return json_error(
                StatusCode::NOT_FOUND,
                "ERR_NOT_FOUND",
                "Commande introuvable.",
            );
        }
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Verrouillage commande impossible : {error}"),
            );
        }
    }

    let order =
        match load_order_by_id_tx(&mut tx, scope.organization_id, scope.store_id, order_id).await {
            Ok(Some(ord)) => ord,
            Ok(None) => {
                return json_error(
                    StatusCode::NOT_FOUND,
                    "ERR_NOT_FOUND",
                    "Commande introuvable.",
                );
            }
            Err(error) => {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "database_unavailable",
                    &format!("Chargement commande impossible : {error}"),
                );
            }
        };

    let existing_collections =
        match load_cod_collections_for_store(&mut *tx, scope.organization_id, scope.store_id).await
        {
            Ok(list) => list,
            Err(error) => {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "database_unavailable",
                    &format!("Chargement encaissements COD impossible : {error}"),
                );
            }
        };

    let sig_digest = Sha256::digest(input.signature_data_url.as_bytes());
    let sig_sha256: String = sig_digest.iter().map(|b| format!("{b:02x}")).collect();

    let now_secs = unix_seconds_now();
    let res = match record_cod_collection(RecordCodInput {
        order,
        courier: scope.member.clone(),
        amount_minor: input.amount_minor,
        recipient_name: input.recipient_name,
        otp_input: input.otp_input,
        signature_data_url: input.signature_data_url,
        device_id,
        idempotency_key,
        existing_collections,
        is_online: input.is_online.unwrap_or(true),
        now_iso: format!("unix:{now_secs}"),
        now_ms: now_secs * 1000,
    }) {
        Ok(res) => res,
        Err(domain_err) => return domain_error_response(domain_err),
    };

    if res.replayed {
        return (
            StatusCode::OK,
            Json(serde_json::json!({
                "replayed": true,
                "collection": res.collection,
                "order": res.updated_order,
            })),
        )
            .into_response();
    }

    let collection_uuid = Uuid::new_v4();
    if let Err(error) = sqlx::query(
        "INSERT INTO pos_local_cod_collections (
            id, organization_id, store_id, order_id, order_number,
            courier_uid, courier_name, device_id, amount_minor, recipient_name,
            signature_sha256, idempotency_key, payload_hash, recorded_by_uid
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)",
    )
    .bind(collection_uuid)
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(order_id)
    .bind(&res.collection.order_number)
    .bind(&res.collection.courier_uid)
    .bind(&res.collection.courier_name)
    .bind(&res.collection.device_id)
    .bind(res.collection.amount_minor)
    .bind(res.collection.recipient_name.as_deref().unwrap_or(""))
    .bind(&sig_sha256)
    .bind(&res.collection.idempotency_key)
    .bind(&res.collection.payload_hash)
    .bind(res.collection.recorded_by_uid.as_deref().unwrap_or(""))
    .execute(&mut *tx)
    .await
    {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "cod_persist_failed",
            &format!("Enregistrement COD impossible : {error}"),
        );
    }

    let timeline_json = serde_json::to_value(&res.updated_order.timeline).unwrap_or_default();
    let attempts_json = serde_json::to_value(&res.updated_order.attempts).unwrap_or_default();
    if let Err(error) = sqlx::query(
        "UPDATE pos_local_web_orders
         SET order_status = $3,
             delivery_status = $4,
             payment_status = $5,
             cod_collected_minor = $6,
             timeline = $7,
             attempts = $8,
             updated_at = now()
         WHERE organization_id = $1 AND id = $2",
    )
    .bind(scope.organization_id)
    .bind(order_id)
    .bind(res.updated_order.order_status.as_str())
    .bind(res.updated_order.delivery_status.as_str())
    .bind(res.updated_order.payment_status.as_str())
    .bind(res.updated_order.cod_collected_minor)
    .bind(timeline_json)
    .bind(attempts_json)
    .execute(&mut *tx)
    .await
    {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "cod_order_update_failed",
            &format!("Mise à jour commande COD impossible : {error}"),
        );
    }

    if let Err(error) = append_audit_event(
        &mut tx,
        scope.organization_id,
        &actor.user_id.to_string(),
        "cod.collected",
        "cod_collection",
        Some(collection_uuid),
        serde_json::json!({
            "order_number": res.collection.order_number,
            "amount_minor": res.collection.amount_minor,
            "courier_uid": res.collection.courier_uid,
        }),
    )
    .await
    {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "cod_audit_failed",
            &format!("Journalisation COD impossible : {error}"),
        );
    }

    let mut persisted_collection = res.collection.clone();
    persisted_collection.id = collection_uuid.to_string();

    if let Err(error) = append_outbox_event(
        &mut tx,
        scope.organization_id,
        "cod_collection",
        collection_uuid,
        "cod.collected",
        serde_json::to_value(&persisted_collection).unwrap_or_default(),
    )
    .await
    {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "cod_outbox_failed",
            &format!("File d'attente synchro indisponible : {error}"),
        );
    }

    if let Err(error) = tx.commit().await {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "cod_commit_failed",
            &format!("Validation COD impossible : {error}"),
        );
    }

    let reloaded_order =
        load_order_by_id(&state.pool, scope.organization_id, scope.store_id, order_id)
            .await
            .ok()
            .flatten()
            .unwrap_or(res.updated_order);

    (
        StatusCode::CREATED,
        Json(serde_json::json!({
            "replayed": false,
            "collection": persisted_collection,
            "order": reloaded_order,
        })),
    )
        .into_response()
}

pub async fn list_cod_collections(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[
            Permission::CodReconcile,
            Permission::CodRecordCollection,
            Permission::OrdersView,
        ],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    match load_cod_collections_for_store(&state.pool, scope.organization_id, scope.store_id).await {
        Ok(list) => (StatusCode::OK, Json(list)).into_response(),
        Err(error) => json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            &format!("Encaissements COD indisponibles : {error}"),
        ),
    }
}

pub async fn reconcile_cod_handler(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
    Json(input): Json<ReconcileCodRequest>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::CodReconcile],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    let courier_uid = input.courier_uid.trim().to_string();
    if courier_uid.is_empty() {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_courier",
            "Identifiant livreur requis.",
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

    let _ = sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 6))")
        .bind(format!("rec:{}:{}", scope.organization_id, courier_uid))
        .execute(&mut *tx)
        .await;

    let collections =
        load_cod_collections_for_store(&mut *tx, scope.organization_id, scope.store_id)
            .await
            .unwrap_or_default();

    let rec_id = Uuid::new_v4();
    let now_secs = unix_seconds_now();
    let courier_name = input
        .courier_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .or_else(|| {
            collections
                .iter()
                .find(|c| c.courier_uid == courier_uid)
                .map(|c| c.courier_name.clone())
        })
        .unwrap_or_else(|| courier_uid.clone());

    let reconciliation = match reconcile_courier_cash(ReconcileCourierCashInput {
        id: rec_id.to_string(),
        organization_id: scope.organization_id.to_string(),
        store_id: scope.store_id.to_string(),
        courier_uid,
        courier_name,
        collections,
        handed_over_minor: input.handed_over_minor,
        justification: input.justification,
        verified_by: scope.member.clone(),
        now_iso: format!("unix:{now_secs}"),
    }) {
        Ok(rec) => rec,
        Err(domain_err) => return domain_error_response(domain_err),
    };

    if let Err(error) = sqlx::query(
        "INSERT INTO pos_local_courier_reconciliations (
            id, organization_id, store_id, courier_uid, courier_name,
            expected_minor, handed_over_minor, variance_minor, justification, verified_by_uid
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
    )
    .bind(rec_id)
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(&reconciliation.courier_uid)
    .bind(&reconciliation.courier_name)
    .bind(reconciliation.expected_minor)
    .bind(reconciliation.handed_over_minor)
    .bind(reconciliation.variance_minor)
    .bind(&reconciliation.justification)
    .bind(&reconciliation.verified_by_uid)
    .execute(&mut *tx)
    .await
    {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "reconcile_persist_failed",
            &format!("Rapprochement COD impossible : {error}"),
        );
    }

    for raw_cid in &reconciliation.collection_ids {
        let Ok(cid) = Uuid::from_str(raw_cid) else {
            continue;
        };
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_courier_reconciliation_items (organization_id, reconciliation_id, collection_id)
             VALUES ($1, $2, $3)",
        )
        .bind(scope.organization_id)
        .bind(rec_id)
        .bind(cid)
        .execute(&mut *tx)
        .await
        {
            return json_error(
                StatusCode::CONFLICT,
                "reconcile_conflict",
                &format!("Encaissement déjà rapproché : {error}"),
            );
        }
    }

    if let Err(error) = append_audit_event(
        &mut tx,
        scope.organization_id,
        &actor.user_id.to_string(),
        "cod.reconciled",
        "courier_reconciliation",
        Some(rec_id),
        serde_json::json!({
            "courier_uid": reconciliation.courier_uid,
            "expected_minor": reconciliation.expected_minor,
            "handed_over_minor": reconciliation.handed_over_minor,
            "variance_minor": reconciliation.variance_minor,
            "count": reconciliation.collection_ids.len(),
        }),
    )
    .await
    {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "reconcile_audit_failed",
            &format!("Journalisation rapprochement impossible : {error}"),
        );
    }

    if let Err(error) = append_outbox_event(
        &mut tx,
        scope.organization_id,
        "cod_collection",
        rec_id,
        "cod.reconciled",
        serde_json::to_value(&reconciliation).unwrap_or_default(),
    )
    .await
    {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "reconcile_outbox_failed",
            &format!("File d'attente synchro indisponible : {error}"),
        );
    }

    if let Err(error) = tx.commit().await {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "reconcile_commit_failed",
            &format!("Validation rapprochement impossible : {error}"),
        );
    }

    (StatusCode::CREATED, Json(reconciliation)).into_response()
}

pub async fn list_cod_reconciliations(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[
            Permission::CodReconcile,
            Permission::CodRecordCollection,
            Permission::OrdersView,
        ],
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
        &[Permission::CodReconcile, Permission::OrdersView],
    );
    let actor_uid = actor.user_id.to_string();

    let rows = match sqlx::query_as::<
        _,
        (
            Uuid,
            String,
            String,
            i64,
            i64,
            i64,
            Option<String>,
            String,
            String,
        ),
    >(
        "SELECT r.id, r.courier_uid, r.courier_name, r.expected_minor, r.handed_over_minor,
                r.variance_minor, r.justification, r.verified_by_uid,
                to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created_at
         FROM pos_local_courier_reconciliations r
         WHERE r.organization_id = $1 AND r.store_id = $2
           AND ($3 OR r.courier_uid = $4)
         ORDER BY r.created_at DESC
         LIMIT 100",
    )
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(can_view_all)
    .bind(&actor_uid)
    .fetch_all(&state.pool)
    .await
    {
        Ok(rows) => rows,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Rapprochements COD indisponibles : {error}"),
            );
        }
    };

    if rows.is_empty() {
        return (StatusCode::OK, Json(Vec::<CourierReconciliation>::new())).into_response();
    }

    let rec_ids: Vec<Uuid> = rows.iter().map(|r| r.0).collect();
    let item_rows = match sqlx::query_as::<_, (Uuid, Uuid)>(
        "SELECT reconciliation_id, collection_id
         FROM pos_local_courier_reconciliation_items
         WHERE organization_id = $1 AND reconciliation_id = ANY($2)
         ORDER BY collection_id ASC",
    )
    .bind(scope.organization_id)
    .bind(&rec_ids)
    .fetch_all(&state.pool)
    .await
    {
        Ok(items) => items,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Détails rapprochements COD indisponibles : {error}"),
            );
        }
    };

    let mut collections_by_rec: BTreeMap<Uuid, Vec<String>> = BTreeMap::new();
    for (rec_id, collection_id) in item_rows {
        collections_by_rec
            .entry(rec_id)
            .or_default()
            .push(collection_id.to_string());
    }

    let out: Vec<CourierReconciliation> = rows
        .into_iter()
        .map(|r| CourierReconciliation {
            id: r.0.to_string(),
            organization_id: scope.organization_id.to_string(),
            store_id: scope.store_id.to_string(),
            courier_uid: r.1,
            courier_name: r.2,
            expected_minor: r.3,
            handed_over_minor: r.4,
            variance_minor: r.5,
            justification: r.6,
            verified_by_uid: r.7,
            collection_ids: collections_by_rec.remove(&r.0).unwrap_or_default(),
            created_at: r.8,
        })
        .collect();

    (StatusCode::OK, Json(out)).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn courier_scope_rejects_unassigned_orders_for_courier_role() {
        assert!(ensure_courier_order_scope(
            StaffRole::Courier,
            Some("courier-a"),
            "courier-a",
        )
        .is_ok());
        assert!(ensure_courier_order_scope(
            StaffRole::Courier,
            Some("courier-a"),
            "courier-b",
        )
        .is_err());
        assert!(ensure_courier_order_scope(
            StaffRole::Courier,
            None,
            "courier-a",
        )
        .is_err());
        assert!(ensure_courier_order_scope(
            StaffRole::Manager,
            Some("courier-a"),
            "manager-1",
        )
        .is_ok());
    }

    #[test]
    fn delivery_attempt_request_validates_reason_and_outcome() {
        assert!(normalize_delivery_attempt_request(None, "   ").is_err());
        assert!(normalize_delivery_attempt_request(Some("bogus"), "Client absent").is_err());
        assert_eq!(
            normalize_delivery_attempt_request(None, "  Client injoignable "),
            Ok(("failed", "Client injoignable".to_string()))
        );
        assert_eq!(
            normalize_delivery_attempt_request(Some("attempt_failed"), "Adresse fermée"),
            Ok(("attempt_failed", "Adresse fermée".to_string()))
        );
    }
}


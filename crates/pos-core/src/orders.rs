//! Web orders, deliveries, COD, returns, zones, members and customer
//! addresses. Pure-Rust port of the remaining functions of
//! `src/domain/rules.ts` (see `docs/RUST_DESKTOP_MIGRATION.md`).
//!
//! `now_ms` parameters replace the TS `Date.now()` calls used for
//! generated identifiers, keeping the functions pure and testable.

use crate::error::{DomainError, DomainResult};
use crate::rules::{deterministic_hash, format_money_dzd, has_permission};
use crate::types::*;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

fn err(code: &str, message: impl Into<String>) -> DomainError {
    DomainError::new(code, message)
}

static TOKEN_COUNTER: AtomicU64 = AtomicU64::new(1);

/// 24-hex-char tracking token (TS: 12 random bytes, hex encoded).
/// Derived from time + process + counter through the domain hash;
/// uniqueness is what callers rely on.
pub fn generate_tracking_token() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let counter = TOKEN_COUNTER.fetch_add(1, Ordering::Relaxed);
    let seed = format!("{}-{}-{nanos}", std::process::id(), counter);
    let mut token = deterministic_hash(&seed);
    token.push_str(&deterministic_hash(&format!("{seed}-x")));
    token.chars().take(24).collect()
}

fn generate_delivery_otp(seed: &str) -> String {
    let hash = deterministic_hash(seed);
    let value = u32::from_str_radix(&hash[..8.min(hash.len())], 16).unwrap_or(0);
    format!("{}", 1000 + (value % 9000))
}

// --- Delivery fee -----------------------------------------------------------

pub fn calculate_delivery_fee(
    zones: &[DeliveryZone],
    store_id: &str,
    wilaya: &str,
    subtotal_minor: i64,
    fulfillment_mode: FulfillmentMode,
    commune: &str,
) -> DomainResult<(i64, Option<DeliveryZone>)> {
    if fulfillment_mode == FulfillmentMode::ClickAndCollect {
        return Ok((0, None));
    }
    let matching: Vec<&DeliveryZone> = zones
        .iter()
        .filter(|z| {
            z.store_id == store_id
                && z.wilaya.to_lowercase() == wilaya.to_lowercase()
                && z.is_active
        })
        .collect();

    let zone = if !commune.is_empty() {
        matching
            .iter()
            .find(|z| z.commune.to_lowercase() == commune.to_lowercase())
            .copied()
            .or_else(|| {
                matching
                    .iter()
                    .find(|z| z.commune == "Toutes communes")
                    .copied()
            })
    } else {
        matching
            .iter()
            .find(|z| z.commune == "Toutes communes")
            .copied()
            .or_else(|| matching.first().copied())
    };

    let zone = zone.ok_or_else(|| {
        err(
            "ERR_ZONE_UNAVAILABLE",
            format!("La wilaya \"{wilaya}\" n’est pas desservie par ce magasin."),
        )
    })?;

    if subtotal_minor < zone.min_order_minor {
        return Err(err(
            "ERR_MIN_ORDER_NOT_MET",
            format!(
                "Montant minimum de commande pour {} : {}.",
                zone.wilaya,
                format_money_dzd(zone.min_order_minor)
            ),
        ));
    }
    if let Some(threshold) = zone.free_threshold_minor {
        if subtotal_minor >= threshold {
            return Ok((0, Some(zone.clone())));
        }
    }
    Ok((zone.fee_minor, Some(zone.clone())))
}

// --- Place web order --------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub struct PlaceWebOrderItem {
    pub product: Product,
    pub quantity: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PlaceWebOrderInput {
    pub order_id: String,
    pub order_number: String,
    pub organization_id: String,
    pub store_id: String,
    pub customer_uid: Option<String>,
    pub customer_name: String,
    pub customer_phone: String,
    pub wilaya: String,
    pub commune: String,
    pub address_line: String,
    pub landmark: Option<String>,
    pub fulfillment_mode: FulfillmentMode,
    pub items: Vec<PlaceWebOrderItem>,
    pub zones: Vec<DeliveryZone>,
    pub idempotency_key: String,
    pub now_iso: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PlaceWebOrderResult {
    pub order: WebOrder,
    pub outbox_event: OutboxEvent,
}

pub fn place_web_order(input: PlaceWebOrderInput) -> DomainResult<PlaceWebOrderResult> {
    if input.customer_name.trim().is_empty() {
        return Err(err("ERR_VALIDATION", "Le nom complet est obligatoire."));
    }
    if input.customer_phone.trim().len() < 9 {
        return Err(err(
            "ERR_VALIDATION",
            "Numéro de téléphone invalide (minimum 9 caractères).",
        ));
    }
    if input.fulfillment_mode == FulfillmentMode::HomeDelivery
        && (input.wilaya.trim().is_empty()
            || input.commune.trim().is_empty()
            || input.address_line.trim().is_empty())
    {
        return Err(err(
            "ERR_VALIDATION",
            "Wilaya, commune et adresse de livraison sont obligatoires.",
        ));
    }
    if input.items.is_empty() {
        return Err(err("ERR_EMPTY_CART", "Votre panier est vide."));
    }

    let mut subtotal_minor: i64 = 0;
    let mut lines: Vec<WebOrderLine> = Vec::with_capacity(input.items.len());
    for (idx, item) in input.items.iter().enumerate() {
        if item.quantity <= 0.0 {
            return Err(err("ERR_INVALID_QTY", "Quantité invalide."));
        }
        let line_total_minor =
            (item.product.unit_price_minor as f64 * item.quantity).round() as i64;
        subtotal_minor += line_total_minor;
        lines.push(WebOrderLine {
            id: format!("{}-wl-{}", input.order_id, idx + 1),
            product_id: item.product.id.clone(),
            snapshot_name: item.product.name.clone(),
            snapshot_sku: item.product.sku.clone(),
            unit_price_minor: item.product.unit_price_minor,
            quantity: item.quantity,
            line_total_minor,
        });
    }

    let (fee_minor, _) = calculate_delivery_fee(
        &input.zones,
        &input.store_id,
        &input.wilaya,
        subtotal_minor,
        input.fulfillment_mode,
        &input.commune,
    )?;

    let tracking_token = generate_tracking_token();
    let delivery_otp = generate_delivery_otp(&format!(
        "{}-{}-{}",
        input.order_id, input.order_number, tracking_token
    ));
    let total_minor = subtotal_minor + fee_minor;
    let customer_name = input.customer_name.trim().to_string();
    let actor_uid = input
        .customer_uid
        .clone()
        .unwrap_or_else(|| "guest".to_string());

    let order = WebOrder {
        id: input.order_id.clone(),
        order_number: input.order_number.clone(),
        tracking_token,
        organization_id: input.organization_id.clone(),
        store_id: input.store_id.clone(),
        customer_uid: input.customer_uid.clone(),
        customer_name: customer_name.clone(),
        customer_phone: input.customer_phone.trim().to_string(),
        wilaya: if input.wilaya.trim().is_empty() {
            "Alger".to_string()
        } else {
            input.wilaya.trim().to_string()
        },
        commune: if input.commune.trim().is_empty() {
            "Alger Centre".to_string()
        } else {
            input.commune.trim().to_string()
        },
        address_line: if input.fulfillment_mode == FulfillmentMode::ClickAndCollect {
            "Retrait en magasin".to_string()
        } else {
            input.address_line.trim().to_string()
        },
        landmark: input
            .landmark
            .as_ref()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty()),
        fulfillment_mode: input.fulfillment_mode,
        payment_method: "cash_on_delivery".to_string(),
        order_status: OrderStatus::Placed,
        delivery_status: if input.fulfillment_mode == FulfillmentMode::ClickAndCollect {
            DeliveryStatus::NotScheduled
        } else {
            DeliveryStatus::Scheduled
        },
        payment_status: PaymentStatus::PendingCollection,
        assigned_courier_uid: None,
        assigned_courier_name: None,
        subtotal_minor,
        discount_minor: 0,
        delivery_fee_minor: fee_minor,
        total_minor,
        cod_collected_minor: None,
        currency: "DZD".to_string(),
        lines,
        timeline: vec![OrderTimelineEntry {
            id: format!("tl-{}-1", input.order_id),
            timestamp: input.now_iso.clone(),
            actor_uid: actor_uid.clone(),
            actor_name: customer_name,
            dimension: TimelineDimension::Order,
            from_state: "draft".to_string(),
            to_state: "placed".to_string(),
            note: Some("Commande confirmée (Paiement à la livraison)".to_string()),
        }],
        attempts: Vec::new(),
        delivery_otp,
        idempotency_key: input.idempotency_key.clone(),
        created_at: input.now_iso.clone(),
        updated_at: input.now_iso.clone(),
        sync_state: SyncState::PendingCloud,
    };

    let payload = format!(
        "{{\"orderNumber\":{},\"totalMinor\":{}}}",
        serde_json::to_string(&order.order_number).unwrap_or_else(|_| "\"\"".to_string()),
        total_minor
    );
    let outbox_event = OutboxEvent {
        event_id: format!("evt-ord-{}", order.id),
        organization_id: order.organization_id.clone(),
        store_id: Some(order.store_id.clone()),
        device_id: "web-storefront".to_string(),
        actor_uid,
        entity_type: OutboxEntityType::WebOrder,
        entity_id: order.id.clone(),
        operation: "web_order.placed".to_string(),
        payload_version: 1,
        payload_hash: deterministic_hash(&payload),
        status: OutboxStatus::Pending,
        attempt_count: 0,
        last_error: None,
        created_at: input.now_iso.clone(),
    };

    Ok(PlaceWebOrderResult {
        order,
        outbox_event,
    })
}

// --- Transitions --------------------------------------------------------------

pub fn valid_order_transitions(status: OrderStatus) -> &'static [OrderStatus] {
    match status {
        OrderStatus::Draft => &[OrderStatus::Placed, OrderStatus::Cancelled],
        OrderStatus::Placed => &[
            OrderStatus::Accepted,
            OrderStatus::Rejected,
            OrderStatus::Cancelled,
        ],
        OrderStatus::Accepted => &[OrderStatus::Preparing, OrderStatus::Cancelled],
        OrderStatus::Preparing => &[
            OrderStatus::ReadyForDispatch,
            OrderStatus::Completed,
            OrderStatus::Cancelled,
        ],
        OrderStatus::ReadyForDispatch => &[OrderStatus::Completed, OrderStatus::Cancelled],
        OrderStatus::Completed | OrderStatus::Cancelled | OrderStatus::Rejected => &[],
    }
}

pub fn valid_delivery_transitions(status: DeliveryStatus) -> &'static [DeliveryStatus] {
    match status {
        DeliveryStatus::NotScheduled => &[DeliveryStatus::Scheduled, DeliveryStatus::Assigned],
        DeliveryStatus::Scheduled => &[DeliveryStatus::Assigned],
        DeliveryStatus::Assigned => &[DeliveryStatus::PickedUp],
        DeliveryStatus::PickedUp => &[DeliveryStatus::InTransit, DeliveryStatus::OutForDelivery],
        DeliveryStatus::InTransit => &[DeliveryStatus::OutForDelivery],
        DeliveryStatus::OutForDelivery => {
            &[DeliveryStatus::Delivered, DeliveryStatus::DeliveryFailed]
        }
        DeliveryStatus::DeliveryFailed => &[
            DeliveryStatus::OutForDelivery,
            DeliveryStatus::ReturnInProgress,
        ],
        DeliveryStatus::ReturnInProgress => &[DeliveryStatus::ReturnedToStore],
        DeliveryStatus::Delivered | DeliveryStatus::ReturnedToStore => &[],
    }
}

pub fn transition_order_status(
    order: &WebOrder,
    next_status: OrderStatus,
    actor: &OrganizationMember,
    now_iso: &str,
    note: Option<String>,
) -> DomainResult<WebOrder> {
    if !valid_order_transitions(order.order_status).contains(&next_status) {
        return Err(err(
            "ERR_INVALID_ORDER_TRANSITION",
            format!(
                "Transition commande interdite : {} -> {}.",
                order.order_status.as_str(),
                next_status.as_str()
            ),
        ));
    }
    let mut updated = order.clone();
    let entry = OrderTimelineEntry {
        id: format!("tl-{}-{}", order.id, order.timeline.len() + 1),
        timestamp: now_iso.to_string(),
        actor_uid: actor.auth_user_id.clone(),
        actor_name: actor.display_name.clone(),
        dimension: TimelineDimension::Order,
        from_state: order.order_status.as_str().to_string(),
        to_state: next_status.as_str().to_string(),
        note,
    };
    updated.order_status = next_status;
    updated.updated_at = now_iso.to_string();
    updated.timeline.push(entry);
    Ok(updated)
}

pub fn transition_delivery_status(
    order: &WebOrder,
    next_status: DeliveryStatus,
    actor: &OrganizationMember,
    now_iso: &str,
    note: Option<String>,
) -> DomainResult<WebOrder> {
    if actor.role == StaffRole::Courier
        && order.assigned_courier_uid.as_deref() != Some(actor.auth_user_id.as_str())
    {
        return Err(err(
            "ERR_COURIER_SCOPE",
            "Cette livraison ne vous est pas affectée.",
        ));
    }
    if !valid_delivery_transitions(order.delivery_status).contains(&next_status) {
        return Err(err(
            "ERR_INVALID_DELIVERY_TRANSITION",
            format!(
                "Transition livraison interdite : {} -> {}.",
                order.delivery_status.as_str(),
                next_status.as_str()
            ),
        ));
    }
    let mut updated = order.clone();
    let entry = OrderTimelineEntry {
        id: format!("tl-{}-{}", order.id, order.timeline.len() + 1),
        timestamp: now_iso.to_string(),
        actor_uid: actor.auth_user_id.clone(),
        actor_name: actor.display_name.clone(),
        dimension: TimelineDimension::Delivery,
        from_state: order.delivery_status.as_str().to_string(),
        to_state: next_status.as_str().to_string(),
        note,
    };
    updated.delivery_status = next_status;
    updated.updated_at = now_iso.to_string();
    updated.timeline.push(entry);
    Ok(updated)
}

// --- COD ----------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub struct RecordCodInput {
    pub order: WebOrder,
    pub courier: OrganizationMember,
    pub amount_minor: i64,
    pub recipient_name: String,
    pub otp_input: String,
    pub signature_data_url: String,
    pub device_id: String,
    pub idempotency_key: String,
    pub existing_collections: Vec<CodCollection>,
    pub is_online: bool,
    pub now_iso: String,
    pub now_ms: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct RecordCodResult {
    pub updated_order: WebOrder,
    pub collection: CodCollection,
    pub outbox_event: OutboxEvent,
    pub replayed: bool,
}

pub fn record_cod_collection(input: RecordCodInput) -> DomainResult<RecordCodResult> {
    if !has_permission(Some(&input.courier), Permission::CodRecordCollection) {
        return Err(err(
            "ERR_FORBIDDEN",
            "Permission cod.record_collection requise.",
        ));
    }
    if input.courier.role == StaffRole::Courier
        && input.order.assigned_courier_uid.as_deref() != Some(input.courier.auth_user_id.as_str())
    {
        return Err(err(
            "ERR_COURIER_SCOPE",
            "Cette commande n’est pas affectée à ce livreur.",
        ));
    }
    if !input.is_online {
        return Err(err(
            "ERR_COD_ONLINE_REQUIRED",
            "Une connexion Internet est obligatoire pour enregistrer un encaissement COD.",
        ));
    }
    if input.recipient_name.trim().is_empty() {
        return Err(err(
            "ERR_VALIDATION",
            "Le nom du réceptionnaire est requis pour la preuve de livraison.",
        ));
    }
    let otp_valid = input.otp_input.len() == 4
        && input.otp_input.bytes().all(|b| b.is_ascii_digit())
        && input.otp_input == input.order.delivery_otp;
    if !otp_valid {
        return Err(err(
            "ERR_INVALID_DELIVERY_OTP",
            "Le code OTP de remise est obligatoire et doit être exact.",
        ));
    }
    if !input
        .signature_data_url
        .starts_with("data:image/png;base64,")
    {
        return Err(err(
            "ERR_SIGNATURE_REQUIRED",
            "La signature du réceptionnaire est obligatoire.",
        ));
    }

    let courier_uid = input
        .order
        .assigned_courier_uid
        .clone()
        .unwrap_or_else(|| input.courier.auth_user_id.clone());
    let recipient = input.recipient_name.trim().to_string();
    let payload = format!(
        "{{\"orderId\":{},\"amountMinor\":{},\"courierUid\":{},\"recipientName\":{},\"otpInput\":{},\"signatureHash\":{}}}",
        serde_json::to_string(&input.order.id).unwrap_or_else(|_| "\"\"".to_string()),
        input.amount_minor,
        serde_json::to_string(&courier_uid).unwrap_or_else(|_| "\"\"".to_string()),
        serde_json::to_string(&recipient).unwrap_or_else(|_| "\"\"".to_string()),
        serde_json::to_string(&input.otp_input).unwrap_or_else(|_| "\"\"".to_string()),
        serde_json::to_string(&deterministic_hash(&input.signature_data_url))
            .unwrap_or_else(|_| "\"\"".to_string())
    );
    let payload_hash = deterministic_hash(&payload);

    if let Some(existing) = input
        .existing_collections
        .iter()
        .find(|c| c.idempotency_key == input.idempotency_key)
    {
        if existing.payload_hash != payload_hash {
            return Err(err(
                "ERR_IDEMPOTENCY_CONFLICT",
                "Conflit d’idempotence COD : même clé avec un montant ou une commande différente.",
            ));
        }
        return Ok(RecordCodResult {
            updated_order: input.order.clone(),
            collection: existing.clone(),
            outbox_event: OutboxEvent {
                event_id: format!("replay-cod-{}", existing.id),
                organization_id: existing.organization_id.clone(),
                store_id: Some(existing.store_id.clone()),
                device_id: input.device_id.clone(),
                actor_uid: input.courier.auth_user_id.clone(),
                entity_type: OutboxEntityType::CodCollection,
                entity_id: existing.id.clone(),
                operation: "cod.collected".to_string(),
                payload_version: 1,
                payload_hash: payload_hash.clone(),
                status: OutboxStatus::Pending,
                attempt_count: 0,
                last_error: None,
                created_at: existing.collected_at.clone(),
            },
            replayed: true,
        });
    }

    let already_collected: i64 = input
        .existing_collections
        .iter()
        .filter(|c| c.order_id == input.order.id)
        .map(|c| c.amount_minor)
        .sum();
    let remaining_minor = (input.order.total_minor - already_collected).max(0);
    let safe_integer = input.amount_minor.abs() < 9_007_199_254_740_992;
    if !safe_integer || input.amount_minor <= 0 || input.amount_minor > remaining_minor {
        return Err(err(
            "ERR_INVALID_COD_AMOUNT",
            format!(
                "Le montant encaissé ne peut pas dépasser le solde restant de {}.",
                format_money_dzd(remaining_minor)
            ),
        ));
    }

    let new_payment_status = if already_collected + input.amount_minor >= input.order.total_minor {
        PaymentStatus::Collected
    } else {
        PaymentStatus::PartiallyCollected
    };

    let collection = CodCollection {
        id: format!("cod-{}-{}", input.order.id, input.now_ms),
        organization_id: input.order.organization_id.clone(),
        store_id: input.order.store_id.clone(),
        order_id: input.order.id.clone(),
        order_number: input.order.order_number.clone(),
        courier_uid: courier_uid.clone(),
        courier_name: input.courier.display_name.clone(),
        device_id: input.device_id.clone(),
        amount_minor: input.amount_minor,
        idempotency_key: input.idempotency_key.clone(),
        payload_hash: payload_hash.clone(),
        reconciled: false,
        reconciliation_id: None,
        collected_at: input.now_iso.clone(),
        recipient_name: Some(recipient.clone()),
        recorded_by_uid: Some(input.courier.auth_user_id.clone()),
        signature_storage_path: None,
        signature_url: None,
    };

    let mut updated_order = input.order.clone();
    updated_order.delivery_status = DeliveryStatus::Delivered;
    updated_order.order_status = OrderStatus::Completed;
    updated_order.payment_status = new_payment_status;
    updated_order.updated_at = input.now_iso.clone();
    updated_order.sync_state = SyncState::PendingServer;
    updated_order.cod_collected_minor = Some(already_collected + input.amount_minor);
    updated_order.attempts.push(DeliveryAttempt {
        id: format!("att-{}-{}", input.order.id, input.order.attempts.len() + 1),
        timestamp: input.now_iso.clone(),
        courier_uid: input.courier.auth_user_id.clone(),
        outcome: "delivered".to_string(),
        reason: None,
        recipient_name: Some(recipient.clone()),
        otp_verified: Some(true),
        signature_data_url: Some(input.signature_data_url.clone()),
    });
    updated_order.timeline.push(OrderTimelineEntry {
        id: format!(
            "tl-{}-del-{}",
            input.order.id,
            input.order.timeline.len() + 1
        ),
        timestamp: input.now_iso.clone(),
        actor_uid: input.courier.auth_user_id.clone(),
        actor_name: input.courier.display_name.clone(),
        dimension: TimelineDimension::Delivery,
        from_state: input.order.delivery_status.as_str().to_string(),
        to_state: "delivered".to_string(),
        note: Some(format!("Remis à {recipient}")),
    });
    updated_order.timeline.push(OrderTimelineEntry {
        id: format!(
            "tl-{}-pay-{}",
            input.order.id,
            input.order.timeline.len() + 2
        ),
        timestamp: input.now_iso.clone(),
        actor_uid: input.courier.auth_user_id.clone(),
        actor_name: input.courier.display_name.clone(),
        dimension: TimelineDimension::Payment,
        from_state: input.order.payment_status.as_str().to_string(),
        to_state: new_payment_status.as_str().to_string(),
        note: Some(format!(
            "Encaissement COD {}",
            format_money_dzd(input.amount_minor)
        )),
    });

    let outbox_event = OutboxEvent {
        event_id: format!("evt-cod-{}", collection.id),
        organization_id: collection.organization_id.clone(),
        store_id: Some(collection.store_id.clone()),
        device_id: input.device_id.clone(),
        actor_uid: input.courier.auth_user_id.clone(),
        entity_type: OutboxEntityType::CodCollection,
        entity_id: collection.id.clone(),
        operation: "cod.collected".to_string(),
        payload_version: 1,
        payload_hash: payload_hash.clone(),
        status: OutboxStatus::Pending,
        attempt_count: 0,
        last_error: None,
        created_at: input.now_iso.clone(),
    };

    Ok(RecordCodResult {
        updated_order,
        collection,
        outbox_event,
        replayed: false,
    })
}

#[derive(Debug, Clone, PartialEq)]
pub struct ReconcileCourierCashInput {
    pub id: String,
    pub organization_id: String,
    pub store_id: String,
    pub courier_uid: String,
    pub courier_name: String,
    pub collections: Vec<CodCollection>,
    pub handed_over_minor: i64,
    pub justification: Option<String>,
    pub verified_by: OrganizationMember,
    pub now_iso: String,
}

pub fn reconcile_courier_cash(
    input: ReconcileCourierCashInput,
) -> DomainResult<CourierReconciliation> {
    if !has_permission(Some(&input.verified_by), Permission::CodReconcile) {
        return Err(err("ERR_FORBIDDEN", "Permission cod.reconcile requise."));
    }
    let pending: Vec<&CodCollection> = input
        .collections
        .iter()
        .filter(|c| c.courier_uid == input.courier_uid && !c.reconciled)
        .collect();
    if pending.is_empty() {
        return Err(err(
            "ERR_NOTHING_TO_RECONCILE",
            "Aucun encaissement COD en attente de rapprochement.",
        ));
    }
    let expected_minor: i64 = pending.iter().map(|c| c.amount_minor).sum();
    let variance_minor = input.handed_over_minor - expected_minor;
    let justification = input
        .justification
        .as_ref()
        .map(|j| j.trim().to_string())
        .filter(|j| !j.is_empty());
    if variance_minor != 0 && justification.is_none() {
        return Err(err(
            "ERR_VARIANCE_JUSTIFICATION_REQUIRED",
            format!(
                "Écart détecté ({}) : une justification écrite est obligatoire.",
                format_money_dzd(variance_minor)
            ),
        ));
    }
    Ok(CourierReconciliation {
        id: input.id.clone(),
        organization_id: input.organization_id.clone(),
        store_id: input.store_id.clone(),
        courier_uid: input.courier_uid.clone(),
        courier_name: input.courier_name.clone(),
        expected_minor,
        handed_over_minor: input.handed_over_minor,
        variance_minor,
        justification,
        verified_by_uid: input.verified_by.auth_user_id.clone(),
        collection_ids: pending.iter().map(|c| c.id.clone()).collect(),
        created_at: input.now_iso.clone(),
    })
}

// --- Returns ------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub struct ReturnRequestItem {
    pub product_id: String,
    pub quantity: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct CreateReturnRequestInput {
    pub return_id: String,
    pub return_number: String,
    pub source_type: ReturnSourceType,
    pub source_sale: Option<Sale>,
    pub source_order: Option<WebOrder>,
    pub requested_items: Vec<ReturnRequestItem>,
    pub existing_returns: Vec<ReturnRecord>,
    pub reason: String,
    pub actor_uid: String,
    pub actor_member: Option<OrganizationMember>,
    pub now_iso: String,
}

struct SourceLine {
    product_id: String,
    snapshot_name: String,
    quantity: f64,
    unit_price_minor: i64,
}

pub fn create_return_request(input: CreateReturnRequestInput) -> DomainResult<ReturnRecord> {
    if input.reason.trim().is_empty() {
        return Err(err("ERR_VALIDATION", "Le motif du retour est obligatoire."));
    }
    if input.requested_items.is_empty() {
        return Err(err(
            "ERR_VALIDATION",
            "Sélectionnez au moins un article à retourner.",
        ));
    }

    let (source_id, organization_id, store_id, source_reference, source_lines) = match input
        .source_type
    {
        ReturnSourceType::PosSale => {
            let sale = input
                .source_sale
                .as_ref()
                .ok_or_else(|| err("ERR_NOT_FOUND", "Document d’origine introuvable."))?;
            (
                sale.id.clone(),
                sale.organization_id.clone(),
                sale.store_id.clone(),
                sale.receipt_number.clone(),
                sale.lines
                    .iter()
                    .map(|l| SourceLine {
                        product_id: l.product_id.clone(),
                        snapshot_name: l.snapshot_name.clone(),
                        quantity: l.quantity,
                        unit_price_minor: l.unit_price_minor,
                    })
                    .collect::<Vec<_>>(),
            )
        }
        ReturnSourceType::WebOrder => {
            let order = input
                .source_order
                .as_ref()
                .ok_or_else(|| err("ERR_NOT_FOUND", "Document d’origine introuvable."))?;
            if order.payment_status != PaymentStatus::Collected
                && order.delivery_status != DeliveryStatus::Delivered
            {
                return Err(err(
                        "ERR_COD_NOT_DELIVERED",
                        "Avant livraison/encaissement COD, utilisez le flux annulation ou échec de livraison.",
                    ));
            }
            (
                order.id.clone(),
                order.organization_id.clone(),
                order.store_id.clone(),
                order.order_number.clone(),
                order
                    .lines
                    .iter()
                    .map(|l| SourceLine {
                        product_id: l.product_id.clone(),
                        snapshot_name: l.snapshot_name.clone(),
                        quantity: l.quantity,
                        unit_price_minor: l.unit_price_minor,
                    })
                    .collect::<Vec<_>>(),
            )
        }
    };

    let previous_active_returns: Vec<&ReturnRecord> = input
        .existing_returns
        .iter()
        .filter(|r| {
            r.source_id == source_id
                && r.status != ReturnStatus::Rejected
                && r.status != ReturnStatus::Cancelled
        })
        .collect();

    let mut lines: Vec<ReturnLine> = Vec::new();
    let mut refund_amount_minor: i64 = 0;
    for req in &input.requested_items {
        if req.quantity <= 0.0 {
            continue;
        }
        let orig = source_lines
            .iter()
            .find(|l| l.product_id == req.product_id)
            .ok_or_else(|| {
                err(
                    "ERR_LINE_NOT_FOUND",
                    "Article absent du document d’origine.",
                )
            })?;
        let already_returned: f64 = previous_active_returns
            .iter()
            .map(|r| {
                r.lines
                    .iter()
                    .find(|rl| rl.product_id == req.product_id)
                    .map(|rl| rl.quantity)
                    .unwrap_or(0.0)
            })
            .sum();
        if already_returned + req.quantity > orig.quantity {
            return Err(err(
                "ERR_RETURN_QTY_EXCEEDED",
                format!(
                    "Quantité retournable dépassée pour {} (vendu : {}, déjà retourné : {}).",
                    orig.snapshot_name,
                    js_num(orig.quantity),
                    js_num(already_returned)
                ),
            ));
        }
        let line_refund_minor = (orig.unit_price_minor as f64 * req.quantity).round() as i64;
        refund_amount_minor += line_refund_minor;
        lines.push(ReturnLine {
            product_id: req.product_id.clone(),
            snapshot_name: orig.snapshot_name.clone(),
            quantity: req.quantity,
            unit_price_minor: orig.unit_price_minor,
            line_refund_minor,
        });
    }

    if lines.is_empty() {
        return Err(err(
            "ERR_VALIDATION",
            "Aucune quantité valide sélectionnée.",
        ));
    }

    let requires_approval = match &input.actor_member {
        Some(member) => refund_amount_minor > member.max_refund_minor,
        None => true,
    };

    Ok(ReturnRecord {
        id: input.return_id.clone(),
        return_number: input.return_number.clone(),
        organization_id,
        store_id,
        source_type: input.source_type,
        source_id,
        source_reference,
        status: ReturnStatus::Requested,
        reason: input.reason.trim().to_string(),
        inspection_condition: InspectionCondition::ToInspect,
        refund_amount_minor,
        requires_approval,
        approved_by_uid: None,
        refund_idempotency_key: None,
        refunded_at: None,
        restocked_at: None,
        lines,
        created_by_uid: input.actor_uid.clone(),
        created_at: input.now_iso.clone(),
    })
}

fn js_num(value: f64) -> String {
    if value.fract() == 0.0 && value.abs() < 9_007_199_254_740_992.0 {
        format!("{}", value as i64)
    } else {
        format!("{value}")
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct ProcessReturnStepInput {
    pub ret: ReturnRecord,
    pub next_status: ReturnStatus,
    pub actor: OrganizationMember,
    pub warehouse_id: String,
    pub condition: Option<InspectionCondition>,
    pub now_iso: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ProcessReturnStepResult {
    pub updated_return: ReturnRecord,
    pub restock_movements: Vec<StockMovement>,
}

pub fn process_return_step(input: ProcessReturnStepInput) -> DomainResult<ProcessReturnStepResult> {
    let mut restock_movements: Vec<StockMovement> = Vec::new();
    let mut updated = input.ret.clone();
    updated.status = input.next_status;

    if input.next_status == ReturnStatus::Approved {
        if !has_permission(Some(&input.actor), Permission::SalesRefund) {
            return Err(err(
                "ERR_FORBIDDEN",
                "Permission sales.refund requise pour approuver ce retour.",
            ));
        }
        updated.approved_by_uid = Some(input.actor.auth_user_id.clone());
    }

    if input.next_status == ReturnStatus::Inspected {
        updated.inspection_condition = input.condition.unwrap_or(InspectionCondition::Resellable);
    }

    if input.next_status == ReturnStatus::Refunded {
        if !has_permission(Some(&input.actor), Permission::SalesRefund) {
            return Err(err(
                "ERR_FORBIDDEN",
                "Permission sales.refund requise pour rembourser.",
            ));
        }
        if input.ret.requires_approval
            && input.ret.approved_by_uid.is_none()
            && input.actor.max_refund_minor < input.ret.refund_amount_minor
        {
            return Err(err(
                "ERR_APPROVAL_REQUIRED",
                "Ce remboursement dépasse votre plafond et doit être approuvé.",
            ));
        }
        updated.refund_idempotency_key = Some(format!("refund-{}", input.ret.id));
        updated.refunded_at = Some(input.now_iso.clone());
    }

    if input.next_status == ReturnStatus::Restocked {
        if updated.inspection_condition != InspectionCondition::Resellable {
            return Err(err(
                "ERR_NOT_RESELLABLE",
                "Seul un article inspecté comme revendable peut réintégrer le stock disponible.",
            ));
        }
        updated.restocked_at = Some(input.now_iso.clone());
        for (idx, line) in input.ret.lines.iter().enumerate() {
            restock_movements.push(StockMovement {
                id: format!("mov-ret-{}-{}", input.ret.id, idx + 1),
                organization_id: input.ret.organization_id.clone(),
                warehouse_id: input.warehouse_id.clone(),
                product_id: line.product_id.clone(),
                delta: line.quantity,
                reason: StockMovementReason::ReturnRestock,
                reference_type: StockReferenceType::Return,
                reference_id: input.ret.id.clone(),
                actor_uid: input.actor.auth_user_id.clone(),
                idempotency_key: format!("restock-{}-{}", input.ret.id, idx + 1),
                created_at: input.now_iso.clone(),
            });
        }
    }

    Ok(ProcessReturnStepResult {
        updated_return: updated,
        restock_movements,
    })
}

/// A client-side network flag is not a durable server acknowledgement:
/// the outbox is returned unchanged, never marked acked locally.
pub fn flush_outbox_batch(events: &[OutboxEvent]) -> Vec<OutboxEvent> {
    events.to_vec()
}

// --- Zones ----------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub struct UpsertDeliveryZoneInput {
    pub zone_id: Option<String>,
    pub organization_id: String,
    pub store_id: String,
    pub wilaya: String,
    pub commune: String,
    pub fee_minor: i64,
    pub free_threshold_minor: Option<i64>,
    pub min_order_minor: i64,
    pub estimated_delay_label: String,
    pub is_active: bool,
    pub existing_zones: Vec<DeliveryZone>,
    pub actor: OrganizationMember,
    pub now_iso: String,
    pub now_ms: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct UpsertDeliveryZoneResult {
    pub zone: DeliveryZone,
    pub zones: Vec<DeliveryZone>,
    pub audit_log: AuditLogEntry,
}

pub fn upsert_delivery_zone(
    input: UpsertDeliveryZoneInput,
) -> DomainResult<UpsertDeliveryZoneResult> {
    if !has_permission(Some(&input.actor), Permission::DeliveriesManageZones) {
        return Err(err(
            "ERR_FORBIDDEN",
            "Permission deliveries.manage_zones requise.",
        ));
    }
    let wilaya = input.wilaya.trim().to_string();
    let commune = if input.commune.trim().is_empty() {
        "Toutes communes".to_string()
    } else {
        input.commune.trim().to_string()
    };
    let estimated_delay_label = if input.estimated_delay_label.trim().is_empty() {
        "24–48 h".to_string()
    } else {
        input.estimated_delay_label.trim().to_string()
    };
    if wilaya.is_empty() {
        return Err(err(
            "ERR_VALIDATION",
            "La wilaya de livraison est obligatoire.",
        ));
    }
    if input.fee_minor < 0
        || input.min_order_minor < 0
        || input.free_threshold_minor.map(|v| v < 0).unwrap_or(false)
    {
        return Err(err(
            "ERR_VALIDATION",
            "Les montants de zone doivent être positifs ou nuls.",
        ));
    }

    let duplicate = input.existing_zones.iter().any(|z| {
        Some(&z.id) != input.zone_id.as_ref()
            && z.store_id == input.store_id
            && z.wilaya.to_lowercase() == wilaya.to_lowercase()
    });
    if duplicate {
        return Err(err(
            "ERR_DUPLICATE_ZONE",
            format!("Une zone pour \"{wilaya}\" existe déjà sur ce magasin."),
        ));
    }

    let existing = input
        .zone_id
        .as_ref()
        .and_then(|id| input.existing_zones.iter().find(|z| &z.id == id));
    let zone = DeliveryZone {
        id: existing
            .map(|z| z.id.clone())
            .unwrap_or_else(|| format!("zone-{}", input.now_ms)),
        organization_id: existing
            .map(|z| z.organization_id.clone())
            .unwrap_or_else(|| input.organization_id.clone()),
        store_id: existing
            .map(|z| z.store_id.clone())
            .unwrap_or_else(|| input.store_id.clone()),
        wilaya,
        commune: commune.clone(),
        fee_minor: input.fee_minor,
        free_threshold_minor: input.free_threshold_minor,
        min_order_minor: input.min_order_minor,
        estimated_delay_label,
        is_active: input.is_active,
    };

    let zones = match existing {
        Some(_) => input
            .existing_zones
            .iter()
            .map(|z| {
                if z.id == zone.id {
                    zone.clone()
                } else {
                    z.clone()
                }
            })
            .collect(),
        None => {
            let mut zones = input.existing_zones.clone();
            zones.push(zone.clone());
            zones
        }
    };

    let audit_log = AuditLogEntry {
        id: format!("aud-zone-{}-{}", zone.id, input.now_ms),
        organization_id: zone.organization_id.clone(),
        actor_uid: input.actor.auth_user_id.clone(),
        actor_role: ActorRole::from_staff(input.actor.role),
        action: if existing.is_some() {
            "delivery_zone.updated"
        } else {
            "delivery_zone.created"
        }
        .to_string(),
        entity_type: "delivery_zone".to_string(),
        entity_id: zone.id.clone(),
        summary: format!(
            "Zone {} ({}) · {} · {}",
            zone.wilaya,
            zone.commune,
            format_money_dzd(zone.fee_minor),
            if zone.is_active { "active" } else { "inactive" }
        ),
        created_at: input.now_iso.clone(),
    };

    Ok(UpsertDeliveryZoneResult {
        zone,
        zones,
        audit_log,
    })
}

// --- Members ----------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub struct UpsertOrganizationMemberInput {
    pub member_id: Option<String>,
    pub organization_id: String,
    pub display_name: String,
    pub email: String,
    pub role: StaffRole,
    pub store_ids: Vec<String>,
    pub max_discount_bps: i64,
    pub max_refund_minor: i64,
    pub is_active: bool,
    pub existing_members: Vec<OrganizationMember>,
    pub actor: OrganizationMember,
    pub now_iso: String,
    pub now_ms: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct UpsertOrganizationMemberResult {
    pub member: OrganizationMember,
    pub members: Vec<OrganizationMember>,
    pub audit_log: AuditLogEntry,
}

fn valid_email(email: &str) -> bool {
    let mut parts = email.split('@');
    let local = match parts.next() {
        Some(v) => v,
        None => return false,
    };
    let domain = match parts.next() {
        Some(v) => v,
        None => return false,
    };
    parts.next().is_none()
        && !local.is_empty()
        && !domain.is_empty()
        && domain.contains('.')
        && !domain.starts_with('.')
        && !domain.ends_with('.')
        && !email.contains(char::is_whitespace)
}

pub fn upsert_organization_member(
    input: UpsertOrganizationMemberInput,
) -> DomainResult<UpsertOrganizationMemberResult> {
    if !has_permission(Some(&input.actor), Permission::UsersManage) {
        return Err(err(
            "ERR_FORBIDDEN",
            "Permission users.manage requise pour gérer l’équipe.",
        ));
    }
    let display_name = input.display_name.trim().to_string();
    let email = input.email.trim().to_lowercase();
    if display_name.is_empty() {
        return Err(err("ERR_VALIDATION", "Le nom du membre est obligatoire."));
    }
    if email.is_empty() || !valid_email(&email) {
        return Err(err("ERR_VALIDATION", "Adresse email invalide."));
    }
    if input.role == StaffRole::Owner && input.actor.role != StaffRole::Owner {
        return Err(err(
            "ERR_FORBIDDEN",
            "Seul un Owner peut attribuer le rôle Owner.",
        ));
    }
    if input
        .existing_members
        .iter()
        .any(|m| Some(&m.id) != input.member_id.as_ref() && m.email.to_lowercase() == email)
    {
        return Err(err(
            "ERR_DUPLICATE_EMAIL",
            format!("Un membre avec l’email \"{email}\" existe déjà."),
        ));
    }

    let existing = input
        .member_id
        .as_ref()
        .and_then(|id| input.existing_members.iter().find(|m| &m.id == id));
    if let Some(existing) = existing {
        if existing.role == StaffRole::Owner && (!input.is_active || input.role != StaffRole::Owner)
        {
            let other_active_owners = input
                .existing_members
                .iter()
                .filter(|m| m.id != existing.id && m.role == StaffRole::Owner && m.is_active)
                .count();
            if other_active_owners == 0 {
                return Err(err(
                    "ERR_LAST_OWNER",
                    "Impossible de désactiver ou rétrograder le dernier Owner actif.",
                ));
            }
        }
    }

    let max_discount_bps = input.max_discount_bps.clamp(0, 5000);
    let max_refund_minor = input.max_refund_minor.max(0);

    let member = OrganizationMember {
        id: existing
            .map(|m| m.id.clone())
            .unwrap_or_else(|| format!("mem-{}", input.now_ms)),
        organization_id: existing
            .map(|m| m.organization_id.clone())
            .unwrap_or_else(|| input.organization_id.clone()),
        auth_user_id: existing.map(|m| m.auth_user_id.clone()).unwrap_or_default(),
        display_name: display_name.clone(),
        email,
        role: input.role,
        store_ids: if !input.store_ids.is_empty() {
            input.store_ids.clone()
        } else {
            existing.map(|m| m.store_ids.clone()).unwrap_or_default()
        },
        max_discount_bps,
        max_refund_minor,
        is_active: input.is_active,
        updated_at: existing.and_then(|m| m.updated_at.clone()),
    };

    let members = match existing {
        Some(_) => input
            .existing_members
            .iter()
            .map(|m| {
                if m.id == member.id {
                    member.clone()
                } else {
                    m.clone()
                }
            })
            .collect(),
        None => {
            let mut members = input.existing_members.clone();
            members.push(member.clone());
            members
        }
    };

    let pct = member.max_discount_bps / 100;
    let audit_log = AuditLogEntry {
        id: format!("aud-mem-{}-{}", member.id, input.now_ms),
        organization_id: member.organization_id.clone(),
        actor_uid: input.actor.auth_user_id.clone(),
        actor_role: ActorRole::from_staff(input.actor.role),
        action: if existing.is_some() {
            "member.updated"
        } else {
            "member.created"
        }
        .to_string(),
        entity_type: "member".to_string(),
        entity_id: member.id.clone(),
        summary: format!(
            "{} ({}) · remise max {}% · {}",
            member.display_name,
            member.role.as_str(),
            pct,
            if member.is_active {
                "actif"
            } else {
                "suspendu"
            }
        ),
        created_at: input.now_iso.clone(),
    };

    Ok(UpsertOrganizationMemberResult {
        member,
        members,
        audit_log,
    })
}

// --- Customer addresses -----------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub struct CustomerAddressPayload {
    pub label: String,
    pub wilaya: String,
    pub commune: String,
    pub address_line: String,
    pub landmark: Option<String>,
}

pub fn add_customer_address(
    addresses: &[CustomerAddress],
    payload: CustomerAddressPayload,
    now_ms: i64,
) -> DomainResult<Vec<CustomerAddress>> {
    let label = payload.label.trim().to_string();
    let wilaya = payload.wilaya.trim().to_string();
    let commune = payload.commune.trim().to_string();
    let address_line = payload.address_line.trim().to_string();
    if label.is_empty() || wilaya.is_empty() || commune.is_empty() || address_line.is_empty() {
        return Err(err(
            "ERR_VALIDATION",
            "Libellé, wilaya, commune et adresse sont obligatoires.",
        ));
    }
    let mut next = addresses.to_vec();
    next.push(CustomerAddress {
        id: format!("addr-{now_ms}"),
        label,
        wilaya,
        commune,
        address_line,
        landmark: payload
            .landmark
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty()),
    });
    Ok(next)
}

pub fn remove_customer_address(
    addresses: &[CustomerAddress],
    address_id: &str,
) -> Vec<CustomerAddress> {
    addresses
        .iter()
        .filter(|a| a.id != address_id)
        .cloned()
        .collect()
}

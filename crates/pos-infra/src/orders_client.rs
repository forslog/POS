//! Web orders / deliveries / COD client for the native desktop app.
//!
//! Same tables and RPCs as the web app (see `src/App.tsx`):
//! `pos_transition_web_order`, `pos_assign_web_order_courier`,
//! `pos_transition_web_delivery`, `pos_record_cod_collection`
//! (+ signature upload to the `delivery-proofs` bucket) and
//! `pos_reconcile_courier_cod`. Row mapping mirrors the TS mappers.

use crate::supabase::*;
use pos_core::types::*;
use serde_json::{json, Value};
use std::collections::HashMap;

#[derive(Debug, Clone, Default)]
pub struct OrdersData {
    pub members: Vec<OrganizationMember>,
    pub orders: Vec<WebOrder>,
    pub collections: Vec<CodCollection>,
    pub reconciliations: Vec<CourierReconciliation>,
    pub zones: Vec<DeliveryZone>,
}

#[derive(Debug, Clone)]
pub struct CodRpcOutcome {
    pub collection: CodCollection,
    pub order_status: Option<OrderStatus>,
    pub delivery_status: Option<DeliveryStatus>,
    pub payment_status: Option<PaymentStatus>,
    pub cod_collected_minor: Option<i64>,
}

fn num(row: &Value, key: &str) -> Option<i64> {
    row.get(key).and_then(Value::as_i64).or_else(|| {
        row.get(key)
            .and_then(Value::as_f64)
            .map(|f| f.round() as i64)
    })
}

fn member_name(members: &[OrganizationMember], uid: &str) -> String {
    members
        .iter()
        .find(|m| m.auth_user_id == uid)
        .map(|m| m.display_name.clone())
        .unwrap_or_default()
}

impl Client {
    pub async fn load_org_members(
        &mut self,
        organization_id: &str,
    ) -> ApiResult<Vec<OrganizationMember>> {
        let rows = self
            .get_paged(
                "organization_members",
                &[
                    (
                        "select",
                        "id,organization_id,firebase_uid,display_name,email,role,max_discount_bps,max_refund_minor,is_active,status,updated_at"
                            .to_string(),
                    ),
                    ("organization_id", format!("eq.{organization_id}")),
                    ("is_active", "eq.true".to_string()),
                    ("status", "eq.active".to_string()),
                    ("order", "display_name.asc".to_string()),
                ],
                500,
            )
            .await?;
        Ok(parse_memberships(&rows))
    }

    pub async fn load_orders_workspace(
        &mut self,
        organization_id: &str,
        store_ids: &[String],
    ) -> ApiResult<OrdersData> {
        let members = self.load_org_members(organization_id).await?;
        let order_rows = self
            .get_paged(
                "web_orders",
                &[
                    ("select", "*".to_string()),
                    ("organization_id", format!("eq.{organization_id}")),
                    ("order", "created_at.desc".to_string()),
                ],
                1000,
            )
            .await?;
        let line_rows = self
            .get_paged(
                "web_order_lines",
                &[
                    ("select", "*".to_string()),
                    ("organization_id", format!("eq.{organization_id}")),
                ],
                5000,
            )
            .await?;
        let event_rows = self
            .get_paged(
                "web_order_tracking_events",
                &[
                    ("select", "*".to_string()),
                    ("organization_id", format!("eq.{organization_id}")),
                    ("order", "occurred_at.asc".to_string()),
                ],
                5000,
            )
            .await?;
        let collection_rows = self
            .get_paged(
                "cod_collections",
                &[
                    ("select", "*".to_string()),
                    ("organization_id", format!("eq.{organization_id}")),
                    ("order", "collected_at.desc".to_string()),
                ],
                1000,
            )
            .await?;
        let reconciliation_rows = self
            .get_paged(
                "courier_reconciliations",
                &[
                    ("select", "*".to_string()),
                    ("organization_id", format!("eq.{organization_id}")),
                    ("order", "created_at.desc".to_string()),
                ],
                500,
            )
            .await?;
        let zone_rows = self
            .get_paged(
                "delivery_zones",
                &[
                    ("select", "*".to_string()),
                    ("organization_id", format!("eq.{organization_id}")),
                    ("order", "name.asc".to_string()),
                ],
                500,
            )
            .await?;

        let orders = parse_orders(&order_rows, &line_rows, &event_rows, &members);
        let collections = parse_collections(&collection_rows, &orders, &members);
        let reconciliations = parse_reconciliations(&reconciliation_rows, &members);
        let zones = parse_zones(&zone_rows, organization_id, store_ids);
        Ok(OrdersData {
            members,
            orders,
            collections,
            reconciliations,
            zones,
        })
    }

    pub async fn transition_web_order(
        &mut self,
        order_id: &str,
        next_status: OrderStatus,
        note: Option<&str>,
    ) -> ApiResult<()> {
        let mut body = json!({
            "p_order_id": order_id,
            "p_next_status": next_status.as_str(),
        });
        if let Some(note) = note.filter(|n| !n.trim().is_empty()) {
            body["p_note"] = json!(note);
        }
        self.rpc("pos_transition_web_order", body).await?;
        Ok(())
    }

    pub async fn assign_courier(&mut self, order_id: &str, courier_uid: &str) -> ApiResult<()> {
        let body = json!({
            "p_order_id": order_id,
            "p_courier_uid": courier_uid,
        });
        self.rpc("pos_assign_web_order_courier", body).await?;
        Ok(())
    }

    pub async fn transition_web_delivery(
        &mut self,
        order_id: &str,
        next_status: DeliveryStatus,
        note: Option<&str>,
    ) -> ApiResult<()> {
        let mut body = json!({
            "p_order_id": order_id,
            "p_next_delivery_status": next_status.as_str(),
        });
        if let Some(note) = note.filter(|n| !n.trim().is_empty()) {
            body["p_note"] = json!(note);
        }
        self.rpc("pos_transition_web_delivery", body).await?;
        Ok(())
    }

    /// Uploads the PNG signature proof to the `delivery-proofs`
    /// bucket. Mirrors the web upload: an "already exists" conflict
    /// for the same idempotency path is treated as success.
    pub async fn upload_signature(&mut self, path: &str, png_bytes: Vec<u8>) -> ApiResult<()> {
        // Refresh the access token proactively if needed via the
        // normal request path is complex for binary bodies; the
        // stored token is refreshed by JSON calls, and a 401 here
        // surfaces as a business error asking to retry.
        let config = self.config();
        let url = format!(
            "{}/storage/v1/object/delivery-proofs/{}",
            config.base_url.trim_end_matches('/'),
            path
        );
        let response = self
            .http()
            .post(&url)
            .header("apikey", &config.publishable_key)
            .header("Authorization", format!("Bearer {}", self.access_token()))
            .header("Content-Type", "image/png")
            .header("x-upsert", "false")
            .body(png_bytes)
            .send()
            .await;
        let response = match response {
            Ok(r) => r,
            Err(err) => return Err(ApiError::Network(err.to_string())),
        };
        let status = response.status();
        if status.is_success() {
            return Ok(());
        }
        let text = response.text().await.unwrap_or_default();
        let lower = text.to_lowercase();
        if lower.contains("already exists") || lower.contains("duplicate") {
            return Ok(());
        }
        let message = extract_message_pub(&text)
            .unwrap_or_else(|| format!("Upload signature refusé (HTTP {}).", status.as_u16()));
        Err(ApiError::Business(message))
    }

    pub async fn record_cod_collection(
        &mut self,
        order_id: &str,
        amount_minor: i64,
        recipient_name: &str,
        otp: &str,
        signature_path: &str,
        device_id: &str,
        idempotency_key: &str,
    ) -> ApiResult<CodRpcOutcome> {
        let body = json!({
            "p_order_id": order_id,
            "p_amount_minor": amount_minor,
            "p_recipient_name": recipient_name.trim(),
            "p_otp": otp,
            "p_signature_path": signature_path,
            "p_device_id": device_id,
            "p_idempotency_key": idempotency_key,
        });
        let row = self.rpc("pos_record_cod_collection", body).await?;
        parse_cod_response(&row, order_id)
    }

    pub async fn reconcile_courier_cod(
        &mut self,
        organization_id: &str,
        store_id: &str,
        courier_uid: &str,
        handed_over_minor: i64,
        justification: Option<String>,
        idempotency_key: &str,
    ) -> ApiResult<CourierReconciliation> {
        let body = json!({
            "p_organization_id": organization_id,
            "p_store_id": store_id,
            "p_courier_uid": courier_uid,
            "p_handed_over_minor": handed_over_minor,
            "p_justification": justification,
            "p_idempotency_key": idempotency_key,
        });
        let row = self.rpc("pos_reconcile_courier_cod", body).await?;
        parse_reconciliation_response(&row)
    }
}

fn extract_message_pub(text: &str) -> Option<String> {
    let value: Value = serde_json::from_str(text).ok()?;
    value
        .get("message")
        .and_then(Value::as_str)
        .or_else(|| value.get("error").and_then(Value::as_str))
        .map(|s| s.to_string())
}

// ---- Row mapping (mirrors src/App.tsx) ----

pub fn parse_orders(
    order_rows: &[Value],
    line_rows: &[Value],
    event_rows: &[Value],
    members: &[OrganizationMember],
) -> Vec<WebOrder> {
    let mut lines_by_order: HashMap<String, Vec<WebOrderLine>> = HashMap::new();
    for line in line_rows {
        let order_id = get_str(line, "order_id").unwrap_or_default();
        lines_by_order
            .entry(order_id)
            .or_default()
            .push(WebOrderLine {
                id: get_str(line, "id").unwrap_or_default(),
                product_id: get_str(line, "product_id").unwrap_or_default(),
                snapshot_name: get_str(line, "name_snapshot").unwrap_or_default(),
                snapshot_sku: get_str(line, "sku_snapshot").unwrap_or_default(),
                unit_price_minor: num(line, "unit_price_minor").unwrap_or(0),
                quantity: line.get("quantity").and_then(Value::as_f64).unwrap_or(0.0),
                line_total_minor: num(line, "line_total_minor").unwrap_or(0),
            });
    }
    let mut events_by_order: HashMap<String, Vec<OrderTimelineEntry>> = HashMap::new();
    for event in event_rows {
        let order_id = get_str(event, "order_id").unwrap_or_default();
        let note = get_str(event, "description").unwrap_or_default();
        let dimension =
            if get_str(event, "event_type").as_deref() == Some("delivery_status_changed") {
                TimelineDimension::Delivery
            } else {
                TimelineDimension::Order
            };
        let actor_uid = get_str(event, "actor_uid").unwrap_or_default();
        events_by_order
            .entry(order_id.clone())
            .or_default()
            .push(OrderTimelineEntry {
                id: get_str(event, "id").unwrap_or_default(),
                timestamp: get_str(event, "occurred_at").unwrap_or_default(),
                actor_name: member_name(members, &actor_uid),
                actor_uid,
                dimension,
                from_state: String::new(),
                to_state: get_str(event, "delivery_status")
                    .or_else(|| get_str(event, "order_status"))
                    .unwrap_or_default(),
                note: if note.is_empty() { None } else { Some(note) },
            });
    }

    order_rows
        .iter()
        .filter_map(|row| {
            let id = get_str(row, "id")?;
            let customer = row.get("customer_snapshot").cloned().unwrap_or(Value::Null);
            let address = row.get("address_snapshot").cloned().unwrap_or(Value::Null);
            let snap = |src: &Value, key: &str| {
                src.get(key)
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string()
            };
            let assigned_uid = get_str(row, "assigned_courier_uid").filter(|v| !v.is_empty());
            Some(WebOrder {
                id: id.clone(),
                order_number: get_str(row, "order_number").unwrap_or_default(),
                tracking_token: String::new(),
                organization_id: get_str(row, "organization_id").unwrap_or_default(),
                store_id: get_str(row, "store_id").unwrap_or_default(),
                customer_uid: get_str(row, "customer_uid").filter(|v| !v.is_empty()),
                customer_name: snap(&customer, "name"),
                customer_phone: {
                    let phone = snap(&customer, "phone");
                    if phone.is_empty() {
                        snap(&address, "phone")
                    } else {
                        phone
                    }
                },
                wilaya: snap(&address, "wilaya"),
                commune: snap(&address, "commune"),
                address_line: snap(&address, "address_line"),
                landmark: get_str(&address, "landmark"),
                fulfillment_mode: if get_str(row, "fulfillment_mode").as_deref()
                    == Some("click_and_collect")
                {
                    FulfillmentMode::ClickAndCollect
                } else {
                    FulfillmentMode::HomeDelivery
                },
                payment_method: "cash_on_delivery".to_string(),
                order_status: OrderStatus::from_str(
                    get_str(row, "status").as_deref().unwrap_or(""),
                )
                .unwrap_or(OrderStatus::Draft),
                delivery_status: DeliveryStatus::from_str(
                    get_str(row, "delivery_status").as_deref().unwrap_or(""),
                )
                .unwrap_or(DeliveryStatus::NotScheduled),
                payment_status: PaymentStatus::from_str(
                    get_str(row, "payment_status").as_deref().unwrap_or(""),
                )
                .unwrap_or(PaymentStatus::PendingCollection),
                assigned_courier_name: assigned_uid
                    .as_ref()
                    .map(|uid| member_name(members, uid))
                    .filter(|n| !n.is_empty()),
                assigned_courier_uid: assigned_uid,
                subtotal_minor: num(row, "subtotal_minor").unwrap_or(0),
                discount_minor: num(row, "discount_minor").unwrap_or(0),
                delivery_fee_minor: num(row, "delivery_fee_minor")
                    .or_else(|| num(row, "shipping_minor"))
                    .unwrap_or(0),
                total_minor: num(row, "total_minor").unwrap_or(0),
                cod_collected_minor: Some(num(row, "cod_collected_minor").unwrap_or(0)),
                currency: "DZD".to_string(),
                lines: lines_by_order.remove(&id).unwrap_or_default(),
                timeline: events_by_order.remove(&id).unwrap_or_default(),
                attempts: Vec::new(),
                delivery_otp: String::new(),
                idempotency_key: get_str(row, "idempotency_key").unwrap_or_default(),
                created_at: get_str(row, "created_at").unwrap_or_default(),
                updated_at: get_str(row, "updated_at").unwrap_or_default(),
                sync_state: SyncState::Synced,
            })
        })
        .collect()
}

pub fn parse_collections(
    rows: &[Value],
    orders: &[WebOrder],
    members: &[OrganizationMember],
) -> Vec<CodCollection> {
    rows.iter()
        .map(|row| {
            let courier_uid = get_str(row, "courier_uid").unwrap_or_default();
            let order_id = get_str(row, "order_id").unwrap_or_default();
            CodCollection {
                id: get_str(row, "id").unwrap_or_default(),
                organization_id: get_str(row, "organization_id").unwrap_or_default(),
                store_id: get_str(row, "store_id").unwrap_or_default(),
                order_number: orders
                    .iter()
                    .find(|o| o.id == order_id)
                    .map(|o| o.order_number.clone())
                    .unwrap_or_default(),
                order_id,
                courier_name: member_name(members, &courier_uid),
                courier_uid,
                device_id: get_str(row, "device_id").unwrap_or_default(),
                amount_minor: num(row, "amount_minor").unwrap_or(0),
                idempotency_key: get_str(row, "idempotency_key").unwrap_or_default(),
                payload_hash: get_str(row, "payload_hash").unwrap_or_default(),
                reconciled: row
                    .get("reconciliation_id")
                    .map(|v| !v.is_null())
                    .unwrap_or(false),
                reconciliation_id: get_str(row, "reconciliation_id"),
                collected_at: get_str(row, "collected_at").unwrap_or_default(),
                recipient_name: get_str(row, "recipient_name"),
                recorded_by_uid: get_str(row, "recorded_by_uid"),
                signature_storage_path: get_str(row, "signature_storage_path"),
                signature_url: None,
            }
        })
        .collect()
}

pub fn parse_reconciliations(
    rows: &[Value],
    members: &[OrganizationMember],
) -> Vec<CourierReconciliation> {
    rows.iter()
        .map(|row| parse_reconciliation_row(row, members))
        .collect()
}

fn parse_reconciliation_row(row: &Value, members: &[OrganizationMember]) -> CourierReconciliation {
    let courier_uid = get_str(row, "courier_uid").unwrap_or_default();
    CourierReconciliation {
        id: get_str(row, "id").unwrap_or_default(),
        organization_id: get_str(row, "organization_id").unwrap_or_default(),
        store_id: get_str(row, "store_id").unwrap_or_default(),
        courier_name: member_name(members, &courier_uid),
        courier_uid,
        expected_minor: num(row, "expected_minor").unwrap_or(0),
        handed_over_minor: num(row, "handed_over_minor").unwrap_or(0),
        variance_minor: num(row, "variance_minor").unwrap_or(0),
        justification: get_str(row, "justification"),
        verified_by_uid: get_str(row, "verified_by_uid").unwrap_or_default(),
        collection_ids: row
            .get("collection_ids")
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(Value::as_str)
                    .map(|s| s.to_string())
                    .collect()
            })
            .unwrap_or_default(),
        created_at: get_str(row, "created_at").unwrap_or_default(),
    }
}

fn parse_reconciliation_response(row: &Value) -> ApiResult<CourierReconciliation> {
    Ok(CourierReconciliation {
        id: req_str(row, "id")?,
        organization_id: req_str(row, "organization_id")?,
        store_id: req_str(row, "store_id")?,
        courier_uid: req_str(row, "courier_uid")?,
        courier_name: String::new(),
        expected_minor: req_num(row, "expected_minor")?,
        handed_over_minor: req_num(row, "handed_over_minor")?,
        variance_minor: req_num(row, "variance_minor")?,
        justification: get_str(row, "justification"),
        verified_by_uid: req_str(row, "verified_by_uid")?,
        collection_ids: row
            .get("collection_ids")
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(Value::as_str)
                    .map(|s| s.to_string())
                    .collect()
            })
            .unwrap_or_default(),
        created_at: get_str(row, "created_at").unwrap_or_default(),
    })
}

pub fn parse_zones(
    rows: &[Value],
    organization_id: &str,
    store_ids: &[String],
) -> Vec<DeliveryZone> {
    let mapped: Vec<DeliveryZone> = rows
        .iter()
        .map(|row| {
            let regions = row
                .get("regions")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let wilaya = regions
                .first()
                .and_then(Value::as_str)
                .map(|s| s.to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| get_str(row, "name").unwrap_or_default());
            let commune = regions
                .get(1)
                .and_then(Value::as_str)
                .map(|s| s.to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "Toutes communes".to_string());
            DeliveryZone {
                id: get_str(row, "id").unwrap_or_default(),
                organization_id: get_str(row, "organization_id")
                    .unwrap_or_else(|| organization_id.to_string()),
                store_id: String::new(),
                wilaya,
                commune,
                fee_minor: num(row, "price_minor").unwrap_or(0),
                free_threshold_minor: num(row, "free_threshold_minor"),
                min_order_minor: num(row, "min_order_minor").unwrap_or(0),
                estimated_delay_label: get_str(row, "estimated_delay_label")
                    .unwrap_or_else(|| "1–3 jours".to_string()),
                is_active: row
                    .get("is_active")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
            }
        })
        .collect();
    // The web app fans every zone out to every store (zones table has
    // no store column); keep the same semantics.
    let mut out = Vec::new();
    for store_id in store_ids {
        for zone in &mapped {
            let mut z = zone.clone();
            z.store_id = store_id.clone();
            out.push(z);
        }
    }
    out
}

pub fn parse_cod_response(row: &Value, order_id: &str) -> ApiResult<CodRpcOutcome> {
    if row.get("ok").and_then(Value::as_bool) != Some(true) {
        let code = get_str(row, "error").unwrap_or_else(|| "cod_collection_rejected".to_string());
        let message = match code.as_str() {
            "delivery_otp_invalid" => {
                "Code OTP incorrect. Vérifiez le code communiqué par le client.".to_string()
            }
            "delivery_otp_locked" => {
                "Trop de codes incorrects. Réessayez après le délai de sécurité.".to_string()
            }
            other => other.to_string(),
        };
        return Err(ApiError::Business(message));
    }
    let collection_row = row.get("collection").cloned().unwrap_or(Value::Null);
    let order_row = row.get("order").cloned().unwrap_or(Value::Null);
    let collection = CodCollection {
        id: get_str(&collection_row, "id").unwrap_or_default(),
        organization_id: get_str(&collection_row, "organization_id").unwrap_or_default(),
        store_id: get_str(&collection_row, "store_id").unwrap_or_default(),
        order_id: order_id.to_string(),
        order_number: String::new(),
        courier_uid: get_str(&collection_row, "courier_uid").unwrap_or_default(),
        courier_name: String::new(),
        device_id: get_str(&collection_row, "device_id").unwrap_or_default(),
        amount_minor: num(&collection_row, "amount_minor").unwrap_or(0),
        idempotency_key: get_str(&collection_row, "idempotency_key").unwrap_or_default(),
        payload_hash: get_str(&collection_row, "payload_hash").unwrap_or_default(),
        reconciled: collection_row
            .get("reconciliation_id")
            .map(|v| !v.is_null())
            .unwrap_or(false),
        reconciliation_id: get_str(&collection_row, "reconciliation_id"),
        collected_at: get_str(&collection_row, "collected_at").unwrap_or_default(),
        recipient_name: get_str(&collection_row, "recipient_name"),
        recorded_by_uid: get_str(&collection_row, "recorded_by_uid"),
        signature_storage_path: get_str(&collection_row, "signature_storage_path"),
        signature_url: None,
    };
    Ok(CodRpcOutcome {
        collection,
        order_status: get_str(&order_row, "status").and_then(|s| OrderStatus::from_str(&s)),
        delivery_status: get_str(&order_row, "delivery_status")
            .and_then(|s| DeliveryStatus::from_str(&s)),
        payment_status: get_str(&order_row, "payment_status")
            .and_then(|s| PaymentStatus::from_str(&s)),
        cod_collected_minor: num(&order_row, "cod_collected_minor"),
    })
}

/// Rasterizes signature strokes (relative (x, y) points on a
/// 560×150 pad) to PNG bytes for the COD proof upload.
/// Runs in the backend worker, never on the UI thread.
pub fn strokes_to_png(strokes: &[Vec<(f32, f32)>]) -> Option<Vec<u8>> {
    let has_draw = strokes.iter().any(|s| s.len() > 1);
    if !has_draw {
        return None;
    }
    let (width, height) = (620u32, 165u32);
    let (pad_w, pad_h) = (560.0f32, 150.0f32);
    let mut buffer = image::RgbaImage::from_pixel(width, height, image::Rgba([255, 255, 255, 255]));
    let plot = |x: f32, y: f32, buffer: &mut image::RgbaImage| {
        let px = (x * width as f32 / pad_w) as i32;
        let py = (y * height as f32 / pad_h) as i32;
        for dy in -1i32..=1 {
            for dx in -1i32..=1 {
                let (qx, qy) = (px + dx, py + dy);
                if qx >= 0 && qy >= 0 && (qx as u32) < width && (qy as u32) < height {
                    buffer.put_pixel(qx as u32, qy as u32, image::Rgba([0, 0, 0, 255]));
                }
            }
        }
    };
    for stroke in strokes {
        for pair in stroke.windows(2) {
            let (a, b) = (pair[0], pair[1]);
            let steps = (((b.0 - a.0).abs()).max((b.1 - a.1).abs()) * 2.0) as i32;
            for i in 0..=steps.max(1) {
                let t = i as f32 / steps.max(1) as f32;
                plot(a.0 + (b.0 - a.0) * t, a.1 + (b.1 - a.1) * t, &mut buffer);
            }
        }
    }
    let mut cursor = std::io::Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(buffer)
        .write_to(&mut cursor, image::ImageFormat::Png)
        .ok()?;
    Some(cursor.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn member() -> OrganizationMember {
        OrganizationMember {
            id: "m1".into(),
            organization_id: "org".into(),
            auth_user_id: "uid-courier".into(),
            display_name: "Karim Livreur".into(),
            email: "k@test.dz".into(),
            role: StaffRole::Courier,
            store_ids: vec![],
            max_discount_bps: 0,
            max_refund_minor: 0,
            is_active: true,
            updated_at: None,
        }
    }

    #[test]
    fn parse_orders_maps_snapshots_lines_and_timeline() {
        let members = vec![member()];
        let orders = vec![json!({
            "id": "o1", "order_number": "CMD-1", "organization_id": "org", "store_id": "st1",
            "customer_uid": null,
            "customer_snapshot": {"name": "Meriem", "phone": "0551"},
            "address_snapshot": {"wilaya": "Alger", "commune": "Hydra", "address_line": "12 rue", "phone": "0551"},
            "fulfillment_mode": "home_delivery",
            "status": "accepted", "delivery_status": "assigned", "payment_status": "pending_collection",
            "assigned_courier_uid": "uid-courier",
            "subtotal_minor": 100000, "discount_minor": 0, "delivery_fee_minor": 40000,
            "shipping_minor": 40000, "total_minor": 140000, "cod_collected_minor": 0,
            "idempotency_key": "ik1", "created_at": "2026-12-14T09:00:00Z", "updated_at": "2026-12-14T09:30:00Z"
        })];
        let lines = vec![json!({
            "id": "l1", "order_id": "o1", "product_id": "p1", "name_snapshot": "Mitigeur",
            "sku_snapshot": "SKU-1", "unit_price_minor": 100000, "quantity": 1, "line_total_minor": 100000
        })];
        let events = vec![json!({
            "id": "e1", "order_id": "o1", "actor_uid": "uid-courier",
            "event_type": "delivery_status_changed", "delivery_status": "assigned",
            "order_status": "accepted", "description": "Affectée à Karim", "occurred_at": "2026-12-14T09:30:00Z"
        })];
        let parsed = parse_orders(&orders, &lines, &events, &members);
        assert_eq!(parsed.len(), 1);
        let o = &parsed[0];
        assert_eq!(o.customer_name, "Meriem");
        assert_eq!(o.assigned_courier_name.as_deref(), Some("Karim Livreur"));
        assert_eq!(o.delivery_fee_minor, 40_000);
        assert_eq!(o.lines[0].snapshot_name, "Mitigeur");
        assert_eq!(o.timeline[0].dimension, TimelineDimension::Delivery);
        assert_eq!(o.timeline[0].actor_name, "Karim Livreur");
        assert_eq!(o.order_status, OrderStatus::Accepted);
    }

    #[test]
    fn parse_zones_fans_out_per_store() {
        let rows = vec![json!({
            "id": "z1", "organization_id": "org", "name": "Alger", "regions": ["Alger", "Hydra"],
            "price_minor": 40000, "is_active": true
        })];
        let zones = parse_zones(&rows, "org", &["st1".into(), "st2".into()]);
        assert_eq!(zones.len(), 2);
        assert_eq!(zones[0].wilaya, "Alger");
        assert_eq!(zones[0].commune, "Hydra");
        assert_eq!(zones[1].store_id, "st2");
        assert_eq!(zones[0].estimated_delay_label, "1–3 jours");
    }

    #[test]
    fn parse_cod_response_ok_and_otp_error() {
        let ok = json!({
            "ok": true,
            "collection": {"id": "c1", "organization_id": "org", "store_id": "st",
                           "courier_uid": "uid-courier", "device_id": "d1",
                           "amount_minor": 140000, "idempotency_key": "ik",
                           "payload_hash": "h", "reconciliation_id": null,
                           "collected_at": "2026-12-14T11:00:00Z", "recipient_name": "Meriem",
                           "recorded_by_uid": "uid-courier", "signature_storage_path": "org/o1/ik.png"},
            "order": {"status": "completed", "delivery_status": "delivered",
                      "payment_status": "collected", "cod_collected_minor": 140000}
        });
        let outcome = parse_cod_response(&ok, "o1").expect("ok");
        assert_eq!(outcome.collection.amount_minor, 140_000);
        assert_eq!(outcome.payment_status, Some(PaymentStatus::Collected));
        assert_eq!(outcome.delivery_status, Some(DeliveryStatus::Delivered));

        let bad = json!({"ok": false, "error": "delivery_otp_invalid"});
        let err = parse_cod_response(&bad, "o1").unwrap_err();
        assert!(err.to_string().contains("OTP incorrect"));
    }
}

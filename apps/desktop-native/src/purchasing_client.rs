//! Purchasing client: suppliers, purchase orders, delivery zones and
//! organization members. Same RPCs as the web app (`pos_create_supplier`,
//! `pos_update_supplier`, `pos_create_purchase_order`,
//! `pos_update_purchase_order`, `pos_cancel_purchase_order`,
//! `pos_receive_purchase_order`, `pos_upsert_delivery_zone`,
//! `pos_update_organization_member`) with idempotency keys, mirroring
//! the handlers in `src/App.tsx`. Row mapping mirrors
//! `mapSupplierRows` / `mapPurchaseOrderRows`.

use crate::supabase::*;
use pos_core::types::*;
use serde_json::{json, Value};

#[derive(Debug, Clone, Default)]
pub struct PurchasingData {
    pub suppliers: Vec<Supplier>,
    pub purchase_orders: Vec<PurchaseOrder>,
    pub all_sales: Vec<Sale>,
}

#[derive(Debug, Clone, Default)]
pub struct SupplierPayload {
    pub name: String,
    pub contact_name: String,
    pub phone: String,
    pub email: String,
    pub wilaya: String,
    pub nif: Option<String>,
    pub is_active: bool,
}

#[derive(Debug, Clone, Default)]
pub struct ZonePayload {
    pub zone_id: Option<String>,
    pub wilaya: String,
    pub commune: String,
    pub fee_minor: i64,
    pub free_threshold_minor: Option<i64>,
    pub min_order_minor: i64,
    pub estimated_delay_label: String,
    pub is_active: bool,
}

impl Client {
    pub async fn load_purchasing(&mut self, organization_id: &str) -> ApiResult<PurchasingData> {
        let supplier_rows = self
            .get_paged(
                "suppliers",
                &[
                    ("select", "*".to_string()),
                    ("organization_id", format!("eq.{organization_id}")),
                    ("order", "name.asc".to_string()),
                ],
                500,
            )
            .await?;
        let po_rows = self
            .get_paged(
                "purchase_orders",
                &[
                    ("select", "*,purchase_order_lines(*)".to_string()),
                    ("organization_id", format!("eq.{organization_id}")),
                    ("order", "created_at.desc".to_string()),
                ],
                500,
            )
            .await?;
        let sale_rows = self
            .get_paged(
                "sales",
                &[
                    ("select", "*,sale_lines(*)".to_string()),
                    ("organization_id", format!("eq.{organization_id}")),
                    ("status", "eq.completed".to_string()),
                    ("order", "created_at.desc".to_string()),
                ],
                2000,
            )
            .await?;
        let suppliers = parse_suppliers(&supplier_rows);
        let purchase_orders = parse_purchase_orders(&po_rows, &suppliers);
        let all_sales = sale_rows.iter().map(sale_from_table_row).collect();
        Ok(PurchasingData {
            suppliers,
            purchase_orders,
            all_sales,
        })
    }

    pub async fn create_supplier(&mut self, body: Value) -> ApiResult<()> {
        self.rpc("pos_create_supplier", body).await?;
        Ok(())
    }

    pub async fn update_supplier(&mut self, body: Value) -> ApiResult<()> {
        self.rpc("pos_update_supplier", body).await?;
        Ok(())
    }

    pub async fn create_purchase_order(&mut self, body: Value) -> ApiResult<()> {
        self.rpc("pos_create_purchase_order", body).await?;
        Ok(())
    }

    pub async fn update_purchase_order(&mut self, body: Value) -> ApiResult<()> {
        self.rpc("pos_update_purchase_order", body).await?;
        Ok(())
    }

    pub async fn cancel_purchase_order(&mut self, body: Value) -> ApiResult<()> {
        self.rpc("pos_cancel_purchase_order", body).await?;
        Ok(())
    }

    pub async fn receive_purchase_order(&mut self, body: Value) -> ApiResult<()> {
        self.rpc("pos_receive_purchase_order", body).await?;
        Ok(())
    }

    pub async fn upsert_delivery_zone(&mut self, body: Value) -> ApiResult<()> {
        self.rpc("pos_upsert_delivery_zone", body).await?;
        Ok(())
    }

    pub async fn update_organization_member(&mut self, body: Value) -> ApiResult<()> {
        self.rpc("pos_update_organization_member", body).await?;
        Ok(())
    }
}

// ---- Request builders (pure, unit-tested) ----

pub fn build_create_supplier_body(
    organization_id: &str,
    payload: &SupplierPayload,
    idempotency_key: &str,
) -> Value {
    json!({
        "p_request": {
            "organization_id": organization_id,
            "name": payload.name.trim(),
            "contact_name": payload.contact_name.trim(),
            "phone": payload.phone.trim(),
            "email": payload.email.trim(),
            "wilaya": payload.wilaya.trim(),
            "tax_number": payload.nif.as_deref().map(str::trim).filter(|v| !v.is_empty()),
            "idempotency_key": idempotency_key,
        }
    })
}

pub fn build_update_supplier_body(
    organization_id: &str,
    supplier_id: &str,
    expected_updated_at: Option<&str>,
    payload: &SupplierPayload,
    idempotency_key: &str,
) -> Value {
    json!({
        "p_request": {
            "organization_id": organization_id,
            "supplier_id": supplier_id,
            "expected_updated_at": expected_updated_at,
            "name": payload.name.trim(),
            "contact_name": payload.contact_name.trim(),
            "phone": payload.phone.trim(),
            "email": payload.email.trim(),
            "wilaya": payload.wilaya.trim(),
            "tax_number": payload.nif.as_deref().map(str::trim).filter(|v| !v.is_empty()),
            "is_active": payload.is_active,
            "idempotency_key": idempotency_key,
        }
    })
}

pub fn build_create_purchase_order_body(
    organization_id: &str,
    store_id: &str,
    warehouse_id: &str,
    supplier_id: &str,
    product_id: &str,
    quantity: f64,
    unit_cost_minor: i64,
    note: Option<&str>,
    idempotency_key: &str,
) -> Value {
    json!({
        "p_request": {
            "organization_id": organization_id,
            "store_id": store_id,
            "warehouse_id": warehouse_id,
            "supplier_id": supplier_id,
            "product_id": product_id,
            "quantity": quantity,
            "unit_cost_minor": unit_cost_minor,
            "note": note.map(str::trim).filter(|v| !v.is_empty()),
            "idempotency_key": idempotency_key,
        }
    })
}

pub fn build_update_purchase_order_body(
    organization_id: &str,
    purchase_order_id: &str,
    supplier_id: &str,
    expected_updated_at: Option<&str>,
    note: Option<&str>,
    lines: &[(String, f64, i64)],
    idempotency_key: &str,
) -> Value {
    let mut sorted: Vec<(String, f64, i64)> = lines.to_vec();
    sorted.sort_by(|a, b| a.0.cmp(&b.0));
    let items: Vec<Value> = sorted
        .iter()
        .map(|(lid, qty, cost)| {
            json!({
                "purchase_order_line_id": lid,
                "quantity": serde_json::Number::from_f64(*qty)
                    .unwrap_or_else(|| serde_json::Number::from(0)),
                "unit_cost_minor": cost,
            })
        })
        .collect();
    json!({
        "p_request": {
            "organization_id": organization_id,
            "purchase_order_id": purchase_order_id,
            "supplier_id": supplier_id,
            "expected_updated_at": expected_updated_at,
            "notes": note.map(str::trim).filter(|v| !v.is_empty()),
            "lines": items,
            "idempotency_key": idempotency_key,
        }
    })
}

pub fn build_cancel_purchase_order_body(
    organization_id: &str,
    purchase_order_id: &str,
    expected_updated_at: Option<&str>,
    reason: &str,
    idempotency_key: &str,
) -> Value {
    json!({
        "p_request": {
            "organization_id": organization_id,
            "purchase_order_id": purchase_order_id,
            "expected_updated_at": expected_updated_at,
            "reason": reason.trim(),
            "idempotency_key": idempotency_key,
        }
    })
}

pub fn build_receive_purchase_order_body(
    organization_id: &str,
    purchase_order_id: &str,
    items: Option<&[(String, f64)]>,
    idempotency_key: &str,
) -> Value {
    let mut request = json!({
        "organization_id": organization_id,
        "purchase_order_id": purchase_order_id,
        "idempotency_key": idempotency_key,
    });
    if let Some(items) = items {
        let mut sorted: Vec<(String, f64)> = items.to_vec();
        sorted.sort_by(|a, b| a.0.cmp(&b.0));
        request["items"] = json!(sorted
            .iter()
            .map(|(lid, qty)| {
                json!({
                    "purchase_order_line_id": lid,
                    "quantity": serde_json::Number::from_f64(*qty)
                        .unwrap_or_else(|| serde_json::Number::from(0)),
                })
            })
            .collect::<Vec<_>>());
    }
    json!({ "p_request": request })
}

pub fn build_upsert_zone_body(organization_id: &str, payload: &ZonePayload) -> Value {
    json!({
        "p_organization_id": organization_id,
        "p_zone": {
            "zone_id": payload.zone_id,
            "wilaya": payload.wilaya,
            "commune": payload.commune,
            "fee_minor": payload.fee_minor,
            "free_threshold_minor": payload.free_threshold_minor,
            "min_order_minor": payload.min_order_minor,
            "estimated_delay_label": payload.estimated_delay_label,
            "is_active": payload.is_active,
        }
    })
}

pub fn build_update_member_body(
    organization_id: &str,
    member_id: &str,
    role: StaffRole,
    is_active: bool,
    max_discount_bps: i64,
    max_refund_minor: i64,
    store_ids: &[String],
    expected_updated_at: Option<&str>,
    idempotency_key: &str,
) -> Value {
    let mut stores: Vec<String> = store_ids.to_vec();
    stores.sort();
    stores.dedup();
    json!({
        "p_request": {
            "organization_id": organization_id,
            "member_id": member_id,
            "role": role.as_str(),
            "is_active": is_active,
            "max_discount_bps": max_discount_bps,
            "max_refund_minor": max_refund_minor,
            "store_ids": stores,
            "expected_updated_at": expected_updated_at,
            "idempotency_key": idempotency_key,
        }
    })
}

// ---- Row mapping ----

fn num(row: &Value, key: &str) -> Option<i64> {
    row.get(key).and_then(Value::as_i64).or_else(|| {
        row.get(key)
            .and_then(Value::as_f64)
            .map(|f| f.round() as i64)
    })
}

pub fn parse_suppliers(rows: &[Value]) -> Vec<Supplier> {
    rows.iter()
        .map(|row| {
            let wilaya = get_str(row, "wilaya")
                .filter(|v| !v.is_empty())
                .unwrap_or_else(|| {
                    row.get("address")
                        .and_then(|a| a.get("wilaya"))
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string()
                });
            Supplier {
                id: get_str(row, "id").unwrap_or_default(),
                organization_id: get_str(row, "organization_id").unwrap_or_default(),
                name: get_str(row, "name").unwrap_or_default(),
                contact_name: get_str(row, "contact_name").unwrap_or_default(),
                phone: get_str(row, "phone").unwrap_or_default(),
                email: get_str(row, "email").unwrap_or_default(),
                wilaya,
                nif: get_str(row, "tax_number"),
                is_active: row
                    .get("is_active")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
                updated_at: get_str(row, "updated_at"),
            }
        })
        .collect()
}

pub fn parse_purchase_orders(rows: &[Value], suppliers: &[Supplier]) -> Vec<PurchaseOrder> {
    rows.iter()
        .map(|row| {
            let supplier_id = get_str(row, "supplier_id").unwrap_or_default();
            let lines = row
                .get("purchase_order_lines")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .map(|line| PurchaseOrderLine {
                            id: get_str(line, "id"),
                            variant_id: get_str(line, "variant_id"),
                            product_id: get_str(line, "product_id").unwrap_or_default(),
                            snapshot_name: get_str(line, "description_snapshot")
                                .unwrap_or_default(),
                            snapshot_sku: get_str(line, "sku_snapshot").unwrap_or_default(),
                            quantity: line
                                .get("quantity_ordered")
                                .and_then(Value::as_f64)
                                .unwrap_or(0.0),
                            received_quantity: Some(
                                line.get("quantity_received")
                                    .and_then(Value::as_f64)
                                    .unwrap_or(0.0),
                            ),
                            unit_cost_minor: num(line, "unit_cost_minor").unwrap_or(0),
                        })
                        .collect()
                })
                .unwrap_or_default();
            PurchaseOrder {
                id: get_str(row, "id").unwrap_or_default(),
                po_number: get_str(row, "order_number").unwrap_or_default(),
                organization_id: get_str(row, "organization_id").unwrap_or_default(),
                store_id: get_str(row, "store_id").unwrap_or_default(),
                warehouse_id: get_str(row, "warehouse_id").unwrap_or_default(),
                supplier_name: suppliers
                    .iter()
                    .find(|s| s.id == supplier_id)
                    .map(|s| s.name.clone())
                    .unwrap_or_default(),
                supplier_id,
                status: PurchaseOrderStatus::from_str(
                    get_str(row, "status").as_deref().unwrap_or(""),
                )
                .unwrap_or(PurchaseOrderStatus::Draft),
                lines,
                total_cost_minor: num(row, "total_minor").unwrap_or(0),
                created_by_uid: get_str(row, "created_by").unwrap_or_default(),
                created_at: get_str(row, "created_at").unwrap_or_default(),
                received_at: get_str(row, "received_at"),
                note: get_str(row, "notes"),
                updated_at: get_str(row, "updated_at"),
                cancellation_reason: get_str(row, "cancellation_reason"),
                cancelled_at: get_str(row, "cancelled_at"),
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_suppliers_and_pos() {
        let suppliers = parse_suppliers(&[json!({
            "id": "sup1", "organization_id": "org", "name": "Fourniture DZ",
            "contact_name": "Amine", "phone": "0551", "email": "a@b.dz",
            "address": {"wilaya": "Alger"}, "tax_number": "NIF-1",
            "is_active": true, "updated_at": "2026-12-14T10:00:00Z"
        })]);
        assert_eq!(suppliers[0].wilaya, "Alger");
        assert_eq!(suppliers[0].nif.as_deref(), Some("NIF-1"));

        let pos = parse_purchase_orders(
            &[json!({
                "id": "po1", "order_number": "BC-1", "organization_id": "org",
                "store_id": "st", "warehouse_id": "wh", "supplier_id": "sup1",
                "status": "ordered", "total_minor": 6000, "created_by": "u1",
                "created_at": "2026-12-14T09:00:00Z", "notes": "note",
                "purchase_order_lines": [
                    {"id": "l1", "product_id": "p1", "description_snapshot": "Tube",
                     "sku_snapshot": "SKU-1", "quantity_ordered": 10,
                     "quantity_received": 0, "unit_cost_minor": 500},
                    {"id": "l2", "product_id": "p2", "description_snapshot": "Joint",
                     "sku_snapshot": "SKU-2", "quantity_ordered": 4,
                     "quantity_received": 4, "unit_cost_minor": 250}
                ]
            })],
            &suppliers,
        );
        assert_eq!(pos[0].supplier_name, "Fourniture DZ");
        assert_eq!(pos[0].lines.len(), 2);
        assert_eq!(pos[0].lines[1].received_quantity, Some(4.0));
        assert_eq!(pos[0].status, PurchaseOrderStatus::Ordered);
    }

    #[test]
    fn builders_shape_requests() {
        let zone = build_upsert_zone_body(
            "org",
            &ZonePayload {
                zone_id: None,
                wilaya: "Alger".into(),
                commune: "Hydra".into(),
                fee_minor: 40_000,
                free_threshold_minor: None,
                min_order_minor: 0,
                estimated_delay_label: "24–48 h".into(),
                is_active: true,
            },
        );
        assert_eq!(zone["p_zone"]["fee_minor"], 40_000);
        assert!(zone["p_zone"]["zone_id"].is_null());

        let member = build_update_member_body(
            "org",
            "m1",
            StaffRole::Cashier,
            true,
            500,
            100_000,
            &["st2".into(), "st1".into(), "st1".into()],
            Some("2026-12-14T00:00:00Z"),
            "key-1",
        );
        assert_eq!(member["p_request"]["store_ids"], json!(["st1", "st2"]));
        assert_eq!(member["p_request"]["role"], "cashier");

        let receive = build_receive_purchase_order_body(
            "org",
            "po1",
            Some(&[("l2".into(), 4.0), ("l1".into(), 10.0)]),
            "key-2",
        );
        // Items sorted by line id.
        assert_eq!(
            receive["p_request"]["items"][0]["purchase_order_line_id"],
            "l1"
        );
        assert_eq!(receive["p_request"]["items"][1]["quantity"], 4.0);
    }
}

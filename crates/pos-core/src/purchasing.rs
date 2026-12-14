//! Purchasing and reporting. Pure-Rust port of `src/domain/reports.ts`
//! (product records, purchase-order reception, sales margin, CSV,
//! storefront stats and demand/profit analytics). The session Z
//! report lives in `reports.rs`.

use crate::error::{DomainError, DomainResult};
use crate::rules::{compute_stock_balance, deterministic_hash, format_money_dzd, has_permission};
use crate::types::*;
use serde_json::Value;
use std::collections::{HashMap, HashSet};

fn err(code: &str, message: impl Into<String>) -> DomainError {
    DomainError::new(code, message)
}

fn js_num(value: f64) -> String {
    if value.fract() == 0.0 && value.abs() < 9_007_199_254_740_992.0 {
        format!("{}", value as i64)
    } else {
        format!("{value}")
    }
}

fn round_to(value: f64, factor: f64) -> f64 {
    (value * factor).round() / factor
}

// --- Product records ----------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub struct CreateProductInput {
    pub id: String,
    pub organization_id: String,
    pub warehouse_id: String,
    pub sku: String,
    pub barcode: String,
    pub name: String,
    pub name_ar: Option<String>,
    pub category: String,
    pub description: String,
    pub unit: String,
    pub unit_price_minor: i64,
    pub cost_price_minor: i64,
    pub tax_bps: Option<i64>,
    pub image_url: Option<String>,
    pub image_license_source: Option<String>,
    pub is_exact_photo: bool,
    pub allow_offline_sale: bool,
    pub is_public: bool,
    pub initial_stock: Option<f64>,
    pub existing_products: Vec<Product>,
    pub actor: OrganizationMember,
    pub now_iso: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct CreateProductResult {
    pub product: Product,
    pub initial_movement: Option<StockMovement>,
    pub audit_log: AuditLogEntry,
}

pub fn create_product_record(input: CreateProductInput) -> DomainResult<CreateProductResult> {
    if !has_permission(Some(&input.actor), Permission::ProductsManage) {
        return Err(err("ERR_FORBIDDEN", "Permission products.manage requise."));
    }
    let sku = input.sku.trim().to_uppercase();
    let barcode = input.barcode.trim().to_string();
    let name = input.name.trim().to_string();
    if sku.is_empty() || name.is_empty() {
        return Err(err(
            "ERR_VALIDATION",
            "Le SKU et le nom du produit sont obligatoires.",
        ));
    }
    if input.unit_price_minor < 0 || input.cost_price_minor < 0 {
        return Err(err(
            "ERR_VALIDATION",
            "Les prix de vente et d’achat doivent être positifs.",
        ));
    }
    if input
        .existing_products
        .iter()
        .any(|p| p.sku.to_uppercase() == sku)
    {
        return Err(err(
            "ERR_DUPLICATE_SKU",
            format!("Le SKU \"{sku}\" existe déjà."),
        ));
    }
    if !barcode.is_empty() && input.existing_products.iter().any(|p| p.barcode == barcode) {
        return Err(err(
            "ERR_DUPLICATE_BARCODE",
            format!("Le code-barres \"{barcode}\" existe déjà."),
        ));
    }

    let image_url = input
        .image_url
        .as_ref()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty());
    let image_license_source = input
        .image_license_source
        .as_ref()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
        .or_else(|| {
            if image_url.is_some() {
                Some("Import Back-Office".to_string())
            } else {
                None
            }
        });

    let product = Product {
        id: input.id.clone(),
        organization_id: input.organization_id.clone(),
        sku: sku.clone(),
        barcode: if barcode.is_empty() {
            sku.clone()
        } else {
            barcode
        },
        name: name.clone(),
        name_ar: input
            .name_ar
            .as_ref()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| name.clone()),
        category: {
            let c = input.category.trim();
            if c.is_empty() {
                "Quincaillerie".to_string()
            } else {
                c.to_string()
            }
        },
        description: {
            let d = input.description.trim();
            if d.is_empty() {
                "Référence catalogue Maison Selsebil.".to_string()
            } else {
                d.to_string()
            }
        },
        unit: {
            let u = input.unit.trim();
            if u.is_empty() {
                "pièce".to_string()
            } else {
                u.to_string()
            }
        },
        unit_price_minor: input.unit_price_minor,
        cost_price_minor: input.cost_price_minor,
        tax_bps: input.tax_bps.unwrap_or(1900),
        image_url,
        image_license_source,
        is_exact_photo: input.is_exact_photo,
        allow_offline_sale: input.allow_offline_sale,
        is_public: input.is_public,
        version: 1,
    };

    let qty = input.initial_stock.unwrap_or(0.0).round().max(0.0);
    let initial_movement = if qty > 0.0 {
        Some(StockMovement {
            id: format!("mov-init-{}", product.id),
            organization_id: input.organization_id.clone(),
            warehouse_id: input.warehouse_id.clone(),
            product_id: product.id.clone(),
            delta: qty,
            reason: StockMovementReason::PurchaseReceipt,
            reference_type: StockReferenceType::Manual,
            reference_id: format!("init-{}", product.id),
            actor_uid: input.actor.auth_user_id.clone(),
            idempotency_key: format!("init-stk-{}", product.id),
            created_at: input.now_iso.clone(),
        })
    } else {
        None
    };

    let audit_log = AuditLogEntry {
        id: format!("aud-prod-{}", product.id),
        organization_id: input.organization_id.clone(),
        actor_uid: input.actor.auth_user_id.clone(),
        actor_role: ActorRole::from_staff(input.actor.role),
        action: "product.created".to_string(),
        entity_type: "product".to_string(),
        entity_id: product.id.clone(),
        summary: format!(
            "Création article {} — {} ({})",
            product.sku,
            product.name,
            format_money_dzd(product.unit_price_minor)
        ),
        created_at: input.now_iso.clone(),
    };

    Ok(CreateProductResult {
        product,
        initial_movement,
        audit_log,
    })
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct ProductPatch {
    pub sku: Option<String>,
    pub barcode: Option<String>,
    pub name: Option<String>,
    pub name_ar: Option<String>,
    pub category: Option<String>,
    pub description: Option<String>,
    pub unit: Option<String>,
    pub unit_price_minor: Option<i64>,
    pub cost_price_minor: Option<i64>,
    pub tax_bps: Option<i64>,
    pub image_url: Option<String>,
    pub image_license_source: Option<String>,
    pub is_exact_photo: Option<bool>,
    pub allow_offline_sale: Option<bool>,
    pub is_public: Option<bool>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct UpdateProductInput {
    pub existing: Product,
    pub patch: ProductPatch,
    pub all_products: Vec<Product>,
    pub actor: OrganizationMember,
    pub now_iso: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct UpdateProductResult {
    pub product: Product,
    pub audit_log: AuditLogEntry,
}

pub fn update_product_record(input: UpdateProductInput) -> DomainResult<UpdateProductResult> {
    if !has_permission(Some(&input.actor), Permission::ProductsManage) {
        return Err(err("ERR_FORBIDDEN", "Permission products.manage requise."));
    }
    if let Some(price) = input.patch.unit_price_minor {
        if price != input.existing.unit_price_minor
            && !has_permission(Some(&input.actor), Permission::ProductsUpdatePrice)
        {
            return Err(err(
                "ERR_FORBIDDEN",
                "Permission products.update_price requise pour modifier le prix.",
            ));
        }
    }

    let next_sku = input
        .patch
        .sku
        .clone()
        .unwrap_or_else(|| input.existing.sku.clone())
        .trim()
        .to_uppercase();
    if input
        .all_products
        .iter()
        .any(|p| p.id != input.existing.id && p.sku.to_uppercase() == next_sku)
    {
        return Err(err(
            "ERR_DUPLICATE_SKU",
            format!("Le SKU \"{next_sku}\" est déjà utilisé."),
        ));
    }

    let mut updated = input.existing.clone();
    if let Some(v) = &input.patch.barcode {
        updated.barcode = v.clone();
    }
    if let Some(v) = &input.patch.name {
        updated.name = v.trim().to_string();
    }
    if let Some(v) = &input.patch.name_ar {
        updated.name_ar = v.clone();
    }
    if let Some(v) = &input.patch.category {
        updated.category = v.clone();
    }
    if let Some(v) = &input.patch.description {
        updated.description = v.clone();
    }
    if let Some(v) = &input.patch.unit {
        updated.unit = v.clone();
    }
    if let Some(v) = input.patch.unit_price_minor {
        updated.unit_price_minor = v;
    }
    if let Some(v) = input.patch.cost_price_minor {
        updated.cost_price_minor = v;
    }
    if let Some(v) = input.patch.tax_bps {
        updated.tax_bps = v;
    }
    if let Some(v) = &input.patch.image_url {
        updated.image_url = Some(v.clone());
    }
    if let Some(v) = &input.patch.image_license_source {
        updated.image_license_source = Some(v.clone());
    }
    if let Some(v) = input.patch.is_exact_photo {
        updated.is_exact_photo = v;
    }
    if let Some(v) = input.patch.allow_offline_sale {
        updated.allow_offline_sale = v;
    }
    if let Some(v) = input.patch.is_public {
        updated.is_public = v;
    }
    updated.sku = next_sku;
    updated.version += 1;

    let audit_log = AuditLogEntry {
        id: format!("aud-upd-{}-v{}", updated.id, updated.version),
        organization_id: updated.organization_id.clone(),
        actor_uid: input.actor.auth_user_id.clone(),
        actor_role: ActorRole::from_staff(input.actor.role),
        action: "product.updated".to_string(),
        entity_type: "product".to_string(),
        entity_id: updated.id.clone(),
        summary: format!(
            "Mise à jour {} (v{}) · {}",
            updated.sku,
            updated.version,
            format_money_dzd(updated.unit_price_minor)
        ),
        created_at: input.now_iso.clone(),
    };

    Ok(UpdateProductResult {
        product: updated,
        audit_log,
    })
}

// --- Purchase order reception ---------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub struct ReceivePurchaseOrderInput {
    pub po: PurchaseOrder,
    pub actor: OrganizationMember,
    pub is_online: bool,
    pub device_id: String,
    pub now_iso: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ReceivePurchaseOrderResult {
    pub updated_po: PurchaseOrder,
    pub movements: Vec<StockMovement>,
    pub outbox_event: OutboxEvent,
    pub audit_log: AuditLogEntry,
}

fn po_lines_json(lines: &[PurchaseOrderLine]) -> String {
    let parts: Vec<String> = lines
        .iter()
        .map(|line| {
            let mut fields: Vec<String> = Vec::new();
            if let Some(id) = &line.id {
                fields.push(format!(
                    "\"id\":{}",
                    serde_json::to_string(id).unwrap_or_else(|_| "\"\"".to_string())
                ));
            }
            if let Some(variant_id) = &line.variant_id {
                fields.push(format!(
                    "\"variantId\":{}",
                    serde_json::to_string(variant_id).unwrap_or_else(|_| "\"\"".to_string())
                ));
            }
            fields.push(format!(
                "\"productId\":{}",
                serde_json::to_string(&line.product_id).unwrap_or_else(|_| "\"\"".to_string())
            ));
            fields.push(format!(
                "\"snapshotName\":{}",
                serde_json::to_string(&line.snapshot_name).unwrap_or_else(|_| "\"\"".to_string())
            ));
            fields.push(format!(
                "\"snapshotSku\":{}",
                serde_json::to_string(&line.snapshot_sku).unwrap_or_else(|_| "\"\"".to_string())
            ));
            fields.push(format!("\"quantity\":{}", js_num(line.quantity)));
            if let Some(received) = line.received_quantity {
                fields.push(format!("\"receivedQuantity\":{}", js_num(received)));
            }
            fields.push(format!("\"unitCostMinor\":{}", line.unit_cost_minor));
            format!("{{{}}}", fields.join(","))
        })
        .collect();
    format!("[{}]", parts.join(","))
}

pub fn receive_purchase_order(
    input: ReceivePurchaseOrderInput,
) -> DomainResult<ReceivePurchaseOrderResult> {
    if !has_permission(Some(&input.actor), Permission::SuppliersManage)
        && !has_permission(Some(&input.actor), Permission::StockAdjust)
    {
        return Err(err(
            "ERR_FORBIDDEN",
            "Permission requise pour réceptionner un bon de commande.",
        ));
    }
    if input.po.status == PurchaseOrderStatus::Received {
        return Err(err(
            "ERR_PO_ALREADY_RECEIVED",
            format!("Le bon {} a déjà été réceptionné.", input.po.po_number),
        ));
    }
    if input.po.status == PurchaseOrderStatus::Cancelled {
        return Err(err(
            "ERR_PO_CANCELLED",
            "Impossible de réceptionner un bon annulé.",
        ));
    }

    let mut updated_po = input.po.clone();
    updated_po.status = PurchaseOrderStatus::Received;
    updated_po.received_at = Some(input.now_iso.clone());

    let movements: Vec<StockMovement> = input
        .po
        .lines
        .iter()
        .enumerate()
        .map(|(idx, line)| StockMovement {
            id: format!("mov-po-{}-{}", input.po.id, idx + 1),
            organization_id: input.po.organization_id.clone(),
            warehouse_id: input.po.warehouse_id.clone(),
            product_id: line.product_id.clone(),
            delta: line.quantity,
            reason: StockMovementReason::PurchaseReceipt,
            reference_type: StockReferenceType::Manual,
            reference_id: input.po.po_number.clone(),
            actor_uid: input.actor.auth_user_id.clone(),
            idempotency_key: format!("po-rcpt-{}-{}", input.po.id, idx + 1),
            created_at: input.now_iso.clone(),
        })
        .collect();

    let payload = format!(
        "{{\"poNumber\":{},\"lines\":{}}}",
        serde_json::to_string(&input.po.po_number).unwrap_or_else(|_| "\"\"".to_string()),
        po_lines_json(&input.po.lines)
    );
    let outbox_event = OutboxEvent {
        event_id: format!("evt-po-{}", input.po.id),
        organization_id: input.po.organization_id.clone(),
        store_id: Some(input.po.store_id.clone()),
        device_id: input.device_id.clone(),
        actor_uid: input.actor.auth_user_id.clone(),
        entity_type: OutboxEntityType::StockMovement,
        entity_id: input.po.id.clone(),
        operation: "purchase_order.received".to_string(),
        payload_version: 1,
        payload_hash: deterministic_hash(&payload),
        status: if input.is_online {
            OutboxStatus::Acked
        } else {
            OutboxStatus::Pending
        },
        attempt_count: if input.is_online { 1 } else { 0 },
        last_error: None,
        created_at: input.now_iso.clone(),
    };

    let audit_log = AuditLogEntry {
        id: format!("aud-po-{}", input.po.id),
        organization_id: input.po.organization_id.clone(),
        actor_uid: input.actor.auth_user_id.clone(),
        actor_role: ActorRole::from_staff(input.actor.role),
        action: "purchase_order.received".to_string(),
        entity_type: "purchase_order".to_string(),
        entity_id: input.po.id.clone(),
        summary: format!(
            "Réception {} ({}) — {} ligne(s)",
            input.po.po_number,
            input.po.supplier_name,
            input.po.lines.len()
        ),
        created_at: input.now_iso.clone(),
    };

    Ok(ReceivePurchaseOrderResult {
        updated_po,
        movements,
        outbox_event,
        audit_log,
    })
}

// --- Sales margin report --------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub struct SalesMarginByMethod {
    pub cash_minor: i64,
    pub card_minor: i64,
    pub mixed_minor: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SalesMarginReport {
    pub ticket_count: usize,
    pub revenue_ttc_minor: i64,
    pub vat_minor: i64,
    pub revenue_ht_minor: i64,
    pub cogs_minor: i64,
    pub gross_margin_minor: i64,
    pub margin_percent: f64,
    pub cost_data_complete: bool,
    pub cost_missing_products: usize,
    pub by_method: SalesMarginByMethod,
}

pub fn compute_sales_margin_report(sales: &[Sale], products: &[Product]) -> SalesMarginReport {
    let cost_map: HashMap<&str, i64> = products
        .iter()
        .map(|p| (p.id.as_str(), p.cost_price_minor))
        .collect();
    let mut missing: HashSet<&str> = HashSet::new();
    let mut revenue_ttc_minor: i64 = 0;
    let mut vat_minor: i64 = 0;
    let mut cogs_minor: i64 = 0;
    let mut cash_minor: i64 = 0;
    let mut card_minor: i64 = 0;
    let mut mixed_minor: i64 = 0;

    for sale in sales {
        revenue_ttc_minor += sale.total_minor;
        vat_minor += sale.tax_minor;
        match sale.payment_method {
            PaymentMethod::Cash => cash_minor += sale.total_minor,
            PaymentMethod::Card => card_minor += sale.total_minor,
            PaymentMethod::Mixed => mixed_minor += sale.total_minor,
        }
        for line in &sale.lines {
            match cost_map.get(line.product_id.as_str()) {
                Some(cost) if *cost > 0 => {
                    cogs_minor += (*cost as f64 * line.quantity).round() as i64;
                }
                _ => {
                    if line.quantity > 0.0 {
                        missing.insert(line.product_id.as_str());
                    }
                }
            }
        }
    }

    let revenue_ht_minor = (revenue_ttc_minor - vat_minor).max(0);
    let cost_data_complete = missing.is_empty();
    let gross_margin_minor = if cost_data_complete {
        revenue_ht_minor - cogs_minor
    } else {
        0
    };
    let margin_percent = if cost_data_complete && revenue_ht_minor > 0 {
        round_to(
            gross_margin_minor as f64 / revenue_ht_minor as f64 * 100.0,
            10.0,
        )
    } else {
        0.0
    };

    SalesMarginReport {
        ticket_count: sales.len(),
        revenue_ttc_minor,
        vat_minor,
        revenue_ht_minor,
        cogs_minor,
        gross_margin_minor,
        margin_percent,
        cost_data_complete,
        cost_missing_products: missing.len(),
        by_method: SalesMarginByMethod {
            cash_minor,
            card_minor,
            mixed_minor,
        },
    }
}

// --- CSV ------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub enum CsvCell {
    Text(String),
    Int(i64),
    Float(f64),
    Bool(bool),
    Null,
}

impl From<&str> for CsvCell {
    fn from(value: &str) -> Self {
        CsvCell::Text(value.to_string())
    }
}
impl From<String> for CsvCell {
    fn from(value: String) -> Self {
        CsvCell::Text(value)
    }
}
impl From<i64> for CsvCell {
    fn from(value: i64) -> Self {
        CsvCell::Int(value)
    }
}
impl From<f64> for CsvCell {
    fn from(value: f64) -> Self {
        CsvCell::Float(value)
    }
}
impl From<bool> for CsvCell {
    fn from(value: bool) -> Self {
        CsvCell::Bool(value)
    }
}
impl<T: Into<String>> From<Option<T>> for CsvCell {
    fn from(value: Option<T>) -> Self {
        match value {
            Some(v) => CsvCell::Text(v.into()),
            None => CsvCell::Null,
        }
    }
}

fn escape_csv_cell(value: &CsvCell) -> String {
    let raw = match value {
        CsvCell::Text(s) => s.clone(),
        CsvCell::Int(n) => n.to_string(),
        CsvCell::Float(n) => js_num(*n),
        CsvCell::Bool(b) => b.to_string(),
        CsvCell::Null => String::new(),
    };
    if raw.contains(',')
        || raw.contains('"')
        || raw.contains('\r')
        || raw.contains('\n')
        || raw.contains(';')
    {
        format!("\"{}\"", raw.replace('"', "\"\""))
    } else {
        raw
    }
}

pub fn generate_csv_content(headers: &[&str], rows: &[Vec<CsvCell>]) -> String {
    let header_line = headers
        .iter()
        .map(|h| escape_csv_cell(&CsvCell::Text(h.to_string())))
        .collect::<Vec<_>>()
        .join(",");
    let body_lines: Vec<String> = rows
        .iter()
        .map(|row| {
            row.iter()
                .map(escape_csv_cell)
                .collect::<Vec<_>>()
                .join(",")
        })
        .collect();
    format!(
        "\u{feff}{}\r\n",
        [header_line]
            .iter()
            .chain(body_lines.iter())
            .cloned()
            .collect::<Vec<_>>()
            .join("\r\n")
    )
}

// --- Workspace backup validation --------------------------------------------------

pub fn validate_workspace_backup(raw: &Value) -> Result<Value, String> {
    let obj = raw
        .as_object()
        .ok_or_else(|| "Fichier JSON invalide : objet racine attendu.".to_string())?;
    if obj.get("schemaVersion").and_then(Value::as_i64) != Some(1) {
        return Err("Version de sauvegarde non supportée (schemaVersion=1 requis).".to_string());
    }
    for key in ["products", "stockMovements", "sales"] {
        if !obj.get(key).map(|v| v.is_array()).unwrap_or(false) {
            return Err(
                "Sauvegarde incomplète : products, stockMovements et sales sont requis."
                    .to_string(),
            );
        }
    }
    Ok(raw.clone())
}

// --- Storefront stats & demand analytics -------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub struct StorefrontProductStats {
    pub available_stock: f64,
    pub active_order_units: f64,
    pub active_order_count: usize,
    pub purchased_units: f64,
}

pub fn is_web_order_in_progress(order: &WebOrder) -> bool {
    if matches!(
        order.order_status,
        OrderStatus::Cancelled | OrderStatus::Rejected | OrderStatus::Completed
    ) {
        return false;
    }
    order.delivery_status != DeliveryStatus::Delivered
        && order.delivery_status != DeliveryStatus::ReturnedToStore
}

pub fn is_web_order_delivered(order: &WebOrder) -> bool {
    if matches!(
        order.order_status,
        OrderStatus::Cancelled | OrderStatus::Rejected
    ) {
        return false;
    }
    order.order_status == OrderStatus::Completed
        || order.delivery_status == DeliveryStatus::Delivered
}

pub fn compute_storefront_product_stats(
    products: &[Product],
    stock_movements: &[StockMovement],
    warehouse_id: &str,
    sales: &[Sale],
    orders: &[WebOrder],
) -> HashMap<String, StorefrontProductStats> {
    let mut stats: HashMap<String, StorefrontProductStats> = HashMap::new();
    for product in products {
        stats.insert(
            product.id.clone(),
            StorefrontProductStats {
                available_stock: compute_stock_balance(stock_movements, warehouse_id, &product.id)
                    .max(0.0),
                active_order_units: 0.0,
                active_order_count: 0,
                purchased_units: 0.0,
            },
        );
    }

    for sale in sales {
        for line in &sale.lines {
            if let Some(entry) = stats.get_mut(&line.product_id) {
                entry.purchased_units += line.quantity;
            }
        }
    }

    for order in orders {
        let in_progress = is_web_order_in_progress(order);
        let delivered = is_web_order_delivered(order);
        if !in_progress && !delivered {
            continue;
        }
        let mut seen: HashSet<&str> = HashSet::new();
        for line in &order.lines {
            let Some(entry) = stats.get_mut(&line.product_id) else {
                continue;
            };
            if in_progress {
                entry.active_order_units += line.quantity;
                if seen.insert(line.product_id.as_str()) {
                    entry.active_order_count += 1;
                }
            } else if delivered {
                entry.purchased_units += line.quantity;
            }
        }
    }

    stats
}

#[derive(Debug, Clone, PartialEq)]
pub struct ProductAnalyticsRow {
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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RecommendationKind {
    IncreaseStock,
    ScaleWinner,
    OptimizeMargin,
}

impl RecommendationKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            RecommendationKind::IncreaseStock => "increase_stock",
            RecommendationKind::ScaleWinner => "scale_winner",
            RecommendationKind::OptimizeMargin => "optimize_margin",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum RecommendationPriority {
    Urgent = 0,
    High = 1,
    Growth = 2,
}

impl RecommendationPriority {
    pub fn as_str(&self) -> &'static str {
        match self {
            RecommendationPriority::Urgent => "urgent",
            RecommendationPriority::High => "high",
            RecommendationPriority::Growth => "growth",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct ProductStockMarginRecommendation {
    pub product_id: String,
    pub sku: String,
    pub name: String,
    pub kind: RecommendationKind,
    pub priority: RecommendationPriority,
    pub available_stock: f64,
    pub active_order_units: f64,
    pub total_order_frequency: usize,
    pub units_purchased: f64,
    pub profit_minor: i64,
    pub margin_percent: f64,
    pub recommended_increase_units: i64,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ProductDemandProfitAnalytics {
    pub rows: Vec<ProductAnalyticsRow>,
    pub recommendations: Vec<ProductStockMarginRecommendation>,
    pub total_profit_minor: i64,
    pub cost_missing_products: usize,
    pub total_revenue_ht_minor: i64,
    pub total_units_purchased: f64,
    pub total_orders_count: usize,
}

#[derive(Default)]
struct Accumulator {
    pos_order_frequency: usize,
    web_order_frequency: usize,
    units_purchased: f64,
    revenue_ttc_minor: i64,
    revenue_ht_minor: i64,
    cogs_minor: i64,
}

pub fn compute_product_demand_profit_analytics(
    products: &[Product],
    stock_movements: &[StockMovement],
    warehouse_id: &str,
    sales: &[Sale],
    orders: &[WebOrder],
) -> ProductDemandProfitAnalytics {
    let storefront_stats =
        compute_storefront_product_stats(products, stock_movements, warehouse_id, sales, orders);
    let product_map: HashMap<&str, &Product> =
        products.iter().map(|p| (p.id.as_str(), p)).collect();
    let mut accumulators: HashMap<String, Accumulator> = products
        .iter()
        .map(|p| (p.id.clone(), Accumulator::default()))
        .collect();

    for sale in sales {
        let gross_sum: i64 = sale.lines.iter().map(|l| l.line_total_minor.max(0)).sum();
        let applied_discount = sale.discount_minor.max(0).min(gross_sum);
        let mut sorted_lines: Vec<&SaleLine> = sale.lines.iter().collect();
        sorted_lines.sort_by(|a, b| a.product_id.cmp(&b.product_id));
        let base_discounts: Vec<i64> = sorted_lines
            .iter()
            .map(|line| {
                if gross_sum > 0 {
                    (applied_discount * line.line_total_minor.max(0)) / gross_sum
                } else {
                    0
                }
            })
            .collect();
        let remainder = applied_discount - base_discounts.iter().sum::<i64>();
        let mut seen: HashSet<&str> = HashSet::new();
        for (index, line) in sorted_lines.iter().enumerate() {
            let (Some(acc), Some(product)) = (
                accumulators.get_mut(&line.product_id),
                product_map.get(line.product_id.as_str()),
            ) else {
                continue;
            };
            let line_discount =
                base_discounts[index] + if (index as i64) < remainder { 1 } else { 0 };
            let net_ttc = (line.line_total_minor - line_discount).max(0);
            let effective_tax_bps = product.tax_bps.max(0);
            let net_tax = ((net_ttc as f64 * effective_tax_bps as f64)
                / ((10_000 + effective_tax_bps) as f64))
                .round() as i64;
            let net_ht = (net_ttc - net_tax).max(0);
            let unit_cost = product.cost_price_minor.max(0);
            acc.units_purchased += line.quantity;
            acc.revenue_ttc_minor += net_ttc;
            acc.revenue_ht_minor += net_ht;
            acc.cogs_minor += (unit_cost as f64 * line.quantity).round() as i64;
            if seen.insert(line.product_id.as_str()) {
                acc.pos_order_frequency += 1;
            }
        }
    }

    let valid_web_orders: Vec<&WebOrder> = orders
        .iter()
        .filter(|o| {
            !matches!(
                o.order_status,
                OrderStatus::Draft | OrderStatus::Cancelled | OrderStatus::Rejected
            )
        })
        .collect();
    for order in &valid_web_orders {
        let delivered = is_web_order_delivered(order);
        let mut seen: HashSet<&str> = HashSet::new();
        for line in &order.lines {
            let (Some(acc), Some(product)) = (
                accumulators.get_mut(&line.product_id),
                product_map.get(line.product_id.as_str()),
            ) else {
                continue;
            };
            if delivered {
                let line_ttc = line.line_total_minor.max(0);
                let tax_bps = product.tax_bps.max(0);
                let line_tax = ((line_ttc as f64 * tax_bps as f64) / ((10_000 + tax_bps) as f64))
                    .round() as i64;
                let line_ht = (line_ttc - line_tax).max(0);
                let unit_cost = product.cost_price_minor.max(0);
                acc.units_purchased += line.quantity;
                acc.revenue_ttc_minor += line_ttc;
                acc.revenue_ht_minor += line_ht;
                acc.cogs_minor += (unit_cost as f64 * line.quantity).round() as i64;
            }
            if seen.insert(line.product_id.as_str()) {
                acc.web_order_frequency += 1;
            }
        }
    }

    let mut rows: Vec<ProductAnalyticsRow> = products
        .iter()
        .map(|product| {
            let acc = accumulators.get(&product.id).expect("accumulator");
            let stats =
                storefront_stats
                    .get(&product.id)
                    .cloned()
                    .unwrap_or(StorefrontProductStats {
                        available_stock: 0.0,
                        active_order_units: 0.0,
                        active_order_count: 0,
                        purchased_units: 0.0,
                    });
            let cost_data_complete = acc.units_purchased == 0.0 || product.cost_price_minor > 0;
            let profit_minor = if cost_data_complete {
                acc.revenue_ht_minor - acc.cogs_minor
            } else {
                0
            };
            let margin_percent = if cost_data_complete && acc.revenue_ht_minor > 0 {
                round_to(
                    profit_minor as f64 / acc.revenue_ht_minor as f64 * 100.0,
                    10.0,
                )
            } else {
                0.0
            };
            let total_order_frequency = acc.pos_order_frequency + acc.web_order_frequency;
            let stock_cover_ratio = if acc.units_purchased > 0.0 {
                round_to(stats.available_stock / acc.units_purchased, 100.0)
            } else {
                stats.available_stock
            };
            ProductAnalyticsRow {
                product_id: product.id.clone(),
                sku: product.sku.clone(),
                name: product.name.clone(),
                category: product.category.clone(),
                available_stock: stats.available_stock,
                active_order_units: stats.active_order_units,
                pos_order_frequency: acc.pos_order_frequency,
                web_order_frequency: acc.web_order_frequency,
                total_order_frequency,
                units_purchased: acc.units_purchased,
                revenue_ttc_minor: acc.revenue_ttc_minor,
                revenue_ht_minor: acc.revenue_ht_minor,
                cogs_minor: acc.cogs_minor,
                profit_minor,
                margin_percent,
                cost_data_complete,
                stock_cover_ratio,
            }
        })
        .collect();

    rows.sort_by(|a, b| {
        b.profit_minor
            .cmp(&a.profit_minor)
            .then(b.total_order_frequency.cmp(&a.total_order_frequency))
            .then(
                b.units_purchased
                    .partial_cmp(&a.units_purchased)
                    .unwrap_or(std::cmp::Ordering::Equal),
            )
            .then(a.name.cmp(&b.name))
    });

    let mut recommendations: Vec<ProductStockMarginRecommendation> = Vec::new();
    for row in &rows {
        let Some(product) = product_map.get(row.product_id.as_str()) else {
            continue;
        };
        if !row.cost_data_complete {
            continue;
        }
        let high_demand = row.total_order_frequency >= 2
            || row.units_purchased >= 3.0
            || row.active_order_units >= 1.0;
        if !high_demand {
            continue;
        }
        let tight_stock_threshold = (row.units_purchased * 0.5).ceil().max(5.0);
        let is_tight_stock = row.available_stock <= tight_stock_threshold;

        if row.profit_minor > 0 && is_tight_stock {
            let target_stock = ((row.units_purchased + row.active_order_units) * 1.5)
                .ceil()
                .max(10.0);
            let increase_units = (target_stock - row.available_stock).ceil().max(1.0) as i64;
            let priority =
                if row.available_stock <= 0.0 || row.available_stock < row.active_order_units {
                    RecommendationPriority::Urgent
                } else if row.available_stock <= 5.0 {
                    RecommendationPriority::High
                } else {
                    RecommendationPriority::Growth
                };
            let reason = if row.available_stock <= 0.0 {
                format!(
                    "Rupture sur un article très demandé ({} cmd, {} de bénéfice). Réapprovisionner immédiatement +{} {}(s).",
                    row.total_order_frequency,
                    format_money_dzd(row.profit_minor),
                    increase_units,
                    product.unit
                )
            } else {
                format!(
                    "Stock tendu ({}) face à {} unité(s) demandées et {}% de marge. Augmenter le stock de +{} {}(s).",
                    js_num(row.available_stock),
                    js_num(row.units_purchased),
                    js_num(row.margin_percent),
                    increase_units,
                    product.unit
                )
            };
            recommendations.push(ProductStockMarginRecommendation {
                product_id: row.product_id.clone(),
                sku: row.sku.clone(),
                name: row.name.clone(),
                kind: RecommendationKind::IncreaseStock,
                priority,
                available_stock: row.available_stock,
                active_order_units: row.active_order_units,
                total_order_frequency: row.total_order_frequency,
                units_purchased: row.units_purchased,
                profit_minor: row.profit_minor,
                margin_percent: row.margin_percent,
                recommended_increase_units: increase_units,
                reason,
            });
        } else if row.profit_minor > 0 && row.margin_percent >= 20.0 {
            let expansion_units = (row.units_purchased * 0.5).ceil().max(5.0) as i64;
            recommendations.push(ProductStockMarginRecommendation {
                product_id: row.product_id.clone(),
                sku: row.sku.clone(),
                name: row.name.clone(),
                kind: RecommendationKind::ScaleWinner,
                priority: RecommendationPriority::Growth,
                available_stock: row.available_stock,
                active_order_units: row.active_order_units,
                total_order_frequency: row.total_order_frequency,
                units_purchased: row.units_purchased,
                profit_minor: row.profit_minor,
                margin_percent: row.margin_percent,
                recommended_increase_units: expansion_units,
                reason: format!(
                    "Produit vedette ({} cmd · marge {}%). Prévoir +{} {}(s) et mise en avant vitrine.",
                    row.total_order_frequency,
                    js_num(row.margin_percent),
                    expansion_units,
                    product.unit
                ),
            });
        } else if row.margin_percent >= 0.0
            && row.margin_percent < 15.0
            && product.cost_price_minor > 0
        {
            recommendations.push(ProductStockMarginRecommendation {
                product_id: row.product_id.clone(),
                sku: row.sku.clone(),
                name: row.name.clone(),
                kind: RecommendationKind::OptimizeMargin,
                priority: RecommendationPriority::High,
                available_stock: row.available_stock,
                active_order_units: row.active_order_units,
                total_order_frequency: row.total_order_frequency,
                units_purchased: row.units_purchased,
                profit_minor: row.profit_minor,
                margin_percent: row.margin_percent,
                recommended_increase_units: 0,
                reason: format!(
                    "Forte rotation ({} unité(s)) mais marge faible ({}%). Renégocier le coût d’achat ou ajuster le tarif.",
                    js_num(row.units_purchased),
                    js_num(row.margin_percent)
                ),
            });
        }
    }

    recommendations.sort_by(|a, b| {
        a.priority
            .cmp(&b.priority)
            .then(b.profit_minor.cmp(&a.profit_minor))
            .then(b.total_order_frequency.cmp(&a.total_order_frequency))
    });

    ProductDemandProfitAnalytics {
        total_profit_minor: rows
            .iter()
            .filter(|r| r.cost_data_complete)
            .map(|r| r.profit_minor)
            .sum(),
        cost_missing_products: rows.iter().filter(|r| !r.cost_data_complete).count(),
        total_revenue_ht_minor: rows.iter().map(|r| r.revenue_ht_minor).sum(),
        total_units_purchased: rows.iter().map(|r| r.units_purchased).sum(),
        total_orders_count: sales.len() + valid_web_orders.len(),
        rows,
        recommendations,
    }
}

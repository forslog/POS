//! POS domain rules.
//!
//! Pure-Rust port of the caisse subset of `src/domain/rules.ts`. Every
//! function keeps the TypeScript semantics — error codes, validation
//! order, rounding — so sales finalized here are interchangeable with
//! sales finalized by the existing web/PWA code. The remaining TS
//! functions (web orders, deliveries, COD, returns, zones, members)
//! are ported incrementally; see `docs/RUST_DESKTOP_MIGRATION.md`.

use crate::error::{DomainError, DomainResult};
use crate::types::*;
use std::collections::BTreeSet;

/// Permission table per staff role. Port of `ROLE_PERMISSIONS`.
pub fn role_permissions(role: StaffRole) -> &'static [Permission] {
    use Permission::*;
    match role {
        StaffRole::Owner => &[
            PosAccess,
            SalesCreate,
            SalesViewAll,
            SalesRefund,
            DiscountApply,
            ProductsManage,
            ProductsUpdatePrice,
            StockAdjust,
            OrdersView,
            OrdersAccept,
            OrdersReject,
            OrdersPrepare,
            OrdersCancel,
            DeliveriesView,
            DeliveriesAssign,
            DeliveriesUpdateStatus,
            DeliveriesRecordAttempt,
            DeliveriesConfirmDelivery,
            DeliveriesManageZones,
            CodRecordCollection,
            CodReconcile,
            UsersManage,
            SuppliersManage,
            StoreManage,
            SignageView,
            SignageManage,
            IntegrationsManage,
            SyncManage,
        ],
        StaffRole::Admin => &[
            PosAccess,
            SalesCreate,
            SalesViewAll,
            SalesRefund,
            DiscountApply,
            ProductsManage,
            ProductsUpdatePrice,
            StockAdjust,
            OrdersView,
            OrdersAccept,
            OrdersReject,
            OrdersPrepare,
            OrdersCancel,
            DeliveriesView,
            DeliveriesAssign,
            DeliveriesUpdateStatus,
            DeliveriesRecordAttempt,
            DeliveriesConfirmDelivery,
            DeliveriesManageZones,
            CodReconcile,
            UsersManage,
            SuppliersManage,
            StoreManage,
            SignageView,
            SignageManage,
            IntegrationsManage,
            SyncManage,
        ],
        StaffRole::Manager => &[
            PosAccess,
            SalesCreate,
            SalesViewAll,
            SalesRefund,
            DiscountApply,
            ProductsManage,
            StockAdjust,
            SuppliersManage,
            StoreManage,
            SignageView,
            OrdersView,
            OrdersAccept,
            OrdersReject,
            OrdersPrepare,
            DeliveriesView,
            DeliveriesAssign,
            CodReconcile,
        ],
        StaffRole::Cashier => &[
            PosAccess,
            SalesCreate,
            DiscountApply,
            OrdersView,
            OrdersPrepare,
        ],
        StaffRole::Courier => &[
            DeliveriesView,
            DeliveriesUpdateStatus,
            DeliveriesRecordAttempt,
            DeliveriesConfirmDelivery,
            CodRecordCollection,
        ],
    }
}

pub fn has_permission(member: Option<&OrganizationMember>, permission: Permission) -> bool {
    match member {
        None => false,
        Some(member) => member.is_active && role_permissions(member.role).contains(&permission),
    }
}

pub fn can_access_space(role: ActorRole, space: AppSpace) -> bool {
    // The public e-commerce storefront is available to every signed-in role.
    // This does not grant staff permissions: operational spaces remain role-scoped.
    if space == AppSpace::Storefront {
        return true;
    }
    match role {
        ActorRole::Guest | ActorRole::Customer => space == AppSpace::Client,
        ActorRole::Cashier => space == AppSpace::Pos,
        ActorRole::Courier => space == AppSpace::Courier,
        ActorRole::Manager | ActorRole::Owner => {
            space == AppSpace::Backoffice || space == AppSpace::Pos
        }
        ActorRole::Admin => space == AppSpace::Backoffice,
    }
}

pub fn get_default_space_for_role(role: ActorRole) -> AppSpace {
    match role {
        ActorRole::Cashier => AppSpace::Pos,
        ActorRole::Courier => AppSpace::Courier,
        ActorRole::Manager | ActorRole::Admin | ActorRole::Owner => AppSpace::Backoffice,
        ActorRole::Customer | ActorRole::Guest => AppSpace::Storefront,
    }
}

/// Formats minor units like the TS `formatMoneyDzd(..., 'fr-DZ')`:
/// U+202F thousands grouping, comma decimal separator, two fraction
/// digits only when there are cents, then ` DZD`.
pub fn format_money_dzd(minor_units: i64) -> String {
    let sign = if minor_units < 0 { "-" } else { "" };
    let abs = minor_units.unsigned_abs();
    let whole = abs / 100;
    let cents = abs % 100;

    let mut grouped = String::new();
    let digits = whole.to_string();
    for (i, ch) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            grouped.push('\u{202f}');
        }
        grouped.push(ch);
    }

    if cents != 0 {
        format!("{sign}{grouped},{cents:02} DZD")
    } else {
        format!("{sign}{grouped} DZD")
    }
}

fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("");
                match u8::from_str_radix(hex, 16) {
                    Ok(byte) => {
                        out.push(byte);
                        i += 3;
                    }
                    Err(_) => {
                        out.push(bytes[i]);
                        i += 1;
                    }
                }
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            byte => {
                out.push(byte);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Resolves a scanner payload (plain EAN/SKU, JSON object, or URL query)
/// to a single product. Returns `None` when zero or several products match.
pub fn resolve_product_from_scan<'a>(
    products: &'a [Product],
    raw_value: &str,
) -> Option<&'a Product> {
    let raw = raw_value.trim();
    if raw.is_empty() {
        return None;
    }

    let mut identifiers: BTreeSet<String> = BTreeSet::from([raw.to_string()]);

    if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(raw) {
        if let Some(object) = parsed.as_object() {
            for key in ["barcode", "sku", "productId", "product_id", "gtin", "id"] {
                if let Some(value) = object.get(key).and_then(|v| v.as_str()) {
                    let value = value.trim();
                    if !value.is_empty() {
                        identifiers.insert(value.to_string());
                    }
                }
            }
        }
    }

    if let Some(query) = raw.split_once('?').map(|(_, q)| q) {
        for pair in query.split('&') {
            if let Some((key, value)) = pair.split_once('=') {
                if ["barcode", "sku", "productId", "product_id", "gtin", "id"].contains(&key) {
                    let decoded = percent_decode(value);
                    let decoded = decoded.trim();
                    if !decoded.is_empty() {
                        identifiers.insert(decoded.to_string());
                    }
                }
            }
        }
    }

    let mut found: Option<&Product> = None;
    for product in products {
        let matched = identifiers.iter().any(|identifier| {
            product.barcode == *identifier
                || product.sku.to_lowercase() == identifier.to_lowercase()
                || product.id == *identifier
        });
        if matched {
            if found.is_some() {
                return None;
            }
            found = Some(product);
        }
    }
    found
}

#[derive(Debug, Clone, PartialEq)]
pub struct LastScan {
    pub code: String,
    pub at_ms: i64,
}

pub fn should_ignore_duplicate_scan_burst(
    last_scan: Option<&LastScan>,
    next_code: &str,
    now_ms: i64,
    window_ms: i64,
) -> bool {
    let normalized = next_code.trim().to_lowercase();
    let last = match last_scan {
        None => return false,
        Some(last) => last,
    };
    if normalized.is_empty() {
        return false;
    }
    let elapsed = now_ms - last.at_ms;
    last.code == normalized && (0..window_ms).contains(&elapsed)
}

#[derive(Debug, Clone, PartialEq)]
pub struct VatBreakdown {
    pub subtotal_minor: i64,
    pub applied_discount_minor: i64,
    pub total_minor: i64,
    pub tax_minor: i64,
}

/// Inclusive-VAT breakdown: prices are tax-inclusive, the discount is
/// spread over lines (floor shares on id-sorted lines, remainder 1 by 1
/// on the first lines), tax per line is `net * rate / (10000 + rate)`.
pub fn compute_inclusive_vat_breakdown(
    items: &[VatLineInput],
    discount_minor: i64,
) -> VatBreakdown {
    #[derive(Clone)]
    struct Line {
        id: String,
        gross: i64,
        tax_bps: i64,
    }

    let mut lines: Vec<Line> = items
        .iter()
        .map(|item| Line {
            id: item.id.clone(),
            gross: (item.unit_price_minor as f64 * item.quantity)
                .round()
                .max(0.0) as i64,
            tax_bps: item.tax_bps,
        })
        .collect();
    lines.sort_by(|a, b| a.id.cmp(&b.id));

    let subtotal_minor: i64 = lines.iter().map(|l| l.gross).sum();
    let clamped_discount = discount_minor.max(0);
    let applied_discount_minor = clamped_discount.min(subtotal_minor);
    let total_minor = (subtotal_minor - applied_discount_minor).max(0);

    if subtotal_minor <= 0 {
        return VatBreakdown {
            subtotal_minor: 0,
            applied_discount_minor: 0,
            total_minor: 0,
            tax_minor: 0,
        };
    }

    let base_discounts: Vec<i64> = lines
        .iter()
        .map(|line| (applied_discount_minor * line.gross) / subtotal_minor)
        .collect();
    let remainder = applied_discount_minor - base_discounts.iter().sum::<i64>();

    let tax_minor: i64 = lines
        .iter()
        .enumerate()
        .map(|(index, line)| {
            let line_discount =
                base_discounts[index] + if (index as i64) < remainder { 1 } else { 0 };
            let net = (line.gross - line_discount).max(0);
            let rate = line.tax_bps.clamp(0, 10_000);
            ((net as f64 * rate as f64) / ((10_000 + rate) as f64)).round() as i64
        })
        .sum();

    VatBreakdown {
        subtotal_minor,
        applied_discount_minor,
        total_minor,
        tax_minor,
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct VatLineInput {
    pub id: String,
    pub unit_price_minor: i64,
    pub quantity: f64,
    pub tax_bps: i64,
}

/// Resolves an asset path. `base_url` mirrors Vite's `BASE_URL` handling:
/// `"./"` stays relative, anything else gets exactly one trailing slash.
pub fn resolve_asset_url(path: Option<&str>, base_url: &str) -> Option<String> {
    let path = path?;
    if path.starts_with("data:") || path.starts_with("http://") || path.starts_with("https://") {
        return Some(path.to_string());
    }
    let normalized_base = if base_url == "./" {
        "./".to_string()
    } else if base_url.ends_with('/') {
        base_url.to_string()
    } else {
        format!("{base_url}/")
    };
    let stripped = path.trim_start_matches('/');
    Some(format!("{normalized_base}{stripped}"))
}

pub fn sanitize_shop_logo_url(raw_url: Option<&str>, fallback_url: &str) -> DomainResult<String> {
    let trimmed = raw_url.unwrap_or("").trim();
    if trimmed.is_empty() {
        return Ok(fallback_url.to_string());
    }
    let lower = trimmed.to_lowercase();
    if lower.starts_with("https://")
        || lower.starts_with("http://localhost:")
        || lower.starts_with("http://localhost/")
    {
        return Ok(trimmed.to_string());
    }
    if trimmed.starts_with('/') && !trimmed.starts_with("//") {
        return Ok(trimmed.to_string());
    }
    Err(DomainError::new(
        "ERR_INVALID_LOGO_URL",
        "Logo invalide : importez une image locale ou saisissez une URL HTTPS valide.",
    ))
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct ShopConfigPatch {
    pub shop_name: Option<String>,
    pub tagline: Option<String>,
    pub logo_url: Option<String>,
    pub wilaya: Option<String>,
    pub commune: Option<String>,
    pub address: Option<String>,
    pub phone: Option<String>,
    pub email: Option<String>,
    pub nif: Option<String>,
    pub rc: Option<String>,
    pub receipt_header_note: Option<String>,
    pub receipt_footer_note: Option<String>,
    pub show_logo_on_receipt: Option<bool>,
}

fn take_chars(value: &str, max: usize) -> String {
    value.trim().chars().take(max).collect()
}

pub fn sanitize_shop_config(
    patch: &ShopConfigPatch,
    current: &ShopBrandConfig,
    actor: &OrganizationMember,
    now_iso: &str,
) -> DomainResult<ShopBrandConfig> {
    if !has_permission(Some(actor), Permission::StoreManage) {
        return Err(DomainError::new(
            "ERR_FORBIDDEN",
            "Permission store.manage requise pour configurer la boutique.",
        ));
    }
    let shop_name = take_chars(patch.shop_name.as_deref().unwrap_or(&current.shop_name), 80);
    if shop_name.is_empty() {
        return Err(DomainError::new(
            "ERR_VALIDATION",
            "Le nom de la boutique est obligatoire.",
        ));
    }
    let logo_url = sanitize_shop_logo_url(
        patch
            .logo_url
            .as_deref()
            .or(Some(current.logo_url.as_str())),
        &current.logo_url,
    )?;
    let wilaya_trimmed = take_chars(patch.wilaya.as_deref().unwrap_or(&current.wilaya), 60);
    let commune_trimmed = take_chars(patch.commune.as_deref().unwrap_or(&current.commune), 60);
    Ok(ShopBrandConfig {
        shop_name,
        tagline: take_chars(patch.tagline.as_deref().unwrap_or(&current.tagline), 140),
        logo_url,
        wilaya: if wilaya_trimmed.is_empty() {
            current.wilaya.clone()
        } else {
            wilaya_trimmed
        },
        commune: if commune_trimmed.is_empty() {
            current.commune.clone()
        } else {
            commune_trimmed
        },
        address: take_chars(patch.address.as_deref().unwrap_or(&current.address), 160),
        phone: take_chars(patch.phone.as_deref().unwrap_or(&current.phone), 40),
        email: take_chars(patch.email.as_deref().unwrap_or(&current.email), 100),
        nif: take_chars(patch.nif.as_deref().unwrap_or(&current.nif), 40),
        rc: take_chars(patch.rc.as_deref().unwrap_or(&current.rc), 40),
        receipt_header_note: take_chars(
            patch
                .receipt_header_note
                .as_deref()
                .unwrap_or(&current.receipt_header_note),
            100,
        ),
        receipt_footer_note: take_chars(
            patch
                .receipt_footer_note
                .as_deref()
                .unwrap_or(&current.receipt_footer_note),
            120,
        ),
        show_logo_on_receipt: patch
            .show_logo_on_receipt
            .unwrap_or(current.show_logo_on_receipt),
        updated_at: now_iso.to_string(),
    })
}

/// Bit-exact port of the TS `deterministicHash` (cyrb-style 53-bit hash
/// over UTF-16 code units). Payload hashes must match the web app's so
/// idempotent replays are recognized across implementations.
pub fn deterministic_hash(input: &str) -> String {
    let units: Vec<u16> = input.encode_utf16().collect();
    let len = units.len() as i32;
    let mut h1: i32 = 0xdead_beef_u32 as i32 ^ len;
    let mut h2: i32 = 0x41c6_ce57_i32 ^ len;
    for ch in &units {
        let ch = *ch as i32;
        h1 = (h1 ^ ch).wrapping_mul(2_654_435_761_u32 as i32);
        h2 = (h2 ^ ch).wrapping_mul(1_597_334_677_i32);
    }
    h1 = (h1 ^ ((h1 as u32) >> 16) as i32).wrapping_mul(2_246_822_507_u32 as i32)
        ^ (h2 ^ ((h2 as u32) >> 13) as i32).wrapping_mul(3_266_489_909_u32 as i32);
    h2 = (h2 ^ ((h2 as u32) >> 16) as i32).wrapping_mul(2_246_822_507_u32 as i32)
        ^ (h1 ^ ((h1 as u32) >> 13) as i32).wrapping_mul(3_266_489_909_u32 as i32);
    let value: u64 = 4_294_967_296u64 * ((h2 & 2_097_151) as u64) + (h1 as u32 as u64);
    let hex = format!("{value:x}");
    format!("{:0>12}", hex)
}

pub fn compute_stock_balance(
    movements: &[StockMovement],
    warehouse_id: &str,
    product_id: &str,
) -> f64 {
    // Mirrors the TS `(acc + delta).toFixed(3)` rounding at each step.
    movements.iter().fold(0.0f64, |acc, movement| {
        if movement.warehouse_id == warehouse_id && movement.product_id == product_id {
            ((acc + movement.delta) * 1000.0).round() / 1000.0
        } else {
            acc
        }
    })
}

pub fn validate_discount(
    member: &OrganizationMember,
    subtotal_minor: i64,
    discount_minor: i64,
) -> DomainResult<()> {
    if discount_minor < 0 {
        return Err(DomainError::new(
            "ERR_NEGATIVE_DISCOUNT",
            "La remise ne peut pas être négative.",
        ));
    }
    if discount_minor == 0 {
        return Ok(());
    }
    if !has_permission(Some(member), Permission::DiscountApply) {
        return Err(DomainError::new(
            "ERR_DISCOUNT_FORBIDDEN",
            "Votre rôle ne permet pas d’appliquer une remise.",
        ));
    }
    if discount_minor > subtotal_minor {
        return Err(DomainError::new(
            "ERR_DISCOUNT_EXCEEDS_SUBTOTAL",
            "La remise dépasse le sous-total.",
        ));
    }
    let max_allowed_minor = (subtotal_minor * member.max_discount_bps) / 10_000;
    if discount_minor > max_allowed_minor {
        let pct = member.max_discount_bps as f64 / 100.0;
        let pct_label = if pct.fract() == 0.0 {
            format!("{}", pct as i64)
        } else {
            format!("{pct}")
        };
        return Err(DomainError::new(
            "ERR_DISCOUNT_CAP_EXCEEDED",
            format!(
                "Remise maximale autorisée pour ce rôle : {pct_label}% ({}).",
                format_money_dzd(max_allowed_minor)
            ),
        ));
    }
    Ok(())
}

#[derive(Debug, Clone, PartialEq)]
pub struct FinalizePosSaleItem {
    pub product: Product,
    pub quantity: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct FinalizePosSaleInput {
    pub sale_id: String,
    pub receipt_number: String,
    pub organization_id: String,
    pub store_id: String,
    pub warehouse_id: String,
    pub register_id: String,
    pub session: Option<RegisterSession>,
    pub actor: OrganizationMember,
    pub customer_id: Option<String>,
    pub customer_name: Option<String>,
    pub payment_method: PaymentMethod,
    pub amount_tendered_minor: i64,
    pub discount_minor: i64,
    pub items: Vec<FinalizePosSaleItem>,
    pub existing_sales: Vec<Sale>,
    pub stock_movements: Vec<StockMovement>,
    pub is_online: bool,
    pub device_id: String,
    pub idempotency_key: String,
    pub now_iso: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct FinalizePosSaleResult {
    pub sale: Sale,
    pub movements: Vec<StockMovement>,
    pub outbox_event: OutboxEvent,
    pub audit_log: AuditLogEntry,
    pub replayed: bool,
}

fn js_number(value: f64) -> String {
    if value.fract() == 0.0 && value.abs() < 9_007_199_254_740_992.0 {
        format!("{}", value as i64)
    } else {
        format!("{value}")
    }
}

pub fn finalize_pos_sale(input: FinalizePosSaleInput) -> DomainResult<FinalizePosSaleResult> {
    if !has_permission(Some(&input.actor), Permission::SalesCreate) {
        return Err(DomainError::new(
            "ERR_FORBIDDEN",
            "Permission sales.create requise.",
        ));
    }
    if !input.actor.store_ids.contains(&input.store_id) {
        return Err(DomainError::new(
            "ERR_STORE_SCOPE",
            "Accès non autorisé à ce magasin.",
        ));
    }
    let session = match &input.session {
        Some(session) if session.status == RegisterSessionStatus::Open => session,
        _ => {
            return Err(DomainError::new(
                "ERR_NO_OPEN_SESSION",
                "Ouvrez une session de caisse avant d’encaisser.",
            ))
        }
    };
    if input.items.is_empty() {
        return Err(DomainError::new("ERR_EMPTY_CART", "Le panier est vide."));
    }

    let mut subtotal_minor: i64 = 0;
    let mut lines: Vec<SaleLine> = Vec::with_capacity(input.items.len());
    for (idx, item) in input.items.iter().enumerate() {
        if !item.quantity.is_finite() || item.quantity <= 0.0 {
            return Err(DomainError::new("ERR_INVALID_QTY", "Quantité invalide."));
        }
        let available = compute_stock_balance(
            &input.stock_movements,
            &input.warehouse_id,
            &item.product.id,
        );
        // Total demanded for this product, including earlier lines.
        let requested: f64 = input.items[..=idx]
            .iter()
            .filter(|other| other.product.id == item.product.id)
            .map(|other| other.quantity)
            .sum();
        let requested = (requested * 1000.0).round() / 1000.0;
        if available < requested && (input.is_online || !item.product.allow_offline_sale) {
            return Err(DomainError::new(
                "ERR_INSUFFICIENT_STOCK",
                format!(
                    "Stock insuffisant pour {} (disponible : {}).",
                    item.product.name,
                    js_number(available)
                ),
            ));
        }
        let line_total_minor =
            (item.product.unit_price_minor as f64 * item.quantity).round() as i64;
        subtotal_minor += line_total_minor;
        lines.push(SaleLine {
            id: format!("{}-line-{}", input.sale_id, idx + 1),
            product_id: item.product.id.clone(),
            snapshot_name: item.product.name.clone(),
            snapshot_sku: item.product.sku.clone(),
            unit_price_minor: item.product.unit_price_minor,
            quantity: item.quantity,
            line_total_minor,
        });
    }

    validate_discount(&input.actor, subtotal_minor, input.discount_minor)?;
    let total_minor = subtotal_minor - input.discount_minor;
    // VAT is computed on the discounted lines, as the server does.
    let vat_lines: Vec<VatLineInput> = input
        .items
        .iter()
        .map(|item| VatLineInput {
            id: item.product.id.clone(),
            unit_price_minor: item.product.unit_price_minor,
            quantity: item.quantity,
            tax_bps: item.product.tax_bps,
        })
        .collect();
    let tax_minor = compute_inclusive_vat_breakdown(&vat_lines, input.discount_minor).tax_minor;

    let lines_json: Vec<String> = lines
        .iter()
        .map(|l| {
            format!(
                "[{},{},{}]",
                serde_json::to_string(&l.product_id).unwrap_or_else(|_| "\"\"".to_string()),
                js_number(l.quantity),
                l.unit_price_minor
            )
        })
        .collect();
    let payload = format!(
        "{{\"storeId\":{},\"lines\":[{}],\"discountMinor\":{},\"totalMinor\":{},\"paymentMethod\":{}}}",
        serde_json::to_string(&input.store_id).unwrap_or_else(|_| "\"\"".to_string()),
        lines_json.join(","),
        input.discount_minor,
        total_minor,
        serde_json::to_string(input.payment_method.as_str()).unwrap()
    );
    let payload_hash = deterministic_hash(&payload);

    // Idempotent replay: same key + same payload returns the existing sale.
    if let Some(existing) = input
        .existing_sales
        .iter()
        .find(|s| s.idempotency_key == input.idempotency_key)
    {
        if existing.payload_hash != payload_hash {
            return Err(DomainError::new(
                "ERR_IDEMPOTENCY_CONFLICT",
                "Conflit d’idempotence : même clé utilisée avec un contenu différent.",
            ));
        }
        return Ok(FinalizePosSaleResult {
            sale: existing.clone(),
            movements: Vec::new(),
            outbox_event: OutboxEvent {
                event_id: format!("replay-{}", existing.id),
                organization_id: existing.organization_id.clone(),
                store_id: Some(existing.store_id.clone()),
                device_id: input.device_id.clone(),
                actor_uid: input.actor.auth_user_id.clone(),
                entity_type: OutboxEntityType::Sale,
                entity_id: existing.id.clone(),
                operation: "sale.finalized".to_string(),
                payload_version: 1,
                payload_hash: payload_hash.clone(),
                status: OutboxStatus::Pending,
                attempt_count: 0,
                last_error: None,
                created_at: existing.finalized_at.clone(),
            },
            audit_log: AuditLogEntry {
                id: format!("audit-replay-{}", existing.id),
                organization_id: existing.organization_id.clone(),
                actor_uid: input.actor.auth_user_id.clone(),
                actor_role: ActorRole::from_staff(input.actor.role),
                action: "sale.idempotent_replay".to_string(),
                entity_type: "sale".to_string(),
                entity_id: existing.id.clone(),
                summary: format!("Rejeu idempotent ticket {}", existing.receipt_number),
                created_at: input.now_iso.clone(),
            },
            replayed: true,
        });
    }

    if input.payment_method == PaymentMethod::Cash && input.amount_tendered_minor < total_minor {
        return Err(DomainError::new(
            "ERR_INSUFFICIENT_TENDER",
            "Le montant reçu est inférieur au total à encaisser.",
        ));
    }

    let change_due_minor = if input.payment_method == PaymentMethod::Cash {
        (input.amount_tendered_minor - total_minor).max(0)
    } else {
        0
    };

    let sale = Sale {
        id: input.sale_id.clone(),
        receipt_number: input.receipt_number.clone(),
        organization_id: input.organization_id.clone(),
        store_id: input.store_id.clone(),
        register_id: input.register_id.clone(),
        session_id: session.id.clone(),
        cashier_uid: input.actor.auth_user_id.clone(),
        cashier_name: input.actor.display_name.clone(),
        customer_id: input.customer_id.clone(),
        customer_name: input.customer_name.clone(),
        currency: "DZD".to_string(),
        payment_method: input.payment_method,
        amount_tendered_minor: input.amount_tendered_minor,
        change_due_minor,
        subtotal_minor,
        discount_minor: input.discount_minor,
        tax_minor,
        total_minor,
        status: SaleStatus::Completed,
        immutable: true,
        idempotency_key: input.idempotency_key.clone(),
        payload_hash: payload_hash.clone(),
        lines: lines.clone(),
        finalized_at: input.now_iso.clone(),
        sync_state: SyncState::PendingServer,
    };

    let movements: Vec<StockMovement> = lines
        .iter()
        .enumerate()
        .map(|(i, line)| StockMovement {
            id: format!("mov-{}-{}", input.sale_id, i + 1),
            organization_id: input.organization_id.clone(),
            warehouse_id: input.warehouse_id.clone(),
            product_id: line.product_id.clone(),
            delta: -line.quantity,
            reason: StockMovementReason::PosSale,
            reference_type: StockReferenceType::PosSale,
            reference_id: sale.id.clone(),
            actor_uid: input.actor.auth_user_id.clone(),
            idempotency_key: format!("{}-stk-{}", input.idempotency_key, i + 1),
            created_at: input.now_iso.clone(),
        })
        .collect();

    let outbox_event = OutboxEvent {
        event_id: format!("evt-sale-{}", sale.id),
        organization_id: input.organization_id.clone(),
        store_id: Some(input.store_id.clone()),
        device_id: input.device_id.clone(),
        actor_uid: input.actor.auth_user_id.clone(),
        entity_type: OutboxEntityType::Sale,
        entity_id: sale.id.clone(),
        operation: "sale.finalized".to_string(),
        payload_version: 1,
        payload_hash: payload_hash.clone(),
        status: OutboxStatus::Pending,
        attempt_count: 0,
        last_error: None,
        created_at: input.now_iso.clone(),
    };

    let audit_log = AuditLogEntry {
        id: format!("aud-{}", sale.id),
        organization_id: input.organization_id.clone(),
        actor_uid: input.actor.auth_user_id.clone(),
        actor_role: ActorRole::from_staff(input.actor.role),
        action: "sale.finalized".to_string(),
        entity_type: "sale".to_string(),
        entity_id: sale.id.clone(),
        summary: format!(
            "Vente POS {} finalisée ({})",
            sale.receipt_number,
            format_money_dzd(sale.total_minor)
        ),
        created_at: input.now_iso.clone(),
    };

    Ok(FinalizePosSaleResult {
        sale,
        movements,
        outbox_event,
        audit_log,
        replayed: false,
    })
}

impl ActorRole {
    pub fn from_staff(role: StaffRole) -> Self {
        match role {
            StaffRole::Owner => ActorRole::Owner,
            StaffRole::Admin => ActorRole::Admin,
            StaffRole::Manager => ActorRole::Manager,
            StaffRole::Cashier => ActorRole::Cashier,
            StaffRole::Courier => ActorRole::Courier,
        }
    }
}

/// ABSOLUTE INVARIANT: finalized sales cannot be edited or deleted by ANY
/// role, including Owner and Admin. Corrections go through returns.
pub fn attempt_mutate_finalized_sale(sale: &Sale, actor: &OrganizationMember) -> DomainResult<()> {
    Err(DomainError::new(
        "ERR_SALE_IMMUTABLE",
        format!(
            "Modification interdite (rôle {}) : la vente {} est finalisée et immuable. Créez un retour ou un avoir séparé.",
            actor.role.as_str(),
            sale.receipt_number
        ),
    ))
}

pub fn attempt_delete_finalized_sale(sale: &Sale, actor: &OrganizationMember) -> DomainResult<()> {
    Err(DomainError::new(
        "ERR_SALE_IMMUTABLE",
        format!(
            "Suppression interdite (rôle {}) : la vente {} est immuable.",
            actor.role.as_str(),
            sale.receipt_number
        ),
    ))
}

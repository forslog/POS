//! Domain types ported from `src/domain/types.ts`.
//!
//! Field and enum spellings serialize (serde, camelCase) to the exact
//! JSON shape used by the TypeScript app and the Supabase schema, so a
//! sale produced by the Rust desktop app is interchangeable with one
//! produced by the current web/PWA code.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LanguageCode {
    Fr,
    Ar,
    En,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum StaffRole {
    Owner,
    Admin,
    Manager,
    Cashier,
    Courier,
}

impl StaffRole {
    pub fn as_str(&self) -> &'static str {
        match self {
            StaffRole::Owner => "owner",
            StaffRole::Admin => "admin",
            StaffRole::Manager => "manager",
            StaffRole::Cashier => "cashier",
            StaffRole::Courier => "courier",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ActorRole {
    Owner,
    Admin,
    Manager,
    Cashier,
    Courier,
    Customer,
    Guest,
}

impl ActorRole {
    pub fn as_str(&self) -> &'static str {
        match self {
            ActorRole::Owner => "owner",
            ActorRole::Admin => "admin",
            ActorRole::Manager => "manager",
            ActorRole::Cashier => "cashier",
            ActorRole::Courier => "courier",
            ActorRole::Customer => "customer",
            ActorRole::Guest => "guest",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AppSpace {
    Storefront,
    Client,
    Pos,
    Backoffice,
    Courier,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Permission {
    #[serde(rename = "pos.access")]
    PosAccess,
    #[serde(rename = "sales.create")]
    SalesCreate,
    #[serde(rename = "sales.view_all")]
    SalesViewAll,
    #[serde(rename = "sales.refund")]
    SalesRefund,
    #[serde(rename = "discount.apply")]
    DiscountApply,
    #[serde(rename = "products.manage")]
    ProductsManage,
    #[serde(rename = "products.update_price")]
    ProductsUpdatePrice,
    #[serde(rename = "stock.adjust")]
    StockAdjust,
    #[serde(rename = "orders.view")]
    OrdersView,
    #[serde(rename = "orders.accept")]
    OrdersAccept,
    #[serde(rename = "orders.reject")]
    OrdersReject,
    #[serde(rename = "orders.prepare")]
    OrdersPrepare,
    #[serde(rename = "orders.cancel")]
    OrdersCancel,
    #[serde(rename = "deliveries.view")]
    DeliveriesView,
    #[serde(rename = "deliveries.assign")]
    DeliveriesAssign,
    #[serde(rename = "deliveries.update_status")]
    DeliveriesUpdateStatus,
    #[serde(rename = "deliveries.record_attempt")]
    DeliveriesRecordAttempt,
    #[serde(rename = "deliveries.confirm_delivery")]
    DeliveriesConfirmDelivery,
    #[serde(rename = "deliveries.manage_zones")]
    DeliveriesManageZones,
    #[serde(rename = "cod.record_collection")]
    CodRecordCollection,
    #[serde(rename = "cod.reconcile")]
    CodReconcile,
    #[serde(rename = "users.manage")]
    UsersManage,
    #[serde(rename = "suppliers.manage")]
    SuppliersManage,
    #[serde(rename = "store.manage")]
    StoreManage,
    #[serde(rename = "integrations.manage")]
    IntegrationsManage,
    #[serde(rename = "sync.manage")]
    SyncManage,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Store {
    pub id: String,
    pub organization_id: String,
    pub name: String,
    pub wilaya: String,
    pub commune: String,
    pub phone: String,
    pub warehouse_id: String,
    pub register_id: String,
    pub click_and_collect_enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrganizationMember {
    pub id: String,
    pub organization_id: String,
    pub auth_user_id: String,
    pub display_name: String,
    pub email: String,
    pub role: StaffRole,
    pub store_ids: Vec<String>,
    /// e.g. 1000 = 10%
    pub max_discount_bps: i64,
    /// Integer minor units (100 = 1 DZD)
    pub max_refund_minor: i64,
    pub is_active: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Product {
    pub id: String,
    pub organization_id: String,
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
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub image_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub image_license_source: Option<String>,
    pub is_exact_photo: bool,
    pub allow_offline_sale: bool,
    pub is_public: bool,
    pub version: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StockMovementReason {
    PurchaseReceipt,
    PosSale,
    WebReservation,
    WebRelease,
    ReturnRestock,
    Adjustment,
    Transfer,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StockReferenceType {
    PosSale,
    WebOrder,
    Return,
    Manual,
    Seed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StockMovement {
    pub id: String,
    pub organization_id: String,
    pub warehouse_id: String,
    pub product_id: String,
    pub delta: f64,
    pub reason: StockMovementReason,
    pub reference_type: StockReferenceType,
    pub reference_id: String,
    pub actor_uid: String,
    pub idempotency_key: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RegisterSessionStatus {
    Open,
    Closed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisterSession {
    pub id: String,
    pub organization_id: String,
    pub store_id: String,
    pub register_id: String,
    pub opened_by_uid: String,
    pub opened_by_name: String,
    pub opening_cash_minor: i64,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub closing_cash_minor: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub expected_cash_minor: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub variance_minor: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub variance_note: Option<String>,
    pub status: RegisterSessionStatus,
    pub opened_at: String,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub closed_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaleLine {
    pub id: String,
    pub product_id: String,
    pub snapshot_name: String,
    pub snapshot_sku: String,
    pub unit_price_minor: i64,
    pub quantity: f64,
    pub line_total_minor: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PaymentMethod {
    Cash,
    Card,
    Mixed,
}

impl PaymentMethod {
    pub fn as_str(&self) -> &'static str {
        match self {
            PaymentMethod::Cash => "cash",
            PaymentMethod::Card => "card",
            PaymentMethod::Mixed => "mixed",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SaleStatus {
    Completed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SyncState {
    Synced,
    PendingServer,
    PendingCloud,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Sale {
    pub id: String,
    pub receipt_number: String,
    pub organization_id: String,
    pub store_id: String,
    pub register_id: String,
    pub session_id: String,
    pub cashier_uid: String,
    pub cashier_name: String,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub customer_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub customer_name: Option<String>,
    pub currency: String,
    pub payment_method: PaymentMethod,
    pub amount_tendered_minor: i64,
    pub change_due_minor: i64,
    pub subtotal_minor: i64,
    pub discount_minor: i64,
    pub tax_minor: i64,
    pub total_minor: i64,
    pub status: SaleStatus,
    pub immutable: bool,
    pub idempotency_key: String,
    pub payload_hash: String,
    pub lines: Vec<SaleLine>,
    pub finalized_at: String,
    pub sync_state: SyncState,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OutboxEntityType {
    Sale,
    WebOrder,
    Delivery,
    CodCollection,
    Return,
    StockMovement,
    Product,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OutboxStatus {
    Pending,
    InFlight,
    Acked,
    Conflict,
    DeadLetter,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutboxEvent {
    pub event_id: String,
    pub organization_id: String,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub store_id: Option<String>,
    pub device_id: String,
    pub actor_uid: String,
    pub entity_type: OutboxEntityType,
    pub entity_id: String,
    pub operation: String,
    pub payload_version: i64,
    pub payload_hash: String,
    pub status: OutboxStatus,
    pub attempt_count: i64,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub last_error: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditLogEntry {
    pub id: String,
    pub organization_id: String,
    pub actor_uid: String,
    pub actor_role: ActorRole,
    pub action: String,
    pub entity_type: String,
    pub entity_id: String,
    pub summary: String,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrganizationQuotas {
    pub max_stores: i64,
    pub max_registers: i64,
    pub max_members: i64,
    pub max_products: i64,
    pub max_offline_devices: i64,
    pub max_monthly_orders: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShopBrandConfig {
    pub shop_name: String,
    pub tagline: String,
    pub logo_url: String,
    pub wilaya: String,
    pub commune: String,
    pub address: String,
    pub phone: String,
    pub email: String,
    pub nif: String,
    pub rc: String,
    pub receipt_header_note: String,
    pub receipt_footer_note: String,
    pub show_logo_on_receipt: bool,
    pub updated_at: String,
}

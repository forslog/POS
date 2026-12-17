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
    #[serde(rename = "signage.view")]
    SignageView,
    #[serde(rename = "signage.manage")]
    SignageManage,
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
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub updated_at: Option<String>,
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

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OrderStatus {
    Draft,
    Placed,
    Accepted,
    Preparing,
    ReadyForDispatch,
    Completed,
    Cancelled,
    Rejected,
}

impl OrderStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            OrderStatus::Draft => "draft",
            OrderStatus::Placed => "placed",
            OrderStatus::Accepted => "accepted",
            OrderStatus::Preparing => "preparing",
            OrderStatus::ReadyForDispatch => "ready_for_dispatch",
            OrderStatus::Completed => "completed",
            OrderStatus::Cancelled => "cancelled",
            OrderStatus::Rejected => "rejected",
        }
    }

    pub fn from_str(value: &str) -> Option<Self> {
        match value {
            "draft" => Some(OrderStatus::Draft),
            "placed" => Some(OrderStatus::Placed),
            "accepted" => Some(OrderStatus::Accepted),
            "preparing" => Some(OrderStatus::Preparing),
            "ready_for_dispatch" => Some(OrderStatus::ReadyForDispatch),
            "completed" => Some(OrderStatus::Completed),
            "cancelled" => Some(OrderStatus::Cancelled),
            "rejected" => Some(OrderStatus::Rejected),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DeliveryStatus {
    NotScheduled,
    Scheduled,
    Assigned,
    PickedUp,
    InTransit,
    OutForDelivery,
    Delivered,
    DeliveryFailed,
    ReturnedToStore,
    ReturnInProgress,
}

impl DeliveryStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            DeliveryStatus::NotScheduled => "not_scheduled",
            DeliveryStatus::Scheduled => "scheduled",
            DeliveryStatus::Assigned => "assigned",
            DeliveryStatus::PickedUp => "picked_up",
            DeliveryStatus::InTransit => "in_transit",
            DeliveryStatus::OutForDelivery => "out_for_delivery",
            DeliveryStatus::Delivered => "delivered",
            DeliveryStatus::DeliveryFailed => "delivery_failed",
            DeliveryStatus::ReturnedToStore => "returned_to_store",
            DeliveryStatus::ReturnInProgress => "return_in_progress",
        }
    }

    pub fn from_str(value: &str) -> Option<Self> {
        match value {
            "not_scheduled" => Some(DeliveryStatus::NotScheduled),
            "scheduled" => Some(DeliveryStatus::Scheduled),
            "assigned" => Some(DeliveryStatus::Assigned),
            "picked_up" => Some(DeliveryStatus::PickedUp),
            "in_transit" => Some(DeliveryStatus::InTransit),
            "out_for_delivery" => Some(DeliveryStatus::OutForDelivery),
            "delivered" => Some(DeliveryStatus::Delivered),
            "delivery_failed" => Some(DeliveryStatus::DeliveryFailed),
            "returned_to_store" => Some(DeliveryStatus::ReturnedToStore),
            "return_in_progress" => Some(DeliveryStatus::ReturnInProgress),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PaymentStatus {
    PendingCollection,
    PartiallyCollected,
    Collected,
    CollectionFailed,
    Refunded,
    Cancelled,
}

impl PaymentStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            PaymentStatus::PendingCollection => "pending_collection",
            PaymentStatus::PartiallyCollected => "partially_collected",
            PaymentStatus::Collected => "collected",
            PaymentStatus::CollectionFailed => "collection_failed",
            PaymentStatus::Refunded => "refunded",
            PaymentStatus::Cancelled => "cancelled",
        }
    }

    pub fn from_str(value: &str) -> Option<Self> {
        match value {
            "pending_collection" => Some(PaymentStatus::PendingCollection),
            "partially_collected" => Some(PaymentStatus::PartiallyCollected),
            "collected" => Some(PaymentStatus::Collected),
            "collection_failed" => Some(PaymentStatus::CollectionFailed),
            "refunded" => Some(PaymentStatus::Refunded),
            "cancelled" => Some(PaymentStatus::Cancelled),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FulfillmentMode {
    HomeDelivery,
    ClickAndCollect,
}

impl FulfillmentMode {
    pub fn as_str(&self) -> &'static str {
        match self {
            FulfillmentMode::HomeDelivery => "home_delivery",
            FulfillmentMode::ClickAndCollect => "click_and_collect",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeliveryZone {
    pub id: String,
    pub organization_id: String,
    pub store_id: String,
    pub wilaya: String,
    pub commune: String,
    pub fee_minor: i64,
    pub free_threshold_minor: Option<i64>,
    pub min_order_minor: i64,
    pub estimated_delay_label: String,
    pub is_active: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebOrderLine {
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
pub enum TimelineDimension {
    Order,
    Delivery,
    Payment,
}

impl TimelineDimension {
    pub fn as_str(&self) -> &'static str {
        match self {
            TimelineDimension::Order => "order",
            TimelineDimension::Delivery => "delivery",
            TimelineDimension::Payment => "payment",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrderTimelineEntry {
    pub id: String,
    pub timestamp: String,
    pub actor_uid: String,
    pub actor_name: String,
    pub dimension: TimelineDimension,
    pub from_state: String,
    pub to_state: String,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub note: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeliveryAttempt {
    pub id: String,
    pub timestamp: String,
    pub courier_uid: String,
    pub outcome: String,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub recipient_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub otp_verified: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub signature_data_url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebOrder {
    pub id: String,
    pub order_number: String,
    pub tracking_token: String,
    pub organization_id: String,
    pub store_id: String,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub customer_uid: Option<String>,
    pub customer_name: String,
    pub customer_phone: String,
    pub wilaya: String,
    pub commune: String,
    pub address_line: String,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub landmark: Option<String>,
    pub fulfillment_mode: FulfillmentMode,
    pub payment_method: String,
    pub order_status: OrderStatus,
    pub delivery_status: DeliveryStatus,
    pub payment_status: PaymentStatus,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub assigned_courier_uid: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub assigned_courier_name: Option<String>,
    pub subtotal_minor: i64,
    pub discount_minor: i64,
    pub delivery_fee_minor: i64,
    pub total_minor: i64,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub cod_collected_minor: Option<i64>,
    pub currency: String,
    pub lines: Vec<WebOrderLine>,
    pub timeline: Vec<OrderTimelineEntry>,
    pub attempts: Vec<DeliveryAttempt>,
    pub delivery_otp: String,
    pub idempotency_key: String,
    pub created_at: String,
    pub updated_at: String,
    pub sync_state: SyncState,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodCollection {
    pub id: String,
    pub organization_id: String,
    pub store_id: String,
    pub order_id: String,
    pub order_number: String,
    pub courier_uid: String,
    pub courier_name: String,
    pub device_id: String,
    pub amount_minor: i64,
    pub idempotency_key: String,
    pub payload_hash: String,
    pub reconciled: bool,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub reconciliation_id: Option<String>,
    pub collected_at: String,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub recipient_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub recorded_by_uid: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub signature_storage_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub signature_url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CourierReconciliation {
    pub id: String,
    pub organization_id: String,
    pub store_id: String,
    pub courier_uid: String,
    pub courier_name: String,
    pub expected_minor: i64,
    pub handed_over_minor: i64,
    pub variance_minor: i64,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub justification: Option<String>,
    pub verified_by_uid: String,
    pub collection_ids: Vec<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReturnStatus {
    Requested,
    UnderReview,
    Approved,
    Rejected,
    AwaitingItem,
    Received,
    Inspected,
    RefundPending,
    Refunded,
    Restocked,
    Closed,
    Cancelled,
}

impl ReturnStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            ReturnStatus::Requested => "requested",
            ReturnStatus::UnderReview => "under_review",
            ReturnStatus::Approved => "approved",
            ReturnStatus::Rejected => "rejected",
            ReturnStatus::AwaitingItem => "awaiting_item",
            ReturnStatus::Received => "received",
            ReturnStatus::Inspected => "inspected",
            ReturnStatus::RefundPending => "refund_pending",
            ReturnStatus::Refunded => "refunded",
            ReturnStatus::Restocked => "restocked",
            ReturnStatus::Closed => "closed",
            ReturnStatus::Cancelled => "cancelled",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InspectionCondition {
    Resellable,
    Damaged,
    Incomplete,
    ToInspect,
}

impl InspectionCondition {
    pub fn as_str(&self) -> &'static str {
        match self {
            InspectionCondition::Resellable => "resellable",
            InspectionCondition::Damaged => "damaged",
            InspectionCondition::Incomplete => "incomplete",
            InspectionCondition::ToInspect => "to_inspect",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReturnLine {
    pub product_id: String,
    pub snapshot_name: String,
    pub quantity: f64,
    pub unit_price_minor: i64,
    pub line_refund_minor: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReturnSourceType {
    PosSale,
    WebOrder,
}

impl ReturnSourceType {
    pub fn as_str(&self) -> &'static str {
        match self {
            ReturnSourceType::PosSale => "pos_sale",
            ReturnSourceType::WebOrder => "web_order",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReturnRecord {
    pub id: String,
    pub return_number: String,
    pub organization_id: String,
    pub store_id: String,
    pub source_type: ReturnSourceType,
    pub source_id: String,
    pub source_reference: String,
    pub status: ReturnStatus,
    pub reason: String,
    pub inspection_condition: InspectionCondition,
    pub refund_amount_minor: i64,
    pub requires_approval: bool,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub approved_by_uid: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub refund_idempotency_key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub refunded_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub restocked_at: Option<String>,
    pub lines: Vec<ReturnLine>,
    pub created_by_uid: String,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomerAddress {
    pub id: String,
    pub label: String,
    pub wilaya: String,
    pub commune: String,
    pub address_line: String,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub landmark: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomerProfile {
    pub id: String,
    pub auth_user_id: String,
    pub display_name: String,
    pub phone: String,
    pub email: String,
    pub addresses: Vec<CustomerAddress>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Supplier {
    pub id: String,
    pub organization_id: String,
    pub name: String,
    pub contact_name: String,
    pub phone: String,
    pub email: String,
    pub wilaya: String,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub nif: Option<String>,
    pub is_active: bool,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PurchaseOrderStatus {
    Draft,
    Ordered,
    PartiallyReceived,
    Received,
    Cancelled,
}

impl PurchaseOrderStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            PurchaseOrderStatus::Draft => "draft",
            PurchaseOrderStatus::Ordered => "ordered",
            PurchaseOrderStatus::PartiallyReceived => "partially_received",
            PurchaseOrderStatus::Received => "received",
            PurchaseOrderStatus::Cancelled => "cancelled",
        }
    }

    pub fn from_str(value: &str) -> Option<Self> {
        match value {
            "draft" => Some(PurchaseOrderStatus::Draft),
            "ordered" => Some(PurchaseOrderStatus::Ordered),
            "partially_received" => Some(PurchaseOrderStatus::PartiallyReceived),
            "received" => Some(PurchaseOrderStatus::Received),
            "cancelled" => Some(PurchaseOrderStatus::Cancelled),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PurchaseOrderLine {
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub variant_id: Option<String>,
    pub product_id: String,
    pub snapshot_name: String,
    pub snapshot_sku: String,
    pub quantity: f64,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub received_quantity: Option<f64>,
    pub unit_cost_minor: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PurchaseOrder {
    pub id: String,
    pub po_number: String,
    pub organization_id: String,
    pub store_id: String,
    pub warehouse_id: String,
    pub supplier_id: String,
    pub supplier_name: String,
    pub status: PurchaseOrderStatus,
    pub lines: Vec<PurchaseOrderLine>,
    pub total_cost_minor: i64,
    pub created_by_uid: String,
    pub created_at: String,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub received_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub note: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub updated_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub cancellation_reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub cancelled_at: Option<String>,
}

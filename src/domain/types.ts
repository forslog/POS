export type LanguageCode = 'fr' | 'ar' | 'en';

export type StaffRole = 'owner' | 'admin' | 'manager' | 'cashier' | 'courier';
export type ActorRole = StaffRole | 'customer' | 'guest';

export type AppSpace = 'storefront' | 'client' | 'pos' | 'backoffice' | 'courier';

export type Permission =
  | 'pos.access'
  | 'sales.create'
  | 'sales.view_all'
  | 'sales.refund'
  | 'discount.apply'
  | 'products.manage'
  | 'products.update_price'
  | 'stock.adjust'
  | 'orders.view'
  | 'orders.accept'
  | 'orders.reject'
  | 'orders.prepare'
  | 'orders.cancel'
  | 'deliveries.view'
  | 'deliveries.assign'
  | 'deliveries.update_status'
  | 'deliveries.record_attempt'
  | 'deliveries.confirm_delivery'
  | 'deliveries.manage_zones'
  | 'cod.record_collection'
  | 'cod.reconcile'
  | 'users.manage'
  | 'suppliers.manage'
  | 'store.manage'
  | 'integrations.manage'
  | 'sync.manage';

export interface Store {
  id: string;
  organizationId: string;
  name: string;
  wilaya: string;
  commune: string;
  phone: string;
  warehouseId: string;
  registerId: string;
  clickAndCollectEnabled: boolean;
}

export interface OrganizationMember {
  id: string;
  organizationId: string;
  firebaseUid: string;
  displayName: string;
  email: string;
  role: StaffRole;
  storeIds: string[];
  maxDiscountBps: number; // e.g., 1000 = 10%
  maxRefundMinor: number; // integer minor units (100 = 1 DZD)
  isActive: boolean;
}

export interface CustomerProfile {
  id: string;
  firebaseUid: string;
  displayName: string;
  phone: string;
  email: string;
  addresses: CustomerAddress[];
}

export interface CustomerAddress {
  id: string;
  label: string;
  wilaya: string;
  commune: string;
  addressLine: string;
  landmark?: string;
}

export interface Product {
  id: string;
  organizationId: string;
  sku: string;
  barcode: string;
  name: string;
  nameAr: string;
  category: string;
  description: string;
  unit: string;
  unitPriceMinor: number;
  costPriceMinor: number;
  taxBps: number;
  imageUrl?: string;
  imageLicenseSource?: string;
  isExactPhoto: boolean;
  allowOfflineSale: boolean;
  isPublic: boolean;
  version: number;
}

export type StockMovementReason =
  | 'purchase_receipt'
  | 'pos_sale'
  | 'web_reservation'
  | 'web_release'
  | 'return_restock'
  | 'adjustment'
  | 'transfer';

export interface StockMovement {
  id: string;
  organizationId: string;
  warehouseId: string;
  productId: string;
  delta: number;
  reason: StockMovementReason;
  referenceType: 'pos_sale' | 'web_order' | 'return' | 'manual' | 'seed';
  referenceId: string;
  actorUid: string;
  idempotencyKey: string;
  createdAt: string;
}

export interface RegisterSession {
  id: string;
  organizationId: string;
  storeId: string;
  registerId: string;
  openedByUid: string;
  openedByName: string;
  openingCashMinor: number;
  closingCashMinor?: number;
  expectedCashMinor?: number;
  varianceMinor?: number;
  varianceNote?: string;
  status: 'open' | 'closed';
  openedAt: string;
  closedAt?: string;
}

export interface SaleLine {
  id: string;
  productId: string;
  snapshotName: string;
  snapshotSku: string;
  unitPriceMinor: number;
  quantity: number;
  lineTotalMinor: number;
}

export interface Sale {
  id: string;
  receiptNumber: string;
  organizationId: string;
  storeId: string;
  registerId: string;
  sessionId: string;
  cashierUid: string;
  cashierName: string;
  customerId?: string;
  customerName?: string;
  currency: 'DZD';
  paymentMethod: 'cash' | 'card' | 'mixed';
  amountTenderedMinor: number;
  changeDueMinor: number;
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
  status: 'completed';
  immutable: true;
  idempotencyKey: string;
  payloadHash: string;
  lines: SaleLine[];
  finalizedAt: string;
  syncState: 'synced' | 'pending_server' | 'pending_cloud';
}

export type OrderStatus =
  | 'draft'
  | 'placed'
  | 'accepted'
  | 'preparing'
  | 'ready_for_dispatch'
  | 'completed'
  | 'cancelled'
  | 'rejected';

export type DeliveryStatus =
  | 'not_scheduled'
  | 'scheduled'
  | 'assigned'
  | 'picked_up'
  | 'in_transit'
  | 'out_for_delivery'
  | 'delivered'
  | 'delivery_failed'
  | 'returned_to_store'
  | 'return_in_progress';

export type PaymentStatus =
  | 'pending_collection'
  | 'partially_collected'
  | 'collected'
  | 'collection_failed'
  | 'refunded'
  | 'cancelled';

export interface DeliveryZone {
  id: string;
  organizationId: string;
  storeId: string;
  wilaya: string;
  commune: string;
  feeMinor: number;
  freeThresholdMinor: number | null;
  minOrderMinor: number;
  estimatedDelayLabel: string;
  isActive: boolean;
}

export interface WebOrderLine {
  id: string;
  productId: string;
  snapshotName: string;
  snapshotSku: string;
  unitPriceMinor: number;
  quantity: number;
  lineTotalMinor: number;
}

export interface OrderTimelineEntry {
  id: string;
  timestamp: string;
  actorUid: string;
  actorName: string;
  dimension: 'order' | 'delivery' | 'payment';
  fromState: string;
  toState: string;
  note?: string;
}

export interface DeliveryAttempt {
  id: string;
  timestamp: string;
  courierUid: string;
  outcome: 'delivered' | 'failed';
  reason?: string;
  recipientName?: string;
  otpVerified?: boolean;
  signatureDataUrl?: string;
}

export interface WebOrder {
  id: string;
  orderNumber: string;
  trackingToken: string;
  organizationId: string;
  storeId: string;
  customerUid?: string;
  customerName: string;
  customerPhone: string;
  wilaya: string;
  commune: string;
  addressLine: string;
  landmark?: string;
  fulfillmentMode: 'home_delivery' | 'click_and_collect';
  paymentMethod: 'cash_on_delivery';
  orderStatus: OrderStatus;
  deliveryStatus: DeliveryStatus;
  paymentStatus: PaymentStatus;
  assignedCourierUid?: string;
  assignedCourierName?: string;
  subtotalMinor: number;
  discountMinor: number;
  deliveryFeeMinor: number;
  totalMinor: number;
  currency: 'DZD';
  lines: WebOrderLine[];
  timeline: OrderTimelineEntry[];
  attempts: DeliveryAttempt[];
  deliveryOtp: string;
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
  syncState: 'synced' | 'pending_server' | 'pending_cloud';
}

export interface CodCollection {
  id: string;
  organizationId: string;
  storeId: string;
  orderId: string;
  orderNumber: string;
  courierUid: string;
  courierName: string;
  deviceId: string;
  amountMinor: number;
  idempotencyKey: string;
  payloadHash: string;
  reconciled: boolean;
  reconciliationId?: string;
  collectedAt: string;
}

export interface CourierReconciliation {
  id: string;
  organizationId: string;
  storeId: string;
  courierUid: string;
  courierName: string;
  expectedMinor: number;
  handedOverMinor: number;
  varianceMinor: number;
  justification?: string;
  verifiedByUid: string;
  collectionIds: string[];
  createdAt: string;
}

export type ReturnStatus =
  | 'requested'
  | 'under_review'
  | 'approved'
  | 'rejected'
  | 'awaiting_item'
  | 'received'
  | 'inspected'
  | 'refund_pending'
  | 'refunded'
  | 'restocked'
  | 'closed'
  | 'cancelled';

export type InspectionCondition = 'resellable' | 'damaged' | 'incomplete' | 'to_inspect';

export interface ReturnLine {
  productId: string;
  snapshotName: string;
  quantity: number;
  unitPriceMinor: number;
  lineRefundMinor: number;
}

export interface ReturnRecord {
  id: string;
  returnNumber: string;
  organizationId: string;
  storeId: string;
  sourceType: 'pos_sale' | 'web_order';
  sourceId: string;
  sourceReference: string;
  status: ReturnStatus;
  reason: string;
  inspectionCondition: InspectionCondition;
  refundAmountMinor: number;
  requiresApproval: boolean;
  approvedByUid?: string;
  refundIdempotencyKey?: string;
  refundedAt?: string;
  restockedAt?: string;
  lines: ReturnLine[];
  createdByUid: string;
  createdAt: string;
}

export interface OutboxEvent {
  eventId: string;
  organizationId: string;
  storeId?: string;
  deviceId: string;
  actorUid: string;
  entityType: 'sale' | 'web_order' | 'delivery' | 'cod_collection' | 'return' | 'stock_movement' | 'product';
  entityId: string;
  operation: string;
  payloadVersion: number;
  payloadHash: string;
  status: 'pending' | 'in_flight' | 'acked' | 'conflict' | 'dead_letter';
  attemptCount: number;
  lastError?: string;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  organizationId: string;
  actorUid: string;
  actorRole: ActorRole;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  createdAt: string;
}

export interface OrganizationQuotas {
  maxStores: number;
  maxRegisters: number;
  maxMembers: number;
  maxProducts: number;
  maxOfflineDevices: number;
  maxMonthlyOrders: number;
}

export interface FirebaseIntegrationSettings {
  enabled: boolean;
  projectId: string;
  authDomain: string;
  appId: string;
  providers: {
    emailPassword: boolean;
    phoneOtp: boolean;
    google: boolean;
  };
  customRoleClaim: string;
  uidStorageType: 'text';
}

export interface SupabaseIntegrationSettings {
  enabled: boolean;
  projectUrl: string;
  projectRef: string;
  region: string;
  dbSchema: string;
  publicBucket: string;
  privateBucket: string;
  realtimeEnabled: boolean;
  thirdPartyFirebaseAuthEnabled: boolean;
  outboxBatchSize: number;
  syncIntervalSeconds: number;
}

export interface CloudIntegrationConfig {
  firebase: FirebaseIntegrationSettings;
  supabase: SupabaseIntegrationSettings;
  updatedAt: string;
  updatedBy: string;
}

export interface ServerSecretsReadiness {
  hasFirebaseAdminEnv: boolean;
  hasSupabaseServiceRoleEnv: boolean;
  hasSupabasePublishableEnv: boolean;
  hasSupabaseUrlEnv: boolean;
}

export interface Supplier {
  id: string;
  organizationId: string;
  name: string;
  contactName: string;
  phone: string;
  email: string;
  wilaya: string;
  nif?: string;
  isActive: boolean;
}

export type PurchaseOrderStatus = 'draft' | 'ordered' | 'received' | 'cancelled';

export interface PurchaseOrderLine {
  productId: string;
  snapshotName: string;
  snapshotSku: string;
  quantity: number;
  unitCostMinor: number;
}

export interface PurchaseOrder {
  id: string;
  poNumber: string;
  organizationId: string;
  storeId: string;
  warehouseId: string;
  supplierId: string;
  supplierName: string;
  status: PurchaseOrderStatus;
  lines: PurchaseOrderLine[];
  totalCostMinor: number;
  createdByUid: string;
  createdAt: string;
  receivedAt?: string;
  note?: string;
}

export interface ShopBrandConfig {
  shopName: string;
  tagline: string;
  logoUrl: string;
  wilaya: string;
  commune: string;
  address: string;
  phone: string;
  email: string;
  nif: string;
  rc: string;
  receiptHeaderNote: string;
  receiptFooterNote: string;
  showLogoOnReceipt: boolean;
  updatedAt: string;
}


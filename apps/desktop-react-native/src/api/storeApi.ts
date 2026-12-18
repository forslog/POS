export type PosTicketDraftDto = { id: string; label: string; payload: Record<string, unknown>; revision: number; created_at: string; updated_at: string };

export type HealthResponse = { status: 'ok'; service: string };
export type MigrationStatus = {
  schema_ready: boolean;
  applied_count: number;
  expected_count: number;
  pending_versions: number[];
};
export type ReadinessResponse = {
  status: 'ready' | 'not_ready';
  database: 'connected' | 'unavailable';
  migrations?: MigrationStatus;
};
export type InstallationStatus = {
  installation_id: string;
  cluster_id: string | null;
  role: 'first_run' | 'discovery' | 'standalone_server' | 'client_pending' | 'client' | 'server_conflict' | 'transfer_backup' | 'transfer_pending' | 'fenced' | 'recovery_required';
  epoch: number;
  created_at_unix_seconds: number;
};
export type DemoStatus = {
  status: 'not_started' | 'active' | 'expired';
  remaining_seconds: number | null;
  expired: boolean;
};
export type SyncStatus = {
  pending: number;
  in_flight: number;
  acked: number;
  conflict: number;
  dead_letter: number;
};

export type DeviceCredentials = {
  deviceId: string;
  deviceToken: string;
};

export type LicenseStatusSnapshot = {
  status: 'unlicensed' | 'active' | 'offline_grace' | 'invalid';
  entitled: boolean;
  installation_id: string;
  device_key_fingerprint: string;
  pending_challenge_nonce: string | null;
  pending_challenge_expires_at: number | null;
  license_id: string | null;
  customer_account_id: string | null;
  license_term: 'subscription' | 'lifetime' | null;
  deployment_mode: 'single_post' | 'multi_post' | null;
  max_servers: number | null;
  max_terminals: number | null;
  max_stores: number | null;
  max_registers: number | null;
  /** Deprecated compatibility field; the commercial account always has one organization. */
  max_organizations: number | null;
  expires_at: number | null;
  offline_valid_until: number | null;
  modules: string[];
  message: string | null;
};

export type BackupEnvelope = {
  checksum_sha256: string;
  payload: {
    schema_version: number;
    installation_id: string;
    organization_id: string;
    organization_name: string;
    stores: unknown[];
    warehouses: unknown[];
    registers: unknown[];
    products: unknown[];
    suppliers: unknown[];
    stock_movements: unknown[];
    stock_balances: unknown[];
    register_sessions: unknown[];
    sales: unknown[];
    returns: unknown[];
    sale_lines?: unknown[];
    return_lines?: unknown[];
    purchase_orders?: unknown[];
    purchase_order_lines?: unknown[];
    stock_counts?: unknown[];
    stock_count_lines?: unknown[];
    delivery_zones?: unknown[];
    web_orders?: unknown[];
    web_order_lines?: unknown[];
    cod_collections?: unknown[];
    courier_reconciliations?: unknown[];
    reconciliation_items?: unknown[];
    register_cash_movements?: unknown[];
    store_settings?: unknown[];
  };
};

export type BackupVerifySummary = {
  valid: boolean;
  organization_id: string;
  organization_name: string;
  stores: number;
  products: number;
  stock_movements: number;
  sales: number;
  returns: number;
  purchase_orders?: number;
  web_orders?: number;
  cod_collections?: number;
  register_cash_movements?: number;
};

export type CampaignStatus = 'draft' | 'published' | 'archived';
export type CampaignException = {
  id: string;
  starts_at_unix: number;
  ends_at_unix: number;
  reason: string;
};
export type WindowMode = 'borderless_fullscreen' | 'maximized' | 'windowed';
export type Banner = {
  id: string; enabled: boolean; text: string; logo_media_id: string | null;
  position: 'top' | 'bottom' | 'top_left' | 'top_right' | 'bottom_left' | 'bottom_right';
  size: 'small' | 'medium' | 'large'; color: string; background: string;
  opacity: number; scroll: boolean;
};
export type Playlist = {
  id: string;
  name: string;
  enabled: boolean;
  repeat: boolean;
  shuffle: boolean;
  fit: 'contain' | 'cover' | 'stretch';
  transition: 'cut' | 'fade';
  items: { media_id: string; order: number; duration_seconds: number | null }[];
  banners: Banner[];
};
export type DisplaySelector = 'primary' | 'any_secondary' | { device_path: string };
export type SignageDisplay = {
  id: string;
  label: string;
  selector: DisplaySelector;
  enabled: boolean;
  playlist_id: string | null;
  fit: Playlist['fit'];
  audio_enabled: boolean;
  muted: boolean;
  priority: number;
  window_mode?: WindowMode;
  clone_from_display_id?: string | null;
};
export type SignageCampaign = {
  id: string;
  name: string;
  priority: number;
  enabled: boolean;
  status?: CampaignStatus;
  starts_at_unix: number | null;
  ends_at_unix: number | null;
  windows: { weekday: number; start_second: number; end_second: number }[];
  exceptions?: CampaignException[];
  display_ids: string[];
  playlist_id: string;
  version?: number;
};
export type SignageMediaAsset = {
  id: string;
  kind: 'image' | 'video';
  cache_key: string;
  content_sha256: string;
  mime_type: string;
  duration_seconds: number | null;
  enabled: boolean;
  pinned?: boolean;
  byte_size?: number | null;
  source?: string | null;
  codec?: string | null;
  width?: number | null;
  height?: number | null;
};
export type SignageConfig = {
  contract_version: number;
  enabled: boolean;
  timezone: string;
  default_playlist_id: string | null;
  max_cache_bytes?: number | null;
  autostart_with_pos?: boolean;
  prevent_sleep?: boolean;
  reduced_motion?: boolean;
  performance_mode?: boolean;
  displays: SignageDisplay[];
  campaigns: SignageCampaign[];
  playlists: Playlist[];
  media: SignageMediaAsset[];
};
export type SignageMonitor = {
  device_path: string;
  gdi_name: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  primary: boolean;
  observed_at_unix_seconds: number;
  friendly_name?: string | null;
  edid_manufacturer?: string | null;
  edid_product_code?: string | null;
  output_technology?: string | null;
  orientation?: 'landscape' | 'portrait' | 'landscape_flipped' | 'portrait_flipped' | null;
  dpi?: number | null;
  scale_percent?: number | null;
  refresh_rate_hz?: number | null;
  available?: boolean;
};
export type SignageRuntimeState =
  | 'unassigned'
  | 'ready'
  | 'idle'
  | 'playing'
  | 'paused'
  | 'display_missing'
  | 'media_missing'
  | 'decoder_error'
  | 'stopping'
  | 'stopped'
  | 'degraded';
export type SignageRuntimeStatus = {
  display_id: string;
  state: SignageRuntimeState;
  current_media_sha: string | null;
  last_error: string | null;
  observed_at_unix_seconds: number;
  active_campaign_id?: string | null;
  active_playlist_id?: string | null;
  player_pid?: number | null;
  uptime_seconds?: number | null;
  restart_count?: number | null;
  cache_bytes?: number | null;
  cached_assets_count?: number | null;
};
export type SignageCacheStats = {
  total_bytes: number;
  file_count: number;
  active_media_count: number;
  pinned_media_count: number;
  unreferenced_media_count: number;
  orphan_purgeable_count: number;
  max_cache_bytes: number | null;
  media_dir_configured: boolean;
};
export type SignageDisplaySimulation = {
  display_id: string;
  display_label: string;
  display_enabled: boolean;
  selected_playlist_id: string | null;
  selected_campaign_id: string | null;
  overlapping_campaign_ids: string[];
  reason: string;
};
export type SignageSimulationReply = {
  unix_seconds: number;
  weekday: number;
  second_of_day: number;
  timezone: string;
  displays: SignageDisplaySimulation[];
};
export type SignageSnapshot = { revision: number; config: SignageConfig };
export type UploadSignageMediaReply = {
  added: boolean;
  asset: SignageMediaAsset;
  snapshot: SignageSnapshot;
};
export type PurgeSignageCacheReply = {
  removed_media_count: number;
  removed_files_count: number;
  snapshot: SignageSnapshot;
};
export type SignageAuditEntry = {
  id: number;
  action: string;
  config_revision: number;
  actor_id: string;
  details: Record<string, unknown>;
  occurred_at: string;
};
export type SignageAuth =
  | string
  | { adminToken?: string; sessionToken?: string; device?: DeviceCredentials | null; organizationId?: string | null; storeId?: string | null };

export type PrinterTarget =
  | { kind: 'tcp'; host: string; port: number }
  | { kind: 'windows_spooler'; printer_name: string };

export type ReceiptPreviewReply = {
  store_name: string;
  sale: SaleDto;
  receipt_text: string;
  escpos_base64: string;
};

export type PrintReply = {
  printed: boolean;
  bytes_sent: number;
  receipt_text: string;
};

export type StaffRole = 'owner' | 'admin' | 'manager' | 'cashier' | 'courier';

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
  | 'signage.view'
  | 'signage.manage'
  | 'integrations.manage'
  | 'sync.manage';

export type MembershipScope = {
  membership_id: string;
  organization_id: string;
  organization_name: string;
  store_id: string | null;
  store_name: string | null;
  role: StaffRole;
  permissions: Permission[];
};

export type AuthenticatedActor = {
  user_id: string;
  username: string;
  display_name: string;
  status: 'active' | 'suspended' | 'disabled';
  must_change_password: boolean;
  cloud_provider: string | null;
  cloud_subject: string | null;
  memberships: MembershipScope[];
};

export type LoginReply = {
  user_id: string;
  username: string;
  display_name: string;
  token: string;
  expires_in_seconds: number;
  must_change_password: boolean;
  memberships: MembershipScope[];
};

export type LocalStoreSummary = {
  id: string;
  organization_id: string;
  name: string;
  is_active: boolean;
};

export type LocalOrganizationSummary = {
  id: string;
  name: string;
  stores: LocalStoreSummary[];
};

export type LocalUserSummary = {
  id: string;
  username: string;
  display_name: string;
  status: 'active' | 'suspended' | 'disabled';
  must_change_password: boolean;
  cloud_provider: string | null;
  memberships: {
    membership_id: string;
    store_id: string | null;
    store_name: string | null;
    role: StaffRole;
    is_active: boolean;
  }[];
};

export type LocalAuditEntry = {
  id: number;
  organization_id: string | null;
  actor_user_id: string | null;
  subject_user_id: string | null;
  action: string;
  details: Record<string, unknown>;
  occurred_at: string;
};

export type StoreAccessReply = {
  store_id: string;
  organization_id: string;
  store_name: string;
  user_id: string;
  permissions: Permission[];
};

export type RegisterSessionDto = {
  id: string;
  organization_id: string;
  store_id: string;
  register_id: string;
  opened_by_uid: string;
  opened_by_name: string;
  opening_cash_minor: number;
  closing_cash_minor: number | null;
  expected_cash_minor: number | null;
  variance_minor: number | null;
  variance_note: string | null;
  status: 'open' | 'closed';
  opened_at: string;
  closed_at: string | null;
};

export type RegisterOverviewReply = {
  store_id: string;
  store_name: string;
  warehouse_id: string;
  register_id: string;
  register_name: string;
  open_session: RegisterSessionDto | null;
};

export type RegisterDto = {
  id: string;
  organization_id: string;
  store_id: string;
  name: string;
  is_default: boolean;
  is_active: boolean;
  open_session_id: string | null;
  created_at: string;
};

export type CashMovementDto = {
  id: string;
  organization_id: string;
  store_id: string;
  register_id: string;
  session_id: string;
  movement_type: 'pay_in' | 'pay_out';
  amount_minor: number;
  reason: string;
  actor_uid: string;
  actor_name: string;
  idempotency_key: string;
  created_at: string;
};

export type ZReportDto = {
  session_id: string;
  register_id: string;
  opened_by_name: string;
  opened_at: string;
  closed_at: string | null;
  status: string;
  ticket_count: number;
  opening_cash_minor: number;
  gross_ttc_minor: number;
  discount_minor: number;
  vat_minor: number;
  net_ht_minor: number;
  cash_sales_minor: number;
  card_sales_minor: number;
  mixed_sales_minor: number;
  pay_in_minor?: number;
  pay_out_minor?: number;
  expected_cash_minor: number;
  counted_cash_minor: number | null;
  variance_minor: number;
};

export type SaleLineDto = {
  id: string;
  productId: string;
  snapshotName: string;
  snapshotSku: string;
  unitPriceMinor: number;
  quantity: number;
  lineTotalMinor: number;
};

export type SaleDto = {
  id: string;
  receiptNumber: string;
  organizationId: string;
  storeId: string;
  registerId: string;
  sessionId: string;
  cashierUid: string;
  cashierName: string;
  customerId?: string | null;
  customerName?: string | null;
  currency: string;
  paymentMethod: 'cash' | 'card' | 'mixed';
  amountTenderedMinor: number;
  changeDueMinor: number;
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
  status: string;
  immutable: boolean;
  idempotencyKey: string;
  payloadHash: string;
  lines: SaleLineDto[];
  finalizedAt: string;
  syncState: string;
};

export type ReturnLineDto = {
  productId: string;
  snapshotName: string;
  quantity: number;
  unitPriceMinor: number;
  lineRefundMinor: number;
};

export type ReturnRecordDto = {
  id: string;
  returnNumber: string;
  organizationId: string;
  storeId: string;
  sourceType: 'pos_sale' | 'web_order';
  sourceId: string;
  sourceReference: string;
  status: string;
  reason: string;
  inspectionCondition: string;
  refundAmountMinor: number;
  requiresApproval: boolean;
  lines: ReturnLineDto[];
  createdByUid: string;
  createdAt: string;
};

export type ProductWithStockDto = {
  id: string;
  organization_id: string;
  sku: string;
  barcode: string;
  name: string;
  name_ar: string;
  category: string;
  description: string;
  unit: string;
  unit_price_minor: number;
  cost_price_minor: number;
  tax_bps: number;
  allow_offline_sale: boolean;
  is_public: boolean;
  is_active: boolean;
  version: number;
  quantity_on_hand: number;
  quantity_reserved: number;
  available_quantity: number;
};

export type StockBalanceDto = {
  product_id: string;
  sku: string;
  barcode: string;
  name: string;
  unit: string;
  quantity_on_hand: number;
  quantity_reserved: number;
  available_quantity: number;
  updated_at: string;
};

export type StockMovementDto = {
  id: string;
  product_id: string;
  sku: string;
  product_name: string;
  delta: number;
  reason: string;
  reference_type: string;
  reference_id: string;
  actor_uid: string;
  idempotency_key: string;
  created_at: string;
};

export type StockCountLineDto = {
  id: string;
  product_id: string;
  snapshot_sku: string;
  snapshot_name: string;
  expected_quantity: number;
  counted_quantity: number | null;
  note: string | null;
};

export type StockCountDto = {
  id: string;
  count_number: string;
  warehouse_id: string;
  status: 'in_progress' | 'completed' | 'cancelled';
  notes: string | null;
  created_by_uid: string;
  created_at: string;
  completed_at: string | null;
  lines: StockCountLineDto[];
};

export type SupplierDto = {
  id: string;
  organization_id: string;
  name: string;
  contact_name: string;
  phone: string;
  email: string;
  wilaya: string;
  nif: string | null;
  is_active: boolean;
};

export type PurchaseOrderLineDto = {
  id?: string;
  productId: string;
  snapshotName: string;
  snapshotSku: string;
  quantity: number;
  receivedQuantity?: number;
  unitCostMinor: number;
};

export type PurchaseOrderDto = {
  id: string;
  poNumber: string;
  organizationId: string;
  storeId: string;
  warehouseId: string;
  supplierId: string;
  supplierName: string;
  status: 'draft' | 'ordered' | 'partially_received' | 'received' | 'cancelled';
  lines: PurchaseOrderLineDto[];
  totalCostMinor: number;
  createdByUid: string;
  createdAt: string;
  receivedAt?: string | null;
  note?: string | null;
};

export type DeliveryZoneDto = {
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
};

export type WebOrderLineDto = {
  id: string;
  productId: string;
  snapshotName: string;
  snapshotSku: string;
  unitPriceMinor: number;
  quantity: number;
  lineTotalMinor: number;
};

export type WebOrderDto = {
  id: string;
  orderNumber: string;
  trackingToken: string;
  organizationId: string;
  storeId: string;
  customerName: string;
  customerPhone: string;
  wilaya: string;
  commune: string;
  addressLine: string;
  landmark?: string | null;
  fulfillmentMode: 'home_delivery' | 'click_and_collect';
  paymentMethod: string;
  orderStatus: string;
  deliveryStatus: string;
  paymentStatus: string;
  assignedCourierUid?: string | null;
  assignedCourierName?: string | null;
  subtotalMinor: number;
  discountMinor: number;
  deliveryFeeMinor: number;
  totalMinor: number;
  codCollectedMinor?: number | null;
  currency: string;
  lines: WebOrderLineDto[];
  deliveryOtp: string;
  createdAt: string;
  updatedAt: string;
};

export type CodCollectionDto = {
  id: string;
  organizationId: string;
  storeId: string;
  orderId: string;
  orderNumber: string;
  courierUid: string;
  courierName: string;
  deviceId: string;
  amountMinor: number;
  reconciled: boolean;
  reconciliationId?: string | null;
  collectedAt: string;
  recipientName?: string | null;
};

export type CourierReconciliationDto = {
  id: string;
  organizationId: string;
  storeId: string;
  courierUid: string;
  courierName: string;
  expectedMinor: number;
  handedOverMinor: number;
  varianceMinor: number;
  justification?: string | null;
  verifiedByUid: string;
  collectionIds: string[];
  createdAt: string;
};

export type OutboxEventDto = {
  id: string;
  tenant_id: string;
  aggregate_type: string;
  aggregate_id: string;
  event_type: string;
  schema_version: number;
  payload: Record<string, unknown>;
  state: 'pending' | 'in_flight' | 'acked' | 'conflict' | 'dead_letter';
  attempts: number;
  last_error: string | null;
  occurred_at: string;
  available_at: string;
  claim_token: string | null;
};

export type MarginReportDto = {
  store_id: string;
  from: string | null;
  to: string | null;
  session_id: string | null;
  ticket_count: number;
  revenue_ttc_minor: number;
  vat_minor: number;
  revenue_ht_minor: number;
  cogs_minor: number;
  gross_margin_minor: number;
  margin_percent: number;
  cost_data_complete: boolean;
  cost_missing_products: number;
  by_method: {
    cash_minor: number;
    card_minor: number;
    mixed_minor: number;
  };
  returns_count: number;
  refunded_total_minor: number;
  net_revenue_ttc_minor: number;
};

export type ProductAnalyticsRowDto = {
  product_id: string;
  sku: string;
  name: string;
  category: string;
  available_stock: number;
  active_order_units: number;
  pos_order_frequency: number;
  web_order_frequency: number;
  total_order_frequency: number;
  units_purchased: number;
  revenue_ttc_minor: number;
  revenue_ht_minor: number;
  cogs_minor: number;
  profit_minor: number;
  margin_percent: number;
  cost_data_complete: boolean;
  stock_cover_ratio: number;
};

export type AnalyticsRecommendationDto = {
  product_id: string;
  sku: string;
  name: string;
  kind: string;
  priority: string;
  available_stock: number;
  active_order_units: number;
  total_order_frequency: number;
  units_purchased: number;
  profit_minor: number;
  margin_percent: number;
  recommended_increase_units: number;
  reason: string;
};

export type AnalyticsReportDto = {
  store_id: string;
  warehouse_id: string;
  total_profit_minor: number;
  cost_missing_products: number;
  total_revenue_ht_minor: number;
  total_units_purchased: number;
  total_orders_count: number;
  rows: ProductAnalyticsRowDto[];
  recommendations: AnalyticsRecommendationDto[];
};

export type StoreAuditEventDto = {
  id: string;
  actor_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  details: Record<string, unknown>;
  occurred_at: string;
};

export type StoreSettingsDto = {
  organization_id: string;
  store_id: string;
  store_name: string;
  receipt_header: string | null;
  receipt_footer: string | null;
  nif: string | null;
  rc: string | null;
  nis: string | null;
  art: string | null;
  phone: string | null;
  address: string | null;
  default_tax_bps: number;
  updated_at: string | null;
};

export class StoreApiError extends Error {
  constructor(message: string, readonly status?: number, readonly code?: string) {
    super(message);
    this.name = 'StoreApiError';
  }
}

export class StoreApi {
  constructor(private readonly baseUrl = 'http://127.0.0.1:8765') {}

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: { Accept: 'application/json', ...init?.headers },
      });
    } catch {
      throw new StoreApiError('Serveur magasin inaccessible. Vérifiez que le service POS est démarré.');
    }

    const body = await response.json().catch(() => null);
    if (!response.ok) {
      const message = body && typeof body.message === 'string'
        ? body.message
        : `Le serveur a répondu HTTP ${response.status}.`;
      throw new StoreApiError(message, response.status, body?.code);
    }
    return body as T;
  }

  private authHeaders(sessionToken: string, extra?: Record<string, string>): Record<string, string> {
    return {
      Authorization: `Bearer ${sessionToken}`,
      'x-pos-session-token': sessionToken,
      ...extra,
    };
  }

  private businessHeaders(
    sessionToken: string,
    device: DeviceCredentials,
    extra?: Record<string, string>,
  ): Record<string, string> {
    return {
      Authorization: `Bearer ${sessionToken}`,
      'x-pos-session-token': sessionToken,
      'x-pos-device-id': device.deviceId,
      'x-pos-device-token': device.deviceToken,
      ...extra,
    };
  }

  private signageHeaders(auth: SignageAuth, extra?: Record<string, string>): Record<string, string> {
    if (typeof auth === 'string') {
      return { 'x-pos-admin-token': auth, ...extra };
    }
    if (auth.adminToken?.trim()) {
      return { 'x-pos-admin-token': auth.adminToken.trim(), ...extra };
    }
    if (auth.sessionToken && auth.device) {
      const scopeHeaders: Record<string, string> = {};
      if (auth.organizationId) scopeHeaders['x-pos-organization-id'] = auth.organizationId;
      if (auth.storeId) scopeHeaders['x-pos-store-id'] = auth.storeId;
      return this.businessHeaders(auth.sessionToken, auth.device, { ...scopeHeaders, ...extra });
    }
    return { ...extra };
  }

  health(): Promise<HealthResponse> {
    return this.request('/health');
  }

  readiness(): Promise<ReadinessResponse> {
    return this.request('/ready');
  }

  installationStatus(): Promise<InstallationStatus> {
    return this.request('/api/v1/installation/status');
  }

  licenseStatus(): Promise<LicenseStatusSnapshot> {
    return this.request('/api/v1/license/status');
  }

  requestLicenseChallenge(sessionToken: string): Promise<LicenseStatusSnapshot> {
    return this.request('/api/v1/license/challenge', {
      method: 'POST',
      headers: this.authHeaders(sessionToken),
    });
  }

  activateLicense(sessionToken: string, envelopeJson: string): Promise<LicenseStatusSnapshot> {
    return this.request('/api/v1/license/activate', {
      method: 'POST',
      headers: this.authHeaders(sessionToken, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ envelope_json: envelopeJson }),
    });
  }

  demoStatus(): Promise<DemoStatus> {
    return this.request('/api/v1/demo/status');
  }

  startDemo(): Promise<DemoStatus> {
    return this.request('/api/v1/demo/start', { method: 'POST' });
  }

  async requestDevicePairing(deviceId: string, displayName: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/api/v1/devices/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_id: deviceId, display_name: displayName }),
    }).catch(() => {
      throw new StoreApiError('Serveur magasin inaccessible.');
    });
    if (!response.ok) {
      const msg = await response.text().catch(() => '');
      throw new StoreApiError(msg || `HTTP ${response.status}`, response.status);
    }
  }

  approveDevice(adminToken: string, deviceId: string): Promise<{ device_id: string; credential: string; message: string }> {
    return this.request('/api/v1/devices/approve', {
      method: 'POST',
      headers: { 'x-pos-admin-token': adminToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_id: deviceId }),
    });
  }

  authBootstrapStatus(): Promise<{ initialized: boolean }> {
    return this.request('/api/v1/auth/bootstrap-status');
  }

  bootstrapOwner(payload: {
    organization_name: string;
    store_name: string;
    username: string;
    display_name: string;
    password: string;
  }): Promise<LoginReply> {
    return this.request('/api/v1/auth/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  login(username: string, password: string): Promise<LoginReply> {
    return this.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
  }

  logout(sessionToken: string): Promise<{ status: string }> {
    return this.request('/api/v1/auth/logout', {
      method: 'POST',
      headers: this.authHeaders(sessionToken),
    });
  }

  me(sessionToken: string): Promise<AuthenticatedActor> {
    return this.request('/api/v1/auth/me', {
      headers: this.authHeaders(sessionToken),
    });
  }

  changePassword(sessionToken: string, currentPassword: string, newPassword: string): Promise<{
    status: string;
    sessions_revoked: boolean;
    token: string;
    expires_in_seconds: number;
  }> {
    return this.request('/api/v1/auth/password/change', {
      method: 'POST',
      headers: this.authHeaders(sessionToken, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
    });
  }

  consumePasswordReset(token: string, newPassword: string): Promise<{ status: string; sessions_revoked: boolean }> {
    return this.request('/api/v1/auth/password/reset/consume', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, new_password: newPassword }),
    });
  }

  listOrganizations(sessionToken: string): Promise<LocalOrganizationSummary[]> {
    return this.request('/api/v1/auth/organizations', {
      headers: this.authHeaders(sessionToken),
    });
  }

  createStore(sessionToken: string, organizationId: string, name: string): Promise<LocalStoreSummary> {
    return this.request('/api/v1/auth/stores', {
      method: 'POST',
      headers: this.authHeaders(sessionToken, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ organization_id: organizationId, name }),
    });
  }

  listUsers(sessionToken: string, organizationId: string): Promise<LocalUserSummary[]> {
    return this.request(`/api/v1/auth/users?organization_id=${encodeURIComponent(organizationId)}`, {
      headers: this.authHeaders(sessionToken),
    });
  }

  createUser(
    sessionToken: string,
    payload: {
      organization_id: string;
      username: string;
      display_name: string;
      password: string;
      role: StaffRole;
      store_ids: string[];
      must_change_password?: boolean;
    },
  ): Promise<{ user_id: string; username: string; status: string; must_change_password: boolean }> {
    return this.request('/api/v1/auth/users', {
      method: 'POST',
      headers: this.authHeaders(sessionToken, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
  }

  setUserStatus(
    sessionToken: string,
    organizationId: string,
    userId: string,
    status: 'active' | 'suspended' | 'disabled',
  ): Promise<{ status: string; all_sessions_revoked: boolean }> {
    return this.request('/api/v1/auth/users/status', {
      method: 'POST',
      headers: this.authHeaders(sessionToken, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ organization_id: organizationId, user_id: userId, status }),
    });
  }

  revokeUserSessions(
    sessionToken: string,
    organizationId: string,
    userId: string,
  ): Promise<{ status: string; revoked_count: number }> {
    return this.request('/api/v1/auth/users/revoke-sessions', {
      method: 'POST',
      headers: this.authHeaders(sessionToken, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ organization_id: organizationId, user_id: userId }),
    });
  }

  issuePasswordReset(
    sessionToken: string,
    organizationId: string,
    userId: string,
  ): Promise<{ token: string; expires_in_seconds: number; delivery: string }> {
    return this.request('/api/v1/auth/password/reset/issue', {
      method: 'POST',
      headers: this.authHeaders(sessionToken, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ organization_id: organizationId, user_id: userId }),
    });
  }

  listAuthAudit(sessionToken: string, organizationId: string): Promise<LocalAuditEntry[]> {
    return this.request(`/api/v1/auth/audit?organization_id=${encodeURIComponent(organizationId)}`, {
      headers: this.authHeaders(sessionToken),
    });
  }

  checkStoreAccess(
    sessionToken: string,
    deviceId: string,
    deviceToken: string,
    storeId: string,
  ): Promise<StoreAccessReply> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/access`, {
      headers: this.businessHeaders(sessionToken, { deviceId, deviceToken }),
    });
  }

  // Recovery (available even when demo expires)
  exportBackup(sessionToken: string, device: DeviceCredentials, organizationId: string): Promise<BackupEnvelope> {
    return this.request(`/api/v1/recovery/backup?organization_id=${encodeURIComponent(organizationId)}`, {
      headers: this.businessHeaders(sessionToken, device),
    });
  }

  verifyBackup(sessionToken: string, device: DeviceCredentials, envelope: BackupEnvelope): Promise<BackupVerifySummary> {
    return this.request('/api/v1/recovery/verify', {
      method: 'POST',
      headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(envelope),
    });
  }

  restoreBackup(sessionToken: string, device: DeviceCredentials, envelope: BackupEnvelope): Promise<{ restored: boolean; summary: BackupVerifySummary }> {
    return this.request('/api/v1/recovery/restore', {
      method: 'POST',
      headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(envelope),
    });
  }

  // POS Register, Sales & Returns
  getCurrentRegister(sessionToken: string, device: DeviceCredentials, storeId: string): Promise<RegisterOverviewReply> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/register`, {
      headers: this.businessHeaders(sessionToken, device),
    });
  }

  listRegisters(sessionToken: string, device: DeviceCredentials, storeId: string): Promise<RegisterDto[]> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/registers`, {
      headers: this.businessHeaders(sessionToken, device),
    });
  }

  createRegister(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    payload: { name: string; is_default?: boolean },
  ): Promise<RegisterDto> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/registers`, {
      method: 'POST',
      headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
  }

  openRegister(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    openingCashMinor: number,
  ): Promise<RegisterSessionDto> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/register/open`, {
      method: 'POST',
      headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ opening_cash_minor: openingCashMinor }),
    });
  }

  closeRegister(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    payload: { session_id?: string; closing_cash_minor: number; variance_note?: string },
  ): Promise<{ session: RegisterSessionDto; z_report: ZReportDto }> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/register/close`, {
      method: 'POST',
      headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
  }

  listCashMovements(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    sessionId: string,
  ): Promise<CashMovementDto[]> {
    return this.request(
      `/api/v1/stores/${encodeURIComponent(storeId)}/register/sessions/${encodeURIComponent(sessionId)}/cash-movements`,
      { headers: this.businessHeaders(sessionToken, device) },
    );
  }

  recordCashMovement(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    payload: {
      session_id?: string;
      register_id?: string;
      movement_type: 'pay_in' | 'pay_out';
      amount_minor: number;
      reason: string;
      idempotency_key: string;
    },
  ): Promise<{ replayed: boolean; movement: CashMovementDto }> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/register/cash-movements`, {
      method: 'POST',
      headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
  }

  listRegisterSessions(sessionToken: string, device: DeviceCredentials, storeId: string): Promise<RegisterSessionDto[]> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/register/sessions`, {
      headers: this.businessHeaders(sessionToken, device),
    });
  }

  getSessionZReport(sessionToken: string, device: DeviceCredentials, storeId: string, sessionId: string): Promise<ZReportDto> {
    return this.request(
      `/api/v1/stores/${encodeURIComponent(storeId)}/register/sessions/${encodeURIComponent(sessionId)}/z-report`,
      { headers: this.businessHeaders(sessionToken, device) },
    );
  }

  listTicketDrafts(sessionToken: string, device: DeviceCredentials, storeId: string): Promise<PosTicketDraftDto[]> {
    return this.request('/api/v1/stores/' + encodeURIComponent(storeId) + '/ticket-drafts', { headers: this.businessHeaders(sessionToken, device) });
  }

  saveTicketDraft(sessionToken: string, device: DeviceCredentials, storeId: string, payload: { id: string; label: string; payload: Record<string, unknown>; expected_revision: number }): Promise<PosTicketDraftDto> {
    return this.request('/api/v1/stores/' + encodeURIComponent(storeId) + '/ticket-drafts', { method: 'PUT', headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }), body: JSON.stringify(payload) });
  }

  deleteTicketDraft(sessionToken: string, device: DeviceCredentials, storeId: string, draftId: string): Promise<{ deleted: boolean }> {
    return this.request('/api/v1/stores/' + encodeURIComponent(storeId) + '/ticket-drafts/' + encodeURIComponent(draftId), { method: 'DELETE', headers: this.businessHeaders(sessionToken, device) });
  }

  listSales(sessionToken: string, device: DeviceCredentials, storeId: string, limit = 40): Promise<SaleDto[]> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/sales?limit=${limit}`, {
      headers: this.businessHeaders(sessionToken, device),
    });
  }

  finalizeSale(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    payload: {
      idempotency_key: string;
      payment_method: 'cash' | 'card' | 'mixed';
      amount_tendered_minor: number;
      discount_minor: number;
      customer_name?: string;
      items: { product_id: string; quantity: number }[];
    },
  ): Promise<{ replayed: boolean; sale: SaleDto }> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/sales`, {
      method: 'POST',
      headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
  }

  listReturns(sessionToken: string, device: DeviceCredentials, storeId: string): Promise<ReturnRecordDto[]> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/returns`, {
      headers: this.businessHeaders(sessionToken, device),
    });
  }

  createReturn(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    payload: {
      source_type?: 'pos_sale' | 'web_order';
      source_id?: string;
      source_sale_id?: string;
      idempotency_key?: string;
      reason: string;
      condition?: 'resellable' | 'damaged' | 'incomplete';
      restock?: boolean;
      auto_process?: boolean;
      items: { product_id: string; quantity: number }[];
    },
  ): Promise<ReturnRecordDto> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/returns`, {
      method: 'POST',
      headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
  }

  transitionReturn(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    returnId: string,
    payload: {
      next_status: 'approved' | 'rejected' | 'refunded' | 'restocked' | 'closed';
      condition?: 'resellable' | 'damaged' | 'incomplete';
      restock?: boolean;
      note?: string;
    },
  ): Promise<ReturnRecordDto> {
    return this.request(
      `/api/v1/stores/${encodeURIComponent(storeId)}/returns/${encodeURIComponent(returnId)}/transition`,
      {
        method: 'POST',
        headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      },
    );
  }

  getSaleReceiptPreview(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    saleId: string,
    width = 42,
  ): Promise<ReceiptPreviewReply> {
    return this.request(
      `/api/v1/stores/${encodeURIComponent(storeId)}/sales/${encodeURIComponent(saleId)}/receipt?width=${width}`,
      { headers: this.businessHeaders(sessionToken, device) },
    );
  }

  printSaleReceipt(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    payload: {
      sale_id: string;
      target: PrinterTarget;
      paper_width?: number;
      open_drawer?: boolean;
    },
  ): Promise<PrintReply> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/printers/print-sale`, {
      method: 'POST',
      headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
  }

  printZReport(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    payload: {
      session_id: string;
      target: PrinterTarget;
      paper_width?: number;
    },
  ): Promise<PrintReply> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/printers/print-z-report`, {
      method: 'POST',
      headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
  }

  printTestTicket(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    payload: {
      target: PrinterTarget;
      paper_width?: number;
      open_drawer?: boolean;
    },
  ): Promise<PrintReply> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/printers/test`, {
      method: 'POST',
      headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
  }

  // Catalog, Stock, Counts, Suppliers & Purchase Orders
  listProducts(sessionToken: string, device: DeviceCredentials, storeId: string, query = ''): Promise<ProductWithStockDto[]> {
    const qs = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/products${qs}`, {
      headers: this.businessHeaders(sessionToken, device),
    });
  }

  scanProduct(sessionToken: string, device: DeviceCredentials, storeId: string, code: string): Promise<ProductWithStockDto> {
    return this.request(
      `/api/v1/stores/${encodeURIComponent(storeId)}/products/scan?code=${encodeURIComponent(code.trim())}`,
      { headers: this.businessHeaders(sessionToken, device) },
    );
  }

  createProduct(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    payload: {
      sku: string;
      barcode?: string;
      name: string;
      category?: string;
      unit?: string;
      unit_price_minor: number;
      cost_price_minor?: number;
      tax_bps?: number;
      initial_stock?: number;
    },
  ): Promise<ProductWithStockDto> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/products`, {
      method: 'POST',
      headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
  }

  updateProduct(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    productId: string,
    payload: {
      expected_version?: number;
      unit_price_minor?: number;
      name?: string;
      barcode?: string;
      is_active?: boolean;
    },
  ): Promise<ProductWithStockDto> {
    return this.request(
      `/api/v1/stores/${encodeURIComponent(storeId)}/products/${encodeURIComponent(productId)}`,
      {
        method: 'PATCH',
        headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      },
    );
  }

  listStock(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
  ): Promise<{ warehouse_id: string; balances: StockBalanceDto[]; recent_movements: StockMovementDto[] }> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/stock`, {
      headers: this.businessHeaders(sessionToken, device),
    });
  }

  adjustStock(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    payload: { idempotency_key: string; product_id: string; delta: number; reason?: string; note?: string },
  ): Promise<StockBalanceDto> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/stock/adjust`, {
      method: 'POST',
      headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
  }

  listStockCounts(sessionToken: string, device: DeviceCredentials, storeId: string): Promise<StockCountDto[]> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/stock-counts`, {
      headers: this.businessHeaders(sessionToken, device),
    });
  }

  startStockCount(sessionToken: string, device: DeviceCredentials, storeId: string, notes?: string): Promise<StockCountDto> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/stock-counts`, {
      method: 'POST',
      headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ notes }),
    });
  }

  recordStockCountLine(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    countId: string,
    productId: string,
    countedQuantity: number,
  ): Promise<{ recorded: boolean }> {
    return this.request(
      `/api/v1/stores/${encodeURIComponent(storeId)}/stock-counts/${encodeURIComponent(countId)}/lines`,
      {
        method: 'POST',
        headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ product_id: productId, counted_quantity: countedQuantity }),
      },
    );
  }

  finalizeStockCount(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    countId: string,
  ): Promise<{ status: string; count_number: string; adjustments: number }> {
    return this.request(
      `/api/v1/stores/${encodeURIComponent(storeId)}/stock-counts/${encodeURIComponent(countId)}/finalize`,
      { method: 'POST', headers: this.businessHeaders(sessionToken, device) },
    );
  }

  cancelStockCount(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    countId: string,
  ): Promise<{ status: string }> {
    return this.request(
      `/api/v1/stores/${encodeURIComponent(storeId)}/stock-counts/${encodeURIComponent(countId)}/cancel`,
      { method: 'POST', headers: this.businessHeaders(sessionToken, device) },
    );
  }

  listSuppliers(sessionToken: string, device: DeviceCredentials, storeId: string): Promise<SupplierDto[]> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/suppliers`, {
      headers: this.businessHeaders(sessionToken, device),
    });
  }

  createSupplier(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    payload: { name: string; contact_name?: string; phone?: string; email?: string; wilaya?: string; nif?: string },
  ): Promise<SupplierDto> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/suppliers`, {
      method: 'POST',
      headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
  }

  updateSupplier(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    supplierId: string,
    payload: {
      name?: string;
      contact_name?: string;
      phone?: string;
      email?: string;
      wilaya?: string;
      nif?: string;
      is_active?: boolean;
    },
  ): Promise<SupplierDto> {
    return this.request(
      `/api/v1/stores/${encodeURIComponent(storeId)}/suppliers/${encodeURIComponent(supplierId)}`,
      {
        method: 'PATCH',
        headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      },
    );
  }

  listPurchaseOrders(sessionToken: string, device: DeviceCredentials, storeId: string): Promise<PurchaseOrderDto[]> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/purchase-orders`, {
      headers: this.businessHeaders(sessionToken, device),
    });
  }

  createPurchaseOrder(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    payload: { supplier_id: string; note?: string; lines: { product_id: string; quantity: number; unit_cost_minor: number }[] },
  ): Promise<PurchaseOrderDto> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/purchase-orders`, {
      method: 'POST',
      headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
  }

  cancelPurchaseOrder(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    poId: string,
    reason?: string,
  ): Promise<PurchaseOrderDto> {
    return this.request(
      `/api/v1/stores/${encodeURIComponent(storeId)}/purchase-orders/${encodeURIComponent(poId)}/cancel`,
      {
        method: 'POST',
        headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
        body: JSON.stringify(reason ? { reason } : {}),
      },
    );
  }

  receivePurchaseOrder(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    poId: string,
    options?: {
      idempotency_key?: string;
      update_product_cost?: boolean;
      lines?: { product_id: string; quantity: number }[];
    },
  ): Promise<PurchaseOrderDto> {
    return this.request(
      `/api/v1/stores/${encodeURIComponent(storeId)}/purchase-orders/${encodeURIComponent(poId)}/receive`,
      {
        method: 'POST',
        headers: options
          ? this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' })
          : this.businessHeaders(sessionToken, device),
        ...(options ? { body: JSON.stringify(options) } : {}),
      },
    );
  }

  // Orders, Delivery Zones & COD
  listDeliveryZones(sessionToken: string, device: DeviceCredentials, storeId: string): Promise<DeliveryZoneDto[]> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/delivery-zones`, {
      headers: this.businessHeaders(sessionToken, device),
    });
  }

  upsertDeliveryZone(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    payload: {
      wilaya: string;
      commune?: string;
      fee_minor: number;
      min_order_minor?: number;
      estimated_delay_label?: string;
    },
  ): Promise<DeliveryZoneDto> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/delivery-zones`, {
      method: 'POST',
      headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
  }

  listOrders(sessionToken: string, device: DeviceCredentials, storeId: string): Promise<WebOrderDto[]> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/orders`, {
      headers: this.businessHeaders(sessionToken, device),
    });
  }

  getOrder(sessionToken: string, device: DeviceCredentials, storeId: string, orderId: string): Promise<WebOrderDto> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/orders/${encodeURIComponent(orderId)}`, {
      headers: this.businessHeaders(sessionToken, device),
    });
  }

  createOrder(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    payload: {
      idempotency_key: string;
      customer_name: string;
      customer_phone: string;
      wilaya: string;
      commune: string;
      address_line: string;
      fulfillment_mode?: 'home_delivery' | 'click_and_collect';
      items: { product_id: string; quantity: number }[];
    },
  ): Promise<{ replayed: boolean; order: WebOrderDto }> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/orders`, {
      method: 'POST',
      headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
  }

  transitionOrder(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    orderId: string,
    nextStatus: string,
    note?: string,
  ): Promise<WebOrderDto> {
    return this.request(
      `/api/v1/stores/${encodeURIComponent(storeId)}/orders/${encodeURIComponent(orderId)}/transition`,
      {
        method: 'POST',
        headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ next_status: nextStatus, note }),
      },
    );
  }

  transitionDelivery(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    orderId: string,
    payload: { next_status: string; assigned_courier_uid?: string; assigned_courier_name?: string; note?: string },
  ): Promise<WebOrderDto> {
    return this.request(
      `/api/v1/stores/${encodeURIComponent(storeId)}/orders/${encodeURIComponent(orderId)}/delivery-transition`,
      {
        method: 'POST',
        headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      },
    );
  }

  recordDeliveryAttempt(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    orderId: string,
    payload: { outcome?: 'failed' | 'attempt_failed'; reason: string; note?: string },
  ): Promise<WebOrderDto> {
    return this.request(
      `/api/v1/stores/${encodeURIComponent(storeId)}/orders/${encodeURIComponent(orderId)}/delivery-attempt`,
      {
        method: 'POST',
        headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      },
    );
  }

  recordCodCollection(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    orderId: string,
    payload: {
      idempotency_key: string;
      amount_minor: number;
      recipient_name: string;
      otp_input: string;
      signature_data_url: string;
    },
  ): Promise<{ replayed: boolean; collection: CodCollectionDto; order: WebOrderDto }> {
    return this.request(
      `/api/v1/stores/${encodeURIComponent(storeId)}/orders/${encodeURIComponent(orderId)}/cod`,
      {
        method: 'POST',
        headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      },
    );
  }

  listCodCollections(sessionToken: string, device: DeviceCredentials, storeId: string): Promise<CodCollectionDto[]> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/cod/collections`, {
      headers: this.businessHeaders(sessionToken, device),
    });
  }

  reconcileCod(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    payload: { courier_uid: string; courier_name?: string; handed_over_minor: number; justification?: string },
  ): Promise<CourierReconciliationDto> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/cod/reconcile`, {
      method: 'POST',
      headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
  }

  listCodReconciliations(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
  ): Promise<CourierReconciliationDto[]> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/cod/reconciliations`, {
      headers: this.businessHeaders(sessionToken, device),
    });
  }

  // Reports, CSV Export, Audit & Store Settings
  getMarginReport(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    filters?: { from?: string; to?: string; session_id?: string },
  ): Promise<MarginReportDto> {
    const params = new URLSearchParams();
    if (filters?.from?.trim()) params.set('from', filters.from.trim());
    if (filters?.to?.trim()) params.set('to', filters.to.trim());
    if (filters?.session_id?.trim()) params.set('session_id', filters.session_id.trim());
    const qs = params.toString() ? `?${params.toString()}` : '';
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/reports/margins${qs}`, {
      headers: this.businessHeaders(sessionToken, device),
    });
  }

  getDemandProfitAnalytics(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
  ): Promise<AnalyticsReportDto> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/reports/analytics`, {
      headers: this.businessHeaders(sessionToken, device),
    });
  }

  async exportSalesCsv(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    filters?: { from?: string; to?: string; session_id?: string },
  ): Promise<string> {
    const params = new URLSearchParams();
    if (filters?.from?.trim()) params.set('from', filters.from.trim());
    if (filters?.to?.trim()) params.set('to', filters.to.trim());
    if (filters?.session_id?.trim()) params.set('session_id', filters.session_id.trim());
    const qs = params.toString() ? `?${params.toString()}` : '';
    let response: Response;
    try {
      response = await fetch(
        `${this.baseUrl}/api/v1/stores/${encodeURIComponent(storeId)}/reports/sales.csv${qs}`,
        {
          headers: this.businessHeaders(sessionToken, device, { Accept: 'text/csv, application/json' }),
        },
      );
    } catch {
      throw new StoreApiError('Serveur magasin inaccessible. Vérifiez que le service POS est démarré.');
    }
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      const message =
        body && typeof body.message === 'string'
          ? body.message
          : `Le serveur a répondu HTTP ${response.status}.`;
      throw new StoreApiError(message, response.status, body?.code);
    }
    return response.text();
  }

  listStoreAudit(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    filters?: { limit?: number; action?: string },
  ): Promise<StoreAuditEventDto[]> {
    const params = new URLSearchParams();
    if (filters?.limit !== undefined) params.set('limit', String(filters.limit));
    if (filters?.action?.trim()) params.set('action', filters.action.trim());
    const qs = params.toString() ? `?${params.toString()}` : '';
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/audit${qs}`, {
      headers: this.businessHeaders(sessionToken, device),
    });
  }

  getStoreSettings(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
  ): Promise<StoreSettingsDto> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/settings`, {
      headers: this.businessHeaders(sessionToken, device),
    });
  }

  updateStoreSettings(
    sessionToken: string,
    device: DeviceCredentials,
    storeId: string,
    payload: {
      receipt_header?: string;
      receipt_footer?: string;
      nif?: string;
      rc?: string;
      nis?: string;
      art?: string;
      phone?: string;
      address?: string;
      default_tax_bps?: number;
    },
  ): Promise<StoreSettingsDto> {
    return this.request(`/api/v1/stores/${encodeURIComponent(storeId)}/settings`, {
      method: 'PUT',
      headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
  }

  // Sync
  syncStatus(sessionToken: string, device: DeviceCredentials): Promise<SyncStatus> {
    return this.request('/api/v1/sync/status', {
      headers: this.businessHeaders(sessionToken, device),
    });
  }

  listOutboxEvents(
    sessionToken: string,
    device: DeviceCredentials,
    organizationId: string,
    claim = false,
  ): Promise<OutboxEventDto[]> {
    return this.request(
      `/api/v1/sync/outbox?organization_id=${encodeURIComponent(organizationId)}&claim=${claim ? 'true' : 'false'}`,
      { headers: this.businessHeaders(sessionToken, device) },
    );
  }

  ackOutboxEvent(
    sessionToken: string,
    device: DeviceCredentials,
    payload: {
      organization_id: string;
      event_id: string;
      claim_token: string;
      result: 'acked' | 'conflict' | 'retry' | 'dead_letter';
      remote_receipt_id?: string;
      error_message?: string;
    },
  ): Promise<{ event_id: string; state: string; acked_at_unix: number }> {
    return this.request('/api/v1/sync/outbox/ack', {
      method: 'POST',
      headers: this.businessHeaders(sessionToken, device, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
  }

  signageConfig(auth: SignageAuth): Promise<SignageSnapshot> {
    return this.request('/api/v1/signage/config', { headers: this.signageHeaders(auth) });
  }

  signageMonitors(auth: SignageAuth): Promise<SignageMonitor[]> {
    return this.request('/api/v1/signage/monitors', { headers: this.signageHeaders(auth) });
  }

  signageRuntimeStatus(auth: SignageAuth): Promise<SignageRuntimeStatus[]> {
    return this.request('/api/v1/signage/status', { headers: this.signageHeaders(auth) });
  }

  signageAudit(auth: SignageAuth, action?: string, limit = 50): Promise<SignageAuditEntry[]> {
    const params = new URLSearchParams();
    if (action?.trim()) params.set('action', action.trim());
    params.set('limit', String(limit));
    return this.request(`/api/v1/signage/audit?${params.toString()}`, {
      headers: this.signageHeaders(auth),
    });
  }

  signageCacheStats(auth: SignageAuth): Promise<SignageCacheStats> {
    return this.request('/api/v1/signage/cache/stats', { headers: this.signageHeaders(auth) });
  }

  saveSignageConfig(auth: SignageAuth, revision: number, config: SignageConfig): Promise<SignageSnapshot> {
    return this.request('/api/v1/signage/config', {
      method: 'PUT',
      headers: this.signageHeaders(auth, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ expected_revision: revision, config }),
    });
  }

  simulateSignage(
    auth: SignageAuth,
    payload: { timestamp_unix?: number; config?: SignageConfig } = {},
  ): Promise<SignageSimulationReply> {
    return this.request('/api/v1/signage/simulate', {
      method: 'POST',
      headers: this.signageHeaders(auth, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
  }

  releaseSignageScreens(auth: SignageAuth): Promise<SignageSnapshot> {
    return this.request('/api/v1/signage/release', {
      method: 'POST',
      headers: this.signageHeaders(auth),
    });
  }

  importSignageMedia(auth: SignageAuth): Promise<number> {
    return this.request('/api/v1/signage/media/import', { method: 'POST', headers: this.signageHeaders(auth) });
  }

  uploadSignageMedia(
    auth: SignageAuth,
    payload: { filename: string; data_base64: string; duration_seconds?: number; pinned?: boolean },
  ): Promise<UploadSignageMediaReply> {
    return this.request('/api/v1/signage/media/upload', {
      method: 'POST',
      headers: this.signageHeaders(auth, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
  }

  setSignageMediaPin(auth: SignageAuth, mediaId: string, pinned: boolean): Promise<SignageSnapshot> {
    return this.request(`/api/v1/signage/media/${encodeURIComponent(mediaId)}/pin`, {
      method: 'POST',
      headers: this.signageHeaders(auth, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ pinned }),
    });
  }

  deleteSignageMedia(auth: SignageAuth, mediaId: string): Promise<SignageSnapshot> {
    return this.request(`/api/v1/signage/media/${encodeURIComponent(mediaId)}`, {
      method: 'DELETE',
      headers: this.signageHeaders(auth),
    });
  }

  purgeSignageCache(auth: SignageAuth): Promise<PurgeSignageCacheReply> {
    return this.request('/api/v1/signage/media/purge', {
      method: 'POST',
      headers: this.signageHeaders(auth),
    });
  }

  signageMediaSource(auth: SignageAuth, sha: string) {
    return { uri: `${this.baseUrl}/api/v1/signage/media/${sha}`, headers: this.signageHeaders(auth) };
  }
}

export const storeApi = new StoreApi();

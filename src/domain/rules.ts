import type {
  ActorRole,
  AppSpace,
  AuditLogEntry,
  CodCollection,
  CourierReconciliation,
  CustomerAddress,
  DeliveryStatus,
  DeliveryZone,
  InspectionCondition,
  OrderStatus,
  OrganizationMember,
  OutboxEvent,
  PaymentStatus,
  Permission,
  Product,
  RegisterSession,
  ReturnLine,
  ReturnRecord,
  ReturnStatus,
  Sale,
  SaleLine,
  StaffRole,
  StockMovement,
  WebOrder,
  WebOrderLine,
} from './types';
import { computeExclusiveLineTaxMinor } from './cart';

export class DomainError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = 'DomainError';
  }
}

const ROLE_PERMISSIONS: Record<StaffRole, Permission[]> = {
  owner: [
    'pos.access',
    'sales.create',
    'sales.view_all',
    'sales.refund',
    'discount.apply',
    'products.manage',
    'products.update_price',
    'stock.adjust',
    'orders.view',
    'orders.accept',
    'orders.reject',
    'orders.prepare',
    'orders.cancel',
    'deliveries.view',
    'deliveries.assign',
    'deliveries.update_status',
    'deliveries.record_attempt',
    'deliveries.confirm_delivery',
    'deliveries.manage_zones',
    'cod.record_collection',
    'cod.reconcile',
    'users.manage',
    'suppliers.manage',
    'store.manage',
    'signage.view',
    'signage.manage',
    'integrations.manage',
    'sync.manage',
  ],
  admin: [
    'pos.access',
    'sales.create',
    'sales.view_all',
    'sales.refund',
    'discount.apply',
    'products.manage',
    'products.update_price',
    'stock.adjust',
    'orders.view',
    'orders.accept',
    'orders.reject',
    'orders.prepare',
    'orders.cancel',
    'deliveries.view',
    'deliveries.assign',
    'deliveries.manage_zones',
    'cod.reconcile',
    'users.manage',
    'suppliers.manage',
    'store.manage',
    'signage.view',
    'signage.manage',
    'integrations.manage',
    'sync.manage',
  ],
  manager: [
    'pos.access',
    'sales.create',
    'sales.view_all',
    'sales.refund',
    'discount.apply',
    'products.manage',
    'stock.adjust',
    'suppliers.manage',
    'store.manage',
    'signage.view',
    'orders.view',
    'orders.accept',
    'orders.reject',
    'orders.prepare',
    'deliveries.view',
    'deliveries.assign',
    'cod.reconcile',
  ],
  cashier: [
    'pos.access',
    'sales.create',
    'discount.apply',
    'orders.view',
    'orders.prepare',
  ],
  courier: [
    'deliveries.view',
    'deliveries.update_status',
    'deliveries.record_attempt',
    'deliveries.confirm_delivery',
    'cod.record_collection',
  ],
};

export function hasPermission(member: OrganizationMember | null, permission: Permission): boolean {
  if (!member || !member.isActive) return false;
  return ROLE_PERMISSIONS[member.role].includes(permission);
}

export function canAccessSpace(role: ActorRole, space: AppSpace): boolean {
  switch (role) {
    case 'guest':
    case 'customer':
      return space === 'storefront';
    case 'cashier':
      return space === 'pos';
    case 'courier':
      return space === 'courier';
    case 'admin':
      return space === 'backoffice' || space === 'storefront';
    case 'manager':
    case 'owner':
      return space === 'backoffice' || space === 'pos' || space === 'storefront';
    default:
      return false;
  }
}

export function getDefaultSpaceForRole(role: ActorRole): AppSpace {
  switch (role) {
    case 'cashier':
      return 'pos';
    case 'courier':
      return 'courier';
    case 'manager':
    case 'admin':
    case 'owner':
      return 'backoffice';
    case 'customer':
    case 'guest':
    default:
      return 'storefront';
  }
}

export function formatMoneyDzd(minorUnits: number, locale: string = 'fr-DZ'): string {
  const whole = minorUnits / 100;
  const hasCents = minorUnits % 100 !== 0;
  return `${whole.toLocaleString(locale, {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: hasCents ? 2 : 0,
  })} DZD`;
}

export function resolveProductFromScan(products: Product[], rawValue: string): Product | null {
  const raw = rawValue.trim();
  if (!raw) return null;

  const identifiers = new Set<string>([raw]);
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const payload = parsed as Record<string, unknown>;
      for (const key of ['barcode', 'sku', 'productId', 'product_id', 'gtin', 'id']) {
        const value = payload[key];
        if (typeof value === 'string' && value.trim()) identifiers.add(value.trim());
      }
    }
  } catch {
    // Most scanners return a plain EAN/SKU; JSON is an optional QR payload.
  }

  try {
    const url = new URL(raw);
    for (const key of ['barcode', 'sku', 'productId', 'product_id', 'gtin', 'id']) {
      const value = url.searchParams.get(key);
      if (value?.trim()) identifiers.add(value.trim());
    }
  } catch {
    // A QR payload does not have to be a URL.
  }

  const matches = new Map<string, Product>();
  for (const product of products) {
    const found = [...identifiers].some((identifier) =>
      product.barcode === identifier ||
      product.sku.toLocaleLowerCase() === identifier.toLocaleLowerCase() ||
      product.id === identifier
    );
    if (found) matches.set(product.id, product);
  }
  return matches.size === 1 ? [...matches.values()][0] : null;
}

export function shouldIgnoreDuplicateScanBurst(
  lastScan: { code: string; atMs: number } | null,
  nextCode: string,
  nowMs: number,
  windowMs = 120,
): boolean {
  const normalized = nextCode.trim().toLocaleLowerCase();
  if (!normalized || !lastScan) return false;
  const elapsed = nowMs - lastScan.atMs;
  return lastScan.code === normalized && elapsed >= 0 && elapsed < windowMs;
}

export function computeInclusiveVatBreakdown(
  items: { id: string; unitPriceMinor: number; quantity: number; taxBps: number }[],
  discountMinor: number,
): {
  subtotalMinor: number;
  appliedDiscountMinor: number;
  totalMinor: number;
  taxMinor: number;
} {
  const lines = items
    .map((item) => ({
      id: item.id,
      gross: Math.max(0, Math.round(item.unitPriceMinor * item.quantity)),
      taxBps: item.taxBps,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  const subtotalMinor = lines.reduce((sum, line) => sum + line.gross, 0);
  const clampedDiscount = Math.max(0, Math.round(discountMinor));
  const appliedDiscountMinor = Math.min(clampedDiscount, subtotalMinor);
  const totalMinor = Math.max(0, subtotalMinor - appliedDiscountMinor);

  if (subtotalMinor <= 0) {
    return { subtotalMinor: 0, appliedDiscountMinor: 0, totalMinor: 0, taxMinor: 0 };
  }

  const baseDiscounts = lines.map((line) => Math.floor((appliedDiscountMinor * line.gross) / subtotalMinor));
  const remainder = appliedDiscountMinor - baseDiscounts.reduce((sum, value) => sum + value, 0);

  const taxMinor = lines.reduce((sum, line, index) => {
    const lineDiscount = baseDiscounts[index] + (index < remainder ? 1 : 0);
    const net = Math.max(0, line.gross - lineDiscount);
    const rate = Math.max(0, Math.min(10000, line.taxBps));
    return sum + Math.round((net * rate) / (10000 + rate));
  }, 0);

  return {
    subtotalMinor,
    appliedDiscountMinor,
    totalMinor,
    taxMinor,
  };
}

export function resolveAssetUrl(path?: string, baseUrl?: string): string | undefined {
  const value = path?.trim();
  if (!value) return undefined;
  if (/^(?:data:|blob:|https?:)/i.test(value) || value.startsWith('//')) return value;

  const envBase = baseUrl ?? (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  const normalizedBase = envBase === './' ? './' : envBase.endsWith('/') ? envBase : `${envBase}/`;
  const normalizedPath = value.replace(/^\.\//, '').replace(/^\/+/, '');

  if (normalizedBase === './') return `./${normalizedPath}`;
  if (normalizedBase === '/') return `/${normalizedPath}`;

  const baseWithoutLeadingSlash = normalizedBase.replace(/^\/+/, '');
  const basePath = baseWithoutLeadingSlash.replace(/\/+$/, '');
  if (normalizedPath === basePath) return normalizedBase;
  if (normalizedPath.startsWith(baseWithoutLeadingSlash)) return `/${normalizedPath}`;
  return `${normalizedBase}${normalizedPath}`;
}

export function resolveBrandLogoUrl(
  path?: string,
  baseUrl?: string,
  fallbackAsset: 'brand-logo.png' | 'brand-icon.png' = 'brand-logo.png',
): string {
  return resolveAssetUrl(path, baseUrl) || resolveAssetUrl(fallbackAsset, baseUrl) || `/${fallbackAsset}`;
}

export function isFounderBrandedShopName(shopName: string | null | undefined): boolean {
  const normalized = (shopName || '')
    .normalize('NFD')
    .replace(/[\\u0300-\\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return normalized === 'brico yaici';
}

export function sanitizeShopLogoUrl(rawUrl: string | undefined, fallbackUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return fallbackUrl;
  if (/^https:\/\//i.test(trimmed) || /^http:\/\/localhost[:/]/i.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  throw new DomainError(
    'ERR_INVALID_LOGO_URL',
    'Logo invalide : importez une image locale ou saisissez une URL HTTPS valide.',
  );
}

export function sanitizeShopConfig(
  patch: Partial<import('./types').ShopBrandConfig>,
  current: import('./types').ShopBrandConfig,
  actor: OrganizationMember,
  nowIso: string,
): import('./types').ShopBrandConfig {
  if (!hasPermission(actor, 'store.manage')) {
    throw new DomainError('ERR_FORBIDDEN', 'Permission store.manage requise pour configurer la boutique.');
  }
  const shopName = (patch.shopName ?? current.shopName).trim();
  if (!shopName) {
    throw new DomainError('ERR_VALIDATION', 'Le nom de la boutique est obligatoire.');
  }
  const logoUrl = sanitizeShopLogoUrl(patch.logoUrl ?? current.logoUrl, current.logoUrl);
  const headerTitle = (patch.headerTitle ?? current.headerTitle).trim().slice(0, 100);
  const headerSubtitle = (patch.headerSubtitle ?? current.headerSubtitle).trim().slice(0, 180);
  return {
    shopName: shopName.slice(0, 80),
    tagline: (patch.tagline ?? current.tagline).trim().slice(0, 140),
    headerTitle,
    headerSubtitle,
    logoUrl,
    wilaya: (patch.wilaya ?? current.wilaya).trim().slice(0, 60) || current.wilaya,
    commune: (patch.commune ?? current.commune).trim().slice(0, 60) || current.commune,
    address: (patch.address ?? current.address).trim().slice(0, 160),
    phone: (patch.phone ?? current.phone).trim().slice(0, 40),
    email: (patch.email ?? current.email).trim().slice(0, 100),
    nif: (patch.nif ?? current.nif).trim().slice(0, 40),
    rc: (patch.rc ?? current.rc).trim().slice(0, 40),
    receiptHeaderNote: (patch.receiptHeaderNote ?? current.receiptHeaderNote).trim().slice(0, 100),
    receiptFooterNote: (patch.receiptFooterNote ?? current.receiptFooterNote).trim().slice(0, 120),
    showLogoOnReceipt:
      patch.showLogoOnReceipt !== undefined ? Boolean(patch.showLogoOnReceipt) : current.showLogoOnReceipt,
    updatedAt: nowIso,
  };
}

export function deterministicHash(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(12, '0');
}

export function generateTrackingToken(): string {
  const bytes = new Uint8Array(12);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function computeStockBalance(
  movements: StockMovement[],
  warehouseId: string,
  productId: string,
): number {
  return movements.reduce((acc, m) => {
    if (m.warehouseId === warehouseId && m.productId === productId) {
      return Number((acc + m.delta).toFixed(3));
    }
    return acc;
  }, 0);
}

export function validateDiscount(
  member: OrganizationMember,
  subtotalMinor: number,
  discountMinor: number,
): void {
  if (discountMinor < 0) {
    throw new DomainError('ERR_NEGATIVE_DISCOUNT', 'La remise ne peut pas être négative.');
  }
  if (discountMinor === 0) return;
  if (!hasPermission(member, 'discount.apply')) {
    throw new DomainError('ERR_DISCOUNT_FORBIDDEN', 'Votre rôle ne permet pas d’appliquer une remise.');
  }
  if (discountMinor > subtotalMinor) {
    throw new DomainError('ERR_DISCOUNT_EXCEEDS_SUBTOTAL', 'La remise dépasse le sous-total.');
  }
  const maxAllowedMinor = Math.floor((subtotalMinor * member.maxDiscountBps) / 10000);
  if (discountMinor > maxAllowedMinor) {
    throw new DomainError(
      'ERR_DISCOUNT_CAP_EXCEEDED',
      `Remise maximale autorisée pour ce rôle : ${(member.maxDiscountBps / 100).toFixed(0)}% (${formatMoneyDzd(maxAllowedMinor)}).`,
    );
  }
}

export interface FinalizePosSaleInput {
  saleId: string;
  receiptNumber: string;
  organizationId: string;
  storeId: string;
  warehouseId: string;
  registerId: string;
  session: RegisterSession | null;
  actor: OrganizationMember;
  customerId?: string;
  customerName?: string;
  paymentMethod: 'cash' | 'card' | 'mixed';
  amountTenderedMinor: number;
  discountMinor: number;
  items: { product: Product; quantity: number }[];
  existingSales: Sale[];
  stockMovements: StockMovement[];
  isOnline: boolean;
  deviceId: string;
  idempotencyKey: string;
  nowIso: string;
}

export interface FinalizePosSaleResult {
  sale: Sale;
  movements: StockMovement[];
  outboxEvent: OutboxEvent;
  auditLog: AuditLogEntry;
  replayed: boolean;
}

export function finalizePosSale(input: FinalizePosSaleInput): FinalizePosSaleResult {
  if (!hasPermission(input.actor, 'sales.create')) {
    throw new DomainError('ERR_FORBIDDEN', 'Permission sales.create requise.');
  }
  if (!input.actor.storeIds.includes(input.storeId)) {
    throw new DomainError('ERR_STORE_SCOPE', 'Accès non autorisé à ce magasin.');
  }
  if (!input.session || input.session.status !== 'open') {
    throw new DomainError('ERR_NO_OPEN_SESSION', 'Ouvrez une session de caisse avant d’encaisser.');
  }
  if (input.items.length === 0) {
    throw new DomainError('ERR_EMPTY_CART', 'Le panier est vide.');
  }

  let subtotalMinor = 0;
  let taxMinor = 0;
  const lines: SaleLine[] = input.items.map((item, idx) => {
    if (item.quantity <= 0) {
      throw new DomainError('ERR_INVALID_QTY', 'Quantité invalide.');
    }
    const available = computeStockBalance(input.stockMovements, input.warehouseId, item.product.id);
    if (available < item.quantity) {
      if (input.isOnline || !item.product.allowOfflineSale) {
        throw new DomainError(
          'ERR_INSUFFICIENT_STOCK',
          `Stock insuffisant pour ${item.product.name} (disponible : ${available}).`,
        );
      }
    }
    const lineTotalMinor = Math.round(item.product.unitPriceMinor * item.quantity);
    subtotalMinor += lineTotalMinor;
    const lineTax = Math.round((lineTotalMinor * item.product.taxBps) / (10000 + item.product.taxBps));
    taxMinor += lineTax;
    return {
      id: `${input.saleId}-line-${idx + 1}`,
      productId: item.product.id,
      snapshotName: item.product.name,
      snapshotSku: item.product.sku,
      unitPriceMinor: item.product.unitPriceMinor,
      quantity: item.quantity,
      lineTotalMinor,
    };
  });

  validateDiscount(input.actor, subtotalMinor, input.discountMinor);
  const totalMinor = subtotalMinor - input.discountMinor;

  const payloadHash = deterministicHash(
    JSON.stringify({
      storeId: input.storeId,
      lines: lines.map((l) => [l.productId, l.quantity, l.unitPriceMinor]),
      discountMinor: input.discountMinor,
      totalMinor,
      paymentMethod: input.paymentMethod,
    }),
  );

  // Idempotency check
  const existing = input.existingSales.find((s) => s.idempotencyKey === input.idempotencyKey);
  if (existing) {
    if (existing.payloadHash !== payloadHash) {
      throw new DomainError(
        'ERR_IDEMPOTENCY_CONFLICT',
        'Conflit d’idempotence : même clé utilisée avec un contenu différent.',
      );
    }
    return {
      sale: existing,
      movements: [],
      outboxEvent: {
        eventId: `replay-${existing.id}`,
        organizationId: existing.organizationId,
        storeId: existing.storeId,
        deviceId: input.deviceId,
        actorUid: input.actor.authUserId,
        entityType: 'sale',
        entityId: existing.id,
        operation: 'sale.finalized',
        payloadVersion: 1,
        payloadHash,
        status: 'pending',
        attemptCount: 0,
        createdAt: existing.finalizedAt,
      },
      auditLog: {
        id: `audit-replay-${existing.id}`,
        organizationId: existing.organizationId,
        actorUid: input.actor.authUserId,
        actorRole: input.actor.role,
        action: 'sale.idempotent_replay',
        entityType: 'sale',
        entityId: existing.id,
        summary: `Rejeu idempotent ticket ${existing.receiptNumber}`,
        createdAt: input.nowIso,
      },
      replayed: true,
    };
  }

  if (input.paymentMethod === 'cash' && input.amountTenderedMinor < totalMinor) {
    throw new DomainError('ERR_INSUFFICIENT_TENDER', 'Le montant reçu est inférieur au total à encaisser.');
  }

  const changeDueMinor =
    input.paymentMethod === 'cash' ? Math.max(0, input.amountTenderedMinor - totalMinor) : 0;

  const sale: Sale = {
    id: input.saleId,
    receiptNumber: input.receiptNumber,
    organizationId: input.organizationId,
    storeId: input.storeId,
    registerId: input.registerId,
    sessionId: input.session.id,
    cashierUid: input.actor.authUserId,
    cashierName: input.actor.displayName,
    customerId: input.customerId,
    customerName: input.customerName,
    currency: 'DZD',
    paymentMethod: input.paymentMethod,
    amountTenderedMinor: input.amountTenderedMinor,
    changeDueMinor,
    subtotalMinor,
    discountMinor: input.discountMinor,
    taxMinor,
    totalMinor,
    status: 'completed',
    immutable: true,
    idempotencyKey: input.idempotencyKey,
    payloadHash,
    lines,
    finalizedAt: input.nowIso,
    syncState: 'pending_server',
  };

  const movements: StockMovement[] = lines.map((line, i) => ({
    id: `mov-${input.saleId}-${i + 1}`,
    organizationId: input.organizationId,
    warehouseId: input.warehouseId,
    productId: line.productId,
    delta: -line.quantity,
    reason: 'pos_sale',
    referenceType: 'pos_sale',
    referenceId: sale.id,
    actorUid: input.actor.authUserId,
    idempotencyKey: `${input.idempotencyKey}-stk-${i + 1}`,
    createdAt: input.nowIso,
  }));

  const outboxEvent: OutboxEvent = {
    eventId: `evt-sale-${sale.id}`,
    organizationId: input.organizationId,
    storeId: input.storeId,
    deviceId: input.deviceId,
    actorUid: input.actor.authUserId,
    entityType: 'sale',
    entityId: sale.id,
    operation: 'sale.finalized',
    payloadVersion: 1,
    payloadHash,
    status: 'pending',
    attemptCount: 0,
    createdAt: input.nowIso,
  };

  const auditLog: AuditLogEntry = {
    id: `aud-${sale.id}`,
    organizationId: input.organizationId,
    actorUid: input.actor.authUserId,
    actorRole: input.actor.role,
    action: 'sale.finalized',
    entityType: 'sale',
    entityId: sale.id,
    summary: `Vente POS ${sale.receiptNumber} finalisée (${formatMoneyDzd(sale.totalMinor)})`,
    createdAt: input.nowIso,
  };

  return { sale, movements, outboxEvent, auditLog, replayed: false };
}

/**
 * ABSOLUTE INVARIANT: Finalized sales cannot be edited or deleted by ANY role,
 * including Owner and Admin. Corrections must go through createReturnRequest.
 */
export function attemptMutateFinalizedSale(sale: Sale, actor: OrganizationMember): never {
  throw new DomainError(
    'ERR_SALE_IMMUTABLE',
    `Modification interdite (rôle ${actor.role}) : la vente ${sale.receiptNumber} est finalisée et immuable. Créez un retour ou un avoir séparé.`,
  );
}

export function attemptDeleteFinalizedSale(sale: Sale, actor: OrganizationMember): never {
  throw new DomainError(
    'ERR_SALE_IMMUTABLE',
    `Suppression interdite (rôle ${actor.role}) : la vente ${sale.receiptNumber} est immuable.`,
  );
}

export function calculateDeliveryFee(
  zones: DeliveryZone[],
  storeId: string,
  wilaya: string,
  subtotalMinor: number,
  fulfillmentMode: 'home_delivery' | 'click_and_collect',
  commune = '',
): { feeMinor: number; zone: DeliveryZone | null } {
  if (fulfillmentMode === 'click_and_collect') {
    return { feeMinor: 0, zone: null };
  }
  const matchingZones = zones.filter(
    (z) => z.storeId === storeId && z.wilaya.toLowerCase() === wilaya.toLowerCase() && z.isActive,
  );
  const zone = (commune
    ? matchingZones.find((z) => z.commune.toLowerCase() === commune.toLowerCase())
    : undefined)
    ?? matchingZones.find((z) => z.commune === 'Toutes communes')
    ?? (!commune ? matchingZones[0] : undefined);
  if (!zone) {
    throw new DomainError('ERR_ZONE_UNAVAILABLE', `La wilaya "${wilaya}" n’est pas desservie par ce magasin.`);
  }
  if (subtotalMinor < zone.minOrderMinor) {
    throw new DomainError(
      'ERR_MIN_ORDER_NOT_MET',
      `Montant minimum de commande pour ${zone.wilaya} : ${formatMoneyDzd(zone.minOrderMinor)}.`,
    );
  }
  if (zone.freeThresholdMinor !== null && subtotalMinor >= zone.freeThresholdMinor) {
    return { feeMinor: 0, zone };
  }
  return { feeMinor: zone.feeMinor, zone };
}

export interface PlaceWebOrderInput {
  orderId: string;
  orderNumber: string;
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
  items: { product: Product; quantity: number }[];
  requiresInvoice?: boolean;
  zones: DeliveryZone[];
  isOnline: boolean;
  idempotencyKey: string;
  nowIso: string;
}

export function placeWebOrder(input: PlaceWebOrderInput): {
  order: WebOrder;
  outboxEvent: OutboxEvent;
} {
  if (!input.customerName.trim()) {
    throw new DomainError('ERR_VALIDATION', 'Le nom complet est obligatoire.');
  }
  if (input.customerPhone.trim().length < 9) {
    throw new DomainError('ERR_VALIDATION', 'Numéro de téléphone invalide (minimum 9 caractères).');
  }
  if (input.fulfillmentMode === 'home_delivery') {
    if (!input.wilaya.trim() || !input.commune.trim() || !input.addressLine.trim()) {
      throw new DomainError('ERR_VALIDATION', 'Wilaya, commune et adresse de livraison sont obligatoires.');
    }
  }
  if (input.items.length === 0) {
    throw new DomainError('ERR_EMPTY_CART', 'Votre panier est vide.');
  }

  const requiresInvoice = Boolean(input.requiresInvoice);
  let subtotalMinor = 0;
  let taxMinor = 0;
  const lines: WebOrderLine[] = input.items.map((item, idx) => {
    if (item.quantity <= 0) {
      throw new DomainError('ERR_INVALID_QTY', 'Quantité invalide.');
    }
    const lineTotalMinor = Math.round(item.product.unitPriceMinor * item.quantity);
    const lineTaxMinor = computeExclusiveLineTaxMinor(lineTotalMinor, item.product.taxBps, requiresInvoice);
    subtotalMinor += lineTotalMinor;
    taxMinor += lineTaxMinor;
    return {
      id: `${input.orderId}-wl-${idx + 1}`,
      productId: item.product.id,
      snapshotName: item.product.name,
      snapshotSku: item.product.sku,
      unitPriceMinor: item.product.unitPriceMinor,
      quantity: item.quantity,
      lineTotalMinor,
    };
  });

  const { feeMinor } = calculateDeliveryFee(
    input.zones,
    input.storeId,
    input.wilaya,
    subtotalMinor,
    input.fulfillmentMode,
    input.commune,
  );

  const trackingToken = generateTrackingToken();
  const deliveryOtp = String(1000 + Math.floor(Math.random() * 9000));
  const totalMinor = subtotalMinor + taxMinor + feeMinor;

  const order: WebOrder = {
    id: input.orderId,
    orderNumber: input.orderNumber,
    trackingToken,
    organizationId: input.organizationId,
    storeId: input.storeId,
    customerUid: input.customerUid,
    customerName: input.customerName.trim(),
    customerPhone: input.customerPhone.trim(),
    wilaya: input.wilaya.trim() || 'Alger',
    commune: input.commune.trim() || 'Alger Centre',
    addressLine:
      input.fulfillmentMode === 'click_and_collect'
        ? 'Retrait en magasin'
        : input.addressLine.trim(),
    landmark: input.landmark?.trim(),
    fulfillmentMode: input.fulfillmentMode,
    paymentMethod: 'cash_on_delivery',
    orderStatus: 'placed',
    deliveryStatus: input.fulfillmentMode === 'click_and_collect' ? 'not_scheduled' : 'scheduled',
    paymentStatus: 'pending_collection',
    subtotalMinor,
    discountMinor: 0,
    taxMinor,
    requiresInvoice,
    deliveryFeeMinor: feeMinor,
    totalMinor,
    currency: 'DZD',
    lines,
    timeline: [
      {
        id: `tl-${input.orderId}-1`,
        timestamp: input.nowIso,
        actorUid: input.customerUid ?? 'guest',
        actorName: input.customerName.trim(),
        dimension: 'order',
        fromState: 'draft',
        toState: 'placed',
        note: 'Commande confirmée (Paiement à la livraison)',
      },
    ],
    attempts: [],
    deliveryOtp,
    idempotencyKey: input.idempotencyKey,
    createdAt: input.nowIso,
    updatedAt: input.nowIso,
    syncState: 'pending_cloud',
  };

  const outboxEvent: OutboxEvent = {
    eventId: `evt-ord-${order.id}`,
    organizationId: order.organizationId,
    storeId: order.storeId,
    deviceId: 'web-storefront',
    actorUid: input.customerUid ?? 'guest',
    entityType: 'web_order',
    entityId: order.id,
    operation: 'web_order.placed',
    payloadVersion: 1,
    payloadHash: deterministicHash(JSON.stringify({ orderNumber: order.orderNumber, totalMinor })),
    status: 'pending',
    attemptCount: 0,
    createdAt: input.nowIso,
  };

  return { order, outboxEvent };
}

const VALID_ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  draft: ['placed', 'cancelled'],
  placed: ['accepted', 'rejected', 'cancelled'],
  accepted: ['preparing', 'cancelled'],
  preparing: ['ready_for_dispatch', 'completed', 'cancelled'],
  ready_for_dispatch: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
  rejected: [],
};

const VALID_DELIVERY_TRANSITIONS: Record<DeliveryStatus, DeliveryStatus[]> = {
  not_scheduled: ['scheduled', 'assigned'],
  scheduled: ['assigned'],
  assigned: ['picked_up'],
  picked_up: ['in_transit', 'out_for_delivery'],
  in_transit: ['out_for_delivery'],
  out_for_delivery: ['delivered', 'delivery_failed'],
  delivery_failed: ['out_for_delivery', 'return_in_progress'],
  return_in_progress: ['returned_to_store'],
  delivered: [],
  returned_to_store: [],
};

export function transitionOrderStatus(
  order: WebOrder,
  nextStatus: OrderStatus,
  actor: OrganizationMember,
  nowIso: string,
  note?: string,
): WebOrder {
  if (!VALID_ORDER_TRANSITIONS[order.orderStatus].includes(nextStatus)) {
    throw new DomainError(
      'ERR_INVALID_ORDER_TRANSITION',
      `Transition commande interdite : ${order.orderStatus} -> ${nextStatus}.`,
    );
  }
  return {
    ...order,
    orderStatus: nextStatus,
    updatedAt: nowIso,
    timeline: [
      ...order.timeline,
      {
        id: `tl-${order.id}-${order.timeline.length + 1}`,
        timestamp: nowIso,
        actorUid: actor.authUserId,
        actorName: actor.displayName,
        dimension: 'order',
        fromState: order.orderStatus,
        toState: nextStatus,
        note,
      },
    ],
  };
}

export function transitionDeliveryStatus(
  order: WebOrder,
  nextStatus: DeliveryStatus,
  actor: OrganizationMember,
  nowIso: string,
  note?: string,
): WebOrder {
  if (actor.role === 'courier' && order.assignedCourierUid !== actor.authUserId) {
    throw new DomainError('ERR_COURIER_SCOPE', 'Cette livraison ne vous est pas affectée.');
  }
  if (!VALID_DELIVERY_TRANSITIONS[order.deliveryStatus].includes(nextStatus)) {
    throw new DomainError(
      'ERR_INVALID_DELIVERY_TRANSITION',
      `Transition livraison interdite : ${order.deliveryStatus} -> ${nextStatus}.`,
    );
  }
  return {
    ...order,
    deliveryStatus: nextStatus,
    updatedAt: nowIso,
    timeline: [
      ...order.timeline,
      {
        id: `tl-${order.id}-${order.timeline.length + 1}`,
        timestamp: nowIso,
        actorUid: actor.authUserId,
        actorName: actor.displayName,
        dimension: 'delivery',
        fromState: order.deliveryStatus,
        toState: nextStatus,
        note,
      },
    ],
  };
}

export function recordCodCollection(input: {
  order: WebOrder;
  courier: OrganizationMember;
  amountMinor: number;
  recipientName: string;
  otpInput: string;
  signatureDataUrl: string;
  deviceId: string;
  idempotencyKey: string;
  existingCollections: CodCollection[];
  isOnline: boolean;
  nowIso: string;
}): {
  updatedOrder: WebOrder;
  collection: CodCollection;
  outboxEvent: OutboxEvent;
  replayed: boolean;
} {
  if (!hasPermission(input.courier, 'cod.record_collection')) {
    throw new DomainError('ERR_FORBIDDEN', 'Permission cod.record_collection requise.');
  }
  if (input.courier.role === 'courier' && input.order.assignedCourierUid !== input.courier.authUserId) {
    throw new DomainError('ERR_COURIER_SCOPE', 'Cette commande n’est pas affectée à ce livreur.');
  }
  if (!input.isOnline) {
    throw new DomainError('ERR_COD_ONLINE_REQUIRED', 'Une connexion Internet est obligatoire pour enregistrer un encaissement COD.');
  }
  if (!input.recipientName.trim()) {
    throw new DomainError('ERR_VALIDATION', 'Le nom du réceptionnaire est requis pour la preuve de livraison.');
  }
  if (!/^\d{4}$/.test(input.otpInput || '') || input.otpInput !== input.order.deliveryOtp) {
    throw new DomainError('ERR_INVALID_DELIVERY_OTP', 'Le code OTP de remise est obligatoire et doit être exact.');
  }
  if (!input.signatureDataUrl?.startsWith('data:image/png;base64,')) {
    throw new DomainError('ERR_SIGNATURE_REQUIRED', 'La signature du réceptionnaire est obligatoire.');
  }
  const payloadHash = deterministicHash(
    JSON.stringify({
      orderId: input.order.id,
      amountMinor: input.amountMinor,
      courierUid: input.order.assignedCourierUid || input.courier.authUserId,
      recipientName: input.recipientName.trim(),
      otpInput: input.otpInput,
      signatureHash: deterministicHash(input.signatureDataUrl),
    }),
  );

  // Resolve an idempotent replay/conflict before recalculating the remaining balance.
  const existing = input.existingCollections.find((c) => c.idempotencyKey === input.idempotencyKey);
  if (existing) {
    if (existing.payloadHash !== payloadHash) {
      throw new DomainError(
        'ERR_IDEMPOTENCY_CONFLICT',
        'Conflit d’idempotence COD : même clé avec un montant ou une commande différente.',
      );
    }
    return {
      updatedOrder: input.order,
      collection: existing,
      outboxEvent: {
        eventId: `replay-cod-${existing.id}`,
        organizationId: existing.organizationId,
        storeId: existing.storeId,
        deviceId: input.deviceId,
        actorUid: input.courier.authUserId,
        entityType: 'cod_collection',
        entityId: existing.id,
        operation: 'cod.collected',
        payloadVersion: 1,
        payloadHash,
        status: 'pending',
        attemptCount: 0,
        createdAt: existing.collectedAt,
      },
      replayed: true,
    };
  }

  const alreadyCollected = input.existingCollections
    .filter((collection) => collection.orderId === input.order.id)
    .reduce((sum, collection) => sum + collection.amountMinor, 0);
  const remainingMinor = Math.max(0, input.order.totalMinor - alreadyCollected);
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0 || input.amountMinor > remainingMinor) {
    throw new DomainError(
      'ERR_INVALID_COD_AMOUNT',
      `Le montant encaissé ne peut pas dépasser le solde restant de ${formatMoneyDzd(remainingMinor)}.`,
    );
  }

  const newPaymentStatus: PaymentStatus =
    alreadyCollected + input.amountMinor >= input.order.totalMinor ? 'collected' : 'partially_collected';

  const collection: CodCollection = {
    id: `cod-${input.order.id}-${Date.now()}`,
    organizationId: input.order.organizationId,
    storeId: input.order.storeId,
    orderId: input.order.id,
    orderNumber: input.order.orderNumber,
    courierUid: input.order.assignedCourierUid || input.courier.authUserId,
    courierName: input.courier.displayName,
    deviceId: input.deviceId,
    amountMinor: input.amountMinor,
    idempotencyKey: input.idempotencyKey,
    payloadHash,
    reconciled: false,
    collectedAt: input.nowIso,
  };

  const otpOk = true;

  const updatedOrder: WebOrder = {
    ...input.order,
    deliveryStatus: 'delivered',
    orderStatus: 'completed',
    paymentStatus: newPaymentStatus,
    updatedAt: input.nowIso,
    syncState: 'pending_server',
    attempts: [
      ...input.order.attempts,
      {
        id: `att-${input.order.id}-${input.order.attempts.length + 1}`,
        timestamp: input.nowIso,
        courierUid: input.courier.authUserId,
        outcome: 'delivered',
        recipientName: input.recipientName.trim(),
        otpVerified: otpOk,
        signatureDataUrl: input.signatureDataUrl,
      },
    ],
    timeline: [
      ...input.order.timeline,
      {
        id: `tl-${input.order.id}-del-${input.order.timeline.length + 1}`,
        timestamp: input.nowIso,
        actorUid: input.courier.authUserId,
        actorName: input.courier.displayName,
        dimension: 'delivery',
        fromState: input.order.deliveryStatus,
        toState: 'delivered',
        note: `Remis à ${input.recipientName.trim()}`,
      },
      {
        id: `tl-${input.order.id}-pay-${input.order.timeline.length + 2}`,
        timestamp: input.nowIso,
        actorUid: input.courier.authUserId,
        actorName: input.courier.displayName,
        dimension: 'payment',
        fromState: input.order.paymentStatus,
        toState: newPaymentStatus,
        note: `Encaissement COD ${formatMoneyDzd(input.amountMinor)}`,
      },
    ],
  };

  const outboxEvent: OutboxEvent = {
    eventId: `evt-cod-${collection.id}`,
    organizationId: collection.organizationId,
    storeId: collection.storeId,
    deviceId: input.deviceId,
    actorUid: input.courier.authUserId,
    entityType: 'cod_collection',
    entityId: collection.id,
    operation: 'cod.collected',
    payloadVersion: 1,
    payloadHash,
    status: 'pending',
    attemptCount: 0,
    createdAt: input.nowIso,
  };

  return { updatedOrder, collection, outboxEvent, replayed: false };
}

export function reconcileCourierCash(input: {
  id: string;
  organizationId: string;
  storeId: string;
  courierUid: string;
  courierName: string;
  collections: CodCollection[];
  handedOverMinor: number;
  justification?: string;
  verifiedBy: OrganizationMember;
  nowIso: string;
}): CourierReconciliation {
  if (!hasPermission(input.verifiedBy, 'cod.reconcile')) {
    throw new DomainError('ERR_FORBIDDEN', 'Permission cod.reconcile requise.');
  }
  const pending = input.collections.filter((c) => c.courierUid === input.courierUid && !c.reconciled);
  if (pending.length === 0) {
    throw new DomainError('ERR_NOTHING_TO_RECONCILE', 'Aucun encaissement COD en attente de rapprochement.');
  }
  const expectedMinor = pending.reduce((sum, c) => sum + c.amountMinor, 0);
  const varianceMinor = input.handedOverMinor - expectedMinor;
  if (varianceMinor !== 0 && !input.justification?.trim()) {
    throw new DomainError(
      'ERR_VARIANCE_JUSTIFICATION_REQUIRED',
      `Écart détecté (${formatMoneyDzd(varianceMinor)}) : une justification écrite est obligatoire.`,
    );
  }
  return {
    id: input.id,
    organizationId: input.organizationId,
    storeId: input.storeId,
    courierUid: input.courierUid,
    courierName: input.courierName,
    expectedMinor,
    handedOverMinor: input.handedOverMinor,
    varianceMinor,
    justification: input.justification?.trim(),
    verifiedByUid: input.verifiedBy.authUserId,
    collectionIds: pending.map((c) => c.id),
    createdAt: input.nowIso,
  };
}

export function createReturnRequest(input: {
  returnId: string;
  returnNumber: string;
  sourceType: 'pos_sale' | 'web_order';
  sourceSale?: Sale;
  sourceOrder?: WebOrder;
  requestedItems: { productId: string; quantity: number }[];
  existingReturns: ReturnRecord[];
  reason: string;
  actorUid: string;
  actorMember: OrganizationMember | null;
  nowIso: string;
}): ReturnRecord {
  if (!input.reason.trim()) {
    throw new DomainError('ERR_VALIDATION', 'Le motif du retour est obligatoire.');
  }
  if (input.requestedItems.length === 0) {
    throw new DomainError('ERR_VALIDATION', 'Sélectionnez au moins un article à retourner.');
  }

  const sourceDoc = input.sourceType === 'pos_sale' ? input.sourceSale : input.sourceOrder;
  if (!sourceDoc) {
    throw new DomainError('ERR_NOT_FOUND', 'Document d’origine introuvable.');
  }

  if (input.sourceType === 'web_order' && input.sourceOrder) {
    if (input.sourceOrder.paymentStatus !== 'collected' && input.sourceOrder.deliveryStatus !== 'delivered') {
      throw new DomainError(
        'ERR_COD_NOT_DELIVERED',
        'Avant livraison/encaissement COD, utilisez le flux annulation ou échec de livraison.',
      );
    }
  }

  const previousActiveReturns = input.existingReturns.filter(
    (r) => r.sourceId === sourceDoc.id && r.status !== 'rejected' && r.status !== 'cancelled',
  );

  const lines: ReturnLine[] = [];
  let refundAmountMinor = 0;

  for (const req of input.requestedItems) {
    if (req.quantity <= 0) continue;
    const origLine = sourceDoc.lines.find((l) => l.productId === req.productId);
    if (!origLine) {
      throw new DomainError('ERR_LINE_NOT_FOUND', 'Article absent du document d’origine.');
    }

    const alreadyReturnedQty = previousActiveReturns.reduce((sum, r) => {
      const match = r.lines.find((rl) => rl.productId === req.productId);
      return sum + (match ? match.quantity : 0);
    }, 0);

    if (alreadyReturnedQty + req.quantity > origLine.quantity) {
      throw new DomainError(
        'ERR_RETURN_QTY_EXCEEDED',
        `Quantité retournable dépassée pour ${origLine.snapshotName} (vendu : ${origLine.quantity}, déjà retourné : ${alreadyReturnedQty}).`,
      );
    }

    const lineRefundMinor = Math.round(origLine.unitPriceMinor * req.quantity);
    refundAmountMinor += lineRefundMinor;
    lines.push({
      productId: req.productId,
      snapshotName: origLine.snapshotName,
      quantity: req.quantity,
      unitPriceMinor: origLine.unitPriceMinor,
      lineRefundMinor,
    });
  }

  if (lines.length === 0) {
    throw new DomainError('ERR_VALIDATION', 'Aucune quantité valide sélectionnée.');
  }

  const requiresApproval = input.actorMember
    ? refundAmountMinor > input.actorMember.maxRefundMinor
    : true;

  return {
    id: input.returnId,
    returnNumber: input.returnNumber,
    organizationId: sourceDoc.organizationId,
    storeId: sourceDoc.storeId,
    sourceType: input.sourceType,
    sourceId: sourceDoc.id,
    sourceReference:
      input.sourceType === 'pos_sale'
        ? (sourceDoc as Sale).receiptNumber
        : (sourceDoc as WebOrder).orderNumber,
    status: 'requested',
    reason: input.reason.trim(),
    inspectionCondition: 'to_inspect',
    refundAmountMinor,
    requiresApproval,
    lines,
    createdByUid: input.actorUid,
    createdAt: input.nowIso,
  };
}

export function processReturnStep(input: {
  ret: ReturnRecord;
  nextStatus: ReturnStatus;
  actor: OrganizationMember;
  warehouseId: string;
  condition?: InspectionCondition;
  nowIso: string;
}): {
  updatedReturn: ReturnRecord;
  restockMovements: StockMovement[];
} {
  const restockMovements: StockMovement[] = [];
  let updated: ReturnRecord = { ...input.ret, status: input.nextStatus };

  if (input.nextStatus === 'approved') {
    if (!hasPermission(input.actor, 'sales.refund')) {
      throw new DomainError('ERR_FORBIDDEN', 'Permission sales.refund requise pour approuver ce retour.');
    }
    updated.approvedByUid = input.actor.authUserId;
  }

  if (input.nextStatus === 'inspected') {
    updated.inspectionCondition = input.condition ?? 'resellable';
  }

  if (input.nextStatus === 'refunded') {
    if (!hasPermission(input.actor, 'sales.refund')) {
      throw new DomainError('ERR_FORBIDDEN', 'Permission sales.refund requise pour rembourser.');
    }
    if (input.ret.requiresApproval && !input.ret.approvedByUid && input.actor.maxRefundMinor < input.ret.refundAmountMinor) {
      throw new DomainError('ERR_APPROVAL_REQUIRED', 'Ce remboursement dépasse votre plafond et doit être approuvé.');
    }
    updated.refundIdempotencyKey = `refund-${input.ret.id}`;
    updated.refundedAt = input.nowIso;
  }

  if (input.nextStatus === 'restocked') {
    if (updated.inspectionCondition !== 'resellable') {
      throw new DomainError(
        'ERR_NOT_RESELLABLE',
        'Seul un article inspecté comme revendable peut réintégrer le stock disponible.',
      );
    }
    updated.restockedAt = input.nowIso;
    input.ret.lines.forEach((line, idx) => {
      restockMovements.push({
        id: `mov-ret-${input.ret.id}-${idx + 1}`,
        organizationId: input.ret.organizationId,
        warehouseId: input.warehouseId,
        productId: line.productId,
        delta: line.quantity,
        reason: 'return_restock',
        referenceType: 'return',
        referenceId: input.ret.id,
        actorUid: input.actor.authUserId,
        idempotencyKey: `restock-${input.ret.id}-${idx + 1}`,
        createdAt: input.nowIso,
      });
    });
  }

  return { updatedReturn: updated, restockMovements };
}

/**
 * A client-side network flag is not a durable server acknowledgement.
 * Until a real transport confirms each event after a committed transaction,
 * the outbox must remain unchanged. Never manufacture an "acked" state here.
 */
export function flushOutboxBatch(events: OutboxEvent[], _isOnline: boolean): OutboxEvent[] {
  return events;
}

export function upsertDeliveryZone(input: {
  zoneId?: string;
  organizationId: string;
  storeId: string;
  wilaya: string;
  commune: string;
  feeMinor: number;
  freeThresholdMinor: number | null;
  minOrderMinor: number;
  estimatedDelayLabel: string;
  isActive: boolean;
  existingZones: DeliveryZone[];
  actor: OrganizationMember;
  nowIso: string;
}): {
  zone: DeliveryZone;
  zones: DeliveryZone[];
  auditLog: AuditLogEntry;
} {
  if (!hasPermission(input.actor, 'deliveries.manage_zones')) {
    throw new DomainError('ERR_FORBIDDEN', 'Permission deliveries.manage_zones requise.');
  }
  const wilaya = input.wilaya.trim();
  const commune = input.commune.trim() || 'Toutes communes';
  const estimatedDelayLabel = input.estimatedDelayLabel.trim() || '24–48 h';
  if (!wilaya) {
    throw new DomainError('ERR_VALIDATION', 'La wilaya de livraison est obligatoire.');
  }
  if (input.feeMinor < 0 || input.minOrderMinor < 0 || (input.freeThresholdMinor !== null && input.freeThresholdMinor < 0)) {
    throw new DomainError('ERR_VALIDATION', 'Les montants de zone doivent être positifs ou nuls.');
  }

  const duplicate = input.existingZones.find(
    (z) =>
      z.id !== input.zoneId &&
      z.storeId === input.storeId &&
      z.wilaya.toLowerCase() === wilaya.toLowerCase(),
  );
  if (duplicate) {
    throw new DomainError(
      'ERR_DUPLICATE_ZONE',
      `Une zone pour "${wilaya}" existe déjà sur ce magasin.`,
    );
  }

  const existing = input.zoneId ? input.existingZones.find((z) => z.id === input.zoneId) : undefined;
  const zone: DeliveryZone = {
    id: existing?.id || `zone-${Date.now()}`,
    organizationId: existing?.organizationId || input.organizationId,
    storeId: existing?.storeId || input.storeId,
    wilaya,
    commune,
    feeMinor: Math.round(input.feeMinor),
    freeThresholdMinor: input.freeThresholdMinor === null ? null : Math.round(input.freeThresholdMinor),
    minOrderMinor: Math.round(input.minOrderMinor),
    estimatedDelayLabel,
    isActive: input.isActive,
  };

  const zones = existing
    ? input.existingZones.map((z) => (z.id === zone.id ? zone : z))
    : [...input.existingZones, zone];

  const auditLog: AuditLogEntry = {
    id: `aud-zone-${zone.id}-${Date.now()}`,
    organizationId: zone.organizationId,
    actorUid: input.actor.authUserId,
    actorRole: input.actor.role,
    action: existing ? 'delivery_zone.updated' : 'delivery_zone.created',
    entityType: 'delivery_zone',
    entityId: zone.id,
    summary: `Zone ${zone.wilaya} (${zone.commune}) · ${formatMoneyDzd(zone.feeMinor)} · ${zone.isActive ? 'active' : 'inactive'}`,
    createdAt: input.nowIso,
  };

  return { zone, zones, auditLog };
}

export function upsertOrganizationMember(input: {
  memberId?: string;
  organizationId: string;
  displayName: string;
  email: string;
  role: StaffRole;
  storeIds: string[];
  maxDiscountBps: number;
  maxRefundMinor: number;
  isActive: boolean;
  existingMembers: OrganizationMember[];
  actor: OrganizationMember;
  nowIso: string;
}): {
  member: OrganizationMember;
  members: OrganizationMember[];
  auditLog: AuditLogEntry;
} {
  if (!hasPermission(input.actor, 'users.manage')) {
    throw new DomainError('ERR_FORBIDDEN', 'Permission users.manage requise pour gérer l’équipe.');
  }
  const displayName = input.displayName.trim();
  const email = input.email.trim().toLowerCase();
  if (!displayName) {
    throw new DomainError('ERR_VALIDATION', 'Le nom du membre est obligatoire.');
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new DomainError('ERR_VALIDATION', 'Adresse email invalide.');
  }
  if (input.role === 'owner' && input.actor.role !== 'owner') {
    throw new DomainError('ERR_FORBIDDEN', 'Seul un Owner peut attribuer le rôle Owner.');
  }
  if (input.existingMembers.some((m) => m.id !== input.memberId && m.email.toLowerCase() === email)) {
    throw new DomainError('ERR_DUPLICATE_EMAIL', `Un membre avec l’email "${email}" existe déjà.`);
  }

  const existing = input.memberId ? input.existingMembers.find((m) => m.id === input.memberId) : undefined;
  if (existing?.role === 'owner' && (!input.isActive || input.role !== 'owner')) {
    const otherActiveOwners = input.existingMembers.filter(
      (m) => m.id !== existing.id && m.role === 'owner' && m.isActive,
    );
    if (otherActiveOwners.length === 0) {
      throw new DomainError('ERR_LAST_OWNER', 'Impossible de désactiver ou rétrograder le dernier Owner actif.');
    }
  }

  const maxDiscountBps = Math.max(0, Math.min(5000, Math.round(input.maxDiscountBps)));
  const maxRefundMinor = Math.max(0, Math.round(input.maxRefundMinor));

  const member: OrganizationMember = {
    id: existing?.id || `mem-${Date.now()}`,
    organizationId: existing?.organizationId || input.organizationId,
    authUserId: existing?.authUserId || '',
    displayName,
    email,
    role: input.role,
    storeIds: input.storeIds.length > 0 ? input.storeIds : existing?.storeIds || [],
    maxDiscountBps,
    maxRefundMinor,
    isActive: input.isActive,
  };

  const members = existing
    ? input.existingMembers.map((m) => (m.id === member.id ? member : m))
    : [...input.existingMembers, member];

  const auditLog: AuditLogEntry = {
    id: `aud-mem-${member.id}-${Date.now()}`,
    organizationId: member.organizationId,
    actorUid: input.actor.authUserId,
    actorRole: input.actor.role,
    action: existing ? 'member.updated' : 'member.created',
    entityType: 'member',
    entityId: member.id,
    summary: `${member.displayName} (${member.role}) · remise max ${(member.maxDiscountBps / 100).toFixed(0)}% · ${member.isActive ? 'actif' : 'suspendu'}`,
    createdAt: input.nowIso,
  };

  return { member, members, auditLog };
}

export function addCustomerAddress(
  addresses: CustomerAddress[],
  payload: Omit<CustomerAddress, 'id'>,
): CustomerAddress[] {
  const label = payload.label.trim();
  const wilaya = payload.wilaya.trim();
  const commune = payload.commune.trim();
  const addressLine = payload.addressLine.trim();
  if (!label || !wilaya || !commune || !addressLine) {
    throw new DomainError('ERR_VALIDATION', 'Libellé, wilaya, commune et adresse sont obligatoires.');
  }
  const next: CustomerAddress = {
    id: `addr-${Date.now()}`,
    label,
    wilaya,
    commune,
    addressLine,
    landmark: payload.landmark?.trim() || undefined,
  };
  return [...addresses, next];
}

export function removeCustomerAddress(addresses: CustomerAddress[], addressId: string): CustomerAddress[] {
  return addresses.filter((a) => a.id !== addressId);
}

import { deterministicHash, DomainError, formatMoneyDzd, hasPermission } from './rules';
import type {
  AuditLogEntry,
  CourierReconciliation,
  CustomerAddress,
  DeliveryZone,
  OrganizationMember,
  OutboxEvent,
  Product,
  PurchaseOrder,
  Sale,
  ShopBrandConfig,
  StockMovement,
} from './types';

export interface CreateProductInput {
  id: string;
  organizationId: string;
  warehouseId: string;
  sku: string;
  barcode: string;
  name: string;
  nameAr?: string;
  category: string;
  description: string;
  unit: string;
  unitPriceMinor: number;
  costPriceMinor: number;
  taxBps?: number;
  imageUrl?: string;
  imageLicenseSource?: string;
  isExactPhoto: boolean;
  allowOfflineSale: boolean;
  isPublic: boolean;
  initialStock?: number;
  existingProducts: Product[];
  actor: OrganizationMember;
  nowIso: string;
}

export function createProductRecord(input: CreateProductInput): {
  product: Product;
  initialMovement: StockMovement | null;
  auditLog: AuditLogEntry;
} {
  if (!hasPermission(input.actor, 'products.manage')) {
    throw new DomainError('ERR_FORBIDDEN', 'Permission products.manage requise.');
  }
  const sku = input.sku.trim().toUpperCase();
  const barcode = input.barcode.trim();
  const name = input.name.trim();
  if (!sku || !name) {
    throw new DomainError('ERR_VALIDATION', 'Le SKU et le nom du produit sont obligatoires.');
  }
  if (input.unitPriceMinor < 0 || input.costPriceMinor < 0) {
    throw new DomainError('ERR_VALIDATION', 'Les prix de vente et d’achat doivent être positifs.');
  }
  if (input.existingProducts.some((p) => p.sku.toUpperCase() === sku)) {
    throw new DomainError('ERR_DUPLICATE_SKU', `Le SKU "${sku}" existe déjà.`);
  }
  if (barcode && input.existingProducts.some((p) => p.barcode === barcode)) {
    throw new DomainError('ERR_DUPLICATE_BARCODE', `Le code-barres "${barcode}" existe déjà.`);
  }

  const product: Product = {
    id: input.id,
    organizationId: input.organizationId,
    sku,
    barcode: barcode || sku,
    name,
    nameAr: input.nameAr?.trim() || name,
    category: input.category.trim() || 'Quincaillerie',
    description: input.description.trim() || 'Référence catalogue Maison Selsebil.',
    unit: input.unit.trim() || 'pièce',
    unitPriceMinor: Math.round(input.unitPriceMinor),
    costPriceMinor: Math.round(input.costPriceMinor),
    taxBps: input.taxBps ?? 1900,
    imageUrl: input.imageUrl?.trim() || undefined,
    imageLicenseSource: input.imageLicenseSource?.trim() || (input.imageUrl ? 'Import Back-Office' : undefined),
    isExactPhoto: input.isExactPhoto,
    allowOfflineSale: input.allowOfflineSale,
    isPublic: input.isPublic,
    version: 1,
  };

  const qty = Math.max(0, Math.round(input.initialStock ?? 0));
  const initialMovement: StockMovement | null =
    qty > 0
      ? {
          id: `mov-init-${product.id}`,
          organizationId: input.organizationId,
          warehouseId: input.warehouseId,
          productId: product.id,
          delta: qty,
          reason: 'purchase_receipt',
          referenceType: 'manual',
          referenceId: `init-${product.id}`,
          actorUid: input.actor.firebaseUid,
          idempotencyKey: `init-stk-${product.id}`,
          createdAt: input.nowIso,
        }
      : null;

  const auditLog: AuditLogEntry = {
    id: `aud-prod-${product.id}`,
    organizationId: input.organizationId,
    actorUid: input.actor.firebaseUid,
    actorRole: input.actor.role,
    action: 'product.created',
    entityType: 'product',
    entityId: product.id,
    summary: `Création article ${product.sku} — ${product.name} (${formatMoneyDzd(product.unitPriceMinor)})`,
    createdAt: input.nowIso,
  };

  return { product, initialMovement, auditLog };
}

export function updateProductRecord(input: {
  existing: Product;
  patch: Partial<Omit<Product, 'id' | 'organizationId' | 'version'>>;
  allProducts: Product[];
  actor: OrganizationMember;
  nowIso: string;
}): {
  product: Product;
  auditLog: AuditLogEntry;
} {
  if (!hasPermission(input.actor, 'products.manage')) {
    throw new DomainError('ERR_FORBIDDEN', 'Permission products.manage requise.');
  }
  if (
    input.patch.unitPriceMinor !== undefined &&
    input.patch.unitPriceMinor !== input.existing.unitPriceMinor &&
    !hasPermission(input.actor, 'products.update_price')
  ) {
    throw new DomainError('ERR_FORBIDDEN', 'Permission products.update_price requise pour modifier le prix.');
  }

  const nextSku = (input.patch.sku ?? input.existing.sku).trim().toUpperCase();
  if (input.allProducts.some((p) => p.id !== input.existing.id && p.sku.toUpperCase() === nextSku)) {
    throw new DomainError('ERR_DUPLICATE_SKU', `Le SKU "${nextSku}" est déjà utilisé.`);
  }

  const updated: Product = {
    ...input.existing,
    ...input.patch,
    sku: nextSku,
    name: (input.patch.name ?? input.existing.name).trim(),
    version: input.existing.version + 1,
  };

  const auditLog: AuditLogEntry = {
    id: `aud-upd-${updated.id}-v${updated.version}`,
    organizationId: updated.organizationId,
    actorUid: input.actor.firebaseUid,
    actorRole: input.actor.role,
    action: 'product.updated',
    entityType: 'product',
    entityId: updated.id,
    summary: `Mise à jour ${updated.sku} (v${updated.version}) · ${formatMoneyDzd(updated.unitPriceMinor)}`,
    createdAt: input.nowIso,
  };

  return { product: updated, auditLog };
}

export function receivePurchaseOrder(input: {
  po: PurchaseOrder;
  actor: OrganizationMember;
  isOnline: boolean;
  deviceId: string;
  nowIso: string;
}): {
  updatedPo: PurchaseOrder;
  movements: StockMovement[];
  outboxEvent: OutboxEvent;
  auditLog: AuditLogEntry;
} {
  if (!hasPermission(input.actor, 'suppliers.manage') && !hasPermission(input.actor, 'stock.adjust')) {
    throw new DomainError('ERR_FORBIDDEN', 'Permission requise pour réceptionner un bon de commande.');
  }
  if (input.po.status === 'received') {
    throw new DomainError('ERR_PO_ALREADY_RECEIVED', `Le bon ${input.po.poNumber} a déjà été réceptionné.`);
  }
  if (input.po.status === 'cancelled') {
    throw new DomainError('ERR_PO_CANCELLED', `Impossible de réceptionner un bon annulé.`);
  }

  const updatedPo: PurchaseOrder = {
    ...input.po,
    status: 'received',
    receivedAt: input.nowIso,
  };

  const movements: StockMovement[] = input.po.lines.map((line, idx) => ({
    id: `mov-po-${input.po.id}-${idx + 1}`,
    organizationId: input.po.organizationId,
    warehouseId: input.po.warehouseId,
    productId: line.productId,
    delta: line.quantity,
    reason: 'purchase_receipt',
    referenceType: 'manual',
    referenceId: input.po.poNumber,
    actorUid: input.actor.firebaseUid,
    idempotencyKey: `po-rcpt-${input.po.id}-${idx + 1}`,
    createdAt: input.nowIso,
  }));

  const outboxEvent: OutboxEvent = {
    eventId: `evt-po-${input.po.id}`,
    organizationId: input.po.organizationId,
    storeId: input.po.storeId,
    deviceId: input.deviceId,
    actorUid: input.actor.firebaseUid,
    entityType: 'stock_movement',
    entityId: input.po.id,
    operation: 'purchase_order.received',
    payloadVersion: 1,
    payloadHash: deterministicHash(JSON.stringify({ poNumber: input.po.poNumber, lines: input.po.lines })),
    status: input.isOnline ? 'acked' : 'pending',
    attemptCount: input.isOnline ? 1 : 0,
    createdAt: input.nowIso,
  };

  const auditLog: AuditLogEntry = {
    id: `aud-po-${input.po.id}`,
    organizationId: input.po.organizationId,
    actorUid: input.actor.firebaseUid,
    actorRole: input.actor.role,
    action: 'purchase_order.received',
    entityType: 'purchase_order',
    entityId: input.po.id,
    summary: `Réception ${input.po.poNumber} (${input.po.supplierName}) — ${input.po.lines.length} ligne(s)`,
    createdAt: input.nowIso,
  };

  return { updatedPo, movements, outboxEvent, auditLog };
}

export interface SalesMarginReport {
  ticketCount: number;
  revenueTtcMinor: number;
  vatMinor: number;
  revenueHtMinor: number;
  cogsMinor: number;
  grossMarginMinor: number;
  marginPercent: number;
  byMethod: {
    cashMinor: number;
    cardMinor: number;
    mixedMinor: number;
  };
}

export function computeSalesMarginReport(sales: Sale[], products: Product[]): SalesMarginReport {
  const costMap = new Map(products.map((p) => [p.id, p.costPriceMinor]));
  let revenueTtcMinor = 0;
  let vatMinor = 0;
  let cogsMinor = 0;
  let cashMinor = 0;
  let cardMinor = 0;
  let mixedMinor = 0;

  for (const sale of sales) {
    revenueTtcMinor += sale.totalMinor;
    vatMinor += sale.taxMinor;
    if (sale.paymentMethod === 'cash') cashMinor += sale.totalMinor;
    else if (sale.paymentMethod === 'card') cardMinor += sale.totalMinor;
    else mixedMinor += sale.totalMinor;

    for (const line of sale.lines) {
      const unitCost = costMap.get(line.productId) ?? Math.round(line.unitPriceMinor * 0.7);
      cogsMinor += Math.round(unitCost * line.quantity);
    }
  }

  const revenueHtMinor = Math.max(0, revenueTtcMinor - vatMinor);
  const grossMarginMinor = revenueHtMinor - cogsMinor;
  const marginPercent = revenueHtMinor > 0 ? Number(((grossMarginMinor / revenueHtMinor) * 100).toFixed(1)) : 0;

  return {
    ticketCount: sales.length,
    revenueTtcMinor,
    vatMinor,
    revenueHtMinor,
    cogsMinor,
    grossMarginMinor,
    marginPercent,
    byMethod: {
      cashMinor,
      cardMinor,
      mixedMinor,
    },
  };
}

function escapeCsvCell(value: string | number | boolean | undefined | null): string {
  const raw = value === undefined || value === null ? '' : String(value);
  if (/[",\r\n;]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

export function generateCsvContent(
  headers: string[],
  rows: (string | number | boolean | undefined | null)[][],
): string {
  const headerLine = headers.map(escapeCsvCell).join(',');
  const bodyLines = rows.map((row) => row.map(escapeCsvCell).join(','));
  return `\uFEFF${[headerLine, ...bodyLines].join('\r\n')}\r\n`;
}

export interface SessionZReport {
  sessionId: string;
  registerId: string;
  openedByName: string;
  openedAt: string;
  closedAt?: string;
  status: 'open' | 'closed';
  ticketCount: number;
  openingCashMinor: number;
  grossTtcMinor: number;
  discountMinor: number;
  vatMinor: number;
  netHtMinor: number;
  cashSalesMinor: number;
  cardSalesMinor: number;
  mixedSalesMinor: number;
  expectedCashMinor: number;
  countedCashMinor?: number;
  varianceMinor: number;
}

export function computeSessionZReport(
  session: {
    id: string;
    registerId: string;
    openedByName: string;
    openedAt: string;
    closedAt?: string;
    status: 'open' | 'closed';
    openingCashMinor: number;
    closingCashMinor?: number;
  },
  sales: Sale[],
): SessionZReport {
  const sessionSales = sales.filter((s) => s.sessionId === session.id);
  let grossTtcMinor = 0;
  let discountMinor = 0;
  let vatMinor = 0;
  let cashSalesMinor = 0;
  let cardSalesMinor = 0;
  let mixedSalesMinor = 0;

  for (const s of sessionSales) {
    grossTtcMinor += s.totalMinor;
    discountMinor += s.discountMinor;
    vatMinor += s.taxMinor;
    if (s.paymentMethod === 'cash') cashSalesMinor += s.totalMinor;
    else if (s.paymentMethod === 'card') cardSalesMinor += s.totalMinor;
    else mixedSalesMinor += s.totalMinor;
  }

  const netHtMinor = Math.max(0, grossTtcMinor - vatMinor);
  const expectedCashMinor = session.openingCashMinor + cashSalesMinor;
  const varianceMinor =
    session.closingCashMinor !== undefined ? session.closingCashMinor - expectedCashMinor : 0;

  return {
    sessionId: session.id,
    registerId: session.registerId,
    openedByName: session.openedByName,
    openedAt: session.openedAt,
    closedAt: session.closedAt,
    status: session.status,
    ticketCount: sessionSales.length,
    openingCashMinor: session.openingCashMinor,
    grossTtcMinor,
    discountMinor,
    vatMinor,
    netHtMinor,
    cashSalesMinor,
    cardSalesMinor,
    mixedSalesMinor,
    expectedCashMinor,
    countedCashMinor: session.closingCashMinor,
    varianceMinor,
  };
}

export interface WorkspaceBackupPayload {
  schemaVersion: number;
  exportedAt: string;
  products: Product[];
  suppliers?: unknown[];
  purchaseOrders?: unknown[];
  stockMovements: StockMovement[];
  sessions?: unknown[];
  sales: Sale[];
  orders?: unknown[];
  collections?: unknown[];
  reconciliations?: CourierReconciliation[];
  returns?: unknown[];
  outbox?: OutboxEvent[];
  zones?: DeliveryZone[];
  members?: OrganizationMember[];
  auditLogs?: AuditLogEntry[];
  customerAddresses?: CustomerAddress[];
  shopConfig?: ShopBrandConfig;
}

export function validateWorkspaceBackup(
  raw: unknown,
): { ok: true; data: WorkspaceBackupPayload } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Fichier JSON invalide : objet racine attendu.' };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== 1) {
    return { ok: false, error: 'Version de sauvegarde non supportée (schemaVersion=1 requis).' };
  }
  if (!Array.isArray(obj.products) || !Array.isArray(obj.stockMovements) || !Array.isArray(obj.sales)) {
    return { ok: false, error: 'Sauvegarde incomplète : products, stockMovements et sales sont requis.' };
  }
  return { ok: true, data: obj as unknown as WorkspaceBackupPayload };
}

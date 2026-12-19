import { computeStockBalance, deterministicHash, DomainError, formatMoneyDzd, hasPermission } from './rules';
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
  WebOrder,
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
          actorUid: input.actor.authUserId,
          idempotencyKey: `init-stk-${product.id}`,
          createdAt: input.nowIso,
        }
      : null;

  const auditLog: AuditLogEntry = {
    id: `aud-prod-${product.id}`,
    organizationId: input.organizationId,
    actorUid: input.actor.authUserId,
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
    actorUid: input.actor.authUserId,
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
    actorUid: input.actor.authUserId,
    idempotencyKey: `po-rcpt-${input.po.id}-${idx + 1}`,
    createdAt: input.nowIso,
  }));

  const outboxEvent: OutboxEvent = {
    eventId: `evt-po-${input.po.id}`,
    organizationId: input.po.organizationId,
    storeId: input.po.storeId,
    deviceId: input.deviceId,
    actorUid: input.actor.authUserId,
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
    actorUid: input.actor.authUserId,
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
  costDataComplete: boolean;
  costMissingProducts: number;
  byMethod: {
    cashMinor: number;
    cardMinor: number;
    mixedMinor: number;
  };
  unreconciledMixedCount: number;
}

export interface MixedPaymentSplit {
  reconciled: boolean;
  cashMinor: number;
  cardMinor: number;
}

export function resolveMixedPaymentSplit(
  sale: Pick<Sale, 'paymentMethod' | 'totalMinor' | 'cashAmountMinor' | 'cardAmountMinor'>,
): MixedPaymentSplit {
  if (sale.paymentMethod !== 'mixed') {
    return { reconciled: false, cashMinor: 0, cardMinor: 0 };
  }
  const cash = sale.cashAmountMinor;
  const card = sale.cardAmountMinor;
  if (
    typeof cash === 'number' &&
    typeof card === 'number' &&
    Number.isInteger(cash) &&
    Number.isInteger(card) &&
    cash >= 0 &&
    card >= 0 &&
    cash + card === sale.totalMinor
  ) {
    return { reconciled: true, cashMinor: cash, cardMinor: card };
  }
  return { reconciled: false, cashMinor: 0, cardMinor: 0 };
}

export function computeSalesMarginReport(sales: Sale[], products: Product[]): SalesMarginReport {
  const costMap = new Map(products.map((product) => [product.id, product.costPriceMinor]));
  const missingCostProductIds = new Set<string>();
  let revenueTtcMinor = 0;
  let vatMinor = 0;
  let cogsMinor = 0;
  let cashMinor = 0;
  let cardMinor = 0;
  let mixedMinor = 0;
  let unreconciledMixedCount = 0;

  for (const sale of sales) {
    revenueTtcMinor += sale.totalMinor;
    vatMinor += sale.taxMinor;
    if (sale.paymentMethod === 'cash') {
      cashMinor += sale.totalMinor;
    } else if (sale.paymentMethod === 'card') {
      cardMinor += sale.totalMinor;
    } else {
      const split = resolveMixedPaymentSplit(sale);
      if (split.reconciled) {
        cashMinor += split.cashMinor;
        cardMinor += split.cardMinor;
      } else {
        mixedMinor += sale.totalMinor;
        unreconciledMixedCount += 1;
      }
    }

    for (const line of sale.lines) {
      const unitCost = costMap.get(line.productId);
      if (unitCost === undefined || unitCost <= 0) {
        if (line.quantity > 0) missingCostProductIds.add(line.productId);
        continue;
      }
      cogsMinor += Math.round(unitCost * line.quantity);
    }
  }

  const revenueHtMinor = Math.max(0, revenueTtcMinor - vatMinor);
  const costDataComplete = missingCostProductIds.size === 0;
  const grossMarginMinor = costDataComplete ? revenueHtMinor - cogsMinor : 0;
  const marginPercent = costDataComplete && revenueHtMinor > 0
    ? Number(((grossMarginMinor / revenueHtMinor) * 100).toFixed(1))
    : 0;

  return {
    ticketCount: sales.length,
    revenueTtcMinor,
    vatMinor,
    revenueHtMinor,
    cogsMinor,
    grossMarginMinor,
    marginPercent,
    costDataComplete,
    costMissingProducts: missingCostProductIds.size,
    byMethod: {
      cashMinor,
      cardMinor,
      mixedMinor,
    },
    unreconciledMixedCount,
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
  mixedCashPartMinor: number;
  mixedCardPartMinor: number;
  mixedCount: number;
  unreconciledMixedCount: number;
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
  let mixedCashPartMinor = 0;
  let mixedCardPartMinor = 0;
  let mixedCount = 0;
  let unreconciledMixedCount = 0;

  for (const s of sessionSales) {
    grossTtcMinor += s.totalMinor;
    discountMinor += s.discountMinor;
    vatMinor += s.taxMinor;
    if (s.paymentMethod === 'cash') {
      cashSalesMinor += s.totalMinor;
    } else if (s.paymentMethod === 'card') {
      cardSalesMinor += s.totalMinor;
    } else {
      mixedCount += 1;
      const split = resolveMixedPaymentSplit(s);
      if (split.reconciled) {
        cashSalesMinor += split.cashMinor;
        cardSalesMinor += split.cardMinor;
        mixedCashPartMinor += split.cashMinor;
        mixedCardPartMinor += split.cardMinor;
      } else {
        mixedSalesMinor += s.totalMinor;
        unreconciledMixedCount += 1;
      }
    }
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
    mixedCashPartMinor,
    mixedCardPartMinor,
    mixedCount,
    unreconciledMixedCount,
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

export interface StorefrontProductStats {
  availableStock: number;
  activeOrderUnits: number;
  activeOrderCount: number;
  purchasedUnits: number;
}

export function isWebOrderInProgress(order: Pick<WebOrder, 'orderStatus' | 'deliveryStatus'>): boolean {
  if (
    order.orderStatus === 'cancelled' ||
    order.orderStatus === 'rejected' ||
    order.orderStatus === 'completed'
  ) {
    return false;
  }
  return order.deliveryStatus !== 'delivered' && order.deliveryStatus !== 'returned_to_store';
}

export function isWebOrderDelivered(order: Pick<WebOrder, 'orderStatus' | 'deliveryStatus'>): boolean {
  if (order.orderStatus === 'cancelled' || order.orderStatus === 'rejected') return false;
  return order.orderStatus === 'completed' || order.deliveryStatus === 'delivered';
}

export function computeStorefrontProductStats(
  products: Product[],
  stockMovements: StockMovement[],
  warehouseId: string,
  sales: Sale[],
  orders: WebOrder[],
): Record<string, StorefrontProductStats> {
  const statsMap: Record<string, StorefrontProductStats> = {};
  for (const product of products) {
    statsMap[product.id] = {
      availableStock: Math.max(0, computeStockBalance(stockMovements, warehouseId, product.id)),
      activeOrderUnits: 0,
      activeOrderCount: 0,
      purchasedUnits: 0,
    };
  }

  for (const sale of sales) {
    for (const line of sale.lines) {
      const entry = statsMap[line.productId];
      if (!entry) continue;
      entry.purchasedUnits += line.quantity;
    }
  }

  for (const order of orders) {
    const inProgress = isWebOrderInProgress(order);
    const delivered = isWebOrderDelivered(order);
    if (!inProgress && !delivered) continue;

    const seenInOrder = new Set<string>();
    for (const line of order.lines) {
      const entry = statsMap[line.productId];
      if (!entry) continue;
      if (inProgress) {
        entry.activeOrderUnits += line.quantity;
        if (!seenInOrder.has(line.productId)) {
          entry.activeOrderCount += 1;
          seenInOrder.add(line.productId);
        }
      } else if (delivered) {
        entry.purchasedUnits += line.quantity;
      }
    }
  }

  return statsMap;
}

export interface ProductAnalyticsRow {
  productId: string;
  sku: string;
  name: string;
  category: string;
  availableStock: number;
  activeOrderUnits: number;
  posOrderFrequency: number;
  webOrderFrequency: number;
  totalOrderFrequency: number;
  unitsPurchased: number;
  revenueTtcMinor: number;
  revenueHtMinor: number;
  cogsMinor: number;
  profitMinor: number;
  marginPercent: number;
  costDataComplete: boolean;
  stockCoverRatio: number;
}

export type RecommendationKind = 'increase_stock' | 'scale_winner' | 'optimize_margin';
export type RecommendationPriority = 'urgent' | 'high' | 'growth';

export interface ProductStockMarginRecommendation {
  productId: string;
  sku: string;
  name: string;
  kind: RecommendationKind;
  priority: RecommendationPriority;
  availableStock: number;
  activeOrderUnits: number;
  totalOrderFrequency: number;
  unitsPurchased: number;
  profitMinor: number;
  marginPercent: number;
  recommendedIncreaseUnits: number;
  reason: string;
}

export interface ProductDemandProfitAnalytics {
  rows: ProductAnalyticsRow[];
  recommendations: ProductStockMarginRecommendation[];
  totalProfitMinor: number;
  costMissingProducts: number;
  totalRevenueHtMinor: number;
  totalUnitsPurchased: number;
  totalOrdersCount: number;
}

export function computeProductDemandProfitAnalytics(
  products: Product[],
  stockMovements: StockMovement[],
  warehouseId: string,
  sales: Sale[],
  orders: WebOrder[],
): ProductDemandProfitAnalytics {
  const storefrontStats = computeStorefrontProductStats(products, stockMovements, warehouseId, sales, orders);
  const productMap = new Map(products.map((product) => [product.id, product]));
  const accumulators = new Map<
    string,
    {
      posOrderFrequency: number;
      webOrderFrequency: number;
      unitsPurchased: number;
      revenueTtcMinor: number;
      revenueHtMinor: number;
      cogsMinor: number;
    }
  >();

  for (const product of products) {
    accumulators.set(product.id, {
      posOrderFrequency: 0,
      webOrderFrequency: 0,
      unitsPurchased: 0,
      revenueTtcMinor: 0,
      revenueHtMinor: 0,
      cogsMinor: 0,
    });
  }

  for (const sale of sales) {
    const grossSum = sale.lines.reduce((sum, line) => sum + Math.max(0, line.lineTotalMinor), 0);
    const appliedDiscount = Math.min(Math.max(0, sale.discountMinor), grossSum);
    const sortedLines = [...sale.lines].sort((a, b) => a.productId.localeCompare(b.productId));
    const baseDiscounts = sortedLines.map((line) =>
      grossSum > 0 ? Math.floor((appliedDiscount * Math.max(0, line.lineTotalMinor)) / grossSum) : 0,
    );
    const remainder = appliedDiscount - baseDiscounts.reduce((sum, value) => sum + value, 0);
    const seenProducts = new Set<string>();

    sortedLines.forEach((line, index) => {
      const acc = accumulators.get(line.productId);
      const product = productMap.get(line.productId);
      if (!acc || !product) return;

      const lineDiscount = baseDiscounts[index] + (index < remainder ? 1 : 0);
      const netTtc = Math.max(0, line.lineTotalMinor - lineDiscount);
      const effectiveTaxBps = Math.max(0, product.taxBps);
      const netTax = Math.round((netTtc * effectiveTaxBps) / (10000 + effectiveTaxBps));
      const netHt = Math.max(0, netTtc - netTax);
      const unitCost = Math.max(0, product.costPriceMinor);

      acc.unitsPurchased += line.quantity;
      acc.revenueTtcMinor += netTtc;
      acc.revenueHtMinor += netHt;
      acc.cogsMinor += Math.round(unitCost * line.quantity);
      if (!seenProducts.has(line.productId)) {
        acc.posOrderFrequency += 1;
        seenProducts.add(line.productId);
      }
    });
  }

  const validWebOrders = orders.filter((order) =>
    order.orderStatus !== 'draft' && order.orderStatus !== 'cancelled' && order.orderStatus !== 'rejected',
  );
  for (const order of validWebOrders) {
    const delivered = isWebOrderDelivered(order);
    const seenProducts = new Set<string>();
    for (const line of order.lines) {
      const acc = accumulators.get(line.productId);
      const product = productMap.get(line.productId);
      if (!acc || !product) continue;

      // Open orders contribute to demand frequency, but not to realized purchases,
      // revenue, COGS or profit until delivery/completion is confirmed.
      if (delivered) {
        const lineTtc = Math.max(0, line.lineTotalMinor);
        const taxBps = Math.max(0, product.taxBps);
        const lineTax = Math.round((lineTtc * taxBps) / (10000 + taxBps));
        const lineHt = Math.max(0, lineTtc - lineTax);
        const unitCost = Math.max(0, product.costPriceMinor);

        acc.unitsPurchased += line.quantity;
        acc.revenueTtcMinor += lineTtc;
        acc.revenueHtMinor += lineHt;
        acc.cogsMinor += Math.round(unitCost * line.quantity);
      }
      if (!seenProducts.has(line.productId)) {
        acc.webOrderFrequency += 1;
        seenProducts.add(line.productId);
      }
    }
  }

  const rows: ProductAnalyticsRow[] = products.map((product) => {
    const acc = accumulators.get(product.id)!;
    const stats = storefrontStats[product.id];
    const costDataComplete = acc.unitsPurchased === 0 || product.costPriceMinor > 0;
    const profitMinor = costDataComplete ? acc.revenueHtMinor - acc.cogsMinor : 0;
    const marginPercent = costDataComplete && acc.revenueHtMinor > 0
      ? Number(((profitMinor / acc.revenueHtMinor) * 100).toFixed(1))
      : 0;
    const totalOrderFrequency = acc.posOrderFrequency + acc.webOrderFrequency;
    const stockCoverRatio =
      acc.unitsPurchased > 0 ? Number((stats.availableStock / acc.unitsPurchased).toFixed(2)) : stats.availableStock;

    return {
      productId: product.id,
      sku: product.sku,
      name: product.name,
      category: product.category,
      availableStock: stats.availableStock,
      activeOrderUnits: stats.activeOrderUnits,
      posOrderFrequency: acc.posOrderFrequency,
      webOrderFrequency: acc.webOrderFrequency,
      totalOrderFrequency,
      unitsPurchased: acc.unitsPurchased,
      revenueTtcMinor: acc.revenueTtcMinor,
      revenueHtMinor: acc.revenueHtMinor,
      cogsMinor: acc.cogsMinor,
      profitMinor,
      marginPercent,
      costDataComplete,
      stockCoverRatio,
    };
  });

  rows.sort(
    (a, b) =>
      b.profitMinor - a.profitMinor ||
      b.totalOrderFrequency - a.totalOrderFrequency ||
      b.unitsPurchased - a.unitsPurchased ||
      a.name.localeCompare(b.name),
  );

  const recommendations: ProductStockMarginRecommendation[] = [];
  for (const row of rows) {
    const product = productMap.get(row.productId);
    if (!product || !row.costDataComplete) continue;

    const highDemand = row.totalOrderFrequency >= 2 || row.unitsPurchased >= 3 || row.activeOrderUnits >= 1;
    if (!highDemand) continue;

    const tightStockThreshold = Math.max(5, Math.ceil(row.unitsPurchased * 0.5));
    const isTightStock = row.availableStock <= tightStockThreshold;

    if (row.profitMinor > 0 && isTightStock) {
      const targetStock = Math.max(10, Math.ceil((row.unitsPurchased + row.activeOrderUnits) * 1.5));
      const increaseUnits = Math.max(1, targetStock - row.availableStock);
      const priority: RecommendationPriority =
        row.availableStock <= 0 || row.availableStock < row.activeOrderUnits
          ? 'urgent'
          : row.availableStock <= 5
            ? 'high'
            : 'growth';

      recommendations.push({
        productId: row.productId,
        sku: row.sku,
        name: row.name,
        kind: 'increase_stock',
        priority,
        availableStock: row.availableStock,
        activeOrderUnits: row.activeOrderUnits,
        totalOrderFrequency: row.totalOrderFrequency,
        unitsPurchased: row.unitsPurchased,
        profitMinor: row.profitMinor,
        marginPercent: row.marginPercent,
        recommendedIncreaseUnits: increaseUnits,
        reason:
          row.availableStock <= 0
            ? `Rupture sur un article très demandé (${row.totalOrderFrequency} cmd, ${formatMoneyDzd(row.profitMinor)} de bénéfice). Réapprovisionner immédiatement +${increaseUnits} ${product.unit}(s).`
            : `Stock tendu (${row.availableStock}) face à ${row.unitsPurchased} unité(s) demandées et ${row.marginPercent}% de marge. Augmenter le stock de +${increaseUnits} ${product.unit}(s).`,
      });
    } else if (row.profitMinor > 0 && row.marginPercent >= 20) {
      const expansionUnits = Math.max(5, Math.ceil(row.unitsPurchased * 0.5));
      recommendations.push({
        productId: row.productId,
        sku: row.sku,
        name: row.name,
        kind: 'scale_winner',
        priority: 'growth',
        availableStock: row.availableStock,
        activeOrderUnits: row.activeOrderUnits,
        totalOrderFrequency: row.totalOrderFrequency,
        unitsPurchased: row.unitsPurchased,
        profitMinor: row.profitMinor,
        marginPercent: row.marginPercent,
        recommendedIncreaseUnits: expansionUnits,
        reason: `Produit vedette (${row.totalOrderFrequency} cmd · marge ${row.marginPercent}%). Prévoir +${expansionUnits} ${product.unit}(s) et mise en avant vitrine.`,
      });
    } else if (row.marginPercent >= 0 && row.marginPercent < 15 && product.costPriceMinor > 0) {
      recommendations.push({
        productId: row.productId,
        sku: row.sku,
        name: row.name,
        kind: 'optimize_margin',
        priority: 'high',
        availableStock: row.availableStock,
        activeOrderUnits: row.activeOrderUnits,
        totalOrderFrequency: row.totalOrderFrequency,
        unitsPurchased: row.unitsPurchased,
        profitMinor: row.profitMinor,
        marginPercent: row.marginPercent,
        recommendedIncreaseUnits: 0,
        reason: `Forte rotation (${row.unitsPurchased} unité(s)) mais marge faible (${row.marginPercent}%). Renégocier le coût d’achat ou ajuster le tarif.`,
      });
    }
  }

  const priorityRank: Record<RecommendationPriority, number> = { urgent: 0, high: 1, growth: 2 };
  recommendations.sort(
    (a, b) =>
      priorityRank[a.priority] - priorityRank[b.priority] ||
      b.profitMinor - a.profitMinor ||
      b.totalOrderFrequency - a.totalOrderFrequency,
  );

  return {
    rows,
    recommendations,
    totalProfitMinor: rows.reduce((sum, r) => sum + (r.costDataComplete ? r.profitMinor : 0), 0),
    costMissingProducts: rows.filter((r) => !r.costDataComplete).length,
    totalRevenueHtMinor: rows.reduce((sum, r) => sum + r.revenueHtMinor, 0),
    totalUnitsPurchased: rows.reduce((sum, r) => sum + r.unitsPurchased, 0),
    totalOrdersCount: sales.length + validWebOrders.length,
  };
}

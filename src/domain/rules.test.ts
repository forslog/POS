import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addCustomerAddress,
  attemptDeleteFinalizedSale,
  attemptMutateFinalizedSale,
  calculateDeliveryFee,
  canAccessSpace,
  computeInclusiveVatBreakdown,
  computeStockBalance,
  createReturnRequest,
  finalizePosSale,
  flushOutboxBatch,
  hasPermission,
  placeWebOrder,
  processReturnStep,
  reconcileCourierCash,
  resolveAssetUrl,
  resolveBrandLogoUrl,
  isFounderBrandedShopName,
  resolveProductFromScan,
  recordCodCollection,
  removeCustomerAddress,
  sanitizeShopConfig,
  shouldIgnoreDuplicateScanBurst,
  upsertDeliveryZone,
  upsertOrganizationMember,
} from './rules';
import {
  TEST_SHOP_CONFIG,
  TEST_MEMBERS,
  TEST_PRODUCTS,
  TEST_PURCHASE_ORDERS,
  TEST_SALES,
  TEST_STOCK_MOVEMENTS,
  TEST_STORES,
  TEST_WEB_ORDERS,
  TEST_ZONES,
} from '../../tests/fixtures/domain';
import {
  computeProductDemandProfitAnalytics,
  computeSalesMarginReport,
  computeSessionZReport,
  computeStorefrontProductStats,
  createProductRecord,
  generateCsvContent,
  receivePurchaseOrder,
  updateProductRecord,
  validateWorkspaceBackup,
} from './reports';
import { parseValidSupabaseUrl } from '../auth/supabase';
import type { RegisterSession, WebOrder } from './types';

const openSession: RegisterSession = {
  id: 'sess-test-1',
  organizationId: 'org-selsebil',
  storeId: 'store-alger',
  registerId: 'reg-alger-1',
  openedByUid: 'uid-owner-1',
  openedByName: 'Yacine Benali',
  openingCashMinor: 2_000_000,
  status: 'open',
  openedAt: '2026-12-11T08:00:00Z',
};

test('POS sale finalization creates immutable sale, snapshots, stock ledger movement, and blocks any edit or delete for all roles', () => {
  const owner = TEST_MEMBERS.find((m) => m.role === 'owner')!;
  const cashier = TEST_MEMBERS.find((m) => m.role === 'cashier')!;
  const faucet = TEST_PRODUCTS[0];
  const store = TEST_STORES[0];

  const initialStock = computeStockBalance(TEST_STOCK_MOVEMENTS, store.warehouseId, faucet.id);
  const res = finalizePosSale({
    saleId: 'sale-unit-1',
    receiptNumber: 'TK-9001',
    organizationId: 'org-selsebil',
    storeId: store.id,
    warehouseId: store.warehouseId,
    registerId: store.registerId,
    session: openSession,
    actor: cashier,
    paymentMethod: 'cash',
    amountTenderedMinor: faucet.unitPriceMinor * 2,
    discountMinor: 0,
    items: [{ product: faucet, quantity: 2 }],
    existingSales: [],
    stockMovements: TEST_STOCK_MOVEMENTS,
    isOnline: true,
    deviceId: 'pos-1',
    idempotencyKey: 'idem-sale-1',
    nowIso: '2026-12-11T10:00:00Z',
  });

  assert.equal(res.sale.status, 'completed');
  assert.equal(res.sale.immutable, true);
  assert.equal(res.sale.totalMinor, faucet.unitPriceMinor * 2);
  assert.equal(res.sale.syncState, 'pending_server');
  assert.equal(res.outboxEvent.status, 'pending');

  const afterStock = computeStockBalance([...TEST_STOCK_MOVEMENTS, ...res.movements], store.warehouseId, faucet.id);
  assert.equal(afterStock, initialStock - 2);

  // Idempotent retry with exact same key & payload succeeds cleanly without duplicating stock
  const replay = finalizePosSale({
    saleId: 'sale-unit-1b',
    receiptNumber: 'TK-9001B',
    organizationId: 'org-selsebil',
    storeId: store.id,
    warehouseId: store.warehouseId,
    registerId: store.registerId,
    session: openSession,
    actor: cashier,
    paymentMethod: 'cash',
    amountTenderedMinor: faucet.unitPriceMinor * 2,
    discountMinor: 0,
    items: [{ product: faucet, quantity: 2 }],
    existingSales: [res.sale],
    stockMovements: TEST_STOCK_MOVEMENTS,
    isOnline: true,
    deviceId: 'pos-1',
    idempotencyKey: 'idem-sale-1',
    nowIso: '2026-12-11T10:00:05Z',
  });
  assert.equal(replay.replayed, true);
  assert.equal(replay.movements.length, 0);
  assert.equal(replay.outboxEvent.status, 'pending');

  // Absolute immutability: even Owner cannot edit or delete finalized sale
  assert.throws(
    () => attemptMutateFinalizedSale(res.sale, owner),
    (err: unknown) => (err as { code?: string }).code === 'ERR_SALE_IMMUTABLE',
  );
  assert.throws(
    () => attemptDeleteFinalizedSale(res.sale, owner),
    (err: unknown) => (err as { code?: string }).code === 'ERR_SALE_IMMUTABLE',
  );
});

test('Returns cannot exceed sold quantity and restock only after resellable inspection', () => {
  const owner = TEST_MEMBERS.find((m) => m.role === 'owner')!;
  const store = TEST_STORES[0];
  const fitting = TEST_PRODUCTS[1];

  const saleRes = finalizePosSale({
    saleId: 'sale-unit-2',
    receiptNumber: 'TK-9002',
    organizationId: 'org-selsebil',
    storeId: store.id,
    warehouseId: store.warehouseId,
    registerId: store.registerId,
    session: openSession,
    actor: owner,
    paymentMethod: 'cash',
    amountTenderedMinor: fitting.unitPriceMinor * 3,
    discountMinor: 0,
    items: [{ product: fitting, quantity: 3 }],
    existingSales: [],
    stockMovements: TEST_STOCK_MOVEMENTS,
    isOnline: true,
    deviceId: 'pos-1',
    idempotencyKey: 'idem-sale-2',
    nowIso: '2026-12-11T10:10:00Z',
  });

  const ret1 = createReturnRequest({
    returnId: 'ret-1',
    returnNumber: 'RET-1',
    sourceType: 'pos_sale',
    sourceSale: saleRes.sale,
    requestedItems: [{ productId: fitting.id, quantity: 2 }],
    existingReturns: [],
    reason: 'Dimension non compatible',
    actorUid: owner.authUserId,
    actorMember: owner,
    nowIso: '2026-12-11T11:00:00Z',
  });

  // Attempting to return 2 more (total 4 > 3 sold) must fail
  assert.throws(
    () =>
      createReturnRequest({
        returnId: 'ret-2',
        returnNumber: 'RET-2',
        sourceType: 'pos_sale',
        sourceSale: saleRes.sale,
        requestedItems: [{ productId: fitting.id, quantity: 2 }],
        existingReturns: [ret1],
        reason: 'Autre retour',
        actorUid: owner.authUserId,
        actorMember: owner,
        nowIso: '2026-12-11T11:05:00Z',
      }),
    (err: unknown) => (err as { code?: string }).code === 'ERR_RETURN_QTY_EXCEEDED',
  );

  // Restock blocked if damaged, allowed only when inspected resellable
  const inspectedDamaged = processReturnStep({
    ret: ret1,
    nextStatus: 'inspected',
    actor: owner,
    warehouseId: store.warehouseId,
    condition: 'damaged',
    nowIso: '2026-12-11T11:10:00Z',
  }).updatedReturn;

  assert.throws(
    () =>
      processReturnStep({
        ret: inspectedDamaged,
        nextStatus: 'restocked',
        actor: owner,
        warehouseId: store.warehouseId,
        nowIso: '2026-12-11T11:15:00Z',
      }),
    (err: unknown) => (err as { code?: string }).code === 'ERR_NOT_RESELLABLE',
  );

  const inspectedOk = processReturnStep({
    ret: ret1,
    nextStatus: 'inspected',
    actor: owner,
    warehouseId: store.warehouseId,
    condition: 'resellable',
    nowIso: '2026-12-11T11:20:00Z',
  }).updatedReturn;

  const restocked = processReturnStep({
    ret: inspectedOk,
    nextStatus: 'restocked',
    actor: owner,
    warehouseId: store.warehouseId,
    nowIso: '2026-12-11T11:25:00Z',
  });
  assert.equal(restocked.restockMovements.length, 1);
  assert.equal(restocked.restockMovements[0].delta, 2);
});

test('delivery zone rules match the selected commune and enforce thresholds', () => {
  const store = TEST_STORES[0];
  const hydraZone = {
    ...TEST_ZONES[0],
    id: 'zone-hydra-test',
    wilaya: 'Alger',
    commune: 'Hydra',
    feeMinor: 50_000,
    minOrderMinor: 100_000,
    freeThresholdMinor: 200_000,
  };
  assert.equal(calculateDeliveryFee([hydraZone], store.id, 'Alger', 150_000, 'home_delivery', 'Hydra').feeMinor, 50_000);
  assert.equal(calculateDeliveryFee([hydraZone], store.id, 'Alger', 200_000, 'home_delivery', 'Hydra').feeMinor, 0);
  assert.throws(
    () => calculateDeliveryFee([hydraZone], store.id, 'Alger', 150_000, 'home_delivery', 'Bab El Oued'),
    (err: unknown) => (err as { code?: string }).code === 'ERR_ZONE_UNAVAILABLE',
  );
  assert.throws(
    () => calculateDeliveryFee([hydraZone], store.id, 'Alger', 99_999, 'home_delivery', 'Hydra'),
    (err: unknown) => (err as { code?: string }).code === 'ERR_MIN_ORDER_NOT_MET',
  );
});

test('E-commerce COD order delivery, idempotent collection, reconciliation variance, and offline outbox flush', () => {
  const courier = TEST_MEMBERS.find((m) => m.role === 'courier')!;
  const manager = TEST_MEMBERS.find((m) => m.role === 'manager')!;
  const store = TEST_STORES[0];
  const product = TEST_PRODUCTS[1]; // 1850 DZD

  const fee = calculateDeliveryFee(TEST_ZONES, store.id, 'Alger', product.unitPriceMinor, 'home_delivery');
  assert.equal(fee.feeMinor, 50_000); // 500 DZD

  const placed = placeWebOrder({
    orderId: 'ord-test-1',
    orderNumber: 'CMD-7001',
    organizationId: 'org-selsebil',
    storeId: store.id,
    customerName: 'Amine Khelifi',
    customerPhone: '0550123456',
    wilaya: 'Alger',
    commune: 'Hydra',
    addressLine: '14 Rue Paradou',
    fulfillmentMode: 'home_delivery',
    items: [{ product, quantity: 1 }],
    zones: TEST_ZONES,
    isOnline: false, // placed while offline to test outbox
    idempotencyKey: 'idem-ord-1',
    nowIso: '2026-12-11T12:00:00Z',
  });

  assert.equal(placed.order.paymentStatus, 'pending_collection');
  assert.equal(placed.outboxEvent.status, 'pending');

  const onlinePlaced = placeWebOrder({
    orderId: 'ord-test-online',
    orderNumber: 'CMD-7002',
    organizationId: 'org-selsebil',
    storeId: store.id,
    customerName: 'Amine Khelifi',
    customerPhone: '0550123456',
    wilaya: 'Alger',
    commune: 'Hydra',
    addressLine: '14 Rue Paradou',
    fulfillmentMode: 'home_delivery',
    items: [{ product, quantity: 1 }],
    zones: TEST_ZONES,
    isOnline: true,
    idempotencyKey: 'idem-ord-online',
    nowIso: '2026-12-11T12:01:00Z',
  });
  assert.equal(onlinePlaced.order.syncState, 'pending_cloud');
  assert.equal(onlinePlaced.outboxEvent.status, 'pending');
  assert.equal(onlinePlaced.order.requiresInvoice, false);
  assert.equal(onlinePlaced.order.taxMinor, 0);
  assert.equal(onlinePlaced.order.totalMinor, product.unitPriceMinor + 50_000);

  const invoicePlaced = placeWebOrder({
    orderId: 'ord-test-invoice-bulk',
    orderNumber: 'CMD-7003',
    organizationId: 'org-selsebil',
    storeId: store.id,
    customerName: 'Amine Khelifi',
    customerPhone: '0550123456',
    wilaya: 'Alger',
    commune: 'Hydra',
    addressLine: '14 Rue Paradou',
    fulfillmentMode: 'home_delivery',
    items: [{ product, quantity: 250 }],
    requiresInvoice: true,
    zones: TEST_ZONES,
    isOnline: true,
    idempotencyKey: 'idem-ord-invoice-bulk',
    nowIso: '2026-12-11T12:02:00Z',
  });
  const expectedBulkSubtotal = product.unitPriceMinor * 250;
  const expectedBulkTax = Math.round((expectedBulkSubtotal * product.taxBps) / 10_000);
  assert.equal(invoicePlaced.order.requiresInvoice, true);
  assert.equal(invoicePlaced.order.subtotalMinor, expectedBulkSubtotal);
  assert.equal(invoicePlaced.order.taxMinor, expectedBulkTax);
  assert.equal(invoicePlaced.order.totalMinor, expectedBulkSubtotal + expectedBulkTax);

  const assignedOrder = {
    ...placed.order,
    orderStatus: 'ready_for_dispatch' as const,
    deliveryStatus: 'out_for_delivery' as const,
    assignedCourierUid: courier.authUserId,
    assignedCourierName: courier.displayName,
  };

  assert.throws(
    () => recordCodCollection({
      order: assignedOrder,
      courier,
      amountMinor: assignedOrder.totalMinor,
      recipientName: 'Amine Khelifi',
      otpInput: assignedOrder.deliveryOtp,
      signatureDataUrl: 'data:image/png;base64,dGVzdA==',
      deviceId: 'android-courier-1',
      idempotencyKey: 'idem-cod-offline',
      existingCollections: [],
      isOnline: false,
      nowIso: '2026-12-11T14:00:00Z',
    }),
    (err: unknown) => (err as { code?: string }).code === 'ERR_COD_ONLINE_REQUIRED',
  );

  const signatureDataUrl = 'data:image/png;base64,dGVzdA==';
  const onlineCod = recordCodCollection({
    order: assignedOrder,
    courier,
    amountMinor: assignedOrder.totalMinor,
    recipientName: 'Amine Khelifi',
    otpInput: assignedOrder.deliveryOtp,
    signatureDataUrl,
    deviceId: 'android-courier-1',
    idempotencyKey: 'idem-cod-online',
    existingCollections: [],
    isOnline: true,
    nowIso: '2026-12-11T14:00:30Z',
  });
  assert.equal(onlineCod.updatedOrder.paymentStatus, 'collected');
  assert.equal(onlineCod.updatedOrder.deliveryStatus, 'delivered');
  assert.equal(onlineCod.updatedOrder.attempts.at(-1)?.otpVerified, true);
  assert.equal(onlineCod.outboxEvent.status, 'pending');

  // Replaying same idempotency key with DIFFERENT amount throws conflict
  assert.throws(
    () =>
      recordCodCollection({
        order: assignedOrder,
        courier,
        amountMinor: assignedOrder.totalMinor - 10_000,
        recipientName: 'Amine Khelifi',
        otpInput: assignedOrder.deliveryOtp,
        signatureDataUrl,
        deviceId: 'android-courier-1',
        idempotencyKey: 'idem-cod-online',
        existingCollections: [onlineCod.collection],
        isOnline: true,
        nowIso: '2026-12-11T14:01:00Z',
      }),
    (err: unknown) => (err as { code?: string }).code === 'ERR_IDEMPOTENCY_CONFLICT',
  );

  // Reconciliation requires justification when variance != 0
  assert.throws(
    () =>
      reconcileCourierCash({
        id: 'rec-1',
        organizationId: 'org-selsebil',
        storeId: store.id,
        courierUid: courier.authUserId,
        courierName: courier.displayName,
        collections: [onlineCod.collection],
        handedOverMinor: onlineCod.collection.amountMinor - 10_000,
        verifiedBy: manager,
        nowIso: '2026-12-11T18:00:00Z',
      }),
    (err: unknown) => (err as { code?: string }).code === 'ERR_VARIANCE_JUSTIFICATION_REQUIRED',
  );

  const pendingEvents = [placed.outboxEvent, onlineCod.outboxEvent];
  const flushed = flushOutboxBatch(pendingEvents, true);
  assert.deepEqual(flushed, pendingEvents);
  assert.equal(flushed.every((e) => e.status !== 'acked'), true);
});

test('Role space isolation dedicates each interface strictly to its target role', () => {
  assert.equal(canAccessSpace('customer', 'storefront'), true);
  assert.equal(canAccessSpace('customer', 'client'), false);
  assert.equal(canAccessSpace('customer', 'pos'), false);
  assert.equal(canAccessSpace('guest', 'storefront'), true);
  assert.equal(canAccessSpace('guest', 'backoffice'), false);
  assert.equal(canAccessSpace('cashier', 'pos'), true);
  assert.equal(canAccessSpace('cashier', 'storefront'), false);
  assert.equal(canAccessSpace('courier', 'courier'), true);
  assert.equal(canAccessSpace('courier', 'pos'), false);
  assert.equal(canAccessSpace('admin', 'backoffice'), true);
  assert.equal(canAccessSpace('admin', 'storefront'), true);
  assert.equal(canAccessSpace('admin', 'pos'), false);
  assert.equal(canAccessSpace('manager', 'backoffice'), true);
  assert.equal(canAccessSpace('manager', 'pos'), true);
  assert.equal(canAccessSpace('manager', 'storefront'), true);
  assert.equal(canAccessSpace('owner', 'backoffice'), true);
  assert.equal(canAccessSpace('owner', 'pos'), true);
  assert.equal(canAccessSpace('owner', 'storefront'), true);
  assert.equal(canAccessSpace('customer', 'backoffice'), false);
  assert.equal(canAccessSpace('customer', 'courier'), false);

  assert.equal(canAccessSpace('cashier', 'pos'), true);
  assert.equal(canAccessSpace('cashier', 'backoffice'), false);
  assert.equal(canAccessSpace('cashier', 'courier'), false);
  assert.equal(canAccessSpace('cashier', 'storefront'), false);

  assert.equal(canAccessSpace('courier', 'courier'), true);
  assert.equal(canAccessSpace('courier', 'pos'), false);
  assert.equal(canAccessSpace('courier', 'backoffice'), false);

  assert.equal(canAccessSpace('admin', 'backoffice'), true);
  assert.equal(canAccessSpace('admin', 'courier'), false);

  assert.equal(canAccessSpace('owner', 'backoffice'), true);
  assert.equal(canAccessSpace('owner', 'pos'), true);
  assert.equal(canAccessSpace('owner', 'courier'), false);
});

test('Product creation enforces unique SKU, PO reception increments warehouse stock once, and margin/CSV reports are exact', () => {
  const owner = TEST_MEMBERS.find((m) => m.role === 'owner')!;
  const cashier = TEST_MEMBERS.find((m) => m.role === 'cashier')!;
  const store = TEST_STORES[0];

  assert.throws(
    () =>
      createProductRecord({
        id: 'prod-dup',
        organizationId: 'org-selsebil',
        warehouseId: store.warehouseId,
        sku: TEST_PRODUCTS[0].sku,
        barcode: '6139999999999',
        name: 'Doublon test',
        category: 'Robinetterie',
        description: 'Test',
        unit: 'pièce',
        unitPriceMinor: 500_000,
        costPriceMinor: 300_000,
        isExactPhoto: false,
        allowOfflineSale: true,
        isPublic: true,
        existingProducts: TEST_PRODUCTS,
        actor: owner,
        nowIso: '2026-12-11T15:00:00Z',
      }),
    (err: unknown) => (err as { code?: string }).code === 'ERR_DUPLICATE_SKU',
  );

  const created = createProductRecord({
    id: 'prod-new-1',
    organizationId: 'org-selsebil',
    warehouseId: store.warehouseId,
    sku: 'VAN-ARR-020',
    barcode: '6130001000097',
    name: 'Vanne d’arrêt laiton 20/27',
    category: 'Raccords & Vannes',
    description: 'Vanne passage intégral PN25.',
    unit: 'pièce',
    unitPriceMinor: 195_000,
    costPriceMinor: 110_000,
    isExactPhoto: false,
    allowOfflineSale: true,
    isPublic: true,
    initialStock: 12,
    existingProducts: TEST_PRODUCTS,
    actor: owner,
    nowIso: '2026-12-11T15:05:00Z',
  });
  assert.equal(created.product.version, 1);
  assert.equal(created.initialMovement?.delta, 12);

  // Cashier cannot update product price
  assert.throws(
    () =>
      updateProductRecord({
        existing: created.product,
        patch: { unitPriceMinor: 210_000 },
        allProducts: [...TEST_PRODUCTS, created.product],
        actor: cashier,
        nowIso: '2026-12-11T15:10:00Z',
      }),
    (err: unknown) => (err as { code?: string }).code === 'ERR_FORBIDDEN',
  );

  // PO reception adds exact purchase_receipt movements and prevents double reception
  const po = TEST_PURCHASE_ORDERS[0];
  const poRes = receivePurchaseOrder({
    po,
    actor: owner,
    isOnline: true,
    deviceId: 'bo-1',
    nowIso: '2026-12-11T15:15:00Z',
  });
  assert.equal(poRes.updatedPo.status, 'received');
  assert.equal(poRes.movements.length, po.lines.length);
  assert.equal(poRes.movements[0].reason, 'purchase_receipt');

  assert.throws(
    () =>
      receivePurchaseOrder({
        po: poRes.updatedPo,
        actor: owner,
        isOnline: true,
        deviceId: 'bo-1',
        nowIso: '2026-12-11T15:20:00Z',
      }),
    (err: unknown) => (err as { code?: string }).code === 'ERR_PO_ALREADY_RECEIVED',
  );

  // Sales margin report (minor units)
  const report = computeSalesMarginReport(TEST_SALES, TEST_PRODUCTS);
  assert.equal(report.ticketCount, 1);
  assert.equal(report.revenueTtcMinor, 1_730_000);
  assert.equal(report.cogsMinor, 820_000 + 310_000);
  assert.equal(report.grossMarginMinor, report.revenueHtMinor - report.cogsMinor);

  // CSV export includes UTF-8 BOM & quotes fields containing commas
  const csv = generateCsvContent(['Ticket', 'Note'], [['TK-1', 'Raccord 1/2, laiton']]);
  assert.equal(csv.startsWith('\uFEFFTicket,Note\r\nTK-1,"Raccord 1/2, laiton"'), true);
});

test('Session Z-report computes expected drawer cash, payment breakdown, VAT 19%, and variance, and backup validator rejects malformed payloads', () => {
  const closedSession: RegisterSession = {
    ...openSession,
    id: TEST_SALES[0].sessionId,
    status: 'closed',
    closingCashMinor: openSession.openingCashMinor + TEST_SALES[0].totalMinor - 5_000,
    closedAt: '2026-12-11T19:00:00Z',
  };

  const zReport = computeSessionZReport(closedSession, TEST_SALES);
  assert.equal(zReport.ticketCount, 1);
  assert.equal(zReport.cashSalesMinor, TEST_SALES[0].totalMinor);
  assert.equal(zReport.expectedCashMinor, openSession.openingCashMinor + TEST_SALES[0].totalMinor);
  assert.equal(zReport.varianceMinor, -5_000);
  assert.equal(zReport.netHtMinor + zReport.vatMinor, zReport.grossTtcMinor);

  assert.equal(validateWorkspaceBackup(null).ok, false);
  assert.equal(validateWorkspaceBackup({ schemaVersion: 99 }).ok, false);
  assert.equal(
    validateWorkspaceBackup({
      schemaVersion: 1,
      exportedAt: '2026-12-11T19:00:00Z',
      products: TEST_PRODUCTS,
      stockMovements: TEST_STOCK_MOVEMENTS,
      sales: TEST_SALES,
    }).ok,
    true,
  );
});

test('brand assets resolve consistently for root, GitHub Pages and relative deployments', () => {
  assert.equal(resolveAssetUrl('/brand-logo.png', '/POS/'), '/POS/brand-logo.png');
  assert.equal(resolveAssetUrl('brand-logo.png', '/POS/'), '/POS/brand-logo.png');
  assert.equal(resolveAssetUrl('/POS/brand-logo.png', '/POS/'), '/POS/brand-logo.png');
  assert.equal(resolveAssetUrl('POS/brand-logo.png', '/POS/'), '/POS/brand-logo.png');
  assert.equal(resolveAssetUrl('./POS/brand-logo.png', '/POS/'), '/POS/brand-logo.png');
  assert.equal(resolveAssetUrl('/brand-logo.png', './'), './brand-logo.png');
  assert.equal(resolveAssetUrl('https://cdn.example.test/logo.png', '/POS/'), 'https://cdn.example.test/logo.png');
  assert.equal(resolveAssetUrl('blob:https://app.example.test/logo', '/POS/'), 'blob:https://app.example.test/logo');
  assert.equal(resolveBrandLogoUrl(undefined, '/POS/'), '/POS/brand-logo.png');
  assert.equal(resolveBrandLogoUrl('/shop-logo.png', '/POS/'), '/POS/shop-logo.png');
  assert.equal(resolveBrandLogoUrl(undefined, '/POS/', 'brand-icon.png'), '/POS/brand-icon.png');
});

test('only Brico Yaïci is forced to the FORSLOG founder mark', () => {
  assert.equal(isFounderBrandedShopName('Brico Yaïci'), true);
  assert.equal(isFounderBrandedShopName('BRICO YAICI'), true);
  assert.equal(isFounderBrandedShopName('  Brico   Yaïci  '), true);
  assert.equal(isFounderBrandedShopName('Brico Yaïci Pro'), false);
  assert.equal(isFounderBrandedShopName('Other Store'), false);
  assert.equal(isFounderBrandedShopName(null), false);
});

test('Shop configuration panel enforces store.manage RBAC and blocks unsafe logo URLs', () => {
  const admin = TEST_MEMBERS.find((m) => m.role === 'admin')!;
  const cashier = TEST_MEMBERS.find((m) => m.role === 'cashier')!;

  assert.throws(
    () =>
      sanitizeShopConfig(
        { shopName: 'Nouvelle Boutique' },
        TEST_SHOP_CONFIG,
        cashier,
        '2026-12-11T19:05:00Z',
      ),
    (err: unknown) => (err as { code?: string }).code === 'ERR_FORBIDDEN',
  );

  assert.throws(
    () =>
      sanitizeShopConfig(
        { logoUrl: 'javascript:alert(1)' },
        TEST_SHOP_CONFIG,
        admin,
        '2026-12-11T19:06:00Z',
      ),
    (err: unknown) => (err as { code?: string }).code === 'ERR_INVALID_LOGO_URL',
  );

  assert.throws(
    () =>
      sanitizeShopConfig(
        { logoUrl: 'data:image/png;base64,iVBORw0KGgo=' },
        TEST_SHOP_CONFIG,
        admin,
        '2026-12-11T19:07:00Z',
      ),
    (err: unknown) => (err as { code?: string }).code === 'ERR_INVALID_LOGO_URL',
  );

  const updated = sanitizeShopConfig(
    {
      shopName: 'Quincaillerie El Bahia',
      headerTitle: 'Bienvenue chez El Bahia',
      headerSubtitle: 'Matériaux et équipements',
      logoUrl: 'https://cdn.example.invalid/logo.png',
      showLogoOnReceipt: true,
    },
    TEST_SHOP_CONFIG,
    admin,
    '2026-12-11T19:08:00Z',
  );
  assert.equal(updated.shopName, 'Quincaillerie El Bahia');
  assert.equal(updated.headerTitle, 'Bienvenue chez El Bahia');
  assert.equal(updated.headerSubtitle, 'Matériaux et équipements');
  assert.equal(updated.showLogoOnReceipt, true);
});

test('Delivery zone management, team RBAC/last-owner guard, and customer address book enforce domain invariants', () => {
  const owner = TEST_MEMBERS.find((m) => m.role === 'owner')!;
  const admin = TEST_MEMBERS.find((m) => m.role === 'admin')!;
  const cashier = TEST_MEMBERS.find((m) => m.role === 'cashier')!;
  const store = TEST_STORES[0];

  // Cashier cannot manage delivery zones
  assert.throws(
    () =>
      upsertDeliveryZone({
        organizationId: store.organizationId,
        storeId: store.id,
        wilaya: 'Oran',
        commune: 'Bir El Djir',
        feeMinor: 60_000,
        freeThresholdMinor: 1_800_000,
        minOrderMinor: 200_000,
        estimatedDelayLabel: '24–48 h',
        isActive: true,
        existingZones: TEST_ZONES,
        actor: cashier,
        nowIso: '2026-12-11T19:10:00Z',
      }),
    (err: unknown) => (err as { code?: string }).code === 'ERR_FORBIDDEN',
  );

  // Admin creates a new wilaya zone cleanly
  const zoneRes = upsertDeliveryZone({
    organizationId: store.organizationId,
    storeId: store.id,
    wilaya: 'Oran',
    commune: 'Bir El Djir',
    feeMinor: 60_000,
    freeThresholdMinor: 1_800_000,
    minOrderMinor: 200_000,
    estimatedDelayLabel: '24–48 h',
    isActive: true,
    existingZones: TEST_ZONES,
    actor: admin,
    nowIso: '2026-12-11T19:11:00Z',
  });
  assert.equal(zoneRes.zones.length, TEST_ZONES.length + 1);
  assert.equal(calculateDeliveryFee(zoneRes.zones, store.id, 'Oran', 300_000, 'home_delivery').feeMinor, 60_000);

  // Admin cannot promote/create an Owner or disable the last Owner
  assert.throws(
    () =>
      upsertOrganizationMember({
        organizationId: store.organizationId,
        displayName: 'Test Owner',
        email: 'newowner@selsebil.dz',
        role: 'owner',
        storeIds: [store.id],
        maxDiscountBps: 5000,
        maxRefundMinor: 5_000_000,
        isActive: true,
        existingMembers: TEST_MEMBERS,
        actor: admin,
        nowIso: '2026-12-11T19:12:00Z',
      }),
    (err: unknown) => (err as { code?: string }).code === 'ERR_FORBIDDEN',
  );

  assert.throws(
    () =>
      upsertOrganizationMember({
        memberId: owner.id,
        organizationId: store.organizationId,
        displayName: owner.displayName,
        email: owner.email,
        role: 'owner',
        storeIds: owner.storeIds,
        maxDiscountBps: owner.maxDiscountBps,
        maxRefundMinor: owner.maxRefundMinor,
        isActive: false,
        existingMembers: TEST_MEMBERS,
        actor: owner,
        nowIso: '2026-12-11T19:13:00Z',
      }),
    (err: unknown) => (err as { code?: string }).code === 'ERR_LAST_OWNER',
  );

  // Admin updates cashier discount cap
  const memRes = upsertOrganizationMember({
    memberId: cashier.id,
    organizationId: store.organizationId,
    displayName: cashier.displayName,
    email: cashier.email,
    role: 'cashier',
    storeIds: cashier.storeIds,
    maxDiscountBps: 800,
    maxRefundMinor: 150_000,
    isActive: true,
    existingMembers: TEST_MEMBERS,
    actor: admin,
    nowIso: '2026-12-11T19:14:00Z',
  });
  assert.equal(memRes.member.maxDiscountBps, 800);

  // Customer address book CRUD
  const addrs = addCustomerAddress([], {
    label: 'Chantier Kouba',
    wilaya: 'Alger',
    commune: 'Kouba',
    addressLine: 'Lot 12 Jolie Vue',
  });
  assert.equal(addrs.length, 1);
  assert.equal(removeCustomerAddress(addrs, addrs[0].id).length, 0);
});

test('Scanner resolves plain barcodes, SKUs, QR JSON and URL payloads without guessing ambiguous codes', () => {
  const product = TEST_PRODUCTS[0];
  assert.equal(resolveProductFromScan(TEST_PRODUCTS, product.barcode), product);
  assert.equal(resolveProductFromScan(TEST_PRODUCTS, product.sku.toLowerCase()), product);
  assert.equal(resolveProductFromScan(TEST_PRODUCTS, JSON.stringify({ productId: product.id })), product);
  assert.equal(resolveProductFromScan(TEST_PRODUCTS, `https://pos.example/item?sku=${encodeURIComponent(product.sku)}`), product);
  assert.equal(resolveProductFromScan(TEST_PRODUCTS, 'UNKNOWN-CODE-000'), null);

  const duplicate = { ...TEST_PRODUCTS[1], id: 'duplicate-product', barcode: product.barcode };
  assert.equal(resolveProductFromScan([...TEST_PRODUCTS, duplicate], product.barcode), null);
  assert.equal(resolveProductFromScan(TEST_PRODUCTS, `  ${product.barcode}  `), product);
  assert.equal(resolveProductFromScan(TEST_PRODUCTS, `https://pos.example/item?product_id=${encodeURIComponent(product.id)}`), product);
});

test('Multi-rate inclusive VAT breakdown prorates discounts deterministically and handles 0% and decimal quantities', () => {
  const res = computeInclusiveVatBreakdown(
    [
      { id: 'b-9', unitPriceMinor: 10_900, quantity: 1, taxBps: 900 },
      { id: 'a-19', unitPriceMinor: 11_900, quantity: 1.5, taxBps: 1900 },
      { id: 'c-0', unitPriceMinor: 5_000, quantity: 2, taxBps: 0 },
    ],
    2_500,
  );
  // Gross: 17850 + 10900 + 10000 = 38750, total = 36250
  assert.equal(res.subtotalMinor, 38_750);
  assert.equal(res.appliedDiscountMinor, 2_500);
  assert.equal(res.totalMinor, 36_250);
  assert.ok(res.taxMinor > 0 && res.taxMinor < res.totalMinor);

  const zeroCart = computeInclusiveVatBreakdown([], 500);
  assert.deepEqual(zeroCart, { subtotalMinor: 0, appliedDiscountMinor: 0, totalMinor: 0, taxMinor: 0 });

  const fullDiscount = computeInclusiveVatBreakdown(
    [{ id: 'p1', unitPriceMinor: 11_900, quantity: 1, taxBps: 1900 }],
    99_999,
  );
  assert.deepEqual(fullDiscount, { subtotalMinor: 11_900, appliedDiscountMinor: 11_900, totalMinor: 0, taxMinor: 0 });
});

test('HID rapid scan deduplication blocks sub-120ms hardware bounce while allowing deliberate repeat scans', () => {
  const first = { code: '6130001000011', atMs: 1000 };
  assert.equal(shouldIgnoreDuplicateScanBurst(first, '6130001000011', 1050), true);
  assert.equal(shouldIgnoreDuplicateScanBurst(first, ' 6130001000011 ', 1119), true);
  assert.equal(shouldIgnoreDuplicateScanBurst(first, '6130001000011', 1120), false);
  assert.equal(shouldIgnoreDuplicateScanBurst(first, '6130001000028', 1010), false);
  assert.equal(shouldIgnoreDuplicateScanBurst(null, '6130001000011', 1000), false);
});

test('Storefront product stats separate available stock, in-progress orders, and purchased quantities without counting cancelled orders', () => {
  const store = TEST_STORES[0];
  const baseOrder = TEST_WEB_ORDERS[0];
  const activeOrder: WebOrder = {
    ...baseOrder,
    id: 'ord-active-1',
    orderStatus: 'accepted',
    deliveryStatus: 'assigned',
    lines: [
      {
        id: 'wl-act-1',
        productId: TEST_PRODUCTS[0].id,
        snapshotName: TEST_PRODUCTS[0].name,
        snapshotSku: TEST_PRODUCTS[0].sku,
        quantity: 3,
        unitPriceMinor: TEST_PRODUCTS[0].unitPriceMinor,
        lineTotalMinor: TEST_PRODUCTS[0].unitPriceMinor * 3,
      },
    ],
  };
  const deliveredOrder: WebOrder = {
    ...baseOrder,
    id: 'ord-delivered-1',
    orderStatus: 'completed',
    deliveryStatus: 'delivered',
    lines: [
      {
        id: 'wl-del-1',
        productId: TEST_PRODUCTS[0].id,
        snapshotName: TEST_PRODUCTS[0].name,
        snapshotSku: TEST_PRODUCTS[0].sku,
        quantity: 4,
        unitPriceMinor: TEST_PRODUCTS[0].unitPriceMinor,
        lineTotalMinor: TEST_PRODUCTS[0].unitPriceMinor * 4,
      },
    ],
  };
  const cancelledOrder: WebOrder = {
    ...baseOrder,
    id: 'ord-cancelled-1',
    orderStatus: 'cancelled',
    deliveryStatus: 'not_scheduled',
    lines: [
      {
        id: 'wl-can-1',
        productId: TEST_PRODUCTS[0].id,
        snapshotName: TEST_PRODUCTS[0].name,
        snapshotSku: TEST_PRODUCTS[0].sku,
        quantity: 99,
        unitPriceMinor: TEST_PRODUCTS[0].unitPriceMinor,
        lineTotalMinor: TEST_PRODUCTS[0].unitPriceMinor * 99,
      },
    ],
  };

  const stats = computeStorefrontProductStats(
    TEST_PRODUCTS,
    TEST_STOCK_MOVEMENTS,
    store.warehouseId,
    TEST_SALES,
    [activeOrder, deliveredOrder, cancelledOrder],
  );

  const p0 = stats[TEST_PRODUCTS[0].id];
  const expectedStock = computeStockBalance(TEST_STOCK_MOVEMENTS, store.warehouseId, TEST_PRODUCTS[0].id);
  const posUnitsForP0 = TEST_SALES.reduce(
    (sum, sale) => sum + sale.lines.filter((l) => l.productId === TEST_PRODUCTS[0].id).reduce((s, l) => s + l.quantity, 0),
    0,
  );
  assert.equal(p0.availableStock, Math.max(0, expectedStock));
  assert.equal(p0.activeOrderUnits, 3);
  assert.equal(p0.activeOrderCount, 1);
  assert.equal(p0.purchasedUnits, posUnitsForP0 + 4);
});

test('Dashboard analytics computes order frequency, realized profit, and restock recommendations for high-demand high-profit products', () => {
  const store = TEST_STORES[0];
  const hotProduct = { ...TEST_PRODUCTS[0], id: 'prod-hot', sku: 'HOT-001', name: 'Mitigeur Haute Marge', unitPriceMinor: 1_190_000, costPriceMinor: 500_000, taxBps: 1900 };
  const sparseMovements = [
    {
      id: 'mov-hot-init',
      organizationId: store.organizationId,
      warehouseId: store.warehouseId,
      productId: hotProduct.id,
      delta: 2,
      reason: 'purchase_receipt' as const,
      referenceType: 'manual' as const,
      referenceId: 'init',
      actorUid: 'uid-1',
      idempotencyKey: 'init-hot',
      createdAt: '2026-12-10T10:00:00Z',
    },
  ];
  const hotSales = [
    {
      ...TEST_SALES[0],
      id: 'sale-hot-1',
      discountMinor: 0,
      lines: [
        {
          id: 'sl-hot-1',
          productId: hotProduct.id,
          snapshotSku: hotProduct.sku,
          snapshotName: hotProduct.name,
          quantity: 4,
          unitPriceMinor: hotProduct.unitPriceMinor,
          lineTotalMinor: 4 * 1_190_000,
        },
      ],
    },
  ];
  const hotOrder: WebOrder = {
    ...TEST_WEB_ORDERS[0],
    id: 'ord-hot-1',
    orderStatus: 'preparing',
    deliveryStatus: 'not_scheduled',
    lines: [
      {
        id: 'wl-hot-1',
        productId: hotProduct.id,
        snapshotName: hotProduct.name,
        snapshotSku: hotProduct.sku,
        quantity: 3,
        unitPriceMinor: hotProduct.unitPriceMinor,
        lineTotalMinor: 3 * hotProduct.unitPriceMinor,
      },
    ],
  };
  const deliveredOrder: WebOrder = {
    ...TEST_WEB_ORDERS[0],
    id: 'ord-hot-delivered-1',
    orderStatus: 'completed',
    deliveryStatus: 'delivered',
    lines: [
      {
        id: 'wl-hot-delivered-1',
        productId: hotProduct.id,
        snapshotName: hotProduct.name,
        snapshotSku: hotProduct.sku,
        quantity: 2,
        unitPriceMinor: hotProduct.unitPriceMinor,
        lineTotalMinor: 2 * hotProduct.unitPriceMinor,
      },
    ],
  };

  const noCostProduct = { ...TEST_PRODUCTS[1], id: 'prod-no-cost', sku: 'NO-COST-001', name: 'Article sans coût', unitPriceMinor: 100_000, costPriceMinor: 0 };
  hotSales[0].lines.push({
    id: 'sl-no-cost',
    productId: noCostProduct.id,
    snapshotSku: noCostProduct.sku,
    snapshotName: noCostProduct.name,
    quantity: 2,
    unitPriceMinor: noCostProduct.unitPriceMinor,
    lineTotalMinor: 200_000,
  });

  const analytics = computeProductDemandProfitAnalytics(
    [hotProduct, noCostProduct],
    sparseMovements,
    store.warehouseId,
    hotSales,
    [hotOrder, deliveredOrder],
  );

  const row = analytics.rows.find((r) => r.productId === hotProduct.id)!;
  assert.equal(row.totalOrderFrequency, 3);
  assert.equal(row.unitsPurchased, 6);
  assert.equal(row.activeOrderUnits, 3);
  assert.equal(row.revenueHtMinor, 6_000_000);
  assert.equal(row.cogsMinor, 3_000_000);
  assert.equal(row.profitMinor, 3_000_000);
  assert.equal(row.marginPercent, 50);

  const noCostRow = analytics.rows.find((r) => r.productId === noCostProduct.id)!;
  assert.equal(noCostRow.costDataComplete, false);
  assert.equal(noCostRow.profitMinor, 0);
  assert.equal(analytics.costMissingProducts, 1);
  assert.equal(analytics.recommendations.some((r) => r.productId === noCostProduct.id), false);

  assert.equal(analytics.recommendations.length >= 1, true);
  const topRec = analytics.recommendations[0];
  assert.equal(topRec.productId, hotProduct.id);
  assert.equal(topRec.kind, 'increase_stock');
  assert.equal(topRec.priority, 'urgent');
  assert.ok(topRec.recommendedIncreaseUnits > 0);
});

test('parseValidSupabaseUrl rejects malformed or placeholder URLs and normalizes valid HTTP/HTTPS endpoints', () => {
  assert.equal(parseValidSupabaseUrl(undefined), '');
  assert.equal(parseValidSupabaseUrl('   '), '');
  assert.equal(parseValidSupabaseUrl('https://'), '');
  assert.equal(parseValidSupabaseUrl('https://<project>.supabase.co'), '');
  assert.equal(parseValidSupabaseUrl('https://...supabase.co'), '');
  assert.equal(parseValidSupabaseUrl('not-a-url'), '');
  assert.equal(parseValidSupabaseUrl('"https://mevzxtxsctuxmogywwyw.supabase.co/"'), 'https://mevzxtxsctuxmogywwyw.supabase.co');
  assert.equal(parseValidSupabaseUrl('https://mevzxtxsctuxmogywwyw.supabase.co'), 'https://mevzxtxsctuxmogywwyw.supabase.co');
});


test('signage permissions separate manager visibility from administration', () => {
  const owner = TEST_MEMBERS.find((member) => member.role === 'owner')!;
  const admin = TEST_MEMBERS.find((member) => member.role === 'admin')!;
  const manager = TEST_MEMBERS.find((member) => member.role === 'manager')!;
  const cashier = TEST_MEMBERS.find((member) => member.role === 'cashier')!;
  const courier = TEST_MEMBERS.find((member) => member.role === 'courier')!;

  for (const member of [owner, admin]) {
    assert.equal(hasPermission(member, 'signage.view'), true);
    assert.equal(hasPermission(member, 'signage.manage'), true);
  }
  assert.equal(hasPermission(manager, 'signage.view'), true);
  assert.equal(hasPermission(manager, 'signage.manage'), false);
  for (const member of [cashier, courier]) {
    assert.equal(hasPermission(member, 'signage.view'), false);
    assert.equal(hasPermission(member, 'signage.manage'), false);
  }
});

test('storefront access follows the role space matrix', () => {
  for (const role of ['owner', 'admin', 'manager', 'customer', 'guest'] as const) {
    assert.equal(canAccessSpace(role, 'storefront'), true, `${role} should access storefront`);
  }
  assert.equal(canAccessSpace('cashier', 'storefront'), false, 'cashier must remain in POS');
  assert.equal(canAccessSpace('courier', 'storefront'), false, 'courier must remain in delivery');
});

test('storefront access does not grant establishment operations to restricted roles', () => {
  assert.equal(canAccessSpace('cashier', 'backoffice'), false);
  assert.equal(canAccessSpace('courier', 'pos'), false);
  assert.equal(canAccessSpace('customer', 'backoffice'), false);
  assert.equal(canAccessSpace('guest', 'pos'), false);
});

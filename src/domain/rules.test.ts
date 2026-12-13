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
  placeWebOrder,
  processReturnStep,
  reconcileCourierCash,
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
  TEST_ZONES,
} from '../../tests/fixtures/domain';
import {
  computeSalesMarginReport,
  computeSessionZReport,
  createProductRecord,
  generateCsvContent,
  receivePurchaseOrder,
  updateProductRecord,
  validateWorkspaceBackup,
} from './reports';
import type { RegisterSession } from './types';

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

  const assignedOrder = {
    ...placed.order,
    orderStatus: 'ready_for_dispatch' as const,
    deliveryStatus: 'out_for_delivery' as const,
    assignedCourierUid: courier.authUserId,
    assignedCourierName: courier.displayName,
  };

  const cod = recordCodCollection({
    order: assignedOrder,
    courier,
    amountMinor: assignedOrder.totalMinor,
    recipientName: 'Amine Khelifi',
    otpInput: assignedOrder.deliveryOtp,
    deviceId: 'android-courier-1',
    idempotencyKey: 'idem-cod-1',
    existingCollections: [],
    isOnline: false,
    nowIso: '2026-12-11T14:00:00Z',
  });

  assert.equal(cod.updatedOrder.paymentStatus, 'collected');
  assert.equal(cod.updatedOrder.deliveryStatus, 'delivered');
  assert.equal(cod.outboxEvent.status, 'pending');

  const onlineCod = recordCodCollection({
    order: assignedOrder,
    courier,
    amountMinor: assignedOrder.totalMinor,
    recipientName: 'Amine Khelifi',
    otpInput: assignedOrder.deliveryOtp,
    deviceId: 'android-courier-1',
    idempotencyKey: 'idem-cod-online',
    existingCollections: [],
    isOnline: true,
    nowIso: '2026-12-11T14:00:30Z',
  });
  assert.equal(onlineCod.outboxEvent.status, 'pending');
  assert.equal(onlineCod.updatedOrder.syncState, 'pending_server');

  // Replaying same idempotency key with DIFFERENT amount throws conflict
  assert.throws(
    () =>
      recordCodCollection({
        order: assignedOrder,
        courier,
        amountMinor: assignedOrder.totalMinor - 10_000,
        recipientName: 'Amine Khelifi',
        deviceId: 'android-courier-1',
        idempotencyKey: 'idem-cod-1',
        existingCollections: [cod.collection],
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
        collections: [cod.collection],
        handedOverMinor: cod.collection.amountMinor - 10_000,
        verifiedBy: manager,
        nowIso: '2026-12-11T18:00:00Z',
      }),
    (err: unknown) => (err as { code?: string }).code === 'ERR_VARIANCE_JUSTIFICATION_REQUIRED',
  );

  const pendingEvents = [placed.outboxEvent, cod.outboxEvent];
  const flushed = flushOutboxBatch(pendingEvents, true);
  assert.deepEqual(flushed, pendingEvents);
  assert.equal(flushed.every((e) => e.status !== 'acked'), true);
});

test('Role space isolation dedicates each interface strictly to its target role', () => {
  assert.equal(canAccessSpace('customer', 'storefront'), true);
  assert.equal(canAccessSpace('customer', 'client'), true);
  assert.equal(canAccessSpace('customer', 'pos'), false);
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

  const updated = sanitizeShopConfig(
    {
      shopName: 'Quincaillerie El Bahia',
      logoUrl: 'data:image/png;base64,iVBORw0KGgo=',
      showLogoOnReceipt: true,
    },
    TEST_SHOP_CONFIG,
    admin,
    '2026-12-11T19:07:00Z',
  );
  assert.equal(updated.shopName, 'Quincaillerie El Bahia');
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

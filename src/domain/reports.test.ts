import test from 'node:test';
import assert from 'node:assert/strict';
import { computeProductDemandProfitAnalytics, computeSalesMarginReport } from './reports.ts';
import type { Product, Sale } from './types.ts';

function makeSale(productId: string, totalMinor = 11_900, taxMinor = 1_900): Sale {
  return {
    id: 'sale-1',
    organizationId: 'org-1',
    storeId: 'store-1',
    sessionId: 'session-1',
    receiptNumber: 'T-001',
    lines: [{
      productId,
      quantity: 1,
      unitPriceMinor: totalMinor,
      lineTotalMinor: totalMinor,
      taxBps: 1900,
      taxMinor,
    }],
    subtotalMinor: totalMinor,
    discountMinor: 0,
    taxMinor,
    totalMinor,
    paymentMethod: 'cash',
    createdAt: '2026-12-13T10:00:00.000Z',
    status: 'completed',
  } as unknown as Sale;
}

test('sales margin report does not invent purchase costs when the cost is missing', () => {
  const product = { id: 'product-1', costPriceMinor: 0 } as Product;
  const report = computeSalesMarginReport([makeSale(product.id)], [product]);

  assert.equal(report.revenueHtMinor, 10_000);
  assert.equal(report.cogsMinor, 0);
  assert.equal(report.costDataComplete, false);
  assert.equal(report.costMissingProducts, 1);
  assert.equal(report.grossMarginMinor, 0);
  assert.equal(report.marginPercent, 0);
});

test('sales margin report calculates margin only from a real purchase cost', () => {
  const product = { id: 'product-1', costPriceMinor: 4_000 } as Product;
  const report = computeSalesMarginReport([makeSale(product.id)], [product]);

  assert.equal(report.costDataComplete, true);
  assert.equal(report.costMissingProducts, 0);
  assert.equal(report.cogsMinor, 4_000);
  assert.equal(report.grossMarginMinor, 6_000);
  assert.equal(report.marginPercent, 60);
});

test('sales margin report flags a product missing from the loaded cost catalogue', () => {
  const report = computeSalesMarginReport([makeSale('missing-product')], []);

  assert.equal(report.costDataComplete, false);
  assert.equal(report.costMissingProducts, 1);
  assert.equal(report.grossMarginMinor, 0);
});

test('dashboard product analytics separates available stock, active orders and delivered purchases', () => {
  const product = {
    id: 'product-1',
    organizationId: 'org-1',
    sku: 'SKU-1',
    name: 'Tube multicouche',
    category: 'Plomberie',
    unit: 'pièce',
    unitPriceMinor: 1_190,
    costPriceMinor: 400,
    taxBps: 1900,
  } as Product;
  const stockMovements = [
    {
      id: 'movement-in',
      organizationId: 'org-1',
      warehouseId: 'warehouse-1',
      productId: product.id,
      delta: 12,
      reason: 'purchase_receipt',
      referenceType: 'manual',
      referenceId: 'purchase-1',
      actorUid: 'user-1',
      idempotencyKey: 'stock-in',
      createdAt: '2026-12-13T09:00:00.000Z',
    },
    {
      id: 'movement-reserved',
      organizationId: 'org-1',
      warehouseId: 'warehouse-1',
      productId: product.id,
      delta: -3,
      reason: 'sale',
      referenceType: 'sale',
      referenceId: 'sale-1',
      actorUid: 'user-1',
      idempotencyKey: 'stock-out',
      createdAt: '2026-12-13T09:30:00.000Z',
    },
  ] as unknown as import('./types.ts').StockMovement[];
  const sale = {
    ...makeSale(product.id, 3_570, 570),
    lines: [{
      productId: product.id,
      quantity: 3,
      unitPriceMinor: 1_190,
      lineTotalMinor: 3_570,
    }],
  } as unknown as Sale;
  const activeOrder = {
    orderStatus: 'accepted',
    deliveryStatus: 'assigned',
    lines: [{ productId: product.id, quantity: 4, lineTotalMinor: 4_760 }],
  } as unknown as import('./types.ts').WebOrder;
  const deliveredOrder = {
    orderStatus: 'completed',
    deliveryStatus: 'delivered',
    lines: [{ productId: product.id, quantity: 2, lineTotalMinor: 2_380 }],
  } as unknown as import('./types.ts').WebOrder;
  const cancelledOrder = {
    orderStatus: 'cancelled',
    deliveryStatus: 'cancelled',
    lines: [{ productId: product.id, quantity: 100, lineTotalMinor: 119_000 }],
  } as unknown as import('./types.ts').WebOrder;

  const analytics = computeProductDemandProfitAnalytics(
    [product],
    stockMovements,
    'warehouse-1',
    [sale],
    [activeOrder, deliveredOrder, cancelledOrder],
  );
  const row = analytics.rows[0];

  assert.equal(row.availableStock, 9);
  assert.equal(row.activeOrderUnits, 4);
  assert.equal(row.unitsPurchased, 5);
  assert.equal(row.posOrderFrequency, 1);
  assert.equal(row.webOrderFrequency, 2);
  assert.equal(row.totalOrderFrequency, 3);
  assert.equal(row.costDataComplete, true);
});

test('mixed payment split reconciles cash and card totals accurately in margin and Z reports', async () => {
  const { computeSessionZReport, resolveMixedPaymentSplit } = await import('./reports.ts');
  const product = { id: 'product-1', costPriceMinor: 4_000 } as Product;
  const reconciledMixed = {
    ...makeSale(product.id, 10_000, 1_597),
    id: 'sale-mixed-ok',
    paymentMethod: 'mixed' as const,
    cashAmountMinor: 3_500,
    cardAmountMinor: 6_500,
  };
  const legacyMixed = {
    ...makeSale(product.id, 5_000, 798),
    id: 'sale-mixed-legacy',
    paymentMethod: 'mixed' as const,
  };
  const invalidMixed = {
    ...makeSale(product.id, 4_000, 639),
    id: 'sale-mixed-bad',
    paymentMethod: 'mixed' as const,
    cashAmountMinor: 1_000,
    cardAmountMinor: 2_000,
  };

  assert.deepEqual(resolveMixedPaymentSplit(reconciledMixed), {
    reconciled: true,
    cashMinor: 3_500,
    cardMinor: 6_500,
  });
  assert.equal(resolveMixedPaymentSplit(legacyMixed).reconciled, false);
  assert.equal(resolveMixedPaymentSplit(invalidMixed).reconciled, false);

  const margin = computeSalesMarginReport([reconciledMixed, legacyMixed, invalidMixed], [product]);
  assert.equal(margin.byMethod.cashMinor, 3_500);
  assert.equal(margin.byMethod.cardMinor, 6_500);
  assert.equal(margin.byMethod.mixedMinor, 9_000);
  assert.equal(margin.unreconciledMixedCount, 2);

  const z = computeSessionZReport(
    {
      id: 'session-1',
      registerId: 'reg-1',
      openedByName: 'Ali',
      openedAt: '2026-12-19T08:00:00.000Z',
      status: 'open',
      openingCashMinor: 10_000,
    },
    [reconciledMixed, legacyMixed],
  );
  assert.equal(z.cashSalesMinor, 3_500);
  assert.equal(z.cardSalesMinor, 6_500);
  assert.equal(z.mixedCashPartMinor, 3_500);
  assert.equal(z.mixedCardPartMinor, 6_500);
  assert.equal(z.mixedSalesMinor, 5_000);
  assert.equal(z.mixedCount, 2);
  assert.equal(z.unreconciledMixedCount, 1);
  assert.equal(z.expectedCashMinor, 13_500);
  assert.equal(z.cashSalesMinor + z.cardSalesMinor + z.mixedSalesMinor, z.grossTtcMinor);
});


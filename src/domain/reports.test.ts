import test from 'node:test';
import assert from 'node:assert/strict';
import { computeSalesMarginReport } from './reports.ts';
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

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_CART_QUANTITY,
  addQuantityToCart,
  clampPositiveCartQuantity,
  computeExclusiveLineTaxMinor,
  computeStorefrontCartPricing,
  formatTaxRatePercent,
  parseBulkQuantityInput,
  setCartLineQuantity,
} from './cart';

test('Bulk quantity helpers parse hundreds cleanly and reject invalid or non-positive quantities', () => {
  assert.equal(parseBulkQuantityInput('250'), 250);
  assert.equal(parseBulkQuantityInput(' 1000 '), 1000);
  assert.equal(parseBulkQuantityInput('0'), null);
  assert.equal(parseBulkQuantityInput('-5'), null);
  assert.equal(parseBulkQuantityInput('12.5'), null);
  assert.equal(parseBulkQuantityInput('abc'), null);
  assert.equal(parseBulkQuantityInput(''), null);

  assert.equal(clampPositiveCartQuantity(500_000), MAX_CART_QUANTITY);
  assert.equal(clampPositiveCartQuantity(Number.NaN), 0);
  assert.equal(clampPositiveCartQuantity(-10), 0);
});

test('addQuantityToCart and setCartLineQuantity support bulk additions and direct quantity updates', () => {
  let cart = addQuantityToCart([], 'prod-brick', 300);
  assert.deepEqual(cart, [{ productId: 'prod-brick', quantity: 300 }]);

  // Adding another 250 accumulates instead of clicking +1 250 times
  cart = addQuantityToCart(cart, 'prod-brick', 250);
  assert.deepEqual(cart, [{ productId: 'prod-brick', quantity: 550 }]);

  // Direct replacement supports hundreds and clamps to MAX_CART_QUANTITY
  cart = setCartLineQuantity(cart, 'prod-brick', 1200);
  assert.deepEqual(cart, [{ productId: 'prod-brick', quantity: 1200 }]);

  cart = setCartLineQuantity(cart, 'prod-brick', 250_000);
  assert.deepEqual(cart, [{ productId: 'prod-brick', quantity: MAX_CART_QUANTITY }]);

  // Zero or negative removes line
  cart = setCartLineQuantity(cart, 'prod-brick', 0);
  assert.deepEqual(cart, []);
});

test('Optional Facture checkbox controls whether VAT is added to order totals', () => {
  const items = [
    { productId: 'p1', unitPriceMinor: 100_000, quantity: 200, taxBps: 1900 }, // 20,000,000 minor HT, 19% VAT = 3,800,000
    { productId: 'p2', unitPriceMinor: 50_000, quantity: 100, taxBps: 900 },   // 5,000,000 minor HT, 9% VAT = 450,000
  ];
  const shippingMinor = 80_000;

  // Unchecked by default (sans facture): no VAT added
  const withoutInvoice = computeStorefrontCartPricing({
    items,
    shippingMinor,
    requiresInvoice: false,
  });
  assert.equal(withoutInvoice.totalUnits, 300);
  assert.equal(withoutInvoice.subtotalMinor, 25_000_000);
  assert.equal(withoutInvoice.taxMinor, 0);
  assert.equal(withoutInvoice.estimatedTaxMinor, 4_250_000);
  assert.equal(withoutInvoice.totalMinor, 25_080_000);
  assert.deepEqual(withoutInvoice.vatBreakdown, []);
  assert.equal(withoutInvoice.lines[0].unitPriceMinor, 100_000);
  assert.equal(withoutInvoice.lines[0].lineTaxMinor, 0);
  assert.equal(withoutInvoice.lines[0].lineTotalMinor, 20_000_000);

  // Checked (avec facture): adds VAT per item tax_bps and groups VAT breakdown cleanly
  const withInvoice = computeStorefrontCartPricing({
    items,
    shippingMinor,
    requiresInvoice: true,
  });
  assert.equal(withInvoice.totalUnits, 300);
  assert.equal(withInvoice.subtotalMinor, 25_000_000);
  assert.equal(withInvoice.taxMinor, 4_250_000);
  assert.equal(withInvoice.totalMinor, 29_330_000);
  assert.equal(withInvoice.vatBreakdown.length, 2);
  assert.deepEqual(withInvoice.vatBreakdown[0], {
    taxBps: 1900,
    rateLabel: '19%',
    baseMinor: 20_000_000,
    taxMinor: 3_800_000,
  });
  assert.deepEqual(withInvoice.vatBreakdown[1], {
    taxBps: 900,
    rateLabel: '9%',
    baseMinor: 5_000_000,
    taxMinor: 450_000,
  });
  assert.equal(withInvoice.lines[0].lineTaxMinor, 3_800_000);
  assert.equal(withInvoice.lines[0].lineTotalMinor, 23_800_000);
});

test('computeExclusiveLineTaxMinor and formatTaxRatePercent handle 0% and fractional rates cleanly', () => {
  assert.equal(computeExclusiveLineTaxMinor(100_000, 1900, false), 0);
  assert.equal(computeExclusiveLineTaxMinor(100_000, 0, true), 0);
  assert.equal(computeExclusiveLineTaxMinor(100_000, 1900, true), 19_000);
  assert.equal(formatTaxRatePercent(1900), '19%');
  assert.equal(formatTaxRatePercent(900), '9%');
  assert.equal(formatTaxRatePercent(0), '0%');
});

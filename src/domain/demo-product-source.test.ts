import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isAllowedDemoProductImage,
  isAllowedDemoProductSource,
} from '../../supabase/functions/_shared/demo-product-source.ts';

test('accepts the three explicitly configured catalogue source families', () => {
  assert.equal(isAllowedDemoProductSource('https://www.cad-dz.com/produits/plomberie/tube-multicouche/'), true);
  assert.equal(isAllowedDemoProductSource('https://energical.com/fr/produit/mitigeur-douche-confort/'), true);
  assert.equal(isAllowedDemoProductSource('https://www.mbb-dz.com/2026/07/product.html'), true);
});

test('MBB homepage references require a matching manufacturer sourceId', () => {
  assert.equal(isAllowedDemoProductSource('https://www.mbb-dz.com/#product-MK0221', 'MK0221'), true);
  assert.equal(isAllowedDemoProductSource('https://www.mbb-dz.com/#product-MK0221', 'MK0222'), false);
  assert.equal(isAllowedDemoProductSource('https://www.mbb-dz.com/#product-MK0221', null), false);
});

test('rejects insecure, lookalike and out-of-scope source URLs', () => {
  assert.equal(isAllowedDemoProductSource('http://www.cad-dz.com/produits/plomberie/test/'), false);
  assert.equal(isAllowedDemoProductSource('https://cad-dz.com.evil.example/produits/plomberie/test/'), false);
  assert.equal(isAllowedDemoProductSource('https://evil.example/produits/plomberie/test/'), false);
  assert.equal(isAllowedDemoProductSource('https://www.mbb-dz.com/#product-MK0221?redirect=evil', 'MK0221'), false);
});

test('allows only HTTPS image URLs on the configured source hosts', () => {
  assert.equal(isAllowedDemoProductImage(null), true);
  assert.equal(isAllowedDemoProductImage('https://www.cad-dz.com/images/product.jpg'), true);
  assert.equal(isAllowedDemoProductImage('https://energical.com/wp-content/product.jpg'), true);
  assert.equal(isAllowedDemoProductImage('http://www.mbb-dz.com/image.jpg'), false);
  assert.equal(isAllowedDemoProductImage('https://evil.example/image.jpg'), false);
});

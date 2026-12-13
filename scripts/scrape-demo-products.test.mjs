import test from 'node:test';
import assert from 'node:assert/strict';
import { parseProductPage, safeSourceUrl } from './scrape-demo-products.mjs';

test('only HTTPS URLs on the approved CAD domain are accepted', () => {
  assert.equal(safeSourceUrl('https://www.cad-dz.com/produits/plomberie/x')?.hostname, 'www.cad-dz.com');
  assert.equal(safeSourceUrl('http://www.cad-dz.com/produits/plomberie/x'), null);
  assert.equal(safeSourceUrl('https://evil.example/produits/plomberie/x'), null);
  assert.equal(safeSourceUrl('https://www.cad-dz.com.evil.example/produits/plomberie/x'), null);
  assert.equal(safeSourceUrl('https://user:pass@www.cad-dz.com/produits/plomberie/x'), null);
});

test('extracts product identity and provenance from JSON-LD without inventing data', () => {
  const html = '<script type="application/ld+json">' + JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: 'Tube multicouche CONFORT Ø16',
    description: 'PEX-b / aluminium / PEX-b PN10',
    sku: 'CONFORT-16',
    brand: { '@type': 'Brand', name: 'CONFORT' },
    image: 'https://www.cad-dz.com/wp-content/uploads/confort-16.jpg',
    gtin13: '1234567890123',
    offers: { '@type': 'Offer', price: '1250.00', priceCurrency: 'DZD' }
  }) + '</script>';
  const product = parseProductPage(html, 'https://www.cad-dz.com/produits/plomberie/confort-tube-multicouche/');
  assert.equal(product.name, 'Tube multicouche CONFORT Ø16');
  assert.equal(product.brand, 'CONFORT');
  assert.equal(product.manufacturerReference, 'CONFORT-16');
  assert.equal(product.barcode, '1234567890123');
  assert.equal(product.sourcePrice, 1250);
  assert.equal(product.sourceCurrency, 'DZD');
  assert.equal(product.isDemo, true);
  assert.equal(product.isPublic, false);
  assert.equal(product.initialStock, 0);
  assert.equal(product.reuseRights, 'unverified');
});

test('does not fabricate missing manufacturer reference, barcode, price or image', () => {
  const html = '<h1>Robinetterie de test</h1><meta name="description" content="Fiche publique">';
  const product = parseProductPage(html, 'https://www.cad-dz.com/produits/plomberie/robinet-test/');
  assert.equal(product.name, 'Robinetterie de test');
  assert.equal(product.manufacturerReference, null);
  assert.equal(product.barcode, null);
  assert.equal(product.sourcePrice, null);
  assert.equal(product.imageUrl, null);
});

test('rejects product pages outside the allow-listed source domain', () => {
  assert.throws(() => parseProductPage('<h1>Produit</h1>', 'https://example.com/product/1'), /source_url_not_allowed/);
});

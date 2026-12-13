import test from 'node:test';
import assert from 'node:assert/strict';
import { extractPaginationLinks, parseMbbCataloguePage, parseProductPage, safeSourceUrl } from './scrape-demo-products.mjs';

test('only HTTPS URLs on the three allow-listed Algerian catalogue domains are accepted', () => {
  assert.equal(safeSourceUrl('https://www.cad-dz.com/produits/plomberie/x')?.hostname, 'www.cad-dz.com');
  assert.equal(safeSourceUrl('https://energical.com/fr/produit/mitigeur-douche/')?.hostname, 'energical.com');
  assert.equal(safeSourceUrl('https://www.mbb-dz.com/2026/07/kit-douchette-de-douche-monaco-mbb.html')?.hostname, 'www.mbb-dz.com');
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


test('parses Energical WooCommerce product identity, reference and DZD price', () => {
  const html = '<script type="application/ld+json">' + JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: 'Mitigeur Douche Confort',
    description: 'Corps en laiton, manette en alliage de zinc, garantie 5 ans.',
    sku: 'WMC4C00C00',
    brand: { '@type': 'Brand', name: 'ENERGICAL' },
    image: 'https://energical.com/wp-content/uploads/mitigeur-confort.jpg',
    offers: { '@type': 'Offer', price: '9600', priceCurrency: 'DZD' }
  }) + '</script>';
  const product = parseProductPage(html, 'https://energical.com/fr/produit/mitigeur-douche-confort/');
  assert.equal(product.source, 'Energical');
  assert.equal(product.name, 'Mitigeur Douche Confort');
  assert.equal(product.brand, 'ENERGICAL');
  assert.equal(product.manufacturerReference, 'WMC4C00C00');
  assert.equal(product.sourcePrice, 9600);
  assert.equal(product.sourceCurrency, 'DZD');
});

test('parses MBB product metadata without fabricating missing fields', () => {
  const html = '<meta property="og:title" content="KIT DOUCHETTE DE DOUCHE PORTO MBB">' +
    '<meta property="og:description" content="Kit douchette de douche.">' +
    '<meta property="og:image" content="https://www.mbb-dz.com/images/porto.jpg">';
  const product = parseProductPage(html, 'https://www.mbb-dz.com/2026/07/kit-douchette-de-douche-monaco-mbb.html');
  assert.equal(product.source, 'MBB Algérie');
  assert.equal(product.name, 'KIT DOUCHETTE DE DOUCHE PORTO MBB');
  assert.equal(product.description, 'Kit douchette de douche.');
  assert.equal(product.imageUrl, 'https://www.mbb-dz.com/images/porto.jpg');
  assert.equal(product.sourcePrice, null);
  assert.equal(product.manufacturerReference, null);
});


test('extracts technical dimensions and materials from product specification tables while ignoring footer hours', () => {
  const html = '<body><h1>Robinet DN20</h1><table><tr><th>Matière</th><td>Laiton</td></tr>' +
    '<tr><th>Diamètre</th><td>DN20</td></tr></table>' +
    '<footer><dl><dt>Vendredi</dt><dd>Fermé</dd></dl></footer></body>';
  const product = parseProductPage(html, 'https://www.cad-dz.com/produits/plomberie/robinet-dn20/');
  assert.match(product.description, /Matière: Laiton/);
  assert.match(product.description, /Diamètre: DN20/);
  assert.doesNotMatch(product.description, /Vendredi/);
});

test('extracts same-category pagination links while ignoring external or product links', () => {
  const html = '<a class="next page-numbers" href="https://energical.com/fr/categorie-produit/sanitaire-et-plomberie/page/2/">2</a>' +
    '<a class="page-numbers" href="https://evil.example/fr/categorie-produit/sanitaire-et-plomberie/page/3/">3</a>' +
    '<a class="page-numbers" href="https://energical.com/fr/produit/mitigeur/">Produit</a>';
  const pages = extractPaginationLinks(
    html,
    'https://energical.com/fr/categorie-produit/sanitaire-et-plomberie/',
    { startUrl: 'https://energical.com/fr/categorie-produit/sanitaire-et-plomberie/', hosts: ['energical.com', 'www.energical.com'], isProductPath: (p) => /^\/fr\/produit\//.test(p) },
  );
  assert.deepEqual(pages, ['https://energical.com/fr/categorie-produit/sanitaire-et-plomberie/page/2/']);
});


test('parses MBB single-page product cards into unique anchored records', () => {
  const html = `
    <main>
      <h2>Our products</h2>
      <section>
        <h3>KIT DOUCHETTE DE DOUCHE MONACO MBB MK0221</h3>
        <img src="/images/monaco.jpg" alt="KIT DOUCHETTE DE DOUCHE MONACO MBB">
        <p>Ref MK0221</p>
        <p>Name KIT DOUCHETTE DE DOUCHE MONACO MBB</p>
        <p>Material Stainless Steel/chrome</p>
        <p>Operating Pressure 0.5 - 10 bar</p>
        <p>Color Shiny Chrome</p>
        <p>Warranty Three-year</p>
      </section>
      <section>
        <h3>DOUCHETTE DE DOUCHE CAROLINA MBB MD0443</h3>
        <img src="https://www.mbb-dz.com/images/carolina.jpg" alt="DOUCHETTE DE DOUCHE CAROLINA MBB">
        <p>Ref MD0443</p>
        <p>Name DOUCHETTE DE DOUCHE CAROLINA MBB</p>
        <p>Material Stainless Steel/chrome</p>
        <p>Color WHITE</p>
        <p>Warranty Three-year</p>
      </section>
      <h2>Other products</h2>
    </main>`;
  const products = parseMbbCataloguePage(html, 'https://www.mbb-dz.com/');
  assert.equal(products.length, 2);
  assert.equal(products[0].sourceId, 'MK0221');
  assert.equal(products[0].manufacturerReference, 'MK0221');
  assert.equal(products[0].sourceUrl, 'https://www.mbb-dz.com/#product-MK0221');
  assert.equal(products[0].imageUrl, 'https://www.mbb-dz.com/images/monaco.jpg');
  assert.match(products[0].description, /Operating Pressure 0.5 - 10 bar/);
  assert.equal(products[0].sourcePrice, null);
  assert.equal(products[0].barcode, null);
  assert.equal(products[0].isDemo, true);
  assert.equal(products[0].isPublic, false);
  assert.equal(products[1].sourceId, 'MD0443');
  assert.equal(products[1].sourceUrl, 'https://www.mbb-dz.com/#product-MD0443');
  assert.equal(new Set(products.map((product) => product.sourceUrl)).size, 2);
});

test('rejects MBB catalogue pages outside the approved homepage', () => {
  assert.throws(
    () => parseMbbCataloguePage('<p>Ref MK0221</p>', 'https://evil.example/'),
    /mbb_catalogue_url_not_allowed/,
  );
});

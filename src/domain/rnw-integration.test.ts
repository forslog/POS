import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import type { ProductWithStockDto, SignageConfig } from '../../apps/desktop-react-native/src/api/storeApi';
import {
  extractScanIdentifiers,
  resolveScannedProduct,
  shouldIgnoreDuplicateScanBurst,
} from '../../apps/desktop-react-native/src/utils/scanner';
import {
  collectReferencedMediaIds,
  formatHhMm,
  formatUnixToDateInput,
  parseDateInputToUnix,
  parseHhMm,
  parseSimulationTimestamp,
  runtimeStateLabel,
} from '../../apps/desktop-react-native/src/utils/signage';

const SAMPLE_PRODUCTS: ProductWithStockDto[] = [
  {
    id: 'prod-101',
    organization_id: 'org-1',
    sku: 'ROB-001',
    barcode: '6130001000011',
    name: 'Robinet laiton 1/2',
    name_ar: '',
    category: 'Robinetterie',
    description: '',
    unit: 'pcs',
    unit_price_minor: 150_000,
    cost_price_minor: 95_000,
    tax_bps: 1900,
    allow_offline_sale: true,
    is_public: true,
    is_active: true,
    version: 1,
    quantity_on_hand: 12,
    quantity_reserved: 0,
    available_quantity: 12,
  },
  {
    id: 'prod-102',
    organization_id: 'org-1',
    sku: 'CHA-045',
    barcode: '6130002000022',
    name: 'Chauffe-eau 10L',
    name_ar: '',
    category: 'Chauffage',
    description: '',
    unit: 'pcs',
    unit_price_minor: 2_800_000,
    cost_price_minor: 2_100_000,
    tax_bps: 1900,
    allow_offline_sale: true,
    is_public: true,
    is_active: true,
    version: 1,
    quantity_on_hand: 4,
    quantity_reserved: 0,
    available_quantity: 4,
  },
];

test('RN scanner utility resolves plain barcodes, case-insensitive SKUs, QR JSON and URL payloads safely', () => {
  assert.equal(resolveScannedProduct(SAMPLE_PRODUCTS, '6130001000011')?.id, 'prod-101');
  assert.equal(resolveScannedProduct(SAMPLE_PRODUCTS, '  rob-001  ')?.id, 'prod-101');
  assert.equal(
    resolveScannedProduct(SAMPLE_PRODUCTS, JSON.stringify({ product_id: 'prod-102' }))?.sku,
    'CHA-045',
  );
  assert.equal(
    resolveScannedProduct(SAMPLE_PRODUCTS, 'https://pos.local/item?sku=CHA-045')?.id,
    'prod-102',
  );
  assert.equal(resolveScannedProduct(SAMPLE_PRODUCTS, '   '), null);
  assert.equal(resolveScannedProduct(SAMPLE_PRODUCTS, 'UNKNOWN-999'), null);

  const duplicateBarcode = { ...SAMPLE_PRODUCTS[1], id: 'prod-dup', barcode: '6130001000011' };
  assert.equal(resolveScannedProduct([...SAMPLE_PRODUCTS, duplicateBarcode], '6130001000011'), null);

  const extracted = extractScanIdentifiers('https://pos.local/item?barcode=6130001000011');
  assert.equal(extracted.includes('6130001000011'), true);
});

test('RN HID bounce guard drops duplicate sub-120ms bursts and allows intentional repeat scans', () => {
  const last = { code: '6130001000011', atMs: 5000 };
  assert.equal(shouldIgnoreDuplicateScanBurst(last, '6130001000011', 5060), true);
  assert.equal(shouldIgnoreDuplicateScanBurst(last, ' 6130001000011 ', 5119), true);
  assert.equal(shouldIgnoreDuplicateScanBurst(last, '6130001000011', 5120), false);
  assert.equal(shouldIgnoreDuplicateScanBurst(last, '6130002000022', 5020), false);
  assert.equal(shouldIgnoreDuplicateScanBurst(null, '6130001000011', 5000), false);
});

test('RN signage helpers parse HH:MM, dates, simulation timestamps, and referenced media IDs', () => {
  assert.equal(parseHhMm('08:30'), 30_600);
  assert.equal(formatHhMm(30_600), '08:30');
  assert.equal(parseHhMm('24:00'), 86_400);
  assert.equal(parseHhMm('24:01'), null);
  assert.equal(parseHhMm('invalid'), null);

  const unix = parseDateInputToUnix('2026-12-19');
  assert.equal(unix !== null, true);
  assert.equal(formatUnixToDateInput(unix), '2026-12-19');
  assert.equal(parseDateInputToUnix('bad-date'), null);

  assert.equal(parseSimulationTimestamp('2026-12-19T14:30:00Z'), 1797690600);
  assert.equal(parseSimulationTimestamp('1797690600'), 1797690600);
  assert.equal(parseSimulationTimestamp('not-a-date'), null);

  const sampleConfig: SignageConfig = {
    contract_version: 1,
    enabled: true,
    timezone: 'Africa/Algiers',
    default_playlist_id: 'pl-1',
    displays: [],
    campaigns: [],
    playlists: [
      {
        id: 'pl-1',
        name: 'Vitrine',
        enabled: true,
        repeat: true,
        shuffle: false,
        fit: 'contain',
        transition: 'fade',
        items: [{ media_id: 'poster.png', order: 1, duration_seconds: 10 }],
        banners: [
          {
            id: 'b-1',
            enabled: true,
            text: 'Bienvenue',
            logo_media_id: 'logo.png',
            position: 'top_left',
            size: 'small',
            color: '#ffffff',
            background: '#000000',
            opacity: 80,
            scroll: false,
          },
        ],
      },
    ],
    media: [],
  };
  const refs = collectReferencedMediaIds(sampleConfig);
  assert.equal(refs.has('poster.png'), true);
  assert.equal(refs.has('logo.png'), true);
  assert.equal(refs.has('orphan.mp4'), false);
  assert.equal(runtimeStateLabel('decoder_error'), 'Erreur décodeur');
});

test('Release version targets exist and legacy src-tauri references stay absent', () => {
  const releaseScript = fs.readFileSync('scripts/set-release-version.mjs', 'utf8');
  assert.equal(releaseScript.includes('src-tauri'), false);
  for (const manifest of [
    'package.json',
    'apps/desktop-react-native/package.json',
    'apps/store-server/Cargo.toml',
    'crates/pos-core/Cargo.toml',
    'apps/signage-player/SignagePlayer.csproj',
  ]) {
    assert.equal(fs.existsSync(manifest), true, `Missing release manifest: ${manifest}`);
  }
});

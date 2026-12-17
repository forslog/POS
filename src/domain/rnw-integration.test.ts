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
  campaignStatusLabel,
  collectPurgeableMediaIds,
  collectReferencedMediaIds,
  duplicatePlaylist,
  filterMediaAssets,
  formatByteSize,
  formatHhMm,
  formatUnixToDateInput,
  formatUptime,
  interpolateBannerTokens,
  isProtectedMedia,
  normalizeSignageConfig,
  parseDateInputToUnix,
  parseHhMm,
  parseSimulationTimestamp,
  runtimeStateLabel,
  validateDisplayCloneTarget,
  windowModeLabel,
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

test('RN signage helpers parse HH:MM, dates, simulation timestamps, and referenced/pinned media IDs', () => {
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
    displays: [
      {
        id: 'disp-1',
        label: 'Caisse 1',
        selector: 'primary',
        enabled: true,
        playlist_id: 'pl-1',
        fit: 'contain',
        audio_enabled: false,
        muted: true,
        priority: 0,
      },
      {
        id: 'disp-2',
        label: 'Vitrine',
        selector: 'any_secondary',
        enabled: true,
        playlist_id: null,
        fit: 'cover',
        audio_enabled: false,
        muted: true,
        priority: 0,
        clone_from_display_id: 'disp-1',
      },
    ],
    campaigns: [
      {
        id: 'camp-1',
        name: 'Promo',
        priority: 10,
        enabled: true,
        starts_at_unix: null,
        ends_at_unix: null,
        windows: [],
        display_ids: [],
        playlist_id: 'pl-1',
      },
    ],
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
    media: [
      {
        id: 'poster.png',
        kind: 'image',
        cache_key: 'sha256/aaa',
        content_sha256: 'a'.repeat(64),
        mime_type: 'image/png',
        duration_seconds: 10,
        enabled: true,
      },
      {
        id: 'pinned.mp4',
        kind: 'video',
        cache_key: 'sha256/bbb',
        content_sha256: 'b'.repeat(64),
        mime_type: 'video/mp4',
        duration_seconds: null,
        enabled: true,
        pinned: true,
        codec: 'h264',
        byte_size: 4_194_304,
      },
      {
        id: 'orphan.png',
        kind: 'image',
        cache_key: 'sha256/ccc',
        content_sha256: 'c'.repeat(64),
        mime_type: 'image/png',
        duration_seconds: 10,
        enabled: true,
        pinned: false,
      },
    ],
  };

  const normalized = normalizeSignageConfig(sampleConfig);
  assert.equal(normalized.max_cache_bytes, 2 * 1024 * 1024 * 1024);
  assert.equal(normalized.prevent_sleep, true);
  assert.equal(normalized.reduced_motion, false);
  assert.equal(normalized.campaigns[0].status, 'published');
  assert.equal(normalized.campaigns[0].version, 1);
  assert.equal(normalized.displays[0].window_mode, 'borderless_fullscreen');

  const refs = collectReferencedMediaIds(normalized);
  assert.equal(refs.has('poster.png'), true);
  assert.equal(refs.has('logo.png'), true);
  assert.equal(refs.has('orphan.png'), false);

  assert.equal(isProtectedMedia(normalized.media[1], refs), true);
  assert.equal(isProtectedMedia(normalized.media[2], refs), false);
  assert.deepEqual(collectPurgeableMediaIds(normalized), ['orphan.png']);

  assert.equal(filterMediaAssets(normalized.media, 'h264', 'video', refs).length, 1);
  assert.equal(filterMediaAssets(normalized.media, '', 'pinned', refs)[0].id, 'pinned.mp4');
  assert.equal(filterMediaAssets(normalized.media, '', 'orphan', refs)[0].id, 'orphan.png');

  const cloned = duplicatePlaylist(normalized.playlists[0], ['pl-1', 'pl-1-copy']);
  assert.equal(cloned.id, 'pl-1-copy-2');
  assert.equal(cloned.name, 'Vitrine (copie)');
  assert.equal(cloned.banners[0].id, 'b-1-copy-1');

  assert.equal(validateDisplayCloneTarget(normalized.displays, 'disp-1', 'disp-1'), 'Un écran ne peut pas se cloner lui-même.');
  assert.equal(validateDisplayCloneTarget(normalized.displays, 'disp-1', 'disp-2'), 'Boucle de clonage détectée entre écrans.');
  assert.equal(validateDisplayCloneTarget(normalized.displays, 'disp-2', 'disp-1'), null);

  assert.equal(formatByteSize(512), '512 o');
  assert.equal(formatByteSize(4 * 1024 * 1024), '4.0 Mio');
  assert.equal(formatUptime(3665), '1h 01m');
  assert.equal(
    interpolateBannerTokens('Ouvert {heure} le {date}', new Date(2026, 11, 17, 9, 5)),
    'Ouvert 09:05 le 17/12/2026',
  );
  assert.equal(campaignStatusLabel('draft'), 'Brouillon');
  assert.equal(windowModeLabel('windowed'), 'Fenêtré');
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

import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import {
  StoreApi,
  StoreApiError,
  type ProductWithStockDto,
  type SignageConfig,
} from '../../apps/desktop-react-native/src/api/storeApi';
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

test('StoreApi business workflow methods build expected HTTP requests and parse replies', async () => {
  const originalFetch = globalThis.fetch;
  const calls: { url: string; method: string; headers: Record<string, string>; body: string | null }[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = init?.method ?? 'GET';
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = typeof init?.body === 'string' ? init.body : null;
    calls.push({ url, method, headers, body });

    if (url.endsWith('/reports/sales.csv?from=2026-12-01&to=2026-12-17')) {
      return new Response('Ticket,Date\nT-1,2026-12-17T10:00:00Z\n', {
        status: 200,
        headers: { 'Content-Type': 'text/csv; charset=utf-8' },
      });
    }
    if (url.endsWith('/reports/sales.csv?session_id=bad')) {
      return new Response(JSON.stringify({ code: 'ERR_FORBIDDEN', message: 'Accès refusé' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const api = new StoreApi('http://127.0.0.1:8765');
    const device = { deviceId: 'dev-1', deviceToken: 'tok-1' };
    const storeId = 'store-1';

    await api.listRegisters('sess-1', device, storeId);
    await api.createRegister('sess-1', device, storeId, { name: 'Caisse 2', is_default: false });
    await api.listCashMovements('sess-1', device, storeId, 'reg-sess-1');
    await api.recordCashMovement('sess-1', device, storeId, {
      session_id: 'reg-sess-1',
      movement_type: 'pay_in',
      amount_minor: 50000,
      reason: 'Appoint',
      idempotency_key: 'cm-100',
    });
    await api.transitionReturn('sess-1', device, storeId, 'ret-1', {
      next_status: 'refunded',
      condition: 'resellable',
      restock: true,
    });
    await api.updateSupplier('sess-1', device, storeId, 'sup-1', { phone: '0550000000', is_active: true });
    await api.cancelPurchaseOrder('sess-1', device, storeId, 'po-1', 'Rupture');
    await api.receivePurchaseOrder('sess-1', device, storeId, 'po-1', {
      idempotency_key: 'rcpt-1',
      update_product_cost: true,
      lines: [{ product_id: 'prod-1', quantity: 5 }],
    });
    await api.getOrder('sess-1', device, storeId, 'ord-1');
    await api.recordDeliveryAttempt('sess-1', device, storeId, 'ord-1', {
      outcome: 'failed',
      reason: 'Absent',
    });
    await api.listCodReconciliations('sess-1', device, storeId);
    await api.getMarginReport('sess-1', device, storeId, { from: '2026-12-01', to: '2026-12-17' });
    await api.getDemandProfitAnalytics('sess-1', device, storeId);
    const csv = await api.exportSalesCsv('sess-1', device, storeId, { from: '2026-12-01', to: '2026-12-17' });
    assert.equal(csv.includes('Ticket,Date'), true);
    await api.listStoreAudit('sess-1', device, storeId, { limit: 25, action: 'sale.finalized' });
    await api.getStoreSettings('sess-1', device, storeId);
    await api.updateStoreSettings('sess-1', device, storeId, { default_tax_bps: 1900, nif: '123456' });

    await assert.rejects(
      () => api.exportSalesCsv('sess-1', device, storeId, { session_id: 'bad' }),
      (err: unknown) => err instanceof StoreApiError && err.status === 403 && err.code === 'ERR_FORBIDDEN',
    );

    assert.deepEqual(
      calls.map((c) => `${c.method} ${c.url.replace('http://127.0.0.1:8765', '')}`),
      [
        'GET /api/v1/stores/store-1/registers',
        'POST /api/v1/stores/store-1/registers',
        'GET /api/v1/stores/store-1/register/sessions/reg-sess-1/cash-movements',
        'POST /api/v1/stores/store-1/register/cash-movements',
        'POST /api/v1/stores/store-1/returns/ret-1/transition',
        'PATCH /api/v1/stores/store-1/suppliers/sup-1',
        'POST /api/v1/stores/store-1/purchase-orders/po-1/cancel',
        'POST /api/v1/stores/store-1/purchase-orders/po-1/receive',
        'GET /api/v1/stores/store-1/orders/ord-1',
        'POST /api/v1/stores/store-1/orders/ord-1/delivery-attempt',
        'GET /api/v1/stores/store-1/cod/reconciliations',
        'GET /api/v1/stores/store-1/reports/margins?from=2026-12-01&to=2026-12-17',
        'GET /api/v1/stores/store-1/reports/analytics',
        'GET /api/v1/stores/store-1/reports/sales.csv?from=2026-12-01&to=2026-12-17',
        'GET /api/v1/stores/store-1/audit?limit=25&action=sale.finalized',
        'GET /api/v1/stores/store-1/settings',
        'PUT /api/v1/stores/store-1/settings',
        'GET /api/v1/stores/store-1/reports/sales.csv?session_id=bad',
      ],
    );
    assert.equal(calls[0].headers['x-pos-device-id'], 'dev-1');
    assert.equal(calls[0].headers['x-pos-session-token'], 'sess-1');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Rust store-server registers all business routes and aliases SQL to_char expressions for FromRow structs', () => {
  const mainRs = fs.readFileSync('apps/store-server/src/main.rs', 'utf8');
  assert.equal(mainRs.includes('mod reports;'), true);

  const expectedRoutes = [
    '/api/v1/stores/{store_id}/registers',
    '/api/v1/stores/{store_id}/register/cash-movements',
    '/api/v1/stores/{store_id}/register/sessions/{session_id}/cash-movements',
    '/api/v1/stores/{store_id}/returns/{return_id}/transition',
    '/api/v1/stores/{store_id}/suppliers/{supplier_id}',
    '/api/v1/stores/{store_id}/purchase-orders/{po_id}/cancel',
    '/api/v1/stores/{store_id}/orders/{order_id}',
    '/api/v1/stores/{store_id}/orders/{order_id}/delivery-attempt',
    '/api/v1/stores/{store_id}/cod/reconciliations',
    '/api/v1/stores/{store_id}/reports/margins',
    '/api/v1/stores/{store_id}/reports/analytics',
    '/api/v1/stores/{store_id}/reports/sales.csv',
    '/api/v1/stores/{store_id}/audit',
    '/api/v1/stores/{store_id}/settings',
  ];
  for (const route of expectedRoutes) {
    assert.equal(mainRs.includes(`"${route}"`), true, `Missing route in main.rs: ${route}`);
  }

  for (const fileName of fs.readdirSync('apps/store-server/src')) {
    if (!fileName.endsWith('.rs')) continue;
    const src = fs.readFileSync(`apps/store-server/src/${fileName}`, 'utf8');
    const matches = src.matchAll(/query_as::<_,\s*([A-Z][A-Za-z0-9_]*)>\(\s*"([\s\S]*?)"\s*,?\s*\)/g);
    for (const m of matches) {
      const structName = m[1];
      const sql = m[2];
      const toCharCalls = sql.match(/to_char\([^;]+?\)(?:\s+END)?(?:\s+AS\s+[a-z_]+)?/gi) ?? [];
      for (const expr of toCharCalls) {
        assert.equal(
          /(?:\s+END)?\s+AS\s+[a-z_]+$/i.test(expr),
          true,
          `Missing column alias on to_char expression for FromRow struct ${structName} in ${fileName}: ${expr}`,
        );
      }
    }
  }
});

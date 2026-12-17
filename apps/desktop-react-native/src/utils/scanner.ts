import type { ProductWithStockDto } from '../api/storeApi';

const SCAN_PAYLOAD_KEYS = ['barcode', 'sku', 'productId', 'product_id', 'gtin', 'id'] as const;

export function extractScanIdentifiers(rawValue: string): string[] {
  const raw = rawValue.trim();
  if (!raw) return [];

  const identifiers = new Set<string>([raw]);
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const payload = parsed as Record<string, unknown>;
      for (const key of SCAN_PAYLOAD_KEYS) {
        const value = payload[key];
        if (typeof value === 'string' && value.trim()) {
          identifiers.add(value.trim());
        }
      }
    }
  } catch {
    // Plain barcode/SKU scans are not JSON.
  }

  try {
    const url = new URL(raw);
    for (const key of SCAN_PAYLOAD_KEYS) {
      const value = url.searchParams.get(key);
      if (value && value.trim()) {
        identifiers.add(value.trim());
      }
    }
  } catch {
    // Plain barcode/SKU scans are not URLs.
  }

  return [...identifiers];
}

export function resolveScannedProduct(
  products: ProductWithStockDto[],
  rawValue: string,
): ProductWithStockDto | null {
  const identifiers = extractScanIdentifiers(rawValue);
  if (identifiers.length === 0) return null;

  const matches = new Map<string, ProductWithStockDto>();
  for (const product of products) {
    const matched = identifiers.some((identifier) => {
      const lowered = identifier.toLowerCase();
      return (
        (product.barcode && product.barcode === identifier) ||
        product.sku.toLowerCase() === lowered ||
        product.id === identifier
      );
    });
    if (matched) {
      matches.set(product.id, product);
    }
  }

  return matches.size === 1 ? [...matches.values()][0] ?? null : null;
}

export function shouldIgnoreDuplicateScanBurst(
  lastScan: { code: string; atMs: number } | null,
  nextCode: string,
  nowMs: number,
  windowMs = 120,
): boolean {
  const normalized = nextCode.trim().toLowerCase();
  if (!normalized || !lastScan) return false;
  const elapsed = nowMs - lastScan.atMs;
  return lastScan.code === normalized && elapsed >= 0 && elapsed < windowMs;
}

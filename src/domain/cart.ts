export const MAX_CART_QUANTITY = 100_000;

export interface CartQuantityLine {
  productId: string;
  quantity: number;
}

export interface CartPricingItemInput {
  productId: string;
  unitPriceMinor: number;
  quantity: number;
  taxBps: number;
}

export interface CartLinePricing {
  productId: string;
  unitPriceMinor: number;
  quantity: number;
  taxBps: number;
  lineSubtotalMinor: number;
  lineTaxMinor: number;
  lineTotalMinor: number;
}

export interface CartVatBreakdownRow {
  taxBps: number;
  rateLabel: string;
  baseMinor: number;
  taxMinor: number;
}

export interface StorefrontCartPricing {
  totalUnits: number;
  subtotalMinor: number;
  taxMinor: number;
  estimatedTaxMinor: number;
  shippingMinor: number;
  totalMinor: number;
  requiresInvoice: boolean;
  lines: CartLinePricing[];
  vatBreakdown: CartVatBreakdownRow[];
}

export function clampPositiveCartQuantity(rawQty: number): number {
  if (!Number.isFinite(rawQty)) return 0;
  const truncated = Math.trunc(rawQty);
  if (truncated <= 0) return 0;
  return Math.min(MAX_CART_QUANTITY, truncated);
}

export function parseBulkQuantityInput(raw: string): number | null {
  const cleaned = raw.trim();
  if (!cleaned || !/^\d+$/.test(cleaned)) return null;
  const parsed = Number(cleaned);
  const clamped = clampPositiveCartQuantity(parsed);
  return clamped > 0 ? clamped : null;
}

export function addQuantityToCart<T extends CartQuantityLine>(
  lines: readonly T[],
  productId: string,
  qtyToAdd: number,
): T[] {
  const safeAdd = clampPositiveCartQuantity(qtyToAdd);
  if (safeAdd <= 0) return [...lines];

  const existing = lines.find((line) => line.productId === productId);
  if (!existing) {
    return [...lines, { productId, quantity: safeAdd } as T];
  }

  const nextQty = Math.min(MAX_CART_QUANTITY, existing.quantity + safeAdd);
  return lines.map((line) =>
    line.productId === productId ? { ...line, quantity: nextQty } : line,
  );
}

export function setCartLineQuantity<T extends CartQuantityLine>(
  lines: readonly T[],
  productId: string,
  nextQty: number,
): T[] {
  const clamped = clampPositiveCartQuantity(nextQty);
  if (clamped <= 0) {
    return lines.filter((line) => line.productId !== productId);
  }
  const exists = lines.some((line) => line.productId === productId);
  if (!exists) {
    return [...lines, { productId, quantity: clamped } as T];
  }
  return lines.map((line) =>
    line.productId === productId ? { ...line, quantity: clamped } : line,
  );
}

export function normalizeTaxBps(taxBps: number): number {
  if (!Number.isFinite(taxBps)) return 0;
  return Math.max(0, Math.min(10_000, Math.round(taxBps)));
}

export function formatTaxRatePercent(taxBps: number): string {
  const safeBps = normalizeTaxBps(taxBps);
  const pct = safeBps / 100;
  return `${pct.toLocaleString('fr-DZ', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}%`;
}

export function computeExclusiveLineTaxMinor(
  lineSubtotalMinor: number,
  taxBps: number,
  requiresInvoice: boolean,
): number {
  if (!requiresInvoice) return 0;
  const safeSubtotal = Math.max(0, Math.round(lineSubtotalMinor));
  const safeRate = normalizeTaxBps(taxBps);
  if (safeSubtotal === 0 || safeRate === 0) return 0;
  return Math.round((safeSubtotal * safeRate) / 10_000);
}

export function computeStorefrontCartPricing(input: {
  items: readonly CartPricingItemInput[];
  shippingMinor: number;
  requiresInvoice: boolean;
}): StorefrontCartPricing {
  const shippingMinor = Math.max(0, Math.round(input.shippingMinor || 0));
  const byRate = new Map<number, { baseMinor: number; taxMinor: number }>();

  let totalUnits = 0;
  let subtotalMinor = 0;
  let taxMinor = 0;
  let estimatedTaxMinor = 0;

  const lines: CartLinePricing[] = input.items.map((item) => {
    const quantity = clampPositiveCartQuantity(item.quantity);
    const unitPriceMinor = Math.max(0, Math.round(item.unitPriceMinor));
    const taxBps = normalizeTaxBps(item.taxBps);
    const lineSubtotalMinor = Math.round(unitPriceMinor * quantity);
    const potentialTaxMinor = computeExclusiveLineTaxMinor(lineSubtotalMinor, taxBps, true);
    const lineTaxMinor = input.requiresInvoice ? potentialTaxMinor : 0;

    totalUnits += quantity;
    subtotalMinor += lineSubtotalMinor;
    taxMinor += lineTaxMinor;
    estimatedTaxMinor += potentialTaxMinor;

    if (input.requiresInvoice && quantity > 0 && taxBps > 0) {
      const current = byRate.get(taxBps) ?? { baseMinor: 0, taxMinor: 0 };
      current.baseMinor += lineSubtotalMinor;
      current.taxMinor += lineTaxMinor;
      byRate.set(taxBps, current);
    }

    return {
      productId: item.productId,
      unitPriceMinor,
      quantity,
      taxBps,
      lineSubtotalMinor,
      lineTaxMinor,
      lineTotalMinor: lineSubtotalMinor + lineTaxMinor,
    };
  });

  const vatBreakdown: CartVatBreakdownRow[] = Array.from(byRate.entries())
    .sort((a, b) => b[0] - a[0])
    .map(([taxBps, bucket]) => ({
      taxBps,
      rateLabel: formatTaxRatePercent(taxBps),
      baseMinor: bucket.baseMinor,
      taxMinor: bucket.taxMinor,
    }));

  return {
    totalUnits,
    subtotalMinor,
    taxMinor,
    estimatedTaxMinor,
    shippingMinor,
    totalMinor: subtotalMinor + taxMinor + shippingMinor,
    requiresInvoice: input.requiresInvoice,
    lines,
    vatBreakdown,
  };
}

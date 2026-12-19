import type { Product, RegisterSession, Sale, SaleLine, StockMovement } from '../domain/types';
import { supabase } from '../auth/supabase';

type RpcError = { message?: string } | null;
type RpcClient = {
  rpc(name: string, args: Record<string, unknown>): Promise<{ data: unknown; error: RpcError }>;
};

const rpc = supabase as unknown as RpcClient;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Réponse transactionnelle Supabase invalide.');
  }
  return value as Record<string, unknown>;
}

function requiredString(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  if (typeof value !== 'string' || !value) throw new Error(`Réponse Supabase incomplète : ${key}.`);
  return value;
}

function requiredNumber(source: Record<string, unknown>, key: string): number {
  const value = Number(source[key]);
  if (!Number.isFinite(value)) throw new Error(`Réponse Supabase invalide : ${key}.`);
  return value;
}

export async function openRegisterSession(input: {
  organizationId: string;
  storeId: string;
  registerId: string;
  openingCashMinor: number;
  actorName: string;
}): Promise<RegisterSession> {
  const { data, error } = await rpc.rpc('pos_open_register_session', {
    p_organization_id: input.organizationId,
    p_store_id: input.storeId,
    p_register_id: input.registerId,
    p_opening_cash_minor: input.openingCashMinor,
  });
  if (error) throw new Error(error.message || 'Ouverture de caisse refusée par Supabase.');
  const row = record(data);
  return {
    id: requiredString(row, 'id'),
    organizationId: requiredString(row, 'organization_id'),
    storeId: requiredString(row, 'store_id'),
    registerId: requiredString(row, 'register_id'),
    openedByUid: requiredString(row, 'opened_by'),
    openedByName: input.actorName,
    openingCashMinor: requiredNumber(row, 'opening_cash_minor'),
    status: 'open',
    openedAt: requiredString(row, 'opened_at'),
  };
}

export async function closeRegisterSession(input: {
  organizationId: string;
  session: RegisterSession;
  closingCashMinor: number;
}): Promise<RegisterSession> {
  const { data, error } = await rpc.rpc('pos_close_register_session', {
    p_organization_id: input.organizationId,
    p_session_id: input.session.id,
    p_closing_cash_minor: input.closingCashMinor,
  });
  if (error) throw new Error(error.message || 'Clôture de caisse refusée par Supabase.');
  const row = record(data);
  return {
    ...input.session,
    status: 'closed',
    closingCashMinor: requiredNumber(row, 'closing_cash_minor'),
    expectedCashMinor: requiredNumber(row, 'expected_cash_minor'),
    varianceMinor: requiredNumber(row, 'variance_minor'),
    closedAt: requiredString(row, 'closed_at'),
  };
}

export async function finalizeSaleTransaction(input: {
  organizationId: string;
  storeId: string;
  warehouseId: string;
  registerId: string;
  session: RegisterSession;
  cashierUid: string;
  cashierName: string;
  items: { product: Product; quantity: number }[];
  discountMinor: number;
  paymentMethod: 'cash' | 'card' | 'mixed';
  amountTenderedMinor: number;
  cashAmountMinor?: number;
  cardAmountMinor?: number;
  customerName?: string;
  idempotencyKey: string;
  draftId?: string;
  draftVersion?: number;
}): Promise<Sale> {
  if (!input.items.length) throw new Error('Le panier est vide.');
  if (Boolean(input.draftId) !== Number.isInteger(input.draftVersion)) {
    throw new Error('Version du ticket brouillon invalide.');
  }
  const hasMixedSplit =
    input.paymentMethod === 'mixed' &&
    input.cashAmountMinor !== undefined &&
    input.cardAmountMinor !== undefined;
  if (hasMixedSplit) {
    if (
      !Number.isInteger(input.cashAmountMinor) ||
      !Number.isInteger(input.cardAmountMinor) ||
      (input.cashAmountMinor as number) < 0 ||
      (input.cardAmountMinor as number) < 0
    ) {
      throw new Error('La ventilation espèces / carte du paiement mixte est invalide.');
    }
  }
  const { data, error } = await rpc.rpc('pos_finalize_sale', {
    p_request: {
      organization_id: input.organizationId,
      store_id: input.storeId,
      warehouse_id: input.warehouseId,
      register_id: input.registerId,
      register_session_id: input.session.id,
      idempotency_key: input.idempotencyKey,
      ...(input.draftId ? { draft_id: input.draftId, draft_version: input.draftVersion } : {}),
      payment_method: input.paymentMethod,
      discount_minor: input.discountMinor,
      amount_tendered_minor: input.amountTenderedMinor,
      ...(hasMixedSplit
        ? {
            cash_amount_minor: input.cashAmountMinor,
            card_amount_minor: input.cardAmountMinor,
          }
        : {}),
      customer_name: input.customerName || '',
      items: input.items.map(({ product, quantity }) => ({
        product_id: product.id,
        quantity,
      })),
    },
  });
  if (error) throw new Error(error.message || 'La transaction de vente a échoué.');
  let row = record(data);
  if (row.replayed === true) {
    const saleId = requiredString(row, 'sale_id');
    const { data: persistedData, error: persistedError } = await supabase
      .from('sales')
      .select('*, sale_lines(*)')
      .eq('organization_id', input.organizationId)
      .eq('id', saleId)
      .single();
    if (persistedError) throw new Error(`Vente déjà enregistrée, relecture impossible : ${persistedError.message}`);
    const persisted = persistedData as unknown as Record<string, unknown>;
    const snapshot = persisted.customer_snapshot && typeof persisted.customer_snapshot === 'object'
      ? persisted.customer_snapshot as Record<string, unknown>
      : {};
    const persistedLines = Array.isArray(persisted.sale_lines)
      ? (persisted.sale_lines as Array<Record<string, unknown>>).map((line) => ({
          id: line.id,
          product_id: line.product_id,
          sku: line.sku_snapshot,
          name: line.name_snapshot,
          unit_price_minor: line.unit_price_minor,
          quantity: line.quantity,
          line_total_minor: line.line_total_minor,
        }))
      : [];
    row = {
      ...row,
      sale_id: persisted.id,
      sale_number: persisted.sale_number,
      subtotal_minor: persisted.subtotal_minor,
      discount_minor: persisted.discount_minor,
      tax_minor: persisted.tax_minor,
      total_minor: persisted.total_minor,
      amount_tendered_minor: snapshot.amount_tendered_minor ?? persisted.total_minor,
      cash_amount_minor: snapshot.cash_amount_minor,
      card_amount_minor: snapshot.card_amount_minor,
      change_due_minor: snapshot.change_due_minor ?? 0,
      payment_method: snapshot.payment_method ?? input.paymentMethod,
      finalized_at: persisted.finalized_at ?? persisted.created_at,
      lines: persistedLines,
    };
  }
  const lines = Array.isArray(row.lines) ? row.lines.map((raw): SaleLine => {
    const line = record(raw);
    return {
      id: requiredString(line, 'id'),
      productId: requiredString(line, 'product_id'),
      snapshotName: requiredString(line, 'name'),
      snapshotSku: typeof line.sku === 'string' ? line.sku : '',
      unitPriceMinor: requiredNumber(line, 'unit_price_minor'),
      quantity: requiredNumber(line, 'quantity'),
      lineTotalMinor: requiredNumber(line, 'line_total_minor'),
    };
  }) : [];

  if (!lines.length) throw new Error('La vente a été enregistrée, mais les lignes du ticket sont absentes de la réponse.');
  const totalMinor = requiredNumber(row, 'total_minor');
  const amountTenderedMinor = requiredNumber(row, 'amount_tendered_minor');
  const rawCash = row.cash_amount_minor ?? (hasMixedSplit ? input.cashAmountMinor : undefined);
  const rawCard = row.card_amount_minor ?? (hasMixedSplit ? input.cardAmountMinor : undefined);
  const cashAmountMinor = rawCash !== undefined && Number.isInteger(Number(rawCash)) ? Number(rawCash) : undefined;
  const cardAmountMinor = rawCard !== undefined && Number.isInteger(Number(rawCard)) ? Number(rawCard) : undefined;
  const effectiveMethod = row.payment_method === 'card' || row.payment_method === 'mixed' || row.payment_method === 'cash'
    ? row.payment_method
    : input.paymentMethod;
  return {
    id: requiredString(row, 'sale_id'),
    receiptNumber: requiredString(row, 'sale_number'),
    organizationId: input.organizationId,
    storeId: input.storeId,
    registerId: input.registerId,
    sessionId: input.session.id,
    cashierUid: input.cashierUid,
    cashierName: input.cashierName,
    customerName: input.customerName,
    currency: 'DZD',
    paymentMethod: effectiveMethod,
    amountTenderedMinor,
    ...(effectiveMethod === 'mixed' && cashAmountMinor !== undefined && cardAmountMinor !== undefined
      ? { cashAmountMinor, cardAmountMinor }
      : {}),
    changeDueMinor: requiredNumber(row, 'change_due_minor'),
    subtotalMinor: requiredNumber(row, 'subtotal_minor'),
    discountMinor: requiredNumber(row, 'discount_minor'),
    taxMinor: requiredNumber(row, 'tax_minor'),
    totalMinor,
    status: 'completed',
    immutable: true,
    idempotencyKey: input.idempotencyKey,
    payloadHash: input.idempotencyKey,
    lines,
    finalizedAt: requiredString(row, 'finalized_at'),
    syncState: 'synced',
  };
}


type ProductWritePayload = {
  sku: string;
  barcode: string;
  name: string;
  category: string;
  description: string;
  unit: string;
  unitPriceMinor: number;
  costPriceMinor: number;
  imageUrl?: string;
  imageLicenseSource?: string;
  isExactPhoto: boolean;
  allowOfflineSale: boolean;
  isPublic: boolean;
  initialStock?: number;
};

function productFromRpc(value: unknown): Product {
  const row = record(value);
  const metadata = row.metadata && typeof row.metadata === 'object'
    ? row.metadata as Record<string, unknown>
    : {};
  return {
    id: requiredString(row, 'product_id'),
    organizationId: requiredString(row, 'organization_id'),
    sku: requiredString(row, 'sku'),
    barcode: typeof row.barcode === 'string' ? row.barcode : '',
    name: requiredString(row, 'name'),
    nameAr: typeof metadata.name_ar === 'string' ? metadata.name_ar : '',
    category: typeof row.category === 'string' ? row.category : '',
    description: typeof row.description === 'string' ? row.description : '',
    unit: typeof row.unit === 'string' ? row.unit : 'pièce',
    unitPriceMinor: requiredNumber(row, 'unit_price_minor'),
    costPriceMinor: requiredNumber(row, 'cost_price_minor'),
    taxBps: requiredNumber(row, 'tax_bps'),
    imageUrl: typeof metadata.image_url === 'string' ? metadata.image_url : undefined,
    imageLicenseSource: typeof metadata.image_license_source === 'string' ? metadata.image_license_source : undefined,
    isExactPhoto: metadata.is_exact_photo === true,
    allowOfflineSale: row.allow_offline_sale === true,
    isPublic: row.is_public === true,
    version: requiredNumber(row, 'version'),
  };
}

export async function createProductTransaction(input: {
  organizationId: string;
  storeId: string;
  warehouseId: string;
  actorUid: string;
  payload: ProductWritePayload;
  idempotencyKey: string;
}): Promise<{ product: Product; initialMovement: StockMovement | null }> {
  const { data, error } = await rpc.rpc('pos_create_product', {
    p_request: {
      organization_id: input.organizationId,
      store_id: input.storeId,
      warehouse_id: input.warehouseId,
      idempotency_key: input.idempotencyKey,
      sku: input.payload.sku,
      barcode: input.payload.barcode,
      name: input.payload.name,
      category: input.payload.category,
      description: input.payload.description,
      unit: input.payload.unit,
      unit_price_minor: input.payload.unitPriceMinor,
      cost_price_minor: input.payload.costPriceMinor,
      tax_bps: 1900,
      image_url: input.payload.imageUrl || null,
      image_license_source: input.payload.imageLicenseSource || null,
      is_exact_photo: input.payload.isExactPhoto,
      allow_offline_sale: input.payload.allowOfflineSale,
      is_public: input.payload.isPublic,
      initial_stock: input.payload.initialStock || 0,
    },
  });
  if (error) throw new Error(error.message || 'Création du produit refusée par Supabase.');
  const row = record(data);
  const product = productFromRpc(row);
  const initialStock = Number(row.initial_stock || 0);
  const movementId = typeof row.stock_movement_id === 'string' ? row.stock_movement_id : '';
  const initialMovement = initialStock > 0 && movementId ? {
    id: movementId,
    organizationId: input.organizationId,
    warehouseId: input.warehouseId,
    productId: product.id,
    delta: initialStock,
    reason: 'adjustment' as const,
    referenceType: 'manual' as const,
    referenceId: product.id,
    actorUid: input.actorUid,
    idempotencyKey: `${input.idempotencyKey}:initial-stock`,
    createdAt: new Date().toISOString(),
  } : null;
  return { product, initialMovement };
}

export async function updateProductTransaction(input: {
  organizationId: string;
  storeId: string;
  warehouseId: string;
  product: Product;
  payload: ProductWritePayload;
}): Promise<Product> {
  const { data, error } = await rpc.rpc('pos_update_product', {
    p_request: {
      organization_id: input.organizationId,
      store_id: input.storeId,
      warehouse_id: input.warehouseId,
      product_id: input.product.id,
      expected_version: input.product.version,
      patch: {
        sku: input.payload.sku,
        barcode: input.payload.barcode,
        name: input.payload.name,
        category: input.payload.category,
        description: input.payload.description,
        unit: input.payload.unit,
        unit_price_minor: input.payload.unitPriceMinor,
        cost_price_minor: input.payload.costPriceMinor,
        tax_bps: input.product.taxBps,
        image_url: input.payload.imageUrl || null,
        image_license_source: input.payload.imageLicenseSource || null,
        is_exact_photo: input.payload.isExactPhoto,
        allow_offline_sale: input.payload.allowOfflineSale,
        is_public: input.payload.isPublic,
      },
    },
  });
  if (error) throw new Error(error.message || 'Mise à jour du produit refusée par Supabase.');
  return productFromRpc(data);
}


export async function adjustStockTransaction(input: {
  organizationId: string;
  storeId: string;
  warehouseId: string;
  productId: string;
  quantityDelta: number;
  reason: 'purchase_receipt' | 'adjustment';
  actorUid: string;
  idempotencyKey: string;
}): Promise<StockMovement> {
  const { data, error } = await rpc.rpc('pos_adjust_stock', {
    p_request: {
      organization_id: input.organizationId,
      store_id: input.storeId,
      warehouse_id: input.warehouseId,
      product_id: input.productId,
      quantity_delta: input.quantityDelta,
      reason: input.reason,
      idempotency_key: input.idempotencyKey,
    },
  });
  if (error) throw new Error(error.message || 'Mouvement de stock refusé par Supabase.');
  const row = record(data);
  return {
    id: requiredString(row, 'movement_id'),
    organizationId: requiredString(row, 'organization_id'),
    warehouseId: requiredString(row, 'warehouse_id'),
    productId: requiredString(row, 'product_id'),
    delta: requiredNumber(row, 'quantity_delta'),
    reason: row.reason === 'purchase_receipt' ? 'purchase_receipt' : 'adjustment',
    referenceType: 'manual',
    referenceId: requiredString(row, 'product_id'),
    actorUid: input.actorUid,
    idempotencyKey: requiredString(row, 'idempotency_key'),
    createdAt: requiredString(row, 'occurred_at'),
  };
}

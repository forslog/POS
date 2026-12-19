import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useOrganizationContext } from './auth/AuthGate';
import { supabase } from './auth/supabase';
import type { Json } from './lib/database.types';
import { Moon, ShoppingBag, Sun, Wifi, WifiOff, BookOpen } from 'lucide-react';
import type { BackofficeTab, ProductFormPayload } from './components/BackofficeView';
import type { CourierFilterTab } from './components/CourierView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { BrandLogo } from './components/BrandLogo';
import { AccountPanel } from './components/AccountPanel';
import { ContactDialog } from './components/ContactDialog';
import { OnboardingTutorialModal, type TutorialTrackId } from './components/OnboardingTutorialModal';
import { adjustStockTransaction, closeRegisterSession, createProductTransaction, finalizeSaleTransaction, openRegisterSession, updateProductTransaction } from './lib/posTransactions';

import { RoleBottomBar, type PosBottomAction } from './components/RoleBottomBar';
import { getTranslations } from './domain/i18n';
import {
  addCustomerAddress,
  canAccessSpace,
  isFounderBrandedShopName,
  createReturnRequest,
  getDefaultSpaceForRole,
  processReturnStep,
  removeCustomerAddress,
  transitionDeliveryStatus,
  transitionOrderStatus,
} from './domain/rules';
import { clampPositiveCartQuantity } from './domain/cart';
import { invalidateAllStorefrontCache } from './lib/storefrontCache';
import { DEFAULT_SHOP_CONFIG } from './domain/defaults';
import {
  completePendingIdempotencyKey,
  getPendingIdempotencyKey,
  rejectPendingIdempotencyKey,
} from './domain/idempotency';
import type {
  ActorRole,
  AppSpace,
  AuditLogEntry,
  CodCollection,
  CourierReconciliation,
  CustomerAddress,
  DeliveryStatus,
  DeliveryZone,
  InspectionCondition,
  LanguageCode,
  OrderStatus,
  OrganizationInvitation,
  OrganizationMember,
  OutboxEvent,
  Product,
  PurchaseOrder,
  RegisterSession,
  ReturnRecord,
  ReturnStatus,
  Sale,
  ShopBrandConfig,
  StaffRole,
  StockMovement,
  Store,
  Supplier,
  WebOrder,
} from './domain/types';

const StorefrontView = lazy(() => import('./components/StorefrontView').then((module) => ({ default: module.StorefrontView })));
const ClientTrackingView = lazy(() => import('./components/ClientTrackingView').then((module) => ({ default: module.ClientTrackingView })));
const PosView = lazy(() => import('./components/PosView').then((module) => ({ default: module.PosView })));
const BackofficeView = lazy(() => import('./components/BackofficeView').then((module) => ({ default: module.BackofficeView })));
const CourierView = lazy(() => import('./components/CourierView').then((module) => ({ default: module.CourierView })));

interface CartItem {
  product: Product;
  quantity: number;
}

const EMPTY_STORE: Store = {
  id: '', organizationId: '', name: '', wilaya: '', commune: '', phone: '',
  warehouseId: '', registerId: '', clickAndCollectEnabled: false,
};

const ROLE_SPACE_TITLE: Record<ActorRole, string> = {
  owner: 'Dirigeant · Gestion',
  admin: 'Admin · Configuration',
  manager: 'Gérant · Magasin',
  cashier: 'Vendeur · Caisse POS',
  courier: 'Livreur · Tournée COD',
  customer: 'Compte Client',
  guest: 'Boutique Publique',
};


// Database-backed purchasing read models; local state is updated only after RPC success.
function mapSupplierRows(rows: Array<Record<string, unknown>>): Supplier[] {
  return rows.map((row) => ({
    id: String(row.id),
    organizationId: String(row.organization_id),
    name: String(row.name || ''),
    contactName: String(row.contact_name || ''),
    phone: String(row.phone || ''),
    email: String(row.email || ''),
    wilaya: String(row.wilaya || (row.address && typeof row.address === 'object' && !Array.isArray(row.address)
      ? (row.address as Record<string, unknown>).wilaya || ''
      : '')),
    nif: typeof row.tax_number === 'string' ? row.tax_number : undefined,
    isActive: row.is_active === true,
    updatedAt: typeof row.updated_at === 'string' ? row.updated_at : undefined,
  }));
}

function mapPurchaseOrderRows(
  rows: Array<Record<string, unknown>>,
  suppliers: Supplier[],
): PurchaseOrder[] {
  return rows.map((row) => {
    const lineRows = Array.isArray(row.purchase_order_lines)
      ? row.purchase_order_lines as Array<Record<string, unknown>>
      : [];
    const supplier = suppliers.find((item) => item.id === String(row.supplier_id));
    return {
      id: String(row.id),
      poNumber: String(row.order_number || ''),
      organizationId: String(row.organization_id),
      storeId: String(row.store_id || ''),
      warehouseId: String(row.warehouse_id || ''),
      supplierId: String(row.supplier_id),
      supplierName: supplier?.name || '',
      status: String(row.status || 'draft') as PurchaseOrder['status'],
      lines: lineRows.map((line) => ({
        id: String(line.id),
        variantId: typeof line.variant_id === 'string' ? line.variant_id : undefined,
        productId: String(line.product_id),
        snapshotName: String(line.description_snapshot || ''),
        snapshotSku: String(line.sku_snapshot || ''),
        quantity: Number(line.quantity_ordered || 0),
        receivedQuantity: Number(line.quantity_received || 0),
        unitCostMinor: Number(line.unit_cost_minor || 0),
      })),
      totalCostMinor: Number(row.total_minor || 0),
      createdByUid: String(row.created_by || ''),
      createdAt: String(row.created_at || ''),
      note: typeof row.notes === 'string' ? row.notes : undefined,
      updatedAt: typeof row.updated_at === 'string' ? row.updated_at : undefined,
      cancellationReason: typeof row.cancellation_reason === 'string' ? row.cancellation_reason : undefined,
      cancelledAt: typeof row.cancelled_at === 'string' ? row.cancelled_at : undefined,
    };
  });
}

function mapStockMovementRows(rows: Array<Record<string, unknown>>): StockMovement[] {
  return rows.map((row) => ({
    id: String(row.id),
    organizationId: String(row.organization_id),
    warehouseId: String(row.warehouse_id),
    productId: String(row.product_id),
    delta: Number(row.quantity_delta),
    reason: String(row.movement_type) as StockMovement['reason'],
    referenceType: row.source_type === 'pos_sale' ? 'pos_sale'
      : row.source_type === 'web_order' ? 'web_order'
      : row.source_type === 'return' ? 'return' : 'manual',
    referenceId: String(row.source_id || ''),
    actorUid: String(row.actor_uid || ''),
    idempotencyKey: String(row.idempotency_key || ''),
    createdAt: String(row.occurred_at || ''),
  }));
}

function mapDeliveryZoneRows(
  rows: Array<Record<string, unknown>>,
  organizationId: string,
  storeIds: string[],
): DeliveryZone[] {
  const mapped = rows.map((row) => ({
    id: String(row.id),
    organizationId: String(row.organization_id || organizationId),
    storeId: '',
    wilaya: Array.isArray(row.regions) && typeof row.regions[0] === 'string' ? row.regions[0] : String(row.name || ''),
    commune: Array.isArray(row.regions) && typeof row.regions[1] === 'string' ? row.regions[1] : 'Toutes communes',
    feeMinor: Number(row.price_minor || 0),
    freeThresholdMinor: row.free_threshold_minor == null ? null : Number(row.free_threshold_minor),
    minOrderMinor: Number(row.min_order_minor || 0),
    estimatedDelayLabel: String(row.estimated_delay_label || '1–3 jours'),
    isActive: row.is_active === true,
  }));
  return storeIds.flatMap((storeId) => mapped.map((zone) => ({ ...zone, storeId })));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function getPersistentBrowserDeviceId(): string {
  const storageKey = 'pos:browser-device-id';
  try {
    const existing = window.localStorage.getItem(storageKey);
    if (existing) return existing;
    const created = crypto.randomUUID();
    window.localStorage.setItem(storageKey, created);
    return created;
  } catch {
    return `web-${crypto.randomUUID()}`;
  }
}

function mapShopBrandConfig(value: unknown, organizationName: string): ShopBrandConfig {
  const root = isRecord(value) ? value : {};
  const brand = isRecord(root.shop_brand) ? root.shop_brand : root;
  const readText = (key: string, fallback = '') =>
    typeof brand[key] === 'string' ? (brand[key] as string) : fallback;
  return {
    shopName: readText('shopName', organizationName).trim() || organizationName,
    tagline: readText('tagline'),
    headerTitle: readText('headerTitle'),
    headerSubtitle: readText('headerSubtitle'),
    logoUrl: readText('logoUrl'),
    wilaya: readText('wilaya'),
    commune: readText('commune'),
    address: readText('address'),
    phone: readText('phone'),
    email: readText('email'),
    nif: readText('nif'),
    rc: readText('rc'),
    receiptHeaderNote: readText('receiptHeaderNote'),
    receiptFooterNote: readText('receiptFooterNote'),
    showLogoOnReceipt: brand.showLogoOnReceipt === true,
    updatedAt: readText('updatedAt'),
  };
}

export default function App() {
  const { organizationId, user: authUser, membership, memberships, setOrganizationId } = useOrganizationContext();
  const roleKey: ActorRole = membership.role;
  const [space, setSpace] = useState<AppSpace>(getDefaultSpaceForRole(membership.role));
  const [storeId, setStoreId] = useState<string>('');
  const [stores, setStores] = useState<Store[]>([]);
  const [lang, setLang] = useState<LanguageCode>(() => {
    try {
      const saved = localStorage.getItem('pos.device-preferences.v1');
      if (saved) {
        const preferences = JSON.parse(saved) as { language?: unknown };
        if (preferences.language === 'fr' || preferences.language === 'ar' || preferences.language === 'en') {
          return preferences.language;
        }
      }
    } catch {
      // Corrupt or unavailable local storage must not prevent application startup.
    }
    return 'fr';
  });
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('pos.device-preferences.v1');
      if (saved) {
        const preferences = JSON.parse(saved) as { darkMode?: unknown };
        if (typeof preferences.darkMode === 'boolean') return preferences.darkMode;
      }
    } catch {
      // Corrupt or unavailable local storage must not prevent application startup.
    }
    return false;
  });
  const [isOnline, setIsOnline] = useState<boolean>(() => typeof navigator === 'undefined' ? true : navigator.onLine);
  const [trackingToken, setTrackingToken] = useState<string>('');
  const [isCartOpen, setIsCartOpen] = useState<boolean>(false);
  const [backofficeTab, setBackofficeTab] = useState<BackofficeTab>('dashboard');
  const [courierTab, setCourierTab] = useState<CourierFilterTab>('active');
  const [posMode, setPosMode] = useState<'grid' | 'tickets'>('grid');
  const [posActionRequest, setPosActionRequest] = useState<{ type: PosBottomAction; seq: number } | null>(null);
  const [shopConfig, setShopConfig] = useState<ShopBrandConfig>(DEFAULT_SHOP_CONFIG);
  const [shopOrganizationName, setShopOrganizationName] = useState('');
  const [accountOpen, setAccountOpen] = useState(false);
  const [contactOpen, setContactOpen] = useState(false);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [workspaceLoadError, setWorkspaceLoadError] = useState<string | null>(null);

  useEffect(() => {
    const updateNetworkState = () => setIsOnline(navigator.onLine);
    window.addEventListener('online', updateNetworkState);
    window.addEventListener('offline', updateNetworkState);
    return () => {
      window.removeEventListener('online', updateNetworkState);
      window.removeEventListener('offline', updateNetworkState);
    };
  }, []);

  // Persistent operational state
  const [products, setProducts] = useState<Product[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovement[]>([]);
  const [sessions, setSessions] = useState<RegisterSession[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [orders, setOrders] = useState<WebOrder[]>([]);
  const [collections, setCollections] = useState<CodCollection[]>([]);
  const [reconciliations, setReconciliations] = useState<CourierReconciliation[]>([]);
  const [returns, setReturns] = useState<ReturnRecord[]>([]);
  const [outbox, setOutbox] = useState<OutboxEvent[]>([]);
  const [zones, setZones] = useState<DeliveryZone[]>([]);
  const [members, setMembers] = useState<OrganizationMember[]>([]);
  const [organizationInvitations, setOrganizationInvitations] = useState<OrganizationInvitation[]>([]);
  const [customerAddresses, setCustomerAddresses] = useState<CustomerAddress[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [workspaceRefreshToken, setWorkspaceRefreshToken] = useState(0);
  const refreshWorkspace = useCallback(async () => {
    setWorkspaceRefreshToken((current) => current + 1);
  }, []);

  useEffect(() => {
    setStoreId('');
    setSpace(getDefaultSpaceForRole(membership.role));
    setBackofficeTab('dashboard');
    setCourierTab('active');
    setCart([]);
    setShopConfig(DEFAULT_SHOP_CONFIG);
    setShopOrganizationName('');
  }, [organizationId, membership.role]);

  useEffect(() => {
    let active = true;

    async function loadWorkspace() {
      const [
        storesResult,
        warehousesResult,
        registersResult,
        productsResult,
        suppliersResult,
        purchaseOrdersResult,
        membersResult,
        memberStoreScopesResult,
        zonesResult,
        movementsResult,
        sessionsResult,
        salesResult,
        webOrdersResult,
        webOrderLinesResult,
        webTrackingEventsResult,
        codCollectionsResult,
        courierReconciliationsResult,
        organizationSettingsResult,
      ] = await Promise.all([
        supabase.from('stores').select('id, organization_id, name, phone, address').eq('organization_id', organizationId).eq('status', 'active').is('deleted_at', null).order('name').range(0, 99),
        supabase.from('warehouses').select('id, store_id').eq('organization_id', organizationId).eq('status', 'active').range(0, 199),
        supabase.from('registers').select('id, store_id').eq('organization_id', organizationId).eq('status', 'active').range(0, 199),
        supabase.from('products').select('*').eq('organization_id', organizationId).eq('is_active', true).is('deleted_at', null).order('name').range(0, 199),
        supabase.from('suppliers').select('*').eq('organization_id', organizationId).order('name').range(0, 99),
        supabase.from('purchase_orders').select('*, purchase_order_lines(*)').eq('organization_id', organizationId).order('created_at', { ascending: false }).range(0, 199),
        supabase.from('organization_members').select('id, organization_id, firebase_uid, display_name, email, role, status, is_active, max_discount_bps, max_refund_minor, updated_at').eq('organization_id', organizationId).range(0, 199),
        supabase.from('member_store_scopes').select('member_id, store_id').eq('organization_id', organizationId).range(0, 4999),
        supabase.from('delivery_zones').select('*').eq('organization_id', organizationId).order('name').range(0, 99),
        supabase.from('stock_movements').select('*').eq('organization_id', organizationId).order('occurred_at', { ascending: false }).range(0, 199),
        supabase.from('register_sessions').select('*').eq('organization_id', organizationId).order('opened_at', { ascending: false }).range(0, 199),
        supabase.from('sales').select('*, sale_lines(*)').eq('organization_id', organizationId).eq('status', 'completed').order('created_at', { ascending: false }).range(0, 199),
        supabase.from('web_orders').select('*').eq('organization_id', organizationId).order('created_at', { ascending: false }).range(0, 199),
        supabase.from('web_order_lines').select('*').eq('organization_id', organizationId).range(0, 999),
        supabase.from('web_order_tracking_events').select('*').eq('organization_id', organizationId).order('occurred_at').range(0, 1999),
        supabase.from('cod_collections').select('*').eq('organization_id', organizationId).order('collected_at', { ascending: false }).range(0, 499),
        supabase.from('courier_reconciliations').select('*').eq('organization_id', organizationId).order('created_at', { ascending: false }).range(0, 199),
        supabase.rpc('pos_get_shop_brand_settings', { p_organization_id: organizationId }),
      ]);

      // A courier must not be blocked by unrelated back-office/POS reads.
      // Keep only the datasets required to resolve the courier profile and delivery route.
      const requiredReadErrors = roleKey === 'courier'
        ? [
            storesResult.error, membersResult.error, memberStoreScopesResult.error,
            zonesResult.error, webOrdersResult.error, webOrderLinesResult.error,
            webTrackingEventsResult.error, codCollectionsResult.error, courierReconciliationsResult.error,
          ]
        : [
            storesResult.error, warehousesResult.error, registersResult.error, productsResult.error,
            suppliersResult.error, purchaseOrdersResult.error, membersResult.error, memberStoreScopesResult.error, zonesResult.error, movementsResult.error,
            sessionsResult.error, salesResult.error, webOrdersResult.error,
            webOrderLinesResult.error, webTrackingEventsResult.error, codCollectionsResult.error, courierReconciliationsResult.error,
          ];
      const failed = requiredReadErrors.find(Boolean);
      if (failed) {
        const message = failed.message || 'Lecture Supabase impossible.';
        console.error('Supabase workspace read failed:', message);
        if (active) setWorkspaceLoadError(`Chargement de votre espace impossible : ${message}`);
        return;
      }
      if (active) setWorkspaceLoadError(null);
      if (!active) return;

      if (organizationSettingsResult.error || !organizationSettingsResult.data) {
        // Keep the current tenant identity even if optional branding settings are unavailable.
        // A global demo brand must never leak into another organization's header.
        setShopOrganizationName(membership.organizationName);
        setShopConfig({ ...DEFAULT_SHOP_CONFIG, shopName: membership.organizationName });
        if (organizationSettingsResult.error) {
          console.warn('Shop brand settings unavailable:', organizationSettingsResult.error.message);
        }
      } else {
        const shopSettingsPayload = isRecord(organizationSettingsResult.data) ? organizationSettingsResult.data : {};
        const organizationName = typeof shopSettingsPayload.organization_name === 'string'
          ? shopSettingsPayload.organization_name
          : '';
        setShopOrganizationName(organizationName);
        setShopConfig(mapShopBrandConfig(shopSettingsPayload, organizationName));
      }

      const warehouses = warehousesResult.data || [];
      const registers = registersResult.data || [];
      const nextStores: Store[] = (storesResult.data || []).map((row) => {
        const address = row.address && typeof row.address === 'object' && !Array.isArray(row.address)
          ? row.address as Record<string, unknown>
          : {};
        return {
          id: row.id,
          organizationId: row.organization_id,
          name: row.name,
          wilaya: typeof address.wilaya === 'string' ? address.wilaya : '',
          commune: typeof address.commune === 'string' ? address.commune : '',
          phone: row.phone || '',
          warehouseId: warehouses.find((item) => item.store_id === row.id)?.id || '',
          registerId: registers.find((item) => item.store_id === row.id)?.id || '',
          clickAndCollectEnabled: address.click_and_collect_enabled === true,
        };
      });
      setStores(nextStores);
      setStoreId((current) => current && nextStores.some((store) => store.id === current) ? current : nextStores[0]?.id || '');

      setProducts((productsResult.data || []).map((row) => {
        const metadata = row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
          ? row.metadata as Record<string, unknown>
          : {};
        return {
          id: row.id,
          organizationId: row.organization_id,
          sku: row.sku,
          barcode: row.barcode || '',
          name: row.name,
          nameAr: typeof metadata.name_ar === 'string' ? metadata.name_ar : '',
          category: row.category || '',
          description: row.description || '',
          unit: row.unit,
          unitPriceMinor: row.unit_price_minor,
          costPriceMinor: row.cost_price_minor,
          taxBps: row.tax_bps,
          imageUrl: typeof metadata.image_url === 'string' ? metadata.image_url : undefined,
          imageLicenseSource: typeof metadata.image_license_source === 'string' ? metadata.image_license_source : undefined,
          isExactPhoto: metadata.is_exact_photo === true,
          allowOfflineSale: row.allow_offline_sale,
          isPublic: row.is_public,
          version: row.version,
        };
      }));

      const supplierRows = mapSupplierRows((suppliersResult.data || []) as unknown as Array<Record<string, unknown>>);
      setSuppliers(supplierRows);
      setPurchaseOrders(mapPurchaseOrderRows(
        (purchaseOrdersResult.data || []) as unknown as Array<Record<string, unknown>>,
        supplierRows,
      ));

      const memberScopeRows = memberStoreScopesResult.data || [];
      setMembers((membersResult.data || []).map((row) => ({
        id: row.id,
        organizationId: row.organization_id,
        authUserId: row.firebase_uid,
        displayName: row.display_name || '',
        email: row.email || '',
        role: row.role as StaffRole,
        storeIds: memberScopeRows.filter((scope) => scope.member_id === row.id).map((scope) => scope.store_id),
        maxDiscountBps: row.max_discount_bps,
        maxRefundMinor: row.max_refund_minor,
        isActive: row.is_active === true && row.status === 'active',
        updatedAt: row.updated_at,
      })));

      setZones(mapDeliveryZoneRows(
        (zonesResult.data || []) as unknown as Array<Record<string, unknown>>,
        organizationId,
        nextStores.map((store) => store.id),
      ));

      setStockMovements(mapStockMovementRows((movementsResult.data || []) as unknown as Array<Record<string, unknown>>));

      const memberRows = membersResult.data || [];
      setSessions((sessionsResult.data || []).map((row) => ({
        id: row.id,
        organizationId: row.organization_id,
        storeId: row.store_id,
        registerId: row.register_id,
        openedByUid: row.opened_by,
        openedByName: memberRows.find((member) => member.firebase_uid === row.opened_by)?.display_name || '',
        openingCashMinor: row.opening_cash_minor,
        closingCashMinor: row.closing_cash_minor ?? undefined,
        expectedCashMinor: row.expected_cash_minor ?? undefined,
        varianceMinor: row.closing_cash_minor != null && row.expected_cash_minor != null ? row.closing_cash_minor - row.expected_cash_minor : undefined,
        status: row.status as RegisterSession['status'],
        openedAt: row.opened_at,
        closedAt: row.closed_at ?? undefined,
      })));

      const saleRows = (salesResult.data || []) as unknown as Array<Record<string, unknown>>;
      setSales(saleRows.map((row) => {
        const snapshot = row.customer_snapshot && typeof row.customer_snapshot === 'object'
          ? row.customer_snapshot as Record<string, unknown>
          : {};
        const lineRows = Array.isArray(row.sale_lines) ? row.sale_lines as Array<Record<string, unknown>> : [];
        const cashierUid = String(row.created_by || '');
        const cashierName = memberRows.find((member) => member.firebase_uid === cashierUid)?.display_name || '';
        const paymentMethod = snapshot.payment_method === 'card' || snapshot.payment_method === 'mixed' ? snapshot.payment_method : 'cash';
        const rawCash = snapshot.cash_amount_minor;
        const rawCard = snapshot.card_amount_minor;
        const cashAmountMinor = paymentMethod === 'mixed' && rawCash !== undefined && Number.isInteger(Number(rawCash)) ? Number(rawCash) : undefined;
        const cardAmountMinor = paymentMethod === 'mixed' && rawCard !== undefined && Number.isInteger(Number(rawCard)) ? Number(rawCard) : undefined;
        return {
          id: String(row.id),
          receiptNumber: String(row.sale_number),
          organizationId: String(row.organization_id),
          storeId: String(row.store_id),
          registerId: String(row.register_id || ''),
          sessionId: String(row.register_session_id || ''),
          cashierUid,
          cashierName,
          customerId: typeof row.customer_id === 'string' ? row.customer_id : undefined,
          customerName: typeof snapshot.name === 'string' ? snapshot.name : undefined,
          currency: 'DZD' as const,
          paymentMethod,
          amountTenderedMinor: Number(snapshot.amount_tendered_minor ?? row.total_minor),
          ...(cashAmountMinor !== undefined && cardAmountMinor !== undefined ? { cashAmountMinor, cardAmountMinor } : {}),
          changeDueMinor: Number(snapshot.change_due_minor ?? 0),
          subtotalMinor: Number(row.subtotal_minor),
          discountMinor: Number(row.discount_minor),
          taxMinor: Number(row.tax_minor),
          totalMinor: Number(row.total_minor),
          status: 'completed' as const,
          immutable: true as const,
          idempotencyKey: String(row.idempotency_key),
          payloadHash: typeof row.notes === 'string' ? row.notes.replace(/^pos-payload:/, '') : '',
          lines: lineRows.map((line) => ({
            id: String(line.id),
            productId: String(line.product_id || ''),
            snapshotName: String(line.name_snapshot),
            snapshotSku: String(line.sku_snapshot || ''),
            unitPriceMinor: Number(line.unit_price_minor),
            quantity: Number(line.quantity),
            lineTotalMinor: Number(line.line_total_minor),
          })) as Sale['lines'],
          finalizedAt: String(row.finalized_at || row.created_at),
          syncState: 'synced' as const,
        };
      }));

      const webOrderLines = (webOrderLinesResult.data || []) as Array<Record<string, unknown>>;
      const trackingRows = (webTrackingEventsResult.data || []) as Array<Record<string, unknown>>;
      const courierName = (uid: string) => memberRows.find((member) => member.firebase_uid === uid)?.display_name || '';
      const mappedOrders = ((webOrdersResult.data || []) as Array<Record<string, unknown>>).map((row) => {
        const customer = row.customer_snapshot && typeof row.customer_snapshot === 'object'
          ? row.customer_snapshot as Record<string, unknown> : {};
        const address = row.address_snapshot && typeof row.address_snapshot === 'object'
          ? row.address_snapshot as Record<string, unknown> : {};
        const assignedUid = typeof row.assigned_courier_uid === 'string' ? row.assigned_courier_uid : undefined;
        const orderId = String(row.id);
        return {
          id: orderId,
          orderNumber: String(row.order_number),
          trackingToken: '',
          organizationId: String(row.organization_id),
          storeId: String(row.store_id || ''),
          customerUid: typeof row.customer_uid === 'string' ? row.customer_uid : undefined,
          customerName: String(customer.name || ''),
          customerPhone: String(customer.phone || address.phone || ''),
          wilaya: String(address.wilaya || ''),
          commune: String(address.commune || ''),
          addressLine: String(address.address_line || ''),
          landmark: typeof address.landmark === 'string' ? address.landmark : undefined,
          fulfillmentMode: row.fulfillment_mode === 'click_and_collect' ? 'click_and_collect' as const : 'home_delivery' as const,
          paymentMethod: 'cash_on_delivery' as const,
          orderStatus: String(row.status) as OrderStatus,
          deliveryStatus: String(row.delivery_status) as DeliveryStatus,
          paymentStatus: String(row.payment_status) as WebOrder['paymentStatus'],
          assignedCourierUid: assignedUid,
          assignedCourierName: assignedUid ? courierName(assignedUid) : undefined,
          subtotalMinor: Number(row.subtotal_minor),
          discountMinor: Number(row.discount_minor),
          taxMinor: Number(row.tax_minor || 0),
          requiresInvoice: row.requires_invoice === true || Number(row.tax_minor || 0) > 0,
          deliveryFeeMinor: Number(row.delivery_fee_minor ?? row.shipping_minor),
          totalMinor: Number(row.total_minor),
          codCollectedMinor: Number(row.cod_collected_minor || 0),
          currency: 'DZD' as const,
          lines: webOrderLines.filter((line) => line.order_id === orderId).map((line) => ({
            id: String(line.id),
            productId: String(line.product_id || ''),
            snapshotName: String(line.name_snapshot),
            snapshotSku: String(line.sku_snapshot || ''),
            unitPriceMinor: Number(line.unit_price_minor),
            quantity: Number(line.quantity),
            lineTotalMinor: Number(line.line_total_minor),
          })),
          timeline: trackingRows.filter((event) => event.order_id === orderId).map((event, index) => ({
            id: String(event.id || `${orderId}-event-${index}`),
            timestamp: String(event.occurred_at),
            actorUid: String(event.actor_uid || ''),
            actorName: courierName(String(event.actor_uid || '')),
            dimension: event.event_type === 'delivery_status_changed' ? 'delivery' as const : 'order' as const,
            fromState: '',
            toState: String(event.delivery_status || event.order_status),
            note: String(event.description || ''),
          })),
          attempts: [],
          deliveryOtp: '',
          idempotencyKey: String(row.idempotency_key),
          createdAt: String(row.created_at),
          updatedAt: String(row.updated_at),
          syncState: 'synced' as const,
        };
      });
      setOrders(mappedOrders);
      const ordersById = new Map(mappedOrders.map((order) => [order.id, order]));
      const mappedCollections = await Promise.all(((codCollectionsResult.data || []) as Array<Record<string, unknown>>).map(async (row) => {
        const courierUid = String(row.courier_uid || '');
        const orderId = String(row.order_id || '');
        const signatureStoragePath = typeof row.signature_storage_path === 'string' ? row.signature_storage_path : undefined;
        let signatureUrl: string | undefined;
        if (signatureStoragePath && courierUid === authUser.id) {
          const { data: signedProof } = await supabase.storage.from('delivery-proofs').createSignedUrl(signatureStoragePath, 3600);
          signatureUrl = signedProof?.signedUrl;
        }
        return {
          id: String(row.id),
          organizationId: String(row.organization_id),
          storeId: String(row.store_id || ''),
          orderId,
          orderNumber: ordersById.get(orderId)?.orderNumber || '',
          courierUid,
          courierName: courierName(courierUid),
          deviceId: String(row.device_id || ''),
          amountMinor: Number(row.amount_minor || 0),
          idempotencyKey: String(row.idempotency_key || ''),
          payloadHash: String(row.payload_hash || ''),
          reconciled: row.reconciliation_id != null,
          reconciliationId: typeof row.reconciliation_id === 'string' ? row.reconciliation_id : undefined,
          collectedAt: String(row.collected_at || ''),
          recipientName: typeof row.recipient_name === 'string' ? row.recipient_name : undefined,
          signatureStoragePath,
          signatureUrl,
        };
      }));
      setCollections(mappedCollections);
      setReconciliations(((courierReconciliationsResult.data || []) as Array<Record<string, unknown>>).map((row) => {
        const courierUid = String(row.courier_uid || '');
        return {
          id: String(row.id),
          organizationId: String(row.organization_id),
          storeId: String(row.store_id),
          courierUid,
          courierName: courierName(courierUid),
          expectedMinor: Number(row.expected_minor || 0),
          handedOverMinor: Number(row.handed_over_minor || 0),
          varianceMinor: Number(row.variance_minor || 0),
          justification: typeof row.justification === 'string' ? row.justification : undefined,
          verifiedByUid: String(row.verified_by_uid || ''),
          collectionIds: Array.isArray(row.collection_ids) ? row.collection_ids.map(String) : [],
          createdAt: String(row.created_at || ''),
        };
      }));
    }

    void loadWorkspace();
    const channel = supabase.channel(`workspace:${organizationId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'stores', filter: `organization_id=eq.${organizationId}` }, () => void loadWorkspace())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'products', filter: `organization_id=eq.${organizationId}` }, () => void loadWorkspace())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'suppliers', filter: `organization_id=eq.${organizationId}` }, () => void loadWorkspace())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'web_orders', filter: `organization_id=eq.${organizationId}` }, () => void loadWorkspace())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'web_order_tracking_events', filter: `organization_id=eq.${organizationId}` }, () => void loadWorkspace())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'cod_collections', filter: `organization_id=eq.${organizationId}` }, () => void loadWorkspace())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'courier_reconciliations', filter: `organization_id=eq.${organizationId}` }, () => void loadWorkspace())
      .subscribe();

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [organizationId, roleKey, workspaceRefreshToken]);

  useEffect(() => {
    try {
      localStorage.setItem('pos.device-preferences.v1', JSON.stringify({
        language: lang,
        darkMode,
      }));
    } catch (cause) {
      console.warn('Impossible de sauvegarder les préférences locales du poste :', cause);
    }
  }, [lang, darkMode]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  // Enforce strict space isolation when switching roles
  useEffect(() => {
    if (!canAccessSpace(roleKey, space)) {
      setSpace(getDefaultSpaceForRole(roleKey));
    }
  }, [roleKey, space]);

  const t = getTranslations(lang);
  const activeStore = stores.find((s) => s.id === storeId) || stores[0] || EMPTY_STORE;
  const customerProfile = useMemo(
    () => ({ id: authUser.id, authUserId: authUser.id, displayName: String(authUser.user_metadata?.full_name || authUser.user_metadata?.name || authUser.email || ''), phone: '', email: authUser.email || '', addresses: customerAddresses }),
    [authUser, customerAddresses],
  );
  const activeStaffMember = useMemo(() => (
    members.find((member) => member.authUserId === authUser.id && member.role === roleKey && member.isActive) || null
  ), [members, roleKey, authUser.id]);

  async function refreshOrganizationInvitations(): Promise<void> {
    if (!activeStaffMember || !['owner','admin'].includes(activeStaffMember.role)) {
      setOrganizationInvitations([]);
      return;
    }
    const { data, error } = await supabase.rpc('pos_list_organization_invitations', {
      p_organization_id: organizationId,
    });
    if (error) throw new Error(error.message || 'Chargement des invitations impossible.');
    const rows: Array<Record<string, unknown>> = Array.isArray(data)
      ? (data.filter(isRecord) as Array<Record<string, unknown>>)
      : [];
    setOrganizationInvitations(rows.map((row) => ({
      id: String(row.id || ''),
      email: String(row.email || ''),
      role: String(row.role || 'cashier') as StaffRole,
      storeIds: Array.isArray(row.store_ids) ? row.store_ids.filter((id): id is string => typeof id === 'string') : [],
      maxDiscountBps: Number(row.max_discount_bps || 0),
      maxRefundMinor: Number(row.max_refund_minor || 0),
      expiresAt: String(row.expires_at || ''),
      acceptedAt: typeof row.accepted_at === 'string' ? row.accepted_at : undefined,
      revokedAt: typeof row.revoked_at === 'string' ? row.revoked_at : undefined,
      createdAt: String(row.created_at || ''),
      status: String(row.status || 'pending') as OrganizationInvitation['status'],
    })));
  }

  useEffect(() => {
    let active = true;
    if (!activeStaffMember || !['owner','admin'].includes(activeStaffMember.role)) {
      setOrganizationInvitations([]);
      return () => { active = false; };
    }
    void supabase.rpc('pos_list_organization_invitations', { p_organization_id: organizationId })
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          setOrganizationInvitations([]);
          return;
        }
        const rows: Array<Record<string, unknown>> = Array.isArray(data)
      ? (data.filter(isRecord) as Array<Record<string, unknown>>)
      : [];
        setOrganizationInvitations(rows.map((row) => ({
          id: String(row.id || ''),
          email: String(row.email || ''),
          role: String(row.role || 'cashier') as StaffRole,
          storeIds: Array.isArray(row.store_ids) ? row.store_ids.filter((id): id is string => typeof id === 'string') : [],
          maxDiscountBps: Number(row.max_discount_bps || 0),
          maxRefundMinor: Number(row.max_refund_minor || 0),
          expiresAt: String(row.expires_at || ''),
          acceptedAt: typeof row.accepted_at === 'string' ? row.accepted_at : undefined,
          revokedAt: typeof row.revoked_at === 'string' ? row.revoked_at : undefined,
          createdAt: String(row.created_at || ''),
          status: String(row.status || 'pending') as OrganizationInvitation['status'],
        })));
      });
    return () => { active = false; };
  }, [activeStaffMember, organizationId]);

  const activeSession = useMemo(() => {
    return sessions.find((s) => s.storeId === activeStore.id && s.status === 'open') || null;
  }, [sessions, activeStore.id]);

  const pendingOutboxCount = outbox.filter((e) => e.status === 'pending').length;
  const cartCount = cart.reduce((sum, i) => sum + i.quantity, 0);
  const storeSalesCount = useMemo(
    () => sales.filter((s) => s.storeId === activeStore.id).length,
    [sales, activeStore.id],
  );
  const courierCounts = useMemo(() => {
    const mine = activeStaffMember?.role === 'courier'
      ? orders.filter((o) => o.assignedCourierUid === activeStaffMember.authUserId)
      : [];
    return {
      active: mine.filter((o) => !['delivered', 'returned_to_store', 'delivery_failed'].includes(o.deliveryStatus)).length,
      delivered: mine.filter((o) => o.deliveryStatus === 'delivered').length,
      failed: mine.filter((o) => o.deliveryStatus === 'delivery_failed' || o.attempts.some((a) => a.outcome === 'failed')).length,
    };
  }, [orders, activeStaffMember]);

  function handleAddToCart(product: Product, qty: number = 1) {
    const safeDelta = clampPositiveCartQuantity(qty);
    setCart((prev) => {
      const existing = prev.find((i) => i.product.id === product.id);
      if (existing) {
        return prev.map((i) =>
          i.product.id === product.id
            ? { ...i, quantity: clampPositiveCartQuantity(i.quantity + safeDelta) }
            : i,
        );
      }
      return [...prev, { product, quantity: safeDelta }];
    });
  }

  function handleUpdateCartQty(productId: string, qty: number) {
    if (!Number.isFinite(qty) || qty <= 0) {
      setCart((prev) => prev.filter((i) => i.product.id !== productId));
      return;
    }
    const safeQty = clampPositiveCartQuantity(qty);
    setCart((prev) => prev.map((i) => (i.product.id === productId ? { ...i, quantity: safeQty } : i)));
  }

  async function handlePlaceWebOrder(payload: {
    customerName: string;
    customerPhone: string;
    wilaya: string;
    commune: string;
    addressLine: string;
    landmark?: string;
    fulfillmentMode: 'home_delivery';
    requiresInvoice?: boolean;
    idempotencyKey: string;
    trackingToken: string;
  }): Promise<WebOrder> {
    if (!authUser?.id) throw new Error('Connectez-vous avec votre compte client avant de valider la commande.');
    if (!isOnline) throw new Error('Une connexion Internet est requise pour enregistrer la commande. Votre panier est conservé.');
    if (!organizationId || !activeStore.id) throw new Error('Boutique indisponible. Rechargez la page puis réessayez.');
    if (cart.length === 0) throw new Error('Votre panier est vide.');

    const requiresInvoice = payload.requiresInvoice === true;
    const request = {
      organization_id: organizationId,
      store_id: activeStore.id,
      customer_name: payload.customerName,
      customer_phone: payload.customerPhone,
      wilaya: payload.wilaya,
      commune: payload.commune,
      address_line: payload.addressLine,
      landmark: payload.landmark || null,
      fulfillment_mode: payload.fulfillmentMode,
      requires_invoice: requiresInvoice,
      idempotency_key: payload.idempotencyKey,
      tracking_token: payload.trackingToken,
      items: cart.map((item) => ({
        product_id: item.product.id,
        quantity: item.quantity,
      })),
    };
    const { data, error } = await supabase.rpc('pos_create_web_order', { p_request: request });
    if (error) {
      const message = error.message || 'Erreur Supabase pendant la création de la commande.';
      if (message.includes('customer_authentication_required')) {
        throw new Error('La session client a expiré. Reconnectez-vous puis réessayez.');
      }
      if (message.includes('delivery_zone_unavailable')) {
        throw new Error('Cette wilaya n’est pas desservie par la boutique.');
      }
      if (message.includes('insufficient_stock')) {
        throw new Error('Stock insuffisant pour un ou plusieurs articles. Actualisez le catalogue avant de réessayer.');
      }
      if (message.includes('public_product_unavailable')) {
        throw new Error('Un article du panier n’est plus disponible. Actualisez le catalogue.');
      }
      if (message.includes('idempotency_key_payload_conflict') || message.includes('tracking_token_mismatch')) {
        throw new Error('La tentative précédente ne correspond plus au panier. Ne relancez pas une nouvelle commande ; contactez le magasin avec les informations de votre panier.');
      }
      throw new Error(message);
    }
    const result = data as Record<string, unknown> | null;
    if (!result || typeof result.order_id !== 'string' || typeof result.order_number !== 'string'
      || typeof result.tracking_token !== 'string' || result.tracking_token !== payload.trackingToken
      || typeof result.delivery_otp !== 'string' || !/^\d{4}$/.test(result.delivery_otp)) {
      throw new Error('Réponse de commande incomplète. Conservez votre panier et réessayez avec la même session.');
    }

    const createdAt = new Date().toISOString();
    const order: WebOrder = {
      id: result.order_id,
      orderNumber: result.order_number,
      trackingToken: result.tracking_token,
      organizationId,
      storeId: activeStore.id,
      customerUid: authUser.id,
      customerName: payload.customerName.trim(),
      customerPhone: payload.customerPhone.trim(),
      wilaya: payload.wilaya,
      commune: payload.commune,
      addressLine: payload.addressLine,
      landmark: payload.landmark,
      fulfillmentMode: 'home_delivery',
      paymentMethod: 'cash_on_delivery',
      orderStatus: 'placed',
      deliveryStatus: 'not_scheduled',
      paymentStatus: 'pending_collection',
      subtotalMinor: Number(result.subtotal_minor || 0),
      discountMinor: 0,
      taxMinor: Number(result.tax_minor || 0),
      requiresInvoice: result.requires_invoice === true || Number(result.tax_minor || 0) > 0 || requiresInvoice,
      deliveryFeeMinor: Number(result.shipping_minor || 0),
      totalMinor: Number(result.total_minor || 0),
      codCollectedMinor: 0,
      currency: 'DZD',
      lines: cart.map((item) => ({
        id: `${result.order_id}:${item.product.id}`,
        productId: item.product.id,
        snapshotName: item.product.name,
        snapshotSku: item.product.sku,
        unitPriceMinor: item.product.unitPriceMinor,
        quantity: item.quantity,
        lineTotalMinor: Math.round(item.product.unitPriceMinor * item.quantity),
      })),
      timeline: [],
      attempts: [],
      deliveryOtp: '',
      idempotencyKey: String(result.idempotency_key || payload.idempotencyKey),
      createdAt,
      updatedAt: createdAt,
      syncState: 'synced',
    };
    setOrders((previous) => [order, ...previous.filter((item) => item.id !== order.id)]);
    return order;
  }

  async function handleOpenSession(openingCashMinor: number) {
    if (!activeStaffMember || !activeStore.id || !activeStore.registerId) {
      throw new Error('Magasin, caisse et membre actif requis pour ouvrir une session.');
    }
    const newSession = await openRegisterSession({
      organizationId,
      storeId: activeStore.id,
      registerId: activeStore.registerId,
      openingCashMinor,
      actorName: activeStaffMember.displayName,
    });
    setSessions((prev) => [newSession, ...prev.filter((session) => session.id !== newSession.id)]);
  }

  async function handleCloseSession(closingCashMinor: number, _varianceNote?: string) {
    if (!activeSession) throw new Error('Aucune session de caisse ouverte.');
    const closedSession = await closeRegisterSession({
      organizationId,
      session: activeSession,
      closingCashMinor,
    });
    setSessions((prev) => prev.map((session) => session.id === closedSession.id ? closedSession : session));
  }


  async function handleFinalizePosSale(payload: {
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
    if (!isOnline) throw new Error('La vente exige une connexion Supabase active. La vente hors ligne sera activée après implémentation de l’Outbox transactionnelle locale.');
    if (!activeStaffMember || !activeSession) throw new Error('Compte employé et session de caisse ouverte requis.');
    const sale = await finalizeSaleTransaction({
      organizationId,
      storeId: activeStore.id,
      warehouseId: activeStore.warehouseId,
      registerId: activeStore.registerId,
      session: activeSession,
      cashierUid: activeStaffMember.authUserId,
      cashierName: activeStaffMember.displayName,
      items: payload.items,
      discountMinor: payload.discountMinor,
      paymentMethod: payload.paymentMethod,
      amountTenderedMinor: payload.amountTenderedMinor,
      cashAmountMinor: payload.cashAmountMinor,
      cardAmountMinor: payload.cardAmountMinor,
      customerName: payload.customerName,
      idempotencyKey: payload.idempotencyKey,
      draftId: payload.draftId,
      draftVersion: payload.draftVersion,
    });
    setSales((prev) => [sale, ...prev.filter((item) => item.id !== sale.id)]);
    setStockMovements((prev) => [
      ...prev,
      ...sale.lines.map((line, index) => ({
        id: `sale-${sale.id}-movement-${index}`,
        organizationId,
        warehouseId: activeStore.warehouseId,
        productId: line.productId,
        delta: -line.quantity,
        reason: 'pos_sale' as const,
        referenceType: 'pos_sale' as const,
        referenceId: sale.id,
        actorUid: activeStaffMember.authUserId,
        idempotencyKey: `${sale.idempotencyKey}:stock:${line.productId}`,
        createdAt: sale.finalizedAt,
      })),
    ]);
    return sale;
  }

  async function handleCreateProduct(payload: ProductFormPayload) {
    if (!activeStaffMember) throw new Error('Compte employé requis pour créer un produit.');
    const randomPart = typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const result = await createProductTransaction({
      organizationId,
      storeId: activeStore.id,
      warehouseId: activeStore.warehouseId,
      actorUid: activeStaffMember.authUserId,
      payload,
      idempotencyKey: `product-${randomPart}`,
    });
    setProducts((prev) => [result.product, ...prev.filter((item) => item.id !== result.product.id)]);
    if (result.initialMovement) {
      setStockMovements((prev) => [...prev, result.initialMovement!]);
    }
    invalidateAllStorefrontCache();
  }

  async function handleUpdateProduct(productId: string, payload: ProductFormPayload) {
    const existing = products.find((p) => p.id === productId);
    if (!existing) throw new Error('Produit introuvable dans le catalogue chargé.');
    const updated = await updateProductTransaction({
      organizationId,
      storeId: activeStore.id,
      warehouseId: activeStore.warehouseId,
      product: existing,
      payload,
    });
    setProducts((prev) => prev.map((p) => (p.id === productId ? updated : p)));
    invalidateAllStorefrontCache();
  }

  async function handleSaveShopConfig(next: ShopBrandConfig): Promise<void> {
    const { data, error } = await supabase.rpc('pos_update_shop_brand_settings', {
      p_organization_id: organizationId,
      p_settings: next as unknown as Json,
    });
    if (error) throw new Error(error.message || 'Enregistrement de la boutique refusé.');
    setShopConfig(mapShopBrandConfig(data, shopOrganizationName));
    invalidateAllStorefrontCache();
  }

  async function handleResetShopConfig(): Promise<void> {
    await handleSaveShopConfig({
      ...DEFAULT_SHOP_CONFIG,
      shopName: shopOrganizationName,
    });
  }

  async function handleCreateSupplier(payload: {
    name: string;
    contactName: string;
    phone: string;
    email: string;
    wilaya: string;
    nif?: string;
  }): Promise<void> {
    const requestPayload = {
      organization_id: organizationId,
      name: payload.name.trim(),
      contact_name: payload.contactName.trim(),
      phone: payload.phone.trim(),
      email: payload.email.trim(),
      wilaya: payload.wilaya.trim(),
      tax_number: payload.nif?.trim() || null,
    };
    const fingerprint = JSON.stringify(requestPayload);
    const scope = `supplier:${organizationId}`;
    const idempotencyKey = await getPendingIdempotencyKey(scope, fingerprint);
    const { data, error } = await supabase.rpc('pos_create_supplier', {
      p_request: { ...requestPayload, idempotency_key: idempotencyKey },
    });
    if (error) {
      if (typeof error.code === 'string' && (/^[0-9A-Z]{5}$/.test(error.code) || error.code.startsWith('PGRST'))) {
        await rejectPendingIdempotencyKey(scope, fingerprint);
      }
      throw new Error(error.message);
    }
    const result = data as Record<string, unknown>;
    const supplier: Supplier = {
      id: String(result.supplier_id),
      organizationId: String(result.organization_id),
      name: String(result.name || ''),
      contactName: String(result.contact_name || ''),
      phone: String(result.phone || ''),
      email: String(result.email || ''),
      wilaya: String(result.wilaya || ''),
      nif: typeof result.tax_number === 'string' ? result.tax_number : undefined,
      isActive: result.is_active === true,
      updatedAt: typeof result.updated_at === 'string' ? result.updated_at : undefined,
    };
    if (!supplier.id || supplier.id === 'undefined') throw new Error('Réponse serveur fournisseur invalide.');
    if (!supplier.updatedAt) {
      const { data: supplierVersion } = await supabase.from('suppliers')
        .select('updated_at')
        .eq('organization_id', organizationId)
        .eq('id', supplier.id)
        .maybeSingle();
      supplier.updatedAt = supplierVersion?.updated_at;
    }
    setSuppliers((prev) => [supplier, ...prev.filter((item) => item.id !== supplier.id)]);
    await completePendingIdempotencyKey(scope, fingerprint);
  }

  async function handleInviteOrganizationMember(payload: {
    email: string;
    role: StaffRole;
    storeIds: string[];
    maxDiscountBps: number;
    maxRefundMinor: number;
  }): Promise<{ inviteUrl: string; authActionLink?: string; deliveryStatus: 'email_sent' | 'manual_link'; expiresAt: string }> {
    if (!activeStaffMember || !['owner','admin'].includes(activeStaffMember.role)) {
      throw new Error('Seuls Owner et Admin peuvent inviter des membres.');
    }
    const requestPayload = {
      organization_id: organizationId,
      email: payload.email.trim().toLowerCase(),
      role: payload.role,
      store_ids: [...new Set(payload.storeIds)].sort(),
      max_discount_bps: payload.maxDiscountBps,
      max_refund_minor: payload.maxRefundMinor,
    };
    const fingerprint = JSON.stringify(requestPayload);
    const scope = `organization-invitation:${organizationId}:${requestPayload.email}`;
    const idempotencyKey = await getPendingIdempotencyKey(scope, fingerprint);
    const { data, error } = await supabase.functions.invoke('invite-organization-member', {
      body: { ...requestPayload, idempotency_key: idempotencyKey },
    });
    if (error) throw new Error(error.message || 'Création de l’invitation impossible.');
    if (!isRecord(data) || typeof data.invite_url !== 'string') {
      throw new Error('Le service d’invitation n’a pas retourné de lien valide.');
    }
    await completePendingIdempotencyKey(scope, fingerprint);
    await refreshOrganizationInvitations().catch(() => undefined);
    return {
      inviteUrl: data.invite_url,
      authActionLink: typeof data.auth_action_link === 'string' ? data.auth_action_link : undefined,
      deliveryStatus: data.delivery_status === 'email_sent' ? 'email_sent' : 'manual_link',
      expiresAt: String(data.expires_at || ''),
    };
  }

  async function handleRevokeOrganizationInvitation(invitationId: string): Promise<void> {
    if (!activeStaffMember || !['owner','admin'].includes(activeStaffMember.role)) {
      throw new Error('Seuls Owner et Admin peuvent révoquer une invitation.');
    }
    const requestPayload = { organization_id: organizationId, invitation_id: invitationId };
    const fingerprint = JSON.stringify(requestPayload);
    const scope = `organization-invitation-revoke:${organizationId}:${invitationId}`;
    const idempotencyKey = await getPendingIdempotencyKey(scope, fingerprint);
    const { data, error } = await supabase.rpc('pos_revoke_organization_invitation', {
      p_request: { ...requestPayload, idempotency_key: idempotencyKey },
    });
    if (error) {
      if (typeof error.code === 'string' && (/^[0-9A-Z]{5}$/.test(error.code) || error.code.startsWith('PGRST'))) {
        await rejectPendingIdempotencyKey(scope, fingerprint);
      }
      throw new Error(error.message || 'Révocation de l’invitation impossible.');
    }
    if (!isRecord(data)) throw new Error('Réponse de révocation invalide.');
    await completePendingIdempotencyKey(scope, fingerprint);
    setOrganizationInvitations((previous) => previous.map((invitation) => invitation.id === invitationId
      ? { ...invitation, status: 'revoked', revokedAt: new Date().toISOString() }
      : invitation));
    await refreshOrganizationInvitations().catch(() => undefined);
  }

  async function handleUpdateOrganizationMember(payload: {
    memberId: string;
    role: StaffRole;
    isActive: boolean;
    maxDiscountBps: number;
    maxRefundMinor: number;
    storeIds: string[];
    expectedUpdatedAt?: string;
  }): Promise<void> {
    if (!activeStaffMember || !['owner','admin'].includes(activeStaffMember.role)) {
      throw new Error('Seuls Owner et Admin peuvent gérer les membres.');
    }
    const requestPayload = {
      organization_id: organizationId,
      member_id: payload.memberId,
      role: payload.role,
      is_active: payload.isActive,
      max_discount_bps: payload.maxDiscountBps,
      max_refund_minor: payload.maxRefundMinor,
      store_ids: [...new Set(payload.storeIds)].sort(),
      expected_updated_at: payload.expectedUpdatedAt || null,
    };
    const fingerprint = JSON.stringify(requestPayload);
    const scope = `organization-member-update:${organizationId}:${payload.memberId}`;
    const idempotencyKey = await getPendingIdempotencyKey(scope, fingerprint);
    const { data, error } = await supabase.rpc('pos_update_organization_member', {
      p_request: { ...requestPayload, idempotency_key: idempotencyKey },
    });
    if (error) {
      if (typeof error.code === 'string' && (/^[0-9A-Z]{5}$/.test(error.code) || error.code.startsWith('PGRST'))) {
        await rejectPendingIdempotencyKey(scope, fingerprint);
      }
      if (error.code === '40001' || error.message.includes('organization_member_version_conflict')) {
        throw new Error('La fiche membre a changé entre-temps. Rechargez avant de réessayer.');
      }
      throw new Error(error.message || 'Modification du membre refusée.');
    }
    if (!isRecord(data)) throw new Error('Réponse membre invalide.');
    if (data.member_id !== payload.memberId || data.role !== payload.role || data.is_active !== payload.isActive) {
      await rejectPendingIdempotencyKey(scope, fingerprint);
      throw new Error('Supabase a renvoyé un état membre différent de la demande. Rechargez la fiche avant de réessayer.');
    }

    // Verify the committed row instead of trusting an optimistic UI update or a replayed receipt.
    const { data: persistedMember, error: persistedMemberError } = await supabase
      .from('organization_members')
      .select('role, status, is_active, max_discount_bps, max_refund_minor, updated_at')
      .eq('organization_id', organizationId)
      .eq('id', payload.memberId)
      .maybeSingle();
    if (persistedMemberError) {
      throw new Error(`Vérification du rôle après enregistrement impossible : ${persistedMemberError.message}`);
    }
    if (!persistedMember
        || persistedMember.role !== payload.role
        || persistedMember.is_active !== payload.isActive
        || persistedMember.status !== (payload.isActive ? 'active' : 'suspended')
        || persistedMember.max_discount_bps !== payload.maxDiscountBps
        || Number(persistedMember.max_refund_minor) !== payload.maxRefundMinor) {
      await rejectPendingIdempotencyKey(scope, fingerprint);
      await refreshWorkspace();
      throw new Error('La base Supabase ne confirme pas les droits demandés. La fiche a été rechargée ; rouvrez-la avant une nouvelle tentative.');
    }

    const { data: persistedScopes, error: persistedScopesError } = await supabase
      .from('member_store_scopes')
      .select('store_id')
      .eq('organization_id', organizationId)
      .eq('member_id', payload.memberId);
    if (persistedScopesError) {
      throw new Error(`Vérification des magasins affectés impossible : ${persistedScopesError.message}`);
    }
    const persistedStoreIds = (persistedScopes || []).map((scope) => scope.store_id).sort();
    if (JSON.stringify(persistedStoreIds) !== JSON.stringify(requestPayload.store_ids)) {
      await rejectPendingIdempotencyKey(scope, fingerprint);
      await refreshWorkspace();
      throw new Error('Les magasins affectés ne correspondent pas à la demande. La fiche a été rechargée.');
    }

    setMembers((previous) => previous.map((member) => member.id === payload.memberId ? {
      ...member,
      role: persistedMember.role as StaffRole,
      isActive: persistedMember.is_active === true && persistedMember.status === 'active',
      maxDiscountBps: persistedMember.max_discount_bps,
      maxRefundMinor: Number(persistedMember.max_refund_minor),
      storeIds: persistedStoreIds,
      updatedAt: persistedMember.updated_at,
    } : member));
    await completePendingIdempotencyKey(scope, fingerprint);
    await refreshWorkspace();
  }

  async function handleUpdateSupplier(payload: {
    supplierId: string;
    name: string;
    contactName: string;
    phone: string;
    email: string;
    wilaya: string;
    nif?: string;
    isActive: boolean;
    expectedUpdatedAt?: string;
  }): Promise<void> {
    if (!activeStaffMember) throw new Error('Session employé requise.');
    const requestPayload = {
      organization_id: organizationId,
      supplier_id: payload.supplierId,
      expected_updated_at: payload.expectedUpdatedAt || null,
      name: payload.name.trim(),
      contact_name: payload.contactName.trim(),
      phone: payload.phone.trim(),
      email: payload.email.trim(),
      wilaya: payload.wilaya.trim(),
      tax_number: payload.nif?.trim() || null,
      is_active: payload.isActive,
    };
    const fingerprint = JSON.stringify(requestPayload);
    const scope = `supplier-update:${organizationId}:${payload.supplierId}`;
    const idempotencyKey = await getPendingIdempotencyKey(scope, fingerprint);
    const { data, error } = await supabase.rpc('pos_update_supplier', {
      p_request: { ...requestPayload, idempotency_key: idempotencyKey },
    });
    if (error) {
      if (typeof error.code === 'string' && (/^[0-9A-Z]{5}$/.test(error.code) || error.code.startsWith('PGRST'))) {
        await rejectPendingIdempotencyKey(scope, fingerprint);
      }
      if (error.code === '40001' || error.message.includes('supplier_version_conflict')) {
        throw new Error('Ce fournisseur a été modifié entre-temps. Rechargez sa fiche avant de réessayer.');
      }
      throw new Error(error.message || 'Modification du fournisseur refusée.');
    }
    if (!isRecord(data)) throw new Error('Réponse fournisseur invalide.');
    const supplier: Supplier = {
      id: String(data.supplier_id || payload.supplierId),
      organizationId: String(data.organization_id || organizationId),
      name: String(data.name || requestPayload.name),
      contactName: String(data.contact_name || requestPayload.contact_name),
      phone: String(data.phone || ''),
      email: String(data.email || ''),
      wilaya: String(data.wilaya || ''),
      nif: typeof data.tax_number === 'string' ? data.tax_number : undefined,
      isActive: data.is_active === true,
      updatedAt: typeof data.updated_at === 'string' ? data.updated_at : payload.expectedUpdatedAt,
    };
    setSuppliers((previous) => previous.map((item) => item.id === supplier.id ? supplier : item));
    await completePendingIdempotencyKey(scope, fingerprint);
  }

  async function handleCreatePurchaseOrder(payload: {
    supplierId: string;
    productId: string;
    quantity: number;
    unitCostMinor: number;
    note?: string;
  }): Promise<void> {
    if (!activeStaffMember) throw new Error('Session employé requise.');
    if (!Number.isFinite(payload.quantity) || payload.quantity <= 0
        || !Number.isSafeInteger(payload.unitCostMinor) || payload.unitCostMinor < 0) {
      throw new Error('Quantité ou coût unitaire invalide.');
    }
    const requestPayload = {
      organization_id: organizationId,
      store_id: activeStore.id,
      warehouse_id: activeStore.warehouseId,
      supplier_id: payload.supplierId,
      product_id: payload.productId,
      quantity: payload.quantity,
      unit_cost_minor: payload.unitCostMinor,
      note: payload.note?.trim() || null,
    };
    const fingerprint = JSON.stringify(requestPayload);
    const scope = `purchase-order:${organizationId}:${activeStore.id}`;
    const idempotencyKey = await getPendingIdempotencyKey(scope, fingerprint);
    const { data, error } = await supabase.rpc('pos_create_purchase_order', {
      p_request: { ...requestPayload, idempotency_key: idempotencyKey },
    });
    if (error) {
      if (typeof error.code === 'string' && (/^[0-9A-Z]{5}$/.test(error.code) || error.code.startsWith('PGRST'))) {
        await rejectPendingIdempotencyKey(scope, fingerprint);
      }
      throw new Error(error.message);
    }
    const result = data as Record<string, unknown>;
    const line = result.line as Record<string, unknown>;
    const order: PurchaseOrder = {
      id: String(result.purchase_order_id),
      poNumber: String(result.order_number || ''),
      organizationId,
      storeId: String(result.store_id),
      warehouseId: String(result.warehouse_id),
      supplierId: String(result.supplier_id),
      supplierName: String(result.supplier_name || ''),
      status: String(result.status || 'ordered') as PurchaseOrder['status'],
      lines: [{
        id: String(line.id),
        variantId: typeof line.variant_id === 'string' ? line.variant_id : undefined,
        productId: String(line.product_id),
        snapshotName: String(line.name || ''),
        snapshotSku: String(line.sku || ''),
        quantity: Number(line.quantity_ordered || 0),
        receivedQuantity: Number(line.quantity_received || 0),
        unitCostMinor: Number(line.unit_cost_minor || 0),
      }],
      totalCostMinor: Number(result.total_minor || 0),
      createdByUid: activeStaffMember.authUserId,
      createdAt: String(result.created_at || new Date().toISOString()),
      note: typeof result.notes === 'string' ? result.notes : undefined,
      updatedAt: typeof result.updated_at === 'string' ? result.updated_at : String(result.created_at || new Date().toISOString()),
    };
    if (!order.id || order.id === 'undefined') throw new Error('Réponse serveur bon de commande invalide.');
    setPurchaseOrders((prev) => [order, ...prev.filter((item) => item.id !== order.id)]);
    await completePendingIdempotencyKey(scope, fingerprint);
  }

  async function handleUpdatePurchaseOrder(payload: {
    purchaseOrderId: string;
    supplierId: string;
    note?: string;
    expectedUpdatedAt?: string;
    lines: Array<{ purchaseOrderLineId: string; quantity: number; unitCostMinor: number }>;
  }): Promise<void> {
    if (!activeStaffMember) throw new Error('Session employé requise.');
    if (!payload.lines.length || payload.lines.some((line) =>
      !line.purchaseOrderLineId || !Number.isFinite(line.quantity) || line.quantity <= 0
      || !Number.isSafeInteger(line.unitCostMinor) || line.unitCostMinor < 0
    )) throw new Error('Les lignes du bon sont invalides.');
    const requestPayload = {
      organization_id: organizationId,
      purchase_order_id: payload.purchaseOrderId,
      supplier_id: payload.supplierId,
      expected_updated_at: payload.expectedUpdatedAt || null,
      notes: payload.note?.trim() || null,
      lines: [...payload.lines]
        .map((line) => ({
          purchase_order_line_id: line.purchaseOrderLineId,
          quantity: line.quantity,
          unit_cost_minor: line.unitCostMinor,
        }))
        .sort((a, b) => a.purchase_order_line_id.localeCompare(b.purchase_order_line_id)),
    };
    const fingerprint = JSON.stringify(requestPayload);
    const scope = `purchase-order-update:${organizationId}:${payload.purchaseOrderId}`;
    const idempotencyKey = await getPendingIdempotencyKey(scope, fingerprint);
    const { data, error } = await supabase.rpc('pos_update_purchase_order', {
      p_request: { ...requestPayload, idempotency_key: idempotencyKey },
    });
    if (error) {
      if (typeof error.code === 'string' && (/^[0-9A-Z]{5}$/.test(error.code) || error.code.startsWith('PGRST'))) {
        await rejectPendingIdempotencyKey(scope, fingerprint);
      }
      if (error.code === '40001' || error.message.includes('purchase_order_version_conflict')) {
        throw new Error('Ce bon a changé entre-temps. Rechargez les données avant de le modifier.');
      }
      throw new Error(error.message || 'Modification du bon refusée.');
    }
    if (!isRecord(data)) throw new Error('Réponse de modification du bon invalide.');
    const supplierName = String(data.supplier_name || suppliers.find((item) => item.id === payload.supplierId)?.name || '');
    setPurchaseOrders((previous) => previous.map((order) => order.id === payload.purchaseOrderId ? {
      ...order,
      supplierId: payload.supplierId,
      supplierName,
      note: typeof data.notes === 'string' ? data.notes : payload.note,
      totalCostMinor: Number(data.total_minor || order.totalCostMinor),
      updatedAt: typeof data.updated_at === 'string' ? data.updated_at : order.updatedAt,
      lines: order.lines.map((line) => {
        const changed = payload.lines.find((item) => item.purchaseOrderLineId === line.id);
        return changed ? { ...line, quantity: changed.quantity, unitCostMinor: changed.unitCostMinor } : line;
      }),
    } : order));
    await completePendingIdempotencyKey(scope, fingerprint);
  }

  async function handleCancelPurchaseOrder(payload: {
    purchaseOrderId: string;
    reason: string;
    expectedUpdatedAt?: string;
  }): Promise<void> {
    if (!activeStaffMember) throw new Error('Session employé requise.');
    const reason = payload.reason.trim();
    if (reason.length < 3 || reason.length > 500) throw new Error('Le motif d’annulation doit contenir entre 3 et 500 caractères.');
    const requestPayload = {
      organization_id: organizationId,
      purchase_order_id: payload.purchaseOrderId,
      expected_updated_at: payload.expectedUpdatedAt || null,
      reason,
    };
    const fingerprint = JSON.stringify(requestPayload);
    const scope = `purchase-order-cancel:${organizationId}:${payload.purchaseOrderId}`;
    const idempotencyKey = await getPendingIdempotencyKey(scope, fingerprint);
    const { data, error } = await supabase.rpc('pos_cancel_purchase_order', {
      p_request: { ...requestPayload, idempotency_key: idempotencyKey },
    });
    if (error) {
      if (typeof error.code === 'string' && (/^[0-9A-Z]{5}$/.test(error.code) || error.code.startsWith('PGRST'))) {
        await rejectPendingIdempotencyKey(scope, fingerprint);
      }
      if (error.code === '40001' || error.message.includes('purchase_order_version_conflict')) {
        throw new Error('Ce bon a changé entre-temps. Rechargez les données avant de l’annuler.');
      }
      throw new Error(error.message || 'Annulation du bon refusée.');
    }
    if (!isRecord(data)) throw new Error('Réponse d’annulation du bon invalide.');
    setPurchaseOrders((previous) => previous.map((order) => order.id === payload.purchaseOrderId ? {
      ...order,
      status: 'cancelled',
      cancellationReason: String(data.cancellation_reason || reason),
      cancelledAt: typeof data.cancelled_at === 'string' ? data.cancelled_at : undefined,
      updatedAt: typeof data.updated_at === 'string' ? data.updated_at : order.updatedAt,
    } : order));
    await completePendingIdempotencyKey(scope, fingerprint);
  }

  async function handleReceivePurchaseOrder(
    poId: string,
    items?: Array<{ purchaseOrderLineId: string; quantity: number }>,
  ): Promise<void> {
    const po = purchaseOrders.find((item) => item.id === poId);
    if (!po) throw new Error('Bon de commande introuvable.');
    if (items?.some((item) => !item.purchaseOrderLineId || !Number.isFinite(item.quantity) || item.quantity <= 0)) {
      throw new Error('Quantités de réception invalides.');
    }
    const normalizedItems = items?.length
      ? [...items]
        .map((item) => ({ purchase_order_line_id: item.purchaseOrderLineId, quantity: item.quantity }))
        .sort((a, b) => a.purchase_order_line_id.localeCompare(b.purchase_order_line_id))
      : undefined;
    const fingerprint = JSON.stringify({ purchase_order_id: poId, items: normalizedItems ?? null });
    const scope = `purchase-receipt:${organizationId}:${poId}`;
    const idempotencyKey = await getPendingIdempotencyKey(scope, fingerprint);
    const request: {
      organization_id: string;
      purchase_order_id: string;
      idempotency_key: string;
      items?: Array<{ purchase_order_line_id: string; quantity: number }>;
    } = {
      organization_id: organizationId,
      purchase_order_id: poId,
      idempotency_key: idempotencyKey,
    };
    if (normalizedItems) request.items = normalizedItems;

    const { error } = await supabase.rpc('pos_receive_purchase_order', { p_request: request });
    if (error) {
      if (typeof error.code === 'string' && (/^[0-9A-Z]{5}$/.test(error.code) || error.code.startsWith('PGRST'))) {
        await rejectPendingIdempotencyKey(scope, fingerprint);
      }
      throw new Error(error.message);
    }

    // Keep the same idempotency key if the server mutation succeeded but either
    // read-back fails. A retry then replays the committed receipt instead of
    // creating a second receipt with a fresh key.
    const [ordersResult, movementResult] = await Promise.all([
      supabase.from('purchase_orders')
        .select('*, purchase_order_lines(*)')
        .eq('organization_id', organizationId)
        .order('created_at', { ascending: false })
        .range(0, 199),
      supabase.from('stock_movements')
        .select('*')
        .eq('organization_id', organizationId)
        .order('occurred_at', { ascending: false })
        .range(0, 199),
    ]);
    if (ordersResult.error) throw new Error(`Réception enregistrée, actualisation des commandes impossible : ${ordersResult.error.message}`);
    if (movementResult.error) throw new Error(`Réception enregistrée, actualisation du stock impossible : ${movementResult.error.message}`);
    setPurchaseOrders(mapPurchaseOrderRows(
      (ordersResult.data || []) as unknown as Array<Record<string, unknown>>,
      suppliers,
    ));
    setStockMovements(mapStockMovementRows(
      (movementResult.data || []) as unknown as Array<Record<string, unknown>>,
    ));
    await completePendingIdempotencyKey(scope, fingerprint);
  }

  function handleInitiateReturn(payload: {
    sourceType: 'pos_sale' | 'web_order';
    sourceId: string;
    productId: string;
    quantity: number;
    reason: string;
  }) {
    const sourceSale = payload.sourceType === 'pos_sale' ? sales.find((s) => s.id === payload.sourceId) : undefined;
    const sourceOrder = payload.sourceType === 'web_order' ? orders.find((o) => o.id === payload.sourceId) : undefined;

    const ret = createReturnRequest({
      returnId: `ret-${Date.now()}`,
      returnNumber: `RET-2026-${String(1 + returns.length).padStart(3, '0')}`,
      sourceType: payload.sourceType,
      sourceSale,
      sourceOrder,
      requestedItems: [{ productId: payload.productId, quantity: payload.quantity }],
      existingReturns: returns,
      reason: payload.reason,
      actorUid: activeStaffMember?.authUserId || authUser.id,
      actorMember: activeStaffMember,
      nowIso: new Date().toISOString(),
    });
    setReturns((prev) => [ret, ...prev]);
  }

  function handleProcessReturn(returnId: string, nextStatus: ReturnStatus, condition?: InspectionCondition) {
    if (!activeStaffMember) return;
    const ret = returns.find((r) => r.id === returnId);
    if (!ret) return;
    const res = processReturnStep({
      ret,
      nextStatus,
      actor: activeStaffMember,
      warehouseId: activeStore.warehouseId,
      condition,
      nowIso: new Date().toISOString(),
    });
    setReturns((prev) => prev.map((r) => (r.id === returnId ? res.updatedReturn : r)));
    if (res.restockMovements.length > 0) {
      setStockMovements((prev) => [...prev, ...res.restockMovements]);
    }
  }

  async function handleOrderTransition(orderId: string, nextStatus: OrderStatus, note?: string) {
    if (!activeStaffMember) return;
    const { error: transitionError } = await supabase.rpc('pos_transition_web_order', {
      p_order_id: orderId,
      p_next_status: nextStatus,
      p_note: note || undefined,
    });
    if (transitionError) {
      console.error('Web order transition failed:', transitionError.message);
      setActionError(`Impossible de modifier la commande : ${transitionError.message}`);
      return;
    }
    setOrders((prev) => prev.map((order) => order.id === orderId ? {
      ...order,
      orderStatus: nextStatus,
      updatedAt: new Date().toISOString(),
      timeline: [...order.timeline, {
        id: `local-${orderId}-${Date.now()}`,
        timestamp: new Date().toISOString(),
        actorUid: activeStaffMember.authUserId,
        actorName: activeStaffMember.displayName,
        dimension: 'order' as const,
        fromState: order.orderStatus,
        toState: nextStatus,
        note,
      }],
    } : order));
  }

  async function handleAssignCourier(orderId: string, courierUid: string) {
    const courier = members.find((m) => m.authUserId === courierUid);
    if (!courier || !activeStaffMember) return;
    const { error: assignmentError } = await supabase.rpc('pos_assign_web_order_courier', {
      p_order_id: orderId,
      p_courier_uid: courierUid,
    });
    if (assignmentError) {
      setActionError(`Impossible d’affecter le livreur : ${assignmentError.message}`);
      return;
    }
    setOrders((prev) =>
      prev.map((o) => {
        if (o.id !== orderId) return o;
        return {
          ...o,
          assignedCourierUid: courier.authUserId,
          assignedCourierName: courier.displayName,
          deliveryStatus: 'assigned',
          updatedAt: new Date().toISOString(),
          timeline: [
            ...o.timeline,
            {
              id: `tl-${o.id}-asg-${Date.now()}`,
              timestamp: new Date().toISOString(),
              actorUid: activeStaffMember.authUserId,
              actorName: activeStaffMember.displayName,
              dimension: 'delivery',
              fromState: o.deliveryStatus,
              toState: 'assigned',
              note: `Affectée à ${courier.displayName}`,
            },
          ],
        };
      }),
    );
  }

  async function handleAdvanceDelivery(orderId: string, nextStatus: DeliveryStatus, note?: string) {
    if (!activeStaffMember) return;
    const { error: deliveryError } = await supabase.rpc('pos_transition_web_delivery', {
      p_order_id: orderId,
      p_next_delivery_status: nextStatus,
      p_note: note || undefined,
    });
    if (deliveryError) {
      setActionError(`Impossible de mettre à jour la livraison : ${deliveryError.message}`);
      return;
    }
    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? transitionDeliveryStatus(o, nextStatus, activeStaffMember, new Date().toISOString(), note) : o)),
    );
  }

  async function handleRecordFailedAttempt(orderId: string, reason: string) {
    if (!activeStaffMember) return;
    const { error: deliveryError } = await supabase.rpc('pos_transition_web_delivery', {
      p_order_id: orderId,
      p_next_delivery_status: 'delivery_failed',
      p_note: reason,
    });
    if (deliveryError) {
      setActionError(`Impossible d’enregistrer l’échec de livraison : ${deliveryError.message}`);
      return;
    }
    setOrders((prev) =>
      prev.map((o) => {
        if (o.id !== orderId) return o;
        const transitioned = transitionDeliveryStatus(o, 'delivery_failed', activeStaffMember, new Date().toISOString(), reason);
        return {
          ...transitioned,
          attempts: [
            ...transitioned.attempts,
            {
              id: `att-${Date.now()}`,
              timestamp: new Date().toISOString(),
              courierUid: activeStaffMember.authUserId,
              outcome: 'failed',
              reason,
            },
          ],
        };
      }),
    );
  }

  async function handleRecordCodCollection(payload: {
    orderId: string;
    amountMinor: number;
    recipientName: string;
    otpInput: string;
    signatureDataUrl: string;
    idempotencyKey: string;
  }): Promise<void> {
    if (!activeStaffMember) throw new Error('Session livreur requise.');
    if (!isOnline) throw new Error('Connexion Internet requise pour enregistrer un encaissement COD.');
    const order = orders.find((item) => item.id === payload.orderId);
    if (!order) throw new Error('Commande introuvable.');
    if (!/^\d{4}$/.test(payload.otpInput)) throw new Error('Le code OTP doit contenir exactement 4 chiffres.');
    if (!payload.signatureDataUrl.startsWith('data:image/png;base64,')) throw new Error('La signature client est obligatoire.');
    if (!/^[0-9a-f-]{36}$/i.test(payload.idempotencyKey)) throw new Error('Clé idempotente COD invalide.');

    const base64 = payload.signatureDataUrl.split(',')[1] || '';
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const signatureBlob = new Blob([bytes.buffer as ArrayBuffer], { type: 'image/png' });
    const signaturePath = `${organizationId}/${order.id}/${payload.idempotencyKey}.png`;
    const { error: uploadError } = await supabase.storage
      .from('delivery-proofs')
      .upload(signaturePath, signatureBlob, { contentType: 'image/png', upsert: false });
    if (uploadError && !/already exists|duplicate/i.test(uploadError.message)) {
      throw new Error(`Impossible d’enregistrer la signature : ${uploadError.message}`);
    }

    const { data, error } = await supabase.rpc('pos_record_cod_collection', {
      p_order_id: order.id,
      p_amount_minor: payload.amountMinor,
      p_recipient_name: payload.recipientName.trim(),
      p_otp: payload.otpInput,
      p_signature_path: signaturePath,
      p_device_id: getPersistentBrowserDeviceId(),
      p_idempotency_key: payload.idempotencyKey,
    });
    if (error) throw new Error(error.message || 'Enregistrement COD refusé.');
    if (!isRecord(data)) throw new Error('Réponse COD serveur invalide.');
    if (data.ok !== true) {
      const code = String(data.error || 'cod_collection_rejected');
      if (code === 'delivery_otp_invalid') throw new Error('Code OTP incorrect. Vérifiez le code communiqué par le client.');
      if (code === 'delivery_otp_locked') throw new Error('Trop de codes incorrects. Réessayez après le délai de sécurité.');
      throw new Error(code);
    }

    const collectionRow = isRecord(data.collection) ? data.collection : {};
    const collectionCourierUid = String(collectionRow.courier_uid || order.assignedCourierUid || activeStaffMember.authUserId);
    const collectionCourierName = members.find((member) => member.authUserId === collectionCourierUid)?.displayName || activeStaffMember.displayName;
    const orderResult = isRecord(data.order) ? data.order : {};
    const { data: signedProof } = await supabase.storage.from('delivery-proofs').createSignedUrl(signaturePath, 3600);
    const collection: CodCollection = {
      id: String(collectionRow.id || ''),
      organizationId: String(collectionRow.organization_id || organizationId),
      storeId: String(collectionRow.store_id || order.storeId),
      orderId: order.id,
      orderNumber: order.orderNumber,
      courierUid: collectionCourierUid,
      courierName: collectionCourierName,
      deviceId: String(collectionRow.device_id || getPersistentBrowserDeviceId()),
      amountMinor: Number(collectionRow.amount_minor || payload.amountMinor),
      idempotencyKey: String(collectionRow.idempotency_key || payload.idempotencyKey),
      payloadHash: String(collectionRow.payload_hash || ''),
      reconciled: collectionRow.reconciliation_id != null,
      reconciliationId: typeof collectionRow.reconciliation_id === 'string' ? collectionRow.reconciliation_id : undefined,
      collectedAt: String(collectionRow.collected_at || new Date().toISOString()),
      recipientName: String(collectionRow.recipient_name || payload.recipientName.trim()),
      recordedByUid: String(collectionRow.recorded_by_uid || activeStaffMember.authUserId),
      signatureStoragePath: String(collectionRow.signature_storage_path || signaturePath),
      signatureUrl: signedProof?.signedUrl,
    };
    const nextOrderStatus = typeof orderResult.status === 'string' ? orderResult.status as OrderStatus : order.orderStatus;
    const nextDeliveryStatus = typeof orderResult.delivery_status === 'string' ? orderResult.delivery_status as DeliveryStatus : order.deliveryStatus;
    const nextPaymentStatus = typeof orderResult.payment_status === 'string' ? orderResult.payment_status as WebOrder['paymentStatus'] : order.paymentStatus;
    const nextCodCollectedMinor = Number(orderResult.cod_collected_minor ?? order.codCollectedMinor ?? 0);

    setCollections((previous) => [collection, ...previous.filter((item) => item.id !== collection.id)]);
    setOrders((previous) => previous.map((item) => item.id !== order.id ? item : ({
      ...item,
      orderStatus: nextOrderStatus,
      deliveryStatus: nextDeliveryStatus,
      paymentStatus: nextPaymentStatus,
      codCollectedMinor: nextCodCollectedMinor,
      updatedAt: new Date().toISOString(),
      timeline: [...item.timeline, {
        id: `cod-${collection.id}`,
        timestamp: collection.collectedAt,
        actorUid: activeStaffMember.authUserId,
        actorName: activeStaffMember.displayName,
        dimension: 'payment',
        fromState: item.paymentStatus,
        toState: nextPaymentStatus,
        note: `Encaissement COD de ${payload.amountMinor} centimes auprès de ${payload.recipientName.trim()}.`,
      }],
    })));
    setActionError(null);
    await refreshWorkspace();
  }

  async function handleReconcileCourier(
    courierUid: string,
    handedOverMinor: number,
    justification: string | undefined,
    idempotencyKey: string,
  ): Promise<void> {
    if (!activeStaffMember) throw new Error('Session responsable requise.');
    if (!isOnline) throw new Error('Connexion Internet requise pour rapprocher la caisse livreur.');
    const courier = members.find((member) => member.authUserId === courierUid);
    const courierName = courier?.displayName || collections.find((item) => item.courierUid === courierUid)?.courierName || courierUid;
    const { data, error } = await supabase.rpc('pos_reconcile_courier_cod', {
      p_organization_id: organizationId,
      p_store_id: activeStore.id,
      p_courier_uid: courierUid,
      p_handed_over_minor: handedOverMinor,
      p_justification: justification?.trim() || null,
      p_idempotency_key: idempotencyKey,
    });
    if (error) {
      if (error.message.includes('nothing_to_reconcile')) throw new Error('Aucun encaissement en attente pour ce livreur et ce magasin.');
      if (error.message.includes('cod_variance_justification_required')) throw new Error('Justification obligatoire pour tout écart de caisse.');
      throw new Error(error.message || 'Rapprochement COD refusé.');
    }
    if (!isRecord(data)) throw new Error('Réponse de rapprochement invalide.');
    const reconciliation: CourierReconciliation = {
      id: String(data.id || ''),
      organizationId: String(data.organization_id || organizationId),
      storeId: String(data.store_id || activeStore.id),
      courierUid: String(data.courier_uid || courierUid),
      courierName,
      expectedMinor: Number(data.expected_minor || 0),
      handedOverMinor: Number(data.handed_over_minor || 0),
      varianceMinor: Number(data.variance_minor || 0),
      justification: typeof data.justification === 'string' ? data.justification : undefined,
      verifiedByUid: String(data.verified_by_uid || activeStaffMember.authUserId),
      collectionIds: Array.isArray(data.collection_ids) ? data.collection_ids.map(String) : [],
      createdAt: String(data.created_at || new Date().toISOString()),
    };
    setReconciliations((previous) => [reconciliation, ...previous.filter((item) => item.id !== reconciliation.id)]);
    setCollections((previous) => previous.map((item) => reconciliation.collectionIds.includes(item.id)
      ? { ...item, reconciled: true, reconciliationId: reconciliation.id }
      : item));
    setActionError(null);
    await refreshWorkspace();
  }

  async function handleUpsertZone(payload: {
    zoneId?: string;
    wilaya: string;
    commune: string;
    feeMinor: number;
    freeThresholdMinor: number | null;
    minOrderMinor: number;
    estimatedDelayLabel: string;
    isActive: boolean;
  }): Promise<void> {
    if (!activeStaffMember) throw new Error('Compte employé requis pour gérer les zones.');
    const callZoneRpc = supabase.rpc as unknown as (
      name: string,
      args: { p_organization_id: string; p_zone: Json },
    ) => Promise<{ data: unknown; error: { message: string } | null }>;
    const { error } = await callZoneRpc('pos_upsert_delivery_zone', {
      p_organization_id: organizationId,
      p_zone: {
        zone_id: payload.zoneId || null,
        wilaya: payload.wilaya,
        commune: payload.commune,
        fee_minor: payload.feeMinor,
        free_threshold_minor: payload.freeThresholdMinor,
        min_order_minor: payload.minOrderMinor,
        estimated_delay_label: payload.estimatedDelayLabel,
        is_active: payload.isActive,
      } as unknown as Json,
    });
    if (error) throw new Error(error.message || 'Enregistrement de la zone refusé.');
    const { data, error: readError } = await supabase
      .from('delivery_zones')
      .select('*')
      .eq('organization_id', organizationId)
      .order('name');
    if (readError) throw new Error(readError.message || 'Zone enregistrée, mais relecture impossible.');
    setZones(mapDeliveryZoneRows(
      (data || []) as unknown as Array<Record<string, unknown>>,
      organizationId,
      stores.map((store) => store.id),
    ));
    invalidateAllStorefrontCache();
  }

  function handleAddCustomerAddress(payload: Omit<CustomerAddress, 'id'>) {
    setCustomerAddresses((prev) => addCustomerAddress(prev, payload));
  }

  function handleRemoveCustomerAddress(addressId: string) {
    setCustomerAddresses((prev) => removeCustomerAddress(prev, addressId));
  }

  async function handleAddStockMovement(productId: string, delta: number, reason: 'purchase_receipt' | 'adjustment') {
    if (!activeStaffMember) throw new Error('Compte employé requis pour ajuster le stock.');
    const randomPart = typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const movement = await adjustStockTransaction({
      organizationId,
      storeId: activeStore.id,
      warehouseId: activeStore.warehouseId,
      productId,
      quantityDelta: delta,
      reason,
      actorUid: activeStaffMember.authUserId,
      idempotencyKey: `stock-${randomPart}`,
    });
    setStockMovements((prev) => [...prev, movement]);
    invalidateAllStorefrontCache();
  }

  // Only expose modules whose write paths are transactionally persisted in Supabase.
  const navSpaces: { id: AppSpace; label: string }[] = [
    ...(canAccessSpace(roleKey, 'backoffice') ? [{ id: 'backoffice' as const, label: t.navBackoffice }] : []),
    ...(canAccessSpace(roleKey, 'pos') ? [{ id: 'pos' as const, label: t.navPos }] : []),
    ...(canAccessSpace(roleKey, 'courier') ? [{ id: 'courier' as const, label: 'Livraison' }] : []),
    ...(canAccessSpace(roleKey, 'storefront') ? [{ id: 'storefront' as const, label: 'Site e-commerce' }] : []),
  ];

  const showCartAction = false;
  const initialTutorialTrack: TutorialTrackId =
    roleKey === 'cashier'
      ? 'cashier'
      : roleKey === 'courier'
        ? 'courier'
        : 'manager';

  return (
    <div className="min-h-screen flex flex-col bg-[#F9F7F2] text-[#1D2420] dark:bg-[#111513] dark:text-[#EEF1EE]">
      {/* Strict 3-Zone Top Bar Contract on desktop; clean compact mobile bar */}
      <header className="sticky top-0 z-40 border-b border-[#E2DDD0] dark:border-[#26302B] bg-[#F9F7F2]/95 dark:bg-[#111513]/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-2 sm:gap-4 md:gap-8 px-3.5 py-2 sm:px-6 sm:py-2.5">
          {/* Zone 1: Single wordmark + configured shop logo */}
          <button
            type="button"
            onClick={() => setSpace(getDefaultSpaceForRole(roleKey))}
            className="inline-flex min-w-0 max-w-[170px] sm:max-w-none items-center gap-2 font-display text-sm sm:text-xl font-semibold tracking-tight text-[#1D2420] dark:text-[#EEF1EE] whitespace-nowrap text-left"
          >
            <BrandLogo
              logoUrl={shopConfig.logoUrl}
              forceFounder={isFounderBrandedShopName(shopConfig.shopName)}
              alt={`Logo ${shopConfig.shopName}`}
              className="h-8 w-auto max-w-[132px] rounded-lg object-contain bg-white p-0.5 border border-[#E2DDD0] dark:border-[#2C3731] shrink-0"
            />
            <span className="truncate">{shopConfig.shopName || t.brandName}</span>
          </button>

          {/* Zone 2: Concise single-line role-dedicated nav links on md+ */}
          <nav aria-label="Espaces plateforme" className="hidden md:flex items-center gap-5">
            {navSpaces.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setSpace(item.id)}
                className={`text-sm font-medium transition-colors whitespace-nowrap shrink-0 pb-0.5 border-b-2 ${
                  space === item.id
                    ? 'border-[#082F56] text-[#082F56] dark:text-[#FFD29A]'
                    : 'border-transparent text-[#4E5A53] dark:text-[#A9B5AE] hover:text-[#1D2420] dark:hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {memberships.length > 1 ? (
            <label className="flex min-w-0 items-center gap-1.5 text-xs">
              <span className="sr-only">Organisation active</span>
              <select value={organizationId} onChange={(event) => setOrganizationId(event.target.value)}
                aria-label="Changer d’organisation"
                className="max-w-[132px] sm:max-w-[220px] min-h-[36px] rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#1B221E] px-2.5 py-1.5 text-xs font-medium">
                {memberships.map((item) => (
                  <option key={item.id} value={item.organizationId}>
                    {item.organizationName || item.organizationId.slice(0, 8)} · {item.role}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          {/* Zone 3: 1 primary CTA matching dedicated role */}
          <div className="shrink-0 min-w-0 flex items-center gap-1.5 sm:gap-2">
            <button type="button" onClick={() => setContactOpen(true)}
              aria-label="Contacter FORSLOG" title="Contacter FORSLOG"
              className="inline-flex min-h-[36px] sm:min-h-[38px] items-center gap-1.5 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#1B221E] px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0">
              <span>Contact</span>
            </button>
            <button type="button" onClick={() => setAccountOpen(true)}
              className="inline-flex min-h-[36px] sm:min-h-[38px] items-center gap-2 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#1B221E] px-2.5 sm:px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0">
              <span className="hidden sm:inline">Mon compte</span><span className="sm:hidden">Compte</span>
            </button>
            {showCartAction && canAccessSpace(roleKey, 'storefront') ? (
              <button
                type="button"
                onClick={() => {
                  if (!canAccessSpace(roleKey, 'storefront')) return;
                  setSpace('storefront');
                  setIsCartOpen(true);
                }}
                className="inline-flex min-h-[36px] sm:min-h-[38px] items-center gap-2 rounded-xl bg-[#082F56] px-3 sm:px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#061F3A] transition-colors whitespace-nowrap shrink-0"
              >
                <ShoppingBag className="h-4 w-4" />
                <span>
                  {t.navCart} ({cartCount})
                </span>
              </button>
            ) : null}
          </div>
        </div>
      </header>

      {contactOpen ? <ContactDialog onClose={() => setContactOpen(false)} /> : null}

      {/* Mobile-only clean non-sticky space switcher strip */}
      {navSpaces.length > 1 && (
        <nav
          aria-label="Navigation mobile"
          className="md:hidden border-b border-[#E2DDD0] dark:border-[#26302B] bg-[#F9F7F2] dark:bg-[#111513] px-3.5 py-2 flex items-center gap-4 overflow-x-auto no-scrollbar"
        >
          {navSpaces.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSpace(item.id)}
              className={`text-xs font-medium whitespace-nowrap shrink-0 pb-1 border-b-2 ${
                space === item.id
                  ? 'border-[#082F56] text-[#082F56] dark:text-[#FFD29A]'
                  : 'border-transparent text-[#4E5A53] dark:text-[#A9B5AE]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>
      )}

      {/* Workspace Sandbox & Network/Language/PWA Toolbar */}
      <div className="border-b border-[#E2DDD0] dark:border-[#26302B] bg-[#F3EFE5] dark:bg-[#151A17]">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 sm:gap-3 px-3.5 py-2 sm:px-6 text-xs">
          <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
            <span className="hidden md:inline font-medium text-[#5F6C64] dark:text-[#94A199]">
              Compte : {ROLE_SPACE_TITLE[roleKey]} · droits Supabase réels
            </span>

            <label htmlFor="store-switcher" className="sr-only">
              Magasin actif
            </label>
            <select
              id="store-switcher"
              value={storeId}
              onChange={(e) => setStoreId(e.target.value)}
              className="min-h-[34px] max-w-[190px] sm:max-w-none rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#1B221E] px-2.5 py-1 text-xs font-medium"
            >
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar max-w-full">
            <button
              type="button"
              onClick={() => setTutorialOpen(true)}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-[#D7D1C3] dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-[#082F56] dark:text-[#93C5FD] hover:bg-[#E8EEF4] dark:hover:bg-slate-800 whitespace-nowrap shrink-0 transition-colors"
            >
              <BookOpen className="h-3.5 w-3.5 text-[#082F56] dark:text-[#93C5FD]" />
              <span>Tutoriel</span>
            </button>
            <PWAInstallButton />

            <span
              role="status"
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 ${
                isOnline
                  ? 'border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#1B221E]'
                  : 'border-amber-400 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
              }`}
            >
              {isOnline ? <Wifi className="h-3.5 w-3.5 text-[#082F56]" /> : <WifiOff className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{isOnline ? 'Réseau disponible · Supabase requis' : 'Hors ligne · ventes bloquées'}</span>
              <span className="sm:hidden">{isOnline ? 'En ligne' : 'Hors ligne'}</span>
            </span>

            <div className="flex items-center rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#1B221E] p-0.5 shrink-0">
              {(['fr', 'ar', 'en'] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setLang(code)}
                  className={`min-h-[26px] rounded-md px-2 py-0.5 text-[11px] font-semibold uppercase ${
                    lang === code ? 'bg-[#082F56] text-white' : 'text-[#5F6C64] dark:text-[#94A199]'
                  }`}
                >
                  {code}
                </button>
              ))}
            </div>

            <button
              type="button"
              aria-label={darkMode ? 'Activer le thème clair' : 'Activer le thème sombre'}
              onClick={() => setDarkMode(!darkMode)}
              className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#1B221E] p-1.5 shrink-0"
            >
              {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1">
        {actionError && (
          <div
            role="alert"
            className="mx-auto mt-3 max-w-[1440px] px-4 sm:px-6"
          >
            <div className="flex items-center justify-between gap-3 rounded-xl border border-red-300 bg-red-50 px-4 py-2.5 text-xs text-red-900 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-200">
              <span>{actionError}</span>
              <button
                type="button"
                onClick={() => setActionError(null)}
                className="shrink-0 rounded-lg border border-red-300 dark:border-red-800 px-2.5 py-1 text-[11px] font-semibold"
              >
                Fermer
              </button>
            </div>
          </div>
        )}
        {workspaceLoadError && (
          <div role="alert" className="mx-auto mt-3 max-w-[1440px] px-4 sm:px-6">
            <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-200">
              {workspaceLoadError}
            </div>
          </div>
        )}
        {roleKey === 'courier' && !activeStaffMember && !workspaceLoadError && (
          <div role="alert" className="mx-auto mt-3 max-w-[1440px] px-4 sm:px-6">
            <div className="rounded-xl border border-amber-400 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              Profil Livreur introuvable dans les membres actifs de cette organisation. Vérifiez que votre compte est actif et que son identifiant Supabase correspond au membre déclaré.
            </div>
          </div>
        )}
        <Suspense fallback={<div className="p-6 text-sm text-[#5F6C64] dark:text-[#B6C1B9]">Chargement du module…</div>}>
        {space === 'storefront' && canAccessSpace(roleKey, 'storefront') && (
          <StorefrontView
            t={t}
            products={products}
            stockMovements={stockMovements}
            sales={sales}
            orders={orders}
            activeStore={activeStore}
            zones={zones}
            customer={customerProfile}
            cart={cart}
            isCartOpen={isCartOpen}
            onSetCartOpen={setIsCartOpen}
            onAddToCart={handleAddToCart}
            onUpdateCartQty={handleUpdateCartQty}
            onClearCart={() => setCart([])}
            onPlaceOrder={handlePlaceWebOrder}
            onOpenTracking={(tok) => {
              setTrackingToken(tok);
              if (canAccessSpace(roleKey, 'client')) {
                setSpace('client');
              } else {
                // Public customer order tracking lives at #/account; never escalate a customer into staff spaces.
                window.location.hash = '#/account';
              }
            }}
            shopConfig={shopConfig}
          />
        )}

        {space === 'client' && canAccessSpace(roleKey, 'client') && (
          <ClientTrackingView
            t={t}
            orders={orders}
            returns={returns}
            customer={customerProfile}
            stores={stores}
            zones={zones}
            initialToken={trackingToken}
            canViewCustomerAccount={false}
            onAddAddress={handleAddCustomerAddress}
            onRemoveAddress={handleRemoveCustomerAddress}
            onRequestReturn={({ orderId, productId, quantity, reason }) =>
              handleInitiateReturn({
                sourceType: 'web_order',
                sourceId: orderId,
                productId,
                quantity,
                reason,
              })
            }
          />
        )}

        {space === 'pos' && activeStaffMember && canAccessSpace(roleKey, 'pos') && (
          <PosView
            key={activeStaffMember.authUserId}
            t={t}
            actor={activeStaffMember}
            activeStore={activeStore}
            products={products}
            stockMovements={stockMovements}
            session={activeSession}
            sales={sales}
            isOnline={isOnline}
            onOpenSession={handleOpenSession}
            onCloseSession={handleCloseSession}
            onFinalizeSale={handleFinalizePosSale}
            onInitiateReturn={({ saleId, productId, quantity, reason }) =>
              handleInitiateReturn({
                sourceType: 'pos_sale',
                sourceId: saleId,
                productId,
                quantity,
                reason,
              })
            }
            actionRequest={posActionRequest}
            onModeChange={setPosMode}
            shopConfig={shopConfig}
          />
        )}

        {space === 'backoffice' && activeStaffMember && canAccessSpace(roleKey, 'backoffice') && (
          <BackofficeView
            t={t}
            actor={activeStaffMember}
            activeStore={activeStore}
            stores={stores}
            members={members}
            products={products}
            suppliers={suppliers}
            purchaseOrders={purchaseOrders}
            stockMovements={stockMovements}
            sessions={sessions}
            sales={sales}
            orders={orders}
            zones={zones}
            returns={returns}
            collections={collections}
            reconciliations={reconciliations}
            outbox={outbox}
            auditLogs={auditLogs}
            isOnline={isOnline}
            onDataChanged={refreshWorkspace}
            onAddStockMovement={handleAddStockMovement}
            onCreateProduct={handleCreateProduct}
            onUpdateProduct={handleUpdateProduct}
            onCreateSupplier={handleCreateSupplier}
            onUpdateSupplier={handleUpdateSupplier}
            onCreatePurchaseOrder={handleCreatePurchaseOrder}
            onReceivePurchaseOrder={handleReceivePurchaseOrder}
            onUpdatePurchaseOrder={handleUpdatePurchaseOrder}
            onCancelPurchaseOrder={handleCancelPurchaseOrder}
            onUpdateOrganizationMember={handleUpdateOrganizationMember}
            organizationInvitations={organizationInvitations}
            onInviteOrganizationMember={handleInviteOrganizationMember}
            onRevokeOrganizationInvitation={handleRevokeOrganizationInvitation}
            onOrderTransition={handleOrderTransition}
            onAssignCourier={handleAssignCourier}
            onReconcileCourier={handleReconcileCourier}
            onUpsertZone={handleUpsertZone}
            onInitiatePosReturn={({ saleId, productId, quantity, reason }) =>
              handleInitiateReturn({
                sourceType: 'pos_sale',
                sourceId: saleId,
                productId,
                quantity,
                reason,
              })
            }
            onProcessReturn={handleProcessReturn}
            activeTab={backofficeTab}
            onTabChange={setBackofficeTab}
            shopConfig={shopConfig}
            onSaveShopConfig={handleSaveShopConfig}
            onResetShopConfig={handleResetShopConfig}
          />
        )}

        {space === 'courier' && activeStaffMember && canAccessSpace(roleKey, 'courier') && (
          <CourierView
            actor={activeStaffMember}
            orders={orders}
            collections={collections}
            isOnline={isOnline}
            onAdvanceDelivery={handleAdvanceDelivery}
            onRecordFailedAttempt={handleRecordFailedAttempt}
            onRecordCodCollection={handleRecordCodCollection}
            activeTab={courierTab}
            onTabChange={setCourierTab}
          />
        )}
        </Suspense>
      </div>

      {/* Role-Dedicated Responsive Bottom Bar */}
      <RoleBottomBar
        roleKey={roleKey}
        space={space}
        cartCount={cartCount}
        posMode={posMode}
        posTicketCount={storeSalesCount}
        hasOpenSession={Boolean(activeSession)}
        courierTab={courierTab}
        courierCounts={courierCounts}
        backofficeTab={backofficeTab}
        pendingOutboxCount={pendingOutboxCount}
        onSelectSpace={(nextSpace) => {
          if (canAccessSpace(roleKey, nextSpace)) {
            setSpace(nextSpace);
          }
        }}
        onOpenCart={() => {
          if (canAccessSpace(roleKey, 'storefront')) {
            setSpace('storefront');
            setIsCartOpen(true);
          }
        }}
        onPosAction={(action) => {
          if (canAccessSpace(roleKey, 'pos')) {
            setSpace('pos');
            setPosActionRequest((prev) => ({ type: action, seq: (prev?.seq ?? 0) + 1 }));
          }
        }}
        onSelectCourierTab={(tab) => {
          if (canAccessSpace(roleKey, 'courier')) {
            setSpace('courier');
            setCourierTab(tab);
          }
        }}
        onSelectBackofficeTab={(tab) => {
          if (canAccessSpace(roleKey, 'backoffice')) {
            setSpace('backoffice');
            setBackofficeTab(tab);
          }
        }}
      />

      {accountOpen ? (
        <AccountPanel
          userEmail={authUser.email || authUser.id}
          userId={authUser.id}
          memberships={memberships}
          onClose={() => setAccountOpen(false)}
          onSignOut={() => { void supabase.auth.signOut().then(({ error }) => { if (!error) window.location.hash = '#/'; }); }}
          onRefresh={() => window.location.reload()}
          onEnterWorkspace={() => {
            setSpace(getDefaultSpaceForRole(roleKey));
            setAccountOpen(false);
          }}
        />
      ) : null}

      <OnboardingTutorialModal
        open={tutorialOpen}
        onClose={() => setTutorialOpen(false)}
        initialTrack={initialTutorialTrack}
        onPrimaryAction={(track) => {
          if (track === 'cashier' && canAccessSpace(roleKey, 'pos')) setSpace('pos');
          else if (track === 'manager' && canAccessSpace(roleKey, 'backoffice')) {
            setSpace('backoffice');
            setBackofficeTab('dashboard');
          } else if (track === 'courier' && canAccessSpace(roleKey, 'courier')) setSpace('courier');
        }}
      />

      {/* Quiet Footer */}
      <footer className="border-t border-[#E2DDD0] dark:border-[#26302B] bg-[#F3EFE5] dark:bg-[#151A17] pt-6 pb-24 px-4 sm:px-6 text-xs text-[#5F6C64] dark:text-[#94A199]">
        <div className="mx-auto max-w-[1440px] flex flex-wrap items-center justify-between gap-4">
          <span>© 2026 {shopConfig.shopName} · {shopConfig.wilaya} · Interfaces dédiées par rôle</span>
          <span>Transactions Supabase · Catalogue & Stock · Caisse POS</span>
        </div>
      </footer>
    </div>
  );
}
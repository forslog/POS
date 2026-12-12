import { useEffect, useMemo, useState } from 'react';
import { Moon, ShoppingBag, Sun, Wifi, WifiOff } from 'lucide-react';
import { BackofficeView, type BackofficeTab, type ProductFormPayload } from './components/BackofficeView';
import { ClientTrackingView } from './components/ClientTrackingView';
import { CourierView, type CourierFilterTab } from './components/CourierView';
import { PosView } from './components/PosView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { RoleBottomBar, type PosBottomAction } from './components/RoleBottomBar';
import { StorefrontView } from './components/StorefrontView';
import { getTranslations } from './domain/i18n';
import {
  computeSessionZReport,
  createProductRecord,
  receivePurchaseOrder,
  updateProductRecord,
  type WorkspaceBackupPayload,
} from './domain/reports';
import {
  addCustomerAddress,
  canAccessSpace,
  createReturnRequest,
  finalizePosSale,
  flushOutboxBatch,
  getDefaultSpaceForRole,
  placeWebOrder,
  processReturnStep,
  reconcileCourierCash,
  recordCodCollection,
  removeCustomerAddress,
  resolveAssetUrl,
  transitionDeliveryStatus,
  transitionOrderStatus,
  upsertDeliveryZone,
  upsertOrganizationMember,
} from './domain/rules';
import {
  DEFAULT_SHOP_CONFIG,
  DEMO_AUDIT_LOGS,
  DEMO_COD_COLLECTIONS,
  DEMO_CUSTOMER,
  DEMO_MEMBERS,
  DEMO_ORGANIZATION,
  DEMO_OUTBOX,
  DEMO_PRODUCTS,
  DEMO_PURCHASE_ORDERS,
  DEMO_RETURNS,
  DEMO_SALES,
  DEMO_SESSIONS,
  DEMO_STOCK_MOVEMENTS,
  DEMO_STORES,
  DEMO_SUPPLIERS,
  DEMO_WEB_ORDERS,
  DEMO_ZONES,
} from './domain/seed';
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
  Supplier,
  WebOrder,
} from './domain/types';

interface CartItem {
  product: Product;
  quantity: number;
}

const STORAGE_KEY = 'selsebil_workspace_v1';

const ROLE_SPACE_TITLE: Record<ActorRole, string> = {
  owner: 'Dirigeant · Gestion',
  admin: 'Admin · Configuration',
  manager: 'Gérant · Magasin',
  cashier: 'Vendeur · Caisse POS',
  courier: 'Livreur · Tournée COD',
  customer: 'Compte Client',
  guest: 'Boutique Publique',
};

export default function App() {
  const [roleKey, setRoleKey] = useState<ActorRole>('customer');
  const [space, setSpace] = useState<AppSpace>('storefront');
  const [storeId, setStoreId] = useState<string>(DEMO_STORES[0].id);
  const [lang, setLang] = useState<LanguageCode>('fr');
  const [darkMode, setDarkMode] = useState<boolean>(false);
  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [trackingToken, setTrackingToken] = useState<string>('');
  const [isCartOpen, setIsCartOpen] = useState<boolean>(false);
  const [backofficeTab, setBackofficeTab] = useState<BackofficeTab>('dashboard');
  const [courierTab, setCourierTab] = useState<CourierFilterTab>('active');
  const [posMode, setPosMode] = useState<'grid' | 'tickets'>('grid');
  const [posActionRequest, setPosActionRequest] = useState<{ type: PosBottomAction; seq: number } | null>(null);
  const [shopConfig, setShopConfig] = useState<ShopBrandConfig>(() => {
    try {
      const saved = localStorage.getItem('selsebil_shop_config_v1');
      if (saved) return { ...DEFAULT_SHOP_CONFIG, ...(JSON.parse(saved) as Partial<ShopBrandConfig>) };
    } catch { /* ignore */ }
    return DEFAULT_SHOP_CONFIG;
  });

  // Persistent operational state
  const [products, setProducts] = useState<Product[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return JSON.parse(saved).products ?? DEMO_PRODUCTS;
    } catch { /* ignore */ }
    return DEMO_PRODUCTS;
  });
  const [suppliers, setSuppliers] = useState<Supplier[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return JSON.parse(saved).suppliers ?? DEMO_SUPPLIERS;
    } catch { /* ignore */ }
    return DEMO_SUPPLIERS;
  });
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return JSON.parse(saved).purchaseOrders ?? DEMO_PURCHASE_ORDERS;
    } catch { /* ignore */ }
    return DEMO_PURCHASE_ORDERS;
  });
  const [stockMovements, setStockMovements] = useState<StockMovement[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return JSON.parse(saved).stockMovements ?? DEMO_STOCK_MOVEMENTS;
    } catch { /* ignore */ }
    return DEMO_STOCK_MOVEMENTS;
  });
  const [sessions, setSessions] = useState<RegisterSession[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return JSON.parse(saved).sessions ?? DEMO_SESSIONS;
    } catch { /* ignore */ }
    return DEMO_SESSIONS;
  });
  const [sales, setSales] = useState<Sale[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return JSON.parse(saved).sales ?? DEMO_SALES;
    } catch { /* ignore */ }
    return DEMO_SALES;
  });
  const [orders, setOrders] = useState<WebOrder[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return JSON.parse(saved).orders ?? DEMO_WEB_ORDERS;
    } catch { /* ignore */ }
    return DEMO_WEB_ORDERS;
  });
  const [collections, setCollections] = useState<CodCollection[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return JSON.parse(saved).collections ?? DEMO_COD_COLLECTIONS;
    } catch { /* ignore */ }
    return DEMO_COD_COLLECTIONS;
  });
  const [reconciliations, setReconciliations] = useState<CourierReconciliation[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return JSON.parse(saved).reconciliations ?? [];
    } catch { /* ignore */ }
    return [];
  });
  const [returns, setReturns] = useState<ReturnRecord[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return JSON.parse(saved).returns ?? DEMO_RETURNS;
    } catch { /* ignore */ }
    return DEMO_RETURNS;
  });
  const [outbox, setOutbox] = useState<OutboxEvent[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return JSON.parse(saved).outbox ?? DEMO_OUTBOX;
    } catch { /* ignore */ }
    return DEMO_OUTBOX;
  });
  const [zones, setZones] = useState<DeliveryZone[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return JSON.parse(saved).zones ?? DEMO_ZONES;
    } catch { /* ignore */ }
    return DEMO_ZONES;
  });
  const [members, setMembers] = useState<OrganizationMember[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return JSON.parse(saved).members ?? DEMO_MEMBERS;
    } catch { /* ignore */ }
    return DEMO_MEMBERS;
  });
  const [customerAddresses, setCustomerAddresses] = useState<CustomerAddress[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return JSON.parse(saved).customerAddresses ?? DEMO_CUSTOMER.addresses;
    } catch { /* ignore */ }
    return DEMO_CUSTOMER.addresses;
  });
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return JSON.parse(saved).auditLogs ?? DEMO_AUDIT_LOGS;
    } catch { /* ignore */ }
    return DEMO_AUDIT_LOGS;
  });
  const [cart, setCart] = useState<CartItem[]>([]);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          products,
          suppliers,
          purchaseOrders,
          stockMovements,
          sessions,
          sales,
          orders,
          collections,
          reconciliations,
          returns,
          outbox,
          zones,
          members,
          customerAddresses,
          auditLogs,
        }),
      );
    } catch { /* ignore */ }
  }, [
    products,
    suppliers,
    purchaseOrders,
    stockMovements,
    sessions,
    sales,
    orders,
    collections,
    reconciliations,
    returns,
    outbox,
    zones,
    members,
    customerAddresses,
    auditLogs,
  ]);

  useEffect(() => {
    try {
      localStorage.setItem('selsebil_shop_config_v1', JSON.stringify(shopConfig));
    } catch { /* ignore */ }
  }, [shopConfig]);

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
  const activeStore = DEMO_STORES.find((s) => s.id === storeId) || DEMO_STORES[0];
  const customerProfile = useMemo(
    () => ({ ...DEMO_CUSTOMER, addresses: customerAddresses }),
    [customerAddresses],
  );
  const activeStaffMember = useMemo(() => {
    return (
      members.find((m) => m.role === roleKey && m.isActive) ||
      members.find((m) => m.role === roleKey) ||
      null
    );
  }, [members, roleKey]);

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
      ? orders.filter((o) => o.assignedCourierUid === activeStaffMember.firebaseUid)
      : [];
    return {
      active: mine.filter((o) => !['delivered', 'returned_to_store', 'delivery_failed'].includes(o.deliveryStatus)).length,
      delivered: mine.filter((o) => o.deliveryStatus === 'delivered').length,
      failed: mine.filter((o) => o.deliveryStatus === 'delivery_failed' || o.attempts.some((a) => a.outcome === 'failed')).length,
    };
  }, [orders, activeStaffMember]);

  function handleRoleChange(nextRole: ActorRole) {
    setRoleKey(nextRole);
    setSpace(getDefaultSpaceForRole(nextRole));
    setIsCartOpen(false);
    setBackofficeTab('dashboard');
    setCourierTab('active');
    setPosMode('grid');
    setPosActionRequest(null);
  }

  async function syncOutboxToServer(eventsToSync: OutboxEvent[]) {
    const pending = eventsToSync.filter((e) => e.status === 'pending');
    if (pending.length > 0) {
      try {
        await fetch('/api/sync/push', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ events: pending }),
        });
      } catch {
        // Static-host fallback (e.g. GitHub Pages without Express backend) still updates local queue
      }
    }
    setOutbox((prev) => flushOutboxBatch(prev, true));
    setSales((prev) => prev.map((s) => ({ ...s, syncState: 'synced' })));
    setOrders((prev) => prev.map((o) => ({ ...o, syncState: 'synced' })));
  }

  function handleToggleOnline(nextOnline: boolean) {
    setIsOnline(nextOnline);
    if (nextOnline) {
      void syncOutboxToServer(outbox);
    }
  }

  function handleAddToCart(product: Product, qty: number = 1) {
    setCart((prev) => {
      const existing = prev.find((i) => i.product.id === product.id);
      if (existing) {
        return prev.map((i) => (i.product.id === product.id ? { ...i, quantity: i.quantity + qty } : i));
      }
      return [...prev, { product, quantity: qty }];
    });
  }

  function handleUpdateCartQty(productId: string, qty: number) {
    if (qty <= 0) {
      setCart((prev) => prev.filter((i) => i.product.id !== productId));
      return;
    }
    setCart((prev) => prev.map((i) => (i.product.id === productId ? { ...i, quantity: qty } : i)));
  }

  function handlePlaceWebOrder(payload: {
    customerName: string;
    customerPhone: string;
    wilaya: string;
    commune: string;
    addressLine: string;
    landmark?: string;
    fulfillmentMode: 'home_delivery' | 'click_and_collect';
  }): WebOrder {
    const orderNum = `CMD-2026-${String(403 + orders.length).padStart(4, '0')}`;
    const res = placeWebOrder({
      orderId: `ord-${Date.now()}`,
      orderNumber: orderNum,
      organizationId: DEMO_ORGANIZATION.id,
      storeId: activeStore.id,
      customerUid: roleKey === 'customer' ? DEMO_CUSTOMER.firebaseUid : undefined,
      customerName: payload.customerName,
      customerPhone: payload.customerPhone,
      wilaya: payload.wilaya,
      commune: payload.commune,
      addressLine: payload.addressLine,
      landmark: payload.landmark,
      fulfillmentMode: payload.fulfillmentMode,
      items: cart,
      zones,
      isOnline,
      idempotencyKey: `web-${Date.now()}`,
      nowIso: new Date().toISOString(),
    });
    setOrders((prev) => [res.order, ...prev]);
    setOutbox((prev) => [res.outboxEvent, ...prev]);
    return res.order;
  }

  function handleOpenSession(openingCashMinor: number) {
    if (!activeStaffMember) return;
    const newSession: RegisterSession = {
      id: `sess-${Date.now()}`,
      organizationId: DEMO_ORGANIZATION.id,
      storeId: activeStore.id,
      registerId: activeStore.registerId,
      openedByUid: activeStaffMember.firebaseUid,
      openedByName: activeStaffMember.displayName,
      openingCashMinor,
      status: 'open',
      openedAt: new Date().toISOString(),
    };
    setSessions((prev) => [newSession, ...prev]);
  }

  function handleCloseSession(closingCashMinor: number, varianceNote?: string) {
    if (!activeSession) return;
    const zReport = computeSessionZReport(
      { ...activeSession, closingCashMinor },
      sales,
    );
    setSessions((prev) =>
      prev.map((s) =>
        s.id === activeSession.id
          ? {
              ...s,
              status: 'closed',
              closingCashMinor,
              expectedCashMinor: zReport.expectedCashMinor,
              varianceMinor: zReport.varianceMinor,
              varianceNote,
              closedAt: new Date().toISOString(),
            }
          : s,
      ),
    );
  }

  function handleImportBackup(backup: WorkspaceBackupPayload) {
    setProducts(backup.products);
    setStockMovements(backup.stockMovements);
    setSales(backup.sales);
    if (Array.isArray(backup.suppliers)) setSuppliers(backup.suppliers as Supplier[]);
    if (Array.isArray(backup.purchaseOrders)) setPurchaseOrders(backup.purchaseOrders as PurchaseOrder[]);
    if (Array.isArray(backup.sessions)) setSessions(backup.sessions as RegisterSession[]);
    if (Array.isArray(backup.orders)) setOrders(backup.orders as WebOrder[]);
    if (Array.isArray(backup.collections)) setCollections(backup.collections as CodCollection[]);
    if (Array.isArray(backup.reconciliations)) setReconciliations(backup.reconciliations);
    if (Array.isArray(backup.returns)) setReturns(backup.returns as ReturnRecord[]);
    if (Array.isArray(backup.outbox)) setOutbox(backup.outbox);
    if (Array.isArray(backup.zones)) setZones(backup.zones);
    if (Array.isArray(backup.members)) setMembers(backup.members);
    if (Array.isArray(backup.auditLogs)) setAuditLogs(backup.auditLogs);
    if (Array.isArray(backup.customerAddresses)) setCustomerAddresses(backup.customerAddresses);
    if (backup.shopConfig) setShopConfig({ ...DEFAULT_SHOP_CONFIG, ...backup.shopConfig });
  }

  function handleFinalizePosSale(payload: {
    items: { product: Product; quantity: number }[];
    discountMinor: number;
    paymentMethod: 'cash' | 'card' | 'mixed';
    amountTenderedMinor: number;
    customerName?: string;
    idempotencyKey: string;
  }): Sale {
    if (!activeStaffMember) {
      throw new Error('Compte employé requis pour encaisser.');
    }
    const receiptNumber = `TK-2026-${String(1002 + sales.length).padStart(4, '0')}`;
    const res = finalizePosSale({
      saleId: `sale-${Date.now()}`,
      receiptNumber,
      organizationId: DEMO_ORGANIZATION.id,
      storeId: activeStore.id,
      warehouseId: activeStore.warehouseId,
      registerId: activeStore.registerId,
      session: activeSession,
      actor: activeStaffMember,
      customerName: payload.customerName,
      paymentMethod: payload.paymentMethod,
      amountTenderedMinor: payload.amountTenderedMinor,
      discountMinor: payload.discountMinor,
      items: payload.items,
      existingSales: sales,
      stockMovements,
      isOnline,
      deviceId: `pos-${activeStore.registerId}`,
      idempotencyKey: payload.idempotencyKey,
      nowIso: new Date().toISOString(),
    });
    if (!res.replayed) {
      setSales((prev) => [res.sale, ...prev]);
      setStockMovements((prev) => [...prev, ...res.movements]);
      setOutbox((prev) => [res.outboxEvent, ...prev]);
      setAuditLogs((prev) => [res.auditLog, ...prev]);
    }
    return res.sale;
  }

  function handleCreateProduct(payload: ProductFormPayload) {
    if (!activeStaffMember) return;
    const res = createProductRecord({
      id: `prod-${Date.now()}`,
      organizationId: DEMO_ORGANIZATION.id,
      warehouseId: activeStore.warehouseId,
      ...payload,
      existingProducts: products,
      actor: activeStaffMember,
      nowIso: new Date().toISOString(),
    });
    setProducts((prev) => [res.product, ...prev]);
    if (res.initialMovement) {
      setStockMovements((prev) => [...prev, res.initialMovement!]);
    }
    setAuditLogs((prev) => [res.auditLog, ...prev]);
  }

  function handleUpdateProduct(productId: string, payload: ProductFormPayload) {
    if (!activeStaffMember) return;
    const existing = products.find((p) => p.id === productId);
    if (!existing) return;
    const res = updateProductRecord({
      existing,
      patch: payload,
      allProducts: products,
      actor: activeStaffMember,
      nowIso: new Date().toISOString(),
    });
    setProducts((prev) => prev.map((p) => (p.id === productId ? res.product : p)));
    setAuditLogs((prev) => [res.auditLog, ...prev]);
  }

  function handleCreateSupplier(payload: {
    name: string;
    contactName: string;
    phone: string;
    email: string;
    wilaya: string;
    nif?: string;
  }) {
    const sup: Supplier = {
      id: `sup-${Date.now()}`,
      organizationId: DEMO_ORGANIZATION.id,
      name: payload.name.trim(),
      contactName: payload.contactName.trim(),
      phone: payload.phone.trim(),
      email: payload.email.trim(),
      wilaya: payload.wilaya.trim(),
      nif: payload.nif?.trim() || undefined,
      isActive: true,
    };
    setSuppliers((prev) => [sup, ...prev]);
  }

  function handleCreatePurchaseOrder(payload: {
    supplierId: string;
    productId: string;
    quantity: number;
    unitCostMinor: number;
    note?: string;
  }) {
    if (!activeStaffMember) return;
    const sup = suppliers.find((s) => s.id === payload.supplierId);
    const prod = products.find((p) => p.id === payload.productId);
    if (!sup || !prod) return;
    const po: PurchaseOrder = {
      id: `po-${Date.now()}`,
      poNumber: `BCF-2026-${String(302 + purchaseOrders.length).padStart(4, '0')}`,
      organizationId: DEMO_ORGANIZATION.id,
      storeId: activeStore.id,
      warehouseId: activeStore.warehouseId,
      supplierId: sup.id,
      supplierName: sup.name,
      status: 'ordered',
      lines: [
        {
          productId: prod.id,
          snapshotName: prod.name,
          snapshotSku: prod.sku,
          quantity: payload.quantity,
          unitCostMinor: payload.unitCostMinor,
        },
      ],
      totalCostMinor: Math.round(payload.quantity * payload.unitCostMinor),
      createdByUid: activeStaffMember.firebaseUid,
      createdAt: new Date().toISOString(),
      note: payload.note?.trim() || undefined,
    };
    setPurchaseOrders((prev) => [po, ...prev]);
  }

  function handleReceivePurchaseOrder(poId: string) {
    if (!activeStaffMember) return;
    const po = purchaseOrders.find((item) => item.id === poId);
    if (!po) return;
    const res = receivePurchaseOrder({
      po,
      actor: activeStaffMember,
      isOnline,
      deviceId: `bo-${activeStore.id}`,
      nowIso: new Date().toISOString(),
    });
    setPurchaseOrders((prev) => prev.map((item) => (item.id === poId ? res.updatedPo : item)));
    setStockMovements((prev) => [...prev, ...res.movements]);
    setOutbox((prev) => [res.outboxEvent, ...prev]);
    setAuditLogs((prev) => [res.auditLog, ...prev]);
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
      actorUid: activeStaffMember?.firebaseUid || DEMO_CUSTOMER.firebaseUid,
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

  function handleOrderTransition(orderId: string, nextStatus: OrderStatus, note?: string) {
    if (!activeStaffMember) return;
    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? transitionOrderStatus(o, nextStatus, activeStaffMember, new Date().toISOString(), note) : o)),
    );
  }

  function handleAssignCourier(orderId: string, courierUid: string) {
    const courier = members.find((m) => m.firebaseUid === courierUid);
    if (!courier || !activeStaffMember) return;
    setOrders((prev) =>
      prev.map((o) => {
        if (o.id !== orderId) return o;
        return {
          ...o,
          assignedCourierUid: courier.firebaseUid,
          assignedCourierName: courier.displayName,
          deliveryStatus: 'assigned',
          updatedAt: new Date().toISOString(),
          timeline: [
            ...o.timeline,
            {
              id: `tl-${o.id}-asg-${Date.now()}`,
              timestamp: new Date().toISOString(),
              actorUid: activeStaffMember.firebaseUid,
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

  function handleAdvanceDelivery(orderId: string, nextStatus: DeliveryStatus, note?: string) {
    if (!activeStaffMember) return;
    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? transitionDeliveryStatus(o, nextStatus, activeStaffMember, new Date().toISOString(), note) : o)),
    );
  }

  function handleRecordFailedAttempt(orderId: string, reason: string) {
    if (!activeStaffMember) return;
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
              courierUid: activeStaffMember.firebaseUid,
              outcome: 'failed',
              reason,
            },
          ],
        };
      }),
    );
  }

  function handleRecordCodCollection(payload: {
    orderId: string;
    amountMinor: number;
    recipientName: string;
    otpInput: string;
    signatureDataUrl?: string;
    idempotencyKey: string;
  }) {
    if (!activeStaffMember) return;
    const order = orders.find((o) => o.id === payload.orderId);
    if (!order) return;
    const res = recordCodCollection({
      order,
      courier: activeStaffMember,
      amountMinor: payload.amountMinor,
      recipientName: payload.recipientName,
      otpInput: payload.otpInput,
      signatureDataUrl: payload.signatureDataUrl,
      deviceId: 'mobile-courier-1',
      idempotencyKey: payload.idempotencyKey,
      existingCollections: collections,
      isOnline,
      nowIso: new Date().toISOString(),
    });
    if (!res.replayed) {
      setOrders((prev) => prev.map((o) => (o.id === payload.orderId ? res.updatedOrder : o)));
      setCollections((prev) => [res.collection, ...prev]);
      setOutbox((prev) => [res.outboxEvent, ...prev]);
    }
  }

  function handleReconcileCourier(courierUid: string, handedOverMinor: number, justification?: string) {
    if (!activeStaffMember) return;
    const courier = members.find((m) => m.firebaseUid === courierUid);
    if (!courier) return;
    const rec = reconcileCourierCash({
      id: `rec-${Date.now()}`,
      organizationId: DEMO_ORGANIZATION.id,
      storeId: activeStore.id,
      courierUid,
      courierName: courier.displayName,
      collections,
      handedOverMinor,
      justification,
      verifiedBy: activeStaffMember,
      nowIso: new Date().toISOString(),
    });
    setReconciliations((prev) => [rec, ...prev]);
    setCollections((prev) =>
      prev.map((c) => (rec.collectionIds.includes(c.id) ? { ...c, reconciled: true, reconciliationId: rec.id } : c)),
    );
  }

  function handleUpsertZone(payload: {
    zoneId?: string;
    wilaya: string;
    commune: string;
    feeMinor: number;
    freeThresholdMinor: number | null;
    minOrderMinor: number;
    estimatedDelayLabel: string;
    isActive: boolean;
  }) {
    if (!activeStaffMember) return;
    const res = upsertDeliveryZone({
      ...payload,
      organizationId: DEMO_ORGANIZATION.id,
      storeId: activeStore.id,
      existingZones: zones,
      actor: activeStaffMember,
      nowIso: new Date().toISOString(),
    });
    setZones(res.zones);
    setAuditLogs((prev) => [res.auditLog, ...prev]);
  }

  function handleUpsertMember(payload: {
    memberId?: string;
    displayName: string;
    email: string;
    role: StaffRole;
    storeIds: string[];
    maxDiscountBps: number;
    maxRefundMinor: number;
    isActive: boolean;
  }) {
    if (!activeStaffMember) return;
    const res = upsertOrganizationMember({
      ...payload,
      organizationId: DEMO_ORGANIZATION.id,
      existingMembers: members,
      actor: activeStaffMember,
      nowIso: new Date().toISOString(),
    });
    setMembers(res.members);
    setAuditLogs((prev) => [res.auditLog, ...prev]);
  }

  function handleAddCustomerAddress(payload: Omit<CustomerAddress, 'id'>) {
    setCustomerAddresses((prev) => addCustomerAddress(prev, payload));
  }

  function handleRemoveCustomerAddress(addressId: string) {
    setCustomerAddresses((prev) => removeCustomerAddress(prev, addressId));
  }

  function handleAddStockMovement(productId: string, delta: number, reason: 'purchase_receipt' | 'adjustment') {
    if (!activeStaffMember) return;
    const mov: StockMovement = {
      id: `mov-${Date.now()}`,
      organizationId: DEMO_ORGANIZATION.id,
      warehouseId: activeStore.warehouseId,
      productId,
      delta,
      reason,
      referenceType: 'manual',
      referenceId: `man-${Date.now()}`,
      actorUid: activeStaffMember.firebaseUid,
      idempotencyKey: `stk-${Date.now()}`,
      createdAt: new Date().toISOString(),
    };
    setStockMovements((prev) => [...prev, mov]);
  }

  const navSpaces: { id: AppSpace; label: string }[] = [
    ...(canAccessSpace(roleKey, 'storefront') ? [{ id: 'storefront' as const, label: t.navStore }] : []),
    ...(canAccessSpace(roleKey, 'client') ? [{ id: 'client' as const, label: t.navTrack }] : []),
    ...(canAccessSpace(roleKey, 'backoffice') ? [{ id: 'backoffice' as const, label: t.navBackoffice }] : []),
    ...(canAccessSpace(roleKey, 'pos') ? [{ id: 'pos' as const, label: t.navPos }] : []),
    ...(canAccessSpace(roleKey, 'courier') ? [{ id: 'courier' as const, label: t.navCourier }] : []),
  ];

  const showCartAction = canAccessSpace(roleKey, 'storefront');

  return (
    <div className="min-h-screen flex flex-col bg-[#F9F7F2] text-[#1D2420] dark:bg-[#111513] dark:text-[#EEF1EE]">
      {/* Strict 3-Zone Top Bar Contract on desktop; clean responsive mobile bar */}
      <header className="sticky top-0 z-40 border-b border-[#E2DDD0] dark:border-[#26302B] bg-[#F9F7F2]/95 dark:bg-[#111513]/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-2 sm:gap-4 md:gap-8 px-4 py-3 sm:px-6">
          {/* Zone 1: Single wordmark + configured shop logo */}
          <button
            type="button"
            onClick={() => setSpace(getDefaultSpaceForRole(roleKey))}
            className="inline-flex min-w-0 max-w-[195px] sm:max-w-none items-center gap-2 font-display text-base sm:text-xl font-semibold tracking-tight text-[#1D2420] dark:text-[#EEF1EE] whitespace-nowrap text-left"
          >
            <img
              src={resolveAssetUrl(shopConfig.logoUrl) || resolveAssetUrl(DEFAULT_SHOP_CONFIG.logoUrl)}
              alt={`Logo ${shopConfig.shopName}`}
              className="h-7 w-7 rounded-lg object-contain bg-white p-0.5 border border-[#E2DDD0] dark:border-[#2C3731] shrink-0"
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
                    ? 'border-[#2F684E] text-[#2F684E] dark:text-[#7EC49E]'
                    : 'border-transparent text-[#4E5A53] dark:text-[#A9B5AE] hover:text-[#1D2420] dark:hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: 1 primary CTA matching dedicated role */}
          <div className="shrink-0 min-w-0">
            {showCartAction ? (
              <button
                type="button"
                onClick={() => {
                  setSpace('storefront');
                  setIsCartOpen(true);
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-[#2F684E] px-3 sm:px-4 py-2 text-xs font-semibold text-white hover:bg-[#25543E] transition-colors whitespace-nowrap shrink-0"
              >
                <ShoppingBag className="h-4 w-4" />
                <span>
                  {t.navCart} ({cartCount})
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setSpace(getDefaultSpaceForRole(roleKey))}
                className="inline-flex max-w-[145px] sm:max-w-none items-center gap-2 rounded-xl bg-[#1D2420] dark:bg-[#2F684E] px-3 sm:px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0"
              >
                <span className="truncate">{ROLE_SPACE_TITLE[roleKey]}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Mobile-only clean non-sticky space switcher strip */}
      {navSpaces.length > 1 && (
        <nav
          aria-label="Navigation mobile"
          className="md:hidden border-b border-[#E2DDD0] dark:border-[#26302B] bg-[#F9F7F2] dark:bg-[#111513] px-4 py-2 flex items-center gap-4 overflow-x-auto"
        >
          {navSpaces.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSpace(item.id)}
              className={`text-xs font-medium whitespace-nowrap shrink-0 pb-1 border-b-2 ${
                space === item.id
                  ? 'border-[#2F684E] text-[#2F684E] dark:text-[#7EC49E]'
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
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-medium text-[#5F6C64] dark:text-[#94A199]">
              Rôle dédié (DZD)
            </span>
            <label htmlFor="role-switcher" className="sr-only">
              Rôle actif
            </label>
            <select
              id="role-switcher"
              value={roleKey}
              onChange={(e) => handleRoleChange(e.target.value as ActorRole)}
              className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#1B221E] px-2.5 py-1 text-xs font-medium"
            >
              <option value="customer">Client · Meriem Zerrouki</option>
              <option value="guest">Visiteur · Boutique publique</option>
              <option value="cashier">Vendeur POS · Lina Haddad</option>
              <option value="courier">Livreur · Karim Belkacem</option>
              <option value="manager">Gérant · Sofiane Boudiaf</option>
              <option value="admin">Admin · Nadia Mansouri</option>
              <option value="owner">Owner · Yacine Benali</option>
            </select>

            <label htmlFor="store-switcher" className="sr-only">
              Magasin actif
            </label>
            <select
              id="store-switcher"
              value={storeId}
              onChange={(e) => setStoreId(e.target.value)}
              className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#1B221E] px-2.5 py-1 text-xs font-medium"
            >
              {DEMO_STORES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <PWAInstallButton />

            <button
              type="button"
              onClick={() => handleToggleOnline(!isOnline)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                isOnline
                  ? 'border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#1B221E]'
                  : 'border-amber-400 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
              }`}
            >
              {isOnline ? <Wifi className="h-3.5 w-3.5 text-[#2F684E]" /> : <WifiOff className="h-3.5 w-3.5" />}
              <span>
                {isOnline
                  ? pendingOutboxCount > 0
                    ? `En ligne · ${pendingOutboxCount} en attente`
                    : 'Synchronisé'
                  : `Hors ligne · Outbox (${pendingOutboxCount})`}
              </span>
            </button>

            <div className="flex items-center rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#1B221E] p-0.5">
              {(['fr', 'ar', 'en'] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setLang(code)}
                  className={`rounded-md px-2 py-0.5 text-[11px] font-semibold uppercase ${
                    lang === code ? 'bg-[#2F684E] text-white' : 'text-[#5F6C64] dark:text-[#94A199]'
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
              className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#1B221E] p-1.5"
            >
              {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1">
        {space === 'storefront' && canAccessSpace(roleKey, 'storefront') && (
          <StorefrontView
            t={t}
            products={products}
            stockMovements={stockMovements}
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
              if (canAccessSpace(roleKey, 'client')) setSpace('client');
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
            stores={DEMO_STORES}
            zones={zones}
            initialToken={trackingToken}
            canViewCustomerAccount={roleKey === 'customer'}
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
            stores={DEMO_STORES}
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
            onAddStockMovement={handleAddStockMovement}
            onCreateProduct={handleCreateProduct}
            onUpdateProduct={handleUpdateProduct}
            onCreateSupplier={handleCreateSupplier}
            onCreatePurchaseOrder={handleCreatePurchaseOrder}
            onReceivePurchaseOrder={handleReceivePurchaseOrder}
            onOrderTransition={handleOrderTransition}
            onAssignCourier={handleAssignCourier}
            onReconcileCourier={handleReconcileCourier}
            onUpsertZone={handleUpsertZone}
            onUpsertMember={handleUpsertMember}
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
            onFlushOutbox={() => void syncOutboxToServer(outbox)}
            onImportBackup={handleImportBackup}
            activeTab={backofficeTab}
            onTabChange={setBackofficeTab}
            shopConfig={shopConfig}
            onSaveShopConfig={(next) => setShopConfig(next)}
            onResetShopConfig={() => setShopConfig(DEFAULT_SHOP_CONFIG)}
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

      {/* Quiet Footer */}
      <footer className="border-t border-[#E2DDD0] dark:border-[#26302B] bg-[#F3EFE5] dark:bg-[#151A17] pt-6 pb-24 px-4 sm:px-6 text-xs text-[#5F6C64] dark:text-[#94A199]">
        <div className="mx-auto max-w-[1440px] flex flex-wrap items-center justify-between gap-4">
          <span>© 2026 {shopConfig.shopName} · {shopConfig.wilaya} · Interfaces dédiées par rôle</span>
          <span>PWA Offline-First · Paiement COD · Ventes finalisées immuables</span>
        </div>
      </footer>
    </div>
  );
}

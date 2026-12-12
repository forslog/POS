import { useMemo, useState } from 'react';
import {
  BarChart3,
  Boxes,
  Cloud,
  Download,
  FilePlus2,
  LayoutDashboard,
  Lock,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Shield,
  Store as StoreIcon,
  Truck,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  computeSalesMarginReport,
  computeSessionZReport,
  generateCsvContent,
  validateWorkspaceBackup,
  type SessionZReport,
  type WorkspaceBackupPayload,
} from '../domain/reports';
import { computeStockBalance, formatMoneyDzd, hasPermission } from '../domain/rules';
import { DEFAULT_ORGANIZATION_QUOTAS, DEFAULT_SHOP_CONFIG } from '../domain/defaults';
import { ShopSettingsPanel } from './ShopSettingsPanel';
import { ZReportModal } from './ZReportModal';
import type { Translations } from '../domain/i18n';
import type {
  AuditLogEntry,
  CodCollection,
  CourierReconciliation,
  DeliveryZone,
  InspectionCondition,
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
  Store,
  Supplier,
  WebOrder,
} from '../domain/types';
import { IntegrationsAdminPanel } from './IntegrationsAdminPanel';

export type BackofficeTab =
  | 'dashboard'
  | 'catalog'
  | 'suppliers'
  | 'orders'
  | 'returns'
  | 'reports'
  | 'team'
  | 'sync'
  | 'store_config'
  | 'integrations';

export interface ProductFormPayload {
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
}

interface BackofficeViewProps {
  t: Translations;
  actor: OrganizationMember;
  activeStore: Store;
  stores?: Store[];
  members?: OrganizationMember[];
  products: Product[];
  suppliers: Supplier[];
  purchaseOrders: PurchaseOrder[];
  stockMovements: StockMovement[];
  sessions: RegisterSession[];
  sales: Sale[];
  orders: WebOrder[];
  zones: DeliveryZone[];
  returns: ReturnRecord[];
  collections: CodCollection[];
  reconciliations: CourierReconciliation[];
  outbox: OutboxEvent[];
  auditLogs: AuditLogEntry[];
  isOnline: boolean;
  onAddStockMovement: (productId: string, delta: number, reason: 'purchase_receipt' | 'adjustment') => Promise<void>;
  onCreateProduct: (payload: ProductFormPayload) => Promise<void>;
  onUpdateProduct: (productId: string, payload: ProductFormPayload) => Promise<void>;
  onCreateSupplier: (payload: {
    name: string;
    contactName: string;
    phone: string;
    email: string;
    wilaya: string;
    nif?: string;
  }) => void;
  onCreatePurchaseOrder: (payload: {
    supplierId: string;
    productId: string;
    quantity: number;
    unitCostMinor: number;
    note?: string;
  }) => void;
  onReceivePurchaseOrder: (poId: string) => void;
  onOrderTransition: (orderId: string, nextStatus: OrderStatus, note?: string) => void;
  onAssignCourier: (orderId: string, courierUid: string) => void;
  onReconcileCourier: (courierUid: string, handedOverMinor: number, justification?: string) => void;
  onUpsertZone?: (payload: {
    zoneId?: string;
    wilaya: string;
    commune: string;
    feeMinor: number;
    freeThresholdMinor: number | null;
    minOrderMinor: number;
    estimatedDelayLabel: string;
    isActive: boolean;
  }) => void;
  onUpsertMember?: (payload: {
    memberId?: string;
    displayName: string;
    email: string;
    role: StaffRole;
    storeIds: string[];
    maxDiscountBps: number;
    maxRefundMinor: number;
    isActive: boolean;
  }) => void;
  onInitiatePosReturn?: (payload: {
    saleId: string;
    productId: string;
    quantity: number;
    reason: string;
  }) => void;
  onProcessReturn: (returnId: string, nextStatus: ReturnStatus, condition?: InspectionCondition) => void;
  onFlushOutbox: () => void;
  onImportBackup: (backup: WorkspaceBackupPayload) => void;
  activeTab?: BackofficeTab;
  onTabChange?: (tab: BackofficeTab) => void;
  shopConfig?: ShopBrandConfig;
  onSaveShopConfig?: (next: ShopBrandConfig) => void;
  onResetShopConfig?: () => void;
}

function downloadCsvFile(filename: string, csvContent: string) {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function BackofficeView({
  t,
  actor,
  activeStore,
  stores,
  members,
  products,
  suppliers,
  purchaseOrders,
  stockMovements,
  sessions,
  sales,
  orders,
  zones,
  returns,
  collections,
  reconciliations,
  outbox,
  auditLogs,
  isOnline,
  onAddStockMovement,
  onCreateProduct,
  onUpdateProduct,
  onCreateSupplier,
  onCreatePurchaseOrder,
  onReceivePurchaseOrder,
  onOrderTransition,
  onAssignCourier,
  onReconcileCourier,
  onUpsertZone,
  onUpsertMember,
  onInitiatePosReturn,
  onProcessReturn,
  onFlushOutbox,
  onImportBackup,
  activeTab,
  onTabChange,
  shopConfig,
  onSaveShopConfig,
  onResetShopConfig,
}: BackofficeViewProps) {
  const [internalTab, setInternalTab] = useState<BackofficeTab>('dashboard');
  const tab = activeTab ?? internalTab;

  function selectTab(nextTab: BackofficeTab) {
    setInternalTab(nextTab);
    onTabChange?.(nextTab);
  }
  const activeMembersList = members ?? [];
  const activeStoresList = stores ?? [activeStore];

  const [stockProdId, setStockProdId] = useState(products[0]?.id || '');
  const [stockQty, setStockQty] = useState('10');
  const [stockSaving, setStockSaving] = useState(false);
  const [handedOverDzd, setHandedOverDzd] = useState('');
  const [recJustification, setRecJustification] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [activeZReport, setActiveZReport] = useState<SessionZReport | null>(null);

  // Delivery Zone editor state
  const [zoneFormOpen, setZoneFormOpen] = useState(false);
  const [editingZoneId, setEditingZoneId] = useState<string | undefined>(undefined);
  const [zoneWilaya, setZoneWilaya] = useState('');
  const [zoneCommune, setZoneCommune] = useState('Toutes communes');
  const [zoneFeeDzd, setZoneFeeDzd] = useState('500');
  const [zoneFreeDzd, setZoneFreeDzd] = useState('20000');
  const [zoneMinDzd, setZoneMinDzd] = useState('1000');
  const [zoneDelay, setZoneDelay] = useState('24–48 h');
  const [zoneActive, setZoneActive] = useState(true);

  // Team Member editor state
  const [memberFormOpen, setMemberFormOpen] = useState(false);
  const [editingMemberId, setEditingMemberId] = useState<string | undefined>(undefined);
  const [memName, setMemName] = useState('');
  const [memEmail, setMemEmail] = useState('');
  const [memRole, setMemRole] = useState<StaffRole>('cashier');
  const [memDiscountPct, setMemDiscountPct] = useState('5');
  const [memRefundDzd, setMemRefundDzd] = useState('2000');
  const [memActive, setMemActive] = useState(true);

  // Quick POS return creator state
  const [posRetOpen, setPosRetOpen] = useState(false);
  const [posRetSaleId, setPosRetSaleId] = useState(sales[0]?.id || '');
  const [posRetProdId, setPosRetProdId] = useState(sales[0]?.lines[0]?.productId || '');
  const [posRetQty, setPosRetQty] = useState('1');
  const [posRetReason, setPosRetReason] = useState('');

  // Product Create / Edit modal state
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [productSaving, setProductSaving] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [prodSku, setProdSku] = useState('');
  const [prodBarcode, setProdBarcode] = useState('');
  const [prodName, setProdName] = useState('');
  const [prodCategory, setProdCategory] = useState('Robinetterie');
  const [prodDesc, setProdDesc] = useState('');
  const [prodUnit, setProdUnit] = useState('pièce');
  const [prodPriceDzd, setProdPriceDzd] = useState('1500');
  const [prodCostDzd, setProdCostDzd] = useState('950');
  const [prodInitialStock, setProdInitialStock] = useState('10');
  const [prodImageUrl, setProdImageUrl] = useState('');
  const [prodImageSource, setProdImageSource] = useState('');
  const [prodIsExactPhoto, setProdIsExactPhoto] = useState(false);
  const [prodAllowOffline, setProdAllowOffline] = useState(true);
  const [prodIsPublic, setProdIsPublic] = useState(true);

  // Supplier & PO state
  const [supFormOpen, setSupFormOpen] = useState(false);
  const [supName, setSupName] = useState('');
  const [supContact, setSupContact] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supEmail, setSupEmail] = useState('');
  const [supWilaya, setSupWilaya] = useState('Alger');
  const [supNif, setSupNif] = useState('');

  const [poSupplierId, setPoSupplierId] = useState(suppliers[0]?.id || '');
  const [poProductId, setPoProductId] = useState(products[0]?.id || '');
  const [poQty, setPoQty] = useState('15');
  const [poUnitCostDzd, setPoUnitCostDzd] = useState('800');
  const [poNote, setPoNote] = useState('');

  const couriers = useMemo(
    () => activeMembersList.filter((m) => m.role === 'courier' && m.isActive),
    [activeMembersList],
  );
  const [selectedCourierUid, setSelectedCourierUid] = useState(couriers[0]?.authUserId || '');
  const resolvedCourierUid = couriers.some((c) => c.authUserId === selectedCourierUid)
    ? selectedCourierUid
    : couriers[0]?.authUserId || '';

  const totalPosRevenueMinor = useMemo(() => sales.reduce((sum, s) => sum + s.totalMinor, 0), [sales]);
  const pendingCodMinor = useMemo(
    () =>
      orders
        .filter((o) => o.paymentStatus === 'pending_collection' && o.orderStatus !== 'cancelled')
        .reduce((sum, o) => sum + o.totalMinor, 0),
    [orders],
  );
  const lowStockCount = useMemo(
    () => products.filter((p) => computeStockBalance(stockMovements, activeStore.warehouseId, p.id) <= 5).length,
    [products, stockMovements, activeStore.warehouseId],
  );
  const pendingOutboxCount = outbox.filter((e) => e.status === 'pending' || e.status === 'conflict').length;
  const marginReport = useMemo(() => computeSalesMarginReport(sales, products), [sales, products]);

  const navItems: { id: BackofficeTab; label: string; icon: typeof LayoutDashboard; allowed: boolean }[] = [
    { id: 'dashboard', label: 'Tableau de bord', icon: LayoutDashboard, allowed: true },
    { id: 'catalog', label: 'Catalogue & Stock', icon: Boxes, allowed: hasPermission(actor, 'products.manage') },
    {
      id: 'suppliers',
      label: 'Fournisseurs & Achats',
      icon: Users,
      allowed: hasPermission(actor, 'suppliers.manage'),
    },
    { id: 'orders', label: 'Commandes & COD', icon: Truck, allowed: hasPermission(actor, 'orders.view') },
    { id: 'returns', label: 'Ventes & Retours', icon: RotateCcw, allowed: hasPermission(actor, 'sales.view_all') },
    { id: 'reports', label: 'Rapports & Exports', icon: BarChart3, allowed: hasPermission(actor, 'sales.view_all') },
    { id: 'team', label: 'Équipe & Quotas', icon: Shield, allowed: actor.role === 'owner' || actor.role === 'admin' },
    { id: 'sync', label: `Sync & Outbox (${pendingOutboxCount})`, icon: RefreshCw, allowed: true },
    {
      id: 'store_config',
      label: 'Boutique & Logo',
      icon: StoreIcon,
      allowed: hasPermission(actor, 'store.manage'),
    },
    {
      id: 'integrations',
      label: 'Supabase',
      icon: Cloud,
      allowed: hasPermission(actor, 'integrations.manage'),
    },
  ];

  const pendingCourierCollections = useMemo(
    () => collections.filter((c) => !c.reconciled && (!resolvedCourierUid || c.courierUid === resolvedCourierUid)),
    [collections, resolvedCourierUid],
  );
  const expectedCourierMinor = pendingCourierCollections.reduce((s, c) => s + c.amountMinor, 0);

  function openCreateProductModal() {
    setEditingProduct(null);
    setProdSku('');
    setProdBarcode('');
    setProdName('');
    setProdCategory('Robinetterie');
    setProdDesc('');
    setProdUnit('pièce');
    setProdPriceDzd('1500');
    setProdCostDzd('950');
    setProdInitialStock('10');
    setProdImageUrl('');
    setProdImageSource('');
    setProdIsExactPhoto(false);
    setProdAllowOffline(true);
    setProdIsPublic(true);
    setProductModalOpen(true);
  }

  function openEditProductModal(p: Product) {
    setEditingProduct(p);
    setProdSku(p.sku);
    setProdBarcode(p.barcode);
    setProdName(p.name);
    setProdCategory(p.category);
    setProdDesc(p.description);
    setProdUnit(p.unit);
    setProdPriceDzd(String(p.unitPriceMinor / 100));
    setProdCostDzd(String(p.costPriceMinor / 100));
    setProdInitialStock('0');
    setProdImageUrl(p.imageUrl || '');
    setProdImageSource(p.imageLicenseSource || '');
    setProdIsExactPhoto(p.isExactPhoto);
    setProdAllowOffline(p.allowOfflineSale);
    setProdIsPublic(p.isPublic);
    setProductModalOpen(true);
  }

  function handleProductImageFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setProdImageUrl(reader.result);
        setProdIsExactPhoto(true);
        if (!prodImageSource) setProdImageSource(`Upload local (${file.name})`);
      }
    };
    reader.readAsDataURL(file);
  }

  async function submitProductModal(e: React.FormEvent) {
    e.preventDefault();
    if (productSaving) return;
    setFeedback(null);
    setProductSaving(true);
    const payload: ProductFormPayload = {
      sku: prodSku,
      barcode: prodBarcode,
      name: prodName,
      category: prodCategory,
      description: prodDesc,
      unit: prodUnit,
      unitPriceMinor: Math.round((Number(prodPriceDzd) || 0) * 100),
      costPriceMinor: Math.round((Number(prodCostDzd) || 0) * 100),
      imageUrl: prodImageUrl || undefined,
      imageLicenseSource: prodImageSource || undefined,
      isExactPhoto: prodIsExactPhoto,
      allowOfflineSale: prodAllowOffline,
      isPublic: prodIsPublic,
      initialStock: Number(prodInitialStock) || 0,
    };
    try {
      if (editingProduct) {
        await onUpdateProduct(editingProduct.id, payload);
        setFeedback(`Produit ${payload.sku.toUpperCase()} mis à jour dans Supabase.`);
      } else {
        await onCreateProduct(payload);
        setFeedback(`Article ${payload.sku.toUpperCase()} enregistré dans Supabase.`);
      }
      setProductModalOpen(false);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Erreur produit.');
    } finally {
      setProductSaving(false);
    }
  }

  function handleExportSalesCsv() {
    const csv = generateCsvContent(
      ['Ticket', 'Date', 'Magasin', 'Caissier', 'Client', 'Mode', 'Sous-total DZD', 'Remise DZD', 'TVA 19% DZD', 'Total TTC DZD'],
      sales.map((s) => [
        s.receiptNumber,
        s.finalizedAt,
        s.storeId,
        s.cashierName,
        s.customerName || 'Comptoir',
        s.paymentMethod,
        (s.subtotalMinor / 100).toFixed(2),
        (s.discountMinor / 100).toFixed(2),
        (s.taxMinor / 100).toFixed(2),
        (s.totalMinor / 100).toFixed(2),
      ]),
    );
    downloadCsvFile(`selsebil-ventes-${new Date().toISOString().slice(0, 10)}.csv`, csv);
  }

  function handleExportStockCsv() {
    const prodMap = new Map(products.map((p) => [p.id, p]));
    const csv = generateCsvContent(
      ['Date', 'Dépôt', 'SKU', 'Produit', 'Delta', 'Motif', 'Référence', 'Acteur'],
      stockMovements.map((m) => {
        const p = prodMap.get(m.productId);
        return [m.createdAt, m.warehouseId, p?.sku || m.productId, p?.name || '', m.delta, m.reason, m.referenceId, m.actorUid];
      }),
    );
    downloadCsvFile(`selsebil-stock-${new Date().toISOString().slice(0, 10)}.csv`, csv);
  }

  function handleExportOrdersCsv() {
    const csv = generateCsvContent(
      ['N° Commande', 'Date', 'Client', 'Téléphone', 'Wilaya', 'Commune', 'Statut Cmd', 'Livraison', 'Paiement COD', 'Total DZD'],
      orders.map((o) => [
        o.orderNumber,
        o.createdAt,
        o.customerName,
        o.customerPhone,
        o.wilaya,
        o.commune,
        o.orderStatus,
        o.deliveryStatus,
        o.paymentStatus,
        (o.totalMinor / 100).toFixed(2),
      ]),
    );
    downloadCsvFile(`selsebil-commandes-cod-${new Date().toISOString().slice(0, 10)}.csv`, csv);
  }

  function handleExportAuditCsv() {
    const csv = generateCsvContent(
      ['Horodatage', 'Rôle', 'Acteur UID', 'Action', 'Entité', 'ID', 'Résumé'],
      auditLogs.map((a) => [a.createdAt, a.actorRole, a.actorUid, a.action, a.entityType, a.entityId, a.summary]),
    );
    downloadCsvFile(`selsebil-audit-${new Date().toISOString().slice(0, 10)}.csv`, csv);
  }

  function handleExportJsonBackup() {
    const payload: WorkspaceBackupPayload = {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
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
      members: activeMembersList,
      auditLogs,
      shopConfig,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `selsebil-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setFeedback('Sauvegarde JSON complète téléchargée.');
  }

  function handleImportJsonBackup(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        const check = validateWorkspaceBackup(parsed);
        if (!check.ok) {
          setFeedback(check.error);
          return;
        }
        onImportBackup(check.data);
        setFeedback(`Sauvegarde restaurée (${check.data.products.length} produits, ${check.data.sales.length} ventes).`);
      } catch {
        setFeedback('Fichier JSON illisible ou corrompu.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  }

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Sidebar Navigation (md+; mobile uses RoleBottomBar + overflow sheet) */}
        <aside className="hidden md:block min-w-0 lg:col-span-3 xl:col-span-2 space-y-1">
          <div className="px-3 pb-2 text-xs font-medium text-[#5F6C64] dark:text-[#94A199]">
            {activeStore.name} · {actor.role.toUpperCase()}
          </div>
          <nav aria-label="Navigation back-office" className="flex md:flex-wrap lg:flex-nowrap lg:flex-col gap-1 overflow-x-auto pb-2 lg:pb-0">
            {navItems
              .filter((item) => item.allowed)
              .map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      selectTab(item.id);
                      setFeedback(null);
                    }}
                    className={`flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 text-left ${
                      active
                        ? 'bg-[#2F684E] text-white'
                        : 'text-[#3F4B44] dark:text-[#C5CFC9] hover:bg-[#EFECE4] dark:hover:bg-[#1B221E]'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
          </nav>
        </aside>

        {/* Main Content Viewport */}
        <main className="min-w-0 lg:col-span-9 xl:col-span-10 space-y-6">
          {feedback && (
            <div role="status" className="rounded-xl border border-[#2F684E]/40 bg-[#2F684E]/10 px-4 py-3 text-sm">
              {feedback}
            </div>
          )}

          {tab === 'dashboard' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5">
                  <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">Ventes POS finalisées</div>
                  <div className="mt-2 font-mono-tabular text-2xl font-bold">{formatMoneyDzd(totalPosRevenueMinor)}</div>
                  <div className="mt-1 text-xs text-[#5F6C64] dark:text-[#94A199]">{sales.length} ticket(s) immuable(s)</div>
                </div>
                <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5">
                  <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">COD en attente d’encaissement</div>
                  <div className="mt-2 font-mono-tabular text-2xl font-bold">{formatMoneyDzd(pendingCodMinor)}</div>
                  <div className="mt-1 text-xs text-[#5F6C64] dark:text-[#94A199]">{orders.length} commande(s) web</div>
                </div>
                <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5">
                  <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">Alertes stock bas (≤ 5)</div>
                  <div className="mt-2 font-mono-tabular text-2xl font-bold">{lowStockCount}</div>
                  <div className="mt-1 text-xs text-[#5F6C64] dark:text-[#94A199]">Dépôt {activeStore.warehouseId}</div>
                </div>
                <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5">
                  <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">Événements Outbox en attente</div>
                  <div className="mt-2 font-mono-tabular text-2xl font-bold">{pendingOutboxCount}</div>
                  <div className="mt-1 text-xs text-[#5F6C64] dark:text-[#94A199]">
                    {isOnline ? 'Liaison LAN/Cloud active' : 'Mode hors ligne actif'}
                  </div>
                </div>
              </div>

              <section className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-3">
                <h2 className="text-base font-semibold">Journal d’audit append-only</h2>
                <ul className="divide-y divide-[#F0ECE2] dark:divide-[#222B26] text-xs">
                  {auditLogs.slice(0, 8).map((log) => (
                    <li key={log.id} className="py-2.5 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <span className="font-mono-tabular font-semibold mr-2">{log.action}</span>
                        <span>{log.summary}</span>
                      </div>
                      <span className="font-mono-tabular text-[#5F6C64] dark:text-[#94A199] shrink-0">
                        {log.actorRole} · {new Date(log.createdAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          )}

          {tab === 'catalog' && (
            <div className="space-y-6">
              <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-lg font-semibold">Mouvement de stock (Journal traçable)</h2>
                  <button
                    type="button"
                    onClick={openCreateProductModal}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#1D2420] dark:bg-[#2F684E] px-4 py-2 text-xs font-semibold text-white hover:opacity-95"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Nouveau produit</span>
                  </button>
                </div>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (stockSaving) return;
                    setStockSaving(true);
                    try {
                      await onAddStockMovement(stockProdId, Number(stockQty), 'purchase_receipt');
                      setFeedback('Réception marchandise enregistrée dans Supabase.');
                    } catch (err) {
                      setFeedback(err instanceof Error ? err.message : 'Erreur stock.');
                    } finally {
                      setStockSaving(false);
                    }
                  }}
                  className="flex flex-wrap items-end gap-3"
                >
                  <div className="flex-1 min-w-[220px]">
                    <label htmlFor="stk-prod" className="block text-xs font-medium mb-1">
                      Produit
                    </label>
                    <select
                      id="stk-prod"
                      value={stockProdId}
                      onChange={(e) => setStockProdId(e.target.value)}
                      className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-sm"
                    >
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.sku} — {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="w-32">
                    <label htmlFor="stk-qty" className="block text-xs font-medium mb-1">
                      Quantité (+)
                    </label>
                    <input
                      id="stk-qty"
                      type="number"
                      min={1}
                      value={stockQty}
                      onChange={(e) => setStockQty(e.target.value)}
                      className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={stockSaving}
                    className="rounded-xl bg-[#2F684E] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#25543E] disabled:opacity-50"
                  >
                    {stockSaving ? 'Enregistrement…' : 'Enregistrer réception'}
                  </button>
                </form>
              </div>

              <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-[#E2DDD0] dark:border-[#26302B] text-xs text-[#5F6C64] dark:text-[#94A199]">
                      <th className="py-2 pr-4">SKU</th>
                      <th className="py-2 pr-4">Produit</th>
                      <th className="py-2 pr-4">Catégorie</th>
                      <th className="py-2 pr-4 text-right">Coût HT</th>
                      <th className="py-2 pr-4 text-right">Prix TTC</th>
                      <th className="py-2 pr-4 text-right">Stock {activeStore.warehouseId}</th>
                      <th className="py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0ECE2] dark:divide-[#222B26]">
                    {products.map((p) => {
                      const bal = computeStockBalance(stockMovements, activeStore.warehouseId, p.id);
                      return (
                        <tr key={p.id}>
                          <td className="py-3 pr-4 font-mono-tabular text-xs">{p.sku}</td>
                          <td className="py-3 pr-4 font-medium">{p.name}</td>
                          <td className="py-3 pr-4 text-xs text-[#5F6C64] dark:text-[#94A199]">{p.category}</td>
                          <td className="py-3 pr-4 text-right font-mono-tabular text-xs text-[#5F6C64] dark:text-[#94A199]">
                            {formatMoneyDzd(p.costPriceMinor)}
                          </td>
                          <td className="py-3 pr-4 text-right font-mono-tabular">{formatMoneyDzd(p.unitPriceMinor)}</td>
                          <td className={`py-3 pr-4 text-right font-mono-tabular font-semibold ${bal <= 5 ? 'text-amber-700 dark:text-amber-400' : ''}`}>
                            {bal}
                          </td>
                          <td className="py-3 text-right">
                            <button
                              type="button"
                              onClick={() => openEditProductModal(p)}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-2.5 py-1 text-xs hover:border-[#2F684E]"
                            >
                              <Pencil className="h-3 w-3" />
                              Modifier
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'suppliers' && (
            <div className="space-y-6">
              {/* Suppliers Header & Form */}
              <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold">Fournisseurs partenaires ({suppliers.length})</h2>
                    <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                      Référentiel des grossistes et fabricants pour vos bons de commande.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSupFormOpen(!supFormOpen)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#2F684E] px-4 py-2 text-xs font-semibold text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{supFormOpen ? 'Fermer' : 'Nouveau fournisseur'}</span>
                  </button>
                </div>

                {supFormOpen && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      onCreateSupplier({
                        name: supName,
                        contactName: supContact,
                        phone: supPhone,
                        email: supEmail,
                        wilaya: supWilaya,
                        nif: supNif,
                      });
                      setSupName('');
                      setSupContact('');
                      setSupPhone('');
                      setSupEmail('');
                      setSupNif('');
                      setSupFormOpen(false);
                      setFeedback('Fournisseur enregistré.');
                    }}
                    className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 rounded-xl bg-[#F9F7F2] dark:bg-[#121714] p-4 border border-[#E2DDD0] dark:border-[#26302B]"
                  >
                    <input
                      required
                      placeholder="Raison sociale *"
                      value={supName}
                      onChange={(e) => setSupName(e.target.value)}
                      className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-3 py-2 text-xs"
                    />
                    <input
                      required
                      placeholder="Contact *"
                      value={supContact}
                      onChange={(e) => setSupContact(e.target.value)}
                      className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-3 py-2 text-xs"
                    />
                    <input
                      required
                      placeholder="Téléphone *"
                      value={supPhone}
                      onChange={(e) => setSupPhone(e.target.value)}
                      className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-3 py-2 text-xs"
                    />
                    <input
                      type="email"
                      placeholder="Email"
                      value={supEmail}
                      onChange={(e) => setSupEmail(e.target.value)}
                      className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-3 py-2 text-xs"
                    />
                    <input
                      required
                      placeholder="Wilaya *"
                      value={supWilaya}
                      onChange={(e) => setSupWilaya(e.target.value)}
                      className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-3 py-2 text-xs"
                    />
                    <div className="flex gap-2">
                      <input
                        placeholder="NIF (optionnel)"
                        value={supNif}
                        onChange={(e) => setSupNif(e.target.value)}
                        className="flex-1 rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-3 py-2 text-xs font-mono-tabular"
                      />
                      <button type="submit" className="rounded-lg bg-[#2F684E] px-3 py-2 text-xs font-semibold text-white">
                        Ajouter
                      </button>
                    </div>
                  </form>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {suppliers.map((sup) => (
                    <div key={sup.id} className="rounded-xl border border-[#E2DDD0] dark:border-[#26302B] p-4 space-y-1 text-xs">
                      <div className="font-semibold text-sm">{sup.name}</div>
                      <div className="text-[#5F6C64] dark:text-[#94A199]">
                        Contact : {sup.contactName} · {sup.wilaya}
                      </div>
                      <div className="font-mono-tabular">
                        {sup.phone} {sup.email ? `· ${sup.email}` : ''}
                      </div>
                      {sup.nif && (
                        <div className="font-mono-tabular text-[11px] text-[#5F6C64] dark:text-[#94A199]">
                          NIF : {sup.nif}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Create PO & Receive Stock */}
              <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4">
                <h3 className="text-base font-semibold">Créer un bon de commande fournisseur</h3>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    onCreatePurchaseOrder({
                      supplierId: poSupplierId,
                      productId: poProductId,
                      quantity: Number(poQty) || 1,
                      unitCostMinor: Math.round((Number(poUnitCostDzd) || 0) * 100),
                      note: poNote,
                    });
                    setPoNote('');
                    setFeedback('Bon de commande fournisseur créé (statut : ordered).');
                  }}
                  className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
                >
                  <div>
                    <label htmlFor="po-sup" className="block text-xs font-medium mb-1">
                      Fournisseur
                    </label>
                    <select
                      id="po-sup"
                      value={poSupplierId}
                      onChange={(e) => setPoSupplierId(e.target.value)}
                      className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-xs"
                    >
                      {suppliers.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="po-prod" className="block text-xs font-medium mb-1">
                      Article
                    </label>
                    <select
                      id="po-prod"
                      value={poProductId}
                      onChange={(e) => {
                        setPoProductId(e.target.value);
                        const match = products.find((p) => p.id === e.target.value);
                        if (match) setPoUnitCostDzd(String(match.costPriceMinor / 100));
                      }}
                      className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-xs"
                    >
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.sku} — {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="po-qty" className="block text-xs font-medium mb-1">
                      Quantité
                    </label>
                    <input
                      id="po-qty"
                      type="number"
                      min={1}
                      value={poQty}
                      onChange={(e) => setPoQty(e.target.value)}
                      className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="po-cost" className="block text-xs font-medium mb-1">
                      Coût unitaire (DZD)
                    </label>
                    <input
                      id="po-cost"
                      type="number"
                      min={0}
                      value={poUnitCostDzd}
                      onChange={(e) => setPoUnitCostDzd(e.target.value)}
                      className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1D2420] dark:bg-[#2F684E] px-4 py-2 text-xs font-semibold text-white"
                  >
                    <FilePlus2 className="h-3.5 w-3.5" />
                    <span>Créer bon</span>
                  </button>
                </form>

                <div className="overflow-x-auto pt-2">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#E2DDD0] dark:border-[#26302B] text-[#5F6C64] dark:text-[#94A199]">
                        <th className="py-2 pr-3">N° Bon</th>
                        <th className="py-2 pr-3">Fournisseur</th>
                        <th className="py-2 pr-3">Articles</th>
                        <th className="py-2 pr-3">Statut</th>
                        <th className="py-2 pr-3 text-right">Coût Total</th>
                        <th className="py-2 text-right">Réception dépôt</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F0ECE2] dark:divide-[#222B26]">
                      {purchaseOrders.map((po) => (
                        <tr key={po.id}>
                          <td className="py-3 pr-3 font-mono-tabular font-semibold">{po.poNumber}</td>
                          <td className="py-3 pr-3">{po.supplierName}</td>
                          <td className="py-3 pr-3">
                            {po.lines.map((l) => `${l.quantity}× ${l.snapshotSku}`).join(', ')}
                          </td>
                          <td className="py-3 pr-3 font-semibold">{po.status}</td>
                          <td className="py-3 pr-3 text-right font-mono-tabular">
                            {formatMoneyDzd(po.totalCostMinor)}
                          </td>
                          <td className="py-3 text-right">
                            {po.status !== 'received' ? (
                              <button
                                type="button"
                                onClick={() => {
                                  try {
                                    onReceivePurchaseOrder(po.id);
                                    setFeedback(`Bon ${po.poNumber} réceptionné : stock ${po.warehouseId} mis à jour.`);
                                  } catch (err) {
                                    setFeedback(err instanceof Error ? err.message : 'Erreur réception.');
                                  }
                                }}
                                className="rounded-lg bg-[#2F684E] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#25543E]"
                              >
                                Réceptionner en stock
                              </button>
                            ) : (
                              <span className="text-[#2F684E] dark:text-[#7EC49E] font-medium">
                                Reçu ({po.receivedAt ? new Date(po.receivedAt).toLocaleDateString('fr-FR') : 'OK'})
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {tab === 'orders' && (
            <div className="space-y-6">
              <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4">
                <h2 className="text-lg font-semibold">Commandes e-commerce &amp; affectation livreur</h2>
                <div className="space-y-3">
                  {orders.map((ord) => (
                    <div
                      key={ord.id}
                      className="rounded-xl border border-[#E2DDD0] dark:border-[#26302B] p-4 flex flex-wrap items-center justify-between gap-4"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono-tabular font-semibold">{ord.orderNumber}</span>
                          <span className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                            {ord.customerName} · {ord.wilaya} ({ord.commune})
                          </span>
                        </div>
                        <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                          Commande : <strong>{ord.orderStatus}</strong> · Livraison : <strong>{ord.deliveryStatus}</strong> · Paiement : <strong>{ord.paymentStatus}</strong>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-tabular font-semibold text-sm mr-2">
                          {formatMoneyDzd(ord.totalMinor)}
                        </span>
                        {ord.orderStatus === 'placed' && hasPermission(actor, 'orders.accept') && (
                          <button
                            type="button"
                            onClick={() => onOrderTransition(ord.id, 'accepted', 'Commande acceptée par le magasin')}
                            className="rounded-lg bg-[#2F684E] px-3 py-1.5 text-xs font-semibold text-white"
                          >
                            Accepter
                          </button>
                        )}
                        {ord.orderStatus === 'accepted' && hasPermission(actor, 'orders.prepare') && (
                          <button
                            type="button"
                            onClick={() => onOrderTransition(ord.id, 'preparing', 'Préparation colis en cours')}
                            className="rounded-lg bg-[#1D2420] dark:bg-[#2F684E] px-3 py-1.5 text-xs font-semibold text-white"
                          >
                            Préparer
                          </button>
                        )}
                        {ord.orderStatus === 'preparing' && (
                          <button
                            type="button"
                            onClick={() => onOrderTransition(ord.id, 'ready_for_dispatch', 'Prête pour remise au livreur')}
                            className="rounded-lg bg-[#1D2420] dark:bg-[#2F684E] px-3 py-1.5 text-xs font-semibold text-white"
                          >
                            Prête expédition
                          </button>
                        )}
                        {ord.fulfillmentMode === 'home_delivery' &&
                          !ord.assignedCourierUid &&
                          ['accepted', 'preparing', 'ready_for_dispatch'].includes(ord.orderStatus) &&
                          hasPermission(actor, 'deliveries.assign') && (
                            <select
                              aria-label={`Affecter un livreur à ${ord.orderNumber}`}
                              defaultValue=""
                              onChange={(e) => {
                                if (e.target.value) onAssignCourier(ord.id, e.target.value);
                              }}
                              className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-2.5 py-1.5 text-xs"
                            >
                              <option value="">Affecter livreur…</option>
                              {couriers.map((c) => (
                                <option key={c.authUserId} value={c.authUserId}>
                                  {c.displayName}
                                </option>
                              ))}
                            </select>
                          )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* COD Reconciliation & Delivery Zones */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-base font-semibold">Rapprochement caisse livreur (COD)</h3>
                    {couriers.length > 0 && (
                      <select
                        aria-label="Livreur à rapprocher"
                        value={resolvedCourierUid}
                        onChange={(e) => setSelectedCourierUid(e.target.value)}
                        className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-2.5 py-1 text-xs"
                      >
                        {couriers.map((c) => (
                          <option key={c.authUserId} value={c.authUserId}>
                            {c.displayName}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                  <div className="text-sm">
                    Total encaissé non rapproché :{' '}
                    <strong className="font-mono-tabular">{formatMoneyDzd(expectedCourierMinor)}</strong>
                  </div>
                  {pendingCourierCollections.length > 0 && resolvedCourierUid && hasPermission(actor, 'cod.reconcile') ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        try {
                          onReconcileCourier(
                            resolvedCourierUid,
                            Math.round((Number(handedOverDzd) || 0) * 100),
                            recJustification,
                          );
                          setHandedOverDzd('');
                          setRecJustification('');
                          setFeedback('Rapprochement COD enregistré.');
                        } catch (err) {
                          setFeedback(err instanceof Error ? err.message : 'Erreur rapprochement.');
                        }
                      }}
                      className="space-y-3"
                    >
                      <input
                        type="number"
                        required
                        placeholder="Espèces remises (DZD)"
                        value={handedOverDzd}
                        onChange={(e) => setHandedOverDzd(e.target.value)}
                        className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-sm"
                      />
                      <input
                        placeholder="Justification (obligatoire si écart)"
                        value={recJustification}
                        onChange={(e) => setRecJustification(e.target.value)}
                        className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-sm"
                      />
                      <button type="submit" className="rounded-xl bg-[#2F684E] px-4 py-2 text-xs font-semibold text-white">
                        Valider remise caisse
                      </button>
                    </form>
                  ) : (
                    <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                      Aucun encaissement en attente pour ce livreur ({reconciliations.length} rapprochement(s) archivé(s)).
                    </p>
                  )}

                  {reconciliations.length > 0 && (
                    <div className="pt-3 border-t border-[#E2DDD0] dark:border-[#26302B] space-y-2">
                      <div className="text-xs font-semibold text-[#5F6C64] dark:text-[#94A199]">
                        Historique des remises validées
                      </div>
                      <ul className="divide-y divide-[#F0ECE2] dark:divide-[#222B26] text-xs">
                        {reconciliations.slice(0, 5).map((rec) => (
                          <li key={rec.id} className="py-2 flex items-center justify-between gap-2">
                            <div>
                              <span className="font-semibold">{rec.courierName}</span>
                              {rec.justification ? ` · ${rec.justification}` : ''}
                            </div>
                            <span
                              className={`font-mono-tabular font-semibold ${
                                rec.varianceMinor !== 0 ? 'text-amber-700 dark:text-amber-400' : 'text-[#2F684E]'
                              }`}
                            >
                              {formatMoneyDzd(rec.handedOverMinor)} (écart {formatMoneyDzd(rec.varianceMinor)})
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-base font-semibold">Zones &amp; tarifs de livraison</h3>
                    {hasPermission(actor, 'deliveries.manage_zones') && onUpsertZone && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingZoneId(undefined);
                          setZoneWilaya('');
                          setZoneCommune('Toutes communes');
                          setZoneFeeDzd('500');
                          setZoneFreeDzd('20000');
                          setZoneMinDzd('1000');
                          setZoneDelay('24–48 h');
                          setZoneActive(true);
                          setZoneFormOpen(!zoneFormOpen);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#2F684E] px-2.5 py-1 text-xs font-semibold text-white"
                      >
                        <Plus className="h-3 w-3" />
                        <span>{zoneFormOpen ? 'Fermer' : 'Nouvelle zone'}</span>
                      </button>
                    )}
                  </div>

                  {zoneFormOpen && onUpsertZone && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        try {
                          onUpsertZone({
                            zoneId: editingZoneId,
                            wilaya: zoneWilaya,
                            commune: zoneCommune,
                            feeMinor: Math.round((Number(zoneFeeDzd) || 0) * 100),
                            freeThresholdMinor: zoneFreeDzd.trim()
                              ? Math.round((Number(zoneFreeDzd) || 0) * 100)
                              : null,
                            minOrderMinor: Math.round((Number(zoneMinDzd) || 0) * 100),
                            estimatedDelayLabel: zoneDelay,
                            isActive: zoneActive,
                          });
                          setZoneFormOpen(false);
                          setEditingZoneId(undefined);
                          setFeedback(`Zone "${zoneWilaya}" enregistrée.`);
                        } catch (err) {
                          setFeedback(err instanceof Error ? err.message : 'Erreur zone.');
                        }
                      }}
                      className="grid grid-cols-2 gap-2 rounded-xl bg-[#F9F7F2] dark:bg-[#121714] p-3 border border-[#E2DDD0] dark:border-[#26302B] text-xs"
                    >
                      <input
                        required
                        placeholder="Wilaya *"
                        value={zoneWilaya}
                        onChange={(e) => setZoneWilaya(e.target.value)}
                        className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-2.5 py-1.5"
                      />
                      <input
                        required
                        placeholder="Commune(s) *"
                        value={zoneCommune}
                        onChange={(e) => setZoneCommune(e.target.value)}
                        className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-2.5 py-1.5"
                      />
                      <input
                        type="number"
                        min={0}
                        required
                        placeholder="Tarif DZD"
                        value={zoneFeeDzd}
                        onChange={(e) => setZoneFeeDzd(e.target.value)}
                        className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-2.5 py-1.5 font-mono-tabular"
                      />
                      <input
                        type="number"
                        min={0}
                        placeholder="Gratuit dès DZD (optionnel)"
                        value={zoneFreeDzd}
                        onChange={(e) => setZoneFreeDzd(e.target.value)}
                        className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-2.5 py-1.5 font-mono-tabular"
                      />
                      <input
                        type="number"
                        min={0}
                        placeholder="Min commande DZD"
                        value={zoneMinDzd}
                        onChange={(e) => setZoneMinDzd(e.target.value)}
                        className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-2.5 py-1.5 font-mono-tabular"
                      />
                      <input
                        placeholder="Délai estimé (ex: 24–48 h)"
                        value={zoneDelay}
                        onChange={(e) => setZoneDelay(e.target.value)}
                        className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-2.5 py-1.5"
                      />
                      <label className="col-span-2 flex items-center justify-between gap-2 pt-1">
                        <span className="inline-flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={zoneActive}
                            onChange={(e) => setZoneActive(e.target.checked)}
                            className="accent-[#2F684E]"
                          />
                          Zone active sur la boutique
                        </span>
                        <button type="submit" className="rounded-lg bg-[#2F684E] px-3 py-1.5 font-semibold text-white">
                          {editingZoneId ? 'Mettre à jour' : 'Enregistrer'}
                        </button>
                      </label>
                    </form>
                  )}

                  <ul className="divide-y divide-[#F0ECE2] dark:divide-[#222B26] text-xs">
                    {zones
                      .filter((z) => z.storeId === activeStore.id)
                      .map((z) => (
                        <li key={z.id} className="py-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <span className={!z.isActive ? 'line-through opacity-60' : ''}>
                              <strong>{z.wilaya}</strong> ({z.commune}) · {z.estimatedDelayLabel}
                            </span>
                            <div className="font-mono-tabular text-[11px] text-[#5F6C64] dark:text-[#94A199]">
                              {formatMoneyDzd(z.feeMinor)}
                              {z.freeThresholdMinor ? ` · gratuit ≥ ${formatMoneyDzd(z.freeThresholdMinor)}` : ''}
                              {z.minOrderMinor > 0 ? ` · min ${formatMoneyDzd(z.minOrderMinor)}` : ''}
                            </div>
                          </div>
                          {hasPermission(actor, 'deliveries.manage_zones') && onUpsertZone && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingZoneId(z.id);
                                setZoneWilaya(z.wilaya);
                                setZoneCommune(z.commune);
                                setZoneFeeDzd(String(z.feeMinor / 100));
                                setZoneFreeDzd(z.freeThresholdMinor !== null ? String(z.freeThresholdMinor / 100) : '');
                                setZoneMinDzd(String(z.minOrderMinor / 100));
                                setZoneDelay(z.estimatedDelayLabel);
                                setZoneActive(z.isActive);
                                setZoneFormOpen(true);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-2 py-1 text-[11px] hover:border-[#2F684E] shrink-0"
                            >
                              <Pencil className="h-3 w-3" />
                              Éditer
                            </button>
                          )}
                        </li>
                      ))}
                  </ul>
                </div>
              </div>
            </div>
          )}

          {tab === 'returns' && (
            <div className="space-y-6">
              <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-[#5F6C64] dark:text-[#94A199]">
                      <Lock className="h-4 w-4" />
                      <span>{t.immutableNotice}</span>
                    </div>
                    <h2 className="mt-1 text-lg font-semibold">Dossiers de retour &amp; remboursements compensatoires</h2>
                  </div>
                  {hasPermission(actor, 'sales.refund') && onInitiatePosReturn && sales.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const firstSale = sales.find((s) => s.storeId === activeStore.id) || sales[0];
                        if (firstSale && !posRetSaleId) {
                          setPosRetSaleId(firstSale.id);
                          setPosRetProdId(firstSale.lines[0]?.productId || '');
                        }
                        setPosRetOpen(!posRetOpen);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#B85D3B] px-3.5 py-2 text-xs font-semibold text-white"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>{posRetOpen ? 'Fermer' : 'Initier retour POS'}</span>
                    </button>
                  )}
                </div>

                {posRetOpen && onInitiatePosReturn && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      try {
                        onInitiatePosReturn({
                          saleId: posRetSaleId,
                          productId: posRetProdId,
                          quantity: Number(posRetQty) || 1,
                          reason: posRetReason,
                        });
                        setPosRetReason('');
                        setPosRetOpen(false);
                        setFeedback('Demande de retour compensatoire créée (vente d’origine intacte).');
                      } catch (err) {
                        setFeedback(err instanceof Error ? err.message : 'Erreur création retour.');
                      }
                    }}
                    className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end rounded-xl bg-[#F9F7F2] dark:bg-[#121714] p-4 border border-[#E2DDD0] dark:border-[#26302B] text-xs"
                  >
                    <div>
                      <label htmlFor="ret-sale" className="block font-medium mb-1">
                        Ticket POS
                      </label>
                      <select
                        id="ret-sale"
                        value={posRetSaleId}
                        onChange={(e) => {
                          setPosRetSaleId(e.target.value);
                          const matched = sales.find((s) => s.id === e.target.value);
                          setPosRetProdId(matched?.lines[0]?.productId || '');
                        }}
                        className="w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-2.5 py-1.5"
                      >
                        {sales.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.receiptNumber} · {formatMoneyDzd(s.totalMinor)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="ret-prod" className="block font-medium mb-1">
                        Article vendu
                      </label>
                      <select
                        id="ret-prod"
                        value={posRetProdId}
                        onChange={(e) => setPosRetProdId(e.target.value)}
                        className="w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-2.5 py-1.5"
                      >
                        {(sales.find((s) => s.id === posRetSaleId)?.lines || []).map((l) => (
                          <option key={l.id} value={l.productId}>
                            {l.snapshotSku} · max {l.quantity}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="ret-q" className="block font-medium mb-1">
                        Quantité
                      </label>
                      <input
                        id="ret-q"
                        type="number"
                        min={1}
                        value={posRetQty}
                        onChange={(e) => setPosRetQty(e.target.value)}
                        className="w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-2.5 py-1.5 font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label htmlFor="ret-rs" className="block font-medium mb-1">
                        Motif *
                      </label>
                      <input
                        id="ret-rs"
                        required
                        placeholder="Ex: Erreur diamètre client"
                        value={posRetReason}
                        onChange={(e) => setPosRetReason(e.target.value)}
                        className="w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-2.5 py-1.5"
                      />
                    </div>
                    <button type="submit" className="rounded-lg bg-[#2F684E] px-3 py-2 font-semibold text-white">
                      Créer dossier retour
                    </button>
                  </form>
                )}

                {returns.length === 0 ? (
                  <p className="text-sm text-[#5F6C64] dark:text-[#94A199]">
                    Aucun retour enregistré. Créez un retour depuis un ticket POS finalisé ou depuis une commande COD livrée.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {returns.map((ret) => (
                      <div key={ret.id} className="rounded-xl border border-[#E2DDD0] dark:border-[#26302B] p-4 flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <div className="font-mono-tabular font-semibold text-sm">
                            {ret.returnNumber} · Origine : {ret.sourceReference}
                          </div>
                          <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                            Statut : <strong>{ret.status}</strong> · Inspection : {ret.inspectionCondition} · Motif : {ret.reason}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono-tabular font-semibold text-sm mr-2">
                            {formatMoneyDzd(ret.refundAmountMinor)}
                          </span>
                          {ret.status === 'requested' && (
                            <button
                              type="button"
                              onClick={() => onProcessReturn(ret.id, 'approved')}
                              className="rounded-lg bg-[#2F684E] px-3 py-1.5 text-xs font-semibold text-white"
                            >
                              Approuver
                            </button>
                          )}
                          {ret.status === 'approved' && (
                            <button
                              type="button"
                              onClick={() => onProcessReturn(ret.id, 'inspected', 'resellable')}
                              className="rounded-lg bg-[#1D2420] dark:bg-[#2F684E] px-3 py-1.5 text-xs font-semibold text-white"
                            >
                              Inspecter (Revendable)
                            </button>
                          )}
                          {ret.status === 'inspected' && (
                            <button
                              type="button"
                              onClick={() => onProcessReturn(ret.id, 'refunded')}
                              className="rounded-lg bg-[#B85D3B] px-3 py-1.5 text-xs font-semibold text-white"
                            >
                              Rembourser
                            </button>
                          )}
                          {ret.status === 'refunded' && ret.inspectionCondition === 'resellable' && (
                            <button
                              type="button"
                              onClick={() => onProcessReturn(ret.id, 'restocked')}
                              className="rounded-lg bg-[#2F684E] px-3 py-1.5 text-xs font-semibold text-white"
                            >
                              Réintégrer stock
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'reports' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5">
                  <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">Chiffre d’affaires TTC</div>
                  <div className="mt-2 font-mono-tabular text-2xl font-bold">
                    {formatMoneyDzd(marginReport.revenueTtcMinor)}
                  </div>
                  <div className="mt-1 text-xs text-[#5F6C64] dark:text-[#94A199]">
                    CA HT : {formatMoneyDzd(marginReport.revenueHtMinor)}
                  </div>
                </div>
                <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5">
                  <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">TVA collectée (19%)</div>
                  <div className="mt-2 font-mono-tabular text-2xl font-bold">
                    {formatMoneyDzd(marginReport.vatMinor)}
                  </div>
                  <div className="mt-1 text-xs text-[#5F6C64] dark:text-[#94A199]">
                    Sur {marginReport.ticketCount} ticket(s)
                  </div>
                </div>
                <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5">
                  <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">Coût d’achat marchandises (COGS)</div>
                  <div className="mt-2 font-mono-tabular text-2xl font-bold">
                    {formatMoneyDzd(marginReport.cogsMinor)}
                  </div>
                  <div className="mt-1 text-xs text-[#5F6C64] dark:text-[#94A199]">Valorisation prix d’achat HT</div>
                </div>
                <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5">
                  <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">Marge brute réalisée</div>
                  <div className="mt-2 font-mono-tabular text-2xl font-bold text-[#2F684E] dark:text-[#7EC49E]">
                    {formatMoneyDzd(marginReport.grossMarginMinor)}
                  </div>
                  <div className="mt-1 font-mono-tabular text-xs text-[#5F6C64] dark:text-[#94A199]">
                    Taux : {marginReport.marginPercent}%
                  </div>
                </div>
              </div>

              {/* CSV Exports */}
              <section className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4">
                <div>
                  <h2 className="text-base font-semibold">Exports comptables CSV (UTF-8 BOM pour Excel)</h2>
                  <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                    Génération instantanée côté client des journaux immuables sans aucune donnée simulée.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <button
                    type="button"
                    onClick={handleExportSalesCsv}
                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] px-4 py-3 text-xs font-semibold hover:border-[#2F684E]"
                  >
                    <Download className="h-4 w-4 text-[#2F684E]" />
                    <span>Ventes POS ({sales.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportStockCsv}
                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] px-4 py-3 text-xs font-semibold hover:border-[#2F684E]"
                  >
                    <Download className="h-4 w-4 text-[#2F684E]" />
                    <span>Journal stock ({stockMovements.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportOrdersCsv}
                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] px-4 py-3 text-xs font-semibold hover:border-[#2F684E]"
                  >
                    <Download className="h-4 w-4 text-[#2F684E]" />
                    <span>Commandes COD ({orders.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportAuditCsv}
                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] px-4 py-3 text-xs font-semibold hover:border-[#2F684E]"
                  >
                    <Download className="h-4 w-4 text-[#2F684E]" />
                    <span>Journal d’audit ({auditLogs.length})</span>
                  </button>
                </div>
              </section>

              {/* Full JSON Backup & Restore */}
              <section className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h3 className="text-base font-semibold">Sauvegarde &amp; Restauration locale (JSON)</h3>
                  <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                    Exportez l’intégralité du catalogue, stock, ventes et commandes sans dépendance fournisseur.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExportJsonBackup}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#1D2420] dark:bg-[#2F684E] px-4 py-2 text-xs font-semibold text-white"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Exporter JSON</span>
                  </button>
                  <label className="inline-flex items-center gap-1.5 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] px-4 py-2 text-xs font-semibold cursor-pointer hover:border-[#2F684E]">
                    <Upload className="h-3.5 w-3.5 text-[#2F684E]" />
                    <span>Restaurer JSON</span>
                    <input
                      type="file"
                      accept="application/json,.json"
                      aria-label="Restaurer une sauvegarde JSON"
                      onChange={handleImportJsonBackup}
                      className="sr-only"
                    />
                  </label>
                </div>
              </section>

              {/* Register Sessions Table */}
              <section className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-3 overflow-x-auto">
                <h3 className="text-base font-semibold">Sessions de caisse &amp; écarts de clôture</h3>
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E2DDD0] dark:border-[#26302B] text-[#5F6C64] dark:text-[#94A199]">
                      <th className="py-2 pr-3">Session</th>
                      <th className="py-2 pr-3">Caissier</th>
                      <th className="py-2 pr-3">Statut</th>
                      <th className="py-2 pr-3 text-right">Fond ouverture</th>
                      <th className="py-2 pr-3 text-right">Compté clôture</th>
                      <th className="py-2 pr-3">Note d’écart</th>
                      <th className="py-2 text-right">Ticket Z</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0ECE2] dark:divide-[#222B26]">
                    {sessions.map((s) => (
                      <tr key={s.id}>
                        <td className="py-2.5 pr-3 font-mono-tabular">{s.registerId}</td>
                        <td className="py-2.5 pr-3">{s.openedByName}</td>
                        <td className="py-2.5 pr-3 font-semibold">{s.status}</td>
                        <td className="py-2.5 pr-3 text-right font-mono-tabular">
                          {formatMoneyDzd(s.openingCashMinor)}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono-tabular">
                          {s.closingCashMinor !== undefined ? formatMoneyDzd(s.closingCashMinor) : '—'}
                        </td>
                        <td className="py-2.5 pr-3">{s.varianceNote || '—'}</td>
                        <td className="py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => setActiveZReport(computeSessionZReport(s, sales))}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-2.5 py-1 text-xs hover:border-[#2F684E]"
                          >
                            <Printer className="h-3 w-3" />
                            Ticket Z
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            </div>
          )}

          {tab === 'team' && (
            <div className="space-y-6">
              <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold">Équipe, Rôles &amp; Limites opérationnelles</h2>
                    <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                      Contrôle RBAC strict par rôle, plafonds de remise/remboursement et affectation magasin.
                    </p>
                  </div>
                  {hasPermission(actor, 'users.manage') && onUpsertMember && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingMemberId(undefined);
                        setMemName('');
                        setMemEmail('');
                        setMemRole('cashier');
                        setMemDiscountPct('5');
                        setMemRefundDzd('2000');
                        setMemActive(true);
                        setMemberFormOpen(!memberFormOpen);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#2F684E] px-3.5 py-2 text-xs font-semibold text-white"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{memberFormOpen ? 'Fermer' : 'Ajouter un membre'}</span>
                    </button>
                  )}
                </div>

                {memberFormOpen && onUpsertMember && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      try {
                        onUpsertMember({
                          memberId: editingMemberId,
                          displayName: memName,
                          email: memEmail,
                          role: memRole,
                          storeIds: [activeStore.id],
                          maxDiscountBps: Math.round((Number(memDiscountPct) || 0) * 100),
                          maxRefundMinor: Math.round((Number(memRefundDzd) || 0) * 100),
                          isActive: memActive,
                        });
                        setMemberFormOpen(false);
                        setEditingMemberId(undefined);
                        setFeedback(`Membre "${memName}" enregistré.`);
                      } catch (err) {
                        setFeedback(err instanceof Error ? err.message : 'Erreur gestion équipe.');
                      }
                    }}
                    className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end rounded-xl bg-[#F9F7F2] dark:bg-[#121714] p-4 border border-[#E2DDD0] dark:border-[#26302B] text-xs"
                  >
                    <div>
                      <label htmlFor="mem-name" className="block font-medium mb-1">
                        Nom complet *
                      </label>
                      <input
                        id="mem-name"
                        required
                        value={memName}
                        onChange={(e) => setMemName(e.target.value)}
                        className="w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-2.5 py-1.5"
                      />
                    </div>
                    <div>
                      <label htmlFor="mem-email" className="block font-medium mb-1">
                        Email *
                      </label>
                      <input
                        id="mem-email"
                        type="email"
                        required
                        value={memEmail}
                        onChange={(e) => setMemEmail(e.target.value)}
                        className="w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-2.5 py-1.5"
                      />
                    </div>
                    <div>
                      <label htmlFor="mem-role" className="block font-medium mb-1">
                        Rôle
                      </label>
                      <select
                        id="mem-role"
                        value={memRole}
                        onChange={(e) => setMemRole(e.target.value as StaffRole)}
                        className="w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-2.5 py-1.5"
                      >
                        {actor.role === 'owner' && <option value="owner">Owner</option>}
                        <option value="admin">Admin</option>
                        <option value="manager">Gérant (Manager)</option>
                        <option value="cashier">Vendeur (Cashier)</option>
                        <option value="courier">Livreur (Courier)</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="mem-disc" className="block font-medium mb-1">
                        Remise max (%)
                      </label>
                      <input
                        id="mem-disc"
                        type="number"
                        min={0}
                        max={50}
                        value={memDiscountPct}
                        onChange={(e) => setMemDiscountPct(e.target.value)}
                        className="w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-2.5 py-1.5 font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label htmlFor="mem-ref" className="block font-medium mb-1">
                        Remb. max (DZD)
                      </label>
                      <input
                        id="mem-ref"
                        type="number"
                        min={0}
                        value={memRefundDzd}
                        onChange={(e) => setMemRefundDzd(e.target.value)}
                        className="w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-2.5 py-1.5 font-mono-tabular"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={memActive}
                          onChange={(e) => setMemActive(e.target.checked)}
                          className="accent-[#2F684E]"
                        />
                        Actif
                      </label>
                      <button type="submit" className="rounded-lg bg-[#2F684E] px-3 py-1.5 font-semibold text-white">
                        {editingMemberId ? 'Sauver' : 'Ajouter'}
                      </button>
                    </div>
                  </form>
                )}

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-[#E2DDD0] dark:border-[#26302B] text-xs text-[#5F6C64] dark:text-[#94A199]">
                        <th className="py-2 pr-4">Membre</th>
                        <th className="py-2 pr-4">Rôle</th>
                        <th className="py-2 pr-4">Statut</th>
                        <th className="py-2 pr-4">Identifiant Auth Supabase</th>
                        <th className="py-2 pr-4 text-right">Plafond remise</th>
                        <th className="py-2 pr-4 text-right">Plafond remboursement</th>
                        <th className="py-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F0ECE2] dark:divide-[#222B26]">
                      {activeMembersList.map((m) => (
                        <tr key={m.id} className={!m.isActive ? 'opacity-60' : ''}>
                          <td className="py-3 pr-4">
                            <div className="font-medium">{m.displayName}</div>
                            <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">{m.email}</div>
                          </td>
                          <td className="py-3 pr-4 capitalize">{m.role}</td>
                          <td className="py-3 pr-4 text-xs font-semibold">
                            {m.isActive ? 'Actif' : 'Suspendu'}
                          </td>
                          <td className="py-3 pr-4 font-mono-tabular text-xs">{m.authUserId}</td>
                          <td className="py-3 pr-4 text-right font-mono-tabular">{(m.maxDiscountBps / 100).toFixed(0)}%</td>
                          <td className="py-3 pr-4 text-right font-mono-tabular">{formatMoneyDzd(m.maxRefundMinor)}</td>
                          <td className="py-3 text-right">
                            {hasPermission(actor, 'users.manage') && onUpsertMember && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingMemberId(m.id);
                                  setMemName(m.displayName);
                                  setMemEmail(m.email);
                                  setMemRole(m.role);
                                  setMemDiscountPct(String(m.maxDiscountBps / 100));
                                  setMemRefundDzd(String(m.maxRefundMinor / 100));
                                  setMemActive(m.isActive);
                                  setMemberFormOpen(true);
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-2.5 py-1 text-xs hover:border-[#2F684E]"
                              >
                                <Pencil className="h-3 w-3" />
                                Modifier
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                {[
                  { label: 'Magasins', used: activeStoresList.length, max: DEFAULT_ORGANIZATION_QUOTAS.maxStores },
                  { label: 'Membres actifs', used: activeMembersList.filter((m) => m.isActive).length, max: DEFAULT_ORGANIZATION_QUOTAS.maxMembers },
                  { label: 'Produits', used: products.length, max: DEFAULT_ORGANIZATION_QUOTAS.maxProducts },
                ].map((q) => (
                  <div key={q.label} className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-4">
                    <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">{q.label}</div>
                    <div className="mt-1 font-mono-tabular text-lg font-semibold">
                      {q.used} / {q.max}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'sync' && (
            <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">File Outbox durable &amp; Synchronisation</h2>
                  <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                    Chaque mutation locale est enregistrée avant envoi idempotent vers le serveur et Supabase.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!isOnline || pendingOutboxCount === 0}
                  onClick={onFlushOutbox}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#2F684E] px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Synchroniser maintenant ({pendingOutboxCount})
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E2DDD0] dark:border-[#26302B] text-[#5F6C64] dark:text-[#94A199]">
                      <th className="py-2 pr-3">Événement</th>
                      <th className="py-2 pr-3">Entité</th>
                      <th className="py-2 pr-3">Opération</th>
                      <th className="py-2 pr-3">Hash</th>
                      <th className="py-2 pr-3">Statut</th>
                      <th className="py-2 text-right">Tentatives</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0ECE2] dark:divide-[#222B26]">
                    {outbox.map((ev) => (
                      <tr key={ev.eventId}>
                        <td className="py-2.5 pr-3 font-mono-tabular">{ev.eventId}</td>
                        <td className="py-2.5 pr-3">{ev.entityType}</td>
                        <td className="py-2.5 pr-3 font-mono-tabular">{ev.operation}</td>
                        <td className="py-2.5 pr-3 font-mono-tabular">{ev.payloadHash}</td>
                        <td className="py-2.5 pr-3 font-semibold">{ev.status}</td>
                        <td className="py-2.5 text-right font-mono-tabular">{ev.attemptCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'store_config' && (
            <ShopSettingsPanel
              actor={actor}
              shopConfig={shopConfig ?? DEFAULT_SHOP_CONFIG}
              onSaveShopConfig={(next) => onSaveShopConfig?.(next)}
              onResetShopConfig={() => onResetShopConfig?.()}
            />
          )}

          {tab === 'integrations' && <IntegrationsAdminPanel t={t} actor={actor} />}
        </main>
      </div>

      {/* Product Create / Edit Modal */}
      {productModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label={editingProduct ? 'Modifier le produit' : 'Nouveau produit'}
        >
          <form
            onSubmit={submitProductModal}
            className="w-full max-w-xl rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold">
                {editingProduct ? `Modifier ${editingProduct.sku}` : 'Nouveau produit catalogue'}
              </h3>
              <button type="button" aria-label="Fermer" onClick={() => setProductModalOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="prod-sku" className="block text-xs font-medium mb-1">
                  SKU *
                </label>
                <input
                  id="prod-sku"
                  required
                  value={prodSku}
                  onChange={(e) => setProdSku(e.target.value)}
                  placeholder="VAN-LAIT-020"
                  className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-xs"
                />
              </div>
              <div>
                <label htmlFor="prod-barcode" className="block text-xs font-medium mb-1">
                  Code-barres EAN
                </label>
                <input
                  id="prod-barcode"
                  value={prodBarcode}
                  onChange={(e) => setProdBarcode(e.target.value)}
                  placeholder="6130001000099"
                  className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-xs"
                />
              </div>
            </div>

            <div>
              <label htmlFor="prod-name" className="block text-xs font-medium mb-1">
                Désignation *
              </label>
              <input
                id="prod-name"
                required
                value={prodName}
                onChange={(e) => setProdName(e.target.value)}
                className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="prod-cat" className="block text-xs font-medium mb-1">
                  Catégorie
                </label>
                <input
                  id="prod-cat"
                  value={prodCategory}
                  onChange={(e) => setProdCategory(e.target.value)}
                  className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label htmlFor="prod-price" className="block text-xs font-medium mb-1">
                  Prix TTC (DZD) *
                </label>
                <input
                  id="prod-price"
                  type="number"
                  min={0}
                  required
                  value={prodPriceDzd}
                  onChange={(e) => setProdPriceDzd(e.target.value)}
                  className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-xs"
                />
              </div>
              <div>
                <label htmlFor="prod-cost" className="block text-xs font-medium mb-1">
                  Coût d’achat HT (DZD) *
                </label>
                <input
                  id="prod-cost"
                  type="number"
                  min={0}
                  required
                  value={prodCostDzd}
                  onChange={(e) => setProdCostDzd(e.target.value)}
                  className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-xs"
                />
              </div>
            </div>

            {!editingProduct && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="prod-unit" className="block text-xs font-medium mb-1">
                    Unité
                  </label>
                  <input
                    id="prod-unit"
                    value={prodUnit}
                    onChange={(e) => setProdUnit(e.target.value)}
                    className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="prod-stock-init" className="block text-xs font-medium mb-1">
                    Stock initial ({activeStore.warehouseId})
                  </label>
                  <input
                    id="prod-stock-init"
                    type="number"
                    min={0}
                    value={prodInitialStock}
                    onChange={(e) => setProdInitialStock(e.target.value)}
                    className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-xs"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="prod-img-url" className="block text-xs font-medium mb-1">
                  Image URL ou Upload local
                </label>
                <input
                  id="prod-img-url"
                  value={prodImageUrl}
                  onChange={(e) => setProdImageUrl(e.target.value)}
                  placeholder="https://... ou choisir un fichier"
                  className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-xs"
                />
                <input
                  type="file"
                  accept="image/*"
                  aria-label="Importer photo produit"
                  onChange={handleProductImageFile}
                  className="mt-1.5 block w-full text-[11px] text-[#5F6C64]"
                />
              </div>
              <div>
                <label htmlFor="prod-img-src" className="block text-xs font-medium mb-1">
                  Provenance / source média
                </label>
                <input
                  id="prod-img-src"
                  value={prodImageSource}
                  onChange={(e) => setProdImageSource(e.target.value)}
                  placeholder="Ex: Photo atelier interne"
                  className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-4 text-xs pt-1">
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={prodIsExactPhoto}
                  onChange={(e) => setProdIsExactPhoto(e.target.checked)}
                  className="accent-[#2F684E]"
                />
                Photo fidèle au produit vendu
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={prodAllowOffline}
                  onChange={(e) => setProdAllowOffline(e.target.checked)}
                  className="accent-[#2F684E]"
                />
                Autoriser vente POS hors ligne
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={prodIsPublic}
                  onChange={(e) => setProdIsPublic(e.target.checked)}
                  className="accent-[#2F684E]"
                />
                Visible boutique publique
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setProductModalOpen(false)}
                className="rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] px-4 py-2 text-xs font-medium"
              >
                Annuler
              </button>
              <button type="submit" disabled={productSaving} className="rounded-xl bg-[#2F684E] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">
                {productSaving ? 'Enregistrement Supabase…' : editingProduct ? 'Enregistrer modifications' : 'Créer le produit'}
              </button>
            </div>
          </form>
        </div>
      )}

      {activeZReport && (
        <ZReportModal
          report={activeZReport}
          storeName={activeStore.name}
          shopConfig={shopConfig}
          onClose={() => setActiveZReport(null)}
        />
      )}
    </div>
  );
}

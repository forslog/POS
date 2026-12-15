import { lazy, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Boxes,
  ClipboardList,
  Cloud,
  Download,
  FilePlus2,
  Database,
  LayoutDashboard,
  Lock,
  Pencil,
  Percent,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Shield,
  Store as StoreIcon,
  Truck,
  Users,
  X,
} from 'lucide-react';
import {
  computeProductDemandProfitAnalytics,
  computeSalesMarginReport,
  computeSessionZReport,
  generateCsvContent,
  type RecommendationPriority,
  type SessionZReport,
  type WorkspaceBackupPayload,
} from '../domain/reports';
import { computeStockBalance, formatMoneyDzd, hasPermission } from '../domain/rules';
import { DEFAULT_ORGANIZATION_QUOTAS, DEFAULT_SHOP_CONFIG } from '../domain/defaults';
import { ZReportModal } from './ZReportModal';
import type { Translations } from '../domain/i18n';
import type {
  AuditLogEntry,
  CodCollection,
  CourierReconciliation,
  DeliveryZone,
  InspectionCondition,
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
  StockMovement,
  Store,
  Supplier,
  WebOrder,
} from '../domain/types';
import { IntegrationsAdminPanel } from './IntegrationsAdminPanel';
import { TaxSettingsPanel } from './TaxSettingsPanel';
import { StockCountPanel } from './StockCountPanel';
import { MembershipAdminPanel } from './MembershipAdminPanel';
const organizationRoleLabels: Record<string, string> = {
  owner: 'Responsable de l’organisation',
  admin: 'Administrateur',
  manager: 'Gestionnaire',
  cashier: 'Caissier',
  courier: 'Livreur',
};
import { StorefrontPublicationPanel } from './StorefrontPublicationPanel';
import { ShopSettingsPanel } from './ShopSettingsPanel';
const PopulatePanel = lazy(() => import('./PopulatePanel').then((module) => ({ default: module.PopulatePanel })));

export type BackofficeTab =
  | 'dashboard'
  | 'catalog'
  | 'populate'
  | 'suppliers'
  | 'orders'
  | 'returns'
  | 'reports'
  | 'team'
  | 'sync'
  | 'store_config'
  | 'integrations'
  | 'tax'
  | 'inventory';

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
  onCreateSupplier: (payload: { name: string; contactName: string; phone: string; email: string; wilaya: string; nif?: string }) => Promise<void>;
  onUpdateSupplier: (payload: { supplierId: string; expectedUpdatedAt?: string; name: string; contactName: string; phone: string; email: string; wilaya: string; nif?: string; isActive: boolean }) => Promise<void>;
  onCreatePurchaseOrder: (payload: {
    supplierId: string;
    productId: string;
    quantity: number;
    unitCostMinor: number;
    note?: string;
  }) => Promise<void>;
  onReceivePurchaseOrder: (poId: string, items?: Array<{ purchaseOrderLineId: string; quantity: number }>) => Promise<void>;
  onUpdatePurchaseOrder: (payload: {
    purchaseOrderId: string;
    supplierId: string;
    note?: string;
    expectedUpdatedAt?: string;
    lines: Array<{ purchaseOrderLineId: string; quantity: number; unitCostMinor: number }>;
  }) => Promise<void>;
  onCancelPurchaseOrder: (payload: { purchaseOrderId: string; reason: string; expectedUpdatedAt?: string }) => Promise<void>;
  onUpdateOrganizationMember: (payload: {
    memberId: string;
    role: OrganizationMember['role'];
    isActive: boolean;
    maxDiscountBps: number;
    maxRefundMinor: number;
    storeIds: string[];
    expectedUpdatedAt?: string;
  }) => Promise<void>;
  organizationInvitations: OrganizationInvitation[];
  onInviteOrganizationMember: (payload: {
    email: string;
    role: OrganizationMember['role'];
    storeIds: string[];
    maxDiscountBps: number;
    maxRefundMinor: number;
  }) => Promise<{ inviteUrl: string; authActionLink?: string; deliveryStatus: 'email_sent' | 'manual_link'; expiresAt: string }>;
  onRevokeOrganizationInvitation: (invitationId: string) => Promise<void>;
  onOrderTransition: (orderId: string, nextStatus: OrderStatus, note?: string) => void;
  onAssignCourier: (orderId: string, courierUid: string) => void;
  onReconcileCourier: (courierUid: string, handedOverMinor: number, justification: string | undefined, idempotencyKey: string) => Promise<void>;
  onUpsertZone?: (payload: {
    zoneId?: string;
    wilaya: string;
    commune: string;
    feeMinor: number;
    freeThresholdMinor: number | null;
    minOrderMinor: number;
    estimatedDelayLabel: string;
    isActive: boolean;
  }) => Promise<void>;
  onDataChanged?: () => Promise<void>;
  onInitiatePosReturn?: (payload: {
    saleId: string;
    productId: string;
    quantity: number;
    reason: string;
  }) => void;
  onProcessReturn: (returnId: string, nextStatus: ReturnStatus, condition?: InspectionCondition) => void;
  activeTab?: BackofficeTab;
  onTabChange?: (tab: BackofficeTab) => void;
  shopConfig: ShopBrandConfig;
  onSaveShopConfig: (next: ShopBrandConfig) => Promise<void>;
  onResetShopConfig: () => Promise<void>;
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
  onUpdateSupplier,
  onCreatePurchaseOrder,
  onReceivePurchaseOrder,
  onUpdatePurchaseOrder,
  onCancelPurchaseOrder,
  onUpdateOrganizationMember,
  organizationInvitations,
  onInviteOrganizationMember,
  onRevokeOrganizationInvitation,
  onOrderTransition,
  onAssignCourier,
  onReconcileCourier,
  onUpsertZone,
  onDataChanged,
  onInitiatePosReturn,
  onProcessReturn,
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
  const [feedback, setFeedback] = useState<string | null>(null);
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [memberDraft, setMemberDraft] = useState({ role: 'cashier' as OrganizationMember['role'], isActive: true, maxDiscountPercent: '0', maxRefundDzd: '0', storeIds: [] as string[] });
  const [memberSaving, setMemberSaving] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<OrganizationMember['role']>('cashier');
  const [inviteDiscountPercent, setInviteDiscountPercent] = useState('0');
  const [inviteRefundDzd, setInviteRefundDzd] = useState('0');
  const [inviteStoreIds, setInviteStoreIds] = useState<string[]>([]);
  const [invitationSaving, setInvitationSaving] = useState(false);
  const [invitationResult, setInvitationResult] = useState<{ inviteUrl: string; authActionLink?: string; deliveryStatus: 'email_sent' | 'manual_link'; expiresAt: string } | null>(null);
  const [zoneId, setZoneId] = useState('');
  const [zoneWilaya, setZoneWilaya] = useState('');
  const [zoneCommune, setZoneCommune] = useState('');
  const [zoneFeeDzd, setZoneFeeDzd] = useState('300');
  const [zoneFreeThresholdDzd, setZoneFreeThresholdDzd] = useState('');
  const [zoneMinOrderDzd, setZoneMinOrderDzd] = useState('0');
  const [zoneDelay, setZoneDelay] = useState('1–3 jours');
  const [zoneIsActive, setZoneIsActive] = useState(true);
  const [zoneSaving, setZoneSaving] = useState(false);
  const [zoneFeedback, setZoneFeedback] = useState<string | null>(null);
  const [reconcileCourierUid, setReconcileCourierUid] = useState('');
  const [reconcileAmountDzd, setReconcileAmountDzd] = useState('');
  const [reconcileJustification, setReconcileJustification] = useState('');
  const [reconcileIdempotencyKey, setReconcileIdempotencyKey] = useState(() => crypto.randomUUID());
  const [reconcileSaving, setReconcileSaving] = useState(false);
  const [reconcileFeedback, setReconcileFeedback] = useState<string | null>(null);
  const [activeZReport, setActiveZReport] = useState<SessionZReport | null>(null);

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
  const [editingSupplierId, setEditingSupplierId] = useState<string | null>(null);
  const [supIsActive, setSupIsActive] = useState(true);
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
  const [receiveQtyByLine, setReceiveQtyByLine] = useState<Record<string, string>>({});
  const [editingPurchaseOrderId, setEditingPurchaseOrderId] = useState<string | null>(null);
  const [poEditSupplierId, setPoEditSupplierId] = useState('');
  const [poEditNote, setPoEditNote] = useState('');
  const [poEditLines, setPoEditLines] = useState<Array<{ lineId: string; quantity: string; unitCostDzd: string }>>([]);
  const [cancelingPurchaseOrderId, setCancelingPurchaseOrderId] = useState<string | null>(null);
  const [poCancelReason, setPoCancelReason] = useState('');
  const [purchasingSaving, setPurchasingSaving] = useState(false);
  const [receivingLineIds, setReceivingLineIds] = useState<Set<string>>(() => new Set());

  const activeSuppliers = useMemo(() => suppliers.filter((supplier) => supplier.isActive), [suppliers]);

  useEffect(() => {
    if (!activeSuppliers.some((supplier) => supplier.id === poSupplierId)) {
      setPoSupplierId(activeSuppliers[0]?.id || '');
    }
  }, [activeSuppliers, poSupplierId]);

  useEffect(() => {
    if (products.length > 0 && !products.some((product) => product.id === poProductId)) {
      setPoProductId(products[0].id);
    }
  }, [products, poProductId]);

  const couriers = useMemo(
    () => activeMembersList.filter((m) => m.role === 'courier' && m.isActive),
    [activeMembersList],
  );

  const [dashboardSort, setDashboardSort] = useState<'profit' | 'frequency' | 'purchased' | 'stock'>('profit');
  const [dashboardSearch, setDashboardSearch] = useState('');
  const [dashboardCategory, setDashboardCategory] = useState('Toutes');
  const [dashboardAvailability, setDashboardAvailability] = useState<'all' | 'available' | 'unavailable'>('all');

  const totalPosRevenueMinor = useMemo(() => sales.reduce((sum, s) => sum + s.totalMinor, 0), [sales]);
  const lowStockCount = useMemo(
    () => products.filter((p) => computeStockBalance(stockMovements, activeStore.warehouseId, p.id) <= 5).length,
    [products, stockMovements, activeStore.warehouseId],
  );
  const pendingOutboxCount = outbox.filter((e) => e.status === 'pending' || e.status === 'conflict').length;
  const marginReport = useMemo(() => computeSalesMarginReport(sales, products), [sales, products]);
  const demandProfitAnalytics = useMemo(
    () => computeProductDemandProfitAnalytics(products, stockMovements, activeStore.warehouseId, sales, orders),
    [products, stockMovements, activeStore.warehouseId, sales, orders],
  );
  const dashboardCategories = useMemo(
    () => ['Toutes', ...Array.from(new Set(demandProfitAnalytics.rows.map((row) => row.category))).sort((a, b) => a.localeCompare(b, 'fr'))],
    [demandProfitAnalytics.rows],
  );
  const sortedDashboardRows = useMemo(() => {
    const q = dashboardSearch.trim().toLowerCase();
    const filtered = demandProfitAnalytics.rows.filter((row) => {
      if (dashboardCategory !== 'Toutes' && row.category !== dashboardCategory) return false;
      if (dashboardAvailability === 'available' && row.availableStock <= 0) return false;
      if (dashboardAvailability === 'unavailable' && row.availableStock > 0) return false;
      return !q ||
        row.name.toLowerCase().includes(q) ||
        row.sku.toLowerCase().includes(q) ||
        row.category.toLowerCase().includes(q);
    });
    return [...filtered].sort((a, b) => {
      if (dashboardSort === 'frequency') {
        return b.totalOrderFrequency - a.totalOrderFrequency || b.profitMinor - a.profitMinor || b.unitsPurchased - a.unitsPurchased;
      }
      if (dashboardSort === 'purchased') {
        return b.unitsPurchased - a.unitsPurchased || b.profitMinor - a.profitMinor || b.totalOrderFrequency - a.totalOrderFrequency;
      }
      if (dashboardSort === 'stock') {
        return a.availableStock - b.availableStock || b.totalOrderFrequency - a.totalOrderFrequency || b.profitMinor - a.profitMinor;
      }
      return b.profitMinor - a.profitMinor || b.totalOrderFrequency - a.totalOrderFrequency || b.unitsPurchased - a.unitsPurchased;
    });
  }, [demandProfitAnalytics.rows, dashboardSearch, dashboardSort, dashboardCategory, dashboardAvailability]);

  const navItems: { id: BackofficeTab; label: string; icon: typeof LayoutDashboard; allowed: boolean }[] = [
    { id: 'dashboard', label: 'Tableau de bord', icon: LayoutDashboard, allowed: true },
    { id: 'catalog', label: 'Catalogue & Stock', icon: Boxes, allowed: hasPermission(actor, 'products.manage') },
    { id: 'populate', label: 'Populate · Démonstration', icon: Database, allowed: actor.role === 'owner' || actor.role === 'admin' },
    { id: 'tax', label: 'TVA & Fiscalité', icon: Percent, allowed: actor.role === 'owner' || actor.role === 'admin' },
    { id: 'inventory', label: 'Inventaire physique', icon: ClipboardList, allowed: actor.role === 'owner' || actor.role === 'admin' || actor.role === 'manager' },
    {
      id: 'suppliers',
      label: 'Fournisseurs & Achats',
      icon: Users,
      allowed: actor.role === 'owner' || actor.role === 'admin' || actor.role === 'manager',
    },
    {
      id: 'orders',
      label: 'Commandes Web',
      icon: Truck,
      allowed: hasPermission(actor, 'orders.accept') || hasPermission(actor, 'orders.prepare') || hasPermission(actor, 'deliveries.assign'),
    },
    { id: 'returns', label: 'Ventes & Retours', icon: RotateCcw, allowed: false },
    { id: 'reports', label: 'Rapports & Exports', icon: BarChart3, allowed: hasPermission(actor, 'sales.view_all') },
    { id: 'team', label: 'Équipe & Demandes', icon: Shield, allowed: actor.role === 'owner' || actor.role === 'admin' },
    { id: 'sync', label: `Sync & Outbox (${pendingOutboxCount})`, icon: RefreshCw, allowed: false },
    {
      id: 'store_config',
      label: 'Boutique publique',
      icon: StoreIcon,
      allowed: actor.role === 'owner' || actor.role === 'admin',
    },
    {
      id: 'integrations',
      label: 'Supabase',
      icon: Cloud,
      allowed: false,
    },
  ];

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
      ['Ticket', 'Date', 'Magasin', 'Caissier', 'Client', 'Mode', 'Sous-total DZD', 'Remise DZD', 'TVA DZD', 'Total TTC DZD'],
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
                        ? 'bg-[#082F56] text-white'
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
            <div role="status" className="rounded-xl border border-[#082F56]/40 bg-[#082F56]/10 px-4 py-3 text-sm">
              {feedback}
            </div>
          )}

          {tab === 'dashboard' && (() => {
            const priorityMeta: Record<RecommendationPriority, { label: string; className: string }> = {
              urgent: { label: 'Urgent', className: 'text-red-700 dark:text-red-400' },
              high: { label: 'Prioritaire', className: 'text-amber-700 dark:text-amber-400' },
              growth: { label: 'Croissance', className: 'text-[#082F56] dark:text-[#FFD29A]' },
            };
            const canManageCatalog = hasPermission(actor, 'products.manage');
            return (
              <div className="space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                  <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5">
                    <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">Ventes POS finalisées</div>
                    <div className="mt-2 font-mono-tabular text-2xl font-bold">{formatMoneyDzd(totalPosRevenueMinor)}</div>
                    <div className="mt-1 text-xs text-[#5F6C64] dark:text-[#94A199]">{sales.length} ticket(s) immuable(s)</div>
                  </div>
                  <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5">
                    <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">Bénéfice brut calculé (coût d’achat renseigné)</div>
                    <div className="mt-2 font-mono-tabular text-2xl font-bold text-[#082F56] dark:text-[#FFD29A]">
                      {formatMoneyDzd(demandProfitAnalytics.totalProfitMinor)}
                    </div>
                    <div className="mt-1 font-mono-tabular text-xs text-[#5F6C64] dark:text-[#94A199]">
                      {demandProfitAnalytics.totalUnitsPurchased} unité(s) · {demandProfitAnalytics.totalOrdersCount} commande(s) · {demandProfitAnalytics.costMissingProducts} article(s) sans coût d’achat
                    </div>
                  </div>
                  <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5">
                    <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">Alertes stock bas (≤ 5)</div>
                    <div className="mt-2 font-mono-tabular text-2xl font-bold">{lowStockCount}</div>
                    <div className="mt-1 text-xs text-[#5F6C64] dark:text-[#94A199]">Dépôt {activeStore.warehouseId}</div>
                  </div>
                  <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5">
                    <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">Sessions caisse · Catalogue</div>
                    <div className="mt-2 font-mono-tabular text-2xl font-bold">{sessions.filter((session) => session.status === 'open').length}</div>
                    <div className="mt-1 text-xs text-[#5F6C64] dark:text-[#94A199]">{products.length} article(s) actifs chargés</div>
                  </div>
                </div>

                {/* Recommendations: High demand + high profit replenishment & margin optimization */}
                <section className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div>
                      <h2 className="text-base font-semibold">Recommandations d’augmentation — Forte demande &amp; fort bénéfice</h2>
                      <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                        Priorisation des articles les plus commandés et les plus rentables à réapprovisionner ou optimiser.
                      </p>
                    </div>
                    <span className="font-mono-tabular text-xs text-[#5F6C64] dark:text-[#94A199]">
                      {demandProfitAnalytics.recommendations.length} recommandation(s)
                    </span>
                  </div>

                  {demandProfitAnalytics.recommendations.length === 0 ? (
                    <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                      Aucune recommandation urgente : enregistrez des ventes caisse ou des commandes e-commerce pour identifier les références à renforcer.
                    </p>
                  ) : (
                    <ul className="divide-y divide-[#F0ECE2] dark:divide-[#222B26]">
                      {demandProfitAnalytics.recommendations.slice(0, 8).map((rec) => {
                        const priority = priorityMeta[rec.priority];
                        const linkedProduct = products.find((p) => p.id === rec.productId);
                        return (
                          <li key={rec.productId} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-x-2 text-xs">
                                <span className={`font-semibold uppercase tracking-wide ${priority.className}`}>{priority.label}</span>
                                <span className="text-[#94A199]">·</span>
                                <span className="font-semibold text-sm text-[#1D2420] dark:text-[#EEF1EE]">{rec.name}</span>
                                <span className="font-mono-tabular text-[#5F6C64] dark:text-[#94A199]">{rec.sku}</span>
                              </div>
                              <p className="text-xs text-[#4E5A53] dark:text-[#B6C1B9]">{rec.reason}</p>
                              <p className="font-mono-tabular text-[11px] text-[#5F6C64] dark:text-[#94A199]">
                                Stock dispo : {rec.availableStock} · En cours : {rec.activeOrderUnits} · Fréquence : {rec.totalOrderFrequency} cmd · Achetés : {rec.unitsPurchased} · Bénéfice : {formatMoneyDzd(rec.profitMinor)} ({rec.marginPercent}%)
                              </p>
                            </div>
                            {canManageCatalog && rec.recommendedIncreaseUnits > 0 ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setStockProdId(rec.productId);
                                  setStockQty(String(rec.recommendedIncreaseUnits));
                                  selectTab('catalog');
                                }}
                                className="shrink-0 rounded-xl bg-[#082F56] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#061F3A] transition-colors whitespace-nowrap"
                              >
                                Réapprovisionner (+{rec.recommendedIncreaseUnits})
                              </button>
                            ) : canManageCatalog && rec.kind === 'optimize_margin' && linkedProduct ? (
                              <button
                                type="button"
                                onClick={() => openEditProductModal(linkedProduct)}
                                className="shrink-0 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] px-3.5 py-2 text-xs font-semibold hover:bg-[#F3EFE5] dark:hover:bg-[#1F2722] transition-colors whitespace-nowrap"
                              >
                                Ajuster le tarif
                              </button>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>

                {/* Product Demand Frequency, Purchases & Profit Table */}
                <section className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold">Fréquence de commandes, achats &amp; bénéfices par article</h2>
                      <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                        Agrégation POS finalisés et commandes e-commerce actives/livrées (hors annulées).
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="search"
                        value={dashboardSearch}
                        onChange={(e) => setDashboardSearch(e.target.value)}
                        placeholder="Filtrer SKU, nom…"
                        className="min-h-[38px] w-full sm:w-52 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-1.5 text-xs"
                      />
                      <select aria-label="Filtrer par catégorie" value={dashboardCategory} onChange={(e) => setDashboardCategory(e.target.value)}
                        className="min-h-[38px] w-full sm:w-auto rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-1.5 text-xs">
                        {dashboardCategories.map((category) => <option key={category} value={category}>{category}</option>)}
                      </select>
                      <select aria-label="Filtrer par disponibilité" value={dashboardAvailability} onChange={(e) => setDashboardAvailability(e.target.value as typeof dashboardAvailability)}
                        className="min-h-[38px] w-full sm:w-auto rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-1.5 text-xs">
                        <option value="all">Tous les stocks</option>
                        <option value="available">Stock disponible</option>
                        <option value="unavailable">Rupture</option>
                      </select>
                      <div className="flex flex-wrap items-center gap-1 rounded-xl bg-[#EFECE4] dark:bg-[#1B221E] p-1 text-xs">
                        {(
                          [
                            ['profit', 'Bénéfice ↓'],
                            ['frequency', 'Fréquence ↓'],
                            ['purchased', 'Achetés ↓'],
                            ['stock', 'Stock ↑'],
                          ] as const
                        ).map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => setDashboardSort(key)}
                            className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                              dashboardSort === key
                                ? 'bg-[#082F56] text-white'
                                : 'text-[#4E5A53] dark:text-[#B6C1B9] hover:text-[#1D2420]'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#E2DDD0] dark:border-[#26302B] text-[#5F6C64] dark:text-[#94A199]">
                          <th className="py-2 pr-4">Article</th>
                          <th className="py-2 pr-4 text-right">Stock dispo</th>
                          <th className="py-2 pr-4 text-right">En cours</th>
                          <th className="py-2 pr-4 text-right">Fréquence (POS+Web)</th>
                          <th className="py-2 pr-4 text-right">Achetés</th>
                          <th className="py-2 pr-4 text-right">CA HT</th>
                          <th className="py-2 text-right">Bénéfice · Marge</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F0ECE2] dark:divide-[#222B26]">
                        {sortedDashboardRows.slice(0, 25).map((row) => (
                          <tr key={row.productId}>
                            <td className="py-2.5 pr-4">
                              <div className="font-medium text-[#1D2420] dark:text-[#EEF1EE]">{row.name}</div>
                              <div className="font-mono-tabular text-[11px] text-[#5F6C64] dark:text-[#94A199]">
                                {row.sku} · {row.category}
                              </div>
                            </td>
                            <td className={`py-2.5 pr-4 text-right font-mono-tabular font-semibold ${row.availableStock <= 0 ? 'text-red-700 dark:text-red-400' : row.availableStock <= 5 ? 'text-amber-700 dark:text-amber-400' : ''}`}>
                              {row.availableStock}
                            </td>
                            <td className="py-2.5 pr-4 text-right font-mono-tabular">{row.activeOrderUnits}</td>
                            <td className="py-2.5 pr-4 text-right font-mono-tabular">
                              {row.totalOrderFrequency} <span className="text-[#5F6C64] dark:text-[#94A199]">({row.posOrderFrequency}+{row.webOrderFrequency})</span>
                            </td>
                            <td className="py-2.5 pr-4 text-right font-mono-tabular font-medium">{row.unitsPurchased}</td>
                            <td className="py-2.5 pr-4 text-right font-mono-tabular">{formatMoneyDzd(row.revenueHtMinor)}</td>
                            <td className="py-2.5 text-right font-mono-tabular font-semibold text-[#082F56] dark:text-[#FFD29A]">
                              {row.costDataComplete ? <>{formatMoneyDzd(row.profitMinor)} <span className="text-[11px] font-normal text-[#5F6C64] dark:text-[#94A199]">({row.marginPercent}%)</span></> : <span className="text-xs font-medium text-amber-700 dark:text-amber-300">Coût d’achat manquant</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {sortedDashboardRows.length === 0 && (
                      <p className="py-6 text-center text-xs text-[#5F6C64] dark:text-[#94A199]">
                        Aucun article ne correspond au filtre saisi.
                      </p>
                    )}
                    {sortedDashboardRows.length > 25 && (
                      <p className="pt-3 text-[11px] text-[#5F6C64] dark:text-[#94A199]">
                        Affichage des 25 premiers articles sur {sortedDashboardRows.length} (utilisez le filtre pour cibler une référence).
                      </p>
                    )}
                  </div>
                </section>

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
            );
          })()}

          {tab === 'populate' && (
            <PopulatePanel
              organizationId={activeStore.organizationId}
              storeId={activeStore.id}
              canPopulate={actor.role === 'owner' || actor.role === 'admin'}
              isOnline={isOnline}
              onDataChanged={onDataChanged}
            />
          )}

          {tab === 'catalog' && (
            <div className="space-y-6">
              <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-lg font-semibold">Mouvement de stock (Journal traçable)</h2>
                  <button
                    type="button"
                    onClick={openCreateProductModal}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#1D2420] dark:bg-[#082F56] px-4 py-2 text-xs font-semibold text-white hover:opacity-95"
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
                    className="rounded-xl bg-[#082F56] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#061F3A] disabled:opacity-50"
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
                              className="inline-flex items-center gap-1 rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-2.5 py-1 text-xs hover:border-[#082F56]"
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
                    onClick={() => { setSupFormOpen(!supFormOpen); setEditingSupplierId(null); setSupIsActive(true); }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#082F56] px-4 py-2 text-xs font-semibold text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{supFormOpen ? 'Fermer' : 'Nouveau fournisseur'}</span>
                  </button>
                </div>

                {supFormOpen && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (purchasingSaving) return;
                      const wasEditingSupplier = Boolean(editingSupplierId);
                      setPurchasingSaving(true);
                      try {
                        if (editingSupplierId) {
                          const current = suppliers.find((supplier) => supplier.id === editingSupplierId);
                          await onUpdateSupplier({
                            supplierId: editingSupplierId,
                            expectedUpdatedAt: current?.updatedAt,
                            name: supName,
                            contactName: supContact,
                            phone: supPhone,
                            email: supEmail,
                            wilaya: supWilaya,
                            nif: supNif,
                            isActive: supIsActive,
                          });
                        } else {
                          await onCreateSupplier({
                            name: supName,
                            contactName: supContact,
                            phone: supPhone,
                            email: supEmail,
                            wilaya: supWilaya,
                            nif: supNif,
                          });
                        }
                        setEditingSupplierId(null);
                        setSupIsActive(true);
                        setSupName('');
                        setSupContact('');
                        setSupPhone('');
                        setSupEmail('');
                        setSupNif('');
                        setSupFormOpen(false);
                        setFeedback(wasEditingSupplier ? 'Fournisseur modifié.' : 'Fournisseur enregistré dans la base de données.');
                      } catch (err) {
                        setFeedback(err instanceof Error ? err.message : 'Échec de création du fournisseur.');
                      } finally {
                        setPurchasingSaving(false);
                      }
                    }}
                    className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 rounded-xl bg-[#F9F7F2] dark:bg-[#121714] p-4 border border-[#E2DDD0] dark:border-[#26302B]"
                  >
                    <div className="sm:col-span-2 lg:col-span-3 text-xs font-semibold">{editingSupplierId ? 'Modifier le fournisseur' : 'Nouveau fournisseur'}</div>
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
                      <button type="submit" disabled={purchasingSaving} className="rounded-lg bg-[#082F56] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
                        {purchasingSaving ? 'Enregistrement…' : editingSupplierId ? 'Enregistrer' : 'Ajouter'}
                      </button>
                    </div>
                    {editingSupplierId && (
                      <label className="flex items-center gap-2 text-xs">
                        <input type="checkbox" checked={supIsActive} onChange={(e) => setSupIsActive(e.target.checked)} />
                        Fournisseur actif (désactiver sans supprimer l’historique)
                      </label>
                    )}
                    {editingSupplierId && <button type="button" onClick={() => { setEditingSupplierId(null); setSupFormOpen(false); setSupIsActive(true); }} className="text-xs underline">Annuler la modification</button>}
                  </form>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {suppliers.map((sup) => (
                    <div key={sup.id} className="rounded-xl border border-[#E2DDD0] dark:border-[#26302B] p-4 space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-semibold text-sm">{sup.name}</div>
                        <span className={sup.isActive ? 'text-emerald-700' : 'text-amber-700'}>{sup.isActive ? 'Actif' : 'Désactivé'}</span>
                      </div>
                      <div className="text-[#5F6C64] dark:text-[#94A199]">
                        Contact : {sup.contactName} · {sup.wilaya}
                      </div>
                      <div className="font-mono-tabular">
                        {sup.phone} {sup.email ? `· ${sup.email}` : ''}
                      </div>
                      {sup.nif && (
                        <div className="font-mono-tabular text-[11px] text-[#5F6C64] dark:text-[#94A199]">NIF : {sup.nif}</div>
                      )}
                      <button type="button" onClick={() => { setEditingSupplierId(sup.id); setSupName(sup.name); setSupContact(sup.contactName); setSupPhone(sup.phone); setSupEmail(sup.email); setSupWilaya(sup.wilaya); setSupNif(sup.nif || ''); setSupIsActive(sup.isActive); setSupFormOpen(true); }} className="mt-2 inline-flex rounded-lg border border-[#D7D1C3] px-2.5 py-1.5 text-xs">Modifier</button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Create PO & Receive Stock */}
              <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4">
                <h3 className="text-base font-semibold">Créer un bon de commande fournisseur</h3>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (purchasingSaving) return;
                    setPurchasingSaving(true);
                    try {
                      await onCreatePurchaseOrder({
                        supplierId: poSupplierId,
                        productId: poProductId,
                        quantity: Number(poQty),
                        unitCostMinor: Math.round(Number(poUnitCostDzd) * 100),
                        note: poNote,
                      });
                      setPoNote('');
                      setFeedback('Bon de commande enregistré dans la base de données.');
                    } catch (err) {
                      setFeedback(err instanceof Error ? err.message : 'Échec de création du bon de commande.');
                    } finally {
                      setPurchasingSaving(false);
                    }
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
                      {activeSuppliers.map((s) => (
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
                    disabled={purchasingSaving || !poSupplierId || !poProductId || activeSuppliers.length === 0}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1D2420] dark:bg-[#082F56] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                  >
                    <FilePlus2 className="h-3.5 w-3.5" />
                    <span>{purchasingSaving ? 'Création…' : 'Créer bon'}</span>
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
                            {po.lines.map((line) => {
                              const received = line.receivedQuantity || 0;
                              return (
                                <div key={line.id || line.productId}>
                                  {line.quantity}× {line.snapshotSku}
                                  <span className="ml-1 text-[#5F6C64] dark:text-[#94A199]">
                                    ({received} reçu{received > 1 ? 's' : ''})
                                  </span>
                                </div>
                              );
                            })}
                          </td>
                          <td className="py-3 pr-3 font-semibold">
                            <div>{po.status}</div>
                            {po.cancellationReason && (
                              <div className="mt-1 max-w-[180px] text-[10px] font-normal text-[#5F6C64] dark:text-[#94A199]">
                                Motif : {po.cancellationReason}
                              </div>
                            )}
                            <div className="mt-2 flex flex-wrap gap-1">
                              {(po.status === 'draft' || po.status === 'ordered')
                                && po.lines.every((line) => (line.receivedQuantity || 0) === 0) && (
                                <button
                                  type="button"
                                  disabled={purchasingSaving}
                                  onClick={() => {
                                    setEditingPurchaseOrderId(po.id);
                                    setPoEditSupplierId(po.supplierId);
                                    setPoEditNote(po.note || '');
                                    setPoEditLines(po.lines.map((line) => ({
                                      lineId: line.id || '',
                                      quantity: String(line.quantity),
                                      unitCostDzd: String(line.unitCostMinor / 100),
                                    })));
                                    setCancelingPurchaseOrderId(null);
                                  }}
                                  className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-2 py-1 text-[10px] font-medium"
                                >
                                  Modifier
                                </button>
                              )}
                              {(po.status === 'draft' || po.status === 'ordered' || po.status === 'partially_received') && (
                                <button
                                  type="button"
                                  disabled={purchasingSaving}
                                  onClick={() => {
                                    setCancelingPurchaseOrderId(po.id);
                                    setPoCancelReason('');
                                    setEditingPurchaseOrderId(null);
                                  }}
                                  className="rounded-lg border border-red-300 dark:border-red-900 px-2 py-1 text-[10px] font-medium text-red-700 dark:text-red-300"
                                >
                                  {po.status === 'partially_received' ? 'Annuler reliquat' : 'Annuler'}
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="py-3 pr-3 text-right font-mono-tabular">
                            {formatMoneyDzd(po.totalCostMinor)}
                          </td>
                          <td className="py-3 text-right">
                            {po.status === 'cancelled' ? (
                              <span className="font-medium text-red-700 dark:text-red-300">Annulé</span>
                            ) : po.status === 'received' ? (
                              <span className="text-[#082F56] dark:text-[#FFD29A] font-medium">
                                Reçu ({po.receivedAt ? new Date(po.receivedAt).toLocaleDateString('fr-FR') : 'OK'})
                              </span>
                            ) : (po.status === 'ordered' || po.status === 'partially_received') ? (
                              <div className="min-w-[190px] space-y-2">
                                {po.lines.map((line) => {
                                  const lineId = line.id || '';
                                  const remaining = Math.max(0, line.quantity - (line.receivedQuantity || 0));
                                  const quantityValue = receiveQtyByLine[lineId] ?? String(remaining);
                                  return (
                                    <div key={line.id || line.productId} className="flex items-center gap-2">
                                      <input
                                        aria-label={`Quantité reçue pour ${line.snapshotSku}`}
                                        type="number"
                                        min="0.001"
                                        max={remaining}
                                        step="0.001"
                                        value={quantityValue}
                                        disabled={!lineId || remaining <= 0}
                                        onChange={(event) => setReceiveQtyByLine((prev) => ({
                                          ...prev,
                                          [lineId]: event.target.value,
                                        }))}
                                        className="w-20 rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-2 py-1.5 text-xs font-mono-tabular"
                                      />
                                      <button
                                        type="button"
                                        disabled={!lineId || remaining <= 0 || receivingLineIds.has(lineId)
                                          || !Number.isFinite(Number(quantityValue))
                                          || Number(quantityValue) <= 0 || Number(quantityValue) > remaining}
                                        onClick={async () => {
                                          if (!lineId || receivingLineIds.has(lineId)) return;
                                          setReceivingLineIds((current) => new Set(current).add(lineId));
                                          try {
                                            await onReceivePurchaseOrder(po.id, [{
                                              purchaseOrderLineId: lineId,
                                              quantity: Number(quantityValue),
                                            }]);
                                            setReceiveQtyByLine((prev) => ({ ...prev, [lineId]: '' }));
                                            setFeedback(`Réception de ${line.snapshotSku} enregistrée. Stock et ledger actualisés.`);
                                          } catch (err) {
                                            setFeedback(err instanceof Error ? err.message : 'Erreur réception.');
                                          } finally {
                                            setReceivingLineIds((current) => {
                                              const next = new Set(current);
                                              next.delete(lineId);
                                              return next;
                                            });
                                          }
                                        }}
                                        className="rounded-lg bg-[#082F56] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#061F3A] disabled:opacity-40"
                                      >
                                        {receivingLineIds.has(lineId) ? 'Réception…' : 'Recevoir'}
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            ) : (
                              <span className="text-[#5F6C64] dark:text-[#94A199]">Brouillon — pas encore recevable</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {editingPurchaseOrderId && (() => {
                  const editingOrder = purchaseOrders.find((order) => order.id === editingPurchaseOrderId);
                  if (!editingOrder) return null;
                  const currentSupplierIsInactive = !activeSuppliers.some((supplier) => supplier.id === editingOrder.supplierId);
                  return (
                    <form
                      onSubmit={async (event) => {
                        event.preventDefault();
                        if (purchasingSaving) return;
                        const lines = poEditLines.map((line) => ({
                          purchaseOrderLineId: line.lineId,
                          quantity: Number(line.quantity),
                          unitCostMinor: Math.round(Number(line.unitCostDzd) * 100),
                        }));
                        if (lines.some((line) => !line.purchaseOrderLineId || !Number.isFinite(line.quantity) || line.quantity <= 0 || !Number.isSafeInteger(line.unitCostMinor) || line.unitCostMinor < 0)) {
                          setFeedback('Vérifiez les quantités et les coûts unitaires du bon.');
                          return;
                        }
                        setPurchasingSaving(true);
                        try {
                          await onUpdatePurchaseOrder({
                            purchaseOrderId: editingOrder.id,
                            supplierId: poEditSupplierId,
                            note: poEditNote,
                            expectedUpdatedAt: editingOrder.updatedAt,
                            lines,
                          });
                          setEditingPurchaseOrderId(null);
                          setFeedback('Bon de commande modifié. Aucun mouvement de stock n’a été créé.');
                        } catch (err) {
                          setFeedback(err instanceof Error ? err.message : 'Modification du bon impossible.');
                        } finally {
                          setPurchasingSaving(false);
                        }
                      }}
                      className="mt-4 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] p-4 space-y-3"
                    >
                      <div className="text-sm font-semibold">Modifier {editingOrder.poNumber}</div>
                      <div>
                        <label className="mb-1 block text-xs font-medium">Fournisseur</label>
                        <select value={poEditSupplierId} onChange={(event) => setPoEditSupplierId(event.target.value)} className="w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-3 py-2 text-xs">
                          {currentSupplierIsInactive && <option value={editingOrder.supplierId}>{editingOrder.supplierName} (inactif — fournisseur actuel)</option>}
                          {activeSuppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium">Note</label>
                        <textarea value={poEditNote} onChange={(event) => setPoEditNote(event.target.value)} rows={2} maxLength={1000} className="w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-3 py-2 text-xs" />
                      </div>
                      <div className="space-y-2">
                        {poEditLines.map((line, index) => {
                          const snapshot = editingOrder.lines.find((item) => item.id === line.lineId);
                          return (
                            <div key={line.lineId} className="grid grid-cols-1 sm:grid-cols-3 gap-2 rounded-lg border border-[#E2DDD0] dark:border-[#26302B] p-3">
                              <div className="text-xs font-medium sm:col-span-1">{snapshot?.snapshotSku || line.lineId}</div>
                              <label className="text-[10px]">Quantité
                                <input type="number" min="0.001" max="1000000" step="0.001" value={line.quantity} onChange={(event) => setPoEditLines((previous) => previous.map((item, i) => i === index ? { ...item, quantity: event.target.value } : item))} className="mt-1 w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-2 py-2 text-xs font-mono-tabular" />
                              </label>
                              <label className="text-[10px]">Coût unitaire (DZD)
                                <input type="number" min="0" max="90000000000000" step="0.01" value={line.unitCostDzd} onChange={(event) => setPoEditLines((previous) => previous.map((item, i) => i === index ? { ...item, unitCostDzd: event.target.value } : item))} className="mt-1 w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-2 py-2 text-xs font-mono-tabular" />
                              </label>
                            </div>
                          );
                        })}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button type="submit" disabled={purchasingSaving || !poEditSupplierId} className="rounded-lg bg-[#082F56] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">{purchasingSaving ? 'Enregistrement…' : 'Enregistrer les modifications'}</button>
                        <button type="button" disabled={purchasingSaving} onClick={() => setEditingPurchaseOrderId(null)} className="rounded-lg border border-[#D7D1C3] px-4 py-2 text-xs">Fermer</button>
                      </div>
                    </form>
                  );
                })()}

                {cancelingPurchaseOrderId && (() => {
                  const cancellingOrder = purchaseOrders.find((order) => order.id === cancelingPurchaseOrderId);
                  if (!cancellingOrder) return null;
                  return (
                    <form
                      onSubmit={async (event) => {
                        event.preventDefault();
                        if (purchasingSaving) return;
                        setPurchasingSaving(true);
                        try {
                          await onCancelPurchaseOrder({
                            purchaseOrderId: cancellingOrder.id,
                            reason: poCancelReason,
                            expectedUpdatedAt: cancellingOrder.updatedAt,
                          });
                          setCancelingPurchaseOrderId(null);
                          setPoCancelReason('');
                          setFeedback('Bon annulé. Les réceptions déjà enregistrées et leur stock sont conservés.');
                        } catch (err) {
                          setFeedback(err instanceof Error ? err.message : 'Annulation du bon impossible.');
                        } finally {
                          setPurchasingSaving(false);
                        }
                      }}
                      className="mt-4 rounded-xl border border-red-300 dark:border-red-900 bg-[#FFF8F6] dark:bg-[#241816] p-4 space-y-3"
                    >
                      <div className="text-sm font-semibold">Annuler {cancellingOrder.poNumber}</div>
                      <p className="text-xs text-[#5F6C64] dark:text-[#C5B5B0]">
                        {cancellingOrder.status === 'partially_received'
                          ? 'Seul le reliquat est annulé. Les quantités déjà reçues, les preuves de réception et les mouvements de stock restent inchangés.'
                          : 'Le bon sera clôturé sans créer ni supprimer de mouvement de stock.'}
                      </p>
                      <label className="block text-xs font-medium">Motif obligatoire
                        <textarea required minLength={3} maxLength={500} value={poCancelReason} onChange={(event) => setPoCancelReason(event.target.value)} rows={3} className="mt-1 w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-3 py-2 text-xs" />
                      </label>
                      <div className="flex flex-wrap gap-2">
                        <button type="submit" disabled={purchasingSaving || poCancelReason.trim().length < 3} className="rounded-lg bg-red-700 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">{purchasingSaving ? 'Annulation…' : 'Confirmer l’annulation'}</button>
                        <button type="button" disabled={purchasingSaving} onClick={() => setCancelingPurchaseOrderId(null)} className="rounded-lg border border-[#D7D1C3] px-4 py-2 text-xs">Retour</button>
                      </div>
                    </form>
                  );
                })()}
              </div>
            </div>
          )}

          {tab === 'orders' && (
            <div className="space-y-6">
              <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4">
                <h2 className="text-lg font-semibold">Commandes e-commerce &amp; affectation livreur</h2>
                {orders.length === 0 ? (
                  <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                    Aucune commande e-commerce enregistrée pour ce magasin.
                  </p>
                ) : (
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
                              className="rounded-lg bg-[#082F56] px-3 py-1.5 text-xs font-semibold text-white"
                            >
                              Accepter
                            </button>
                          )}
                          {ord.orderStatus === 'accepted' && hasPermission(actor, 'orders.prepare') && (
                            <button
                              type="button"
                              onClick={() => onOrderTransition(ord.id, 'preparing', 'Préparation colis en cours')}
                              className="rounded-lg bg-[#1D2420] dark:bg-[#082F56] px-3 py-1.5 text-xs font-semibold text-white"
                            >
                              Préparer
                            </button>
                          )}
                          {ord.orderStatus === 'preparing' && hasPermission(actor, 'orders.prepare') && (
                            <button
                              type="button"
                              onClick={() => onOrderTransition(ord.id, 'ready_for_dispatch', 'Prête pour remise au livreur')}
                              className="rounded-lg bg-[#1D2420] dark:bg-[#082F56] px-3 py-1.5 text-xs font-semibold text-white"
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
                )}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-base font-semibold">Rapprochement caisse livreur (COD)</h3>
                    <span className="rounded-md bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-800 dark:text-emerald-300">
                      Transaction serveur
                    </span>
                  </div>
                  <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                    Les encaissements non rapprochés sont verrouillés et rapprochés atomiquement par livreur et magasin. Tout écart doit être justifié.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="space-y-1 text-xs">
                      <span>Livreur *</span>
                      <select value={reconcileCourierUid} onChange={(e) => setReconcileCourierUid(e.target.value)} className="w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-transparent px-3 py-2">
                        <option value="">Sélectionner un livreur</option>
                        {Array.from(new Set([
                          ...(members || []).filter((member) => member.isActive && member.role === 'courier').map((member) => member.authUserId),
                          ...collections.filter((item) => !item.reconciled && item.storeId === activeStore.id).map((item) => item.courierUid),
                        ])).map((courierUid) => {
                          const member = members?.find((item) => item.authUserId === courierUid);
                          const collection = collections.find((item) => item.courierUid === courierUid);
                          return <option key={courierUid} value={courierUid}>{member?.displayName || collection?.courierName || courierUid}</option>;
                        })}
                      </select>
                    </label>
                    <label className="space-y-1 text-xs">
                      <span>Montant remis (DZD) *</span>
                      <input type="number" min="0" step="0.01" value={reconcileAmountDzd} onChange={(e) => setReconcileAmountDzd(e.target.value)} className="w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-transparent px-3 py-2" />
                    </label>
                  </div>
                  {(() => {
                    const pending = collections.filter((item) => item.storeId === activeStore.id && item.courierUid === reconcileCourierUid && !item.reconciled);
                    const expectedMinor = pending.reduce((sum, item) => sum + item.amountMinor, 0);
                    const handedOverMinor = Math.round((Number(reconcileAmountDzd) || 0) * 100);
                    const varianceMinor = handedOverMinor - expectedMinor;
                    return (
                      <div className="rounded-xl bg-[#F9F7F2] dark:bg-[#121714] p-3 space-y-2 text-xs">
                        <div className="flex justify-between gap-2"><span>Encaissements en attente</span><strong>{pending.length}</strong></div>
                        <div className="flex justify-between gap-2"><span>Montant attendu</span><strong className="font-mono-tabular">{formatMoneyDzd(expectedMinor)}</strong></div>
                        <div className="flex justify-between gap-2"><span>Écart prévisionnel</span><strong className="font-mono-tabular">{formatMoneyDzd(varianceMinor)}</strong></div>
                        {varianceMinor !== 0 && (
                          <label className="block space-y-1 pt-1">
                            <span>Justification obligatoire de l’écart *</span>
                            <textarea value={reconcileJustification} onChange={(e) => setReconcileJustification(e.target.value)} maxLength={1000} rows={2} className="w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-transparent px-3 py-2" />
                          </label>
                        )}
                        <button
                          type="button"
                          disabled={!isOnline || reconcileSaving || !reconcileCourierUid || !reconcileAmountDzd.trim() || pending.length === 0 || !Number.isFinite(handedOverMinor) || handedOverMinor < 0 || (varianceMinor !== 0 && !reconcileJustification.trim())}
                          onClick={async () => {
                            setReconcileSaving(true);
                            setReconcileFeedback(null);
                            try {
                              await onReconcileCourier(reconcileCourierUid, handedOverMinor, reconcileJustification.trim() || undefined, reconcileIdempotencyKey);
                              setReconcileAmountDzd('');
                              setReconcileJustification('');
                              setReconcileIdempotencyKey(crypto.randomUUID());
                              setReconcileFeedback('Rapprochement enregistré et encaissements clôturés sur le serveur.');
                            } catch (error) {
                              setReconcileFeedback(error instanceof Error ? error.message : 'Rapprochement impossible.');
                            } finally {
                              setReconcileSaving(false);
                            }
                          }}
                          className="w-full rounded-lg bg-[#082F56] px-4 py-2.5 text-xs font-semibold text-white disabled:opacity-50"
                        >
                          {reconcileSaving ? 'Rapprochement…' : 'Valider le rapprochement'}
                        </button>
                      </div>
                    );
                  })()}
                  {!isOnline && <p className="text-xs text-red-700 dark:text-red-300">Connexion Internet obligatoire pour rapprocher les espèces.</p>}
                  {reconcileFeedback && <p role="status" className="text-xs text-[#5F6C64] dark:text-[#A9B5AE]">{reconcileFeedback}</p>}
                  <div className="space-y-2">
                    <div className="text-xs font-semibold">Historique des rapprochements</div>
                    {reconciliations.filter((item) => item.storeId === activeStore.id).slice(0, 8).map((item) => (
                      <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F0ECE2] dark:border-[#222B26] py-2 text-xs">
                        <div><strong>{item.courierName}</strong><div className="text-[#5F6C64] dark:text-[#94A199]">{new Date(item.createdAt).toLocaleString()}</div></div>
                        <div className="text-right font-mono-tabular"><div>{formatMoneyDzd(item.handedOverMinor)} remis</div><div className={item.varianceMinor === 0 ? 'text-[#082F56]' : 'text-amber-700 dark:text-amber-300'}>Écart {formatMoneyDzd(item.varianceMinor)}</div></div>
                      </div>
                    ))}
                    {reconciliations.filter((item) => item.storeId === activeStore.id).length === 0 && <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">Aucun rapprochement enregistré.</p>}
                  </div>
                </div>

                <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-base font-semibold">Zones &amp; tarifs de livraison</h3>
                    <span className="rounded-md bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-800 dark:text-emerald-300">
                      Enregistrement serveur
                    </span>
                  </div>
                  <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                    Les zones sont définies par wilaya et commune ; laissez la commune vide pour couvrir toute la wilaya. Les minimums et seuils de gratuité sont vérifiés au moment du checkout serveur.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="space-y-1 text-xs">
                      <span>Wilaya *</span>
                      <input value={zoneWilaya} onChange={(e) => setZoneWilaya(e.target.value)} maxLength={80} required className="w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-transparent px-3 py-2" />
                    </label>
                    <label className="space-y-1 text-xs">
                      <span>Commune (facultatif — toute la wilaya si vide)</span>
                      <input value={zoneCommune} onChange={(e) => setZoneCommune(e.target.value)} maxLength={100} className="w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-transparent px-3 py-2" />
                    </label>
                    <label className="space-y-1 text-xs">
                      <span>Frais de livraison (DZD) *</span>
                      <input type="number" min="0" step="0.01" value={zoneFeeDzd} onChange={(e) => setZoneFeeDzd(e.target.value)} required className="w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-transparent px-3 py-2" />
                    </label>
                    <label className="space-y-1 text-xs">
                      <span>Minimum de commande (DZD)</span>
                      <input type="number" min="0" step="0.01" value={zoneMinOrderDzd} onChange={(e) => setZoneMinOrderDzd(e.target.value)} required className="w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-transparent px-3 py-2" />
                    </label>
                    <label className="space-y-1 text-xs">
                      <span>Livraison gratuite à partir de (DZD)</span>
                      <input type="number" min="0" step="0.01" value={zoneFreeThresholdDzd} onChange={(e) => setZoneFreeThresholdDzd(e.target.value)} placeholder="Désactivé" className="w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-transparent px-3 py-2" />
                    </label>
                    <label className="space-y-1 text-xs">
                      <span>Délai estimé</span>
                      <input value={zoneDelay} onChange={(e) => setZoneDelay(e.target.value)} maxLength={80} required className="w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-transparent px-3 py-2" />
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="flex items-center gap-2 text-xs">
                      <input type="checkbox" checked={zoneIsActive} onChange={(e) => setZoneIsActive(e.target.checked)} className="h-4 w-4 accent-[#082F56]" />
                      Zone active
                    </label>
                    <div className="flex gap-2">
                      {zoneId && (
                        <button type="button" onClick={() => { setZoneId(''); setZoneWilaya(''); setZoneCommune(''); setZoneFeeDzd('300'); setZoneFreeThresholdDzd(''); setZoneMinOrderDzd('0'); setZoneDelay('1–3 jours'); setZoneIsActive(true); setZoneFeedback(null); }} className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-3 py-2 text-xs">
                          Annuler modification
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={!onUpsertZone || zoneSaving}
                        onClick={async () => {
                          const fee = Number(zoneFeeDzd);
                          const minimum = Number(zoneMinOrderDzd);
                          const free = zoneFreeThresholdDzd.trim() ? Number(zoneFreeThresholdDzd) : null;
                          if (!zoneWilaya.trim() || !zoneDelay.trim() || !Number.isFinite(fee) || fee < 0 || !Number.isFinite(minimum) || minimum < 0 || (free !== null && (!Number.isFinite(free) || free < 0))) {
                            setZoneFeedback('Vérifiez les champs et les montants saisis.');
                            return;
                          }
                          setZoneSaving(true);
                          setZoneFeedback(null);
                          try {
                            await onUpsertZone?.({
                              zoneId: zoneId || undefined,
                              wilaya: zoneWilaya.trim(),
                              commune: zoneCommune.trim(),
                              feeMinor: Math.round(fee * 100),
                              freeThresholdMinor: free === null ? null : Math.round(free * 100),
                              minOrderMinor: Math.round(minimum * 100),
                              estimatedDelayLabel: zoneDelay.trim(),
                              isActive: zoneIsActive,
                            });
                            setZoneId('');
                            setZoneWilaya('');
                            setZoneCommune('');
                            setZoneFeeDzd('300');
                            setZoneFreeThresholdDzd('');
                            setZoneMinOrderDzd('0');
                            setZoneDelay('1–3 jours');
                            setZoneIsActive(true);
                            setZoneFeedback('Zone enregistrée sur le serveur.');
                          } catch (error) {
                            setZoneFeedback(error instanceof Error ? error.message : 'Enregistrement de la zone impossible.');
                          } finally {
                            setZoneSaving(false);
                          }
                        }}
                        className="rounded-lg bg-[#082F56] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                      >
                        {zoneSaving ? 'Enregistrement…' : zoneId ? 'Enregistrer les modifications' : 'Ajouter la zone'}
                      </button>
                    </div>
                  </div>
                  {zoneFeedback && <p role="status" className="text-xs text-[#5F6C64] dark:text-[#A9B5AE]">{zoneFeedback}</p>}
                  <ul className="divide-y divide-[#F0ECE2] dark:divide-[#222B26] text-xs">
                    {zones.filter((z) => z.storeId === activeStore.id).map((z) => (
                      <li key={z.id} className="py-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className={!z.isActive ? 'line-through opacity-60' : ''}>
                            <strong>{z.wilaya}</strong> ({z.commune}) · {z.estimatedDelayLabel}
                          </span>
                          <div className="font-mono-tabular text-[11px] text-[#5F6C64] dark:text-[#94A199]">
                            {formatMoneyDzd(z.feeMinor)}
                            {z.freeThresholdMinor !== null ? ` · gratuit ≥ ${formatMoneyDzd(z.freeThresholdMinor)}` : ''}
                            {z.minOrderMinor > 0 ? ` · min ${formatMoneyDzd(z.minOrderMinor)}` : ''}
                          </div>
                        </div>
                        <button type="button" onClick={() => { setZoneId(z.id); setZoneWilaya(z.wilaya); setZoneCommune(z.commune === 'Toutes communes' ? '' : z.commune); setZoneFeeDzd((z.feeMinor / 100).toFixed(2)); setZoneFreeThresholdDzd(z.freeThresholdMinor === null ? '' : (z.freeThresholdMinor / 100).toFixed(2)); setZoneMinOrderDzd((z.minOrderMinor / 100).toFixed(2)); setZoneDelay(z.estimatedDelayLabel); setZoneIsActive(z.isActive); setZoneFeedback(null); }} className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-3 py-1.5 text-xs">
                          Modifier
                        </button>
                      </li>
                    ))}
                    {zones.length === 0 && <li className="py-3 text-[#5F6C64] dark:text-[#94A199]">Aucune zone configurée.</li>}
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
                    <button type="submit" className="rounded-lg bg-[#082F56] px-3 py-2 font-semibold text-white">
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
                              className="rounded-lg bg-[#082F56] px-3 py-1.5 text-xs font-semibold text-white"
                            >
                              Approuver
                            </button>
                          )}
                          {ret.status === 'approved' && (
                            <button
                              type="button"
                              onClick={() => onProcessReturn(ret.id, 'inspected', 'resellable')}
                              className="rounded-lg bg-[#1D2420] dark:bg-[#082F56] px-3 py-1.5 text-xs font-semibold text-white"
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
                              className="rounded-lg bg-[#082F56] px-3 py-1.5 text-xs font-semibold text-white"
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
                  <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">TVA collectée (taux effectifs)</div>
                  <div className="mt-2 font-mono-tabular text-2xl font-bold">
                    {formatMoneyDzd(marginReport.vatMinor)}
                  </div>
                  <div className="mt-1 text-xs text-[#5F6C64] dark:text-[#94A199]">
                    Sur {marginReport.ticketCount} ticket(s)
                  </div>
                </div>
                <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5">
                  <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">Coût d’achat connu (COGS)</div>
                  <div className="mt-2 font-mono-tabular text-2xl font-bold">
                    {formatMoneyDzd(marginReport.cogsMinor)}
                  </div>
                  <div className="mt-1 text-xs text-[#5F6C64] dark:text-[#94A199]">Valorisation prix d’achat HT</div>
                </div>
                <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5">
                  <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">Marge brute réalisée</div>
                  <div className="mt-2 font-mono-tabular text-2xl font-bold text-[#082F56] dark:text-[#FFD29A]">
                    {marginReport.costDataComplete ? formatMoneyDzd(marginReport.grossMarginMinor) : 'Non calculable'}
                  </div>
                  <div className="mt-1 font-mono-tabular text-xs text-[#5F6C64] dark:text-[#94A199]">
                    {marginReport.costDataComplete
                      ? `Taux : ${marginReport.marginPercent}%`
                      : `Coût d’achat manquant pour ${marginReport.costMissingProducts} article(s) · marge exclue`}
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
                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] px-4 py-3 text-xs font-semibold hover:border-[#082F56]"
                  >
                    <Download className="h-4 w-4 text-[#082F56]" />
                    <span>Ventes POS ({sales.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportStockCsv}
                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] px-4 py-3 text-xs font-semibold hover:border-[#082F56]"
                  >
                    <Download className="h-4 w-4 text-[#082F56]" />
                    <span>Journal stock ({stockMovements.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportOrdersCsv}
                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] px-4 py-3 text-xs font-semibold hover:border-[#082F56]"
                  >
                    <Download className="h-4 w-4 text-[#082F56]" />
                    <span>Commandes COD ({orders.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportAuditCsv}
                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] px-4 py-3 text-xs font-semibold hover:border-[#082F56]"
                  >
                    <Download className="h-4 w-4 text-[#082F56]" />
                    <span>Journal d’audit ({auditLogs.length})</span>
                  </button>
                </div>
              </section>

              {/* Snapshot export is not a database backup or restore mechanism. */}
              <section className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h3 className="text-base font-semibold">Export JSON — instantané de l’interface</h3>
                  <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                    Export partiel des données actuellement chargées. Ce fichier ne remplace pas une sauvegarde PostgreSQL.
                    La restauration est désactivée tant qu’un import transactionnel serveur n’est pas disponible.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleExportJsonBackup}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#1D2420] dark:bg-[#082F56] px-4 py-2 text-xs font-semibold text-white"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Exporter JSON</span>
                </button>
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
                            className="inline-flex items-center gap-1 rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-2.5 py-1 text-xs hover:border-[#082F56]"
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
              {['owner', 'admin'].includes(actor.role) ? (
                <MembershipAdminPanel organizationId={actor.organizationId} onDataChanged={onDataChanged} />
              ) : null}
              <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold">Équipe, Rôles &amp; Limites opérationnelles</h2>
                    <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                      Contrôle RBAC strict par rôle, plafonds de remise/remboursement et affectation magasin.
                    </p>
                  </div>
                </div>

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
                          <td className="py-3 pr-4">{organizationRoleLabels[m.role] || m.role}</td>
                          <td className="py-3 pr-4 text-xs font-semibold">
                            {m.isActive ? 'Actif' : 'Suspendu'}
                          </td>
                          <td className="py-3 pr-4 font-mono-tabular text-xs">{m.authUserId}</td>
                          <td className="py-3 pr-4 text-right font-mono-tabular">{(m.maxDiscountBps / 100).toFixed(0)}%</td>
                          <td className="py-3 pr-4 text-right font-mono-tabular">{formatMoneyDzd(m.maxRefundMinor)}</td>
                          <td className="py-3 text-right">
                            {['owner','admin'].includes(actor.role)
                              && (actor.role === 'owner' || !['owner','admin'].includes(m.role)) && (
                              <button
                                type="button"
                                disabled={memberSaving}
                                onClick={() => {
                                  setEditingMemberId(m.id);
                                  setMemberDraft({
                                    role: m.role,
                                    isActive: m.isActive,
                                    maxDiscountPercent: String(m.maxDiscountBps / 100),
                                    maxRefundDzd: String(m.maxRefundMinor / 100),
                                    storeIds: m.storeIds.filter((storeId) => activeStoresList.some((store) => store.id === storeId)),
                                  });
                                }}
                                className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-3 py-2 text-xs font-medium disabled:opacity-50"
                              >
                                Gérer
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {editingMemberId && (() => {
                const editingMember = activeMembersList.find((member) => member.id === editingMemberId);
                if (!editingMember) return null;
                const isSelf = editingMember.authUserId === actor.authUserId;
                const needsStoreScope = memberDraft.isActive && !['owner','admin'].includes(memberDraft.role);
                return (
                  <form
                    onSubmit={async (event) => {
                      event.preventDefault();
                      if (memberSaving) return;
                      const discountPercent = Number(memberDraft.maxDiscountPercent);
                      const refundDzd = Number(memberDraft.maxRefundDzd);
                      if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 100
                          || !Number.isFinite(refundDzd) || refundDzd < 0 || refundDzd > 90000000000000) {
                        setFeedback('Les plafonds de remise ou de remboursement sont invalides.');
                        return;
                      }
                      if (needsStoreScope && memberDraft.storeIds.length === 0) {
                        setFeedback('Attribuez au moins un magasin à ce rôle opérationnel.');
                        return;
                      }
                      setMemberSaving(true);
                      try {
                        await onUpdateOrganizationMember({
                          memberId: editingMember.id,
                          role: memberDraft.role,
                          isActive: memberDraft.isActive,
                          maxDiscountBps: Math.round(discountPercent * 100),
                          maxRefundMinor: Math.round(refundDzd * 100),
                          storeIds: memberDraft.storeIds,
                          expectedUpdatedAt: editingMember.updatedAt,
                        });
                        setEditingMemberId(null);
                        setFeedback('Rôle, statut, plafonds et magasins du membre enregistrés.');
                      } catch (err) {
                        setFeedback(err instanceof Error ? err.message : 'Modification du membre impossible.');
                      } finally {
                        setMemberSaving(false);
                      }
                    }}
                    className="mt-4 rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5 space-y-4"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <h3 className="font-semibold">Gérer {editingMember.displayName || editingMember.email}</h3>
                        <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">{editingMember.email}</p>
                      </div>
                      <button type="button" onClick={() => setEditingMemberId(null)} disabled={memberSaving} aria-label="Fermer">
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="text-xs font-medium">Rôle
                        <select value={memberDraft.role} disabled={isSelf || memberSaving} onChange={(event) => setMemberDraft((current) => ({ ...current, role: event.target.value as OrganizationMember['role'] }))} className="mt-1 min-h-[40px] w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#121714] px-3 py-2">
                          {actor.role === 'owner' && <option value="owner">Responsable de l’organisation</option>}
                          {actor.role === 'owner' && <option value="admin">Administrateur</option>}
                          <option value="manager">Manager</option>
                          <option value="cashier">Caissier</option>
                          <option value="courier">Livreur</option>
                        </select>
                      </label>
                      <label className="text-xs font-medium">Statut
                        <select value={memberDraft.isActive ? 'active' : 'suspended'} disabled={isSelf || memberSaving} onChange={(event) => setMemberDraft((current) => ({ ...current, isActive: event.target.value === 'active' }))} className="mt-1 min-h-[40px] w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#121714] px-3 py-2">
                          <option value="active">Actif</option>
                          <option value="suspended">Suspendu</option>
                        </select>
                      </label>
                      <label className="text-xs font-medium">Plafond remise (%)
                        <input type="number" min="0" max="100" step="1" value={memberDraft.maxDiscountPercent} onChange={(event) => setMemberDraft((current) => ({ ...current, maxDiscountPercent: event.target.value }))} className="mt-1 min-h-[40px] w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#121714] px-3 py-2 font-mono-tabular" />
                      </label>
                      <label className="text-xs font-medium">Plafond remboursement (DZD)
                        <input type="number" min="0" max="90000000000000" step="0.01" value={memberDraft.maxRefundDzd} onChange={(event) => setMemberDraft((current) => ({ ...current, maxRefundDzd: event.target.value }))} className="mt-1 min-h-[40px] w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#121714] px-3 py-2 font-mono-tabular" />
                      </label>
                    </div>
                    {needsStoreScope ? (
                      <div className="space-y-2">
                        <div className="text-xs font-semibold">Magasins autorisés</div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {activeStoresList.map((store) => (
                            <label key={store.id} className="flex items-center gap-2 rounded-lg border border-[#E2DDD0] dark:border-[#26302B] px-3 py-2 text-xs">
                              <input
                                type="checkbox"
                                checked={memberDraft.storeIds.includes(store.id)}
                                disabled={memberSaving}
                                onChange={(event) => setMemberDraft((current) => ({
                                  ...current,
                                  storeIds: event.target.checked
                                    ? [...current.storeIds, store.id]
                                    : current.storeIds.filter((id) => id !== store.id),
                                }))}
                              />
                              {store.name}
                            </label>
                          ))}
                        </div>
                        {activeStoresList.length === 0 && <p className="text-xs text-red-600">Aucun magasin actif disponible pour cette affectation.</p>}
                      </div>
                    ) : (
                      <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">Les rôles Responsable de l’organisation et Administrateur disposent de l’accès à tous les magasins.</p>
                    )}
                    {isSelf && <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">Votre propre rôle et votre statut ne peuvent pas être modifiés depuis cette session.</p>}
                    <div className="flex flex-wrap gap-2">
                      <button type="submit" disabled={memberSaving} className="rounded-lg bg-[#082F56] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">{memberSaving ? 'Enregistrement…' : 'Enregistrer les droits'}</button>
                      <button type="button" disabled={memberSaving} onClick={() => setEditingMemberId(null)} className="rounded-lg border border-[#D7D1C3] px-4 py-2 text-xs">Annuler</button>
                    </div>
                  </form>
                );
              })()}

              <section className="mt-5 rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5 space-y-4">
                <div>
                  <h3 className="font-semibold">Inviter un membre</h3>
                  <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">Le lien est lié à l’adresse email, expire après 7 jours et ne peut être utilisé qu’une seule fois.</p>
                </div>
                <form
                  onSubmit={async (event) => {
                    event.preventDefault();
                    if (invitationSaving) return;
                    const discountPercent = Number(inviteDiscountPercent);
                    const refundDzd = Number(inviteRefundDzd);
                    const needsScope = !['owner','admin'].includes(inviteRole);
                    if (!inviteEmail.includes('@') || !Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 100
                        || !Number.isFinite(refundDzd) || refundDzd < 0 || refundDzd > 90000000000000
                        || (needsScope && inviteStoreIds.length === 0)) {
                      setFeedback('Vérifiez l’email, les plafonds et les magasins autorisés.');
                      return;
                    }
                    setInvitationSaving(true);
                    setInvitationResult(null);
                    try {
                      const result = await onInviteOrganizationMember({
                        email: inviteEmail,
                        role: inviteRole,
                        storeIds: inviteStoreIds,
                        maxDiscountBps: Math.round(discountPercent * 100),
                        maxRefundMinor: Math.round(refundDzd * 100),
                      });
                      setInvitationResult(result);
                      setFeedback(result.deliveryStatus === 'email_sent'
                        ? 'Invitation créée et email transmis au service de messagerie.'
                        : 'Invitation créée, mais l’email automatique n’a pas abouti. Copiez le lien et envoyez-le manuellement.');
                      setInviteEmail('');
                    } catch (err) {
                      setFeedback(err instanceof Error ? err.message : 'Création de l’invitation impossible.');
                    } finally {
                      setInvitationSaving(false);
                    }
                  }}
                  className="grid grid-cols-1 sm:grid-cols-2 gap-3"
                >
                  <label className="text-xs font-medium">Adresse email
                    <input type="email" required value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder="membre@exemple.com" className="mt-1 min-h-[40px] w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#121714] px-3 py-2" />
                  </label>
                  <label className="text-xs font-medium">Rôle
                    <select value={inviteRole} onChange={(event) => { setInviteRole(event.target.value as OrganizationMember['role']); setInviteStoreIds([]); }} className="mt-1 min-h-[40px] w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#121714] px-3 py-2">
                      {actor.role === 'owner' && <option value="owner">Owner</option>}
                      {actor.role === 'owner' && <option value="admin">Admin</option>}
                      <option value="manager">Manager</option>
                      <option value="cashier">Caissier</option>
                      <option value="courier">Livreur</option>
                    </select>
                  </label>
                  <label className="text-xs font-medium">Plafond remise (%)
                    <input type="number" min="0" max="100" step="1" value={inviteDiscountPercent} onChange={(event) => setInviteDiscountPercent(event.target.value)} className="mt-1 min-h-[40px] w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#121714] px-3 py-2 font-mono-tabular" />
                  </label>
                  <label className="text-xs font-medium">Plafond remboursement (DZD)
                    <input type="number" min="0" max="90000000000000" step="0.01" value={inviteRefundDzd} onChange={(event) => setInviteRefundDzd(event.target.value)} className="mt-1 min-h-[40px] w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#121714] px-3 py-2 font-mono-tabular" />
                  </label>
                  {!['owner','admin'].includes(inviteRole) && (
                    <div className="sm:col-span-2 space-y-2">
                      <div className="text-xs font-semibold">Magasins autorisés</div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {activeStoresList.map((store) => (
                          <label key={store.id} className="flex items-center gap-2 rounded-lg border border-[#E2DDD0] dark:border-[#26302B] px-3 py-2 text-xs">
                            <input type="checkbox" checked={inviteStoreIds.includes(store.id)} disabled={invitationSaving} onChange={(event) => setInviteStoreIds((previous) => event.target.checked ? [...previous, store.id] : previous.filter((id) => id !== store.id))} />
                            {store.name}
                          </label>
                        ))}
                      </div>
                      {activeStoresList.length === 0 && <p className="text-xs text-red-600">Aucun magasin actif disponible pour cette invitation.</p>}
                    </div>
                  )}
                  <div className="sm:col-span-2">
                    <button type="submit" disabled={invitationSaving || !inviteEmail.trim() || (!['owner','admin'].includes(inviteRole) && inviteStoreIds.length===0)} className="rounded-lg bg-[#082F56] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">
                      {invitationSaving ? 'Création…' : 'Créer et envoyer l’invitation'}
                    </button>
                  </div>
                </form>
                {invitationResult && (
                  <div className="rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] p-3 space-y-2">
                    <div className="text-xs font-semibold">
                      {invitationResult.deliveryStatus === 'email_sent' ? 'Email envoyé' : 'Lien à transmettre manuellement'}
                    </div>
                    <p className="text-[11px] text-[#5F6C64] dark:text-[#94A199]">
                      Expire le {new Date(invitationResult.expiresAt).toLocaleString('fr-FR')}.
                    </p>
                    <div className="break-all rounded-lg bg-white dark:bg-[#0E1310] p-2 text-[11px] font-mono">
                      {invitationResult.authActionLink || invitationResult.inviteUrl}
                    </div>
                    <button type="button" onClick={() => {
                      const link = invitationResult.authActionLink || invitationResult.inviteUrl;
                      void navigator.clipboard?.writeText(link).then(() => setFeedback('Lien d’invitation copié.')).catch(() => setFeedback('Copie impossible sur cet appareil.'));
                    }} className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-3 py-2 text-xs font-medium">
                      Copier le lien
                    </button>
                  </div>
                )}
                <div className="space-y-2">
                  <div className="text-xs font-semibold">Invitations récentes</div>
                  {organizationInvitations.length === 0 ? (
                    <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">Aucune invitation enregistrée.</p>
                  ) : organizationInvitations.map((invitation) => (
                    <div key={invitation.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-[#E2DDD0] dark:border-[#26302B] p-3">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold break-all">{invitation.email}</div>
                        <div className="text-[10px] text-[#5F6C64] dark:text-[#94A199]">
                          {invitation.role} · {invitation.status} · expire {new Date(invitation.expiresAt).toLocaleDateString('fr-FR')}
                        </div>
                      </div>
                      {invitation.status === 'pending' && (
                        <button type="button" disabled={invitationSaving} onClick={async () => {
                          setInvitationSaving(true);
                          try {
                            await onRevokeOrganizationInvitation(invitation.id);
                            setFeedback('Invitation révoquée.');
                          } catch (err) {
                            setFeedback(err instanceof Error ? err.message : 'Révocation impossible.');
                          } finally {
                            setInvitationSaving(false);
                          }
                        }} className="rounded-lg border border-red-300 dark:border-red-900 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-300 disabled:opacity-50">
                          Révoquer
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </section>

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
                  <h2 className="text-lg font-semibold">État de synchronisation</h2>
                  <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                    La synchronisation distante n’est pas encore activée. Aucun événement n’est acquitté sans confirmation du serveur.
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/30 px-4 py-2 text-xs font-semibold text-amber-700 dark:text-amber-300">
                  <RefreshCw className="h-3.5 w-3.5" />
                  Synchronisation non disponible
                </span>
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
            <div className="space-y-6">
              <StorefrontPublicationPanel organizationId={activeStore.organizationId} role={actor.role} />
              <ShopSettingsPanel
                actor={actor}
                shopConfig={shopConfig}
                onSaveShopConfig={onSaveShopConfig}
                onResetShopConfig={onResetShopConfig}
              />
            </div>
          )}

          {tab === 'integrations' && <IntegrationsAdminPanel t={t} actor={actor} />}
          {tab === 'tax' && <TaxSettingsPanel organizationId={activeStore.organizationId} role={actor.role} />}
          {tab === 'inventory' && <StockCountPanel organizationId={activeStore.organizationId} role={actor.role} products={products} />}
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
                  className="accent-[#082F56]"
                />
                Photo fidèle au produit vendu
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={prodAllowOffline}
                  onChange={(e) => setProdAllowOffline(e.target.checked)}
                  className="accent-[#082F56]"
                />
                Autoriser vente POS hors ligne
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={prodIsPublic}
                  onChange={(e) => setProdIsPublic(e.target.checked)}
                  className="accent-[#082F56]"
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
              <button type="submit" disabled={productSaving} className="rounded-xl bg-[#082F56] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">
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

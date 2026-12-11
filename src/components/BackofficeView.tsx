import { useMemo, useState } from 'react';
import {
  Boxes,
  Cloud,
  LayoutDashboard,
  Lock,
  RefreshCw,
  RotateCcw,
  Shield,
  Truck,
} from 'lucide-react';
import { computeStockBalance, formatMoneyDzd, hasPermission } from '../domain/rules';
import { DEMO_MEMBERS, DEMO_QUOTAS } from '../domain/seed';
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
  ReturnRecord,
  ReturnStatus,
  Sale,
  StockMovement,
  Store,
  WebOrder,
} from '../domain/types';
import { IntegrationsAdminPanel } from './IntegrationsAdminPanel';

type BackofficeTab =
  | 'dashboard'
  | 'catalog'
  | 'orders'
  | 'returns'
  | 'team'
  | 'sync'
  | 'integrations';

interface BackofficeViewProps {
  t: Translations;
  actor: OrganizationMember;
  activeStore: Store;
  products: Product[];
  stockMovements: StockMovement[];
  sales: Sale[];
  orders: WebOrder[];
  zones: DeliveryZone[];
  returns: ReturnRecord[];
  collections: CodCollection[];
  reconciliations: CourierReconciliation[];
  outbox: OutboxEvent[];
  auditLogs: AuditLogEntry[];
  isOnline: boolean;
  onAddStockMovement: (productId: string, delta: number, reason: 'purchase_receipt' | 'adjustment') => void;
  onOrderTransition: (orderId: string, nextStatus: OrderStatus, note?: string) => void;
  onAssignCourier: (orderId: string, courierUid: string) => void;
  onReconcileCourier: (courierUid: string, handedOverMinor: number, justification?: string) => void;
  onProcessReturn: (returnId: string, nextStatus: ReturnStatus, condition?: InspectionCondition) => void;
  onFlushOutbox: () => void;
}

export function BackofficeView({
  t,
  actor,
  activeStore,
  products,
  stockMovements,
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
  onOrderTransition,
  onAssignCourier,
  onReconcileCourier,
  onProcessReturn,
  onFlushOutbox,
}: BackofficeViewProps) {
  const [tab, setTab] = useState<BackofficeTab>('dashboard');
  const [stockProdId, setStockProdId] = useState(products[0]?.id || '');
  const [stockQty, setStockQty] = useState('10');
  const [handedOverDzd, setHandedOverDzd] = useState('');
  const [recJustification, setRecJustification] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const couriers = useMemo(() => DEMO_MEMBERS.filter((m) => m.role === 'courier'), []);

  const totalPosRevenueMinor = useMemo(
    () => sales.reduce((sum, s) => sum + s.totalMinor, 0),
    [sales],
  );
  const pendingCodMinor = useMemo(
    () =>
      orders
        .filter((o) => o.paymentStatus === 'pending_collection' && o.orderStatus !== 'cancelled')
        .reduce((sum, o) => sum + o.totalMinor, 0),
    [orders],
  );
  const lowStockCount = useMemo(
    () =>
      products.filter(
        (p) => computeStockBalance(stockMovements, activeStore.warehouseId, p.id) <= 5,
      ).length,
    [products, stockMovements, activeStore.warehouseId],
  );
  const pendingOutboxCount = outbox.filter((e) => e.status === 'pending' || e.status === 'conflict').length;

  const navItems: { id: BackofficeTab; label: string; icon: typeof LayoutDashboard; allowed: boolean }[] = [
    { id: 'dashboard', label: 'Tableau de bord', icon: LayoutDashboard, allowed: true },
    { id: 'catalog', label: 'Catalogue & Stock', icon: Boxes, allowed: hasPermission(actor, 'products.manage') },
    { id: 'orders', label: 'Commandes & COD', icon: Truck, allowed: hasPermission(actor, 'orders.view') },
    { id: 'returns', label: 'Ventes & Retours', icon: RotateCcw, allowed: hasPermission(actor, 'sales.view_all') },
    { id: 'team', label: 'Équipe & Quotas', icon: Shield, allowed: actor.role === 'owner' || actor.role === 'admin' },
    { id: 'sync', label: `Sync & Outbox (${pendingOutboxCount})`, icon: RefreshCw, allowed: true },
    {
      id: 'integrations',
      label: 'Firebase & Supabase',
      icon: Cloud,
      allowed: hasPermission(actor, 'integrations.manage'),
    },
  ];

  const pendingCourierCollections = useMemo(() => {
    return collections.filter((c) => !c.reconciled);
  }, [collections]);

  const expectedCourierMinor = pendingCourierCollections.reduce((s, c) => s + c.amountMinor, 0);

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Sidebar Navigation */}
        <aside className="lg:col-span-3 xl:col-span-2 space-y-1">
          <div className="px-3 pb-2 text-xs font-medium text-[#5F6C64] dark:text-[#94A199]">
            {activeStore.name}
          </div>
          <nav aria-label="Navigation back-office" className="flex lg:flex-col gap-1 overflow-x-auto pb-2 lg:pb-0">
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
                      setTab(item.id);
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
        <main className="lg:col-span-9 xl:col-span-10 space-y-6">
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
                      <div>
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
                <h2 className="text-lg font-semibold">Mouvement de stock (Journal traçable)</h2>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    try {
                      onAddStockMovement(stockProdId, Number(stockQty), 'purchase_receipt');
                      setFeedback('Réception marchandise enregistrée dans le journal de stock.');
                    } catch (err) {
                      setFeedback(err instanceof Error ? err.message : 'Erreur stock.');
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
                    className="rounded-xl bg-[#2F684E] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#25543E]"
                  >
                    Enregistrer réception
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
                      <th className="py-2 pr-4 text-right">Prix TTC</th>
                      <th className="py-2 text-right">Stock {activeStore.warehouseId}</th>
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
                          <td className="py-3 pr-4 text-right font-mono-tabular">{formatMoneyDzd(p.unitPriceMinor)}</td>
                          <td className={`py-3 text-right font-mono-tabular font-semibold ${bal <= 5 ? 'text-amber-700 dark:text-amber-400' : ''}`}>
                            {bal}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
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
                        <div className="flex items-center gap-2">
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
                                <option key={c.firebaseUid} value={c.firebaseUid}>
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
                  <h3 className="text-base font-semibold">Rapprochement caisse livreur (COD)</h3>
                  <div className="text-sm">
                    Total encaissé non rapproché :{' '}
                    <strong className="font-mono-tabular">{formatMoneyDzd(expectedCourierMinor)}</strong>
                  </div>
                  {pendingCourierCollections.length > 0 && hasPermission(actor, 'cod.reconcile') ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        try {
                          onReconcileCourier(
                            couriers[0].firebaseUid,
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
                      Aucun encaissement livreur en attente de rapprochement ({reconciliations.length} effectué(s)).
                    </p>
                  )}
                </div>

                <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-3">
                  <h3 className="text-base font-semibold">Zones &amp; tarifs de livraison</h3>
                  <ul className="divide-y divide-[#F0ECE2] dark:divide-[#222B26] text-xs">
                    {zones
                      .filter((z) => z.storeId === activeStore.id)
                      .map((z) => (
                        <li key={z.id} className="py-2.5 flex justify-between">
                          <span>
                            <strong>{z.wilaya}</strong> ({z.commune}) · {z.estimatedDelayLabel}
                          </span>
                          <span className="font-mono-tabular">
                            {formatMoneyDzd(z.feeMinor)}
                            {z.freeThresholdMinor ? ` (gratuit ≥ ${formatMoneyDzd(z.freeThresholdMinor)})` : ''}
                          </span>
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
                <div className="flex items-center gap-2 text-xs text-[#5F6C64] dark:text-[#94A199]">
                  <Lock className="h-4 w-4" />
                  <span>{t.immutableNotice}</span>
                </div>
                <h2 className="text-lg font-semibold">Dossiers de retour &amp; remboursements compensatoires</h2>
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

          {tab === 'team' && (
            <div className="space-y-6">
              <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4">
                <h2 className="text-lg font-semibold">Équipe, Rôles &amp; Limites opérationnelles</h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-[#E2DDD0] dark:border-[#26302B] text-xs text-[#5F6C64] dark:text-[#94A199]">
                        <th className="py-2 pr-4">Membre</th>
                        <th className="py-2 pr-4">Rôle</th>
                        <th className="py-2 pr-4">Firebase UID (text)</th>
                        <th className="py-2 pr-4 text-right">Plafond remise</th>
                        <th className="py-2 text-right">Plafond remboursement</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F0ECE2] dark:divide-[#222B26]">
                      {DEMO_MEMBERS.map((m) => (
                        <tr key={m.id}>
                          <td className="py-3 pr-4 font-medium">{m.displayName}</td>
                          <td className="py-3 pr-4 capitalize">{m.role}</td>
                          <td className="py-3 pr-4 font-mono-tabular text-xs">{m.firebaseUid}</td>
                          <td className="py-3 pr-4 text-right font-mono-tabular">{(m.maxDiscountBps / 100).toFixed(0)}%</td>
                          <td className="py-3 text-right font-mono-tabular">{formatMoneyDzd(m.maxRefundMinor)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                {[
                  { label: 'Magasins', used: 2, max: DEMO_QUOTAS.maxStores },
                  { label: 'Membres actifs', used: DEMO_MEMBERS.length, max: DEMO_QUOTAS.maxMembers },
                  { label: 'Produits', used: products.length, max: DEMO_QUOTAS.maxProducts },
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

          {tab === 'integrations' && <IntegrationsAdminPanel t={t} actor={actor} />}
        </main>
      </div>
    </div>
  );
}

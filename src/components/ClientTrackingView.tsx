import { useMemo, useState } from 'react';
import { MapPin, PackageCheck, Plus, RotateCcw, Search, ShieldCheck, Trash2 } from 'lucide-react';
import { formatMoneyDzd } from '../domain/rules';
import type { Translations } from '../domain/i18n';
import type { CustomerAddress, CustomerProfile, DeliveryZone, ReturnRecord, Store, WebOrder } from '../domain/types';

interface ClientTrackingViewProps {
  t: Translations;
  orders: WebOrder[];
  returns: ReturnRecord[];
  customer: CustomerProfile;
  stores: Store[];
  zones?: DeliveryZone[];
  initialToken: string;
  canViewCustomerAccount: boolean;
  onAddAddress?: (payload: Omit<CustomerAddress, 'id'>) => void;
  onRemoveAddress?: (addressId: string) => void;
  onRequestReturn: (payload: {
    orderId: string;
    productId: string;
    quantity: number;
    reason: string;
  }) => void;
}

const ORDER_LABELS: Record<string, string> = {
  draft: 'Brouillon',
  placed: 'Confirmée',
  accepted: 'Acceptée',
  preparing: 'En préparation',
  ready_for_dispatch: 'Prête pour expédition',
  completed: 'Terminée',
  cancelled: 'Annulée',
  rejected: 'Refusée',
};

const DELIVERY_LABELS: Record<string, string> = {
  not_scheduled: 'Non planifiée',
  scheduled: 'Planifiée',
  assigned: 'Livreur affecté',
  picked_up: 'Colis pris en charge',
  in_transit: 'En transit',
  out_for_delivery: 'En tournée de livraison',
  delivered: 'Livrée',
  delivery_failed: 'Tentative échouée',
  returned_to_store: 'Retournée magasin',
  return_in_progress: 'Retour en cours',
};

const PAYMENT_LABELS: Record<string, string> = {
  pending_collection: 'À encaisser à la livraison',
  partially_collected: 'Encaissement partiel',
  collected: 'Espèces encaissées',
  collection_failed: 'Encaissement impossible',
  refunded: 'Remboursée',
  cancelled: 'Annulée',
};

export function ClientTrackingView({
  t,
  orders,
  returns,
  customer,
  stores,
  zones,
  initialToken,
  canViewCustomerAccount,
  onAddAddress,
  onRemoveAddress,
  onRequestReturn,
}: ClientTrackingViewProps) {
  const [tokenInput, setTokenInput] = useState(initialToken || orders[0]?.trackingToken || '');
  const [returnTarget, setReturnTarget] = useState<{ order: WebOrder; productId: string; maxQty: number } | null>(null);
  const [returnQty, setReturnQty] = useState(1);
  const [returnReason, setReturnReason] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [addrOpen, setAddrOpen] = useState(false);
  const [addrLabel, setAddrLabel] = useState('');
  const [addrWilaya, setAddrWilaya] = useState(zones?.[0]?.wilaya || 'Alger');
  const [addrCommune, setAddrCommune] = useState('');
  const [addrLine, setAddrLine] = useState('');
  const [addrLandmark, setAddrLandmark] = useState('');

  const trackedOrder = useMemo(
    () => orders.find((o) => o.trackingToken === tokenInput.trim()),
    [orders, tokenInput],
  );

  const customerOrders = useMemo(
    () => (canViewCustomerAccount ? orders.filter((o) => o.customerUid === customer.authUserId) : []),
    [orders, customer.authUserId, canViewCustomerAccount],
  );

  const storeForOrder = trackedOrder ? stores.find((s) => s.id === trackedOrder.storeId) : undefined;

  function submitReturn(e: React.FormEvent) {
    e.preventDefault();
    if (!returnTarget) return;
    setFeedback(null);
    try {
      onRequestReturn({
        orderId: returnTarget.order.id,
        productId: returnTarget.productId,
        quantity: returnQty,
        reason: returnReason,
      });
      setReturnTarget(null);
      setReturnReason('');
      setFeedback({ type: 'ok', msg: 'Demande de retour enregistrée pour vérification magasin.' });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Erreur demande de retour.' });
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-3.5 py-6 sm:px-6 sm:py-8 lg:px-8 space-y-8 sm:space-y-10">
      {/* Token Tracking Lookup */}
      <section className="rounded-2xl border border-[#E2DDD0] dark:border-[#26302B] bg-white dark:bg-[#161C19] p-4 sm:p-6 lg:p-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 className="font-display text-2xl sm:text-3xl font-semibold">{t.trackOrderTitle}</h1>
            <p className="text-sm text-[#5F6C64] dark:text-[#94A199]">
              Saisissez votre jeton privé de suivi. Un numéro de commande seul ne donne jamais accès aux données client.
            </p>
          </div>
          <div className="flex items-center gap-2 w-full md:w-96">
            <label htmlFor="tracking-token-input" className="sr-only">
              Jeton de suivi
            </label>
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7870]" />
              <input
                id="tracking-token-input"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder="trk_..."
                className="min-h-[42px] w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] py-2.5 pl-9 pr-3 font-mono-tabular text-xs"
              />
            </div>
          </div>
        </div>

        {/* Quick demo tokens selector for immediate verification */}
        {orders.length > 0 && (
          <div className="flex flex-nowrap items-center gap-2 overflow-x-auto no-scrollbar pb-1 text-xs text-[#5F6C64] dark:text-[#94A199]">
            <span className="whitespace-nowrap shrink-0">Commandes récentes :</span>
            {orders.slice(0, 4).map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => setTokenInput(o.trackingToken)}
                className={`min-h-[36px] rounded-lg border px-2.5 py-1 font-mono-tabular transition-colors whitespace-nowrap shrink-0 ${
                  tokenInput === o.trackingToken
                    ? 'border-[#2F684E] bg-[#2F684E]/10 text-[#2F684E] dark:text-[#7EC49E]'
                    : 'border-[#E2DDD0] dark:border-[#26302B] hover:border-[#2F684E]'
                }`}
              >
                {o.orderNumber}
              </button>
            ))}
          </div>
        )}

        {trackedOrder ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-2 border-t border-[#E2DDD0] dark:border-[#26302B]">
            <div className="lg:col-span-7 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-mono-tabular text-lg font-semibold">{trackedOrder.orderNumber}</div>
                  <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                    {trackedOrder.fulfillmentMode === 'home_delivery'
                      ? `${trackedOrder.wilaya}, ${trackedOrder.commune} · ${trackedOrder.addressLine}`
                      : 'Retrait en magasin'}
                  </div>
                </div>
                <div className="text-right space-y-0.5">
                  <div className="font-mono-tabular text-lg font-semibold">
                    {formatMoneyDzd(trackedOrder.totalMinor)}
                  </div>
                  <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                    Sous-total : {formatMoneyDzd(trackedOrder.subtotalMinor)} · Livraison : {formatMoneyDzd(trackedOrder.deliveryFeeMinor)}
                  </div>
                  {(trackedOrder.requiresInvoice || (trackedOrder.taxMinor ?? 0) > 0) && (
                    <div className="text-xs font-medium text-[#082F56] dark:text-[#93C5FD]">
                      Facture · TVA : {formatMoneyDzd(trackedOrder.taxMinor ?? 0)}
                    </div>
                  )}
                </div>
              </div>

              {/* 3 Distinct Status Dimensions */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl border border-[#E2DDD0] dark:border-[#26302B] p-3.5">
                  <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">Commande</div>
                  <div className="mt-1 text-sm font-semibold">
                    {ORDER_LABELS[trackedOrder.orderStatus] || trackedOrder.orderStatus}
                  </div>
                </div>
                <div className="rounded-xl border border-[#E2DDD0] dark:border-[#26302B] p-3.5">
                  <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">Livraison</div>
                  <div className="mt-1 text-sm font-semibold">
                    {DELIVERY_LABELS[trackedOrder.deliveryStatus] || trackedOrder.deliveryStatus}
                  </div>
                </div>
                <div className="rounded-xl border border-[#E2DDD0] dark:border-[#26302B] p-3.5">
                  <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">Paiement COD</div>
                  <div className="mt-1 text-sm font-semibold">
                    {PAYMENT_LABELS[trackedOrder.paymentStatus] || trackedOrder.paymentStatus}
                  </div>
                </div>
              </div>

              {/* Items */}
              <div className="rounded-xl border border-[#E2DDD0] dark:border-[#26302B] divide-y divide-[#E2DDD0] dark:divide-[#26302B]">
                {trackedOrder.lines.map((line) => (
                  <div key={line.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                    <div>
                      <div className="font-medium">{line.snapshotName}</div>
                      <div className="font-mono-tabular text-xs text-[#5F6C64] dark:text-[#94A199]">
                        {line.snapshotSku} · PU : {formatMoneyDzd(line.unitPriceMinor)} × {line.quantity}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono-tabular font-medium">
                        {formatMoneyDzd(line.lineTotalMinor)}
                      </span>
                      {trackedOrder.paymentStatus === 'collected' && (
                        <button
                          type="button"
                          onClick={() => {
                            setReturnTarget({ order: trackedOrder, productId: line.productId, maxQty: line.quantity });
                            setReturnQty(1);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-2.5 py-1 text-xs hover:border-[#2F684E]"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Retour
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-5 space-y-4">
              <div className="rounded-xl bg-[#F3EFE5] dark:bg-[#1B221E] p-4 space-y-2 text-xs">
                <div className="flex items-center gap-2 font-semibold text-sm">
                  <ShieldCheck className="h-4 w-4 text-[#2F684E] dark:text-[#7EC49E]" />
                  <span>Journal chronologique</span>
                </div>
                <ol className="space-y-2 pt-2">
                  {trackedOrder.timeline.map((entry) => (
                    <li key={entry.id} className="flex justify-between gap-2 border-b border-[#E2DDD0] dark:border-[#26302B] pb-2 last:border-0">
                      <div>
                        <div className="font-medium">{entry.note || `${entry.dimension}: ${entry.toState}`}</div>
                        <div className="text-[#5F6C64] dark:text-[#94A199]">{entry.actorName}</div>
                      </div>
                      <span className="font-mono-tabular text-[#5F6C64] dark:text-[#94A199] shrink-0">
                        {new Date(entry.timestamp).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>

              {storeForOrder && (
                <div className="rounded-xl border border-[#E2DDD0] dark:border-[#26302B] p-4 text-xs space-y-1">
                  <div className="font-semibold text-sm">{storeForOrder.name}</div>
                  <div>Téléphone vendeur : {storeForOrder.phone}</div>
                  <div>Code OTP remise colis : <span className="font-mono-tabular font-semibold">{trackedOrder.deliveryOtp}</span></div>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="rounded-xl bg-[#F3EFE5] dark:bg-[#1B221E] p-6 text-sm text-[#5F6C64] dark:text-[#94A199]">
            Aucune commande trouvée pour ce jeton de suivi.
          </div>
        )}
      </section>

      {feedback && (
        <div
          role="status"
          className={`rounded-xl border p-4 text-sm ${
            feedback.type === 'ok'
              ? 'border-[#2F684E]/40 bg-[#2F684E]/10 text-[#25543E] dark:text-[#7EC49E]'
              : 'border-red-300 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
          }`}
        >
          {feedback.msg}
        </div>
      )}

      {/* Customer Account Section */}
      {canViewCustomerAccount && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-4 rounded-2xl border border-[#E2DDD0] dark:border-[#26302B] bg-white dark:bg-[#161C19] p-6 space-y-4">
            <h2 className="font-display text-xl font-semibold">Espace client · {customer.displayName}</h2>
            <div className="text-sm text-[#5F6C64] dark:text-[#94A199] space-y-1">
              <div>{customer.email}</div>
              <div className="font-mono-tabular">{customer.phone}</div>
            </div>
            <div className="space-y-2.5 pt-2 border-t border-[#E2DDD0] dark:border-[#26302B]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#5F6C64] dark:text-[#94A199]">Adresses enregistrées</span>
                {onAddAddress && (
                  <button
                    type="button"
                    onClick={() => setAddrOpen(!addrOpen)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-2 py-1 text-[11px] font-medium hover:border-[#2F684E]"
                  >
                    <Plus className="h-3 w-3" />
                    <span>{addrOpen ? 'Fermer' : 'Ajouter'}</span>
                  </button>
                )}
              </div>

              {addrOpen && onAddAddress && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    try {
                      onAddAddress({
                        label: addrLabel,
                        wilaya: addrWilaya,
                        commune: addrCommune,
                        addressLine: addrLine,
                        landmark: addrLandmark,
                      });
                      setAddrLabel('');
                      setAddrCommune('');
                      setAddrLine('');
                      setAddrLandmark('');
                      setAddrOpen(false);
                      setFeedback({ type: 'ok', msg: 'Adresse ajoutée à votre carnet client.' });
                    } catch (err) {
                      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Erreur adresse.' });
                    }
                  }}
                  className="space-y-2 rounded-xl bg-[#F9F7F2] dark:bg-[#121714] p-3 border border-[#E2DDD0] dark:border-[#26302B] text-xs"
                >
                  <input
                    required
                    placeholder="Libellé (ex: Chantier Hydra) *"
                    value={addrLabel}
                    onChange={(e) => setAddrLabel(e.target.value)}
                    className="w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-2.5 py-1.5"
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      required
                      placeholder="Wilaya *"
                      value={addrWilaya}
                      onChange={(e) => setAddrWilaya(e.target.value)}
                      className="min-h-[38px] rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-2.5 py-1.5"
                    />
                    <input
                      required
                      placeholder="Commune *"
                      value={addrCommune}
                      onChange={(e) => setAddrCommune(e.target.value)}
                      className="min-h-[38px] rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-2.5 py-1.5"
                    />
                  </div>
                  <input
                    required
                    placeholder="Adresse complète *"
                    value={addrLine}
                    onChange={(e) => setAddrLine(e.target.value)}
                    className="min-h-[38px] w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-2.5 py-1.5"
                  />
                  <input
                    placeholder="Repère (optionnel)"
                    value={addrLandmark}
                    onChange={(e) => setAddrLandmark(e.target.value)}
                    className="min-h-[38px] w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-2.5 py-1.5"
                  />
                  <button type="submit" className="min-h-[40px] w-full rounded-lg bg-[#2F684E] py-1.5 font-semibold text-white">
                    Enregistrer l’adresse
                  </button>
                </form>
              )}

              {customer.addresses.map((addr) => (
                <div key={addr.id} className="flex items-start justify-between gap-2 rounded-xl bg-[#F9F7F2] dark:bg-[#121714] p-3 text-xs">
                  <div className="flex items-start gap-2 min-w-0">
                    <MapPin className="h-4 w-4 text-[#2F684E] shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="font-semibold">{addr.label}</div>
                      <div>{addr.wilaya}, {addr.commune} — {addr.addressLine}</div>
                    </div>
                  </div>
                  {onRemoveAddress && customer.addresses.length > 1 && (
                    <button
                      type="button"
                      aria-label={`Supprimer ${addr.label}`}
                      onClick={() => onRemoveAddress(addr.id)}
                      className="text-[#6B7870] hover:text-red-600 p-1.5 shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-8 rounded-2xl border border-[#E2DDD0] dark:border-[#26302B] bg-white dark:bg-[#161C19] p-4 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-semibold">Historique des commandes &amp; retours</h2>
              <PackageCheck className="h-5 w-5 text-[#2F684E]" />
            </div>
            {customerOrders.length === 0 ? (
              <p className="text-sm text-[#5F6C64] dark:text-[#94A199]">Aucune commande associée à ce compte.</p>
            ) : (
              <>
                <div className="sm:hidden space-y-2.5">
                  {customerOrders.map((ord) => (
                    <div key={ord.id} className="rounded-xl border border-[#E2DDD0] dark:border-[#26302B] p-3.5 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-tabular font-semibold">{ord.orderNumber}</span>
                        <span className="font-mono-tabular font-semibold">{formatMoneyDzd(ord.totalMinor)}</span>
                      </div>
                      <div className="text-[#5F6C64] dark:text-[#94A199]">
                        {DELIVERY_LABELS[ord.deliveryStatus]} · {PAYMENT_LABELS[ord.paymentStatus]}
                      </div>
                      <button
                        type="button"
                        onClick={() => setTokenInput(ord.trackingToken)}
                        className="min-h-[38px] w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] text-xs font-semibold text-[#2F684E] dark:text-[#7EC49E]"
                      >
                        Voir timeline
                      </button>
                    </div>
                  ))}
                </div>
                <div className="hidden sm:block overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-[#E2DDD0] dark:border-[#26302B] text-xs text-[#5F6C64] dark:text-[#94A199]">
                        <th className="py-2 pr-4">Commande</th>
                        <th className="py-2 pr-4">Livraison</th>
                        <th className="py-2 pr-4">Paiement</th>
                        <th className="py-2 pr-4 text-right">Montant</th>
                        <th className="py-2 text-right">Suivi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F0ECE2] dark:divide-[#222B26]">
                      {customerOrders.map((ord) => (
                        <tr key={ord.id}>
                          <td className="py-3 pr-4 font-mono-tabular font-medium whitespace-nowrap">{ord.orderNumber}</td>
                          <td className="py-3 pr-4">{DELIVERY_LABELS[ord.deliveryStatus]}</td>
                          <td className="py-3 pr-4">{PAYMENT_LABELS[ord.paymentStatus]}</td>
                          <td className="py-3 pr-4 text-right font-mono-tabular whitespace-nowrap">{formatMoneyDzd(ord.totalMinor)}</td>
                          <td className="py-3 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setTokenInput(ord.trackingToken)}
                              className="text-xs font-semibold text-[#2F684E] dark:text-[#7EC49E] hover:underline"
                            >
                              Voir timeline
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {returns.length > 0 && (
              <div className="pt-4 border-t border-[#E2DDD0] dark:border-[#26302B] space-y-2">
                <div className="text-xs font-semibold text-[#5F6C64] dark:text-[#94A199]">Retours en cours</div>
                {returns.map((ret) => (
                  <div key={ret.id} className="flex flex-wrap items-center justify-between gap-2 text-xs rounded-xl bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2">
                    <span className="font-mono-tabular font-medium">{ret.returnNumber} · {ret.sourceReference}</span>
                    <span className="tabular-nums">Statut : {ret.status} · {formatMoneyDzd(ret.refundAmountMinor)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Return Modal */}
      {returnTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4" role="dialog" aria-modal="true">
          <form
            onSubmit={submitReturn}
            className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-[#E2DDD0] dark:border-[#26302B] bg-white dark:bg-[#161C19] p-5 sm:p-6 space-y-4"
          >
            <h3 className="font-display text-lg font-semibold">
              Demande de retour · {returnTarget.order.orderNumber}
            </h3>
            <div>
              <label htmlFor="ret-qty" className="block text-xs font-medium mb-1">
                Quantité à retourner (max {returnTarget.maxQty})
              </label>
              <input
                id="ret-qty"
                type="number"
                min={1}
                max={returnTarget.maxQty}
                value={returnQty}
                onChange={(e) => setReturnQty(Number(e.target.value))}
                className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="ret-reason" className="block text-xs font-medium mb-1">
                Motif du retour *
              </label>
              <input
                id="ret-reason"
                required
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value)}
                placeholder="Ex: Dimension non adaptée, défaut constaté"
                className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReturnTarget(null)}
                className="rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] px-4 py-2 text-xs font-medium"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="rounded-xl bg-[#2F684E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#25543E]"
              >
                Envoyer la demande
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

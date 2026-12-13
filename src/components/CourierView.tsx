import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Eraser, MapPin, PenTool, Phone, Truck, XCircle } from 'lucide-react';
import { formatMoneyDzd } from '../domain/rules';
import type { CodCollection, DeliveryStatus, OrganizationMember, WebOrder } from '../domain/types';


const codIdempotencyFallback = new Map<string, string>();

function getCodIdempotencyKey(storageKey: string): string {
  const fallback = codIdempotencyFallback.get(storageKey);
  if (fallback) return fallback;
  try {
    const existing = window.sessionStorage.getItem(storageKey);
    if (existing) return existing;
    const created = crypto.randomUUID();
    window.sessionStorage.setItem(storageKey, created);
    return created;
  } catch {
    const created = crypto.randomUUID();
    codIdempotencyFallback.set(storageKey, created);
    return created;
  }
}

function clearCodIdempotencyKey(storageKey: string): void {
  codIdempotencyFallback.delete(storageKey);
  try {
    window.sessionStorage.removeItem(storageKey);
  } catch {
    // Session storage may be unavailable in hardened browser contexts.
  }
}

export type CourierFilterTab = 'active' | 'delivered' | 'failed' | 'summary';

interface CourierViewProps {
  actor: OrganizationMember;
  orders: WebOrder[];
  collections: CodCollection[];
  isOnline: boolean;
  onAdvanceDelivery: (orderId: string, nextStatus: DeliveryStatus, note?: string) => void;
  onRecordFailedAttempt: (orderId: string, reason: string) => void;
  onRecordCodCollection: (payload: {
    orderId: string;
    amountMinor: number;
    recipientName: string;
    otpInput: string;
    signatureDataUrl: string;
    idempotencyKey: string;
  }) => Promise<void>;
  activeTab?: CourierFilterTab;
  onTabChange?: (tab: CourierFilterTab) => void;
}

export function CourierView({
  actor,
  orders,
  collections,
  isOnline,
  onAdvanceDelivery,
  onRecordFailedAttempt,
  onRecordCodCollection,
  activeTab,
  onTabChange,
}: CourierViewProps) {
  const [internalTab, setInternalTab] = useState<CourierFilterTab>('active');
  const tab = activeTab ?? internalTab;

  function selectTab(nextTab: CourierFilterTab) {
    setInternalTab(nextTab);
    onTabChange?.(nextTab);
  }
  const [selectedOrder, setSelectedOrder] = useState<WebOrder | null>(null);
  const [recipientName, setRecipientName] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [amountDzd, setAmountDzd] = useState('');
  const [failReason, setFailReason] = useState('');
  const [failOrderId, setFailOrderId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [isSubmittingCod, setIsSubmittingCod] = useState(false);
  const [collectionIdempotencyKey, setCollectionIdempotencyKey] = useState<string>(() => crypto.randomUUID());

  // Signature pad state
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const [hasSignature, setHasSignature] = useState(false);

  useEffect(() => {
    if (!selectedOrder || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#1D2420';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    setHasSignature(false);
  }, [selectedOrder]);

  function getCanvasCoords(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  }

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    canvas.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const { x, y } = getCanvasCoords(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current || !canvasRef.current) return;
    const ctx = canvasRef.current.getContext('2d');
    if (!ctx) return;
    const { x, y } = getCanvasCoords(e);
    ctx.lineTo(x, y);
    ctx.stroke();
    setHasSignature(true);
  }

  function handlePointerUp(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current || !canvasRef.current) return;
    drawingRef.current = false;
    try {
      canvasRef.current.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if already released
    }
  }

  function clearSignature() {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    setHasSignature(false);
    if (selectedOrder) {
      const storageKey = `pos:cod:${actor.organizationId}:${actor.id}:${selectedOrder.id}`;
      clearCodIdempotencyKey(storageKey);
      setCollectionIdempotencyKey(getCodIdempotencyKey(storageKey));
    }
  }

  // Dedicated strictly to courier's assigned deliveries
  const myDeliveries = useMemo(() => {
    return orders.filter((o) => o.assignedCourierUid === actor.authUserId);
  }, [orders, actor.authUserId]);

  const activeDeliveries = useMemo(
    () =>
      myDeliveries.filter((o) =>
        !['returned_to_store', 'delivery_failed'].includes(o.deliveryStatus)
        && (o.deliveryStatus !== 'delivered' || ['pending_collection', 'partially_collected'].includes(o.paymentStatus)),
      ),
    [myDeliveries],
  );

  const deliveredOrders = useMemo(
    () => myDeliveries.filter((o) => o.deliveryStatus === 'delivered' && o.paymentStatus === 'collected'),
    [myDeliveries],
  );

  const failedOrders = useMemo(
    () =>
      myDeliveries.filter(
        (o) =>
          o.deliveryStatus === 'delivery_failed' ||
          o.attempts.some((a) => a.outcome === 'failed'),
      ),
    [myDeliveries],
  );

  const displayedDeliveries =
    tab === 'delivered' ? deliveredOrders : tab === 'failed' ? failedOrders : activeDeliveries;

  const myCollections = useMemo(
    () => collections.filter((c) => c.courierUid === actor.authUserId),
    [collections, actor.authUserId],
  );

  const unReconciledTotal = useMemo(
    () =>
      myCollections
        .filter((c) => !c.reconciled)
        .reduce((sum, c) => sum + c.amountMinor, 0),
    [myCollections],
  );

  const reconciledTotal = useMemo(
    () =>
      myCollections
        .filter((c) => c.reconciled)
        .reduce((sum, c) => sum + c.amountMinor, 0),
    [myCollections],
  );

  async function submitCod(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedOrder) return;
    setFeedback(null);
    if (!isOnline) {
      setFeedback('Connexion Internet obligatoire : aucun encaissement COD hors ligne ne sera confirmé.');
      return;
    }
    const minor = Math.round((Number(amountDzd) || 0) * 100);
    const alreadyCollected = Math.max(
      selectedOrder.codCollectedMinor || 0,
      collections.filter((collection) => collection.orderId === selectedOrder.id)
        .reduce((sum, collection) => sum + collection.amountMinor, 0),
    );
    const remaining = Math.max(0, selectedOrder.totalMinor - alreadyCollected);
    if (!/^\d{4}$/.test(otpInput)) {
      setFeedback('Saisissez le code OTP à 4 chiffres communiqué par le client.');
      return;
    }
    if (!hasSignature || !canvasRef.current) {
      setFeedback('La signature du réceptionnaire est obligatoire.');
      return;
    }
    if (!recipientName.trim() || minor <= 0 || minor > remaining) {
      setFeedback(`Vérifiez le réceptionnaire et le montant. Solde restant : ${formatMoneyDzd(remaining)}.`);
      return;
    }
    setIsSubmittingCod(true);
    try {
      const signatureDataUrl = canvasRef.current.toDataURL('image/png');
      const idempotencyStorageKey = `pos:cod:${actor.organizationId}:${actor.id}:${selectedOrder.id}`;
      await onRecordCodCollection({
        orderId: selectedOrder.id,
        amountMinor: minor,
        recipientName: recipientName.trim(),
        otpInput,
        signatureDataUrl,
        idempotencyKey: collectionIdempotencyKey,
      });
      clearCodIdempotencyKey(idempotencyStorageKey);
      setSelectedOrder(null);
      setRecipientName('');
      setOtpInput('');
      setAmountDzd('');
      setHasSignature(false);
      setCollectionIdempotencyKey(crypto.randomUUID());
      setFeedback('Encaissement COD enregistré sur le serveur et preuve signée conservée.');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erreur COD.';
      setFeedback(message);
      if (message.includes('Code OTP incorrect')) {
        const idempotencyStorageKey = `pos:cod:${actor.organizationId}:${actor.id}:${selectedOrder.id}`;
        clearCodIdempotencyKey(idempotencyStorageKey);
        setCollectionIdempotencyKey(getCodIdempotencyKey(idempotencyStorageKey));
      }
    } finally {
      setIsSubmittingCod(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-3.5 py-5 sm:px-4 sm:py-6 space-y-5 sm:space-y-6">
      <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-xl sm:text-2xl font-semibold">Tournée livreur · {actor.displayName}</h1>
          <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">
            Interface dédiée Livreur : seuls vos colis affectés sont affichés et modifiables.
          </p>
        </div>
        <div className="text-left sm:text-right">
          <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">Espèces à remettre au magasin</div>
          <div className="font-mono-tabular text-xl font-bold text-[#2F684E] dark:text-[#7EC49E]">
            {formatMoneyDzd(unReconciledTotal)}
          </div>
        </div>
      </div>

      <div className="hidden sm:flex flex-nowrap gap-2 overflow-x-auto no-scrollbar pb-1" role="tablist" aria-label="Filtres tournée livreur">
        {(
          [
            { id: 'active', label: `Tournée en cours (${activeDeliveries.length})` },
            { id: 'delivered', label: `Livrées (${deliveredOrders.length})` },
            { id: 'failed', label: `Échecs (${failedOrders.length})` },
            { id: 'summary', label: 'Récap COD' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => selectTab(item.id)}
            className={`min-h-[40px] rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              tab === item.id
                ? 'bg-[#2F684E] text-white'
                : 'border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] text-[#3F4B44] dark:text-[#C5CFC9]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {feedback && (
        <div role="status" className="rounded-xl border border-[#2F684E]/40 bg-[#2F684E]/10 px-4 py-3 text-sm">
          {feedback}
        </div>
      )}

      {tab === 'summary' ? (
        <section className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">Récapitulatif caisse COD · {actor.displayName}</h2>
              <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                Suivi des espèces encaissées en attente de remise et des lots déjà rapprochés au comptoir.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-xl border border-[#E2DDD0] dark:border-[#26302B] bg-[#F9F7F2] dark:bg-[#121714] p-4">
              <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">À remettre en caisse</div>
              <div className="mt-1 font-mono-tabular text-xl font-bold text-[#2F684E] dark:text-[#7EC49E]">
                {formatMoneyDzd(unReconciledTotal)}
              </div>
            </div>
            <div className="rounded-xl border border-[#E2DDD0] dark:border-[#26302B] bg-[#F9F7F2] dark:bg-[#121714] p-4">
              <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">Déjà rapproché</div>
              <div className="mt-1 font-mono-tabular text-xl font-bold">{formatMoneyDzd(reconciledTotal)}</div>
            </div>
            <div className="rounded-xl border border-[#E2DDD0] dark:border-[#26302B] bg-[#F9F7F2] dark:bg-[#121714] p-4">
              <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">Encaissements enregistrés</div>
              <div className="mt-1 font-mono-tabular text-xl font-bold">{myCollections.length}</div>
            </div>
          </div>

          {myCollections.length === 0 ? (
            <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">
              Aucun encaissement COD enregistré pour cette tournée.
            </p>
          ) : (
            <ul className="divide-y divide-[#F0ECE2] dark:divide-[#222B26] text-xs">
              {myCollections.map((col) => (
                <li key={col.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold font-mono-tabular">{col.orderNumber}</div>
                    <div className="font-mono-tabular text-[#5F6C64] dark:text-[#94A199]">
                      Livreur : {col.courierName} · {new Date(col.collectedAt).toLocaleString('fr-FR')}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono-tabular font-bold">{formatMoneyDzd(col.amountMinor)}</div>
                    <div className={col.reconciled ? 'text-[#2F684E] dark:text-[#7EC49E]' : 'text-amber-700 dark:text-amber-400'}>
                      {col.reconciled ? 'Rapproché' : 'En main livreur'}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : displayedDeliveries.length === 0 ? (
        <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-8 text-center text-sm text-[#5F6C64] dark:text-[#94A199]">
          {tab === 'active'
            ? 'Aucune livraison en cours affectée pour le moment.'
            : tab === 'delivered'
              ? 'Aucune livraison clôturée pour le moment.'
              : 'Aucune tentative échouée enregistrée.'}
        </div>
      ) : (
        <div className="space-y-4">
          {displayedDeliveries.map((ord) => {
            const collectedMinor = Math.max(ord.codCollectedMinor || 0, collections.filter((item) => item.orderId === ord.id).reduce((sum, item) => sum + item.amountMinor, 0));
            const remainingCodMinor = Math.max(0, ord.totalMinor - collectedMinor);
            const deliveredProof = [...ord.attempts]
              .reverse()
              .find((a) => a.outcome === 'delivered' && a.signatureDataUrl);
            const persistedProof = collections
              .filter((collection) => collection.orderId === ord.id && collection.signatureStoragePath)
              .sort((a, b) => b.collectedAt.localeCompare(a.collectedAt))[0];

            return (
              <article
                key={ord.id}
                className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono-tabular text-base font-bold">{ord.orderNumber}</span>
                      <span className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                        · {ord.deliveryStatus} · {ord.paymentStatus}
                      </span>
                    </div>
                    <div className="text-sm font-medium mt-1">{ord.customerName}</div>
                    <div className="flex items-center gap-1.5 text-xs text-[#5F6C64] dark:text-[#94A199] mt-0.5">
                      <MapPin className="h-3.5 w-3.5 shrink-0" />
                      <span>{ord.wilaya}, {ord.commune} — {ord.addressLine}</span>
                    </div>
                    <a
                      href={`tel:${ord.customerPhone.replace(/\s+/g, '')}`}
                      className="inline-flex items-center gap-1.5 text-xs font-mono-tabular font-medium text-[#2F684E] dark:text-[#7EC49E] hover:underline mt-1"
                    >
                      <Phone className="h-3.5 w-3.5 shrink-0" />
                      <span>{ord.customerPhone}</span>
                    </a>
                  </div>
                  <div className="text-left sm:text-right">
                    <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">Montant COD dû</div>
                    <div className="font-mono-tabular text-lg font-bold">{formatMoneyDzd(remainingCodMinor)}</div>
                    <div className="text-[11px] font-mono-tabular text-[#5F6C64] dark:text-[#94A199]">
                      Sync : {ord.syncState}
                    </div>
                  </div>
                </div>

                {persistedProof?.signatureStoragePath && (
                  <div className="flex items-center gap-3 rounded-xl border border-[#E2DDD0] dark:border-[#26302B] bg-[#F9F7F2] dark:bg-[#121714] p-2.5 text-xs">
                    {persistedProof.signatureUrl ? <img src={persistedProof.signatureUrl} alt={`Signature client ${ord.orderNumber}`} className="h-12 w-24 rounded border border-[#D7D1C3] bg-white object-contain" /> : <div className="h-12 w-24 rounded border border-[#D7D1C3] bg-white flex items-center justify-center text-[#2F684E]"><CheckCircle2 className="h-5 w-5" /></div>}
                    <div><div className="font-semibold text-[#2F684E] dark:text-[#7EC49E]">Preuve signée conservée</div><div className="text-[#5F6C64] dark:text-[#94A199]">Reçue par {persistedProof.recipientName || 'le réceptionnaire'}</div></div>
                  </div>
                )}
                {deliveredProof?.signatureDataUrl && (
                  <div className="flex items-center gap-3 rounded-xl border border-[#E2DDD0] dark:border-[#26302B] bg-[#F9F7F2] dark:bg-[#121714] p-2.5 text-xs">
                    <img
                      src={deliveredProof.signatureDataUrl}
                      alt={`Signature client ${ord.orderNumber}`}
                      className="h-12 w-24 rounded border border-[#D7D1C3] bg-white object-contain"
                    />
                    <div>
                      <div className="font-semibold text-[#2F684E] dark:text-[#7EC49E]">Preuve de remise signée</div>
                      <div className="text-[#5F6C64] dark:text-[#94A199]">
                        Reçue par {deliveredProof.recipientName}
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap gap-2 pt-2 border-t border-[#F0ECE2] dark:border-[#222B26]">
                  {ord.deliveryStatus === 'assigned' && (
                    <button
                      type="button"
                      onClick={() => onAdvanceDelivery(ord.id, 'picked_up', 'Colis pris en charge au comptoir')}
                      className="min-h-[44px] w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1D2420] dark:bg-[#2F684E] px-4 py-2 text-xs font-semibold text-white"
                    >
                      <Truck className="h-3.5 w-3.5" />
                      Prendre en charge
                    </button>
                  )}
                  {(ord.deliveryStatus === 'picked_up' || ord.deliveryStatus === 'in_transit') && (
                    <button
                      type="button"
                      onClick={() => onAdvanceDelivery(ord.id, 'out_for_delivery', 'Tournée en cours')}
                      className="min-h-[44px] w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1D2420] dark:bg-[#2F684E] px-4 py-2 text-xs font-semibold text-white"
                    >
                      <Truck className="h-3.5 w-3.5" />
                      Démarrer la tournée
                    </button>
                  )}
                  {(ord.deliveryStatus === 'out_for_delivery' || (ord.deliveryStatus === 'delivered' && ord.paymentStatus === 'partially_collected')) && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedOrder(ord);
                        setRecipientName(ord.customerName);
                        setAmountDzd(String(remainingCodMinor / 100));
                        setOtpInput('');
                        setCollectionIdempotencyKey(getCodIdempotencyKey(`pos:cod:${actor.organizationId}:${actor.id}:${ord.id}`));
                      }}
                      className="min-h-[44px] flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#2F684E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#25543E]"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {ord.deliveryStatus === 'delivered' ? 'Encaisser le solde COD' : 'Livrer & Encaisser COD'}
                    </button>
                  )}
                  {ord.deliveryStatus === 'out_for_delivery' && (
                    <button
                      type="button"
                      onClick={() => setFailOrderId(ord.id)}
                      className="min-h-[44px] flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-xl border border-red-300 dark:border-red-900 px-4 py-2 text-xs font-medium text-red-700 dark:text-red-300"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Tentative échouée
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* COD Collection Modal with Signature Pad */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4" role="dialog" aria-modal="true">
          <form
            onSubmit={submitCod}
            className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5 sm:p-6 space-y-4"
          >
            <h3 className="text-lg font-semibold">Encaissement COD · {selectedOrder.orderNumber}</h3>
            {!isOnline && <p role="alert" className="text-xs text-red-700 dark:text-red-300">Connexion Internet obligatoire pour valider et conserver la preuve COD.</p>}
            <div>
              <label htmlFor="cod-recipient" className="block text-xs font-medium mb-1">
                Nom du réceptionnaire *
              </label>
              <input
                id="cod-recipient"
                required
                value={recipientName}
                onChange={(e) => setRecipientName(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="cod-amount" className="block text-xs font-medium mb-1">
                  Montant encaissé (DZD) *
                </label>
                <input
                  id="cod-amount"
                  type="number"
                  required
                  value={amountDzd}
                  onChange={(e) => setAmountDzd(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-sm"
                />
              </div>
              <div>
                <label htmlFor="cod-otp" className="block text-xs font-medium mb-1">
                  Code OTP client
                </label>
                <input
                  id="cod-otp"
                  value={otpInput}
                  onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  inputMode="numeric"
                  pattern="[0-9]{4}"
                  maxLength={4}
                  required
                  className="min-h-[42px] w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-sm"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <PenTool className="h-3.5 w-3.5 text-[#2F684E]" />
                  Signature client (preuve de remise) *
                </span>
                <button
                  type="button"
                  onClick={clearSignature}
                  className="inline-flex items-center gap-1 text-[#5F6C64] hover:text-[#1D2420] dark:hover:text-white"
                >
                  <Eraser className="h-3 w-3" />
                  Effacer signature
                </button>
              </div>
              <canvas
                ref={canvasRef}
                width={360}
                height={120}
                aria-label="Zone de signature client"
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerLeave={handlePointerUp}
                className="w-full h-28 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white touch-none cursor-crosshair"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                className="min-h-[42px] rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] px-4 py-2 text-xs font-medium"
              >
                Annuler
              </button>
              <button type="submit" disabled={!isOnline || isSubmittingCod} className="min-h-[42px] rounded-xl bg-[#2F684E] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">
                {isSubmittingCod ? 'Enregistrement…' : 'Confirmer l’encaissement'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Failed Attempt Modal */}
      {failOrderId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4" role="dialog" aria-modal="true">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onRecordFailedAttempt(failOrderId, failReason);
              setFailOrderId(null);
              setFailReason('');
            }}
            className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5 sm:p-6 space-y-4"
          >
            <h3 className="text-lg font-semibold">Motif de tentative échouée</h3>
            <input
              required
              value={failReason}
              onChange={(e) => setFailReason(e.target.value)}
              placeholder="Client absent, adresse incomplète, colis refusé…"
              className="min-h-[42px] w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFailOrderId(null)}
                className="min-h-[42px] rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] px-4 py-2 text-xs font-medium"
              >
                Annuler
              </button>
              <button type="submit" className="min-h-[42px] rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white">
                Enregistrer l’échec
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

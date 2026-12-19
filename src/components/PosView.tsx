import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Lock, Minus, Plus, Printer, RotateCcw, ScanBarcode, Search, Trash2, X } from 'lucide-react';
import { computeSessionZReport, resolveMixedPaymentSplit, type SessionZReport } from '../domain/reports';
import {
  attemptMutateFinalizedSale,
  computeInclusiveVatBreakdown,
  computeStockBalance,
  formatMoneyDzd,
  isFounderBrandedShopName,
  hasPermission,
  resolveProductFromScan,
  shouldIgnoreDuplicateScanBurst,
} from '../domain/rules';
import { DEFAULT_SHOP_CONFIG } from '../domain/defaults';
import { supabase } from '../auth/supabase';
import type { Json } from '../lib/database.types';
import { BarcodeScannerModal } from './BarcodeScannerModal';
import type { PosBottomAction } from './RoleBottomBar';
import { ZReportModal } from './ZReportModal';
import { BrandLogo } from './BrandLogo';
import type { Translations } from '../domain/i18n';
import type {
  OrganizationMember,
  Product,
  RegisterSession,
  Sale,
  ShopBrandConfig,
  StockMovement,
  Store,
} from '../domain/types';

interface PosCartItem {
  product: Product;
  quantity: number;
}

interface PosCartDraft {
  id: string;
  status: 'open' | 'parked';
  version: number;
  customer_name: string;
  items: { product_id: string; quantity: number }[];
  discount_minor: number;
  payment_method: 'cash' | 'card' | 'mixed';
  amount_tendered_minor: number;
  idempotency_key: string;
  updated_at: string;
}

interface PosViewProps {
  t: Translations;
  actor: OrganizationMember;
  activeStore: Store;
  products: Product[];
  stockMovements: StockMovement[];
  session: RegisterSession | null;
  sales: Sale[];
  isOnline: boolean;
  onOpenSession: (openingCashMinor: number) => Promise<void>;
  onCloseSession: (closingCashMinor: number, varianceNote?: string) => Promise<void>;
  onFinalizeSale: (payload: {
    items: PosCartItem[];
    discountMinor: number;
    paymentMethod: 'cash' | 'card' | 'mixed';
    amountTenderedMinor: number;
    cashAmountMinor?: number;
    cardAmountMinor?: number;
    customerName?: string;
    idempotencyKey: string;
    draftId?: string;
    draftVersion?: number;
  }) => Promise<Sale>;
  onInitiateReturn: (payload: {
    saleId: string;
    productId: string;
    quantity: number;
    reason: string;
  }) => void;
  actionRequest?: { type: PosBottomAction; seq: number } | null;
  onModeChange?: (mode: 'grid' | 'tickets') => void;
  shopConfig?: ShopBrandConfig;
  allowReturns?: boolean;
}

export function PosView({
  t,
  actor,
  activeStore,
  products,
  stockMovements,
  session,
  sales,
  isOnline,
  onOpenSession,
  onCloseSession,
  onFinalizeSale,
  onInitiateReturn,
  actionRequest,
  onModeChange,
  shopConfig,
  allowReturns = false,
}: PosViewProps) {
  const brand = shopConfig ?? DEFAULT_SHOP_CONFIG;
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('Tous');
  const [cart, setCart] = useState<PosCartItem[]>([]);
  const [cartDrafts, setCartDrafts] = useState<PosCartDraft[]>([]);
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  const [activeDraftVersion, setActiveDraftVersion] = useState(0);
  const [draftBusy, setDraftBusy] = useState(false);
  const [ticketFilter, setTicketFilter] = useState<'open' | 'parked' | 'paid'>('open');
  const [mobilePane, setMobilePane] = useState<'catalog' | 'cart' | 'tickets'>('catalog');
  const [abandonConfirmOpen, setAbandonConfirmOpen] = useState(false);
  const [closeBlockDrafts, setCloseBlockDrafts] = useState<PosCartDraft[]>([]);
  const [saveQueueTick, setSaveQueueTick] = useState(0);
  const [lastSavedSignature, setLastSavedSignature] = useState('');
  const pendingDraftKeyRef = useRef<string | null>(null);
  const lastSavedDraftSignatureRef = useRef('');
  const attemptedDraftSignatureRef = useRef('');
  const draftSessionScopeRef = useRef<string | null>(null);
  const [draftOwnerId, setDraftOwnerId] = useState(actor.authUserId);
  const draftIdRef = useRef<string | null>(null);
  const draftVersionRef = useRef(0);
  const savePromiseRef = useRef<Promise<{ id: string; version: number } | null> | null>(null);
  const queuedAutoSaveRef = useRef(false);
  const lastScanRef = useRef<{ code: string; atMs: number } | null>(null);
  const [discountDzd, setDiscountDzd] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'card' | 'mixed'>('cash');
  const [tenderedDzd, setTenderedDzd] = useState('');
  const [mixedCashDzd, setMixedCashDzd] = useState('');
  const [mixedCardDzd, setMixedCardDzd] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const pendingSaleRef = useRef<{ signature: string; key: string; draftId: string; draftVersion: number } | null>(null);
  const [lastReceipt, setLastReceipt] = useState<Sale | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [historyQuery, setHistoryQuery] = useState('');
  const [historyPayment, setHistoryPayment] = useState<'all' | 'cash' | 'card' | 'mixed'>('all');
  const [historyFrom, setHistoryFrom] = useState('');
  const [historyTo, setHistoryTo] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [closedZReport, setClosedZReport] = useState<SessionZReport | null>(null);

  // Session open/close modals
  const [openingInputDzd, setOpeningInputDzd] = useState('15000');
  const [closingModalOpen, setClosingModalOpen] = useState(false);
  const [closingInputDzd, setClosingInputDzd] = useState('15000');
  const [varianceNote, setVarianceNote] = useState('');

  // Return modal from immutable sale
  const [returnSale, setReturnSale] = useState<Sale | null>(null);
  const [returnProductId, setReturnProductId] = useState('');
  const [returnQty, setReturnQty] = useState(1);
  const [returnReason, setReturnReason] = useState('');

  useEffect(() => {
    if (draftOwnerId !== actor.authUserId) setDraftOwnerId(actor.authUserId);
    const sessionScope = `${actor.authUserId}:${session?.id ?? 'none'}`;
    if (draftSessionScopeRef.current !== sessionScope) {
      draftSessionScopeRef.current = sessionScope;
      setCart([]);
      setCartDrafts([]);
      setDiscountDzd('0');
      setTenderedDzd('');
      setCustomerName('');
      setPaymentMethod('cash');
      setActiveDraftId(null);
      setActiveDraftVersion(0);
      draftIdRef.current = null;
      draftVersionRef.current = 0;
      pendingDraftKeyRef.current = null;
      pendingSaleRef.current = null;
      lastSavedDraftSignatureRef.current = '';
      setLastSavedSignature('');
      attemptedDraftSignatureRef.current = '';
      setCloseBlockDrafts([]);
    }
    if (!session || session.status !== 'open') {
      setCartDrafts([]);
      setCart([]);
      setActiveDraftId(null);
      setActiveDraftVersion(0);
      draftIdRef.current = null;
      draftVersionRef.current = 0;
      pendingDraftKeyRef.current = null;
      pendingSaleRef.current = null;
      lastSavedDraftSignatureRef.current = '';
      setLastSavedSignature('');
      attemptedDraftSignatureRef.current = '';
      setCloseBlockDrafts([]);
      return;
    }
    let cancelled = false;
    void supabase.rpc('pos_list_cart_drafts', {
      p_organization_id: session.organizationId,
      p_store_id: session.storeId,
      p_register_id: session.registerId,
      p_register_session_id: session.id,
    }).then(({ data, error }) => {
      if (cancelled) return;
      if (error) {
        setErrorMsg(`Chargement des tickets suspendus impossible : ${error.message}`);
        return;
      }
      setCartDrafts(Array.isArray(data) ? data as unknown as PosCartDraft[] : []);
    });
    return () => { cancelled = true; };
  }, [actor.authUserId, draftOwnerId, session?.id, session?.status, session?.organizationId, session?.storeId, session?.registerId]);

  const categories = useMemo(() => {
    return ['Tous', ...Array.from(new Set(products.map((p) => p.category)))];
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return products.filter((p) => {
      if (category !== 'Tous' && p.category !== category) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcode.includes(q)
      );
    });
  }, [products, query, category]);

  const subtotalMinor = useMemo(
    () => cart.reduce((sum, item) => sum + item.product.unitPriceMinor * item.quantity, 0),
    [cart],
  );

  const discountMinor = Math.max(0, Math.round((Number(discountDzd) || 0) * 100));
  const totalMinor = Math.max(0, subtotalMinor - discountMinor);
  const taxMinorPreview = useMemo(() => {
    return computeInclusiveVatBreakdown(
      cart.map((item) => ({
        id: item.product.id,
        unitPriceMinor: item.product.unitPriceMinor,
        quantity: item.quantity,
        taxBps: item.product.taxBps,
      })),
      discountMinor,
    ).taxMinor;
  }, [cart, discountMinor]);

  const storeSales = useMemo(
    () => sales.filter((s) => s.storeId === activeStore.id),
    [sales, activeStore.id],
  );

  const filteredStoreSales = useMemo(() => {
    const term = historyQuery.trim().toLocaleLowerCase();
    return storeSales.filter((sale) => {
      if (term && ![sale.receiptNumber, sale.cashierName, sale.customerName || '']
        .some((value) => value.toLocaleLowerCase().includes(term))) return false;
      if (historyPayment !== 'all' && sale.paymentMethod !== historyPayment) return false;
      const saleDay = sale.finalizedAt.slice(0, 10);
      if (historyFrom && saleDay < historyFrom) return false;
      if (historyTo && saleDay > historyTo) return false;
      return true;
    });
  }, [storeSales, historyQuery, historyPayment, historyFrom, historyTo]);

  const openDrafts = useMemo(() => cartDrafts.filter((d) => d.status === 'open'), [cartDrafts]);
  const parkedDrafts = useMemo(() => cartDrafts.filter((d) => d.status === 'parked'), [cartDrafts]);
  const visibleDrafts = ticketFilter === 'parked' ? parkedDrafts : openDrafts;

  function computeDraftTotalMinor(draft: PosCartDraft): number {
    const gross = draft.items.reduce((sum, item) => {
      const product = products.find((p) => p.id === item.product_id);
      return sum + (product ? Math.round(product.unitPriceMinor * item.quantity) : 0);
    }, 0);
    return Math.max(0, gross - (draft.discount_minor || 0));
  }

  function currentCartSignature() {
    const tenderedMinor = tenderedDzd.trim() ? Math.round(Number(tenderedDzd) * 100) : totalMinor;
    return JSON.stringify({
      items: cart.map(({ product, quantity }) => [product.id, quantity]),
      discountMinor,
      paymentMethod,
      tenderedMinor,
      customer: customerName.trim() || undefined,
    });
  }

  const cartSignature = currentCartSignature();
  const hasUnsavedChanges = Boolean((cart.length > 0 || activeDraftId) && cartSignature !== lastSavedSignature);

  useEffect(() => {
    if (draftOwnerId !== actor.authUserId || !session || session.status !== 'open' || !isOnline || (!cart.length && !draftIdRef.current)) return;
    if (cartSignature === lastSavedDraftSignatureRef.current || cartSignature === attemptedDraftSignatureRef.current) return;
    const timer = window.setTimeout(() => {
      if (savePromiseRef.current) {
        queuedAutoSaveRef.current = true;
        return;
      }
      attemptedDraftSignatureRef.current = cartSignature;
      void saveCurrentDraft('open').then((saved) => {
        if (saved) {
          lastSavedDraftSignatureRef.current = cartSignature;
          setLastSavedSignature(cartSignature);
        }
      });
    }, 550);
    return () => window.clearTimeout(timer);
  }, [actor.authUserId, draftOwnerId, cartSignature, session?.id, session?.status, isOnline, showHistory, activeDraftId, saveQueueTick]);

  useEffect(() => {
    if (isOnline) attemptedDraftSignatureRef.current = '';
  }, [isOnline]);

  // Keyboard shortcuts: / focuses search, F2 submits sale
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === '/' && document.activeElement !== searchRef.current) {
        e.preventDefault();
        searchRef.current?.focus();
      }
      if (e.key === 'F2' && cart.length > 0 && session?.status === 'open') {
        e.preventDefault();
        void handleCheckout();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  useEffect(() => {
    onModeChange?.(showHistory ? 'tickets' : 'grid');
  }, [showHistory, onModeChange]);

  // Keep the visible HID scanner/search field focused whenever the cashier is not editing another form field or viewing a modal.
  useEffect(() => {
    if (
      scannerOpen ||
      showHistory ||
      closingModalOpen ||
      abandonConfirmOpen ||
      Boolean(lastReceipt) ||
      Boolean(returnSale) ||
      session?.status !== 'open'
    ) {
      return;
    }
    const focusScanner = () => {
      const active = document.activeElement;
      const editingField = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement;
      if (!editingField || active === searchRef.current) searchRef.current?.focus({ preventScroll: true });
    };
    focusScanner();
    window.addEventListener('focus', focusScanner);
    const onVisibility = () => { if (document.visibilityState === 'visible') focusScanner(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', focusScanner);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [cart, scannerOpen, showHistory, closingModalOpen, abandonConfirmOpen, lastReceipt, returnSale, session?.status]);

  useEffect(() => {
    if (!actionRequest) return;
    if (actionRequest.type === 'grid') {
      setShowHistory(false);
      setScannerOpen(false);
      setClosingModalOpen(false);
    } else if (actionRequest.type === 'scan') {
      if (session?.status === 'open') {
        setShowHistory(false);
        setScannerOpen(true);
      }
    } else if (actionRequest.type === 'tickets') {
      if (session?.status === 'open') {
        setScannerOpen(false);
        setShowHistory(true);
      }
    } else if (actionRequest.type === 'close_session') {
      if (session?.status === 'open') {
        openCloseSessionModal();
      } else {
        document.getElementById('opening-cash')?.focus();
      }
    }
  }, [actionRequest?.seq]);

  const addProduct = useCallback((product: Product) => {
    setErrorMsg(null);
    setCloseBlockDrafts([]);
    setCart((prev) => {
      const existing = prev.find((i) => i.product.id === product.id);
      if (existing) {
        return prev.map((i) => (i.product.id === product.id ? { ...i, quantity: i.quantity + 1 } : i));
      }
      return [...prev, { product, quantity: 1 }];
    });
  }, []);

  async function saveCurrentDraft(status: 'open' | 'parked'): Promise<{ id: string; version: number } | null> {
    if (savePromiseRef.current) {
      await savePromiseRef.current;
    }
    if (draftOwnerId !== actor.authUserId || !session || session.status !== 'open' || (!cart.length && !draftIdRef.current)) return null;
    if (!isOnline) {
      setErrorMsg('Connexion requise pour sauvegarder le ticket sur Supabase.');
      return null;
    }

    const runSave = async (): Promise<{ id: string; version: number } | null> => {
      setDraftBusy(true);
      setErrorMsg(null);
      const tenderedMinor = tenderedDzd.trim() ? Math.round(Number(tenderedDzd) * 100) : totalMinor;
      const saveSignature = currentCartSignature();
      const targetDraftId = draftIdRef.current;
      const request: Record<string, unknown> = {
        organization_id: session.organizationId,
        store_id: session.storeId,
        register_id: session.registerId,
        register_session_id: session.id,
        status,
        customer_name: customerName.trim(),
        items: cart.map(({ product, quantity }) => ({ product_id: product.id, quantity })),
        discount_minor: discountMinor,
        payment_method: paymentMethod,
        amount_tendered_minor: tenderedMinor,
      };
      if (targetDraftId) {
        request.draft_id = targetDraftId;
        request.expected_version = draftVersionRef.current;
      } else {
        if (!pendingDraftKeyRef.current) {
          pendingDraftKeyRef.current = `cart-${typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
        }
        request.idempotency_key = pendingDraftKeyRef.current;
      }
      try {
        const { data, error } = await supabase.rpc('pos_save_cart_draft', { p_request: request as Json });
        if (error) throw new Error(error.message);
        const saved = data as unknown as PosCartDraft;
        if (!saved?.id || !Number.isInteger(saved.version)) throw new Error('Réponse serveur invalide pour le ticket brouillon.');
        draftIdRef.current = saved.id;
        draftVersionRef.current = saved.version;
        setActiveDraftId(saved.id);
        setActiveDraftVersion(saved.version);
        pendingDraftKeyRef.current = null;
        setCartDrafts((previous) => [saved, ...previous.filter((draft) => draft.id !== saved.id)]);
        lastSavedDraftSignatureRef.current = saveSignature;
        setLastSavedSignature(saveSignature);
        return { id: saved.id, version: saved.version };
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Sauvegarde du ticket impossible.';
        if (message.includes('cart_draft_idempotency_key_collision') && !targetDraftId && pendingDraftKeyRef.current) {
          try {
            const { data, error: listError } = await supabase.rpc('pos_list_cart_drafts', {
              p_organization_id: session.organizationId,
              p_store_id: session.storeId,
              p_register_id: session.registerId,
              p_register_session_id: session.id,
            });
            if (listError) throw new Error(listError.message);
            const existing = (Array.isArray(data) ? data as unknown as PosCartDraft[] : [])
              .find((draft) => draft.idempotency_key === pendingDraftKeyRef.current);
            if (existing) {
              draftIdRef.current = existing.id;
              draftVersionRef.current = existing.version;
              setActiveDraftId(existing.id);
              setActiveDraftVersion(existing.version);
              setCartDrafts((previous) => [existing, ...previous.filter((draft) => draft.id !== existing.id)]);
              pendingDraftKeyRef.current = null;
              lastSavedDraftSignatureRef.current = saveSignature;
              setLastSavedSignature(saveSignature);
              setErrorMsg('Le brouillon existe déjà sur le serveur. Votre modification locale est conservée ; vérifiez le ticket puis sauvegardez ou relancez l’encaissement.');
              return null;
            }
          } catch (recoveryError) {
            setErrorMsg(recoveryError instanceof Error ? recoveryError.message : message);
            return null;
          }
        }
        setErrorMsg(message);
        return null;
      } finally {
        setDraftBusy(false);
        savePromiseRef.current = null;
        if (queuedAutoSaveRef.current) {
          queuedAutoSaveRef.current = false;
          setSaveQueueTick((tick) => tick + 1);
        }
      }
    };

    const promise = runSave();
    savePromiseRef.current = promise;
    return promise;
  }

  async function clearActiveTicketState() {
    setCart([]);
    setDiscountDzd('0');
    setTenderedDzd('');
    setMixedCashDzd('');
    setMixedCardDzd('');
    setCustomerName('');
    setPaymentMethod('cash');
    setActiveDraftId(null);
    setActiveDraftVersion(0);
    draftIdRef.current = null;
    draftVersionRef.current = 0;
    pendingDraftKeyRef.current = null;
    pendingSaleRef.current = null;
    lastSavedDraftSignatureRef.current = '';
    setLastSavedSignature('');
    attemptedDraftSignatureRef.current = '';
    setCloseBlockDrafts([]);
  }

  async function suspendCurrentTicket() {
    if (!cart.length) return;
    const saved = await saveCurrentDraft('parked');
    if (saved) {
      await clearActiveTicketState();
      setTicketFilter('parked');
    }
  }

  async function startNewTicket() {
    if (cart.length) {
      const saved = await saveCurrentDraft('parked');
      if (!saved) return;
    } else if (draftIdRef.current) {
      await abandonCurrentDraft();
      return;
    }
    await clearActiveTicketState();
  }

  async function resumeCartDraft(draft: PosCartDraft) {
    if (savePromiseRef.current) await savePromiseRef.current;
    if (!session || draftBusy || (draft.id === draftIdRef.current && cart.length > 0)) return;
    if (cart.length) {
      const saved = await saveCurrentDraft('parked');
      if (!saved) return;
    }
    pendingSaleRef.current = null;
    setDraftBusy(true);
    setErrorMsg(null);
    setCloseBlockDrafts([]);
    try {
      const { data, error } = await supabase.rpc('pos_save_cart_draft', {
        p_request: {
          organization_id: session.organizationId,
          store_id: session.storeId,
          register_id: session.registerId,
          register_session_id: session.id,
          draft_id: draft.id,
          expected_version: draft.version,
          status: 'open',
          customer_name: draft.customer_name,
          items: draft.items,
          discount_minor: draft.discount_minor,
          payment_method: draft.payment_method,
          amount_tendered_minor: draft.amount_tendered_minor,
        } as Json,
      });
      if (error) throw new Error(error.message);
      const resumed = data as unknown as PosCartDraft;
      const nextCart = resumed.items.map((line) => {
        const product = products.find((candidate) => candidate.id === line.product_id);
        if (!product) throw new Error(`Le produit ${line.product_id} n'est plus chargé. Rechargez le catalogue avant de reprendre ce ticket.`);
        return { product, quantity: line.quantity };
      });
      setCart(nextCart);
      setCustomerName(resumed.customer_name || '');
      setDiscountDzd(String(resumed.discount_minor / 100));
      setPaymentMethod(resumed.payment_method);
      setTenderedDzd(resumed.amount_tendered_minor ? String(resumed.amount_tendered_minor / 100) : '');
      draftIdRef.current = resumed.id;
      draftVersionRef.current = resumed.version;
      setActiveDraftId(resumed.id);
      setActiveDraftVersion(resumed.version);
      pendingDraftKeyRef.current = null;
      const resumedSignature = JSON.stringify({
        items: nextCart.map(({ product, quantity }) => [product.id, quantity]),
        discountMinor: resumed.discount_minor,
        paymentMethod: resumed.payment_method,
        tenderedMinor: resumed.amount_tendered_minor || Math.max(0, nextCart.reduce((sum, item) => sum + item.product.unitPriceMinor * item.quantity, 0) - resumed.discount_minor),
        customer: resumed.customer_name.trim() || undefined,
      });
      lastSavedDraftSignatureRef.current = resumedSignature;
      setLastSavedSignature(resumedSignature);
      attemptedDraftSignatureRef.current = '';
      setCartDrafts((previous) => [resumed, ...previous.filter((item) => item.id !== resumed.id)]);
      setTicketFilter('open');
      setMobilePane('cart');
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'Reprise du ticket impossible.');
    } finally {
      setDraftBusy(false);
    }
  }

  async function abandonCurrentDraft() {
    if (savePromiseRef.current) await savePromiseRef.current;
    const currentId = draftIdRef.current;
    if (currentId && session) {
      setDraftBusy(true);
      try {
        const { error } = await supabase.rpc('pos_transition_cart_draft', {
          p_organization_id: session.organizationId,
          p_draft_id: currentId,
          p_expected_version: draftVersionRef.current,
          p_status: 'cancelled',
        });
        if (error) throw new Error(error.message);
        setCartDrafts((previous) => previous.filter((draft) => draft.id !== currentId));
      } catch (error) {
        setErrorMsg(error instanceof Error ? error.message : 'Abandon du ticket impossible.');
        setDraftBusy(false);
        return;
      }
      setDraftBusy(false);
    }
    setAbandonConfirmOpen(false);
    await clearActiveTicketState();
  }

  function updateQty(productId: string, qty: number) {
    if (qty <= 0) {
      setCart((prev) => prev.filter((i) => i.product.id !== productId));
      return;
    }
    setCart((prev) => prev.map((i) => (i.product.id === productId ? { ...i, quantity: qty } : i)));
  }

  function handleSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if ((e.key !== 'Enter' && e.key !== 'Tab') || !query.trim()) return;
    e.preventDefault();
    const nowMs = Date.now();
    if (shouldIgnoreDuplicateScanBurst(lastScanRef.current, query, nowMs)) {
      setQuery('');
      return;
    }
    lastScanRef.current = { code: query.trim().toLocaleLowerCase(), atMs: nowMs };
    const match = resolveProductFromScan(products, query);
    if (match) {
      addProduct(match);
      setQuery('');
    } else {
      setErrorMsg('Code inconnu ou associé à plusieurs articles. Vérifiez le code et le catalogue.');
      setQuery('');
    }
  }

  async function handleCheckout() {
    if (isSubmitting || draftBusy) return;
    if (!session || session.status !== 'open') {
      setErrorMsg('Une session de caisse ouverte est requise.');
      return;
    }
    if (!isOnline) {
      setErrorMsg('La sauvegarde du ticket et son encaissement exigent une connexion Supabase.');
      return;
    }
    setErrorMsg(null);
    const tenderedMinor = paymentMethod === 'cash' && tenderedDzd.trim()
      ? Math.round(Number(tenderedDzd) * 100)
      : totalMinor;
    let cashAmountMinor: number | undefined;
    let cardAmountMinor: number | undefined;
    if (paymentMethod === 'mixed') {
      const parsedCash = mixedCashDzd.trim() ? Number(mixedCashDzd) : NaN;
      const parsedCard = mixedCardDzd.trim() ? Number(mixedCardDzd) : NaN;
      if (!Number.isFinite(parsedCash) || !Number.isFinite(parsedCard) || parsedCash < 0 || parsedCard < 0) {
        setErrorMsg('Saisissez les montants espèces et carte du paiement mixte (valeurs positives ou nulles).');
        return;
      }
      cashAmountMinor = Math.round(parsedCash * 100);
      cardAmountMinor = Math.round(parsedCard * 100);
      if (cashAmountMinor + cardAmountMinor !== totalMinor) {
        setErrorMsg(
          `La somme espèces (${formatMoneyDzd(cashAmountMinor)}) + carte (${formatMoneyDzd(cardAmountMinor)}) doit égaler exactement le total (${formatMoneyDzd(totalMinor)}).`,
        );
        return;
      }
    }
    setIsSubmitting(true);
    const customer = customerName.trim() || undefined;
    const signature = currentCartSignature();
    const saleSignature = paymentMethod === 'mixed'
      ? `${signature}|cash=${cashAmountMinor}|card=${cardAmountMinor}`
      : signature;
    if (!pendingSaleRef.current || pendingSaleRef.current.signature !== saleSignature) {
      const persistedDraft = await saveCurrentDraft('open');
      if (!persistedDraft) {
        setIsSubmitting(false);
        return;
      }
      const randomPart = typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      pendingSaleRef.current = {
        signature: saleSignature,
        key: `pos-${randomPart}`,
        draftId: persistedDraft.id,
        draftVersion: persistedDraft.version,
      };
    }
    try {
      const pendingSale = pendingSaleRef.current;
      if (!pendingSale) throw new Error('Référence de vente idempotente absente.');
      const sale = await onFinalizeSale({
        items: cart,
        discountMinor,
        paymentMethod,
        amountTenderedMinor: tenderedMinor,
        cashAmountMinor,
        cardAmountMinor,
        customerName: customer,
        idempotencyKey: pendingSale.key,
        draftId: pendingSale.draftId,
        draftVersion: pendingSale.draftVersion,
      });
      pendingSaleRef.current = null;
      setLastReceipt(sale);
      setCart([]);
      setDiscountDzd('0');
      setTenderedDzd('');
      setMixedCashDzd('');
      setMixedCardDzd('');
      setCustomerName('');
      setActiveDraftId(null);
      setActiveDraftVersion(0);
      draftIdRef.current = null;
      draftVersionRef.current = 0;
      pendingDraftKeyRef.current = null;
      lastSavedDraftSignatureRef.current = '';
      setLastSavedSignature('');
      attemptedDraftSignatureRef.current = '';
      setCloseBlockDrafts([]);
      void supabase.rpc('pos_list_cart_drafts', {
        p_organization_id: session.organizationId,
        p_store_id: session.storeId,
        p_register_id: session.registerId,
        p_register_session_id: session.id,
      }).then(({ data }) => setCartDrafts(Array.isArray(data) ? data as unknown as PosCartDraft[] : []));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur lors de l’encaissement.');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function submitOpenSession(openingCashMinor: number) {
    if (isSubmitting) return;
    setErrorMsg(null);
    setIsSubmitting(true);
    try {
      await onOpenSession(openingCashMinor);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Ouverture de caisse impossible.');
    } finally {
      setIsSubmitting(false);
    }
  }

  function testImmutabilityLock(sale: Sale) {
    try {
      attemptMutateFinalizedSale(sale, actor);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Vente immuable.');
    }
  }

  function openCloseSessionModal() {
    if (!session || session.status !== 'open') return;
    if (draftBusy || savePromiseRef.current) {
      setErrorMsg('Attendez la fin de la sauvegarde du ticket avant de clôturer la caisse.');
      return;
    }
    if (cart.length > 0 || cartDrafts.length > 0) {
      setCloseBlockDrafts(cartDrafts);
      setErrorMsg(
        `Clôture bloquée : ${cart.length > 0 ? 'le ticket en cours contient des articles' : `${cartDrafts.length} ticket(s) non finalisé(s)`}. Encaissez ou abandonnez tous les brouillons ouverts/suspendus avant de clôturer.`,
      );
      return;
    }
    setCloseBlockDrafts([]);
    const liveZ = computeSessionZReport(session, sales);
    setClosingInputDzd(String(liveZ.expectedCashMinor / 100));
    setVarianceNote('');
    setClosingModalOpen(true);
  }

  if (!session || session.status !== 'open') {
    return (
      <>
        <div className="mx-auto max-w-md px-4 py-16">
          <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-8 space-y-5">
            <h1 className="text-xl font-semibold">Ouverture de caisse · {activeStore.name}</h1>
            <p className="text-sm text-[#5F6C64] dark:text-[#94A199]">
              Renseignez le fond de caisse initial pour démarrer une session ({actor.displayName} · {actor.role}).
            </p>
            <div>
              <label htmlFor="opening-cash" className="block text-xs font-medium mb-1">
                Fond de caisse (DZD)
              </label>
              <input
                id="opening-cash"
                type="number"
                min={0}
                value={openingInputDzd}
                onChange={(e) => setOpeningInputDzd(e.target.value)}
                className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2.5 font-mono-tabular text-base"
              />
            </div>
            <button
              type="button"
              onClick={() => void submitOpenSession(Math.round((Number(openingInputDzd) || 0) * 100))}
              disabled={isSubmitting}
              className="w-full rounded-xl bg-[#1D2420] dark:bg-[#082F56] px-4 py-3 text-sm font-semibold text-white hover:opacity-95"
            >
              {t.posOpenSession}
            </button>
          </div>
        </div>
        {closedZReport && (
          <ZReportModal
            report={closedZReport}
            storeName={activeStore.name}
            shopConfig={brand}
            onClose={() => setClosedZReport(null)}
          />
        )}
      </>
    );
  }

  const liveZPreview = computeSessionZReport(session, sales);
  const countedMinorPreview = Math.round((Number(closingInputDzd) || 0) * 100);
  const liveVariancePreview = countedMinorPreview - liveZPreview.expectedCashMinor;

  return (
    <div className="mx-auto max-w-[1440px] px-3.5 py-4 sm:px-6 space-y-4">
      {/* Compact POS Session Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-3.5 sm:px-4 py-2.5 text-xs">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
          <span className="font-semibold truncate">{activeStore.name} · {activeStore.registerId}</span>
          <span className="hidden sm:inline text-[#5F6C64] dark:text-[#94A199]">
            Caissier : {actor.displayName} (plafond remise {(actor.maxDiscountBps / 100).toFixed(0)}%)
          </span>
          <span className="font-mono-tabular text-[#5F6C64] dark:text-[#94A199]">
            Fond : {formatMoneyDzd(session.openingCashMinor)}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowHistory(!showHistory)}
            className="min-h-[38px] rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-3 py-1.5 font-medium hover:bg-[#F3EFE5] dark:hover:bg-[#1F2722] whitespace-nowrap shrink-0"
          >
            {showHistory ? 'Retour caisse' : `Tickets (${storeSales.length})`}
          </button>
          <button
            type="button"
            onClick={openCloseSessionModal}
            className="min-h-[38px] rounded-lg border border-red-300 dark:border-red-900 px-3 py-1.5 font-medium text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30 whitespace-nowrap shrink-0"
          >
            {t.posCloseSession}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div role="alert" className="rounded-xl border border-red-300 bg-red-50 dark:bg-red-950/40 dark:border-red-900 px-4 py-3 text-sm text-red-700 dark:text-red-300 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <span>{errorMsg}</span>
            <button type="button" onClick={() => { setErrorMsg(null); setCloseBlockDrafts([]); }} aria-label="Fermer l’alerte" className="shrink-0 rounded p-0.5 hover:bg-red-100 dark:hover:bg-red-900/40">
              <X className="h-4 w-4" />
            </button>
          </div>
          {closeBlockDrafts.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {closeBlockDrafts.map((draft) => (
                <button
                  key={draft.id}
                  type="button"
                  onClick={() => void resumeCartDraft(draft)}
                  className="min-h-[36px] rounded-lg border border-red-300 dark:border-red-800 bg-white dark:bg-[#161C19] px-2.5 py-1 text-xs font-semibold text-red-800 dark:text-red-200 hover:border-red-500"
                >
                  Reprendre #{draft.id.slice(0, 6)} · {draft.customer_name || 'Client comptoir'} ({draft.status === 'parked' ? 'Suspendu' : 'En cours'})
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {showHistory ? (
        <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold">Ventes finalisées du magasin</h2>
              <p className="text-xs text-[#5F6C64] dark:text-[#94A199] flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5 shrink-0" />
                <span>{t.immutableNotice}</span>
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2 rounded-xl bg-[#F9F7F2] dark:bg-[#121714] p-3">
            <label className="sm:col-span-2 xl:col-span-1">
              <span className="mb-1 block text-[11px] font-medium text-[#5F6C64] dark:text-[#94A199]">Ticket, caissier ou client</span>
              <input value={historyQuery} onChange={(event) => setHistoryQuery(event.target.value)}
                placeholder="N° ticket / nom…" className="min-h-[40px] w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-3 text-xs" />
            </label>
            <label>
              <span className="mb-1 block text-[11px] font-medium text-[#5F6C64] dark:text-[#94A199]">Paiement</span>
              <select value={historyPayment} onChange={(event) => setHistoryPayment(event.target.value as typeof historyPayment)}
                className="min-h-[40px] w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-2.5 text-xs">
                <option value="all">Tous</option><option value="cash">Espèces</option><option value="card">Carte</option><option value="mixed">Mixte</option>
              </select>
            </label>
            <label>
              <span className="mb-1 block text-[11px] font-medium text-[#5F6C64] dark:text-[#94A199]">Du</span>
              <input type="date" value={historyFrom} onChange={(event) => setHistoryFrom(event.target.value)}
                className="min-h-[40px] w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-2 text-xs" />
            </label>
            <label>
              <span className="mb-1 block text-[11px] font-medium text-[#5F6C64] dark:text-[#94A199]">Au</span>
              <input type="date" value={historyTo} min={historyFrom || undefined} onChange={(event) => setHistoryTo(event.target.value)}
                className="min-h-[40px] w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-2 text-xs" />
            </label>
            <div className="sm:col-span-2 xl:col-span-4 flex items-center justify-between gap-2 text-xs text-[#5F6C64] dark:text-[#94A199]">
              <span>{filteredStoreSales.length} transaction(s) · ventes finalisées uniquement</span>
              <button type="button" onClick={() => { setHistoryQuery(''); setHistoryPayment('all'); setHistoryFrom(''); setHistoryTo(''); }}
                className="min-h-[34px] rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-3 py-1.5 font-medium">Réinitialiser</button>
            </div>
          </div>
          <div className="sm:hidden space-y-2.5">
            {filteredStoreSales.map((s) => (
              <div key={s.id} className="rounded-xl border border-[#E2DDD0] dark:border-[#26302B] p-3.5 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-tabular font-semibold">{s.receiptNumber}</span>
                  <span className="font-mono-tabular font-bold text-[#082F56] dark:text-[#FFD29A]">{formatMoneyDzd(s.totalMinor)}</span>
                </div>
                <div className="text-[#5F6C64] dark:text-[#94A199]">
                  {s.cashierName} · <span className="capitalize">{s.paymentMethod}</span> · {s.syncState}
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setLastReceipt(s)}
                    className="min-h-[38px] flex-1 rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-2.5 py-1.5 text-xs font-medium"
                  >
                    Ticket
                  </button>
                  <button
                    type="button"
                    onClick={() => testImmutabilityLock(s)}
                    className="min-h-[38px] flex-1 rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-2.5 py-1.5 text-xs text-[#5F6C64]"
                  >
                    Verrou
                  </button>
                  {allowReturns && hasPermission(actor, 'sales.refund') && (
                    <button
                      type="button"
                      onClick={() => {
                        setReturnSale(s);
                        setReturnProductId(s.lines[0]?.productId || '');
                        setReturnQty(1);
                      }}
                      className="min-h-[38px] inline-flex items-center justify-center gap-1 rounded-lg bg-[#1D2420] dark:bg-[#082F56] px-3 py-1.5 text-xs text-white"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Retour
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#E2DDD0] dark:border-[#26302B] text-xs text-[#5F6C64] dark:text-[#94A199]">
                  <th className="py-2 pr-4">Ticket</th>
                  <th className="py-2 pr-4">Caissier</th>
                  <th className="py-2 pr-4">Mode</th>
                  <th className="py-2 pr-4">Sync</th>
                  <th className="py-2 pr-4 text-right">Total</th>
                  <th className="py-2 text-right">Actions autorisées</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0ECE2] dark:divide-[#222B26]">
                {filteredStoreSales.map((s) => (
                  <tr key={s.id}>
                    <td className="py-3 pr-4 font-mono-tabular font-semibold whitespace-nowrap">{s.receiptNumber}</td>
                    <td className="py-3 pr-4">{s.cashierName}</td>
                    <td className="py-3 pr-4">
                      {(() => {
                        if (s.paymentMethod !== 'mixed') {
                          return <span className="capitalize">{s.paymentMethod}</span>;
                        }
                        const split = resolveMixedPaymentSplit(s);
                        return split.reconciled ? (
                          <div className="space-y-0.5">
                            <span className="capitalize font-medium">mixte</span>
                            <div className="text-[11px] font-mono-tabular text-[#5F6C64] dark:text-[#94A199]">
                              {formatMoneyDzd(split.cashMinor)} esp. / {formatMoneyDzd(split.cardMinor)} carte
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-0.5">
                            <span className="capitalize font-medium">mixte</span>
                            <div className="text-[11px] text-amber-700 dark:text-amber-300">Non ventilé</div>
                          </div>
                        );
                      })()}
                    </td>
                    <td className="py-3 pr-4 text-xs">{s.syncState}</td>
                    <td className="py-3 pr-4 text-right font-mono-tabular font-semibold whitespace-nowrap">
                      {formatMoneyDzd(s.totalMinor)}
                    </td>
                    <td className="py-3 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setLastReceipt(s)}
                        className="min-h-[34px] rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-2.5 py-1 text-xs"
                      >
                        Ticket
                      </button>
                      <button
                        type="button"
                        onClick={() => testImmutabilityLock(s)}
                        className="min-h-[34px] rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-2.5 py-1 text-xs text-[#5F6C64]"
                      >
                        Vérifier verrou
                      </button>
                      {allowReturns && hasPermission(actor, 'sales.refund') && (
                        <button
                          type="button"
                          onClick={() => {
                            setReturnSale(s);
                            setReturnProductId(s.lines[0]?.productId || '');
                            setReturnQty(1);
                          }}
                          className="min-h-[34px] inline-flex items-center gap-1 rounded-lg bg-[#1D2420] dark:bg-[#082F56] px-2.5 py-1 text-xs text-white"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Retour
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <>
          <div className="flex md:hidden items-center gap-1.5 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-1">
            {[
              { id: 'catalog' as const, label: 'Catalogue' },
              { id: 'cart' as const, label: `Ticket (${cart.reduce((sum, item) => sum + item.quantity, 0)})` },
              { id: 'tickets' as const, label: `Paniers (${cartDrafts.length})` },
            ].map((pane) => (
              <button
                key={pane.id}
                type="button"
                onClick={() => setMobilePane(pane.id)}
                className={`min-h-[40px] flex-1 rounded-lg px-2.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                  mobilePane === pane.id
                    ? 'bg-[#082F56] text-white'
                    : 'text-[#5F6C64] dark:text-[#94A199]'
                }`}
              >
                {pane.label}
              </button>
            ))}
          </div>

          {/* Tablet left-pane switcher: always keep Cart visible alongside either Catalog or Drafts */}
          <div className="hidden md:flex lg:hidden items-center gap-2">
            {[
              { id: 'catalog' as const, label: 'Catalogue articles' },
              { id: 'tickets' as const, label: `Paniers sauvegardés (${cartDrafts.length})` },
            ].map((pane) => {
              const active = mobilePane === 'cart' ? pane.id === 'catalog' : mobilePane === pane.id;
              return (
                <button
                  key={pane.id}
                  type="button"
                  onClick={() => setMobilePane(pane.id)}
                  className={`min-h-[38px] rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#082F56] text-white'
                      : 'border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] text-[#5F6C64] dark:text-[#94A199]'
                  }`}
                >
                  {pane.label}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
          <div className={`min-w-0 ${mobilePane === 'tickets' ? 'block md:col-span-7 lg:block lg:col-span-12 lg:order-3' : 'hidden lg:block lg:col-span-12 lg:order-3'}`}>
            <section className="h-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-3 space-y-3">
              <div className="space-y-1">
                <h2 className="text-sm font-semibold">Tickets de caisse</h2>
                <p className="text-[11px] text-[#5F6C64] dark:text-[#94A199]">{cartDrafts.length} brouillon(s) sauvegardé(s)</p>
              </div>
              <div className="flex gap-2 lg:flex-col">
                <button type="button" disabled={draftBusy || !cart.length} onClick={() => void suspendCurrentTicket()} className="flex-1 rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-2 py-2 text-xs font-semibold disabled:opacity-40">{draftBusy ? 'Sauvegarde…' : 'Suspendre'}</button>
                <button type="button" disabled={draftBusy} onClick={() => void startNewTicket()} className="flex-1 rounded-lg bg-[#082F56] px-2 py-2 text-xs font-semibold text-white disabled:opacity-40">Nouveau</button>
              </div>
              <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#F9F7F2] dark:bg-[#121714] p-1 text-[11px]">
                <button type="button" onClick={() => setTicketFilter('open')} className={`rounded-md py-1 font-semibold ${ticketFilter === 'open' ? 'bg-white dark:bg-[#1B221E] text-[#082F56] shadow-xs' : 'text-[#5F6C64]'}`}>
                  En cours ({openDrafts.length})
                </button>
                <button type="button" onClick={() => setTicketFilter('parked')} className={`rounded-md py-1 font-semibold ${ticketFilter === 'parked' ? 'bg-white dark:bg-[#1B221E] text-[#082F56] shadow-xs' : 'text-[#5F6C64]'}`}>
                  Susp. ({parkedDrafts.length})
                </button>
                <button type="button" onClick={() => setTicketFilter('paid')} className={`rounded-md py-1 font-semibold ${ticketFilter === 'paid' ? 'bg-white dark:bg-[#1B221E] text-[#082F56] shadow-xs' : 'text-[#5F6C64]'}`}>
                  Payés ({storeSales.length})
                </button>
              </div>
              {ticketFilter === 'paid' ? (
                storeSales.length > 0 ? (
                  <div className="flex gap-2 overflow-x-auto pb-1 lg:max-h-[60vh] lg:flex-col lg:overflow-y-auto lg:overflow-x-hidden">
                    {storeSales.slice(0, 20).map((sale) => (
                      <button
                        key={sale.id}
                        type="button"
                        onClick={() => setLastReceipt(sale)}
                        className="min-w-[175px] shrink-0 rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-3 py-2 text-left text-xs hover:border-[#082F56] lg:w-full lg:min-w-0"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono-tabular font-semibold truncate">{sale.receiptNumber}</span>
                          <span className="font-mono-tabular font-bold text-[#082F56]">{formatMoneyDzd(sale.totalMinor)}</span>
                        </div>
                        <span className="mt-0.5 block truncate text-[#5F6C64] dark:text-[#94A199]">{sale.customerName || 'Client comptoir'}</span>
                        <span className="block text-[11px] text-[#5F6C64] dark:text-[#94A199]">
                          Payé · {new Date(sale.finalizedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">Aucune vente finalisée.</p>
                )
              ) : visibleDrafts.length > 0 ? (
                <div className="flex gap-2 overflow-x-auto pb-1 lg:max-h-[60vh] lg:flex-col lg:overflow-y-auto lg:overflow-x-hidden">
                  {visibleDrafts.map((draft) => {
                    const isActive = draft.id === activeDraftId;
                    const draftTotalMinor = computeDraftTotalMinor(draft);
                    return (
                      <button
                        key={draft.id}
                        type="button"
                        disabled={draftBusy || (isActive && cart.length > 0)}
                        onClick={() => void resumeCartDraft(draft)}
                        className={`min-w-[175px] shrink-0 rounded-lg border px-3 py-2 text-left text-xs disabled:opacity-75 lg:w-full lg:min-w-0 ${
                          isActive
                            ? 'border-[#082F56] bg-[#082F56]/10 ring-1 ring-[#082F56]'
                            : 'border-[#D7D1C3] dark:border-[#2C3731] hover:border-[#082F56]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono-tabular text-[11px] text-[#5F6C64]">#{draft.id.slice(0, 6)}</span>
                          <span className="font-mono-tabular font-bold text-[#082F56]">{formatMoneyDzd(draftTotalMinor)}</span>
                        </div>
                        <span className="mt-0.5 block truncate font-semibold">{draft.customer_name || 'Client comptoir'}</span>
                        <span className="mt-0.5 block text-[11px] text-[#5F6C64] dark:text-[#94A199]">
                          {draft.status === 'parked' ? 'Suspendu' : 'En cours'} · {draft.items.reduce((sum, item) => sum + item.quantity, 0)} art. · {new Date(draft.updated_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                  {ticketFilter === 'parked' ? 'Aucun ticket suspendu.' : 'Aucun ticket en cours sauvegardé.'}
                </p>
              )}
            </section>
          </div>
          {/* Right: Product search and quick add — checkout stays in the main left pane */}
          <div className={`min-w-0 space-y-3 ${mobilePane !== 'tickets' ? 'block md:col-span-7 lg:block lg:col-span-4 lg:order-2' : 'hidden lg:block lg:col-span-4 lg:order-2'} ${mobilePane === 'cart' ? 'hidden md:block' : ''}`}>
            <div className="flex flex-col gap-2">
              <div className="flex flex-1 gap-2">
                <div className="relative flex-1 min-w-0">
                  <label htmlFor="pos-search" className="sr-only">
                    Recherche produit ou scan code-barres
                  </label>
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7870]" />
                  <input
                    ref={searchRef}
                    id="pos-search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value.toLocaleUpperCase())}
                    onKeyDown={handleSearchKeyDown}
                    autoCapitalize="characters"
                    autoCorrect="off"
                    spellCheck={false}
                    inputMode="search"
                    placeholder="SCANNER CODE-BARRES / QR OU RECHERCHER…"
                    className="min-h-[42px] w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] py-2.5 pl-9 pr-3 text-sm font-semibold uppercase tracking-wide focus:outline-none focus:ring-2 focus:ring-[#082F56]"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setScannerOpen(true)}
                  className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-3.5 py-2.5 text-xs font-semibold hover:border-[#082F56] whitespace-nowrap shrink-0"
                >
                  <ScanBarcode className="h-4 w-4 text-[#082F56]" />
                  <span>Scanner</span>
                </button>
              </div>
              <div className="flex flex-nowrap gap-1.5 overflow-x-auto no-scrollbar pb-1">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`min-h-[38px] rounded-xl px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      category === cat
                        ? 'bg-[#1D2420] text-white dark:bg-[#082F56]'
                        : 'bg-white dark:bg-[#161C19] border border-[#D7D1C3] dark:border-[#2C3731]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3">
              {filteredProducts.map((p) => {
                const stock = computeStockBalance(stockMovements, activeStore.warehouseId, p.id);
                const disabled = stock <= 0 && (isOnline || !p.allowOfflineSale);
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => addProduct(p)}
                    className="flex flex-col justify-between rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-3.5 sm:p-4 text-left hover:border-[#082F56] disabled:opacity-45 disabled:cursor-not-allowed transition-colors min-h-[112px]"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono-tabular text-[#5F6C64] dark:text-[#94A199]">
                        <span className="truncate">{p.sku}</span>
                        <span className="shrink-0">Stk {stock}</span>
                      </div>
                      <div className="text-sm font-semibold leading-snug line-clamp-2">{p.name}</div>
                    </div>
                    <div className="pt-3 font-mono-tabular text-base font-bold text-[#082F56] dark:text-[#FFD29A]">
                      {formatMoneyDzd(p.unitPriceMinor)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Main: Active cart and payment panel */}
          <aside className={`min-w-0 md:col-span-5 lg:col-span-8 lg:order-1 md:sticky md:top-20 rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-4 sm:p-5 flex-col justify-between space-y-4 ${mobilePane === 'cart' ? 'flex' : 'hidden md:flex'}`}>
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2 border-b border-[#E2DDD0] dark:border-[#26302B] pb-3">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <h2 className="text-base font-semibold">Ticket en cours</h2>
                  {draftBusy ? (
                    <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">· Sauvegarde…</span>
                  ) : hasUnsavedChanges ? (
                    <span className="text-[11px] font-medium text-[#5F6C64] dark:text-[#94A199]">· Non sauvegardé</span>
                  ) : activeDraftId ? (
                    <span className="text-[11px] font-medium text-[#082F56] dark:text-[#FFD29A]">· Sauvegardé v{activeDraftVersion}</span>
                  ) : null}
                </div>
                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setAbandonConfirmOpen(true)}
                    disabled={draftBusy || isSubmitting}
                    className="min-h-[34px] inline-flex items-center gap-1 text-xs text-red-600 hover:underline disabled:opacity-40 whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Vider
                  </button>
                )}
              </div>

              {cart.length === 0 ? (
                <p className="py-8 text-center text-sm text-[#5F6C64] dark:text-[#94A199]">
                  Sélectionnez un article à gauche ou scannez un code-barres.
                </p>
              ) : (
                <ul className="divide-y divide-[#F0ECE2] dark:divide-[#222B26] max-h-60 overflow-y-auto">
                  {cart.map((item) => (
                    <li key={item.product.id} className="py-2.5 flex items-center justify-between gap-2 text-sm">
                      <div className="min-w-0">
                        <div className="font-medium truncate">{item.product.name}</div>
                        <div className="font-mono-tabular text-xs text-[#5F6C64] dark:text-[#94A199]">
                          {formatMoneyDzd(item.product.unitPriceMinor)}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          aria-label={`Diminuer ${item.product.name}`}
                          onClick={() => updateQty(item.product.id, item.quantity - 1)}
                          className="h-9 w-9 flex items-center justify-center rounded-lg border border-[#D7D1C3] dark:border-[#2C3731]"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="font-mono-tabular w-6 text-center text-xs font-semibold">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          aria-label={`Augmenter ${item.product.name}`}
                          onClick={() => updateQty(item.product.id, item.quantity + 1)}
                          className="h-9 w-9 flex items-center justify-center rounded-lg border border-[#D7D1C3] dark:border-[#2C3731]"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="space-y-3 border-t border-[#E2DDD0] dark:border-[#26302B] pt-4">
              <div className="grid grid-cols-1 min-[380px]:grid-cols-2 gap-2">
                <div>
                  <label htmlFor="pos-customer" className="block text-[11px] font-medium mb-1">
                    Client (optionnel)
                  </label>
                  <input
                    id="pos-customer"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Comptoir"
                    className="min-h-[38px] w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="pos-discount" className="block text-[11px] font-medium mb-1">
                    Remise (DZD)
                  </label>
                  <input
                    id="pos-discount"
                    type="number"
                    min={0}
                    value={discountDzd}
                    onChange={(e) => setDiscountDzd(e.target.value)}
                    className="min-h-[38px] w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-2.5 py-1.5 font-mono-tabular text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {(['cash', 'card', 'mixed'] as const).map((method) => (
                  <button
                    key={method}
                    type="button"
                    onClick={() => {
                      setPaymentMethod(method);
                      if (method === 'mixed' && !mixedCashDzd.trim() && !mixedCardDzd.trim() && totalMinor > 0) {
                        const defaultCash = Math.floor(totalMinor / 2);
                        setMixedCashDzd(String(defaultCash / 100));
                        setMixedCardDzd(String((totalMinor - defaultCash) / 100));
                      }
                    }}
                    className={`min-h-[38px] rounded-lg py-2 text-xs font-medium border ${
                      paymentMethod === method
                        ? 'border-[#082F56] bg-[#082F56]/10 text-[#082F56] dark:text-[#FFD29A]'
                        : 'border-[#D7D1C3] dark:border-[#2C3731]'
                    }`}
                  >
                    {method === 'cash' ? 'Espèces' : method === 'card' ? 'Carte' : 'Mixte'}
                  </button>
                ))}
              </div>

              {paymentMethod === 'cash' && (
                <div>
                  <label htmlFor="pos-tendered" className="block text-[11px] font-medium mb-1">
                    Montant reçu (DZD — vide = exact)
                  </label>
                  <input
                    id="pos-tendered"
                    type="number"
                    min={0}
                    value={tenderedDzd}
                    onChange={(e) => setTenderedDzd(e.target.value)}
                    placeholder={String(totalMinor / 100)}
                    className="min-h-[40px] w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-2.5 py-1.5 font-mono-tabular text-sm"
                  />
                </div>
              )}

              {paymentMethod === 'mixed' && (
                <div className="space-y-1.5">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="pos-mixed-cash" className="block text-[11px] font-medium mb-1">
                        Part espèces (DZD)
                      </label>
                      <input
                        id="pos-mixed-cash"
                        type="number"
                        min={0}
                        step="0.01"
                        value={mixedCashDzd}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setMixedCashDzd(raw);
                          const parsed = Number(raw);
                          if (Number.isFinite(parsed) && parsed >= 0) {
                            const cashMinor = Math.round(parsed * 100);
                            if (cashMinor <= totalMinor) {
                              setMixedCardDzd(String((totalMinor - cashMinor) / 100));
                            }
                          }
                        }}
                        className="min-h-[40px] w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-2.5 py-1.5 font-mono-tabular text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="pos-mixed-card" className="block text-[11px] font-medium mb-1">
                        Part carte (DZD)
                      </label>
                      <input
                        id="pos-mixed-card"
                        type="number"
                        min={0}
                        step="0.01"
                        value={mixedCardDzd}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setMixedCardDzd(raw);
                          const parsed = Number(raw);
                          if (Number.isFinite(parsed) && parsed >= 0) {
                            const cardMinor = Math.round(parsed * 100);
                            if (cardMinor <= totalMinor) {
                              setMixedCashDzd(String((totalMinor - cardMinor) / 100));
                            }
                          }
                        }}
                        className="min-h-[40px] w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-2.5 py-1.5 font-mono-tabular text-sm"
                      />
                    </div>
                  </div>
                  {(() => {
                    const c = Math.round((Number(mixedCashDzd) || 0) * 100);
                    const k = Math.round((Number(mixedCardDzd) || 0) * 100);
                    const diff = totalMinor - (c + k);
                    return diff !== 0 ? (
                      <p className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                        Écart de ventilation : {diff > 0 ? `${formatMoneyDzd(diff)} restant` : `${formatMoneyDzd(-diff)} en trop`}
                      </p>
                    ) : (
                      <p className="text-[11px] text-[#2F684E] dark:text-emerald-300">
                        Ventilation équilibrée · espèces comptées dans le tiroir.
                      </p>
                    );
                  })()}
                </div>
              )}

              <div className="rounded-2xl border border-[#082F56]/25 bg-[#082F56]/5 dark:bg-[#082F56]/15 px-4 py-3.5">
                <div className="text-xs font-semibold uppercase tracking-wide text-[#5F6C64] dark:text-[#B8C6BD]">Montant à payer</div>
                <div className="mt-1 font-mono-tabular text-3xl sm:text-4xl xl:text-5xl font-extrabold leading-none tracking-tight text-[#1D2420] dark:text-white tabular-nums truncate">
                  {formatMoneyDzd(totalMinor)}
                </div>
                <div className="mt-2 flex items-center justify-between text-xs text-[#5F6C64] dark:text-[#B8C6BD]">
                  <span>{cart.reduce((sum, item) => sum + item.quantity, 0)} article(s)</span>
                  <span>Sous-total {formatMoneyDzd(subtotalMinor)}</span>
                </div>
                <div className="flex items-center justify-between text-xs text-[#5F6C64] dark:text-[#B8C6BD]">
                  <span>TVA incluse · taux article actuel</span>
                  <span className="font-mono-tabular">{formatMoneyDzd(taxMinorPreview)}</span>
                </div>
              </div>

              <button
                type="button"
                disabled={cart.length === 0 || isSubmitting}
                onClick={handleCheckout}
                className="min-h-[46px] w-full rounded-xl bg-[#FF8500] px-4 py-3 text-sm font-semibold text-[#061F3A] hover:bg-[#E97800] disabled:opacity-40 transition-colors"
              >
                {isSubmitting ? 'Enregistrement sécurisé…' : `${t.posPayNow} (F2) · ${formatMoneyDzd(totalMinor)}`}
              </button>
            </div>
          </aside>
        </div>
        </>
      )}

      {/* Receipt Modal (80mm Thermal Print Ready) */}
      {lastReceipt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4" role="dialog" aria-modal="true" aria-label={`Ticket ${lastReceipt.receiptNumber}`}>
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between no-print">
              <div className="flex items-center gap-2 font-semibold">
                <Printer className="h-4 w-4 text-[#082F56]" />
                <span>Ticket {lastReceipt.receiptNumber}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#082F56] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#061F3A]"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>Imprimer 80 mm</span>
                </button>
                <button type="button" aria-label="Fermer le ticket" onClick={() => setLastReceipt(null)} className="rounded-lg p-1.5 hover:bg-[#F3EFE5] dark:hover:bg-[#1F2722]">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="printable-receipt-80mm rounded-xl bg-[#F9F7F2] dark:bg-[#121714] p-4 font-mono-tabular text-xs space-y-2">
              <div className="text-center border-b border-dashed border-[#D7D1C3] dark:border-[#2C3731] pb-2 space-y-1">
                {brand.showLogoOnReceipt && (
                  <BrandLogo
                    logoUrl={brand.logoUrl}
                    forceFounder={isFounderBrandedShopName(brand.shopName)}
                    variant="icon"
                    alt={`Logo ${brand.shopName}`}
                    className="mx-auto h-11 w-11 rounded-lg object-contain bg-white p-0.5 border border-[#E2DDD0]"
                  />
                )}
                <div className="font-bold text-sm uppercase">{brand.shopName}</div>
                {brand.receiptHeaderNote && <div className="text-[11px]">{brand.receiptHeaderNote}</div>}
                <div>
                  {activeStore.name} · {brand.address ? `${brand.address}, ` : ''}{activeStore.wilaya}
                </div>
                <div>Tél : {brand.phone || activeStore.phone}</div>
                {(brand.nif || brand.rc) && (
                  <div className="text-[10px] opacity-80">
                    {brand.nif ? `NIF ${brand.nif}` : ''}
                    {brand.nif && brand.rc ? ' · ' : ''}
                    {brand.rc ? `RC ${brand.rc}` : ''}
                  </div>
                )}
              </div>
              <div className="flex justify-between">
                <span>Ticket</span>
                <span>{lastReceipt.receiptNumber}</span>
              </div>
              <div className="flex justify-between">
                <span>Date</span>
                <span>{new Date(lastReceipt.finalizedAt).toLocaleString('fr-FR')}</span>
              </div>
              <div className="flex justify-between">
                <span>Caissier</span>
                <span>{lastReceipt.cashierName}</span>
              </div>
              {lastReceipt.customerName && (
                <div className="flex justify-between">
                  <span>Client</span>
                  <span>{lastReceipt.customerName}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span>Statut</span>
                <span>FINALISÉE (IMMUABLE)</span>
              </div>
              <div className="border-t border-dashed border-[#D7D1C3] dark:border-[#2C3731] my-2 pt-2 space-y-1">
                {lastReceipt.lines.map((l) => (
                  <div key={l.id} className="flex justify-between gap-2">
                    <span className="truncate">{l.quantity}× {l.snapshotName}</span>
                    <span className="shrink-0">{formatMoneyDzd(l.lineTotalMinor)}</span>
                  </div>
                ))}
              </div>
              {lastReceipt.discountMinor > 0 && (
                <div className="flex justify-between">
                  <span>Remise</span>
                  <span>-{formatMoneyDzd(lastReceipt.discountMinor)}</span>
                </div>
              )}
              <div className="flex justify-between text-[11px] opacity-80">
                <span>Dont TVA (taux effectifs)</span>
                <span>{formatMoneyDzd(lastReceipt.taxMinor)}</span>
              </div>
              <div className="border-t border-dashed border-[#D7D1C3] dark:border-[#2C3731] pt-2 flex justify-between font-bold text-sm">
                <span>TOTAL TTC</span>
                <span>{formatMoneyDzd(lastReceipt.totalMinor)}</span>
              </div>
              <div className="flex justify-between">
                <span>Règlement ({lastReceipt.paymentMethod})</span>
                <span>{formatMoneyDzd(lastReceipt.amountTenderedMinor)}</span>
              </div>
              {lastReceipt.paymentMethod === 'mixed' && (() => {
                const split = resolveMixedPaymentSplit(lastReceipt);
                return split.reconciled ? (
                  <>
                    <div className="flex justify-between text-[11px] opacity-80 pl-2">
                      <span>— Part espèces</span>
                      <span>{formatMoneyDzd(split.cashMinor)}</span>
                    </div>
                    <div className="flex justify-between text-[11px] opacity-80 pl-2">
                      <span>— Part carte</span>
                      <span>{formatMoneyDzd(split.cardMinor)}</span>
                    </div>
                  </>
                ) : (
                  <div className="text-[11px] text-amber-700 dark:text-amber-300">
                    Ventilation espèces / carte non renseignée (vente historique).
                  </div>
                );
              })()}
              {lastReceipt.changeDueMinor > 0 && (
                <div className="flex justify-between">
                  <span>Monnaie rendue</span>
                  <span>{formatMoneyDzd(lastReceipt.changeDueMinor)}</span>
                </div>
              )}
              <div className="border-t border-dashed border-[#D7D1C3] dark:border-[#2C3731] pt-2 text-center text-[10px] opacity-75">
                {brand.receiptFooterNote || 'Merci de votre visite · Document immuable'}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Close Session Modal with Expected Cash & Z-Report Generation */}
      {closingModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4" role="dialog" aria-modal="true" aria-label="Clôture de caisse">
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5 sm:p-6 space-y-4">
            <h3 className="text-lg font-semibold">Clôture Z de caisse</h3>
            <div className="rounded-xl bg-[#F9F7F2] dark:bg-[#121714] p-3.5 text-xs space-y-1.5 font-mono-tabular">
              <div className="flex justify-between">
                <span>Fond d’ouverture</span>
                <span>{formatMoneyDzd(liveZPreview.openingCashMinor)}</span>
              </div>
              <div className="flex justify-between">
                <span>Ventes espèces ({liveZPreview.ticketCount} ticket(s))</span>
                <span>{formatMoneyDzd(liveZPreview.cashSalesMinor)}</span>
              </div>
              {liveZPreview.mixedCashPartMinor > 0 && (
                <div className="flex justify-between text-[11px] opacity-80 pl-2">
                  <span>dont part espèces (mixte)</span>
                  <span>{formatMoneyDzd(liveZPreview.mixedCashPartMinor)}</span>
                </div>
              )}
              {liveZPreview.unreconciledMixedCount > 0 && (
                <div className="rounded-lg bg-amber-50 dark:bg-amber-950/40 px-2 py-1 text-[11px] text-amber-800 dark:text-amber-200">
                  {liveZPreview.unreconciledMixedCount} vente(s) mixte(s) non ventilée(s) ({formatMoneyDzd(liveZPreview.mixedSalesMinor)}) exclue(s) des espèces attendues.
                </div>
              )}
              <div className="flex justify-between font-bold border-t border-[#E2DDD0] dark:border-[#26302B] pt-1.5">
                <span>Total attendu en tiroir</span>
                <span>{formatMoneyDzd(liveZPreview.expectedCashMinor)}</span>
              </div>
              <div className={`flex justify-between font-bold ${liveVariancePreview === 0 ? 'text-[#082F56]' : 'text-red-600'}`}>
                <span>Écart estimé</span>
                <span>{liveVariancePreview > 0 ? '+' : ''}{formatMoneyDzd(liveVariancePreview)}</span>
              </div>
            </div>
            <div>
              <label htmlFor="closing-cash" className="block text-xs font-medium mb-1">
                Montant compté en tiroir (DZD)
              </label>
              <input
                id="closing-cash"
                type="number"
                min={0}
                value={closingInputDzd}
                onChange={(e) => setClosingInputDzd(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-sm"
              />
            </div>
            <div>
              <label htmlFor="closing-note" className="block text-xs font-medium mb-1">
                Justification écart {liveVariancePreview !== 0 ? '(obligatoire)' : '(optionnel)'}
              </label>
              <input
                id="closing-note"
                value={varianceNote}
                onChange={(e) => setVarianceNote(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-sm"
              />
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setClosingModalOpen(false)}
                className="min-h-[40px] rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] px-4 py-2 text-xs font-medium"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() => {
                  if (isSubmitting) return;
                  if (liveVariancePreview !== 0 && !varianceNote.trim()) {
                    setErrorMsg('Une justification est requise lorsqu’il y a un écart de caisse.');
                    return;
                  }
                  const closingMinor = Math.round((Number(closingInputDzd) || 0) * 100);
                  const zReport = computeSessionZReport(
                    {
                      ...session,
                      status: 'closed',
                      closingCashMinor: closingMinor,
                      closedAt: new Date().toISOString(),
                    },
                    sales,
                  );
                  setIsSubmitting(true);
                  void onCloseSession(closingMinor, varianceNote.trim() || undefined)
                    .then(() => {
                      setClosingModalOpen(false);
                      setClosedZReport(zReport);
                    })
                    .catch((err: unknown) => {
                      setErrorMsg(err instanceof Error ? err.message : 'Clôture de caisse impossible.');
                    })
                    .finally(() => setIsSubmitting(false));
                }}
                disabled={isSubmitting}
                className="min-h-[40px] rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white"
              >
                Confirmer &amp; Générer Ticket Z
              </button>
            </div>
          </div>
        </div>
      )}

      {scannerOpen && (
        <BarcodeScannerModal
          products={products}
          onScanMatch={(product) => addProduct(product)}
          onClose={() => setScannerOpen(false)}
        />
      )}

      {abandonConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4" role="dialog" aria-modal="true" aria-label="Confirmer l’abandon du ticket">
          <div className="w-full max-w-sm max-h-[90vh] overflow-y-auto rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5 sm:p-6 space-y-4">
            <h3 className="text-base font-semibold">Abandonner ce ticket ?</h3>
            <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">
              Les {cart.reduce((sum, item) => sum + item.quantity, 0)} article(s) seront retirés du ticket en cours{activeDraftId ? ' et le brouillon serveur sera annulé' : ''}.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAbandonConfirmOpen(false)}
                className="min-h-[40px] rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] px-4 py-2 text-xs font-medium"
              >
                Garder
              </button>
              <button
                type="button"
                disabled={draftBusy}
                onClick={() => void abandonCurrentDraft()}
                className="min-h-[40px] rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {draftBusy ? 'Annulation…' : 'Confirmer l’abandon'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Compensatory Return Modal */}
      {returnSale && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4" role="dialog" aria-modal="true">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setErrorMsg(null);
              try {
                onInitiateReturn({
                  saleId: returnSale.id,
                  productId: returnProductId,
                  quantity: returnQty,
                  reason: returnReason,
                });
                setReturnSale(null);
                setReturnReason('');
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : 'Erreur retour.');
              }
            }}
            className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5 sm:p-6 space-y-4"
          >
            <h3 className="text-lg font-semibold">Retour sur vente {returnSale.receiptNumber}</h3>
            <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">
              Crée un document compensatoire séparé sans modifier la vente d’origine.
            </p>
            <div>
              <label htmlFor="pos-ret-prod" className="block text-xs font-medium mb-1">
                Article
              </label>
              <select
                id="pos-ret-prod"
                value={returnProductId}
                onChange={(e) => setReturnProductId(e.target.value)}
                className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-sm"
              >
                {returnSale.lines.map((l) => (
                  <option key={l.productId} value={l.productId}>
                    {l.snapshotName} (qté vendue : {l.quantity})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="pos-ret-qty" className="block text-xs font-medium mb-1">
                Quantité retournée
              </label>
              <input
                id="pos-ret-qty"
                type="number"
                min={1}
                value={returnQty}
                onChange={(e) => setReturnQty(Number(e.target.value))}
                className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="pos-ret-reason" className="block text-xs font-medium mb-1">
                Motif *
              </label>
              <input
                id="pos-ret-reason"
                required
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value)}
                className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReturnSale(null)}
                className="rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] px-4 py-2 text-xs font-medium"
              >
                Annuler
              </button>
              <button type="submit" className="rounded-xl bg-[#082F56] px-4 py-2 text-xs font-semibold text-white">
                Créer le retour
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

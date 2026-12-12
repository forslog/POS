import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Lock, Minus, Plus, Printer, RotateCcw, ScanBarcode, Search, Trash2, X } from 'lucide-react';
import { computeSessionZReport, type SessionZReport } from '../domain/reports';
import {
  attemptMutateFinalizedSale,
  computeStockBalance,
  formatMoneyDzd,
  hasPermission,
  resolveAssetUrl,
  resolveProductFromScan,
} from '../domain/rules';
import { DEFAULT_SHOP_CONFIG } from '../domain/defaults';
import { supabase } from '../auth/supabase';
import type { Json } from '../lib/database.types';
import { BarcodeScannerModal } from './BarcodeScannerModal';
import type { PosBottomAction } from './RoleBottomBar';
import { ZReportModal } from './ZReportModal';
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
  const receiptLogoSrc = brand.showLogoOnReceipt ? resolveAssetUrl(brand.logoUrl) : undefined;
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('Tous');
  const [cart, setCart] = useState<PosCartItem[]>([]);
  const [cartDrafts, setCartDrafts] = useState<PosCartDraft[]>([]);
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  const [activeDraftVersion, setActiveDraftVersion] = useState(0);
  const [draftBusy, setDraftBusy] = useState(false);
  const pendingDraftKeyRef = useRef<string | null>(null);
  const lastSavedDraftSignatureRef = useRef('');
  const attemptedDraftSignatureRef = useRef('');
  const draftSessionScopeRef = useRef<string | null>(null);
  const [discountDzd, setDiscountDzd] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'card' | 'mixed'>('cash');
  const [tenderedDzd, setTenderedDzd] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const pendingSaleRef = useRef<{ signature: string; key: string; draftId: string; draftVersion: number } | null>(null);
  const [lastReceipt, setLastReceipt] = useState<Sale | null>(null);
  const [showHistory, setShowHistory] = useState(false);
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
    const sessionScope = session?.id ?? null;
    if (draftSessionScopeRef.current !== sessionScope) {
      draftSessionScopeRef.current = sessionScope;
      setCart([]);
      setDiscountDzd('0');
      setTenderedDzd('');
      setCustomerName('');
      setPaymentMethod('cash');
      setActiveDraftId(null);
      setActiveDraftVersion(0);
      pendingDraftKeyRef.current = null;
      pendingSaleRef.current = null;
      lastSavedDraftSignatureRef.current = '';
      attemptedDraftSignatureRef.current = '';
    }
    if (!session || session.status !== 'open') {
      setCartDrafts([]);
      setCart([]);
      setActiveDraftId(null);
      setActiveDraftVersion(0);
      pendingDraftKeyRef.current = null;
      pendingSaleRef.current = null;
      lastSavedDraftSignatureRef.current = '';
      attemptedDraftSignatureRef.current = '';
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
  }, [session?.id, session?.status, session?.organizationId, session?.storeId, session?.registerId]);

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
  // Match the server exactly: allocate the discount by gross line value in product-id order,
  // then extract inclusive VAT from each discounted line using its snapshotted current rate.
  const taxMinorPreview = useMemo(() => {
    const lines = cart.map((item) => ({
      product: item.product,
      gross: Math.round(item.product.unitPriceMinor * item.quantity),
    })).sort((a, b) => a.product.id.localeCompare(b.product.id));
    const grossSubtotal = lines.reduce((sum, line) => sum + line.gross, 0);
    if (grossSubtotal <= 0) return 0;
    const allocatedDiscount = Math.min(discountMinor, grossSubtotal);
    const baseDiscounts = lines.map((line) => Math.floor(allocatedDiscount * line.gross / grossSubtotal));
    const remainder = allocatedDiscount - baseDiscounts.reduce((sum, value) => sum + value, 0);
    return lines.reduce((sum, line, index) => {
      const lineDiscount = baseDiscounts[index] + (index < remainder ? 1 : 0);
      const net = Math.max(0, line.gross - lineDiscount);
      const rate = Math.max(0, Math.min(10000, line.product.taxBps));
      return sum + Math.round((net * rate) / (10000 + rate));
    }, 0);
  }, [cart, discountMinor]);

  const storeSales = useMemo(
    () => sales.filter((s) => s.storeId === activeStore.id),
    [sales, activeStore.id],
  );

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

  useEffect(() => {
    if (!session || session.status !== 'open' || !isOnline || (!cart.length && !activeDraftId)) return;
    const signature = currentCartSignature();
    if (signature === lastSavedDraftSignatureRef.current || signature === attemptedDraftSignatureRef.current) return;
    const timer = window.setTimeout(() => {
      if (draftBusy) return;
      attemptedDraftSignatureRef.current = signature;
      void saveCurrentDraft('open').then((saved) => {
        if (saved) lastSavedDraftSignatureRef.current = signature;
      });
    }, 650);
    return () => window.clearTimeout(timer);
  }, [cart, discountDzd, paymentMethod, tenderedDzd, customerName, session?.id, session?.status, isOnline, showHistory, activeDraftId, draftBusy]);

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

  // Keep the visible HID scanner/search field focused whenever the cashier is not editing another form field.
  useEffect(() => {
    if (scannerOpen || showHistory || session?.status !== 'open') return;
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
  }, [cart, scannerOpen, showHistory, session?.status]);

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
    setCart((prev) => {
      const existing = prev.find((i) => i.product.id === product.id);
      if (existing) {
        return prev.map((i) => (i.product.id === product.id ? { ...i, quantity: i.quantity + 1 } : i));
      }
      return [...prev, { product, quantity: 1 }];
    });
  }, []);

  async function saveCurrentDraft(status: 'open' | 'parked'): Promise<{ id: string; version: number } | null> {
    if (!session || session.status !== 'open' || (!cart.length && !activeDraftId)) return null;
    if (!isOnline) {
      setErrorMsg('Connexion requise pour sauvegarder le ticket sur Supabase.');
      return null;
    }
    if (draftBusy) return null;
    setDraftBusy(true);
    setErrorMsg(null);
    const tenderedMinor = tenderedDzd.trim() ? Math.round(Number(tenderedDzd) * 100) : totalMinor;
    const saveSignature = currentCartSignature();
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
    if (activeDraftId) {
      request.draft_id = activeDraftId;
      request.expected_version = activeDraftVersion;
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
      setActiveDraftId(saved.id);
      setActiveDraftVersion(saved.version);
      pendingDraftKeyRef.current = null;
      setCartDrafts((previous) => [saved, ...previous.filter((draft) => draft.id !== saved.id)]);
      lastSavedDraftSignatureRef.current = saveSignature;
      return { id: saved.id, version: saved.version };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Sauvegarde du ticket impossible.';
      if (message.includes('cart_draft_idempotency_key_collision') && !activeDraftId && pendingDraftKeyRef.current) {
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
            setActiveDraftId(existing.id);
            setActiveDraftVersion(existing.version);
            setCartDrafts((previous) => [existing, ...previous.filter((draft) => draft.id !== existing.id)]);
            pendingDraftKeyRef.current = null;
            // Preserve the unsaved local edit. The cashier can explicitly save or retry checkout
            // against the recovered version; never overwrite another device's update silently.
            lastSavedDraftSignatureRef.current = saveSignature;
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
    }
  }

  async function clearActiveTicketState() {
    setCart([]);
    setDiscountDzd('0');
    setTenderedDzd('');
    setCustomerName('');
    setPaymentMethod('cash');
    setActiveDraftId(null);
    setActiveDraftVersion(0);
    pendingDraftKeyRef.current = null;
    pendingSaleRef.current = null;
    lastSavedDraftSignatureRef.current = '';
    attemptedDraftSignatureRef.current = '';
  }

  async function suspendCurrentTicket() {
    if (!cart.length) return;
    const saved = await saveCurrentDraft('parked');
    if (saved) await clearActiveTicketState();
  }

  async function startNewTicket() {
    if (cart.length) {
      const saved = await saveCurrentDraft('parked');
      if (!saved) return;
    } else if (activeDraftId) {
      await abandonCurrentDraft();
      return;
    }
    await clearActiveTicketState();
  }

  async function resumeCartDraft(draft: PosCartDraft) {
    if (!session || draftBusy || (draft.id === activeDraftId && cart.length > 0)) return;
    if (cart.length) {
      const saved = await saveCurrentDraft('parked');
      if (!saved) return;
    }
    pendingSaleRef.current = null;
    setDraftBusy(true);
    setErrorMsg(null);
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
      setActiveDraftId(resumed.id);
      setActiveDraftVersion(resumed.version);
      pendingDraftKeyRef.current = null;
      lastSavedDraftSignatureRef.current = JSON.stringify({
        items: nextCart.map(({ product, quantity }) => [product.id, quantity]),
        discountMinor: resumed.discount_minor,
        paymentMethod: resumed.payment_method,
        tenderedMinor: resumed.amount_tendered_minor || Math.max(0, nextCart.reduce((sum, item) => sum + item.product.unitPriceMinor * item.quantity, 0) - resumed.discount_minor),
        customer: resumed.customer_name.trim() || undefined,
      });
      attemptedDraftSignatureRef.current = '';
      setCartDrafts((previous) => [resumed, ...previous.filter((item) => item.id !== resumed.id)]);
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'Reprise du ticket impossible.');
    } finally {
      setDraftBusy(false);
    }
  }

  async function abandonCurrentDraft() {
    if (activeDraftId && session) {
      setDraftBusy(true);
      try {
        const { error } = await supabase.rpc('pos_transition_cart_draft', {
          p_organization_id: session.organizationId,
          p_draft_id: activeDraftId,
          p_expected_version: activeDraftVersion,
          p_status: 'cancelled',
        });
        if (error) throw new Error(error.message);
        setCartDrafts((previous) => previous.filter((draft) => draft.id !== activeDraftId));
      } catch (error) {
        setErrorMsg(error instanceof Error ? error.message : 'Abandon du ticket impossible.');
        setDraftBusy(false);
        return;
      }
      setDraftBusy(false);
    }
    setCart([]);
    setDiscountDzd('0');
    setTenderedDzd('');
    setCustomerName('');
    setPaymentMethod('cash');
    setActiveDraftId(null);
    setActiveDraftVersion(0);
    pendingDraftKeyRef.current = null;
    pendingSaleRef.current = null;
    lastSavedDraftSignatureRef.current = '';
    attemptedDraftSignatureRef.current = '';
  }

  function updateQty(productId: string, qty: number) {
    if (qty <= 0) {
      setCart((prev) => prev.filter((i) => i.product.id !== productId));
      return;
    }
    setCart((prev) => prev.map((i) => (i.product.id === productId ? { ...i, quantity: qty } : i)));
  }

  function handleSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter' || !query.trim()) return;
    e.preventDefault();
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
    setIsSubmitting(true);
    const tenderedMinor = tenderedDzd.trim()
      ? Math.round(Number(tenderedDzd) * 100)
      : totalMinor;
    const customer = customerName.trim() || undefined;
    const signature = currentCartSignature();
    if (!pendingSaleRef.current || pendingSaleRef.current.signature !== signature) {
      const persistedDraft = await saveCurrentDraft('open');
      if (!persistedDraft) {
        setIsSubmitting(false);
        return;
      }
      const randomPart = typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      pendingSaleRef.current = {
        signature,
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
      setCustomerName('');
      setActiveDraftId(null);
      setActiveDraftVersion(0);
      pendingDraftKeyRef.current = null;
      lastSavedDraftSignatureRef.current = '';
      attemptedDraftSignatureRef.current = '';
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
    if (draftBusy) {
      setErrorMsg('Attendez la fin de la sauvegarde du ticket avant de clôturer la caisse.');
      return;
    }
    if (cart.length > 0 || cartDrafts.length > 0) {
      setErrorMsg('Suspendez, encaissez ou abandonnez tous les tickets ouverts avant la clôture de caisse.');
      return;
    }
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
              className="w-full rounded-xl bg-[#1D2420] dark:bg-[#2F684E] px-4 py-3 text-sm font-semibold text-white hover:opacity-95"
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
    <div className="mx-auto max-w-[1440px] px-4 py-4 sm:px-6 space-y-4">
      {/* Compact POS Session Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-4">
          <span className="font-semibold">{activeStore.name} · {activeStore.registerId}</span>
          <span className="text-[#5F6C64] dark:text-[#94A199]">
            Caissier : {actor.displayName} (plafond remise {(actor.maxDiscountBps / 100).toFixed(0)}%)
          </span>
          <span className="font-mono-tabular text-[#5F6C64] dark:text-[#94A199]">
            Fond : {formatMoneyDzd(session.openingCashMinor)}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowHistory(!showHistory)}
            className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-3 py-1.5 font-medium hover:bg-[#F3EFE5] dark:hover:bg-[#1F2722]"
          >
            {showHistory ? 'Retour caisse' : `Tickets (${storeSales.length})`}
          </button>
          <button
            type="button"
            onClick={openCloseSessionModal}
            className="rounded-lg border border-red-300 dark:border-red-900 px-3 py-1.5 font-medium text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30"
          >
            {t.posCloseSession}
          </button>
        </div>
      </div>



      {errorMsg && (
        <div role="alert" className="rounded-xl border border-red-300 bg-red-50 dark:bg-red-950/40 dark:border-red-900 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {errorMsg}
        </div>
      )}

      {showHistory ? (
        <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold">Ventes finalisées du magasin</h2>
              <p className="text-xs text-[#5F6C64] dark:text-[#94A199] flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5" />
                <span>{t.immutableNotice}</span>
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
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
                {storeSales.map((s) => (
                  <tr key={s.id}>
                    <td className="py-3 pr-4 font-mono-tabular font-semibold">{s.receiptNumber}</td>
                    <td className="py-3 pr-4">{s.cashierName}</td>
                    <td className="py-3 pr-4 capitalize">{s.paymentMethod}</td>
                    <td className="py-3 pr-4 text-xs">{s.syncState}</td>
                    <td className="py-3 pr-4 text-right font-mono-tabular font-semibold">
                      {formatMoneyDzd(s.totalMinor)}
                    </td>
                    <td className="py-3 text-right space-x-2">
                      <button
                        type="button"
                        onClick={() => setLastReceipt(s)}
                        className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-2.5 py-1 text-xs"
                      >
                        Ticket
                      </button>
                      <button
                        type="button"
                        onClick={() => testImmutabilityLock(s)}
                        className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-2.5 py-1 text-xs text-[#5F6C64]"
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
                          className="inline-flex items-center gap-1 rounded-lg bg-[#1D2420] dark:bg-[#2F684E] px-2.5 py-1 text-xs text-white"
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
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="min-w-0 lg:col-span-2">
            <section className="h-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-3 space-y-3">
              <div className="space-y-1">
                <h2 className="text-sm font-semibold">Tickets de caisse</h2>
                <p className="text-[11px] text-[#5F6C64] dark:text-[#94A199]">{cartDrafts.length} brouillon(s) sauvegardé(s)</p>
              </div>
              <div className="flex gap-2 lg:flex-col">
                <button type="button" disabled={draftBusy || !cart.length} onClick={() => void suspendCurrentTicket()} className="flex-1 rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-2 py-2 text-xs font-semibold disabled:opacity-40">{draftBusy ? 'Sauvegarde…' : 'Suspendre'}</button>
                <button type="button" disabled={draftBusy} onClick={() => void startNewTicket()} className="flex-1 rounded-lg bg-[#2F684E] px-2 py-2 text-xs font-semibold text-white disabled:opacity-40">Nouveau</button>
              </div>
              {cartDrafts.length > 0 ? (
                <div className="flex gap-2 overflow-x-auto pb-1 lg:max-h-[65vh] lg:flex-col lg:overflow-y-auto lg:overflow-x-hidden">
                  {cartDrafts.map((draft) => (
                    <button key={draft.id} type="button" disabled={draftBusy || (draft.id === activeDraftId && cart.length > 0)} onClick={() => void resumeCartDraft(draft)} className="min-w-[175px] shrink-0 rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-3 py-2 text-left text-xs disabled:opacity-50 lg:w-full lg:min-w-0">
                      <span className="block truncate font-semibold">{draft.customer_name || 'Client comptoir'}</span>
                      <span className="mt-1 block text-[#5F6C64] dark:text-[#94A199]">{draft.status === 'parked' ? 'Suspendu' : 'Ouvert'}</span>
                      <span className="block text-[#5F6C64] dark:text-[#94A199]">{draft.items.reduce((sum, item) => sum + item.quantity, 0)} article(s) · v{draft.version}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">Aucun ticket sauvegardé pour cette session.</p>
              )}
            </section>
          </div>
          {/* Center: Fast Product Grid */}
          <div className="min-w-0 lg:col-span-6 xl:col-span-6 space-y-3">
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="flex flex-1 gap-2">
                <div className="relative flex-1">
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
                    className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] py-2.5 pl-9 pr-3 text-sm font-semibold uppercase tracking-wide focus:outline-none focus:ring-2 focus:ring-[#2F684E]"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setScannerOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-3.5 py-2.5 text-xs font-semibold hover:border-[#2F684E] whitespace-nowrap shrink-0"
                >
                  <ScanBarcode className="h-4 w-4 text-[#2F684E]" />
                  <span>Scanner</span>
                </button>
              </div>
              <div className="flex flex-wrap gap-1">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`rounded-xl px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                      category === cat
                        ? 'bg-[#1D2420] text-white dark:bg-[#2F684E]'
                        : 'bg-white dark:bg-[#161C19] border border-[#D7D1C3] dark:border-[#2C3731]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {filteredProducts.map((p) => {
                const stock = computeStockBalance(stockMovements, activeStore.warehouseId, p.id);
                const disabled = stock <= 0 && (isOnline || !p.allowOfflineSale);
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => addProduct(p)}
                    className="flex flex-col justify-between rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-4 text-left hover:border-[#2F684E] disabled:opacity-45 disabled:cursor-not-allowed transition-colors min-h-[116px]"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono-tabular text-[#5F6C64] dark:text-[#94A199]">
                        <span className="truncate">{p.sku}</span>
                        <span className="shrink-0">Stk {stock}</span>
                      </div>
                      <div className="text-sm font-semibold leading-snug line-clamp-2">{p.name}</div>
                    </div>
                    <div className="pt-3 font-mono-tabular text-base font-bold text-[#2F684E] dark:text-[#7EC49E]">
                      {formatMoneyDzd(p.unitPriceMinor)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right: Always-Visible Ticket / Cart Panel */}
          <aside className="min-w-0 lg:col-span-4 xl:col-span-4 rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5 flex flex-col justify-between space-y-4">
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-[#E2DDD0] dark:border-[#26302B] pb-3">
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-semibold">Ticket en cours</h2>
                  {activeDraftId && <span className="rounded-full bg-[#2F684E]/10 px-2 py-0.5 text-[10px] font-semibold text-[#2F684E]">Brouillon v{activeDraftVersion}</span>}
                </div>
                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void abandonCurrentDraft()}
                    disabled={draftBusy || isSubmitting}
                    className="inline-flex items-center gap-1 text-xs text-red-600 hover:underline disabled:opacity-40"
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
                <ul className="divide-y divide-[#F0ECE2] dark:divide-[#222B26] max-h-64 overflow-y-auto">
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
                          className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] p-1"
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
                          className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] p-1"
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
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="pos-customer" className="block text-[11px] font-medium mb-1">
                    Client (optionnel)
                  </label>
                  <input
                    id="pos-customer"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Comptoir"
                    className="w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-2.5 py-1.5 text-xs"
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
                    className="w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-2.5 py-1.5 font-mono-tabular text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {(['cash', 'card', 'mixed'] as const).map((method) => (
                  <button
                    key={method}
                    type="button"
                    onClick={() => setPaymentMethod(method)}
                    className={`rounded-lg py-2 text-xs font-medium border ${
                      paymentMethod === method
                        ? 'border-[#2F684E] bg-[#2F684E]/10 text-[#2F684E] dark:text-[#7EC49E]'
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
                    className="w-full rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-2.5 py-1.5 font-mono-tabular text-sm"
                  />
                </div>
              )}

              <div className="rounded-2xl border border-[#2F684E]/25 bg-[#2F684E]/5 dark:bg-[#2F684E]/15 px-4 py-4">
                <div className="text-xs font-semibold uppercase tracking-wide text-[#5F6C64] dark:text-[#B8C6BD]">Montant à payer</div>
                <div className="mt-1 font-mono-tabular text-4xl lg:text-6xl font-extrabold leading-none tracking-tight text-[#1D2420] dark:text-white tabular-nums">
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
                className="w-full rounded-xl bg-[#2F684E] px-4 py-3.5 text-sm font-semibold text-white hover:bg-[#25543E] disabled:opacity-40 transition-colors"
              >
                {isSubmitting ? 'Enregistrement sécurisé…' : `${t.posPayNow} (F2) · ${formatMoneyDzd(totalMinor)}`}
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Receipt Modal (80mm Thermal Print Ready) */}
      {lastReceipt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label={`Ticket ${lastReceipt.receiptNumber}`}>
          <div className="w-full max-w-md rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4">
            <div className="flex items-center justify-between no-print">
              <div className="flex items-center gap-2 font-semibold">
                <Printer className="h-4 w-4 text-[#2F684E]" />
                <span>Ticket {lastReceipt.receiptNumber}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#2F684E] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#25543E]"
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
                {receiptLogoSrc && (
                  <img
                    src={receiptLogoSrc}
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
                <span>Dont TVA 19%</span>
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
              {lastReceipt.changeDueMinor > 0 && (
                <div className="flex justify-between">
                  <span>Monnaie rendue</span>
                  <span>{formatMoneyDzd(lastReceipt.changeDueMinor)}</span>
                </div>
              )}
              <div className="border-t border-dashed border-[#D7D1C3] dark:border-[#2C3731] pt-2 text-center text-[10px] opacity-75">
                {brand.receiptFooterNote || 'Merci de votre visite · Document immuable certifié'}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Close Session Modal with Expected Cash & Z-Report Generation */}
      {closingModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Clôture de caisse">
          <div className="w-full max-w-md rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4">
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
              <div className="flex justify-between font-bold border-t border-[#E2DDD0] dark:border-[#26302B] pt-1.5">
                <span>Total attendu en tiroir</span>
                <span>{formatMoneyDzd(liveZPreview.expectedCashMinor)}</span>
              </div>
              <div className={`flex justify-between font-bold ${liveVariancePreview === 0 ? 'text-[#2F684E]' : 'text-red-600'}`}>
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
                className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-sm"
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
                className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setClosingModalOpen(false)}
                className="rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] px-4 py-2 text-xs font-medium"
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
                className="rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white"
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

      {/* Compensatory Return Modal */}
      {returnSale && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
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
            className="w-full max-w-md rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4"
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
              <button type="submit" className="rounded-xl bg-[#2F684E] px-4 py-2 text-xs font-semibold text-white">
                Créer le retour
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

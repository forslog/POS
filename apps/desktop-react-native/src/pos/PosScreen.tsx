import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import {
  AuthenticatedActor,
  DeviceCredentials,
  PrinterTarget,
  ProductWithStockDto,
  PosTicketDraftDto,
  RegisterOverviewReply,
  ReturnRecordDto,
  SaleDto,
  ZReportDto,
  storeApi,
} from '../api/storeApi';
import { actorHasPermission } from '../auth/LocalAuthPanel';
import {
  extractScanIdentifiers,
  resolveScannedProduct,
  shouldIgnoreDuplicateScanBurst,
} from '../utils/scanner';

type Props = {
  sessionToken: string;
  device: DeviceCredentials;
  orgId: string;
  storeId: string;
  actor: AuthenticatedActor;
};

type CartItem = {
  product: ProductWithStockDto;
  quantity: number;
};

type NativeTicketDraft = {
  id: string;
  label: string;
  cart: CartItem[];
  discountDzd: string;
  paymentMethod: 'cash' | 'card' | 'mixed';
  tenderedDzd: string;
  customerName: string;
  updatedAt: number;
  revision: number;
};

function formatDzd(minor: number): string {
  return `${(minor / 100).toFixed(2)} DA`;
}

function makeKey(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function makeUuid(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
    const random = Math.floor(Math.random() * 16);
    const value = character === 'x' ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
}

export function PosScreen({ sessionToken, device, orgId, storeId, actor }: Props) {
  const { width: viewportWidth } = useWindowDimensions();
  const wideWorkspace = viewportWidth >= 1120;
  const [registerInfo, setRegisterInfo] = useState<RegisterOverviewReply | null>(null);
  const [products, setProducts] = useState<ProductWithStockDto[]>([]);
  const [sales, setSales] = useState<SaleDto[]>([]);
  const [returns, setReturns] = useState<ReturnRecordDto[]>([]);
  const [lastZReport, setLastZReport] = useState<ZReportDto | null>(null);
  const [lastSale, setLastSale] = useState<SaleDto | null>(null);

  const [openingCashDzd, setOpeningCashDzd] = useState('0');
  const [closingCashDzd, setClosingCashDzd] = useState('0');
  const [varianceNote, setVarianceNote] = useState('');

  const [scanInput, setScanInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const searchQueryRef = useRef(searchQuery);
  searchQueryRef.current = searchQuery;
  const [selectedCategory, setSelectedCategory] = useState('Tous');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [parkedTickets, setParkedTickets] = useState<NativeTicketDraft[]>([]);
  const [activeTicketId, setActiveTicketId] = useState<string | null>(null);
  const activeTicketIdRef = useRef<string | null>(null);
  const [activeTicketRevision, setActiveTicketRevision] = useState(0);
  activeTicketIdRef.current = activeTicketId;
  const savingDraftsRef = useRef(new Set<string>());
  const deletingDraftsRef = useRef(new Set<string>());
  const draftSavePromisesRef = useRef(new Map<string, Promise<void>>());
  const savedDraftVersionsRef = useRef(new Map<string, string>());
  const [discountDzd, setDiscountDzd] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'card' | 'mixed'>('cash');
  const [tenderedDzd, setTenderedDzd] = useState('');
  const [customerName, setCustomerName] = useState('');

  const [returnSaleId, setReturnSaleId] = useState('');
  const [returnReason, setReturnReason] = useState('Retour client en caisse');
  const [returnCondition, setReturnCondition] = useState<'resellable' | 'damaged'>('resellable');

  const [printerMode, setPrinterMode] = useState<'windows_spooler' | 'tcp'>('windows_spooler');
  const [printerHost, setPrinterHost] = useState('192.168.1.50');
  const [printerPort, setPrinterPort] = useState('9100');
  const [windowsPrinterName, setWindowsPrinterName] = useState('');
  const [paperWidth, setPaperWidth] = useState<32 | 42 | 48>(42);
  const [openDrawer, setOpenDrawer] = useState(false);
  const [receiptPreviewText, setReceiptPreviewText] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const lastScanRef = useRef<{ code: string; atMs: number } | null>(null);
  const scanInputRef = useRef<TextInput>(null);

  const canRefund = actorHasPermission(actor, orgId, storeId, 'sales.refund');
  const canDiscount = actorHasPermission(actor, orgId, storeId, 'discount.apply');

  useEffect(() => {
    void refreshAll();
  }, [sessionToken, device.deviceId, device.deviceToken, storeId]);

  // Persist both parked and currently active tickets for the signed-in cashier.
  // The payload signature prevents redundant writes; server revisions reject stale updates.
  useEffect(() => {
    const activeDraft: NativeTicketDraft[] = activeTicketId
      ? [{
          id: activeTicketId,
          label: customerName.trim() || `Ticket ${new Date().toLocaleTimeString()}`,
          cart,
          discountDzd,
          paymentMethod,
          tenderedDzd,
          customerName,
          updatedAt: Date.now(),
          revision: activeTicketRevision,
        }]
      : [];
    const drafts = [...parkedTickets, ...activeDraft];
    for (const ticket of drafts) {
      const payload = {
        cart: ticket.cart,
        discountDzd: ticket.discountDzd,
        paymentMethod: ticket.paymentMethod,
        tenderedDzd: ticket.tenderedDzd,
        customerName: ticket.customerName,
      };
      const signature = JSON.stringify(payload);
      if (deletingDraftsRef.current.has(ticket.id)
        || savedDraftVersionsRef.current.get(ticket.id) === signature
        || savingDraftsRef.current.has(ticket.id)) continue;
      savingDraftsRef.current.add(ticket.id);
      const savePromise = storeApi.saveTicketDraft(sessionToken, device, storeId, {
        id: ticket.id,
        label: ticket.label,
        payload,
        expected_revision: ticket.revision,
      }).then((saved) => {
        savedDraftVersionsRef.current.set(ticket.id, signature);
        setParkedTickets((current) => current.map((item) =>
          item.id === ticket.id ? { ...item, revision: saved.revision } : item,
        ));
        if (activeTicketIdRef.current === ticket.id) setActiveTicketRevision(saved.revision);
      }).catch((cause) => {
        setError(cause instanceof Error ? cause.message : 'Enregistrement du ticket suspendu impossible.');
      }).finally(() => {
        savingDraftsRef.current.delete(ticket.id);
        draftSavePromisesRef.current.delete(ticket.id);
      });
      draftSavePromisesRef.current.set(ticket.id, savePromise);
    }
  }, [parkedTickets, activeTicketId, activeTicketRevision, cart, discountDzd, paymentMethod, tenderedDzd, customerName, sessionToken, device.deviceId, storeId]);

  // Search the complete store catalogue on the server; the local filter remains useful for instant category filtering.
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      void storeApi.listProducts(sessionToken, device, storeId, searchQuery)
        .then((result) => {
          if (active && searchQueryRef.current === searchQuery) setProducts(result);
        })
        .catch((cause) => {
          if (active && searchQueryRef.current === searchQuery) {
            setError(cause instanceof Error ? cause.message : 'Recherche catalogue impossible.');
          }
        });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [sessionToken, device.deviceId, storeId, searchQuery]);

  async function refreshAll() {
    setBusy(true);
    setError('');
    try {
      const [reg, prods, recentSales, recentReturns, persistedDrafts] = await Promise.all([
        storeApi.getCurrentRegister(sessionToken, device, storeId),
        storeApi.listProducts(sessionToken, device, storeId, searchQuery),
        storeApi.listSales(sessionToken, device, storeId, 15),
        storeApi.listReturns(sessionToken, device, storeId).catch(() => []),
        storeApi.listTicketDrafts(sessionToken, device, storeId),
      ]);
      setRegisterInfo(reg);
      if (searchQueryRef.current === searchQuery) setProducts(prods);
      setSales(recentSales);
      setReturns(recentReturns);
      const restoredDrafts = persistedDrafts.map((draft: PosTicketDraftDto) => {
        const payload = draft.payload as {
          cart?: CartItem[];
          discountDzd?: string;
          paymentMethod?: 'cash' | 'card' | 'mixed';
          tenderedDzd?: string;
          customerName?: string;
          updatedAt?: number;
        };
        return {
          id: draft.id,
          label: draft.label,
          cart: Array.isArray(payload.cart) ? payload.cart : [],
          discountDzd: payload.discountDzd ?? '0',
          paymentMethod: payload.paymentMethod ?? 'cash',
          tenderedDzd: payload.tenderedDzd ?? '',
          customerName: payload.customerName ?? '',
          updatedAt: typeof payload.updatedAt === 'number' ? payload.updatedAt : (Number.isFinite(Date.parse(draft.updated_at)) ? Date.parse(draft.updated_at) : Date.now()),
          revision: draft.revision,
        } satisfies NativeTicketDraft;
      });
      restoredDrafts.forEach((draft) => savedDraftVersionsRef.current.set(draft.id, JSON.stringify({
        cart: draft.cart,
        discountDzd: draft.discountDzd,
        paymentMethod: draft.paymentMethod,
        tenderedDzd: draft.tenderedDzd,
        customerName: draft.customerName,
      })));
      setParkedTickets((current) => {
        const merged = new Map<string, NativeTicketDraft>(
          restoredDrafts
            .filter((draft) => draft.id !== activeTicketIdRef.current)
            .map((draft) => [draft.id, draft] as const),
        );
        current
          .filter((draft) => draft.id !== activeTicketIdRef.current)
          .forEach((draft) => {
            const signature = JSON.stringify({
              cart: draft.cart,
              discountDzd: draft.discountDzd,
              paymentMethod: draft.paymentMethod,
              tenderedDzd: draft.tenderedDzd,
              customerName: draft.customerName,
            });
            const alreadySaved = savedDraftVersionsRef.current.get(draft.id) === signature;
            if (!alreadySaved || !merged.has(draft.id)) merged.set(draft.id, draft);
          });
        return [...merged.values()].sort((left, right) => right.updatedAt - left.updatedAt);
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Chargement caisse impossible.');
    } finally {
      setBusy(false);
    }
  }

  const cartTotals = useMemo(() => {
    let subtotalMinor = 0;
    let taxMinor = 0;
    for (const item of cart) {
      const lineTotal = Math.round(item.product.unit_price_minor * item.quantity);
      subtotalMinor += lineTotal;
      if (item.product.tax_bps > 0) {
        const lineHt = Math.round((lineTotal * 10000) / (10000 + item.product.tax_bps));
        taxMinor += lineTotal - lineHt;
      }
    }
    const discountMinor = Math.max(0, Math.round((Number.parseFloat(discountDzd) || 0) * 100));
    const totalMinor = Math.max(0, subtotalMinor - discountMinor);
    return { subtotalMinor, discountMinor, taxMinor, totalMinor };
  }, [cart, discountDzd]);

  async function handleOpenRegister() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const openingMinor = Math.max(0, Math.round((Number.parseFloat(openingCashDzd) || 0) * 100));
      await storeApi.openRegister(sessionToken, device, storeId, openingMinor);
      setLastZReport(null);
      setMessage('Session de caisse ouverte.');
      await refreshAll();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Ouverture de caisse impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCloseRegister() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const closingMinor = Math.max(0, Math.round((Number.parseFloat(closingCashDzd) || 0) * 100));
      const res = await storeApi.closeRegister(sessionToken, device, storeId, {
        session_id: registerInfo?.open_session?.id,
        closing_cash_minor: closingMinor,
        variance_note: varianceNote.trim() || undefined,
      });
      setLastZReport(res.z_report);
      setVarianceNote('');
      setMessage(`Caisse clôturée. Rapport Z généré (${res.z_report.ticket_count} tickets).`);
      await refreshAll();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Clôture impossible.');
    } finally {
      setBusy(false);
    }
  }

  function snapshotActiveTicket(): NativeTicketDraft {
    return {
      id: activeTicketId ?? makeUuid(),
      label: customerName.trim() || `Ticket ${new Date().toLocaleTimeString()}`,
      cart: cart.map((item) => ({ ...item })),
      discountDzd,
      paymentMethod,
      tenderedDzd,
      customerName,
      updatedAt: Date.now(),
      revision: activeTicketRevision,
    };
  }

  function startNewTicket() {
    if (activeTicketId || cart.length > 0 || customerName.trim() || discountDzd !== '0' || tenderedDzd.trim() || paymentMethod !== 'cash') {
      const snapshot = snapshotActiveTicket();
      setParkedTickets((previous) => [snapshot, ...previous.filter((ticket) => ticket.id !== snapshot.id)]);
    }
    setActiveTicketId(null);
    setActiveTicketRevision(0);
    setCart([]);
    setDiscountDzd('0');
    setPaymentMethod('cash');
    setTenderedDzd('');
    setCustomerName('');
    setMessage('Nouveau ticket prêt.');
    scanInputRef.current?.focus();
  }

  function resumeParkedTicket(ticket: NativeTicketDraft) {
    if (activeTicketId || cart.length > 0 || customerName.trim() || discountDzd !== '0' || tenderedDzd.trim() || paymentMethod !== 'cash') {
      const snapshot = snapshotActiveTicket();
      setParkedTickets((previous) => [snapshot, ...previous.filter((item) => item.id !== snapshot.id)]);
    }
    setCart(ticket.cart.map((item) => ({ ...item })));
    setDiscountDzd(ticket.discountDzd);
    setPaymentMethod(ticket.paymentMethod);
    setTenderedDzd(ticket.tenderedDzd);
    setCustomerName(ticket.customerName);
    setActiveTicketId(ticket.id);
    setActiveTicketRevision(ticket.revision);
    setParkedTickets((previous) => previous.filter((item) => item.id !== ticket.id));
    setMessage(`Ticket « ${ticket.label} » repris.`);
    scanInputRef.current?.focus();
  }

  async function discardParkedTicket(ticketId: string) {
    // Prevent a not-yet-started autosave from recreating the draft after DELETE.
    deletingDraftsRef.current.add(ticketId);
    try {
      await draftSavePromisesRef.current.get(ticketId);
      await storeApi.deleteTicketDraft(sessionToken, device, storeId, ticketId);
      savedDraftVersionsRef.current.delete(ticketId);
      setParkedTickets((previous) => previous.filter((ticket) => ticket.id !== ticketId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Suppression du ticket suspendu impossible.');
    } finally {
      deletingDraftsRef.current.delete(ticketId);
    }
  }

  function addProductToCart(product: ProductWithStockDto) {
    // Allocate a stable identity as soon as the cashier starts the first sale.
    // Without it, the autosave effect has no active draft to persist until the
    // cashier parks/resumes the ticket.
    if (!activeTicketIdRef.current) {
      const ticketId = makeUuid();
      activeTicketIdRef.current = ticketId;
      setActiveTicketId(ticketId);
      setActiveTicketRevision(0);
    }
    setCart((prev) => {
      const existing = prev.find((i) => i.product.id === product.id);
      if (existing) {
        return prev.map((i) =>
          i.product.id === product.id ? { ...i, quantity: i.quantity + 1 } : i,
        );
      }
      return [...prev, { product, quantity: 1 }];
    });
    // Restore the dedicated HID input after a product is selected with the mouse.
    scanInputRef.current?.focus();
  }

  async function handleScanBarcode() {
    const raw = scanInput.trim();
    if (!raw) return;
    const nowMs = Date.now();
    if (shouldIgnoreDuplicateScanBurst(lastScanRef.current, raw, nowMs)) {
      setScanInput('');
      setMessage('Double scan matériel ignoré (< 120 ms).');
      scanInputRef.current?.focus();
      return;
    }
    lastScanRef.current = { code: raw.toLowerCase(), atMs: nowMs };

    const localMatch = resolveScannedProduct(products, raw);
    if (localMatch) {
      addProductToCart(localMatch);
      setScanInput('');
      setError('');
      setMessage(`${localMatch.name} ajouté au panier.`);
      scanInputRef.current?.focus();
      return;
    }

    const identifiers = extractScanIdentifiers(raw);
    const lookupCode = identifiers.at(-1) ?? raw;
    setBusy(true);
    setError('');
    try {
      const found = await storeApi.scanProduct(sessionToken, device, storeId, lookupCode);
      addProductToCart(found);
      setScanInput('');
      setMessage(`${found.name} ajouté au panier.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Article non trouvé pour ce code-barres.');
    } finally {
      setBusy(false);
      scanInputRef.current?.focus();
    }
  }

  function updateQty(productId: string, delta: number) {
    setCart((prev) =>
      prev
        .map((item) =>
          item.product.id === productId ? { ...item, quantity: item.quantity + delta } : item,
        )
        .filter((item) => item.quantity > 0),
    );
  }

  async function handleFinalizeSale() {
    if (cart.length === 0) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const parsedTendered = Number.parseFloat(tenderedDzd);
      const amountTenderedMinor =
        paymentMethod === 'card'
          ? cartTotals.totalMinor
          : Number.isFinite(parsedTendered) && parsedTendered > 0
            ? Math.round(parsedTendered * 100)
            : cartTotals.totalMinor;

      const reply = await storeApi.finalizeSale(sessionToken, device, storeId, {
        idempotency_key: makeKey('sale'),
        payment_method: paymentMethod,
        amount_tendered_minor: amountTenderedMinor,
        discount_minor: canDiscount ? cartTotals.discountMinor : 0,
        customer_name: customerName.trim() || undefined,
        items: cart.map((item) => ({ product_id: item.product.id, quantity: item.quantity })),
      });
      setLastSale(reply.sale);
      let draftCleanupFailed = false;
      if (activeTicketId) {
        // Stop autosave from recreating the draft after a successful checkout.
        deletingDraftsRef.current.add(activeTicketId);
        try {
          await draftSavePromisesRef.current.get(activeTicketId);
          await storeApi.deleteTicketDraft(sessionToken, device, storeId, activeTicketId);
          savedDraftVersionsRef.current.delete(activeTicketId);
        } catch {
          draftCleanupFailed = true;
        } finally {
          deletingDraftsRef.current.delete(activeTicketId);
        }
      }
      setCart([]);
      setActiveTicketId(null);
      setActiveTicketRevision(0);
      setParkedTickets((previous) => previous.filter((ticket) => ticket.id !== activeTicketId));
      setDiscountDzd('0');
      setTenderedDzd('');
      setCustomerName('');
      setMessage(
        `Ticket ${reply.sale.receiptNumber} validé (${formatDzd(reply.sale.totalMinor)}, rendu ${formatDzd(reply.sale.changeDueMinor)}).`,
      );
      await refreshAll();
      if (draftCleanupFailed) {
        setError('Vente validée, mais le ticket suspendu n’a pas pu être supprimé du serveur. Supprimez-le dès que la connexion revient.');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Validation de la vente impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateFullReturn(sale: SaleDto) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const created = await storeApi.createReturn(sessionToken, device, storeId, {
        source_sale_id: sale.id,
        reason: returnReason.trim() || 'Retour caisse',
        condition: returnCondition,
        restock: returnCondition === 'resellable',
        items: sale.lines.map((line) => ({
          product_id: line.productId,
          quantity: line.quantity,
        })),
      });
      setReturnSaleId('');
      setMessage(`Retour ${created.returnNumber} enregistré (${formatDzd(created.refundAmountMinor)}).`);
      await refreshAll();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Création du retour impossible.');
    } finally {
      setBusy(false);
    }
  }

  function currentPrinterTarget(): PrinterTarget {
    if (printerMode === 'tcp') {
      return {
        kind: 'tcp',
        host: printerHost.trim(),
        port: Number.parseInt(printerPort, 10) || 9100,
      };
    }
    return { kind: 'windows_spooler', printer_name: windowsPrinterName.trim() };
  }

  async function handlePreviewReceipt(saleId: string) {
    setBusy(true);
    setError('');
    try {
      const preview = await storeApi.getSaleReceiptPreview(
        sessionToken,
        device,
        storeId,
        saleId,
        paperWidth,
      );
      setReceiptPreviewText(preview.receipt_text);
      setMessage(`Aperçu ESC/POS prêt (${preview.sale.receiptNumber}).`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Aperçu ticket impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePrintSale(saleId: string) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await storeApi.printSaleReceipt(sessionToken, device, storeId, {
        sale_id: saleId,
        target: currentPrinterTarget(),
        paper_width: paperWidth,
        open_drawer: openDrawer,
      });
      setReceiptPreviewText(res.receipt_text);
      setMessage(`Ticket imprimé (${res.bytes_sent} octets ESC/POS).`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Impression du ticket impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePrintZReport(sessionId: string) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await storeApi.printZReport(sessionToken, device, storeId, {
        session_id: sessionId,
        target: currentPrinterTarget(),
        paper_width: paperWidth,
      });
      setReceiptPreviewText(res.receipt_text);
      setMessage(`Rapport Z imprimé (${res.bytes_sent} octets ESC/POS).`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Impression rapport Z impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePrintTest() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await storeApi.printTestTicket(sessionToken, device, storeId, {
        target: currentPrinterTarget(),
        paper_width: paperWidth,
        open_drawer: openDrawer,
      });
      setReceiptPreviewText(res.receipt_text);
      setMessage(`Test imprimante envoyé (${res.bytes_sent} octets).`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Test imprimante échoué.');
    } finally {
      setBusy(false);
    }
  }

  const categories = useMemo(
    () => ['Tous', ...Array.from(new Set(products.map((product) => product.category).filter(Boolean)))],
    [products],
  );

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const identifiers = extractScanIdentifiers(searchQuery).map((id) => id.toLowerCase());
    return products
      .filter((p) => {
        if (selectedCategory !== 'Tous' && p.category !== selectedCategory) return false;
        if (!q) return true;
        const nameLower = p.name.toLowerCase();
        const skuLower = p.sku.toLowerCase();
        const barcodeLower = p.barcode.toLowerCase();
        return nameLower.includes(q) || skuLower.includes(q) || barcodeLower.includes(q) ||
          identifiers.some((id) => id === barcodeLower || id === skuLower || id === p.id.toLowerCase());
      })
      .slice(0, 60);
  }, [products, searchQuery, selectedCategory]);

  return (
    <View>
      <View style={styles.panel}>
        <Text style={styles.title}>
          Caisse : {registerInfo ? `${registerInfo.store_name} · ${registerInfo.register_name}` : 'Chargement…'}
        </Text>
        {registerInfo?.open_session ? (
          <View>
            <Text style={styles.notice}>
              Session ouverte par {registerInfo.open_session.opened_by_name} · Fond initial :{' '}
              {formatDzd(registerInfo.open_session.opening_cash_minor)}
            </Text>
            <View style={styles.row}>
              <TextInput
                value={closingCashDzd}
                onChangeText={setClosingCashDzd}
                keyboardType="numeric"
                placeholder="Espèces comptées (DA)"
                style={[styles.input, styles.flex1]}
              />
              <TextInput
                value={varianceNote}
                onChangeText={setVarianceNote}
                placeholder="Note d'écart (optionnel)"
                style={[styles.input, styles.flex1]}
              />
              <Pressable onPress={() => void handleCloseRegister()} disabled={busy} style={styles.secondaryBtn}>
                <Text style={styles.secondaryBtnText}>Clôturer la caisse (Z)</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <View style={styles.row}>
            <TextInput
              value={openingCashDzd}
              onChangeText={setOpeningCashDzd}
              keyboardType="numeric"
              placeholder="Fond de caisse initial (DA)"
              style={[styles.input, styles.flex1]}
            />
            <Pressable onPress={() => void handleOpenRegister()} disabled={busy} style={styles.primaryBtn}>
              <Text style={styles.primaryBtnText}>Ouvrir la caisse</Text>
            </Pressable>
          </View>
        )}

        {lastZReport ? (
          <View style={styles.highlightBox}>
            <Text style={styles.subTitle}>Dernier rapport Z</Text>
            <Text style={styles.meta}>
              Tickets : {lastZReport.ticket_count} · CA TTC : {formatDzd(lastZReport.gross_ttc_minor)} · TVA :{' '}
              {formatDzd(lastZReport.vat_minor)}
            </Text>
            <Text style={styles.meta}>
              Espèces attendues : {formatDzd(lastZReport.expected_cash_minor)} · Écart :{' '}
              {formatDzd(lastZReport.variance_minor)}
            </Text>
            <Pressable
              onPress={() => void handlePrintZReport(lastZReport.session_id)}
              disabled={busy}
              style={[styles.smallBtn, { marginTop: 8, alignSelf: 'flex-start' }]}
            >
              <Text style={styles.smallBtnText}>Imprimer le rapport Z</Text>
            </Pressable>
          </View>
        ) : null}

        {error ? <Text style={styles.error}>{error}</Text> : null}
        {message ? <Text style={styles.success}>{message}</Text> : null}
      </View>

      {registerInfo?.open_session ? (
        <View style={wideWorkspace ? styles.posWorkspace : undefined}>
          <View style={[styles.panel, wideWorkspace && styles.catalogPanel]}>
            <Text style={styles.title}>Catalogue et scan</Text>
          <View style={styles.row}>
            <TextInput
              ref={scanInputRef}
              autoFocus
              value={scanInput}
              onChangeText={setScanInput}
              onSubmitEditing={() => void handleScanBarcode()}
              placeholder="Scanner un code-barres ou SKU…"
              style={[styles.input, styles.flex1]}
            />
            <Pressable onPress={() => void handleScanBarcode()} disabled={busy} style={styles.primaryBtn}>
              <Text style={styles.primaryBtnText}>Ajouter par scan</Text>
            </Pressable>
          </View>

          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Rechercher dans le catalogue local (nom, SKU, code-barres)"
            style={styles.input}
          />
          <View style={styles.categoryRow}>
            {categories.map((category) => (
              <Pressable key={category} onPress={() => { setSelectedCategory(category); scanInputRef.current?.focus(); }}
                style={[styles.categoryChip, selectedCategory === category && styles.categoryChipActive]}>
                <Text style={selectedCategory === category ? styles.categoryChipActiveText : styles.categoryChipText}>{category}</Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.productGrid}>
            {filteredProducts.length === 0 ? (
              <Text style={styles.meta}>Aucun produit trouvé pour cette recherche.</Text>
            ) : filteredProducts.map((p) => (
              <Pressable
                key={p.id}
                onPress={() => addProductToCart(p)}
                disabled={!p.is_active || p.available_quantity <= 0}
                style={[
                  styles.productChip,
                  (!p.is_active || p.available_quantity <= 0) && styles.disabled,
                ]}
              >
                <Text style={styles.productChipName}>{p.name}</Text>
                <Text style={styles.productChipMeta}>
                  {p.sku} · {formatDzd(p.unit_price_minor)} · Dispo : {p.available_quantity}
                </Text>
              </Pressable>
            ))}
          </View>
          </View>

          <View style={[styles.panel, wideWorkspace && styles.cartPanel]}>
          <View style={styles.section}>
            <View style={styles.row}>
              <Text style={styles.subTitle}>Ticket en cours ({cart.length} ligne(s))</Text>
              <Pressable onPress={startNewTicket} disabled={busy || cart.length === 0} style={styles.secondaryBtn}>
                <Text style={styles.secondaryBtnText}>Nouveau ticket</Text>
              </Pressable>
            </View>
            {parkedTickets.length > 0 ? (
              <View style={styles.highlightBox}>
                <Text style={styles.subTitle}>Tickets suspendus ({parkedTickets.length})</Text>
                {parkedTickets.map((ticket) => (
                  <View key={ticket.id} style={styles.saleRow}>
                    <View style={styles.flex1}>
                      <Text style={styles.lineTitle}>{ticket.label}</Text>
                      <Text style={styles.meta}>{ticket.cart.length} ligne(s) · Modifié {new Date(ticket.updatedAt).toLocaleTimeString()}</Text>
                    </View>
                    <View style={styles.row}>
                      <Pressable onPress={() => resumeParkedTicket(ticket)} disabled={busy} style={styles.smallBtn}>
                        <Text style={styles.smallBtnText}>Reprendre</Text>
                      </Pressable>
                      <Pressable onPress={() => discardParkedTicket(ticket.id)} disabled={busy} style={styles.smallBtn}>
                        <Text style={styles.smallBtnText}>Supprimer</Text>
                      </Pressable>
                    </View>
                  </View>
                ))}
              </View>
            ) : null}
            <Text style={styles.meta}>Le ticket actif reste indépendant des tickets suspendus.</Text>
            <Text style={styles.subTitle}>Ticket en cours ({cart.length} ligne(s))</Text>
            {cart.length === 0 ? (
              <Text style={styles.meta}>Aucun article dans le panier.</Text>
            ) : (
              cart.map((item) => (
                <View key={item.product.id} style={styles.cartLine}>
                  <View style={styles.flex1}>
                    <Text style={styles.lineTitle}>{item.product.name}</Text>
                    <Text style={styles.meta}>
                      {formatDzd(item.product.unit_price_minor)} × {item.quantity} ={' '}
                      {formatDzd(Math.round(item.product.unit_price_minor * item.quantity))}
                    </Text>
                  </View>
                  <View style={styles.row}>
                    <Pressable onPress={() => updateQty(item.product.id, -1)} style={styles.qtyBtn}>
                      <Text style={styles.qtyBtnText}>-</Text>
                    </Pressable>
                    <Pressable onPress={() => updateQty(item.product.id, 1)} style={styles.qtyBtn}>
                      <Text style={styles.qtyBtnText}>+</Text>
                    </Pressable>
                  </View>
                </View>
              ))
            )}

            <View style={styles.row}>
              {canDiscount ? (
                <TextInput
                  value={discountDzd}
                  onChangeText={setDiscountDzd}
                  keyboardType="numeric"
                  placeholder="Remise (DA)"
                  style={[styles.input, styles.flex1]}
                />
              ) : null}
              <TextInput
                value={tenderedDzd}
                onChangeText={setTenderedDzd}
                keyboardType="numeric"
                placeholder="Montant reçu (DA)"
                style={[styles.input, styles.flex1]}
              />
              <TextInput
                value={customerName}
                onChangeText={setCustomerName}
                placeholder="Client (optionnel)"
                style={[styles.input, styles.flex1]}
              />
            </View>

            <View style={styles.chipGrid}>
              {(['cash', 'card', 'mixed'] as const).map((method) => (
                <Pressable
                  key={method}
                  onPress={() => setPaymentMethod(method)}
                  style={[styles.methodChip, paymentMethod === method && styles.methodChipActive]}
                >
                  <Text style={paymentMethod === method ? styles.methodActiveText : styles.methodText}>
                    {method === 'cash' ? 'Espèces' : method === 'card' ? 'Carte / CIB' : 'Mixte'}
                  </Text>
                </Pressable>
              ))}
            </View>

            <Text style={styles.totalLine}>
              Total à payer : {formatDzd(cartTotals.totalMinor)} (TVA incluse estimée :{' '}
              {formatDzd(cartTotals.taxMinor)})
            </Text>

            <Pressable
              onPress={() => void handleFinalizeSale()}
              disabled={busy || cart.length === 0}
              style={[styles.primaryBtn, (busy || cart.length === 0) && styles.disabled]}
            >
              <Text style={styles.primaryBtnText}>Encaisser et émettre le ticket</Text>
            </Pressable>
          </View>
          </View>
        </View>
      ) : null}

      {lastSale ? (
        <View style={styles.panel}>
          <Text style={styles.title}>Dernier ticket émis : {lastSale.receiptNumber}</Text>
          <Text style={styles.meta}>
            Caissier : {lastSale.cashierName} · Paiement : {lastSale.paymentMethod} · Reçu :{' '}
            {formatDzd(lastSale.amountTenderedMinor)} · Rendu : {formatDzd(lastSale.changeDueMinor)}
          </Text>
          {lastSale.lines.map((l) => (
            <Text key={l.id} style={styles.meta}>
              • {l.snapshotName} × {l.quantity} = {formatDzd(l.lineTotalMinor)}
            </Text>
          ))}
          <Text style={styles.totalLine}>
            Sous-total : {formatDzd(lastSale.subtotalMinor)} · Remise : {formatDzd(lastSale.discountMinor)} · Total TTC :{' '}
            {formatDzd(lastSale.totalMinor)}
          </Text>
          <View style={styles.row}>
            <Pressable
              onPress={() => void handlePreviewReceipt(lastSale.id)}
              disabled={busy}
              style={styles.secondaryBtn}
            >
              <Text style={styles.secondaryBtnText}>Aperçu ticket ESC/POS</Text>
            </Pressable>
            <Pressable
              onPress={() => void handlePrintSale(lastSale.id)}
              disabled={busy}
              style={styles.primaryBtn}
            >
              <Text style={styles.primaryBtnText}>Imprimer le ticket</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <View style={styles.panel}>
        <Text style={styles.title}>Imprimante thermique ESC/POS & tiroir-caisse</Text>
        <View style={styles.chipGrid}>
          <Pressable
            onPress={() => setPrinterMode('windows_spooler')}
            style={[styles.methodChip, printerMode === 'windows_spooler' && styles.methodChipActive]}
          >
            <Text style={printerMode === 'windows_spooler' ? styles.methodActiveText : styles.methodText}>
              Imprimante Windows (USB / Spooler)
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setPrinterMode('tcp')}
            style={[styles.methodChip, printerMode === 'tcp' && styles.methodChipActive]}
          >
            <Text style={printerMode === 'tcp' ? styles.methodActiveText : styles.methodText}>
              Imprimante réseau TCP (port 9100)
            </Text>
          </Pressable>
          {([32, 42, 48] as const).map((w) => (
            <Pressable
              key={w}
              onPress={() => setPaperWidth(w)}
              style={[styles.methodChip, paperWidth === w && styles.methodChipActive]}
            >
              <Text style={paperWidth === w ? styles.methodActiveText : styles.methodText}>
                {w} col. ({w === 32 ? '58 mm' : '80 mm'})
              </Text>
            </Pressable>
          ))}
          <Pressable
            onPress={() => setOpenDrawer((v) => !v)}
            style={[styles.methodChip, openDrawer && styles.methodChipActive]}
          >
            <Text style={openDrawer ? styles.methodActiveText : styles.methodText}>
              {openDrawer ? 'Tiroir-caisse : Ouvrir' : 'Tiroir-caisse : Fermé'}
            </Text>
          </Pressable>
        </View>
        {printerMode === 'windows_spooler' ? (
          <TextInput
            value={windowsPrinterName}
            onChangeText={setWindowsPrinterName}
            placeholder="Nom imprimante Windows (vide = imprimante par défaut)"
            style={styles.input}
          />
        ) : (
          <View style={styles.row}>
            <TextInput
              value={printerHost}
              onChangeText={setPrinterHost}
              placeholder="Hôte / IP (ex: 192.168.1.50)"
              style={[styles.input, styles.flex1]}
            />
            <TextInput
              value={printerPort}
              onChangeText={setPrinterPort}
              keyboardType="numeric"
              placeholder="Port (9100)"
              style={[styles.input, { width: 110 }]}
            />
          </View>
        )}
        <Pressable onPress={() => void handlePrintTest()} disabled={busy} style={styles.secondaryBtn}>
          <Text style={styles.secondaryBtnText}>Imprimer un ticket test</Text>
        </Pressable>
        {receiptPreviewText ? (
          <View style={[styles.highlightBox, { backgroundColor: '#f8fafc', borderColor: '#cbd5e1' }]}>
            <Text style={styles.subTitle}>Aperçu ticket thermique</Text>
            <Text style={{ fontFamily: 'monospace', fontSize: 12, color: '#0f172a' }}>
              {receiptPreviewText}
            </Text>
          </View>
        ) : null}
      </View>

      <View style={styles.panel}>
        <Text style={styles.title}>Ventes récentes & retours</Text>
        {canRefund ? (
          <View style={styles.row}>
            <TextInput
              value={returnReason}
              onChangeText={setReturnReason}
              placeholder="Motif du retour"
              style={[styles.input, styles.flex1]}
            />
            <Pressable
              onPress={() =>
                setReturnCondition((c) => (c === 'resellable' ? 'damaged' : 'resellable'))
              }
              style={styles.secondaryBtn}
            >
              <Text style={styles.secondaryBtnText}>
                État : {returnCondition === 'resellable' ? 'Revendable (remise stock)' : 'Endommagé'}
              </Text>
            </Pressable>
          </View>
        ) : null}
        {sales.map((sale) => (
          <View key={sale.id} style={styles.saleRow}>
            <View style={styles.flex1}>
              <Text style={styles.lineTitle}>
                {sale.receiptNumber} · {formatDzd(sale.totalMinor)} ({sale.paymentMethod})
              </Text>
              <Text style={styles.meta}>
                {sale.finalizedAt} · {sale.cashierName} · {sale.lines.length} ligne(s)
              </Text>
            </View>
            <View style={styles.row}>
              <Pressable
                onPress={() => void handlePreviewReceipt(sale.id)}
                disabled={busy}
                style={styles.smallBtn}
              >
                <Text style={styles.smallBtnText}>Aperçu</Text>
              </Pressable>
              <Pressable
                onPress={() => void handlePrintSale(sale.id)}
                disabled={busy}
                style={styles.smallBtn}
              >
                <Text style={styles.smallBtnText}>Imprimer</Text>
              </Pressable>
              {canRefund ? (
                <Pressable
                  onPress={() => {
                    if (returnSaleId === sale.id) {
                      void handleCreateFullReturn(sale);
                    } else {
                      setReturnSaleId(sale.id);
                    }
                  }}
                  style={styles.smallBtn}
                >
                  <Text style={styles.smallBtnText}>
                    {returnSaleId === sale.id ? 'Confirmer retour total' : 'Retour'}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ))}

        {returns.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.subTitle}>Derniers retours ({returns.length})</Text>
            {returns.slice(0, 5).map((ret) => (
              <Text key={ret.id} style={styles.meta}>
                {ret.returnNumber} · Ticket {ret.sourceReference} · {formatDzd(ret.refundAmountMinor)} · {ret.status}
              </Text>
            ))}
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { backgroundColor: '#fff', borderRadius: 16, padding: 16, marginBottom: 16, borderWidth: 1, borderColor: '#D7D1C3' },
  posWorkspace: { flexDirection: 'row-reverse', alignItems: 'flex-start', gap: 12 },
  catalogPanel: { flex: 1, minWidth: 0 },
  cartPanel: { width: '66%', maxWidth: '66%', minWidth: 360 },
  title: { color: '#1D2420', fontSize: 16, fontWeight: '700', marginBottom: 10 },
  subTitle: { color: '#1D2420', fontSize: 14, fontWeight: '700', marginBottom: 8 },
  notice: { color: '#047857', fontSize: 13, fontWeight: '600', marginBottom: 10 },
  meta: { color: '#637187', fontSize: 12, lineHeight: 18 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 8 },
  flex1: { flex: 1, minWidth: 160 },
  input: { borderWidth: 1, borderColor: '#D7D1C3', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13, color: '#1D2420', backgroundColor: '#F9F7F2', marginBottom: 8 },
  primaryBtn: { backgroundColor: '#FF8500', borderRadius: 10, paddingHorizontal: 16, paddingVertical: 12, alignSelf: 'flex-start' },
  primaryBtnText: { color: '#061F3A', fontSize: 13, fontWeight: '700' },
  secondaryBtn: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 9, backgroundColor: '#f8fafc', alignSelf: 'flex-start' },
  secondaryBtnText: { color: '#1b293d', fontSize: 12, fontWeight: '700' },
  disabled: { opacity: 0.5 },
  highlightBox: { backgroundColor: '#f0fdf4', borderRadius: 8, padding: 12, marginTop: 8, borderWidth: 1, borderColor: '#bbf7d0' },
  error: { color: '#b91c1c', fontSize: 12, fontWeight: '600', marginTop: 8 },
  success: { color: '#047857', fontSize: 12, fontWeight: '600', marginTop: 8 },
  chipGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  categoryRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 },
  categoryChip: { borderWidth: 1, borderColor: '#D7D1C3', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, backgroundColor: '#fff' },
  categoryChipActive: { backgroundColor: '#1D2420', borderColor: '#1D2420' },
  categoryChipText: { color: '#5F6C64', fontSize: 12, fontWeight: '600' },
  categoryChipActiveText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  productGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  productChip: { borderWidth: 1, borderColor: '#D7D1C3', borderRadius: 12, padding: 12, backgroundColor: '#fff', minWidth: 170, minHeight: 112, justifyContent: 'space-between' },
  productChipName: { color: '#1D2420', fontSize: 14, fontWeight: '700' },
  productChipMeta: { color: '#5F6C64', fontSize: 11, marginTop: 6 },
  section: { marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: '#E2DDD0' },
  cartLine: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#F0ECE2' },
  lineTitle: { color: '#172235', fontSize: 13, fontWeight: '700' },
  qtyBtn: { borderWidth: 1, borderColor: '#D7D1C3', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 7, backgroundColor: '#fff', minWidth: 36, alignItems: 'center' },
  qtyBtnText: { color: '#172235', fontWeight: '700', fontSize: 14 },
  methodChip: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: '#fff' },
  methodChipActive: { borderColor: '#082F56', backgroundColor: '#082F56' },
  methodText: { color: '#475569', fontSize: 12, fontWeight: '600' },
  methodActiveText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  totalLine: { color: '#1D2420', fontSize: 26, fontWeight: '800', marginVertical: 14 },
  saleRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#F0ECE2' },
  smallBtn: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 6, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: '#fff' },
  smallBtnText: { color: '#1b293d', fontSize: 11, fontWeight: '700' },
});

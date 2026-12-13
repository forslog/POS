import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ClipboardList, Download, LoaderCircle, RefreshCw, ScanBarcode, XCircle } from 'lucide-react';
import { supabase, supabaseConfigured } from '../auth/supabase';
import { generateCsvContent } from '../domain/reports';
import { resolveProductFromScan } from '../domain/rules';
import type { Product, StaffRole } from '../domain/types';

interface StockCountPanelProps {
  organizationId: string;
  role: StaffRole;
  products?: Product[];
}

interface WarehouseOption {
  id: string;
  name: string;
  store_id: string | null;
  status: string;
}

interface StockCountHeader {
  id: string;
  count_number: string;
  status: string;
  started_at: string;
  completed_at: string | null;
  snapshot_at: string | null;
  notes: string | null;
  final_result: unknown;
}

interface StockCountLine {
  id: string;
  product_id: string;
  variant_id: string | null;
  expected_quantity: number;
  counted_quantity: number | null;
  count_note: string | null;
  product_sku_snapshot: string | null;
  product_name_snapshot: string | null;
  variant_sku_snapshot: string | null;
  variant_name_snapshot: string | null;
  unit_snapshot: string | null;
}

const PAGE_SIZE = 30;

function downloadCsv(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function StockCountPanel({ organizationId, role, products = [] }: StockCountPanelProps) {
  const canManage = role === 'owner' || role === 'admin' || role === 'manager';
  const [warehouses, setWarehouses] = useState<WarehouseOption[]>([]);
  const [warehouseId, setWarehouseId] = useState('');
  const [history, setHistory] = useState<StockCountHeader[]>([]);
  const [selectedCountId, setSelectedCountId] = useState('');
  const [lines, setLines] = useState<StockCountLine[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState('');
  const [search, setSearch] = useState('');
  const [scanInput, setScanInput] = useState('');
  const [highlightedLineId, setHighlightedLineId] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [lineCount, setLineCount] = useState(0);
  const [countedCount, setCountedCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [savingLine, setSavingLine] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const qtyInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  useEffect(() => {
    if (!supabaseConfigured) {
      setLoading(false);
      return;
    }
    let active = true;
    setWarehouseId('');
    setSelectedCountId('');
    void supabase.from('warehouses')
      .select('id,name,store_id,status')
      .eq('organization_id', organizationId)
      .eq('status', 'active')
      .order('name')
      .range(0, 199)
      .then(({ data, error: queryError }) => {
        if (!active) return;
        if (queryError) setError(queryError.message);
        const next = data || [];
        setWarehouses(next);
        setWarehouseId(next[0]?.id || '');
        if (!next.length) setLoading(false);
      });
    return () => { active = false; };
  }, [organizationId]);

  useEffect(() => {
    if (!supabaseConfigured || !warehouseId) return;
    let active = true;
    setLoading(true);
    setError('');
    void supabase.from('stock_counts')
      .select('id,count_number,status,started_at,completed_at,snapshot_at,notes,final_result')
      .eq('organization_id', organizationId)
      .eq('warehouse_id', warehouseId)
      .order('started_at', { ascending: false })
      .range(0, 19)
      .then(({ data, error: queryError }) => {
        if (!active) return;
        if (queryError) {
          setError(queryError.message);
          setHistory([]);
        } else {
          const next = (data || []) as StockCountHeader[];
          setHistory(next);
          const activeCount = next.find((count) => count.status === 'in_progress');
          setSelectedCountId(activeCount?.id || next[0]?.id || '');
        }
        setLoading(false);
      });
    return () => { active = false; };
  }, [organizationId, warehouseId, refreshKey]);

  useEffect(() => {
    if (!supabaseConfigured || !selectedCountId) {
      setLines([]);
      setLineCount(0);
      setCountedCount(0);
      if (!supabaseConfigured) setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    void Promise.all([
      supabase.from('stock_count_lines')
        .select('id,product_id,variant_id,expected_quantity,counted_quantity,count_note,product_sku_snapshot,product_name_snapshot,variant_sku_snapshot,variant_name_snapshot,unit_snapshot', { count: 'exact' })
        .eq('organization_id', organizationId)
        .eq('stock_count_id', selectedCountId)
        .order('product_name_snapshot')
        .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1),
      supabase.from('stock_count_lines')
        .select('id', { count: 'exact', head: true })
        .eq('organization_id', organizationId)
        .eq('stock_count_id', selectedCountId)
        .not('counted_quantity', 'is', null),
    ]).then(([linesResult, countedResult]) => {
      if (!active) return;
      if (linesResult.error || countedResult.error) {
        setError((linesResult.error || countedResult.error)?.message || 'Chargement des lignes impossible.');
      } else {
        const next = (linesResult.data || []) as StockCountLine[];
        setLines(next);
        setLineCount(linesResult.count || 0);
        setCountedCount(countedResult.count || 0);
        setDrafts((current) => ({
          ...current,
          ...Object.fromEntries(next.map((line) => [
            line.id,
            line.counted_quantity === null ? '' : String(line.counted_quantity),
          ])),
        }));
        setNoteDrafts((current) => ({
          ...current,
          ...Object.fromEntries(next.map((line) => [
            line.id,
            line.count_note ?? '',
          ])),
        }));
      }
      setLoading(false);
    });
    return () => { active = false; };
  }, [organizationId, selectedCountId, page, refreshKey]);

  const selectedCount = history.find((count) => count.id === selectedCountId) || null;
  const filteredLines = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    if (!term) return lines;
    return lines.filter((line) =>
      (line.product_name_snapshot || '').toLocaleLowerCase().includes(term) ||
      (line.product_sku_snapshot || '').toLocaleLowerCase().includes(term) ||
      (line.variant_name_snapshot || '').toLocaleLowerCase().includes(term) ||
      (line.variant_sku_snapshot || '').toLocaleLowerCase().includes(term),
    );
  }, [lines, search]);

  async function startCount() {
    if (!supabaseConfigured || !canManage || !warehouseId) return;
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      const { data, error: rpcError } = await supabase.rpc('pos_start_stock_count', {
        p_request: {
          organization_id: organizationId,
          warehouse_id: warehouseId,
          idempotency_key: `stock-count:${organizationId}:${warehouseId}:${crypto.randomUUID()}`,
          notes: notes.trim() || null,
        },
      });
      if (rpcError) throw new Error(rpcError.message);
      const result = data as { stock_count_id?: string; count_number?: string; line_count?: number };
      if (!result.stock_count_id) throw new Error('La session de comptage n’a pas retourné son identifiant.');
      setSelectedCountId(result.stock_count_id);
      setPage(0);
      setNotes('');
      setFeedback(`Comptage ${result.count_number || ''} démarré : ${result.line_count || 0} lignes figées depuis le ledger.`);
      setRefreshKey((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Démarrage du comptage impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function saveLine(line: StockCountLine) {
    if (!supabaseConfigured || !canManage || selectedCount?.status !== 'in_progress') return;
    const value = (drafts[line.id] ?? '').trim().replace(',', '.');
    if (!value || !Number.isFinite(Number(value)) || Number(value) < 0) {
      setError('Saisissez une quantité comptée valide, supérieure ou égale à zéro.');
      return;
    }
    const cleanNote = (noteDrafts[line.id] ?? '').trim().slice(0, 500) || null;
    setSavingLine(line.id);
    setError('');
    setFeedback('');
    try {
      const { error: rpcError } = await supabase.rpc('pos_record_stock_count_line', {
        p_request: {
          organization_id: organizationId,
          stock_count_id: selectedCountId,
          line_id: line.id,
          counted_quantity: Number(value),
          count_note: cleanNote,
        },
      });
      if (rpcError) throw new Error(rpcError.message);
      setLines((current) => current.map((item) => item.id === line.id
        ? { ...item, counted_quantity: Number(value), count_note: cleanNote }
        : item));
      setCountedCount((count) => line.counted_quantity === null ? count + 1 : count);
      setFeedback('Quantité et note enregistrées.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Enregistrement de la quantité impossible.');
    } finally {
      setSavingLine(null);
    }
  }

  async function finalizeCount() {
    if (!supabaseConfigured || !canManage || !selectedCountId) return;
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      const { data, error: rpcError } = await supabase.rpc('pos_finalize_stock_count', {
        p_request: { organization_id: organizationId, stock_count_id: selectedCountId },
      });
      if (rpcError) throw new Error(rpcError.message);
      const result = data as { movement_count?: number; variance_line_count?: number; status?: string };
      setFeedback(`Inventaire validé. ${result.movement_count || 0} mouvement(s) d’ajustement créé(s).`);
      setRefreshKey((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Validation de l’inventaire impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function cancelCount() {
    if (!supabaseConfigured || !canManage || !selectedCountId) return;
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      const { error: rpcError } = await supabase.rpc('pos_cancel_stock_count', {
        p_request: { organization_id: organizationId, stock_count_id: selectedCountId, reason: 'Annulation depuis le Backoffice' },
      });
      if (rpcError) throw new Error(rpcError.message);
      setFeedback('Comptage annulé. Aucun mouvement de stock n’a été créé.');
      setRefreshKey((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Annulation impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleQuickScan(rawInput: string) {
    const code = rawInput.trim();
    if (!code || !selectedCountId) return;
    setError('');
    setFeedback('');

    const matchedProduct = products.length > 0 ? resolveProductFromScan(products, code) : null;
    const matchedProductId = matchedProduct ? matchedProduct.id : null;
    const normalized = code.toLocaleLowerCase();
    const localMatch = lines.find((line) =>
      (matchedProductId && line.product_id === matchedProductId) ||
      (line.product_sku_snapshot || '').toLocaleLowerCase() === normalized ||
      (line.variant_sku_snapshot || '').toLocaleLowerCase() === normalized,
    );

    if (localMatch) {
      setSearch('');
      setHighlightedLineId(localMatch.id);
      setScanInput('');
      setFeedback(`Article trouvé : ${localMatch.product_name_snapshot || localMatch.product_sku_snapshot}. Saisissez la quantité comptée.`);
      requestAnimationFrame(() => {
        const input = qtyInputRefs.current[localMatch.id];
        input?.focus();
        input?.select();
      });
      return;
    }

    if (supabaseConfigured && matchedProductId) {
      const { data: remoteMatch } = await supabase.from('stock_count_lines')
        .select('id,product_name_snapshot,product_sku_snapshot')
        .eq('organization_id', organizationId)
        .eq('stock_count_id', selectedCountId)
        .eq('product_id', matchedProductId)
        .limit(1);
      if (remoteMatch && remoteMatch.length > 0) {
        const label = remoteMatch[0].product_name_snapshot || remoteMatch[0].product_sku_snapshot || code;
        setFeedback(`"${label}" figure dans cet inventaire sur une autre page. Utilisez Suivant/Précédent pour y accéder.`);
        setScanInput('');
        return;
      }
    }

    setError(`Aucun article correspondant à "${code}" sur cette session d’inventaire.`);
  }

  async function exportCsv() {
    if (!selectedCount) return;
    setExporting(true);
    setError('');
    try {
      let allLines = lines;
      if (supabaseConfigured && lineCount > lines.length) {
        const { data, error: fetchError } = await supabase.from('stock_count_lines')
          .select('id,product_id,variant_id,expected_quantity,counted_quantity,count_note,product_sku_snapshot,product_name_snapshot,variant_sku_snapshot,variant_name_snapshot,unit_snapshot')
          .eq('organization_id', organizationId)
          .eq('stock_count_id', selectedCount.id)
          .order('product_name_snapshot')
          .range(0, 4999);
        if (fetchError) throw new Error(fetchError.message);
        allLines = (data || []) as StockCountLine[];
      }
      const csv = generateCsvContent(
        ['Comptage', 'Statut', 'SKU', 'Produit', 'Variante', 'Unité', 'Attendu', 'Compté', 'Écart', 'Note'],
        allLines.map((line) => [
          selectedCount.count_number,
          selectedCount.status,
          line.variant_sku_snapshot || line.product_sku_snapshot || line.product_id,
          line.product_name_snapshot || '',
          line.variant_name_snapshot || '',
          line.unit_snapshot || '',
          line.expected_quantity,
          line.counted_quantity === null ? '' : line.counted_quantity,
          line.counted_quantity === null ? '' : line.counted_quantity - line.expected_quantity,
          line.count_note || '',
        ]),
      );
      downloadCsv(`${selectedCount.count_number}.csv`, csv);
      setFeedback(`Export CSV généré (${allLines.length} ligne(s)).`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Export CSV impossible.');
    } finally {
      setExporting(false);
    }
  }

  const isEditable = canManage && selectedCount?.status === 'in_progress';

  return (
    <section className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Inventaire physique</h2>
          <p className="mt-1 text-sm text-[#5F6C64] dark:text-[#B6C1B9]">
            Le comptage fige temporairement les mouvements du dépôt. La validation écrit les écarts dans le ledger de façon atomique.
          </p>
        </div>
        <button type="button" onClick={() => setRefreshKey((value) => value + 1)}
          disabled={loading || !supabaseConfigured} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs disabled:opacity-50">
          <RefreshCw className="h-3.5 w-3.5" /> Actualiser
        </button>
      </header>

      {!supabaseConfigured ? (
        <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          Backend Supabase non configuré dans cet environnement. Les opérations d’inventaire nécessitent une connexion Supabase active.
        </p>
      ) : null}

      {error ? <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
      {feedback ? <p role="status" className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-800">{feedback}</p> : null}

      <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-4">
        <label className="block text-sm font-medium" htmlFor="stock-count-warehouse">Dépôt</label>
        <select id="stock-count-warehouse" value={warehouseId} onChange={(event) => {
          setWarehouseId(event.target.value);
          setSelectedCountId('');
          setPage(0);
        }} className="mt-2 w-full rounded-lg border bg-transparent p-3">
          {warehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>)}
        </select>
        {!warehouses.length ? <p className="mt-2 text-sm text-[#5F6C64]">Aucun dépôt actif disponible.</p> : null}
      </div>

      {!history.some((count) => count.status === 'in_progress') ? (
        <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-4">
          <h3 className="font-semibold">Démarrer un comptage</h3>
          <label htmlFor="stock-count-notes" className="mt-3 block text-xs font-medium">Note (facultatif)</label>
          <input id="stock-count-notes" value={notes} onChange={(event) => setNotes(event.target.value)}
            maxLength={2000} placeholder="Inventaire de fin de journée…" className="mt-1 w-full rounded-lg border bg-transparent p-3 text-sm" />
          <button type="button" onClick={() => void startCount()} disabled={!supabaseConfigured || !canManage || !warehouseId || busy || loading}
            className="mt-3 rounded-lg bg-[#2F684E] px-4 py-3 text-sm font-medium text-white disabled:opacity-50">
            {busy ? 'Démarrage…' : 'Démarrer le comptage'}
          </button>
        </div>
      ) : null}

      {history.length ? (
        <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-4">
          <h3 className="font-semibold">Historique des comptages</h3>
          <div className="mt-2 flex flex-nowrap overflow-x-auto no-scrollbar gap-2 pb-1">
            {history.map((count) => (
              <button key={count.id} type="button" onClick={() => { setSelectedCountId(count.id); setPage(0); setHighlightedLineId(null); }}
                className={`min-h-[40px] rounded-lg border px-3 py-2 text-xs whitespace-nowrap shrink-0 ${selectedCountId === count.id ? 'border-[#2F684E] bg-[#2F684E]/10 font-semibold' : 'border-[#D7D1C3] dark:border-[#2C3731]'}`}>
                {count.count_number} · {count.status}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {selectedCount ? (
        <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-semibold flex items-center gap-2"><ClipboardList className="h-4 w-4" /> {selectedCount.count_number}</h3>
              <p className="mt-1 text-xs text-[#5F6C64] dark:text-[#B6C1B9]">
                État : {selectedCount.status} · {countedCount}/{lineCount} lignes comptées
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => void exportCsv()} disabled={exporting || lineCount === 0}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-3 py-2 min-h-[40px] text-xs font-medium disabled:opacity-50 whitespace-nowrap">
                <Download className="h-3.5 w-3.5" /> {exporting ? 'Export…' : 'Export CSV'}
              </button>
              {isEditable ? (
                <>
                  <button type="button" onClick={() => void cancelCount()} disabled={busy}
                    className="inline-flex items-center gap-2 rounded-lg border border-red-300 px-3 py-2 min-h-[40px] text-xs text-red-700 disabled:opacity-50 whitespace-nowrap">
                    <XCircle className="h-4 w-4" /> Annuler
                  </button>
                  <button type="button" onClick={() => void finalizeCount()} disabled={busy || loading || lineCount===0 || countedCount!==lineCount}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#2F684E] px-3 py-2 min-h-[40px] text-xs font-medium text-white disabled:opacity-50 whitespace-nowrap">
                    {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                    Valider l’inventaire
                  </button>
                </>
              ) : null}
            </div>
          </div>

          {isEditable ? <p className="mt-3 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
            Les ventes et ajustements de ce dépôt sont temporairement refusés jusqu’à la validation ou l’annulation du comptage.
          </p> : null}

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto">
              <input value={search} onChange={(event) => setSearch(event.target.value)}
                placeholder="Filtrer cette page…" aria-label="Filtrer les articles"
                className="w-full sm:w-56 min-h-[42px] rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-transparent px-3 py-2 text-sm" />
              <div className="relative w-full sm:w-64">
                <ScanBarcode className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5F6C64]" />
                <input
                  value={scanInput}
                  onChange={(event) => setScanInput(event.target.value.toUpperCase())}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === 'Tab') {
                      if (scanInput.trim()) {
                        event.preventDefault();
                        void handleQuickScan(scanInput);
                      }
                    }
                  }}
                  autoCapitalize="characters"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder="Scanner code-barres / SKU (Entrée)"
                  aria-label="Scanner un article pour inventaire"
                  className="w-full min-h-[42px] rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-transparent pl-8 pr-3 py-2 font-mono-tabular text-sm uppercase"
                />
              </div>
            </div>
            <span className="text-xs text-[#5F6C64] font-mono-tabular">Page {page + 1} · {lineCount} lignes</span>
          </div>

          {loading ? <p className="mt-4 text-sm">Chargement des lignes…</p> : (
            <div className="mt-3 divide-y divide-[#E8E3D8] dark:divide-[#2C3731]">
              {filteredLines.map((line) => (
                <div
                  key={line.id}
                  className={`grid grid-cols-1 gap-2.5 sm:gap-3 py-3 md:grid-cols-[minmax(0,1fr)_96px_96px_auto] md:items-center ${
                    highlightedLineId === line.id ? 'rounded-xl bg-[#2F684E]/10 px-2' : ''
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium">{line.product_name_snapshot || line.product_sku_snapshot || line.product_id}
                      {line.variant_name_snapshot ? ` · ${line.variant_name_snapshot}` : ''}
                    </div>
                    <div className="text-xs text-[#5F6C64] dark:text-[#B6C1B9]">
                      {line.product_sku_snapshot}{line.variant_sku_snapshot ? ` / ${line.variant_sku_snapshot}` : ''} · Attendu : {line.expected_quantity} {line.unit_snapshot || ''}
                    </div>
                    {!isEditable && line.count_note ? <div className="mt-1 text-xs text-[#5F6C64]">{line.count_note}</div> : null}
                  </div>
                  <div className="flex items-center gap-4 md:contents">
                    <div className="text-xs">
                      <span className="text-[#5F6C64]">Compté : </span>
                      <strong className="font-mono-tabular">{line.counted_quantity === null ? '—' : line.counted_quantity}</strong>
                    </div>
                    <div className="text-xs">
                      <span className="text-[#5F6C64]">Écart : </span>
                      <strong className="font-mono-tabular">{line.counted_quantity === null ? '—' : line.counted_quantity - line.expected_quantity}</strong>
                    </div>
                  </div>
                  {isEditable ? (
                    <div className="flex items-center gap-2">
                      <label className="sr-only" htmlFor={`stock-count-line-${line.id}`}>Quantité comptée</label>
                      <input
                        ref={(el) => { qtyInputRefs.current[line.id] = el; }}
                        id={`stock-count-line-${line.id}`}
                        type="number"
                        min="0"
                        step="0.001"
                        value={drafts[line.id] ?? ''}
                        onChange={(event) => setDrafts((current) => ({ ...current, [line.id]: event.target.value }))}
                        className="w-24 shrink-0 min-h-[42px] rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-transparent px-2 py-2 text-right text-sm font-mono-tabular"
                      />
                      <label className="sr-only" htmlFor={`stock-count-note-${line.id}`}>Note de comptage</label>
                      <input
                        id={`stock-count-note-${line.id}`}
                        type="text"
                        maxLength={500}
                        placeholder="Note (optionnel)"
                        value={noteDrafts[line.id] ?? ''}
                        onChange={(event) => setNoteDrafts((current) => ({ ...current, [line.id]: event.target.value }))}
                        className="flex-1 min-w-[110px] sm:w-40 min-h-[42px] rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-transparent px-2 py-2 text-xs"
                      />
                      <button type="button" onClick={() => void saveLine(line)} disabled={savingLine===line.id}
                        aria-label="Enregistrer quantité" className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center shrink-0 rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] p-2 disabled:opacity-50 hover:border-[#2F684E]">
                        {savingLine===line.id ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                      </button>
                    </div>
                  ) : null}
                </div>
              ))}
              {!filteredLines.length ? <p className="py-4 text-sm text-[#5F6C64]">Aucun article sur cette page.</p> : null}
            </div>
          )}

          <div className="mt-4 flex justify-between gap-2">
            <button type="button" disabled={page===0 || loading} onClick={() => setPage((value) => Math.max(0,value-1))}
              className="min-h-[40px] rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-3.5 py-2 text-xs disabled:opacity-40">Précédent</button>
            <button type="button" disabled={(page+1)*PAGE_SIZE>=lineCount || loading} onClick={() => setPage((value) => value+1)}
              className="min-h-[40px] rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-3.5 py-2 text-xs disabled:opacity-40">Suivant</button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

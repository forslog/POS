import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileJson, PackagePlus, Trash2, Upload } from 'lucide-react';
import { supabase, supabaseConfigured } from '../auth/supabase';

interface ScrapedDemoProduct {
  source: string;
  sourceUrl: string;
  sourceId: string;
  name: string;
  brand: string | null;
  manufacturerReference: string | null;
  barcode: string | null;
  description: string | null;
  imageUrl: string | null;
  sourcePrice: number | null;
  sourceCurrency: string | null;
  category: string;
  unit: string;
  isDemo: boolean;
  isPublic: boolean;
}

interface DemoScrapeFile {
  schemaVersion: number;
  source: string;
  generatedAt: string;
  products: ScrapedDemoProduct[];
}

interface ImportedDemoProduct {
  id: string;
  sku: string;
  name: string;
  category: string | null;
  created_at: string;
  is_active: boolean;
  is_public: boolean;
  metadata: Record<string, unknown> | null;
}

interface DemoProductImportPanelProps {
  organizationId: string;
  canImport: boolean;
  isOnline: boolean;
}

function isScrapedProduct(value: unknown): value is ScrapedDemoProduct {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  const sourceUrl = typeof item.sourceUrl === 'string' ? item.sourceUrl : '';
  const mbbAnchor = sourceUrl.match(/^https:\/\/(www\.)?mbb-dz\.com\/#product-([A-Z0-9-]+)$/i);
  const allowedSourceUrl =
    /^https:\/\/(www\.)?cad-dz\.com\/produits\/plomberie\/[^?#\s]*$/i.test(sourceUrl) ||
    /^https:\/\/(www\.)?energical\.com\/fr\/produit\/[^?#\s]*$/i.test(sourceUrl) ||
    /^https:\/\/(www\.)?mbb-dz\.com\/\d{4}\/\d{2}\/[^?#\s]*\.html$/i.test(sourceUrl) ||
    Boolean(mbbAnchor && typeof item.sourceId === 'string' && item.sourceId.toUpperCase() === mbbAnchor[2].toUpperCase());
  const allowedImageUrl = item.imageUrl === null || (
    typeof item.imageUrl === 'string' &&
    /^https:\/\/(www\.)?(cad-dz\.com|energical\.com|mbb-dz\.com)\//i.test(item.imageUrl)
  );
  return item.isDemo === true
    && item.isPublic === false
    && typeof item.source === 'string'
    && typeof item.name === 'string'
    && item.name.trim().length >= 3
    && item.name.length <= 240
    && allowedSourceUrl
    && allowedImageUrl;
}

export function DemoProductImportPanel({ organizationId, canImport, isOnline }: DemoProductImportPanelProps) {
  const [fileName, setFileName] = useState('');
  const [records, setRecords] = useState<ScrapedDemoProduct[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [cleanupBusy, setCleanupBusy] = useState(false);
  const [confirmCleanupTarget, setConfirmCleanupTarget] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [importedProducts, setImportedProducts] = useState<ImportedDemoProduct[]>([]);

  async function refreshImportedProducts() {
    if (!supabaseConfigured || !organizationId) return;
    const { data, error } = await supabase.from('products')
      .select('id, sku, name, category, created_at, is_active, is_public, metadata')
      .eq('organization_id', organizationId)
      .eq('is_demo', true)
      .not('metadata->>demo_source_url', 'is', null)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .range(0, 99);
    if (!error) setImportedProducts((data || []) as ImportedDemoProduct[]);
  }

  useEffect(() => {
    let cancelled = false;
    async function loadImportedProducts() {
      if (!supabaseConfigured || !organizationId) return;
      const { data, error } = await supabase.from('products')
        .select('id, sku, name, category, created_at, is_active, is_public, metadata')
        .eq('organization_id', organizationId)
        .eq('is_demo', true)
        .not('metadata->>demo_source_url', 'is', null)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .range(0, 99);
      if (!cancelled && !error) setImportedProducts((data || []) as ImportedDemoProduct[]);
    }
    void loadImportedProducts();
    return () => { cancelled = true; };
  }, [organizationId]);

  const duplicateUrls = useMemo(() => {
    const counts = new Map<string, number>();
    for (const record of records) counts.set(record.sourceUrl, (counts.get(record.sourceUrl) || 0) + 1);
    return new Set([...counts].filter(([, count]) => count > 1).map(([url]) => url));
  }, [records]);

  const selectable = useMemo(
    () => records.filter((record) => !duplicateUrls.has(record.sourceUrl)),
    [records, duplicateUrls],
  );

  const importedBatches = useMemo(() => {
    const batches = new Map<string, { batchId: string; count: number; latestAt: string; source: string }>();
    for (const product of importedProducts) {
      const batchId = typeof product.metadata?.demo_batch_id === 'string' ? product.metadata.demo_batch_id : '';
      if (!batchId) continue;
      const source = typeof product.metadata?.demo_source === 'string' ? product.metadata.demo_source : 'Source';
      const existing = batches.get(batchId);
      if (!existing) {
        batches.set(batchId, { batchId, count: 1, latestAt: product.created_at, source });
      } else {
        existing.count += 1;
        if (product.created_at > existing.latestAt) existing.latestAt = product.created_at;
      }
    }
    return [...batches.values()].sort((a, b) => b.latestAt.localeCompare(a.latestAt));
  }, [importedProducts]);

  async function handleFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setFeedback(null);
    try {
      if (file.size > 2_000_000) throw new Error('Fichier trop volumineux (maximum 2 Mo).');
      const parsed = JSON.parse(await file.text()) as Partial<DemoScrapeFile>;
      if (parsed.schemaVersion !== 1 || !Array.isArray(parsed.products)) {
        throw new Error('Format JSON non reconnu. Utilisez le fichier généré par le scraper POS.');
      }
      if (parsed.products.length > 100) throw new Error('Le fichier dépasse la limite de 100 fiches.');
      if (!parsed.products.every(isScrapedProduct)) {
        throw new Error('Certaines fiches sont invalides ou ne proviennent pas de la source autorisée.');
      }
      const unique = parsed.products.filter((item, index, all) =>
        all.findIndex((candidate) => candidate.sourceUrl === item.sourceUrl) === index);
      setRecords(unique);
      setSelected(new Set(unique.slice(0, 50).map((item) => item.sourceUrl)));
      setFileName(file.name);
      setFeedback({
        type: 'info',
        message: unique.length + ' fiche(s) chargée(s). Sélectionnez au maximum 50 produits pour un lot.',
      });
    } catch (error) {
      setRecords([]);
      setSelected(new Set());
      setFileName('');
      setFeedback({ type: 'error', message: error instanceof Error ? error.message : 'Fichier invalide.' });
    } finally {
      event.target.value = '';
    }
  }

  function toggle(sourceUrl: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(sourceUrl)) next.delete(sourceUrl);
      else if (next.size < 50) next.add(sourceUrl);
      return next;
    });
  }

  async function importSelected() {
    if (!supabaseConfigured || !canImport || !isOnline || busy || !organizationId || selected.size < 1 || selected.size > 50) return;
    setBusy(true);
    setFeedback(null);
    try {
      const products = records.filter((record) => selected.has(record.sourceUrl));
      const idempotencyKey = 'demo-import:' + crypto.randomUUID();
      const { data, error } = await supabase.functions.invoke('import-demo-products', {
        body: { organizationId, idempotencyKey, products },
      });
      if (error) throw new Error(error.message || 'Échec de l’import sécurisé.');
      if (!data?.ok || !data?.result) throw new Error(data?.error || 'Réponse serveur invalide.');
      const created = Number(data.result.created || 0);
      const skipped = Number(data.result.skipped || 0);
      await refreshImportedProducts();
      setFeedback({
        type: 'success',
        message: created + ' produit(s) démo créé(s), ' + skipped + ' ignoré(s). Aucun stock ni prix de vente créé.',
      });
    } catch (error) {
      setFeedback({ type: 'error', message: error instanceof Error ? error.message : 'Import impossible.' });
    } finally {
      setBusy(false);
    }
  }

  async function cleanupDemoBatch(target: string) {
    if (!supabaseConfigured || !canImport || !isOnline || cleanupBusy || !organizationId) return;
    setCleanupBusy(true);
    setFeedback(null);
    try {
      const idempotencyKey = 'demo-cleanup:' + crypto.randomUUID();
      const payload = target === '__ALL__'
        ? { organization_id: organizationId, idempotency_key: idempotencyKey, cleanup_all_imported: true }
        : { organization_id: organizationId, idempotency_key: idempotencyKey, batch_id: target };
      const { data, error } = await supabase.rpc('pos_cleanup_demo_products', { p_request: payload });
      if (error) throw new Error(error.message || 'Nettoyage transactionnel refusé.');
      const result = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
      const deleted = Number(result.deleted || 0);
      const protectedCount = Number(result.protected || 0);
      setConfirmCleanupTarget(null);
      await refreshImportedProducts();
      setFeedback({
        type: protectedCount > 0 ? 'info' : 'success',
        message: `${deleted} fiche(s) démo supprimée(s), ${protectedCount} fiche(s) protégée(s) car référencée(s) par des opérations métier.`,
      });
    } catch (error) {
      setFeedback({ type: 'error', message: error instanceof Error ? error.message : 'Nettoyage impossible.' });
    } finally {
      setCleanupBusy(false);
    }
  }

  return (
    <section className="space-y-5">
      <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5 sm:p-6 space-y-3">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-[#F3EFE5] dark:bg-[#202A24] p-2.5">
            <FileJson className="h-5 w-5 text-[#2F684E] dark:text-[#7EC49E]" />
          </div>
          <div className="min-w-0">
            <h2 className="text-lg font-semibold">Catalogue de démonstration — plomberie & sanitaire</h2>
            <p className="mt-1 text-xs leading-5 text-[#5F6C64] dark:text-[#A9B5AE]">
              Chargez le JSON généré par le scraper. Les fiches sont prévisualisées avant toute écriture en base.
              L’import est réservé au propriétaire ou à l’administrateur de l’établissement.
            </p>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3 text-xs">
          <div className="rounded-xl bg-[#F9F7F2] dark:bg-[#111714] p-3">
            <div className="text-[#5F6C64] dark:text-[#94A199]">Prix de vente</div>
            <div className="mt-1 font-semibold">0 DZD</div>
          </div>
          <div className="rounded-xl bg-[#F9F7F2] dark:bg-[#111714] p-3">
            <div className="text-[#5F6C64] dark:text-[#94A199]">Stock initial</div>
            <div className="mt-1 font-semibold">0 — aucun mouvement</div>
          </div>
          <div className="rounded-xl bg-[#F9F7F2] dark:bg-[#111714] p-3">
            <div className="text-[#5F6C64] dark:text-[#94A199]">Visibilité commerciale</div>
            <div className="mt-1 font-semibold">Inactif · non publié</div>
          </div>
        </div>

        {!supabaseConfigured ? (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
            Backend Supabase non configuré dans cet environnement. La prévisualisation JSON locale reste utilisable, mais l’import et le nettoyage transactionnel sont désactivés.
          </div>
        ) : null}

        <label className="flex min-h-24 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[#A9B5AE] dark:border-[#46554B] bg-[#F9F7F2] dark:bg-[#111714] px-4 py-5 text-center hover:border-[#2F684E]">
          <Upload className="h-5 w-5 text-[#2F684E]" />
          <span className="text-sm font-semibold">Choisir le fichier demo-products.json</span>
          <span className="text-xs text-[#5F6C64] dark:text-[#94A199]">JSON du scraper POS · maximum 2 Mo</span>
          <input type="file" accept=".json,application/json" className="sr-only" onChange={handleFile} />
        </label>
        {fileName ? <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">Fichier : {fileName}</p> : null}
        {!canImport ? (
          <p className="text-xs text-amber-700 dark:text-amber-300">Accès en lecture seule : rôle Owner ou Admin requis pour importer ou nettoyer un lot.</p>
        ) : null}
        {!isOnline ? (
          <p className="text-xs text-amber-700 dark:text-amber-300">Connexion Supabase requise. Aucun import hors ligne n’est autorisé.</p>
        ) : null}
        {feedback ? (
          <div role="status" className={'flex items-start gap-2 rounded-xl p-3 text-xs ' + (
            feedback.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200'
              : feedback.type === 'error'
                ? 'bg-rose-50 text-rose-800 dark:bg-rose-950/30 dark:text-rose-200'
                : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
          )}>
            {feedback.type === 'error' ? <AlertTriangle className="h-4 w-4 shrink-0" /> : <CheckCircle2 className="h-4 w-4 shrink-0" />}
            <span>{feedback.message}</span>
          </div>
        ) : null}
      </div>

      {importedProducts.length > 0 ? (
        <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-semibold">Produits démo déjà importés ({importedProducts.length})</h3>
              <p className="text-[11px] text-[#5F6C64] dark:text-[#94A199]">Privés · inactifs · stock nul · nettoyage protégé contre les FK métier</p>
            </div>
            {canImport && isOnline && supabaseConfigured ? (
              confirmCleanupTarget === '__ALL__' ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={cleanupBusy}
                    onClick={() => void cleanupDemoBatch('__ALL__')}
                    className="rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
                  >
                    {cleanupBusy ? 'Nettoyage…' : 'Confirmer nettoyage total'}
                  </button>
                  <button
                    type="button"
                    disabled={cleanupBusy}
                    onClick={() => setConfirmCleanupTarget(null)}
                    className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-3 py-1.5 text-xs font-semibold"
                  >
                    Annuler
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={cleanupBusy}
                  onClick={() => setConfirmCleanupTarget('__ALL__')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 dark:border-rose-800 px-3 py-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Nettoyer les lots non référencés
                </button>
              )
            ) : null}
          </div>

          {importedBatches.length > 0 && canImport && isOnline && supabaseConfigured ? (
            <div className="space-y-2 rounded-xl bg-[#F9F7F2] dark:bg-[#111714] p-3">
              <div className="text-[11px] font-semibold text-[#5F6C64] dark:text-[#94A199]">Lots importés par identifiant</div>
              <div className="flex flex-wrap gap-2">
                {importedBatches.map((batch) => (
                  <div key={batch.batchId} className="flex items-center gap-2 rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-2.5 py-1.5 text-[11px]">
                    <span className="font-mono">{batch.batchId.slice(0, 20)}…</span>
                    <span className="text-[#5F6C64] dark:text-[#94A199]">({batch.count} · {batch.source})</span>
                    {confirmCleanupTarget === batch.batchId ? (
                      <>
                        <button
                          type="button"
                          disabled={cleanupBusy}
                          onClick={() => void cleanupDemoBatch(batch.batchId)}
                          className="rounded bg-rose-700 px-2 py-0.5 text-[10px] font-semibold text-white"
                        >
                          Confirmer
                        </button>
                        <button
                          type="button"
                          disabled={cleanupBusy}
                          onClick={() => setConfirmCleanupTarget(null)}
                          className="rounded border border-[#D7D1C3] dark:border-[#2C3731] px-2 py-0.5 text-[10px]"
                        >
                          Annuler
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={cleanupBusy}
                        onClick={() => setConfirmCleanupTarget(batch.batchId)}
                        className="text-rose-700 dark:text-rose-300 hover:underline font-semibold"
                      >
                        Supprimer lot
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <ul className="max-h-64 divide-y divide-[#EAE5D9] overflow-y-auto dark:divide-[#26302B]">
            {importedProducts.map((product) => (
              <li key={product.id} className="flex items-start justify-between gap-3 py-2.5 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold">{product.name}</div>
                  <div className="mt-1 text-[10px] text-[#5F6C64] dark:text-[#94A199]">{product.sku} · {product.category || 'Plomberie / sanitaire'}</div>
                </div>
                <span className="shrink-0 rounded-md bg-[#F3EFE5] dark:bg-[#202A24] px-2 py-1 text-[10px]">Non activé</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {records.length > 0 ? (
        <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-semibold">Prévisualisation ({records.length})</h3>
              <p className="mt-1 text-xs text-[#5F6C64] dark:text-[#94A199]">{selected.size} sélectionné(s) · limite 50 par lot</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setSelected(new Set(selectable.slice(0, 50).map((item) => item.sourceUrl)))}
                className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-3 py-2 text-xs font-semibold">Sélectionner 50 max.</button>
              <button type="button" onClick={() => setSelected(new Set())}
                className="rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-3 py-2 text-xs font-semibold">Tout désélectionner</button>
            </div>
          </div>
          <ul className="max-h-[480px] divide-y divide-[#EAE5D9] overflow-y-auto dark:divide-[#26302B]">
            {records.map((record) => {
              const checked = selected.has(record.sourceUrl);
              const duplicate = duplicateUrls.has(record.sourceUrl);
              return (
                <li key={record.sourceUrl} className="flex items-start gap-3 py-3">
                  <input type="checkbox" checked={checked} disabled={duplicate || (!checked && selected.size >= 50)}
                    onChange={() => toggle(record.sourceUrl)} className="mt-1 h-4 w-4 accent-[#2F684E]" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {record.imageUrl ? (
                        <img src={record.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer"
                          className="h-12 w-12 rounded-lg border border-[#EAE5D9] object-contain dark:border-[#26302B]" />
                      ) : null}
                      <div className="min-w-0">
                        <span className="text-sm font-semibold">{record.name}</span>
                        <span className="ml-2 rounded-md bg-[#F3EFE5] dark:bg-[#202A24] px-2 py-0.5 text-[10px]">{record.source}</span>
                      </div>
                      {record.brand ? <span className="rounded-md bg-[#F3EFE5] dark:bg-[#202A24] px-2 py-0.5 text-[10px]">{record.brand}</span> : null}
                      {duplicate ? <span className="text-[10px] text-amber-700">URL dupliquée</span> : null}
                    </div>
                    <p className="mt-1 text-xs text-[#5F6C64] dark:text-[#94A199]">
                      Réf. {record.manufacturerReference || 'non renseignée'} · GTIN {record.barcode || 'non renseigné'}
                    </p>
                    <p className="mt-1 truncate text-[10px] text-[#5F6C64] dark:text-[#94A199]">{record.sourceUrl}</p>
                    <p className="mt-1 text-[10px] text-[#5F6C64] dark:text-[#94A199]">
                      Prix source : {record.sourcePrice === null ? 'non renseigné' : record.sourcePrice.toLocaleString('fr-FR') + ' ' + (record.sourceCurrency || '')}
                      {' · '}Droits image : non vérifiés
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#EAE5D9] pt-4 dark:border-[#26302B]">
            <p className="max-w-xl text-[11px] leading-5 text-[#5F6C64] dark:text-[#94A199]">
              Les références fabricant, codes-barres, prix source et URL d’image sont archivés comme métadonnées non vérifiées.
              Aucun prix commercial, stock, image publique ou publication boutique n’est créé.
            </p>
            <button type="button" onClick={importSelected}
              disabled={!supabaseConfigured || !canImport || !isOnline || busy || selected.size === 0}
              className="inline-flex items-center gap-2 rounded-xl bg-[#1D2420] px-4 py-2.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40 dark:bg-[#2F684E]">
              <PackagePlus className="h-4 w-4" />
              {busy ? 'Import transactionnel…' : 'Importer ' + selected.size + ' produit(s) démo'}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

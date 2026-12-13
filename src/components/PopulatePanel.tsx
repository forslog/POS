import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Database, LoaderCircle, RefreshCw, Trash2 } from 'lucide-react';
import { supabase, supabaseConfigured } from '../auth/supabase';

type Preset = 'small' | 'standard' | 'large';
interface PopulateBatch {
  batch_id: string;
  batch_key: string;
  status: 'active' | 'partial' | 'cleaned';
  counts: {
    products?: number;
    categories?: number;
    brands?: number;
    suppliers?: number;
    purchase_orders?: number;
    goods_receipts?: number;
    customers?: number;
    orders?: number;
    active_orders?: number;
    delivered_orders?: number;
  };
  created_at: string;
  cleaned_at?: string | null;
}
interface PopulateResult {
  batch_id: string;
  preset?: Preset;
  counts?: PopulateBatch['counts'];
  archived_products?: number;
  protected_products?: number;
  deleted_orders?: number;
  deleted_customers?: number;
  protected_customers?: number;
  deactivated_suppliers?: number;
  protected_suppliers?: number;
  preserved_purchase_orders?: number;
  preserved_goods_receipts?: number;
  status?: string;
  replayed?: boolean;
  transactional?: boolean;
  ledger_preserved?: boolean;
}
interface PopulatePanelProps {
  organizationId: string;
  storeId: string;
  canPopulate: boolean;
  isOnline: boolean;
  onDataChanged?: () => Promise<void>;
}

const PRESETS: Array<{ id: Preset; label: string; description: string }> = [
  { id: 'small', label: 'Petit', description: '12 produits · 3 fournisseurs · 6 clients · 8 commandes' },
  { id: 'standard', label: 'Standard', description: '24 produits · 3 fournisseurs · 12 clients · 16 commandes' },
  { id: 'large', label: 'Complet', description: '24 produits · 3 fournisseurs · 20 clients · 24 commandes' },
];

function errorMessage(error: unknown): string {
  const message = error instanceof Error
    ? error.message
    : error && typeof error === 'object' && 'message' in error
      ? String((error as { message: unknown }).message)
      : String(error || 'Erreur inconnue.');
  if (message.includes('stock_count_in_progress')) {
    return 'Un inventaire est en cours sur ce dépôt. Terminez ou annulez cet inventaire avant de lancer Populate.';
  }
  if (message.includes('active_store_and_warehouse_required')) {
    return 'Aucun magasin et dépôt actif associé. Configurez le dépôt avant de générer les données.';
  }
  if (message.includes('populate_permission_denied')) {
    return 'Action réservée au propriétaire ou à l’administrateur.';
  }
  return message;
}

const fallbackIdempotencyKeys = new Map<string, string>();

function getOrCreateSessionIdempotencyKey(storageKey: string, prefix: string): string {
  const fallback = fallbackIdempotencyKeys.get(storageKey);
  if (fallback) return fallback;
  try {
    const existing = window.sessionStorage.getItem(storageKey);
    if (existing) return existing;
    const created = `${prefix}:${crypto.randomUUID()}`;
    window.sessionStorage.setItem(storageKey, created);
    return created;
  } catch {
    const created = `${prefix}:${crypto.randomUUID()}`;
    fallbackIdempotencyKeys.set(storageKey, created);
    return created;
  }
}

function clearSessionIdempotencyKey(storageKey: string): void {
  fallbackIdempotencyKeys.delete(storageKey);
  try {
    window.sessionStorage.removeItem(storageKey);
  } catch {
    // Session storage may be unavailable in hardened browser contexts.
  }
}

export function PopulatePanel({ organizationId, storeId, canPopulate, isOnline, onDataChanged }: PopulatePanelProps) {
  const [preset, setPreset] = useState<Preset>('standard');
  const [batches, setBatches] = useState<PopulateBatch[]>([]);
  const [busy, setBusy] = useState(false);
  const [cleaningBatch, setCleaningBatch] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [lastResult, setLastResult] = useState<PopulateResult | null>(null);

  const refreshBatches = useCallback(async (silent = false): Promise<boolean> => {
    if (!supabaseConfigured || !organizationId || !canPopulate) return false;
    const { data, error } = await supabase.rpc('pos_list_demo_populations', {
      p_organization_id: organizationId,
    });
    if (error) {
      if (!silent) setFeedback({ kind: 'error', text: errorMessage(error) });
      return false;
    }
    setBatches(Array.isArray(data) ? data as unknown as PopulateBatch[] : []);
    return true;
  }, [organizationId, canPopulate]);

  useEffect(() => {
    void refreshBatches();
  }, [refreshBatches]);

  async function populate() {
    if (!supabaseConfigured || !canPopulate || !isOnline || busy || !organizationId || !storeId) return;
    setBusy(true);
    setFeedback(null);
    setLastResult(null);
    const idempotencyStorageKey = `pos:populate:${organizationId}:${storeId}:${preset}`;
    const idempotencyKey = getOrCreateSessionIdempotencyKey(idempotencyStorageKey, 'populate');
    try {
      const { data, error } = await supabase.rpc('pos_populate_demo_data', {
        p_request: {
          organization_id: organizationId,
          store_id: storeId,
          preset,
          idempotency_key: idempotencyKey,
        },
      });
      if (error) throw error;
      const result = data as unknown as PopulateResult;
      if (!result?.batch_id || !result.counts) throw new Error('Réponse Populate invalide.');
      clearSessionIdempotencyKey(idempotencyStorageKey);
      setLastResult(result);
      const batchesRefreshed = await refreshBatches(true);
      let workspaceRefreshed = true;
      try {
        await onDataChanged?.();
      } catch {
        workspaceRefreshed = false;
      }
      setFeedback({
        kind: batchesRefreshed && workspaceRefreshed ? 'success' : 'info',
        text: batchesRefreshed && workspaceRefreshed
          ? result.replayed ? 'Cette demande avait déjà été exécutée. Aucun doublon ajouté.' : 'Jeu de démonstration créé dans une transaction PostgreSQL.'
          : 'Lot créé côté serveur. Le rafraîchissement local est incomplet ; rechargez les données si le catalogue ne se met pas à jour.',
      });
    } catch (error) {
      // Keep the session key after a transport failure so a retry replays the same server transaction.
      setFeedback({ kind: 'error', text: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  async function cleanup(batch: PopulateBatch) {
    if (!supabaseConfigured || !canPopulate || !isOnline || cleaningBatch) return;
    const confirmed = window.confirm(
      'Nettoyer ce lot Populate ? Les commandes de démonstration sans activité ultérieure seront supprimées. Les produits ayant un historique de stock seront archivés et dépubliés ; le ledger append-only sera conservé.',
    );
    if (!confirmed) return;
    setCleaningBatch(batch.batch_id);
    setFeedback(null);
    const idempotencyStorageKey = `pos:populate-cleanup:${organizationId}:${batch.batch_id}`;
    const idempotencyKey = getOrCreateSessionIdempotencyKey(idempotencyStorageKey, 'populate-cleanup');
    try {
      const { data, error } = await supabase.rpc('pos_cleanup_demo_population', {
        p_request: {
          organization_id: organizationId,
          batch_id: batch.batch_id,
          idempotency_key: idempotencyKey,
        },
      });
      if (error) throw error;
      clearSessionIdempotencyKey(idempotencyStorageKey);
      const result = data as unknown as PopulateResult;
      setLastResult(result);
      const protectedCount = Number(result.protected_products || 0) + Number(result.protected_customers || 0) + Number(result.protected_suppliers || 0);
      const batchesRefreshed = await refreshBatches(true);
      let workspaceRefreshed = true;
      try {
        await onDataChanged?.();
      } catch {
        workspaceRefreshed = false;
      }
      setFeedback({
        kind: protectedCount > 0 || result.status === 'partial' || !batchesRefreshed || !workspaceRefreshed ? 'info' : 'success',
        text: `${result.deleted_orders || 0} commande(s) supprimée(s), ${result.archived_products || 0} produit(s) archivé(s), ${result.deleted_customers || 0} client(s) supprimé(s), ${result.deactivated_suppliers || 0} fournisseur(s) désactivé(s). Les bons de commande, réceptions et mouvements de stock sont conservés comme historique. ${protectedCount} élément(s) protégé(s) car utilisés par des opérations métier.${!batchesRefreshed || !workspaceRefreshed ? ' Rafraîchissement local incomplet ; rechargez les données.' : ''}`,
      });
    } catch (error) {
      setFeedback({ kind: 'error', text: errorMessage(error) });
    } finally {
      setCleaningBatch(null);
    }
  }

  return (
    <section className="space-y-5">
      <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5 sm:p-6 space-y-4">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-[#F3EFE5] dark:bg-[#202A24] p-2.5">
            <Database className="h-5 w-5 text-[#2F684E] dark:text-[#7EC49E]" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold">Populate — données de démonstration</h2>
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">DEMO</span>
            </div>
            <p className="mt-1 text-xs leading-5 text-[#5F6C64] dark:text-[#A9B5AE]">
              Génération côté PostgreSQL de fournisseurs, bons de commande réceptionnés, produits, catégories, marques, stocks, clients et commandes e-commerce.
              Les produits sont actifs et visibles sur la boutique si elle est publiée. Aucune source externe ni donnée client réelle.
            </p>
          </div>
        </div>

        <div className="grid gap-2 sm:grid-cols-3">
          {PRESETS.map((option) => (
            <button
              key={option.id}
              type="button"
              aria-pressed={preset === option.id}
              onClick={() => setPreset(option.id)}
              className={`rounded-xl border p-3 text-left transition-colors ${preset === option.id
                ? 'border-[#2F684E] bg-[#EDF4EF] dark:bg-[#1D3025]'
                : 'border-[#D7D1C3] bg-[#F9F7F2] dark:border-[#2C3731] dark:bg-[#111714]'}`}
            >
              <span className="block text-sm font-semibold">{option.label}</span>
              <span className="mt-1 block text-[11px] leading-4 text-[#5F6C64] dark:text-[#A9B5AE]">{option.description}</span>
            </button>
          ))}
        </div>

        <div className="grid gap-2 sm:grid-cols-3 text-xs">
          <div className="rounded-xl bg-[#F9F7F2] dark:bg-[#111714] p-3">
            <div className="text-[#5F6C64] dark:text-[#94A199]">Catalogue</div>
            <div className="mt-1 font-semibold">Prix DZD · coût défini · actifs</div>
          </div>
          <div className="rounded-xl bg-[#F9F7F2] dark:bg-[#111714] p-3">
            <div className="text-[#5F6C64] dark:text-[#94A199]">Stock</div>
            <div className="mt-1 font-semibold">Achats fournisseurs · réceptions · stocks</div>
          </div>
          <div className="rounded-xl bg-[#F9F7F2] dark:bg-[#111714] p-3">
            <div className="text-[#5F6C64] dark:text-[#94A199]">E-commerce</div>
            <div className="mt-1 font-semibold">Clients · commandes actives · livrées</div>
          </div>
        </div>

        {!supabaseConfigured && <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800 dark:bg-amber-950/30 dark:text-amber-200">Supabase n’est pas configuré dans cet environnement.</p>}
        {!canPopulate && <p className="text-xs text-amber-700 dark:text-amber-300">Accès réservé aux rôles Owner et Admin.</p>}
        {!isOnline && <p className="text-xs text-amber-700 dark:text-amber-300">Une connexion Supabase est requise. Populate ne s’exécute pas hors ligne.</p>}
        {!storeId && <p className="text-xs text-amber-700 dark:text-amber-300">Aucun magasin actif sélectionné.</p>}

        <button
          type="button"
          onClick={() => void populate()}
          disabled={!supabaseConfigured || !canPopulate || !isOnline || busy || !storeId}
          className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#2F684E] px-4 py-3 text-sm font-semibold text-white hover:bg-[#25543E] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Database className="h-4 w-4" />}
          {busy ? 'Génération transactionnelle…' : 'Populate la base de démonstration'}
        </button>

        {feedback && (
          <div className={`flex items-start gap-2 rounded-xl p-3 text-xs ${feedback.kind === 'error'
            ? 'bg-red-50 text-red-800 dark:bg-red-950/30 dark:text-red-200'
            : feedback.kind === 'info'
              ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/30 dark:text-amber-200'
              : 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200'}`}>
            {feedback.kind === 'error' ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />}
            <span>{feedback.text}</span>
          </div>
        )}

        {lastResult && (
          <div className="rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] p-3">
            <div className="text-xs font-semibold">Résultat du dernier lot</div>
            {lastResult.counts ? (
              <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4 text-xs">
                {Object.entries(lastResult.counts).map(([key, value]) => (
                  <div key={key} className="rounded-lg bg-[#F9F7F2] dark:bg-[#111714] p-2">
                    <div className="text-[10px] text-[#5F6C64] dark:text-[#94A199]">{key.replaceAll('_', ' ')}</div>
                    <div className="mt-0.5 font-semibold tabular-nums">{value}</div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-1 text-xs text-[#5F6C64] dark:text-[#94A199]">
                {lastResult.archived_products || 0} produit(s) archivé(s) · {lastResult.deleted_orders || 0} commande(s) supprimée(s) · ledger préservé.
              </p>
            )}
            <button type="button" onClick={() => window.location.reload()} className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-[#D7D1C3] px-3 py-2 text-xs font-semibold dark:border-[#2C3731]">
              <RefreshCw className="h-3.5 w-3.5" /> Recharger les données POS
            </button>
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5 sm:p-6 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold">Lots Populate</h3>
            <p className="mt-1 text-[11px] text-[#5F6C64] dark:text-[#94A199]">Nettoyage par lot. Les écritures du ledger stock restent append-only.</p>
          </div>
          <button type="button" onClick={() => void refreshBatches()} className="rounded-lg border border-[#D7D1C3] p-2 dark:border-[#2C3731]" aria-label="Actualiser les lots">
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
        {batches.length === 0 ? (
          <p className="rounded-xl bg-[#F9F7F2] p-4 text-xs text-[#5F6C64] dark:bg-[#111714] dark:text-[#94A199]">Aucun lot Populate enregistré pour cette organisation.</p>
        ) : (
          <div className="divide-y divide-[#E2DDD0] dark:divide-[#26302B]">
            {batches.map((batch) => (
              <div key={batch.batch_id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-semibold">{batch.batch_key}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${batch.status === 'cleaned'
                      ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                      : batch.status === 'partial'
                        ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                        : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'}`}>{batch.status}</span>
                  </div>
                  <div className="mt-1 text-[11px] text-[#5F6C64] dark:text-[#94A199]">
                    {batch.counts.products || 0} produits · {batch.counts.suppliers || 0} fournisseurs · {batch.counts.purchase_orders || 0} achats · {batch.counts.customers || 0} clients · {batch.counts.orders || 0} commandes · {new Date(batch.created_at).toLocaleString('fr-FR')}
                  </div>
                </div>
                {batch.status !== 'cleaned' && (
                  <button
                    type="button"
                    onClick={() => void cleanup(batch)}
                    disabled={!canPopulate || !isOnline || cleaningBatch !== null}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:text-red-300"
                  >
                    {cleaningBatch === batch.batch_id ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                    Nettoyer
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

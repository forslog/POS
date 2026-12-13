import { useCallback, useEffect, useState } from 'react';
import { Globe, ShieldCheck } from 'lucide-react';
import { supabase } from '../auth/supabase';

interface PublicationState {
  slug: string;
  enabled: boolean;
  demoCheckoutEnabled: boolean;
}

export function StorefrontPublicationPanel({ organizationId, role }: {
  organizationId: string;
  role: string;
}) {
  const [state, setState] = useState<PublicationState | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const canManage = role === 'owner' || role === 'admin';

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    const { data, error: queryError } = await supabase
      .from('organizations')
      .select('slug,public_storefront_enabled,demo_checkout_enabled')
      .eq('id', organizationId)
      .single();
    if (queryError) setError(queryError.message);
    else setState({ slug: data.slug, enabled: data.public_storefront_enabled, demoCheckoutEnabled: data.demo_checkout_enabled });
    setLoading(false);
  }, [organizationId]);

  useEffect(() => { void load(); }, [load]);

  async function toggle() {
    if (!state || !canManage || saving) return;
    setSaving(true);
    setError('');
    setMessage('');
    const next = !state.enabled;
    const { data, error: rpcError } = await supabase.rpc('pos_set_public_storefront_enabled', {
      p_organization_id: organizationId,
      p_enabled: next,
    });
    if (rpcError) {
      setError(rpcError.message);
    } else {
      const result = data as { slug?: string; public_storefront_enabled?: boolean };
      setState({ slug: result.slug || state.slug, enabled: result.public_storefront_enabled ?? next, demoCheckoutEnabled: state.demoCheckoutEnabled });
      setMessage(next ? 'Boutique publiée. Le catalogue public est maintenant accessible.' : 'Boutique retirée du catalogue public.');
    }
    setSaving(false);
  }

  async function toggleDemoCheckout() {
    if (!state || !canManage || saving) return;
    setSaving(true);
    setError('');
    setMessage('');
    const next = !state.demoCheckoutEnabled;
    const { data, error: rpcError } = await supabase.rpc('pos_set_demo_checkout_enabled', {
      p_organization_id: organizationId,
      p_enabled: next,
    });
    if (rpcError) {
      setError(rpcError.message);
    } else {
      const result = data as { demo_checkout_enabled?: boolean };
      setState({ ...state, demoCheckoutEnabled: result.demo_checkout_enabled ?? next });
      setMessage(next
        ? 'Checkout de démonstration activé. Seuls les produits d’un même lot Populate sont commandables.'
        : 'Checkout de démonstration désactivé. Les commandes démo ne peuvent plus être créées.');
    }
    setSaving(false);
  }

  return (
    <section className="mb-6 rounded-2xl border border-[#D7D1C3] bg-white p-4 sm:p-5 dark:border-[#2C3731] dark:bg-[#161C19]">
      <div className="flex flex-wrap items-start justify-between gap-3 sm:gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="rounded-xl bg-[#1D3477]/10 p-2 text-[#1D3477] dark:text-blue-300 shrink-0">
            <Globe className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-semibold">Publication e-commerce</h2>
            <p className="mt-1 max-w-2xl text-xs leading-5 text-[#5F6C64] dark:text-[#AAB5AD]">
              La boutique reste privée par défaut. Les boutiques peuvent être publiées même sans article ni zone de livraison : le site affiche alors un catalogue vide. Les commandes restent bloquées jusqu’à la configuration du stock et des zones. La commande reste protégée
              par le contrôle serveur du prix, de la TVA et du stock.
            </p>
          </div>
        </div>
        {state?.enabled ? (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 shrink-0">
            <ShieldCheck className="h-4 w-4" /> Publiée
          </span>
        ) : (
          <span className="text-xs font-semibold text-[#5F6C64] dark:text-[#94A199] shrink-0">Privée</span>
        )}
      </div>

      {loading ? <p className="mt-4 text-xs text-slate-500">Chargement de la publication…</p> : null}
      {state ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#E2DDD0] pt-4 dark:border-[#2C3731]">
          <div className="min-w-0">
            <p className="text-xs font-medium">Route publique</p>
            <p className="mt-1 truncate font-mono text-xs text-[#1D3477] dark:text-blue-300">#/shop/{state.slug}</p>
          </div>
          <button type="button" onClick={() => void toggle()} disabled={!canManage || saving || loading}
            className="w-full sm:w-auto min-h-[42px] rounded-xl bg-[#1D3477] px-4 py-2.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap">
            {saving ? 'Enregistrement…' : state.enabled ? 'Désactiver la boutique' : 'Publier la boutique'}
          </button>
        </div>
      ) : null}
      {!canManage ? <p className="mt-3 text-[11px] text-slate-500">Seuls Owner et Admin peuvent modifier la publication.</p> : null}

      <div className="mt-5 border-t border-[#E2DDD0] pt-4 dark:border-[#2C3731]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold">Checkout de démonstration</h3>
            <p className="mt-1 max-w-2xl text-xs leading-5 text-[#5F6C64] dark:text-[#A9B5AE]">
              Autorise les commandes COD de test sur les produits d’un seul lot Populate. Les commandes, clients temporaires et mouvements de stock sont marqués par lot et nettoyables. Aucun paiement en ligne n’est déclenché. Désactivé par défaut.
            </p>
          </div>
          <span className={state?.demoCheckoutEnabled
            ? 'text-xs font-semibold text-amber-700 dark:text-amber-300'
            : 'text-xs font-semibold text-[#5F6C64] dark:text-[#94A199]'}>
            {state?.demoCheckoutEnabled ? 'Mode test actif' : 'Désactivé'}
          </span>
        </div>
        <button type="button" onClick={() => void toggleDemoCheckout()}
          disabled={!canManage || saving || loading || (!state?.enabled && !state?.demoCheckoutEnabled)}
          className="mt-3 min-h-[42px] w-full rounded-xl border border-[#D7D1C3] px-4 py-2.5 text-xs font-semibold text-[#1D3477] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#2C3731] dark:text-blue-300 sm:w-auto">
          {saving ? 'Enregistrement…' : state?.demoCheckoutEnabled ? 'Désactiver le checkout test' : 'Activer le checkout test'}
        </button>
        {!state?.enabled ? <p className="mt-2 text-[11px] text-amber-700 dark:text-amber-300">Publiez d’abord la boutique pour activer ce mode.</p> : null}
      </div>
      {message ? <p role="status" className="mt-3 text-xs text-emerald-700 dark:text-emerald-300">{message}</p> : null}
      {error ? <p role="alert" className="mt-3 text-xs text-red-600">{error}</p> : null}
    </section>
  );
}

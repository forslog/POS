import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, CircleAlert, RefreshCw, ShieldCheck } from 'lucide-react';
import { supabase, supabaseConfigured } from '../auth/supabase';
import type { Translations } from '../domain/i18n';
import type { OrganizationMember } from '../domain/types';

interface IntegrationsAdminPanelProps {
  t: Translations;
  actor: OrganizationMember;
}

type ConnectionState =
  | { status: 'loading' }
  | { status: 'ready'; organizationName: string; organizationStatus: string }
  | { status: 'error'; message: string };

export function IntegrationsAdminPanel({ t, actor }: IntegrationsAdminPanelProps) {
  const [state, setState] = useState<ConnectionState>({ status: 'loading' });

  const checkConnection = useCallback(async () => {
    setState({ status: 'loading' });
    if (!supabaseConfigured) {
      setState({ status: 'error', message: 'VITE_SUPABASE_URL ou VITE_SUPABASE_PUBLISHABLE_KEY n’est pas configuré.' });
      return;
    }

    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !sessionData.session) {
      setState({ status: 'error', message: sessionError?.message || 'Aucune session Supabase active.' });
      return;
    }

    const { data, error } = await supabase
      .from('organizations')
      .select('name, status')
      .eq('id', actor.organizationId)
      .maybeSingle();

    if (error) {
      setState({ status: 'error', message: error.message });
      return;
    }
    if (!data) {
      setState({ status: 'error', message: 'Organisation introuvable ou accès refusé par RLS.' });
      return;
    }
    setState({ status: 'ready', organizationName: data.name, organizationStatus: data.status });
  }, [actor.organizationId]);

  useEffect(() => {
    void checkConnection();
  }, [checkConnection]);

  return (
    <section className="space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-semibold">{t.integrationsTitle}</h2>
          <p className="mt-1 text-sm text-[#5F6C64] dark:text-[#94A199]">
            Connexion Supabase et état d’accès de l’organisation. Les paramètres de projet sont gérés par variables d’environnement, pas modifiables depuis le navigateur.
          </p>
        </div>
        <button type="button" onClick={() => void checkConnection()} disabled={state.status === 'loading'}
          className="inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs disabled:opacity-50">
          <RefreshCw className={`h-4 w-4 ${state.status === 'loading' ? 'animate-spin' : ''}`} />
          Vérifier
        </button>
      </div>

      <div className="rounded-xl border border-[#2F684E]/30 bg-[#2F684E]/5 p-4 flex items-start gap-3 text-sm">
        <ShieldCheck className="h-5 w-5 shrink-0 text-[#2F684E]" />
        <div>
          <div className="font-semibold">Séparation des clés</div>
          <p className="mt-1 text-xs text-[#5F6C64] dark:text-[#B6C1B9]">
            La clé publishable est publique. La clé service-role reste dans les secrets Supabase Edge Functions et n’est jamais accessible à ce panneau.
          </p>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border p-4">
          <div className="text-xs text-[#5F6C64]">Configuration client</div>
          <div className="mt-2 flex items-center gap-2 font-medium">
            {supabaseConfigured ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <CircleAlert className="h-4 w-4 text-amber-600" />}
            {supabaseConfigured ? 'Supabase configuré' : 'Configuration manquante'}
          </div>
          <div className="mt-2 break-all font-mono text-xs text-[#5F6C64]">{import.meta.env.VITE_SUPABASE_URL || 'URL absente'}</div>
        </div>
        <div className="rounded-xl border p-4">
          <div className="text-xs text-[#5F6C64]">Organisation</div>
          {state.status === 'loading' ? <div className="mt-2 text-sm">Vérification…</div> : null}
          {state.status === 'ready' ? <>
            <div className="mt-2 font-medium">{state.organizationName}</div>
            <div className="mt-1 text-xs text-[#5F6C64]">Statut : {state.organizationStatus}</div>
          </> : null}
          {state.status === 'error' ? <div className="mt-2 text-xs text-red-600">{state.message}</div> : null}
        </div>
      </div>

      <div className="rounded-xl border p-4 text-xs text-[#5F6C64] dark:text-[#B6C1B9]">
        Pour changer de projet : modifier les variables GitHub Actions `VITE_SUPABASE_URL` et `VITE_SUPABASE_PUBLISHABLE_KEY`, puis reconstruire et republier l’application. Ne jamais stocker de secret serveur dans une variable `VITE_*`.
      </div>
    </section>
  );
}

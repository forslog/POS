import { useEffect, useState } from 'react';
import { CheckCircle2, Database, KeyRound, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { DEFAULT_INTEGRATION_CONFIG } from '../domain/seed';
import type { Translations } from '../domain/i18n';
import type { CloudIntegrationConfig, OrganizationMember, ServerSecretsReadiness } from '../domain/types';

interface IntegrationsAdminPanelProps {
  t: Translations;
  actor: OrganizationMember;
}

interface TestResult {
  checkedAt: string;
  firebase: { ok: boolean; status: string; detail: string };
  supabase: { ok: boolean; status: string; detail: string };
  readiness: ServerSecretsReadiness;
}

export function IntegrationsAdminPanel({ t, actor }: IntegrationsAdminPanelProps) {
  const [config, setConfig] = useState<CloudIntegrationConfig>(DEFAULT_INTEGRATION_CONFIG);
  const [readiness, setReadiness] = useState<ServerSecretsReadiness>({
    hasFirebaseAdminEnv: false,
    hasSupabaseServiceRoleEnv: false,
    hasSupabasePublishableEnv: false,
    hasSupabaseUrlEnv: false,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [migrationSql, setMigrationSql] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    async function load() {
      try {
        const res = await fetch('/api/integrations/status');
        if (res.ok) {
          const data = await res.json();
          if (mounted) {
            setConfig(data.config);
            setReadiness(data.readiness);
          }
        }
      } catch {
        // Keep defaults if offline
      } finally {
        if (mounted) setLoading(false);
      }
    }
    load();
    return () => {
      mounted = false;
    };
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch('/api/integrations/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...config, actorEmail: actor.email, actorRole: actor.role }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage({ type: 'err', text: data.error || 'Erreur lors de l’enregistrement.' });
      } else {
        setConfig(data.config);
        setReadiness(data.readiness);
        setMessage({ type: 'ok', text: 'Configuration Firebase & Supabase enregistrée côté serveur.' });
      }
    } catch {
      setMessage({ type: 'err', text: 'Serveur inaccessible (mode hors ligne ou redémarrage).' });
    } finally {
      setSaving(false);
    }
  }

  async function handleTestConnectivity() {
    setTesting(true);
    setMessage(null);
    try {
      const res = await fetch('/api/integrations/test', { method: 'POST' });
      const data = (await res.json()) as TestResult;
      setTestResult(data);
      setReadiness(data.readiness);
    } catch {
      setMessage({ type: 'err', text: 'Impossible d’exécuter le test serveur.' });
    } finally {
      setTesting(false);
    }
  }

  async function handleToggleSql() {
    if (migrationSql) {
      setMigrationSql(null);
      return;
    }
    try {
      const res = await fetch('/api/integrations/migration-sql');
      if (res.ok) {
        const data = await res.json();
        setMigrationSql(data.sql);
      }
    } catch {
      setMessage({ type: 'err', text: 'Impossible de charger la migration SQL.' });
    }
  }

  if (loading) {
    return (
      <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 text-sm text-[#5F6C64]">
        Chargement de la configuration serveur…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-semibold">{t.integrationsTitle}</h2>
          <p className="text-sm text-[#5F6C64] dark:text-[#94A199]">
            Configurez l’identité Firebase Authentication et la base PostgreSQL / Realtime / Storage Supabase.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleToggleSql}
            className="rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] px-3.5 py-2 text-xs font-medium hover:bg-[#F3EFE5] dark:hover:bg-[#1F2722]"
          >
            {migrationSql ? 'Masquer SQL RLS' : 'Voir schéma SQL & RLS'}
          </button>
          <button
            type="button"
            disabled={testing}
            onClick={handleTestConnectivity}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#1D2420] dark:bg-[#2F684E] px-4 py-2 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${testing ? 'animate-spin' : ''}`} />
            Tester les connexions
          </button>
        </div>
      </div>

      {/* Security boundary notice */}
      <div className="rounded-xl border border-[#2F684E]/30 bg-[#2F684E]/5 p-4 flex items-start gap-3 text-xs text-[#2E4237] dark:text-[#C5D8CD]">
        <ShieldCheck className="h-5 w-5 text-[#2F684E] dark:text-[#7EC49E] shrink-0 mt-0.5" />
        <div className="space-y-1">
          <div className="font-semibold text-sm">Séparation stricte des secrets serveur</div>
          <p>
            Conformément aux règles de sécurité, aucune clé <code className="font-mono-tabular">service_role</code> ni
            clé privée Firebase Admin SDK n’est saisie ou stockée dans le navigateur. Déclarez vos secrets dans les
            variables d’environnement serveur (<code className="font-mono-tabular">.env</code>) ; ce panneau gère les
            paramètres projet et vérifie l’état serveur via <code className="font-mono-tabular">/api/integrations/*</code>.
          </p>
        </div>
      </div>

      {/* Server Environment Secrets Readiness */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: 'FIREBASE_ADMIN', ok: readiness.hasFirebaseAdminEnv },
          { label: 'SUPABASE_URL', ok: readiness.hasSupabaseUrlEnv },
          { label: 'SUPABASE_PUBLISHABLE_KEY', ok: readiness.hasSupabasePublishableEnv },
          { label: 'SERVICE_ROLE_KEY', ok: readiness.hasSupabaseServiceRoleEnv },
        ].map((item) => (
          <div
            key={item.label}
            className="rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-3.5 flex items-center justify-between gap-2"
          >
            <span className="font-mono-tabular text-[11px] font-medium whitespace-nowrap">{item.label}</span>
            {item.ok ? (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-[#2F684E] dark:text-[#7EC49E] shrink-0">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Prêt
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400 shrink-0">
                <ShieldAlert className="h-3.5 w-3.5" />
                Non défini
              </span>
            )}
          </div>
        ))}
      </div>

      {message && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 text-sm ${
            message.type === 'ok'
              ? 'border-[#2F684E]/40 bg-[#2F684E]/10 text-[#25543E] dark:text-[#7EC49E]'
              : 'border-red-300 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
          }`}
        >
          {message.text}
        </div>
      )}

      {testResult && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-4 space-y-1 text-xs">
            <div className="font-semibold text-sm">Diagnostic Firebase Auth</div>
            <div className={testResult.firebase.ok ? 'text-[#2F684E] dark:text-[#7EC49E]' : 'text-amber-700 dark:text-amber-400'}>
              {testResult.firebase.detail}
            </div>
          </div>
          <div className="rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-4 space-y-1 text-xs">
            <div className="font-semibold text-sm">Diagnostic Supabase</div>
            <div className={testResult.supabase.ok ? 'text-[#2F684E] dark:text-[#7EC49E]' : 'text-amber-700 dark:text-amber-400'}>
              {testResult.supabase.detail}
            </div>
          </div>
        </div>
      )}

      <form onSubmit={handleSave} className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Card 1: Firebase Auth */}
        <section className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <KeyRound className="h-5 w-5 text-[#B85D3B]" />
              <h3 className="text-base font-semibold">Firebase Authentication (Identité)</h3>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
              <input
                type="checkbox"
                aria-label="Activer Firebase Auth"
                checked={config.firebase.enabled}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    firebase: { ...prev.firebase, enabled: e.target.checked },
                  }))
                }
                className="h-4 w-4 accent-[#2F684E]"
              />
              Activer
            </label>
          </div>

          <div className="space-y-3">
            <div>
              <label htmlFor="fb-project-id" className="block text-xs font-medium mb-1">
                Firebase Project ID
              </label>
              <input
                id="fb-project-id"
                value={config.firebase.projectId}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    firebase: { ...prev.firebase, projectId: e.target.value },
                  }))
                }
                placeholder="ex: maison-selsebil-prod"
                className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-xs"
              />
            </div>

            <div>
              <label htmlFor="fb-auth-domain" className="block text-xs font-medium mb-1">
                Auth Domain
              </label>
              <input
                id="fb-auth-domain"
                value={config.firebase.authDomain}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    firebase: { ...prev.firebase, authDomain: e.target.value },
                  }))
                }
                placeholder="ex: maison-selsebil-prod.firebaseapp.com"
                className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-xs"
              />
            </div>

            <div>
              <label htmlFor="fb-app-id" className="block text-xs font-medium mb-1">
                Firebase Web App ID
              </label>
              <input
                id="fb-app-id"
                value={config.firebase.appId}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    firebase: { ...prev.firebase, appId: e.target.value },
                  }))
                }
                placeholder="1:1234567890:web:abcdef..."
                className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-xs"
              />
            </div>

            <div className="pt-2 space-y-2">
              <div className="text-xs font-medium">Fournisseurs de connexion</div>
              <div className="flex flex-wrap gap-4 text-xs">
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={config.firebase.providers.emailPassword}
                    onChange={(e) =>
                      setConfig((prev) => ({
                        ...prev,
                        firebase: {
                          ...prev.firebase,
                          providers: { ...prev.firebase.providers, emailPassword: e.target.checked },
                        },
                      }))
                    }
                    className="accent-[#2F684E]"
                  />
                  Email / Mot de passe
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={config.firebase.providers.phoneOtp}
                    onChange={(e) =>
                      setConfig((prev) => ({
                        ...prev,
                        firebase: {
                          ...prev.firebase,
                          providers: { ...prev.firebase.providers, phoneOtp: e.target.checked },
                        },
                      }))
                    }
                    className="accent-[#2F684E]"
                  />
                  Téléphone OTP
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={config.firebase.providers.google}
                    onChange={(e) =>
                      setConfig((prev) => ({
                        ...prev,
                        firebase: {
                          ...prev.firebase,
                          providers: { ...prev.firebase.providers, google: e.target.checked },
                        },
                      }))
                    }
                    className="accent-[#2F684E]"
                  />
                  Google
                </label>
              </div>
            </div>

            <div className="rounded-xl bg-[#F9F7F2] dark:bg-[#121714] p-3 text-[11px] text-[#5F6C64] dark:text-[#94A199] space-y-1">
              <div>Claim JWT requis pour Supabase Third-Party Auth : <code className="font-mono-tabular">role = "authenticated"</code></div>
              <div>Type UID Firebase en base PostgreSQL : <code className="font-mono-tabular">text</code> (claim <code className="font-mono-tabular">sub</code>)</div>
            </div>
          </div>
        </section>

        {/* Card 2: Supabase PostgreSQL, Storage & Realtime */}
        <section className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Database className="h-5 w-5 text-[#2F684E] dark:text-[#7EC49E]" />
              <h3 className="text-base font-semibold">Supabase (PostgreSQL, Realtime &amp; Storage)</h3>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
              <input
                type="checkbox"
                aria-label="Activer Supabase"
                checked={config.supabase.enabled}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    supabase: { ...prev.supabase, enabled: e.target.checked },
                  }))
                }
                className="h-4 w-4 accent-[#2F684E]"
              />
              Activer
            </label>
          </div>

          <div className="space-y-3">
            <div>
              <label htmlFor="sb-url" className="block text-xs font-medium mb-1">
                Supabase Project URL (HTTPS)
              </label>
              <input
                id="sb-url"
                value={config.supabase.projectUrl}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    supabase: { ...prev.supabase, projectUrl: e.target.value },
                  }))
                }
                placeholder="https://votre-projet.supabase.co"
                className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-xs"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="sb-ref" className="block text-xs font-medium mb-1">
                  Project Ref
                </label>
                <input
                  id="sb-ref"
                  value={config.supabase.projectRef}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      supabase: { ...prev.supabase, projectRef: e.target.value },
                    }))
                  }
                  placeholder="abcdefghijkl"
                  className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-xs"
                />
              </div>
              <div>
                <label htmlFor="sb-region" className="block text-xs font-medium mb-1">
                  Région
                </label>
                <input
                  id="sb-region"
                  value={config.supabase.region}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      supabase: { ...prev.supabase, region: e.target.value },
                    }))
                  }
                  className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="sb-public-bucket" className="block text-xs font-medium mb-1">
                  Bucket public (Catalogue)
                </label>
                <input
                  id="sb-public-bucket"
                  value={config.supabase.publicBucket}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      supabase: { ...prev.supabase, publicBucket: e.target.value },
                    }))
                  }
                  className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-xs"
                />
              </div>
              <div>
                <label htmlFor="sb-private-bucket" className="block text-xs font-medium mb-1">
                  Bucket privé (Preuves/Reçus)
                </label>
                <input
                  id="sb-private-bucket"
                  value={config.supabase.privateBucket}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      supabase: { ...prev.supabase, privateBucket: e.target.value },
                    }))
                  }
                  className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="sb-batch" className="block text-xs font-medium mb-1">
                  Taille lot Outbox
                </label>
                <input
                  id="sb-batch"
                  type="number"
                  min={1}
                  max={200}
                  value={config.supabase.outboxBatchSize}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      supabase: { ...prev.supabase, outboxBatchSize: Number(e.target.value) },
                    }))
                  }
                  className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-xs"
                />
              </div>
              <div>
                <label htmlFor="sb-interval" className="block text-xs font-medium mb-1">
                  Intervalle sync (sec)
                </label>
                <input
                  id="sb-interval"
                  type="number"
                  min={5}
                  max={300}
                  value={config.supabase.syncIntervalSeconds}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      supabase: { ...prev.supabase, syncIntervalSeconds: Number(e.target.value) },
                    }))
                  }
                  className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-xs"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-4 pt-1 text-xs">
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={config.supabase.realtimeEnabled}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      supabase: { ...prev.supabase, realtimeEnabled: e.target.checked },
                    }))
                  }
                  className="accent-[#2F684E]"
                />
                Supabase Realtime (Postgres Changes)
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={config.supabase.thirdPartyFirebaseAuthEnabled}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      supabase: { ...prev.supabase, thirdPartyFirebaseAuthEnabled: e.target.checked },
                    }))
                  }
                  className="accent-[#2F684E]"
                />
                Third-Party Auth Firebase JWT
              </label>
            </div>
          </div>
        </section>

        <div className="lg:col-span-2 flex items-center justify-between gap-4 border-t border-[#E2DDD0] dark:border-[#26302B] pt-4">
          <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">
            Dernière mise à jour : <span className="font-mono-tabular">{new Date(config.updatedAt).toLocaleString('fr-FR')}</span> par {config.updatedBy}
          </div>
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-[#2F684E] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#25543E] disabled:opacity-50 transition-colors"
          >
            {saving ? 'Enregistrement…' : 'Enregistrer la configuration'}
          </button>
        </div>
      </form>

      {migrationSql && (
        <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#141816] text-[#DCE4DF] p-5 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-mono-tabular font-semibold">supabase/migrations/0001_initial_schema.sql</span>
            <span>Triggers d’immutabilité + RLS Firebase JWT</span>
          </div>
          <pre className="max-h-72 overflow-auto font-mono-tabular text-[11px] leading-relaxed">
            {migrationSql}
          </pre>
        </div>
      )}
    </div>
  );
}

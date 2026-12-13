import { useCallback, useEffect, useState } from 'react';
import { saveSupabaseRuntimeConfig, supabase } from '../auth/supabase';
import type { Membership } from '../auth/AuthGate';

interface RequestRow {
  id: string;
  organization_id: string;
  organization_name: string;
  previous_role: string;
  requested_role: string;
  reason: string | null;
  status: 'pending' | 'approved' | 'rejected';
  requested_at: string;
  reviewed_at: string | null;
}

interface AccountAdminRow {
  account_id: string;
  user_id: string;
  email: string;
  display_name: string;
  status: string;
  created_at: string;
}

const roles = ['admin', 'manager', 'cashier', 'courier'] as const;

export function AccountPanel({ userEmail, userId, memberships, onClose, onSignOut, onRefresh }: {
  userEmail: string;
  userId: string;
  memberships: Membership[];
  onClose: () => void;
  onSignOut: () => void;
  onRefresh: () => void;
}) {
  const [organizations, setOrganizations] = useState<Record<string, string>>({});
  const [requests, setRequests] = useState<RequestRow[]>([]);
  const [selectedRoles, setSelectedRoles] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [cloudUrl, setCloudUrl] = useState('');
  const [cloudKey, setCloudKey] = useState('');
  const [cloudError, setCloudError] = useState('');
  const [showCloudSwitch, setShowCloudSwitch] = useState(false);
  const [customerAccountIds, setCustomerAccountIds] = useState<string[]>([]);
  const [selectedCustomerAccountId, setSelectedCustomerAccountId] = useState('');
  const [customerAccountAdmins, setCustomerAccountAdmins] = useState<AccountAdminRow[]>([]);
  const [additionalAdminEmail, setAdditionalAdminEmail] = useState('');
  const [additionalAdminBusy, setAdditionalAdminBusy] = useState(false);
  const [newOrganizationName, setNewOrganizationName] = useState('');
  const [createOrganizationBusy, setCreateOrganizationBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    const [orgResult, requestResult, accountResult, accountAdminResult] = await Promise.all([
      supabase.from('organizations').select('id,name').in('id', memberships.map((item) => item.organizationId)),
      supabase.rpc('pos_list_my_role_change_requests'),
      supabase.from('customer_account_members').select('account_id').eq('user_id', userId).eq('status', 'active'),
      supabase.rpc('pos_list_my_customer_account_admins'),
    ]);
    if (orgResult.error) setError(orgResult.error.message);
    else setOrganizations(Object.fromEntries((orgResult.data || []).map((item) => [item.id, item.name])));
    if (requestResult.error) setError((current) => current || requestResult.error.message);
    else setRequests((requestResult.data || []) as unknown as RequestRow[]);

    if (accountResult.error) {
      setError((current) => current || accountResult.error.message);
    } else {
      const accountIds = [...new Set((accountResult.data || []).map((item) => item.account_id))];
      setCustomerAccountIds(accountIds);
      setSelectedCustomerAccountId((current) =>
        current && accountIds.includes(current) ? current : (accountIds[0] || ''),
      );
    }
    if (accountAdminResult.error) {
      setError((current) => current || accountAdminResult.error.message);
    } else {
      setCustomerAccountAdmins((accountAdminResult.data || []) as AccountAdminRow[]);
    }
    setLoading(false);
  }, [memberships, userId]);

  useEffect(() => { void load(); }, [load]);

  async function createAccountOrganization() {
    const name = newOrganizationName.trim();
    if (!selectedCustomerAccountId || name.length < 2 || name.length > 120) return;
    setCreateOrganizationBusy(true);
    setError('');
    setFeedback('');
    const { error: createError } = await supabase.rpc('pos_create_account_organization', {
      p_account_id: selectedCustomerAccountId,
      p_organization_name: name,
    });
    if (createError) setError(createError.message);
    else {
      setFeedback('Organisation créée. Le quota de licence a été contrôlé côté serveur.');
      setNewOrganizationName('');
      onRefresh();
    }
    setCreateOrganizationBusy(false);
  }

  async function addAccountAdmin() {
    if (!selectedCustomerAccountId || !additionalAdminEmail.trim()) return;
    setAdditionalAdminBusy(true);
    setError('');
    setFeedback('');
    const { error: addError } = await supabase.rpc('pos_add_customer_account_admin_by_email', {
      p_account_id: selectedCustomerAccountId,
      p_admin_email: additionalAdminEmail.trim(),
    });
    if (addError) setError(addError.message);
    else {
      setFeedback('Administrateur du compte ajouté. Il dispose du rôle account_admin sur toutes les organisations du compte.');
      setAdditionalAdminEmail('');
      await load();
    }
    setAdditionalAdminBusy(false);
  }

  async function submit(organizationId: string) {
    const role = selectedRoles[organizationId] || 'cashier';
    setBusyId(organizationId);
    setError('');
    setFeedback('');
    const { error: requestError } = await supabase.rpc('pos_request_role_change', {
      p_organization_id: organizationId,
      p_requested_role: role,
      p_reason: reasons[organizationId]?.trim() || undefined,
    });
    if (requestError) setError(requestError.message);
    else {
      setFeedback('Demande envoyée. Le rôle actuel reste actif jusqu’à validation par un administrateur.');
      await load();
    }
    setBusyId('');
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-3" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section role="dialog" aria-modal="true" aria-labelledby="account-panel-title" className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#D7D1C3] bg-white p-4 sm:p-5 shadow-2xl dark:border-[#354239] dark:bg-[#161C19]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#2F684E]">Espace personnel</p>
            <h2 id="account-panel-title" className="mt-1 text-xl font-semibold">Mon compte professionnel</h2>
            <p className="mt-1 text-sm text-[#5F6C64] dark:text-[#B6C1B9] break-all">{userEmail}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fermer" className="min-h-[40px] rounded-lg border border-[#D7D1C3] dark:border-[#354239] px-3 py-1.5 text-sm shrink-0">Fermer</button>
        </div>

        <section className="mt-5 space-y-3">
          <h3 className="text-sm font-semibold">Mes établissements et rôles</h3>
          {memberships.map((membership) => {
            const pending = requests.some((request) => request.organization_id === membership.organizationId && request.status === 'pending');
            return (
              <article key={membership.id} className="rounded-xl border border-[#E2DDD0] p-3.5 dark:border-[#354239]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium min-w-0">{organizations[membership.organizationId] || membership.organizationId}</span>
                  <span className="text-xs font-semibold uppercase tracking-wide text-[#2F684E] dark:text-[#7EC49E] shrink-0">{membership.role}</span>
                </div>
                {membership.role === 'owner' ? (
                  <p className="mt-2 text-xs text-[#5F6C64]">Le rôle Owner est protégé et ne peut pas être modifié par une demande standard.</p>
                ) : (
                  <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_1.4fr_auto]">
                    <label className="sr-only" htmlFor={`role-request-${membership.id}`}>Rôle demandé</label>
                    <select id={`role-request-${membership.id}`} value={selectedRoles[membership.organizationId] || 'cashier'}
                      onChange={(event) => setSelectedRoles((current) => ({ ...current, [membership.organizationId]: event.target.value }))}
                      className="min-w-0 min-h-[40px] rounded-lg border border-[#D7D1C3] dark:border-[#354239] bg-transparent px-2.5 py-2 text-xs" disabled={pending || busyId === membership.organizationId}>
                      {roles.filter((role) => role !== membership.role).map((role) => <option key={role} value={role}>{role}</option>)}
                    </select>
                    <input value={reasons[membership.organizationId] || ''} maxLength={500}
                      onChange={(event) => setReasons((current) => ({ ...current, [membership.organizationId]: event.target.value }))}
                      placeholder="Motif (facultatif)" className="min-w-0 min-h-[40px] rounded-lg border border-[#D7D1C3] dark:border-[#354239] bg-transparent px-3 py-2 text-xs"
                      disabled={pending || busyId === membership.organizationId} />
                    <button type="button" onClick={() => void submit(membership.organizationId)}
                      disabled={pending || busyId === membership.organizationId}
                      className="min-h-[40px] rounded-lg bg-[#2F684E] px-3.5 py-2 text-xs font-medium text-white disabled:opacity-50 whitespace-nowrap">
                      {busyId === membership.organizationId ? 'Envoi…' : pending ? 'En attente' : 'Demander'}
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </section>

        {customerAccountIds.length > 0 ? (
          <section className="mt-5 border-t border-[#E2DDD0] pt-4 dark:border-[#354239]">
            <h3 className="text-sm font-semibold">Administrateurs du compte acheteur</h3>
            <p className="mt-1 text-xs text-[#5F6C64] dark:text-[#B6C1B9]">
              Un account_admin gère toutes les organisations rattachées au même compte. L’adresse doit déjà être confirmée dans Google/Supabase Auth.
            </p>
            <ul className="mt-3 space-y-2" aria-label="Administrateurs actifs du compte">
              {customerAccountAdmins.filter((admin) => admin.account_id === selectedCustomerAccountId).map((admin) => (
                <li key={admin.user_id} className="rounded-lg border border-[#E2DDD0] px-3 py-2 dark:border-[#354239]">
                  <span className="block text-xs font-medium">{admin.display_name || admin.email}</span>
                  <span className="block break-all text-xs text-[#5F6C64] dark:text-[#B6C1B9]">{admin.email}</span>
                  <span className="mt-1 block text-[11px] text-[#5F6C64] dark:text-[#B6C1B9]">{admin.status === 'active' ? 'Actif' : 'Inactif'}</span>
                </li>
              ))}
            </ul>
            {customerAccountIds.length > 1 ? (
              <select value={selectedCustomerAccountId} onChange={(event) => setSelectedCustomerAccountId(event.target.value)}
                className="mt-3 min-h-10 w-full rounded-lg border border-[#D7D1C3] dark:border-[#354239] bg-transparent px-3 text-xs">
                {customerAccountIds.map((id) => <option key={id} value={id}>Compte {id.slice(0, 8)}</option>)}
              </select>
            ) : null}
            <div className="mt-3 rounded-lg bg-black/5 p-3 dark:bg-white/5">
              <label htmlFor="account-new-organization" className="block text-xs font-medium">Nouvelle organisation</label>
              <input id="account-new-organization" value={newOrganizationName} maxLength={120}
                onChange={(event) => setNewOrganizationName(event.target.value)}
                placeholder="Nom du nouvel établissement"
                className="mt-2 min-h-10 w-full rounded-lg border border-[#D7D1C3] dark:border-[#354239] bg-transparent px-3 text-sm" />
              <button type="button" onClick={() => void createAccountOrganization()}
                disabled={createOrganizationBusy || newOrganizationName.trim().length < 2}
                className="mt-2 min-h-10 w-full rounded-lg bg-[#2F684E] px-3 text-xs font-semibold text-white disabled:opacity-50">
                {createOrganizationBusy ? 'Création…' : 'Créer une organisation'}
              </button>
            </div>
            <input type="email" value={additionalAdminEmail} onChange={(event) => setAdditionalAdminEmail(event.target.value)}
              placeholder="nouvel-admin@entreprise.dz"
              className="mt-3 min-h-10 w-full rounded-lg border border-[#D7D1C3] dark:border-[#354239] bg-transparent px-3 text-sm" />
            <button type="button" onClick={() => void addAccountAdmin()}
              disabled={additionalAdminBusy || !additionalAdminEmail.includes('@')}
              className="mt-2 min-h-10 w-full rounded-lg bg-[#2F684E] px-3 text-xs font-semibold text-white disabled:opacity-50">
              {additionalAdminBusy ? 'Ajout sécurisé…' : 'Ajouter un account_admin'}
            </button>
          </section>
        ) : null}

        {memberships.some((membership) => membership.role === 'owner' || membership.role === 'admin') ? (
          <section className="mt-5 border-t border-[#E2DDD0] pt-4 dark:border-[#354239]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold">Environnement cloud de cette installation</h3>
                <p className="mt-1 text-xs text-[#5F6C64] dark:text-[#B6C1B9]">Connecter cet appareil à un autre projet Supabase dédié au client. L'application sera rechargée et la session actuelle ne sera pas transférée.</p>
              </div>
              <button type="button" onClick={() => setShowCloudSwitch((value) => !value)}
                className="min-h-[38px] rounded-lg border border-[#D7D1C3] dark:border-[#354239] px-3 py-1.5 text-xs font-semibold">
                {showCloudSwitch ? 'Annuler' : 'Changer de projet'}
              </button>
            </div>
            {showCloudSwitch ? (
              <form className="mt-3 space-y-2" onSubmit={(event) => {
                event.preventDefault();
                setCloudError('');
                try {
                  saveSupabaseRuntimeConfig(cloudUrl, cloudKey);
                  window.location.reload();
                } catch (cause) {
                  setCloudError(cause instanceof Error ? cause.message : 'Configuration du projet impossible.');
                }
              }}>
                <label className="block text-xs font-medium" htmlFor="account-cloud-url">URL du nouveau projet</label>
                <input id="account-cloud-url" type="url" required value={cloudUrl} onChange={(event) => setCloudUrl(event.target.value)}
                  placeholder="https://xxxx.supabase.co" className="min-h-[42px] w-full rounded-lg border border-[#D7D1C1] dark:border-[#354239] bg-transparent px-3 text-sm" />
                <label className="block text-xs font-medium" htmlFor="account-cloud-key">Clé publique publishable / anon</label>
                <input id="account-cloud-key" type="password" required autoComplete="off" value={cloudKey} onChange={(event) => setCloudKey(event.target.value)}
                  placeholder="sb_publishable_…" className="min-h-[42px] w-full rounded-lg border border-[#D7D1C1] dark:border-[#354239] bg-transparent px-3 text-sm" />
                {cloudError ? <p role="alert" className="text-xs text-red-600">{cloudError}</p> : null}
                <button type="submit" className="min-h-[42px] w-full rounded-lg bg-[#2F684E] px-3 py-2 text-xs font-semibold text-white">
                  Enregistrer le projet et recharger
                </button>
              </form>
            ) : null}
          </section>
        ) : null}

        <section className="mt-5 border-t border-[#E2DDD0] pt-4 dark:border-[#354239]">
          <h3 className="text-sm font-semibold">Historique des demandes</h3>
          {loading ? <p className="mt-2 text-xs">Chargement…</p> : requests.length === 0 ? <p className="mt-2 text-xs text-[#5F6C64]">Aucune demande.</p> : (
            <ul className="mt-2 space-y-2">
              {requests.map((request) => (
                <li key={request.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-black/5 p-3 text-xs dark:bg-white/5">
                  <span>{request.organization_name} · {request.previous_role} → {request.requested_role}</span>
                  <span className="font-medium">{request.status === 'pending' ? 'En attente' : request.status === 'approved' ? 'Approuvée' : 'Refusée'}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        {feedback ? <p role="status" className="mt-3 text-xs text-emerald-700">{feedback}</p> : null}
        {error ? <p role="alert" className="mt-3 text-xs text-red-600">{error}</p> : null}
        <div className="mt-5 flex flex-col-reverse sm:flex-row sm:justify-between gap-2 border-t border-[#E2DDD0] pt-4 dark:border-[#354239]">
          <button type="button" onClick={onRefresh} className="w-full sm:w-auto min-h-[42px] rounded-lg border border-[#D7D1C3] dark:border-[#354239] px-3 py-2 text-xs font-medium">Actualiser mes droits</button>
          <button type="button" onClick={onSignOut} className="w-full sm:w-auto min-h-[42px] rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white">Se déconnecter</button>
        </div>
      </section>
    </div>
  );
}

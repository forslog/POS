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
const roleLabels: Record<string, string> = {
  owner: 'Responsable de l’organisation',
  admin: 'Administrateur',
  manager: 'Gestionnaire',
  cashier: 'Caissier',
  courier: 'Livreur',
};
const roleLabel = (role: string) => roleLabels[role] || role;

export function AccountPanel({ userEmail, userId, memberships, onClose, onSignOut, onRefresh, onEnterWorkspace }: {
  userEmail: string;
  userId: string;
  memberships: Membership[];
  onClose: () => void;
  onSignOut: () => void;
  onRefresh: () => void;
  onEnterWorkspace: () => void;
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
  const [newAccountAdminEmail, setNewAccountAdminEmail] = useState('');
  const [accountAdminActionBusy, setAccountAdminActionBusy] = useState(false);
  const [newStoreName, setNewStoreName] = useState('');
  const [createStoreBusy, setCreateStoreBusy] = useState(false);
  const [newRegisterName, setNewRegisterName] = useState('');
  const [selectedRegisterStoreId, setSelectedRegisterStoreId] = useState('');
  const [createRegisterBusy, setCreateRegisterBusy] = useState(false);
  const ownerMembership = memberships.find((item) => item.role === 'owner');
  const ownerMembershipStoreOptions = ownerMembership
    ? ownerMembership.storeIds.map((id, index) => ({ id, name: ownerMembership.storeNames[index] || id }))
    : [];
  const ownerMembershipStoreDefault = ownerMembershipStoreOptions[0]?.id || '';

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

  async function addAccountAdmin() {
    const ownerMembership = memberships.find((item) => item.role === 'owner');
    const email = newAccountAdminEmail.trim();
    if (!ownerMembership || !selectedCustomerAccountId || !email.includes('@')) return;
    setAccountAdminActionBusy(true);
    setError('');
    setFeedback('');
    try {
      const { error: assignError } = await supabase.rpc('pos_add_customer_account_admin_by_email', {
        p_account_id: selectedCustomerAccountId,
        p_admin_email: email,
      });
      if (assignError) throw new Error(assignError.message);
      setNewAccountAdminEmail('');
      setFeedback(`Administrateur ajouté : ${email}.`);
      await load();
      onRefresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Attribution de l’administrateur impossible.');
    } finally {
      setAccountAdminActionBusy(false);
    }
  }

  async function revokeAccountAdmin() {
    const ownerMembership = memberships.find((item) => item.role === 'owner');
    if (!ownerMembership || !selectedCustomerAccountId) return;
    if (!window.confirm('Révoquer l’administrateur du compte ? Son accès Admin à l’organisation sera également retiré.')) return;
    setAccountAdminActionBusy(true);
    setError('');
    setFeedback('');
    try {
      const { error: revokeError } = await supabase.rpc('pos_revoke_customer_account_admin', {
        p_account_id: selectedCustomerAccountId,
        p_organization_id: null,
      });
      if (revokeError) throw new Error(revokeError.message);
      setFeedback('Accès administrateur révoqué.');
      await load();
      onRefresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Révocation de l’administrateur impossible.');
    } finally {
      setAccountAdminActionBusy(false);
    }
  }

  async function createAccountStore() {
    const name = newStoreName.trim();
    const ownerMembership = memberships.find((item) => item.role === 'owner');
    if (!selectedCustomerAccountId || !ownerMembership || name.length < 2 || name.length > 120) return;
    setCreateStoreBusy(true);
    setError('');
    setFeedback('');
    try {
      const { data, error: createError } = await supabase.rpc('pos_create_account_store', {
        p_account_id: selectedCustomerAccountId,
        p_store_name: name,
      });
      if (createError) throw new Error(createError.message);
      const result = data as { ok?: boolean; store_id?: string; store_code?: string } | null;
      if (!result?.ok || !result.store_id) throw new Error('La création de boutique n’a pas été confirmée par Supabase.');
      setFeedback(`Boutique créée : ${name} (${result.store_code || result.store_id}).`);
      setNewStoreName('');
      setSelectedRegisterStoreId(result.store_id);
      onRefresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Création de la boutique impossible.');
    } finally {
      setCreateStoreBusy(false);
    }
  }


  async function createStoreRegister() {
    const ownerMembership = memberships.find((item) => item.role === 'owner');
    const name = newRegisterName.trim();
    const storeId = selectedRegisterStoreId || ownerMembershipStoreDefault;
    if (!ownerMembership || !storeId || name.length < 2 || name.length > 80) return;
    setCreateRegisterBusy(true);
    setError('');
    setFeedback('');
    try {
      const { data, error: createError } = await supabase.rpc('pos_create_store_register', {
        p_organization_id: ownerMembership.organizationId,
        p_store_id: storeId,
        p_register_name: name,
      });
      if (createError) throw new Error(createError.message);
      const result = data as { ok?: boolean; register_id?: string; register_code?: string } | null;
      if (!result?.ok || !result.register_id) throw new Error('La création de la caisse n’a pas été confirmée par Supabase.');
      setFeedback(`Caisse créée : ${name} (${result.register_code || result.register_id}).`);
      setNewRegisterName('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Création de la caisse impossible.');
    } finally {
      setCreateRegisterBusy(false);
    }
  }

  async function submit(organizationId: string) {
    const membership = memberships.find((item) => item.organizationId === organizationId);
    const availableRoles = roles.filter((role) => role !== membership?.role);
    const role = selectedRoles[organizationId] || availableRoles[0] || 'cashier';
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
            {memberships.length > 0 ? (
              <button type="button" onClick={onEnterWorkspace}
                className="mt-3 inline-flex min-h-10 items-center rounded-lg bg-[#1D2420] px-4 py-2 text-sm font-semibold text-white dark:bg-[#082F56]">
                Espace établissement
              </button>
            ) : null}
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
                  <span className="text-xs font-semibold uppercase tracking-wide text-[#2F684E] dark:text-[#7EC49E] shrink-0">{roleLabel(membership.role)}</span>
                </div>
                {membership.role === 'owner' ? (
                  <p className="mt-2 text-xs text-[#5F6C64]">Le rôle Responsable de l’organisation est protégé et ne peut pas être modifié par une demande standard.</p>
                ) : (
                  <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_1.4fr_auto]">
                    <label className="sr-only" htmlFor={`role-request-${membership.id}`}>Rôle demandé</label>
                    <select id={`role-request-${membership.id}`} value={selectedRoles[membership.organizationId] || roles.filter((role) => role !== membership.role)[0] || 'cashier'}
                      onChange={(event) => setSelectedRoles((current) => ({ ...current, [membership.organizationId]: event.target.value }))}
                      className="min-w-0 min-h-[40px] rounded-lg border border-[#D7D1C3] dark:border-[#354239] bg-transparent px-2.5 py-2 text-xs" disabled={pending || busyId === membership.organizationId}>
                      {roles.filter((role) => role !== membership.role).map((role) => <option key={role} value={role}>{roleLabel(role)}</option>)}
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
            <h3 className="text-sm font-semibold">Administration déléguée du compte acheteur</h3>
            <p className="mt-1 text-xs text-[#5F6C64] dark:text-[#B6C1B9]">
              L’Admin principal du compte est une délégation unique. Pour ajouter plusieurs Admins opérationnels, Managers, Caissiers ou Livreurs, utilisez la gestion de l’équipe dans l’organisation unique ; leurs permissions peuvent être limitées par boutique.
            </p>
            {memberships.some((membership) => membership.role === 'owner') ? (
              <div className="mt-3 rounded-lg bg-black/5 p-3 dark:bg-white/5">
                <label htmlFor="account-new-admin-email" className="block text-xs font-medium">Déléguer un Admin du compte</label>
                <input id="account-new-admin-email" type="email" value={newAccountAdminEmail}
                  onChange={(event) => setNewAccountAdminEmail(event.target.value)}
                  placeholder="admin@entreprise.dz"
                  className="mt-2 min-h-10 w-full rounded-lg border border-[#D7D1C3] dark:border-[#354239] bg-transparent px-3 text-sm" />
                <button type="button" onClick={() => void addAccountAdmin()}
                  disabled={accountAdminActionBusy || !newAccountAdminEmail.includes('@')}
                  className="mt-2 min-h-10 w-full rounded-lg bg-[#2F684E] px-3 text-xs font-semibold text-white disabled:opacity-50">
                  {accountAdminActionBusy ? 'Enregistrement…' : 'Déléguer l’administration du compte'}
                </button>
              </div>
            ) : null}
            <ul className="mt-3 space-y-2" aria-label="Administrateurs actifs du compte">
              {customerAccountAdmins.filter((admin) => admin.account_id === selectedCustomerAccountId).map((admin) => (
                <li key={admin.user_id} className="rounded-lg border border-[#E2DDD0] px-3 py-2 dark:border-[#354239]">
                  <span className="block text-xs font-medium">{admin.display_name || admin.email}</span>
                  <span className="block break-all text-xs text-[#5F6C64] dark:text-[#B6C1B9]">{admin.email}</span>
                  <span className="mt-1 block text-[11px] text-[#5F6C64] dark:text-[#B6C1B9]">{admin.status === 'active' ? 'Actif' : 'Inactif'}</span>
                  {admin.status === 'active' && memberships.some((membership) => membership.role === 'owner') ? (
                    <button type="button" onClick={() => void revokeAccountAdmin()} disabled={accountAdminActionBusy}
                      className="mt-2 min-h-9 rounded-lg border border-red-300 px-3 text-xs font-semibold text-red-700 disabled:opacity-50">
                      Révoquer l’accès délégué
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
            {customerAccountIds.length > 1 ? (
              <select value={selectedCustomerAccountId} onChange={(event) => setSelectedCustomerAccountId(event.target.value)}
                className="mt-3 min-h-10 w-full rounded-lg border border-[#D7D1C3] dark:border-[#354239] bg-transparent px-3 text-xs">
                {customerAccountIds.map((id) => <option key={id} value={id}>Compte {id.slice(0, 8)}</option>)}
              </select>
            ) : null}
            {memberships.some((membership) => membership.role === 'owner') ? (
              <>
              <div className="mt-3 rounded-lg bg-black/5 p-3 dark:bg-white/5">
                <p className="text-xs font-semibold">Organisation unique · ajouter une boutique</p>
                <p className="mt-1 text-xs text-[#5F6C64] dark:text-[#B6C1B9]">Toutes les boutiques restent dans la même organisation et partagent le même compte Owner.</p>
                <label htmlFor="account-new-store" className="mt-2 block text-xs font-medium">Nom de la boutique</label>
                <input id="account-new-store" value={newStoreName} maxLength={120}
                  onChange={(event) => setNewStoreName(event.target.value)}
                  placeholder="Ex. Boutique centre-ville"
                  className="mt-1 min-h-10 w-full rounded-lg border border-[#D7D1C3] dark:border-[#354239] bg-transparent px-3 text-sm" />
                <button type="button" onClick={() => void createAccountStore()}
                  disabled={createStoreBusy || newStoreName.trim().length < 2}
                  className="mt-2 min-h-10 w-full rounded-lg bg-[#2F684E] px-3 text-xs font-semibold text-white disabled:opacity-50">
                  {createStoreBusy ? 'Création…' : 'Créer la boutique'}
                </button>
              </div>
              <div className="mt-3 border-t border-[#D7D1C3] pt-3 dark:border-[#354239]">
                <p className="text-xs font-semibold">Ajouter une caisse POS</p>
                <label htmlFor="account-register-store" className="mt-2 block text-xs font-medium">Boutique</label>
                <select id="account-register-store" value={selectedRegisterStoreId || ownerMembershipStoreDefault}
                  onChange={(event) => setSelectedRegisterStoreId(event.target.value)}
                  className="mt-1 min-h-10 w-full rounded-lg border border-[#D7D1C3] dark:border-[#354239] bg-transparent px-3 text-sm">
                  <option value="">Choisir une boutique</option>
                  {ownerMembershipStoreOptions.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
                </select>
                <label htmlFor="account-register-name" className="mt-2 block text-xs font-medium">Nom de la caisse</label>
                <input id="account-register-name" value={newRegisterName} maxLength={80}
                  onChange={(event) => setNewRegisterName(event.target.value)}
                  placeholder="Ex. Caisse 01"
                  className="mt-1 min-h-10 w-full rounded-lg border border-[#D7D1C3] dark:border-[#354239] bg-transparent px-3 text-sm" />
                <button type="button" onClick={() => void createStoreRegister()}
                  disabled={createRegisterBusy || !selectedRegisterStoreId && !ownerMembershipStoreDefault || newRegisterName.trim().length < 2}
                  className="mt-2 min-h-10 w-full rounded-lg bg-[#2F684E] px-3 text-xs font-semibold text-white disabled:opacity-50">
                  {createRegisterBusy ? 'Création…' : 'Créer la caisse POS'}
                </button>
              </div>
              </>
            ) : null}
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
                  <span>{request.organization_name} · {roleLabel(request.previous_role)} → {roleLabel(request.requested_role)}</span>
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

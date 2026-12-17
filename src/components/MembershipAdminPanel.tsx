import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../auth/supabase';

interface MembershipRequestRow {
  id: string;
  organization_id: string;
  organization_name: string;
  requester_uid: string;
  requester_email: string;
  display_name: string | null;
  status: 'pending' | 'approved' | 'rejected';
  requested_at: string;
  assigned_role: string | null;
}

interface RoleChangeRequestRow {
  id: string;
  organization_id: string;
  requester_uid: string;
  requester_email: string;
  display_name: string | null;
  previous_role: string;
  requested_role: string;
  reason: string | null;
  status: 'pending' | 'approved' | 'rejected';
  requested_at: string;
}

interface AdminNotificationRow {
  id: string;
  organization_id: string;
  notification_type: string;
  title: string;
  message: string;
  entity_type: string | null;
  entity_id: string | null;
  created_at: string;
  read_at: string | null;
}

const assignableRoles = ['admin', 'manager', 'cashier', 'courier'] as const;
const roleLabels: Record<(typeof assignableRoles)[number], string> = {
  admin: 'Administrateur', manager: 'Gestionnaire', cashier: 'Caissier', courier: 'Livreur',
};

export function MembershipAdminPanel({ organizationId, onDataChanged }: { organizationId: string; onDataChanged?: () => Promise<void> }) {
  const [requests, setRequests] = useState<MembershipRequestRow[]>([]);
  const [notifications, setNotifications] = useState<AdminNotificationRow[]>([]);
  const [roleChangeRequests, setRoleChangeRequests] = useState<RoleChangeRequestRow[]>([]);
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [assignEmail, setAssignEmail] = useState('');
  const [assignRole, setAssignRole] = useState<(typeof assignableRoles)[number]>('cashier');
  const [assignStores, setAssignStores] = useState<string[]>([]);
  const [availableStores, setAvailableStores] = useState<Array<{ id: string; name: string }>>([]);
  const [assignBusy, setAssignBusy] = useState(false);

  const load = useCallback(async () => {
    const [requestResult, notificationResult, roleChangeResult] = await Promise.all([
      supabase.rpc('pos_list_membership_requests', { p_status: 'pending' }),
      supabase.rpc('pos_list_admin_notifications', { p_limit: 50 }),
      supabase.rpc('pos_list_org_role_change_requests', { p_organization_id: organizationId, p_status: 'pending' }),
    ]);
    if (requestResult.error) setError(requestResult.error.message);
    else {
      const rows = (requestResult.data || []) as unknown as MembershipRequestRow[];
      setRequests(rows.filter((request) => request.organization_id === organizationId));
    }
    if (notificationResult.error) setError((current) => current || notificationResult.error.message);
    else {
      const rows = (notificationResult.data || []) as unknown as AdminNotificationRow[];
      setNotifications(rows.filter((notification) => notification.organization_id === organizationId));
    }
    if (roleChangeResult.error) setError((current) => current || roleChangeResult.error.message);
    else setRoleChangeRequests((roleChangeResult.data || []) as unknown as RoleChangeRequestRow[]);
    setLoading(false);
  }, [organizationId]);

  useEffect(() => {
    let active = true;
    void supabase.from('stores').select('id,name').eq('organization_id',organizationId)
      .eq('status','active').is('deleted_at',null).order('name')
      .then(({data,error:storeError}) => {
        if (!active) return;
        if (storeError) setError(storeError.message);
        else setAvailableStores(data || []);
      });
    return () => { active = false; };
  }, [organizationId]);

  useEffect(() => {
    setLoading(true);
    void load();
    const channel = supabase.channel(`membership-admin-${organizationId}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'admin_notifications',
        filter: `organization_id=eq.${organizationId}`,
      }, () => { void load(); })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [load, organizationId]);

  const unreadCount = useMemo(
    () => notifications.filter((notification) => !notification.read_at).length,
    [notifications],
  );

  async function review(requestId: string, decision: 'approve' | 'reject') {
    setBusyId(requestId);
    setError('');
    setFeedback('');
    const { error: reviewError } = await supabase.rpc('pos_review_membership_request', {
      p_request_id: requestId,
      p_decision: decision,
      p_role: decision === 'approve' ? roles[requestId] || 'cashier' : undefined,
    });
    if (reviewError) setError(reviewError.message);
    else {
      setFeedback(decision === 'approve' ? 'Accès approuvé et rôle attribué.' : 'Demande refusée.');
      await Promise.all([load(), onDataChanged?.()]);
    }
    setBusyId('');
  }

  async function reviewRoleChange(requestId: string, decision: 'approve' | 'reject') {
    setBusyId(requestId);
    setError('');
    setFeedback('');
    const { error: reviewError } = await supabase.rpc('pos_review_role_change_request', {
      p_request_id: requestId,
      p_decision: decision,
    });
    if (reviewError) setError(reviewError.message);
    else {
      setFeedback(decision === 'approve' ? 'Rôle modifié et notification envoyée.' : 'Demande de changement de rôle refusée.');
      await Promise.all([load(), onDataChanged?.()]);
    }
    setBusyId('');
  }

  async function assignExistingAccount() {
    const email = assignEmail.trim().toLowerCase();
    if (!email.includes('@')) { setError('Saisissez l’e-mail du compte existant.'); return; }
    if (['manager','cashier','courier'].includes(assignRole) && assignStores.length===0) {
      setError('Sélectionnez au moins une boutique pour ce rôle.'); return;
    }
    setAssignBusy(true); setError(''); setFeedback('');
    try {
      const {data,error:assignError}=await supabase.rpc('pos_assign_organization_member_by_email',{
        p_request:{organization_id:organizationId,email,role:assignRole,store_ids:assignStores}
      });
      if(assignError) throw new Error(assignError.message);
      const saved=data as Record<string,unknown>;
      if(saved?.ok!==true || saved.email!==email || saved.role!==assignRole) {
        throw new Error('La réponse serveur ne confirme pas l’affectation demandée.');
      }
      setFeedback(`Accès attribué à ${email} : ${roleLabels[assignRole]}.`);
      setAssignEmail(''); setAssignStores([]);
      await Promise.all([load(),onDataChanged?.()]);
    } catch(cause) {
      setError(cause instanceof Error?cause.message:'Affectation impossible.');
    } finally { setAssignBusy(false); }
  }

  async function markRead(notificationId: string) {
    const { error: readError } = await supabase.rpc('pos_mark_notification_read', {
      p_notification_id: notificationId,
    });
    if (readError) setError(readError.message);
    else await load();
  }

  return (
    <section className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">Demandes d’accès et notifications</h2>
          <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">
            Toute nouvelle adhésion reste inactive jusqu’à une décision explicite du responsable ou d’un administrateur de l’organisation.
          </p>
        </div>
        <span className="font-mono-tabular text-xs font-medium text-[#5F6C64] dark:text-[#94A199]">{unreadCount} non lue(s)</span>
      </div>

      <div className="rounded-xl border border-[#D7D1C3] dark:border-[#354239] p-4 space-y-3">
        <div>
          <h3 className="text-sm font-semibold">Attribuer une organisation ou boutique à un compte</h3>
          <p className="mt-1 text-xs text-[#5F6C64] dark:text-[#94A199]">Saisissez l’e-mail d’un compte déjà inscrit et confirmé. L’accès est créé immédiatement et journalisé.</p>
        </div>
        <label className="block text-xs">E-mail du compte
          <input type="email" value={assignEmail} onChange={event=>setAssignEmail(event.target.value)}
            autoComplete="email" placeholder="utilisateur@exemple.com"
            className="mt-1 min-h-11 w-full rounded-lg border border-[#D7D1C3] dark:border-[#354239] bg-transparent px-3 text-sm"/>
        </label>
        <label className="block text-xs">Rôle
          <select value={assignRole} onChange={event=>setAssignRole(event.target.value as (typeof assignableRoles)[number])}
            className="mt-1 min-h-11 w-full rounded-lg border border-[#D7D1C3] dark:border-[#354239] bg-transparent px-3 text-sm">
            {assignableRoles.map(role=><option key={role} value={role}>{roleLabels[role]}</option>)}
          </select>
        </label>
        <label className="block text-xs">Boutiques autorisées
          <select multiple value={assignStores} onChange={event=>setAssignStores(Array.from(event.target.selectedOptions,o=>o.value))}
            className="mt-1 min-h-24 w-full rounded-lg border border-[#D7D1C3] dark:border-[#354239] bg-transparent p-2 text-sm">
            {availableStores.map(store=><option key={store.id} value={store.id}>{store.name}</option>)}
          </select>
          <span className="mt-1 block text-[11px] text-[#7B857E]">Sélection multiple. Obligatoire pour Gestionnaire, Caissier et Livreur.</span>
        </label>
        <button type="button" onClick={()=>void assignExistingAccount()} disabled={assignBusy}
          className="min-h-11 w-full rounded-lg bg-[#082F56] px-4 text-sm font-semibold text-white disabled:opacity-50">
          {assignBusy?'Attribution en cours…':'Attribuer l’accès'}
        </button>
      </div>

      {loading ? <p className="text-sm">Chargement…</p> : null}
      {!loading && requests.length === 0 ? (
        <p className="rounded-lg bg-black/5 dark:bg-white/5 p-3 text-sm text-[#5F6C64]">Aucune demande en attente.</p>
      ) : null}
      <div className="space-y-3">
        {requests.map((request) => (
          <article key={request.id} className="rounded-xl border border-[#E2DDD0] dark:border-[#354239] p-3.5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-semibold">{request.display_name || request.requester_email}</p>
                <p className="text-xs text-[#5F6C64] dark:text-[#B6C1B9] break-all">{request.requester_email}</p>
                <p className="mt-1 text-[11px] text-[#7B857E]">{new Date(request.requested_at).toLocaleString()}</p>
              </div>
              <span className="text-xs font-medium text-[#5F6C64] dark:text-[#94A199]">En attente</span>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <label htmlFor={`membership-role-${request.id}`} className="text-xs">Rôle</label>
              <select
                id={`membership-role-${request.id}`}
                value={roles[request.id] || 'cashier'}
                onChange={(event) => setRoles((current) => ({ ...current, [request.id]: event.target.value }))}
                className="min-h-[40px] rounded-lg border border-[#D7D1C3] dark:border-[#354239] bg-transparent px-2.5 py-1.5 text-xs"
                disabled={busyId === request.id}
              >
                {assignableRoles.map((role) => <option key={role} value={role}>{roleLabels[role]}</option>)}
              </select>
              <button
                type="button"
                onClick={() => void review(request.id, 'approve')}
                disabled={busyId === request.id}
                className="min-h-[40px] rounded-lg bg-[#2F684E] px-3.5 py-2 text-xs font-medium text-white disabled:opacity-50 whitespace-nowrap"
              >
                {busyId === request.id ? 'Traitement…' : 'Approuver'}
              </button>
              <button
                type="button"
                onClick={() => void review(request.id, 'reject')}
                disabled={busyId === request.id}
                className="min-h-[40px] rounded-lg border border-[#D7D1C3] dark:border-[#354239] px-3.5 py-2 text-xs disabled:opacity-50 whitespace-nowrap"
              >
                Refuser
              </button>
            </div>
          </article>
        ))}
      </div>

      <div className="border-t border-[#E2DDD0] dark:border-[#354239] pt-3">
        <h3 className="text-sm font-semibold">Demandes de changement de rôle ({roleChangeRequests.length})</h3>
        {roleChangeRequests.length === 0 ? <p className="mt-2 text-xs text-[#5F6C64]">Aucune demande en attente.</p> : (
          <div className="mt-2 space-y-2">
            {roleChangeRequests.map((request) => (
              <article key={request.id} className="rounded-xl border border-[#E2DDD0] dark:border-[#354239] p-3.5">
                <div className="flex flex-wrap justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{request.display_name || request.requester_email}</p>
                    <p className="text-xs text-[#5F6C64] break-all">{request.requester_email} · {request.previous_role} → {request.requested_role}</p>
                    {request.reason ? <p className="mt-1 text-xs">{request.reason}</p> : null}
                    <p className="mt-1 text-[11px] text-[#7B857E]">{new Date(request.requested_at).toLocaleString()}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button type="button" onClick={() => void reviewRoleChange(request.id, 'approve')}
                      disabled={busyId === request.id} className="min-h-[40px] rounded-lg bg-[#2F684E] px-3.5 py-2 text-xs font-medium text-white disabled:opacity-50 whitespace-nowrap">
                      Approuver
                    </button>
                    <button type="button" onClick={() => void reviewRoleChange(request.id, 'reject')}
                      disabled={busyId === request.id} className="min-h-[40px] rounded-lg border border-[#D7D1C3] dark:border-[#354239] px-3.5 py-2 text-xs disabled:opacity-50 whitespace-nowrap">
                      Refuser
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {notifications.length > 0 ? (
        <div className="border-t border-[#E2DDD0] dark:border-[#354239] pt-3">
          <h3 className="text-sm font-semibold">Notifications récentes</h3>
          <ul className="mt-2 space-y-2">
            {notifications.map((notification) => (
              <li key={notification.id} className="rounded-lg bg-black/5 dark:bg-white/5 p-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold">{notification.title}</p>
                    <p className="mt-1 text-xs text-[#5F6C64] dark:text-[#B6C1B9]">{notification.message}</p>
                    <p className="mt-1 text-[11px] text-[#7B857E]">{new Date(notification.created_at).toLocaleString()}</p>
                  </div>
                  {!notification.read_at ? (
                    <button type="button" onClick={() => void markRead(notification.id)} className="shrink-0 text-xs underline">
                      Marquer lue
                    </button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {feedback ? <p role="status" className="text-xs text-emerald-700 dark:text-emerald-300">{feedback}</p> : null}
      {error ? <p role="alert" className="text-xs text-red-600">{error}</p> : null}
    </section>
  );
}

import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from './supabase';

interface JoinableOrganization {
  id: string;
  name: string;
  slug: string;
}

interface MembershipRequestSummary {
  id: string;
  organization_id: string;
  organization_name: string;
  status: 'pending' | 'approved' | 'rejected';
  requested_at: string;
  reviewed_at: string | null;
  assigned_role: string | null;
}

interface MembershipRequestPanelProps {
  displayName?: string;
  onRefresh: () => void;
}

const statusLabel: Record<MembershipRequestSummary['status'], string> = {
  pending: 'En attente de validation',
  approved: 'Accès approuvé',
  rejected: 'Demande refusée',
};

export function MembershipRequestPanel({ displayName, onRefresh }: MembershipRequestPanelProps) {
  const [organizations, setOrganizations] = useState<JoinableOrganization[]>([]);
  const [requests, setRequests] = useState<MembershipRequestSummary[]>([]);
  const [organizationId, setOrganizationId] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    const [organizationsResult, requestsResult] = await Promise.all([
      supabase.rpc('pos_list_joinable_organizations'),
      supabase.rpc('pos_list_my_membership_requests'),
    ]);
    if (organizationsResult.error) {
      setError(organizationsResult.error.message);
    } else {
      const rows = organizationsResult.data || [];
      setOrganizations(rows);
      setOrganizationId((current) => current || rows[0]?.id || '');
    }
    if (requestsResult.error) {
      setError((current) => current || requestsResult.error.message);
    } else {
      setRequests((requestsResult.data || []) as unknown as MembershipRequestSummary[]);
    }
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const pendingOrganizationIds = useMemo(
    () => new Set(requests.filter((request) => request.status === 'pending').map((request) => request.organization_id)),
    [requests],
  );

  async function submitRequest() {
    if (!organizationId || pendingOrganizationIds.has(organizationId)) return;
    setSending(true);
    setError('');
    setFeedback('');
    const { error: requestError } = await supabase.rpc('pos_request_membership', {
      p_organization_id: organizationId,
      p_display_name: displayName?.trim().slice(0, 120) || undefined,
    });
    if (requestError) {
      setError(requestError.message);
    } else {
      setFeedback('Demande transmise. Aucun accès métier ne sera accordé avant validation par un administrateur.');
      await load();
    }
    setSending(false);
  }

  return (
    <section className="mt-5 rounded-xl border border-[#D8D3C7] dark:border-[#354239] p-4">
      <h2 className="text-sm font-semibold text-[#202923] dark:text-white">Demander un accès à une organisation</h2>
      <p className="mt-1 text-xs text-[#5F6C64] dark:text-[#B6C1B9]">
        Choisissez votre organisation. Un administrateur vérifiera la demande et attribuera votre rôle.
        Aucune création libre d’organisation ni activation automatique n’est autorisée.
      </p>

      {loading ? <p className="mt-3 text-sm">Chargement des organisations…</p> : null}
      {!loading && organizations.length === 0 ? (
        <p className="mt-3 text-sm text-[#5F6C64]">Aucune organisation ouverte aux demandes n’est disponible.</p>
      ) : null}
      {organizations.length > 0 ? (
        <div className="mt-3 flex flex-col gap-2">
          <label htmlFor="membership-organization" className="text-xs font-medium">Organisation</label>
          <select
            id="membership-organization"
            value={organizationId}
            onChange={(event) => setOrganizationId(event.target.value)}
            className="w-full rounded-lg border border-[#D8D3C7] dark:border-[#354239] bg-transparent p-3 text-sm"
            disabled={loading || sending}
          >
            {organizations.map((organization) => (
              <option key={organization.id} value={organization.id}>{organization.name}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void submitRequest()}
            disabled={loading || sending || !organizationId || pendingOrganizationIds.has(organizationId)}
            className="w-full rounded-lg bg-[#2F684E] p-3 text-sm font-medium text-white disabled:opacity-50"
          >
            {sending ? 'Transmission…' : pendingOrganizationIds.has(organizationId) ? 'Demande déjà en attente' : 'Envoyer la demande'}
          </button>
        </div>
      ) : null}

      {requests.length > 0 ? (
        <div className="mt-4 border-t border-[#E2DDD0] dark:border-[#354239] pt-3">
          <h3 className="text-xs font-semibold">Mes demandes</h3>
          <ul className="mt-2 space-y-2">
            {requests.map((request) => (
              <li key={request.id} className="rounded-lg bg-black/5 dark:bg-white/5 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium">{request.organization_name}</span>
                  <span>{statusLabel[request.status]}</span>
                </div>
                {request.assigned_role ? (
                  <p className="mt-1 text-xs text-[#5F6C64] dark:text-[#B6C1B9]">Rôle attribué : {request.assigned_role}</p>
                ) : null}
              </li>
            ))}
          </ul>
          {requests.some((request) => request.status === 'approved') ? (
            <button type="button" onClick={onRefresh} className="mt-3 w-full rounded-lg border p-2.5 text-sm">
              Actualiser mes autorisations
            </button>
          ) : null}
        </div>
      ) : null}

      {feedback ? <p role="status" className="mt-3 text-xs text-emerald-700 dark:text-emerald-300">{feedback}</p> : null}
      {error ? <p role="alert" className="mt-3 text-xs text-red-600">{error}</p> : null}
    </section>
  );
}

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { User } from '@supabase/supabase-js';
import { BookOpen } from 'lucide-react';
import { saveSupabaseRuntimeConfig, supabase, supabaseConfigured } from './supabase';
import { Capacitor } from '@capacitor/core';
import { initializeGoogleNative } from './googleNative';
import { OAUTH_BROADCAST_CHANNEL, reconcileOAuthCallback, startGoogleSignIn } from './googleOAuth';
import { MembershipRequestPanel } from './MembershipRequestPanel';
import { OnboardingTutorialModal } from '../components/OnboardingTutorialModal';

export interface Membership {
  id: string;
  organizationId: string;
  organizationName: string;
  authUserId: string;
  displayName: string;
  email: string;
  role: 'owner' | 'admin' | 'manager' | 'cashier' | 'courier';
  maxDiscountBps: number;
  maxRefundMinor: number;
  isActive: boolean;
  storeIds: string[];
  storeNames: string[];
}

export interface OrganizationContextValue {
  user: User;
  organizationId: string;
  membership: Membership;
  memberships: Membership[];
  setOrganizationId: (organizationId: string) => void;
  localSessionToken: null;
}

const OrganizationContext = createContext<OrganizationContextValue | null>(null);

export function useOrganizationContext(): OrganizationContextValue {
  const context = useContext(OrganizationContext);
  if (!context) throw new Error('OrganizationContext is available only inside an authenticated workspace.');
  return context;
}

interface PlatformCustomerAccount {
  account_id: string;
  account_name: string;
  account_status: 'active' | 'suspended' | 'cancelled';
  account_created_at: string;
  license_id: string | null;
  license_status: 'active' | 'suspended' | 'expired' | null;
  max_stores: number | null;
  max_servers: number | null;
  max_registers: number | null;
  max_terminals: number | null;
  organization_id: string | null;
  organization_name: string | null;
  starts_at: string | null;
  expires_at: string | null;
  store_count: number;
  admin_count: number;
}

interface CustomerAccountLicenseDraft {
  maxStores: string;
  maxServers: string;
  maxRegisters: string;
  maxTerminals: string;
  licenseStatus: 'active' | 'suspended' | 'expired';
  accountStatus: 'active' | 'suspended' | 'cancelled';
  startsAt: string;
  expiresAt: string;
}

interface PlatformMember {
  id: string;
  organization_id: string;
  organization_name: string;
  firebase_uid: string;
  email: string;
  display_name: string;
  role: 'owner' | 'admin' | 'manager' | 'cashier' | 'courier';
  status: string;
  is_active: boolean;
  updated_at: string;
  store_ids: string[];
  stores: Array<{ id: string; name: string }>;
}

interface PlatformMemberDraft {
  role: PlatformMember['role'];
  isActive: boolean;
  storeIds: string[];
}

type AuthState =
  | { status: 'configuration_error' }
  | { status: 'loading' }
  | { status: 'signed_out' }
  | { status: 'checking_session'; user: User }
  | { status: 'no_membership'; user: User }
  | { status: 'account_owner_no_organization'; user: User; accountId: string }
  | { status: 'account_admin_no_organization'; user: User; accountId: string }
  | { status: 'system_owner'; user: User }
  | { status: 'ready'; user: User; memberships: Membership[] }
  | { status: 'error'; message: string; user?: User };

async function requestSession(user: User): Promise<Membership[]> {
  const { data, error } = await supabase
    .from('organization_members')
    .select('id, organization_id, firebase_uid, display_name, email, role, max_discount_bps, max_refund_minor, is_active')
    .eq('firebase_uid', user.id)
    .eq('is_active', true)
    .eq('status', 'active');

  if (error) {
    throw new Error(`Impossible de charger les autorisations Supabase : ${error.message}`);
  }

  const memberships = (data || []).map((membership) => ({
    id: membership.id,
    organizationId: membership.organization_id,
    organizationName: '',
    authUserId: membership.firebase_uid,
    displayName: membership.display_name || '',
    email: membership.email || '',
    role: membership.role as Membership['role'],
    maxDiscountBps: membership.max_discount_bps,
    maxRefundMinor: membership.max_refund_minor,
    isActive: membership.is_active,
    storeIds: [] as string[],
    storeNames: [] as string[],
  }));
  const organizationIds = [...new Set(memberships.map((item) => item.organizationId))];
  if (!organizationIds.length) return memberships;
  const [{ data: organizations, error: organizationsError }, { data: stores, error: storesError }] = await Promise.all([
    supabase.from('organizations').select('id,name').in('id', organizationIds),
    // RLS on stores applies the member's organization/store scope; never show unassigned stores.
    supabase.from('stores').select('id,organization_id,name').in('organization_id', organizationIds)
      .eq('status', 'active').is('deleted_at', null).order('name'),
  ]);
  if (organizationsError) throw new Error(`Impossible de charger les organisations du compte : ${organizationsError.message}`);
  if (storesError) throw new Error(`Impossible de charger les boutiques autorisées : ${storesError.message}`);
  const names = new Map((organizations || []).map((item) => [item.id, item.name]));
  const storesByOrganization = new Map<string, Array<{id:string;name:string}>>();
  for (const store of stores || []) {
    const list = storesByOrganization.get(store.organization_id) || [];
    list.push({id:store.id,name:store.name});
    storesByOrganization.set(store.organization_id,list);
  }
  return memberships.map((item) => {
    const authorizedStores = storesByOrganization.get(item.organizationId) || [];
    return {
      ...item,
      organizationName: names.get(item.organizationId) || item.organizationId,
      storeIds: authorizedStores.map((store) => store.id),
      storeNames: authorizedStores.map((store) => store.name),
    };
  });
}

function Panel({ children }: { children: ReactNode }) {
  return (
    <main className="min-h-screen flex items-center justify-center bg-[#F3EFE5] dark:bg-[#151A17] p-4 sm:p-6">
      <section className="w-full max-w-md rounded-2xl border border-[#E2DDD0] dark:border-[#082F56] bg-white dark:bg-[#061F3A] p-5 sm:p-7 shadow-xl text-[#1D2420] dark:text-[#EEF1EE]">
        {children}
      </section>
    </main>
  );
}


export function AuthGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(
    supabaseConfigured ? { status: 'loading' } : { status: 'configuration_error' },
  );
  const stateRef = useRef<AuthState>(state);
  stateRef.current = state;
  const verifiedUserIdRef = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [selectedOrganizationId, setSelectedOrganizationId] = useState('');
  const [organizationName, setOrganizationName] = useState('');
  const [accountOrganizationName, setAccountOrganizationName] = useState('');
  const [accountOrganizationBusy, setAccountOrganizationBusy] = useState(false);
  const [accountAdminMode, setAccountAdminMode] = useState<'single_admin' | 'per_organization'>('single_admin');
  const [accountAdminEmail, setAccountAdminEmail] = useState('');
  const [accountAdminOrganizationId, setAccountAdminOrganizationId] = useState('');
  const [accountOrganizations, setAccountOrganizations] = useState<Array<{ id: string; name: string }>>([]);
  const [accountAdmins, setAccountAdmins] = useState<Array<{ user_id: string; email: string; display_name: string; organization_id: string | null; organization_name: string | null; status: string }>>([]);
  const [accountAdminsBusy, setAccountAdminsBusy] = useState(false);
  const [initialAdminEmail, setInitialAdminEmail] = useState('');
  const [customerAccountName, setCustomerAccountName] = useState('');
  const [customerAccountAdminEmail, setCustomerAccountAdminEmail] = useState('');
  const [customerAccountQuota, setCustomerAccountQuota] = useState('1');
  const [customerAccountBusy, setCustomerAccountBusy] = useState(false);
  const [customerAccountMessage, setCustomerAccountMessage] = useState('');
  const [adminAssignmentBusy, setAdminAssignmentBusy] = useState('');
  const [adminAssignmentMessage, setAdminAssignmentMessage] = useState('');
  const [platformAssignOrganizationId, setPlatformAssignOrganizationId] = useState('');
  const [platformAssignEmail, setPlatformAssignEmail] = useState('');
  const [platformAssignRole, setPlatformAssignRole] = useState<'admin'|'manager'|'cashier'|'courier'>('cashier');
  const [platformAssignStores, setPlatformAssignStores] = useState<string[]>([]);
  const [platformAssignAvailableStores, setPlatformAssignAvailableStores] = useState<Array<{id:string;name:string}>>([]);
  const [platformAssignBusy, setPlatformAssignBusy] = useState(false);

  const [platformOrganizations, setPlatformOrganizations] = useState<Array<{ id: string; name: string; slug: string; status: string; created_at: string; deleted_at: string | null }>>([]);
  const [platformLoading, setPlatformLoading] = useState(false);
  const [platformError, setPlatformError] = useState('');
  const [platformAccounts, setPlatformAccounts] = useState<PlatformCustomerAccount[]>([]);
  const [platformMembers, setPlatformMembers] = useState<PlatformMember[]>([]);
  const [platformMemberDrafts, setPlatformMemberDrafts] = useState<Record<string, PlatformMemberDraft>>({});
  const [platformMemberBusy, setPlatformMemberBusy] = useState('');
  const [platformMemberMessage, setPlatformMemberMessage] = useState('');
  const [licenseDrafts, setLicenseDrafts] = useState<Record<string, CustomerAccountLicenseDraft>>({});
  const [licenseBusy, setLicenseBusy] = useState('');
  const [licenseMessage, setLicenseMessage] = useState('');
  const [archiveTarget, setArchiveTarget] = useState<{ id: string; name: string; slug: string } | null>(null);
  const [archiveConfirmation, setArchiveConfirmation] = useState('');
  const [restoreTarget, setRestoreTarget] = useState<{ id: string; name: string; slug: string } | null>(null);
  const [restoreConfirmation, setRestoreConfirmation] = useState('');
  const [organizationActionBusy, setOrganizationActionBusy] = useState('');
  const [organizationActionMessage, setOrganizationActionMessage] = useState('');
  const [mergeSourceId, setMergeSourceId] = useState('');
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [mergePreview, setMergePreview] = useState<{ source_rows?: number; can_merge?: boolean; status?: string; reason?: string; impact?: Array<{ table: string; rows: number }> } | null>(null);
  const [error, setError] = useState('');
  const [seedBusy, setSeedBusy] = useState(false);
  const [seedMessage, setSeedMessage] = useState('');
  const [hasOperationalStore, setHasOperationalStore] = useState(false);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [supabaseUrlDraft, setSupabaseUrlDraft] = useState('');
  const [supabaseKeyDraft, setSupabaseKeyDraft] = useState('');
  const [supabaseConfigError, setSupabaseConfigError] = useState('');
  const [popupFallbackUrl, setPopupFallbackUrl] = useState('');
  const popupWatchTimerRef = useRef<number | null>(null);

  const refreshSession = useCallback(async (user: User, force = false) => {
    // Supabase may emit SIGNED_IN again when a background tab becomes active.
    // A valid, already-verified identity must not restart the full-screen gate.
    if (!force && verifiedUserIdRef.current === user.id) return;
    verifiedUserIdRef.current = user.id;
    const checkingState: AuthState = { status: 'checking_session', user };
    stateRef.current = checkingState;
    setState(checkingState);
    try {
      const { data: isSystemOwner, error: ownerCheckError } = await supabase.rpc('pos_is_system_owner');
      if (ownerCheckError) throw new Error(`Impossible de vérifier le rôle système : ${ownerCheckError.message}`);
      if (isSystemOwner === true) {
        setHasOperationalStore(false);
        setState({ status: 'system_owner', user });
        return;
      }
      let pendingInvitationToken = new URLSearchParams(window.location.search).get('invite') || '';
      if (!pendingInvitationToken) {
        try { pendingInvitationToken = localStorage.getItem('pos.pending-organization-invitation.v1') || ''; } catch { /* storage optional */ }
      }
      if (pendingInvitationToken) {
        const { data: acceptedInvitation, error: invitationError } = await supabase.rpc('pos_accept_organization_invitation', {
          p_token: pendingInvitationToken,
        });
        if (invitationError) throw new Error(`Impossible d’accepter l’invitation : ${invitationError.message}`);
        if (!acceptedInvitation || typeof acceptedInvitation !== 'object' || Array.isArray(acceptedInvitation)
            || typeof (acceptedInvitation as Record<string, unknown>).organization_id !== 'string') {
          throw new Error('Réponse d’acceptation d’invitation invalide.');
        }
        const invitedOrganizationId = (acceptedInvitation as Record<string, unknown>).organization_id as string;
        try {
          localStorage.setItem('pos.active-organization.v1', invitedOrganizationId);
          localStorage.removeItem('pos.pending-organization-invitation.v1');
        } catch { /* storage optional */ }
        const currentUrl = new URL(window.location.href);
        currentUrl.searchParams.delete('invite');
        window.history.replaceState({}, '', currentUrl.toString());
      }
      const { data: accountMemberships, error: accountMembershipError } = await supabase
        .from('customer_account_members')
        .select('account_id, role, organization_id')
        .eq('user_id', user.id)
        .eq('status', 'active')
        .limit(20);
      if (accountMembershipError) throw new Error('Impossible de vérifier le compte acheteur : ' + accountMembershipError.message);
      const ownerMembership = (accountMemberships || []).find((membership) => membership.role === 'account_owner');
      if (ownerMembership?.account_id) {
        const { data: accountConfig, error: accountConfigError } = await supabase.from('customer_accounts')
          .select('admin_mode').eq('id', ownerMembership.account_id).maybeSingle();
        if (accountConfigError) throw new Error('Impossible de charger le mode d’administration : ' + accountConfigError.message);
        setAccountAdminMode(accountConfig?.admin_mode === 'per_organization' ? 'per_organization' : 'single_admin');
        const { data: ownedOrganizations, error: ownedOrganizationsError } = await supabase.from('organizations')
          .select('id,name').eq('customer_account_id', ownerMembership.account_id).is('deleted_at', null).order('name');
        if (ownedOrganizationsError) throw new Error('Impossible de charger les organisations : ' + ownedOrganizationsError.message);
        setAccountOrganizations(ownedOrganizations || []);
        setHasOperationalStore(false);
        setState({ status: 'account_owner_no_organization', user, accountId: ownerMembership.account_id });
        return;
      }
      const memberships = await requestSession(user);
      if (memberships.length) {
        // A user may belong to several organizations and hold different roles in each.
        // Courier access is order-scoped; other staff roles require at least one active store
        // in one of their organizations. Never infer access from the first membership only.
        const staffMemberships = memberships.filter((membership) => membership.role !== 'courier');
        if (staffMemberships.length === 0) {
          setHasOperationalStore(true);
          setState({ status: 'ready', user, memberships });
          return;
        }

        const organizationIds = [...new Set(staffMemberships.map((membership) => membership.organizationId))];
        const { data: stores, error: storesError } = await supabase
          .from('stores')
          .select('id')
          .in('organization_id', organizationIds)
          .eq('status', 'active')
          .is('deleted_at', null)
          .limit(1);
        if (storesError) throw new Error(`Impossible de vérifier les magasins actifs : ${storesError.message}`);
        setHasOperationalStore((stores || []).length > 0);
        setState({ status: 'ready', user, memberships });
      } else {
        const accountAdminMembership = (accountMemberships || []).find((membership) => membership.role === 'account_admin' && membership.organization_id === null);
        if (accountAdminMembership?.account_id) {
          setHasOperationalStore(false);
          setState({ status: 'account_admin_no_organization', user, accountId: accountAdminMembership.account_id });
        } else {
          setHasOperationalStore(false);
          setState({ status: 'no_membership', user });
        }
      }
    } catch (cause) {
      verifiedUserIdRef.current = null;
      const errorState: AuthState = {
        status: 'error',
        user,
        message: cause instanceof Error ? cause.message : 'Erreur de session inconnue.',
      };
      stateRef.current = errorState;
      setState(errorState);
    }
  }, []);

  useEffect(() => {
    if (state.status !== 'ready') return;
    const available = state.memberships;
    let stored = '';
    try { stored = localStorage.getItem('pos.active-organization.v1') || ''; } catch { /* storage optional */ }
    const selected = available.some((item) => item.organizationId === stored)
      ? stored
      : available[0]?.organizationId || '';
    setSelectedOrganizationId(selected);
  }, [state]);

  useEffect(() => {
    if (state.status !== 'ready' || !state.memberships.some((item) => item.organizationId === selectedOrganizationId)) return;
    try { localStorage.setItem('pos.active-organization.v1', selectedOrganizationId); } catch { /* storage optional */ }
  }, [state, selectedOrganizationId]);

  useEffect(() => {
    if (!platformAssignOrganizationId) { setPlatformAssignAvailableStores([]); setPlatformAssignStores([]); return; }
    let active = true;
    void supabase.from('stores').select('id,name').eq('organization_id',platformAssignOrganizationId)
      .eq('status','active').is('deleted_at',null).order('name')
      .then(({data,error:storeError}) => {
        if (!active) return;
        if (storeError) setPlatformError(storeError.message);
        else setPlatformAssignAvailableStores(data || []);
        setPlatformAssignStores([]);
      });
    return () => { active = false; };
  }, [platformAssignOrganizationId]);

  useEffect(() => {
    if (state.status !== 'system_owner') return;
    let active = true;
    setPlatformLoading(true);
    setPlatformError('');
    void Promise.all([
      supabase.from('organizations')
        .select('id, name, slug, status, created_at, deleted_at')
        .order('created_at', { ascending: false }),
      supabase.rpc('pos_list_customer_accounts_for_founder_v2'),
      supabase.rpc('pos_list_platform_organization_members'),
    ]).then(([organizationResult, accountResult, memberResult]) => {
      if (!active) return;
      if (organizationResult.error) setPlatformError(organizationResult.error.message);
      else setPlatformOrganizations(organizationResult.data || []);
      if (accountResult.error) setPlatformError((current) => current || accountResult.error.message);
      else {
        const accounts = (accountResult.data || []) as unknown as PlatformCustomerAccount[];
        setPlatformAccounts(accounts);
        setLicenseDrafts(Object.fromEntries(accounts.map((account) => [account.account_id, {
          maxStores: String(account.max_stores ?? 1),
          maxServers: String(account.max_servers ?? 1),
          maxRegisters: String(account.max_registers ?? 1),
          maxTerminals: String(account.max_terminals ?? 1),
          licenseStatus: account.license_status || 'active',
          accountStatus: account.account_status,
          startsAt: account.starts_at ? account.starts_at.slice(0, 10) : new Date().toISOString().slice(0, 10),
          expiresAt: account.expires_at ? account.expires_at.slice(0, 10) : '',
        }])));
      }
      if (memberResult.error) setPlatformError((current) => current || memberResult.error.message);
      else {
        const members = (memberResult.data || []) as unknown as PlatformMember[];
        setPlatformMembers(members);
        setPlatformMemberDrafts(Object.fromEntries(members.map((member) => [member.id, {
          role: member.role,
          isActive: member.is_active,
          storeIds: member.store_ids || [],
        }])));
      }
      setPlatformLoading(false);
    }, (cause: unknown) => {
      if (!active) return;
      setPlatformError(cause instanceof Error ? cause.message : 'Chargement de la console plateforme impossible.');
      setPlatformLoading(false);
    });
    return () => { active = false; };
  }, [state.status]);

  useEffect(() => {
    if (!supabaseConfigured || !Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;
    void initializeGoogleNative().catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : 'Initialisation Google Android impossible.');
    });
  }, []);

  useEffect(() => {
    if (!supabaseConfigured) return;
    let active = true;

    const syncSessionFromClient = async (showCallbackError = false) => {
      const outcome = await reconcileOAuthCallback();
      if (!active) return;
      if (outcome.error) {
        if (showCallbackError) setError(outcome.error);
        setBusy(false);
        if (!verifiedUserIdRef.current) {
          stateRef.current = { status: 'signed_out' };
          setState({ status: 'signed_out' });
        }
        return;
      }
      if (outcome.session?.user) {
        setPopupFallbackUrl('');
        setBusy(false);
        void refreshSession(outcome.session.user);
      } else if (!verifiedUserIdRef.current && stateRef.current.status === 'loading') {
        stateRef.current = { status: 'signed_out' };
        setState({ status: 'signed_out' });
      }
    };

    void syncSessionFromClient(true);

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === 'SIGNED_OUT' || !session?.user) {
        verifiedUserIdRef.current = null;
        stateRef.current = { status: 'signed_out' };
        setState({ status: 'signed_out' });
        return;
      }
      if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
        setPopupFallbackUrl('');
        setBusy(false);
        const current = stateRef.current;
        const sameIdentity = 'user' in current && current.user?.id === session.user.id;
        if (sameIdentity && current.status !== 'error') {
          if (event === 'USER_UPDATED') {
            const updatedState = { ...current, user: session.user } as AuthState;
            stateRef.current = updatedState;
            setState(updatedState);
          }
          return;
        }
        queueMicrotask(() => {
          if (active) void refreshSession(session.user);
        });
      }
    });

    const onOAuthSyncPayload = (payload: unknown) => {
      if (!active || !payload || typeof payload !== 'object') return;
      const msg = payload as { type?: string; ok?: boolean; error?: string };
      if (msg.type !== 'pos-oauth-complete') return;
      if (msg.ok) {
        void syncSessionFromClient(false);
      } else if (msg.error) {
        setError(msg.error);
        setBusy(false);
      }
    };

    const onWindowMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      onOAuthSyncPayload(event.data);
    };
    const onStorageChange = (event: StorageEvent) => {
      if (!event.key || !event.key.includes('auth-token')) return;
      void syncSessionFromClient(false);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void syncSessionFromClient(false);
      }
    };

    let channel: BroadcastChannel | null = null;
    if ('BroadcastChannel' in window) {
      try {
        channel = new BroadcastChannel(OAUTH_BROADCAST_CHANNEL);
        channel.onmessage = (event) => onOAuthSyncPayload(event.data);
      } catch {
        channel = null;
      }
    }

    window.addEventListener('message', onWindowMessage);
    window.addEventListener('storage', onStorageChange);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      active = false;
      subscription.unsubscribe();
      channel?.close();
      window.removeEventListener('message', onWindowMessage);
      window.removeEventListener('storage', onStorageChange);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (popupWatchTimerRef.current !== null) {
        window.clearInterval(popupWatchTimerRef.current);
        popupWatchTimerRef.current = null;
      }
    };
  }, [refreshSession]);

  async function handleGoogleSignIn() {
    setBusy(true);
    setError('');
    setPopupFallbackUrl('');
    try {
      const invitationToken = new URLSearchParams(window.location.search).get('invite');
      if (invitationToken) {
        try { localStorage.setItem('pos.pending-organization-invitation.v1', invitationToken); } catch { /* storage optional */ }
      }
      const outcome = await startGoogleSignIn({
        targetHash: '#/staff',
        invitationToken,
      });
      if (outcome.status === 'native_signed_in') {
        const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) throw sessionError;
        if (!sessionData.session?.user) {
          throw new Error('Google a authentifié le compte, mais aucune session POS persistante n’a été créée. Réessayez.');
        }
        await refreshSession(sessionData.session.user);
        setBusy(false);
        return;
      }
      if (outcome.status === 'popup_blocked') {
        setPopupFallbackUrl(outcome.authUrl || '');
        setError('La fenêtre de connexion Google a été bloquée par le navigateur. Utilisez le bouton ci-dessous pour l’ouvrir.');
        setBusy(false);
        return;
      }
      if (outcome.status === 'popup_opened') {
        if (outcome.authUrl) setPopupFallbackUrl(outcome.authUrl);
        if (popupWatchTimerRef.current !== null) {
          window.clearInterval(popupWatchTimerRef.current);
        }
        popupWatchTimerRef.current = window.setInterval(() => {
          if (!outcome.popup || outcome.popup.closed) {
            if (popupWatchTimerRef.current !== null) {
              window.clearInterval(popupWatchTimerRef.current);
              popupWatchTimerRef.current = null;
            }
            void supabase.auth.getSession().then(({ data }) => {
              if (data.session?.user) {
                setPopupFallbackUrl('');
                void refreshSession(data.session.user);
              }
              setBusy(false);
            });
          }
        }, 500);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Connexion Google impossible.');
      setBusy(false);
    }
  }

  async function handleCreateOrganization() {
    if (state.status !== 'system_owner') return;
    const name = organizationName.trim();
    if (name.length < 2 || name.length > 120) {
      setError('Le nom de l’organisation doit contenir entre 2 et 120 caractères.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const { error: createError } = await supabase.rpc('pos_create_organization', {
        p_organization_name: name,
      });
      if (createError) throw new Error(createError.message);
      setOrganizationName('');
      const { data, error: listError } = await supabase.from('organizations')
        .select('id, name, slug, status, created_at, deleted_at')
        .order('created_at', { ascending: false });
      if (listError) throw listError;
      setPlatformOrganizations(data || []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Création de l’organisation impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveAccountAdminMode() {
    if (state.status !== 'account_owner_no_organization') return;
    setAccountOrganizationBusy(true);
    setError('');
    try {
      const { error: modeError } = await supabase.rpc('pos_set_customer_account_admin_mode', {
        p_account_id: state.accountId,
        p_admin_mode: 'single_admin',
      });
      if (modeError) throw new Error(modeError.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Modification du mode d’administration impossible.');
    } finally {
      setAccountOrganizationBusy(false);
    }
  }

  async function handleAssignAccountAdmin() {
    if (state.status !== 'account_owner_no_organization' || !accountAdminEmail.includes('@')) return;
    setAccountOrganizationBusy(true);
    setError('');
    try {
      const assignment = await supabase.rpc('pos_add_customer_account_admin_by_email', {
        p_account_id: state.accountId,
        p_admin_email: accountAdminEmail,
      });
      if (assignment.error) throw new Error(assignment.error.message);
      setAccountAdminEmail('');
      await handleLoadAccountAdmins();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Attribution de l’administrateur impossible.');
    } finally {
      setAccountOrganizationBusy(false);
    }
  }

  async function handleLoadAccountAdmins() {
    if (state.status !== 'account_owner_no_organization') return;
    setAccountAdminsBusy(true);
    setError('');
    try {
      const { data, error: listError } = await supabase.rpc('pos_list_customer_account_admins', { p_account_id: state.accountId });
      if (listError) throw new Error(listError.message);
      setAccountAdmins((data || []) as typeof accountAdmins);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Impossible de charger les administrateurs.');
    } finally {
      setAccountAdminsBusy(false);
    }
  }

  async function handleRevokeAccountAdmin(organizationId: string | null) {
    if (state.status !== 'account_owner_no_organization') return;
    const confirmed = window.confirm('Révoquer cet administrateur ? Son accès administrateur au compte ou à cette organisation sera retiré.');
    if (!confirmed) return;
    setAccountAdminsBusy(true);
    setError('');
    try {
      const { error: revokeError } = await supabase.rpc('pos_revoke_customer_account_admin', {
        p_account_id: state.accountId,
        p_organization_id: organizationId,
      });
      if (revokeError) throw new Error(revokeError.message);
      await handleLoadAccountAdmins();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Révocation impossible.');
    } finally {
      setAccountAdminsBusy(false);
    }
  }

  async function handleCreateAccountOrganization() {
    if (state.status !== 'account_admin_no_organization' && state.status !== 'account_owner_no_organization') return;
    const name = accountOrganizationName.trim();
    if (name.length < 2 || name.length > 120) {
      setError('Le nom de l’organisation doit contenir entre 2 et 120 caractères.');
      return;
    }
    setAccountOrganizationBusy(true);
    setError('');
    try {
      const { error: createError } = await supabase.rpc('pos_create_account_organization', {
        p_account_id: state.accountId,
        p_organization_name: name,
      });
      if (createError) throw new Error(createError.message);
      setAccountOrganizationName('');
      await refreshSession(state.user, true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Création de l’organisation impossible.');
    } finally {
      setAccountOrganizationBusy(false);
    }
  }

  async function handleSeedDemoData() {
    if (state.status !== 'ready') return;
    const membership = state.memberships[0];
    if (!membership || !['owner', 'admin'].includes(membership.role)) return;
    setSeedBusy(true);
    setSeedMessage('');
    setError('');
    try {
      const { data, error: seedError } = await supabase.functions.invoke('seed-demo-data', {
        body: { organizationId: membership.organizationId },
      });
      if (seedError) {
        const context = (seedError as { context?: unknown }).context;
        let payload: { error?: string } | null = null;
        if (context instanceof Response) {
          try {
            payload = await context.clone().json() as { error?: string };
          } catch {
            payload = null;
          }
        }
        if (
          context instanceof Response &&
          context.status === 409 &&
          payload?.error === 'Demo catalog is already loaded for this organization'
        ) {
          setHasOperationalStore(true);
          setSeedMessage('Les données d’exemple sont déjà présentes dans Supabase : magasin, dépôt, caisse, 3 produits, stock initial et zone de livraison.');
          return;
        }
        throw new Error(payload?.error || seedError.message);
      }
      if (!data?.ok) throw new Error(data?.error || 'Le jeu de données n’a pas été créé.');
      const count = Number(data.result?.products_created || 0);
      setHasOperationalStore(true);
      setSeedMessage(`Données d’exemple enregistrées dans Supabase : ${count} produit(s), magasin, dépôt, caisse, stock initial et zone de livraison.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Chargement des données d’exemple impossible.');
    } finally {
      setSeedBusy(false);
    }
  }

  async function refreshPlatformAccounts() {
    const { data, error: listError } = await supabase.rpc('pos_list_customer_accounts_for_founder_v2');
    if (listError) throw new Error(listError.message);
    const accounts = (data || []) as unknown as PlatformCustomerAccount[];
    setPlatformAccounts(accounts);
    setLicenseDrafts(Object.fromEntries(accounts.map((account) => [account.account_id, {
      maxStores: String(account.max_stores ?? 1),
          maxServers: String(account.max_servers ?? 1),
          maxRegisters: String(account.max_registers ?? 1),
          maxTerminals: String(account.max_terminals ?? 1),
      licenseStatus: account.license_status || 'active',
      accountStatus: account.account_status,
      startsAt: account.starts_at ? account.starts_at.slice(0, 10) : new Date().toISOString().slice(0, 10),
      expiresAt: account.expires_at ? account.expires_at.slice(0, 10) : '',
    }])));
  }

  async function refreshPlatformMembers() {
    const { data, error: listError } = await supabase.rpc('pos_list_platform_organization_members');
    if (listError) throw new Error(listError.message);
    const members = (data || []) as unknown as PlatformMember[];
    setPlatformMembers(members);
    setPlatformMemberDrafts(Object.fromEntries(members.map((member) => [member.id, {
      role: member.role, isActive: member.is_active, storeIds: member.store_ids || [],
    }])));
    return members;
  }

  async function handleSavePlatformMember(memberId: string) {
    const member = platformMembers.find((item) => item.id === memberId);
    const draft = platformMemberDrafts[memberId];
    if (!member || !draft) return;
    if (draft.isActive && ['manager','cashier','courier'].includes(draft.role) && draft.storeIds.length === 0) {
      setPlatformError('Un membre actif Manager, Caissier ou Livreur doit être affecté à au moins un magasin.');
      return;
    }
    setPlatformMemberBusy(memberId);
    setPlatformError('');
    setPlatformMemberMessage('');
    try {
      const requestedStoreIds = [...new Set(draft.storeIds)].sort();
      const { data: updateData, error: updateError } = await supabase.rpc('pos_platform_update_organization_member', {
        p_request: {
          organization_id: member.organization_id,
          member_id: member.id,
          role: draft.role,
          is_active: draft.isActive,
          store_ids: requestedStoreIds,
          expected_updated_at: member.updated_at,
        },
      });
      if (updateError) throw new Error(updateError.message);
      if (!updateData || typeof updateData !== 'object' || Array.isArray(updateData)) {
        throw new Error('Supabase a retourné une réponse invalide pour les droits du membre.');
      }
      const saved = updateData as Record<string, unknown>;
      if (saved.member_id !== member.id || saved.role !== draft.role || saved.is_active !== draft.isActive) {
        throw new Error('La réponse Supabase ne confirme pas le rôle et le statut demandés.');
      }
      const refreshedMembers = await refreshPlatformMembers();
      const persisted = refreshedMembers.find((item) => item.id === member.id);
      if (!persisted || persisted.role !== draft.role || persisted.is_active !== draft.isActive
          || JSON.stringify([...persisted.store_ids].sort()) !== JSON.stringify(requestedStoreIds)) {
        throw new Error('La relecture Supabase ne confirme pas les droits enregistrés. Aucun succès ne sera affiché.');
      }
      setPlatformMemberMessage(`Droits confirmés par relecture Supabase pour ${member.display_name || member.email} dans ${member.organization_name}.`);
    } catch (cause) {
      setPlatformError(cause instanceof Error ? cause.message : 'Modification du rôle impossible.');
    } finally {
      setPlatformMemberBusy('');
    }
  }

  async function handleUpdateCustomerAccountLicense(accountId: string) {
    const draft = licenseDrafts[accountId];
    if (!draft) return;
    const quotas = { stores: Number(draft.maxStores), servers: Number(draft.maxServers), registers: Number(draft.maxRegisters), terminals: Number(draft.maxTerminals) };
    if (Object.values(quotas).some((value) => !Number.isInteger(value) || value < 1 || value > 100000)
        || quotas.stores > 10000 || quotas.servers > 10000 || !draft.startsAt) {
      setPlatformError('Un quota de boutique, serveur, caisse ou terminal ou la date de début est invalide.');
      return;
    }
    const startsAt = new Date(`${draft.startsAt}T00:00:00.000Z`).toISOString();
    const expiresAt = draft.expiresAt ? new Date(`${draft.expiresAt}T00:00:00.000Z`).toISOString() : null;
    if (expiresAt && new Date(expiresAt).getTime() <= new Date(startsAt).getTime()) {
      setPlatformError('La date d’expiration doit être postérieure à la date de début.');
      return;
    }
    setLicenseBusy(accountId);
    setPlatformError('');
    setLicenseMessage('');
    try {
      const { error: updateError } = await supabase.rpc('pos_manage_customer_account_license_v2', {
        p_account_id: accountId,
        p_max_stores: quotas.stores,
        p_max_servers: quotas.servers,
        p_max_registers: quotas.registers,
        p_max_terminals: quotas.terminals,
        p_license_status: draft.licenseStatus,
        p_starts_at: startsAt,
        p_expires_at: expiresAt,
        p_account_status: draft.accountStatus,
      });
      if (updateError) throw new Error(updateError.message);
      await refreshPlatformAccounts();
      setLicenseMessage('Licence mise à jour : boutiques, serveurs locaux, caisses et terminaux contrôlés côté serveur.');
    } catch (cause) {
      setPlatformError(cause instanceof Error ? cause.message : 'Mise à jour de la licence impossible.');
    } finally {
      setLicenseBusy('');
    }
  }

  async function handleCreateCustomerAccount() {
    if (state.status !== 'system_owner') return;
    const name = customerAccountName.trim();
    const email = customerAccountAdminEmail.trim();
    const quota = Number(customerAccountQuota);
    if (name.length < 2 || name.length > 160 || !email.includes('@') || !Number.isInteger(quota) || quota < 1 || quota > 10000) {
      setPlatformError('Nom, e-mail du propriétaire confirmé ou quota invalide.');
      return;
    }
    setCustomerAccountBusy(true);
    setCustomerAccountMessage('');
    setPlatformError('');
    try {
      const { error: createError } = await supabase.rpc('pos_create_customer_account_by_email', {
        p_name: name,
        p_admin_email: email,
        p_max_organizations: quota,
      });
      if (createError) throw new Error(createError.message);
      setCustomerAccountMessage(`Compte acheteur créé. Propriétaire : ${email}. Une organisation unique, jusqu’à ${quota} boutique(s) selon la licence.`);
      setCustomerAccountName('');
      setCustomerAccountAdminEmail('');
      setCustomerAccountQuota('1');
      await refreshPlatformAccounts();
    } catch (cause) {
      setPlatformError(cause instanceof Error ? cause.message : 'Création du compte acheteur impossible.');
    } finally {
      setCustomerAccountBusy(false);
    }
  }

  async function handlePlatformAssignAccount() {
    const email = platformAssignEmail.trim().toLowerCase();
    if (!platformAssignOrganizationId || !email.includes('@')) {
      setPlatformError('Choisissez une organisation et saisissez l’e-mail du compte.');
      return;
    }
    if (['manager','cashier','courier'].includes(platformAssignRole) && platformAssignStores.length===0) {
      setPlatformError('Sélectionnez au moins une boutique pour ce rôle.');
      return;
    }
    setPlatformAssignBusy(true); setPlatformError(''); setPlatformMemberMessage('');
    try {
      const {data,error:assignError}=await supabase.rpc('pos_assign_organization_member_by_email',{
        p_request:{organization_id:platformAssignOrganizationId,email,role:platformAssignRole,store_ids:platformAssignStores}
      });
      if(assignError) throw new Error(assignError.message);
      const saved=data as Record<string,unknown>;
      if(saved?.ok!==true || saved.email!==email || saved.role!==platformAssignRole) {
        throw new Error('La réponse serveur ne confirme pas l’affectation demandée.');
      }
      await refreshPlatformMembers();
      setPlatformMemberMessage(`Accès attribué à ${email} et confirmé dans Supabase.`);
      setPlatformAssignEmail(''); setPlatformAssignStores([]);
    } catch(cause) {
      setPlatformError(cause instanceof Error?cause.message:'Affectation impossible.');
    } finally { setPlatformAssignBusy(false); }
  }

  async function handleAssignInitialAdmin(organizationId: string) {
    setAdminAssignmentBusy(organizationId);
    setAdminAssignmentMessage('');
    setError('');
    const { error: assignmentError } = await supabase.rpc('pos_assign_organization_admin', {
      p_organization_id: organizationId,
      p_admin_email: initialAdminEmail,
    });
    if (assignmentError) {
      setError(assignmentError.message);
    } else {
      setAdminAssignmentMessage('Administrateur initial attribué. Une notification lui a été envoyée.');
      setInitialAdminEmail('');
    }
    setAdminAssignmentBusy('');
  }

  async function refreshPlatformOrganizations() {
    const { data, error: queryError } = await supabase.from('organizations')
      .select('id, name, slug, status, created_at, deleted_at')
      .order('created_at', { ascending: false });
    if (queryError) setPlatformError(queryError.message);
    else setPlatformOrganizations(data || []);
  }

  async function handleArchiveOrganization() {
    if (!archiveTarget || archiveConfirmation.trim().toLowerCase() !== archiveTarget.slug.toLowerCase()) return;
    setOrganizationActionBusy(archiveTarget.id);
    setOrganizationActionMessage('');
    setPlatformError('');
    const { data, error: actionError } = await supabase.rpc('pos_archive_organization', {
      p_organization_id: archiveTarget.id,
      p_confirmation_slug: archiveConfirmation.trim(),
    });
    if (actionError) setPlatformError(actionError.message);
    else {
      setOrganizationActionMessage(`Organisation ${archiveTarget.name} archivée. Les données métier et financières sont conservées.`);
      setArchiveTarget(null);
      setArchiveConfirmation('');
      await refreshPlatformOrganizations();
    }
    setOrganizationActionBusy('');
  }

  async function handleRestoreOrganization() {
    if (!restoreTarget || restoreConfirmation.trim().toLowerCase() !== restoreTarget.slug.toLowerCase()) return;
    setOrganizationActionBusy(restoreTarget.id);
    setPlatformError('');
    const { error: actionError } = await supabase.rpc('pos_restore_organization', {
      p_organization_id: restoreTarget.id,
      p_confirmation_slug: restoreConfirmation.trim(),
    });
    if (actionError) setPlatformError(actionError.message);
    else {
      setOrganizationActionMessage(`Organisation ${restoreTarget.slug} restaurée avec l’état antérieur de ses memberships.`);
      setRestoreTarget(null);
      setRestoreConfirmation('');
      await refreshPlatformOrganizations();
    }
    setOrganizationActionBusy('');
  }

  async function handlePreviewOrganizationMerge() {
    if (!mergeSourceId || !mergeTargetId || mergeSourceId === mergeTargetId) return;
    setOrganizationActionBusy('merge-preview');
    setMergePreview(null);
    setPlatformError('');
    const { data, error: actionError } = await supabase.rpc('pos_preview_organization_merge', {
      p_source_organization_id: mergeSourceId,
      p_target_organization_id: mergeTargetId,
    });
    if (actionError) setPlatformError(actionError.message);
    else setMergePreview(data as typeof mergePreview);
    setOrganizationActionBusy('');
  }

  async function handleSignOut() {
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) setError(signOutError.message);
  }
  if (state.status === 'system_owner') {
    return <Panel>
      <style>{`
        @keyframes founder-enter { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes founder-pulse { 0%,100% { opacity: .55; transform: scale(.96); } 50% { opacity: 1; transform: scale(1); } }
        .founder-enter { animation: founder-enter .42s cubic-bezier(.22,1,.36,1) both; }
        .founder-step { animation: founder-enter .5s cubic-bezier(.22,1,.36,1) both; }
        .founder-step:nth-child(2) { animation-delay: 70ms; }
        .founder-step:nth-child(3) { animation-delay: 140ms; }
        .founder-step:nth-child(4) { animation-delay: 210ms; }
        .founder-node { animation: founder-pulse 3s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) { .founder-enter,.founder-step,.founder-node { animation: none !important; } }
      `}</style>
      <div className="mx-auto w-full max-w-6xl space-y-6 pb-4">
        <header className="founder-enter overflow-hidden rounded-3xl border border-[#D8D3C7] bg-[#F5F4EF] p-5 text-[#061F3A] dark:border-[#082F56] dark:bg-[#061F3A] dark:text-white sm:p-7">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-2xl">
              <div className="inline-flex items-center gap-2 rounded-full border border-emerald-700/20 bg-emerald-700/10 px-3 py-1 text-xs font-semibold text-emerald-800 dark:text-emerald-300"><span className="h-2 w-2 rounded-full bg-emerald-600" /> Accès Founder vérifié</div>
              <p className="mt-4 text-xs font-bold uppercase tracking-[.18em] text-[#B85D00] dark:text-[#F5C58D]">Administration plateforme</p>
              <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Console Founder</h1>
              <p className="mt-3 max-w-xl text-sm leading-6 text-[#5F6C64] dark:text-[#B6C1B9]">Gérez les entreprises clientes, leurs licences et leurs organisations depuis un espace transversal. Votre identité Founder est contrôlée par Supabase : elle ne dépend d’aucun membership d’organisation.</p>
            </div>
            <div className="founder-node flex h-24 w-24 shrink-0 items-center justify-center rounded-3xl border border-emerald-800/15 bg-white text-5xl shadow-sm dark:bg-[#0B2947]" aria-hidden="true">🛡️</div>
          </div>
          <div className="mt-6 grid gap-3 sm:grid-cols-3">
            <div className="rounded-2xl border border-black/5 bg-white/75 p-3 dark:border-white/10 dark:bg-white/5"><div className="text-xs text-[#68756C] dark:text-[#B6C1B9]">Comptes acheteurs</div><div className="mt-1 text-2xl font-semibold tabular-nums">{platformAccounts.length}</div></div>
            <div className="rounded-2xl border border-black/5 bg-white/75 p-3 dark:border-white/10 dark:bg-white/5"><div className="text-xs text-[#68756C] dark:text-[#B6C1B9]">Organisations</div><div className="mt-1 text-2xl font-semibold tabular-nums">{platformOrganizations.length}</div></div>
            <div className="rounded-2xl border border-black/5 bg-white/75 p-3 dark:border-white/10 dark:bg-white/5"><div className="text-xs text-[#68756C] dark:text-[#B6C1B9]">Périmètre</div><div className="mt-1 text-sm font-semibold">Plateforme entière</div><div className="text-xs text-[#68756C] dark:text-[#B6C1B9]">Sans rôle opérationnel implicite</div></div>
          </div>
        </header>
        <section className="founder-enter rounded-2xl border border-[#D8D3C7] bg-white p-4 dark:border-[#082F56] dark:bg-[#061F3A] sm:p-5" aria-labelledby="founder-flow-title">
          <div><p className="text-xs font-bold uppercase tracking-widest text-[#B85D00] dark:text-[#F5C58D]">Vue d’ensemble</p><h2 id="founder-flow-title" className="mt-1 text-lg font-semibold">Comment les accès sont organisés</h2></div>
          <div className="mt-4 grid items-center gap-2 text-center sm:grid-cols-[1fr_auto_1fr_auto_1fr]">
            <div className="rounded-xl border border-emerald-700/20 bg-emerald-50 p-3 dark:bg-emerald-950/30"><div className="text-2xl" aria-hidden="true">🛡️</div><div className="mt-1 text-sm font-semibold">Founder</div><p className="mt-1 text-xs text-slate-600 dark:text-slate-300">Contrôle global de la plateforme</p></div>
            <div className="text-xl font-semibold text-emerald-700" aria-hidden="true">→</div>
            <div className="rounded-xl border border-sky-700/20 bg-sky-50 p-3 dark:bg-sky-950/25"><div className="text-2xl" aria-hidden="true">🏢</div><div className="mt-1 text-sm font-semibold">Compte acheteur</div><p className="mt-1 text-xs text-slate-600 dark:text-slate-300">Entreprise cliente + licence</p></div>
            <div className="text-xl font-semibold text-sky-700" aria-hidden="true">→</div>
            <div className="rounded-xl border border-violet-700/20 bg-violet-50 p-3 dark:bg-violet-950/25"><div className="text-2xl" aria-hidden="true">🏬</div><div className="mt-1 text-sm font-semibold">Organisations</div><p className="mt-1 text-xs text-slate-600 dark:text-slate-300">Établissements et équipes</p></div>
          </div>
          <p className="mt-3 rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-600 dark:bg-white/5 dark:text-slate-300"><strong>À retenir :</strong> le compte acheteur porte la relation commerciale et la licence. Une organisation représente un périmètre opérationnel. Les administrateurs clients gèrent leurs organisations, mais ne deviennent jamais Founder.</p>
        </section>
        <nav aria-label="Étapes de gestion plateforme" className="grid gap-2 sm:grid-cols-4">
          {[
            { n: '01', icon: '🏢', title: 'Créer le compte', detail: 'Associer une entreprise à un compte Google existant.' },
            { n: '02', icon: '🪪', title: 'Gérer la licence', detail: 'Régler le quota, la période et le statut.' },
            { n: '03', icon: '🏬', title: 'Gérer les organisations', detail: 'Créer, attribuer un Admin, archiver ou restaurer.' },
            { n: '04', icon: '🔗', title: 'Analyser une fusion', detail: 'Contrôler les dépendances avant toute décision.' },
          ].map((step) => <div key={step.n} className="founder-step rounded-xl border border-[#D8D3C7] bg-white p-3 dark:border-[#082F56] dark:bg-[#061F3A]"><div className="flex items-center gap-2"><span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#EAF1EC] text-lg dark:bg-emerald-950/40">{step.icon}</span><span className="text-xs font-bold tracking-widest text-[#B85D00]">{step.n}</span></div><div className="mt-2 text-sm font-semibold">{step.title}</div><p className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">{step.detail}</p></div>)}
        </nav>
        <section className="founder-enter flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#D8D3C7] bg-white p-4 dark:border-[#082F56] dark:bg-[#061F3A]" aria-label="Site e-commerce public">
          <div>
            <p className="text-sm font-semibold">Site e-commerce</p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Accès au storefront public POS partagé, sans boutique externe ni configuration d’URL séparée.
            </p>
          </div>
          <a href="#/" className="inline-flex min-h-10 items-center rounded-lg bg-[#082F56] px-4 py-2 text-sm font-semibold text-white">
            Ouvrir le site e-commerce
          </a>
        </section>
        <div className="space-y-5">
          <div className="flex items-center gap-3 px-1"><span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-700 text-sm font-bold text-white">1</span><div><h2 className="text-lg font-semibold">Créer un compte acheteur</h2><p className="text-xs text-slate-500 dark:text-slate-400">Pré-requis : le futur propriétaire doit déjà s’être connecté au moins une fois avec Google et avoir confirmé son adresse.</p></div></div>
      <div className="mt-5 rounded-xl border border-[#D8D3C7] dark:border-[#082F56] p-4">
        <div className="font-medium text-sm">Créer un compte acheteur</div>
        <div className="mt-2 rounded-lg bg-sky-50 p-3 text-xs leading-5 text-sky-950 dark:bg-sky-950/30 dark:text-sky-100">
          <strong>Ce que cette action crée :</strong> un compte acheteur, une licence et le rôle <code>account_owner</code> pour cet utilisateur. Le compte possède une seule organisation ; l’Owner y crée plusieurs boutiques, caisses et équipes.
        </div>
        <p className="mt-1 text-xs text-[#5F6C64] dark:text-[#B6C1B9]">
          Le propriétaire du compte doit déjà exister dans Supabase Auth et avoir confirmé son adresse. Il reçoit account_owner, distinct du Founder et des administrateurs opérationnels.
        </p>
        <label htmlFor="customer-account-name" className="mt-3 block text-xs font-medium">Entreprise cliente</label>
        <input id="customer-account-name" value={customerAccountName} maxLength={160}
          onChange={(event) => setCustomerAccountName(event.target.value)}
          className="mt-1 min-h-10 w-full rounded-lg border border-[#D8D3C7] dark:border-[#082F56] bg-transparent px-3 text-sm"
          placeholder="Nom de l’entreprise" />
        <label htmlFor="customer-account-admin-email" className="mt-3 block text-xs font-medium">E-mail du propriétaire du compte</label>
        <input id="customer-account-admin-email" type="email" value={customerAccountAdminEmail}
          onChange={(event) => setCustomerAccountAdminEmail(event.target.value)}
          className="mt-1 min-h-10 w-full rounded-lg border border-[#D8D3C7] dark:border-[#082F56] bg-transparent px-3 text-sm"
          placeholder="proprietaire@entreprise.dz" />
        <label htmlFor="customer-account-quota" className="mt-3 block text-xs font-medium">Nombre maximal de boutiques dans la licence</label>
        <input id="customer-account-quota" type="number" min="1" max="10000" step="1" value={customerAccountQuota}
          onChange={(event) => setCustomerAccountQuota(event.target.value)}
          className="mt-1 min-h-10 w-full rounded-lg border border-[#D8D3C7] dark:border-[#082F56] bg-transparent px-3 text-sm" />
        <button type="button" onClick={() => void handleCreateCustomerAccount()}
          disabled={customerAccountBusy || customerAccountName.trim().length < 2 || !customerAccountAdminEmail.includes('@')}
          className="mt-3 min-h-10 w-full rounded-lg bg-[#082F56] px-3 text-sm font-semibold text-white disabled:opacity-50">
          {customerAccountBusy ? 'Création sécurisée…' : 'Créer le compte acheteur'}
        </button>
        {customerAccountMessage ? <p className="mt-2 text-xs text-emerald-700">{customerAccountMessage}</p> : null}
      </div>
      <div className="mt-5 rounded-xl border border-[#D8D3C7] dark:border-[#082F56] p-4">
        <div className="font-medium text-sm">Comptes acheteurs et licences ({platformAccounts.length})</div>
        <p className="mt-1 text-xs leading-5 text-[#5F6C64] dark:text-[#B6C1B9]">Chaque compte possède une organisation unique. La licence limite le nombre de boutiques, serveurs locaux, caisses et terminaux.</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          <div className="rounded-lg bg-slate-50 p-2.5 text-xs dark:bg-white/5"><strong>Quota</strong><p className="mt-1 text-slate-600 dark:text-slate-300">Boutiques, serveurs, caisses et terminaux autorisés.</p></div>
          <div className="rounded-lg bg-slate-50 p-2.5 text-xs dark:bg-white/5"><strong>Statut du compte</strong><p className="mt-1 text-slate-600 dark:text-slate-300">Active, suspendue ou annulée : état commercial du compte.</p></div>
          <div className="rounded-lg bg-slate-50 p-2.5 text-xs dark:bg-white/5"><strong>Statut de licence</strong><p className="mt-1 text-slate-600 dark:text-slate-300">Active, suspendue ou expirée : droit d’utilisation selon la période.</p></div>
        </div>
        {platformAccounts.length === 0 ? <p className="mt-2 text-xs">Aucun compte acheteur enregistré.</p> : null}
        <ul className="mt-3 space-y-3 max-h-[32rem] overflow-auto">
          {platformAccounts.map((account) => {
            const draft = licenseDrafts[account.account_id];
            if (!draft) return null;
            return (
              <li key={account.account_id} className="rounded-lg bg-black/5 dark:bg-white/5 p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium text-sm">{account.account_name}</div>
                    <div className="break-all text-[10px] text-[#5F6C64] dark:text-[#B6C1B9]">{account.account_id}</div>
                    <div className="mt-1 text-xs">{account.store_count} boutique(s) · {account.admin_count} administrateur(s)</div>
                  </div>
                  <span className="text-[10px] font-semibold uppercase">{account.account_status} · {account.license_status || 'sans licence'}</span>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <label className="text-[11px]">Boutiques
                    <input type="number" min="1" max="10000" step="1" value={draft.maxStores}
                      onChange={(event) => setLicenseDrafts((current) => ({ ...current, [account.account_id]: { ...draft, maxStores: event.target.value } }))}
                      className="mt-1 min-h-9 w-full rounded-lg border bg-transparent px-2 text-xs" />
                  </label>
                  <label className="text-[11px]">Serveurs locaux
                     <input type="number" min="1" max="10000" step="1" value={draft.maxServers}
                       onChange={(event) => setLicenseDrafts((current) => ({ ...current, [account.account_id]: { ...draft, maxServers: event.target.value } }))}
                       className="mt-1 min-h-9 w-full rounded-lg border bg-transparent px-2 text-xs" />
                   </label>
                   <label className="text-[11px]">Caisses POS
                     <input type="number" min="1" max="100000" step="1" value={draft.maxRegisters}
                       onChange={(event) => setLicenseDrafts((current) => ({ ...current, [account.account_id]: { ...draft, maxRegisters: event.target.value } }))}
                       className="mt-1 min-h-9 w-full rounded-lg border bg-transparent px-2 text-xs" />
                   </label>
                   <label className="text-[11px]">Terminaux
                     <input type="number" min="1" max="100000" step="1" value={draft.maxTerminals}
                       onChange={(event) => setLicenseDrafts((current) => ({ ...current, [account.account_id]: { ...draft, maxTerminals: event.target.value } }))}
                       className="mt-1 min-h-9 w-full rounded-lg border bg-transparent px-2 text-xs" />
                   </label>
                   <label className="text-[11px]">État du compte
                    <select value={draft.accountStatus}
                      onChange={(event) => setLicenseDrafts((current) => ({ ...current, [account.account_id]: { ...draft, accountStatus: event.target.value as CustomerAccountLicenseDraft['accountStatus'] } }))}
                      className="mt-1 min-h-9 w-full rounded-lg border bg-transparent px-2 text-xs">
                      <option value="active">Actif</option>
                      <option value="suspended">Suspendu</option>
                      <option value="cancelled">Annulé</option>
                    </select>
                  </label>
                  <label className="text-[11px]">État de la licence
                    <select value={draft.licenseStatus}
                      onChange={(event) => setLicenseDrafts((current) => ({ ...current, [account.account_id]: { ...draft, licenseStatus: event.target.value as CustomerAccountLicenseDraft['licenseStatus'] } }))}
                      className="mt-1 min-h-9 w-full rounded-lg border bg-transparent px-2 text-xs">
                      <option value="active">Active</option>
                      <option value="suspended">Suspendue</option>
                      <option value="expired">Expirée</option>
                    </select>
                  </label>
                  <label className="text-[11px]">Début
                    <input type="date" value={draft.startsAt}
                      onChange={(event) => setLicenseDrafts((current) => ({ ...current, [account.account_id]: { ...draft, startsAt: event.target.value } }))}
                      className="mt-1 min-h-9 w-full rounded-lg border bg-transparent px-2 text-xs" />
                  </label>
                  <label className="text-[11px] col-span-2">Expiration (vide = sans échéance)
                    <input type="date" value={draft.expiresAt}
                      onChange={(event) => setLicenseDrafts((current) => ({ ...current, [account.account_id]: { ...draft, expiresAt: event.target.value } }))}
                      className="mt-1 min-h-9 w-full rounded-lg border bg-transparent px-2 text-xs" />
                  </label>
                </div>
                <button type="button" onClick={() => void handleUpdateCustomerAccountLicense(account.account_id)}
                  disabled={licenseBusy === account.account_id}
                  className="mt-3 min-h-9 w-full rounded-lg border px-3 text-xs font-semibold disabled:opacity-50">
                  {licenseBusy === account.account_id ? 'Enregistrement…' : 'Enregistrer / renouveler la licence'}
                </button>
              </li>
            );
          })}
        </ul>
        {licenseMessage ? <p role="status" className="mt-2 text-xs text-emerald-700">{licenseMessage}</p> : null}
      </div>
      <div className="mt-5 rounded-xl border border-[#D8D3C7] dark:border-[#082F56] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-medium text-sm">Rôles des membres · toutes les organisations ({platformMembers.length})</div>
          <button type="button" onClick={() => void refreshPlatformMembers().catch((cause) => setPlatformError(cause instanceof Error ? cause.message : 'Actualisation impossible.'))}
            disabled={Boolean(platformMemberBusy)} className="min-h-9 rounded-lg border px-3 text-xs font-semibold disabled:opacity-50">
            Actualiser les membres
          </button>
        </div>
        <p className="mt-1 text-xs leading-5 text-[#5F6C64] dark:text-[#B6C1B9]">Administration générale : modifiez le rôle, l’état et les magasins autorisés. Chaque modification est vérifiée par Supabase et inscrite dans le journal d’audit. Le Owner du compte est protégé ; les membres restent limités à leurs boutiques.</p>
        {platformMembers.length === 0 && !platformLoading ? <p className="mt-3 text-xs">Aucun membre organisationnel trouvé.</p> : null}
        <ul className="mt-3 max-h-[36rem] space-y-3 overflow-auto">
          {platformMembers.map((member) => {
            const draft = platformMemberDrafts[member.id];
            if (!draft) return null;
            return (
              <li key={member.id} className="rounded-lg bg-black/5 p-3 dark:bg-white/5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold">{member.display_name || member.email || member.firebase_uid}</div>
                    <div className="break-all text-[11px] text-[#5F6C64] dark:text-[#B6C1B9]">{member.email} · {member.organization_name}</div>
                  </div>
                  <span className="text-[10px] font-semibold uppercase">{member.status}</span>
                </div>
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  <label className="text-[11px]">Rôle
                    <select value={draft.role}
                      onChange={(event) => setPlatformMemberDrafts((current) => ({ ...current, [member.id]: { ...draft, role: event.target.value as PlatformMember['role'] } }))}
                      className="mt-1 min-h-10 w-full rounded-lg border bg-transparent px-2 text-xs">
                      <option value="owner">Owner</option>
                      <option value="admin">Admin</option>
                      <option value="manager">Manager</option>
                      <option value="cashier">Caissier</option>
                      <option value="courier">Livreur</option>
                    </select>
                  </label>
                  <label className="flex items-center gap-2 self-end rounded-lg border px-3 py-2 text-xs">
                    <input type="checkbox" checked={draft.isActive}
                      onChange={(event) => setPlatformMemberDrafts((current) => ({ ...current, [member.id]: { ...draft, isActive: event.target.checked } }))} />
                    Membre actif
                  </label>
                  <label className="text-[11px] sm:col-span-2">Magasins autorisés (Ctrl/Cmd pour plusieurs)
                    <select multiple value={draft.storeIds}
                      onChange={(event) => setPlatformMemberDrafts((current) => ({ ...current, [member.id]: { ...draft, storeIds: Array.from(event.target.selectedOptions, (option) => option.value) } }))}
                      className="mt-1 min-h-20 w-full rounded-lg border bg-transparent p-2 text-xs">
                      {member.stores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
                    </select>
                  </label>
                </div>
                <button type="button" onClick={() => void handleSavePlatformMember(member.id)}
                  disabled={platformMemberBusy === member.id}
                  className="mt-3 min-h-9 w-full rounded-lg bg-[#082F56] px-3 text-xs font-semibold text-white disabled:opacity-50">
                  {platformMemberBusy === member.id ? 'Enregistrement Supabase…' : 'Enregistrer les droits'}
                </button>
              </li>
            );
          })}
        </ul>
        {platformMemberMessage ? <p role="status" className="mt-2 text-xs text-emerald-700">{platformMemberMessage}</p> : null}
      </div>
      <div className="mt-5 rounded-xl border border-[#D8D3C7] dark:border-[#082F56] p-4">
        <div className="font-medium text-sm">Organisations ({platformOrganizations.length})</div>
        <p className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">Une organisation est un établissement ou un périmètre opérationnel. L’attribution d’un Admin initial exige un compte Supabase existant et confirmé. L’archivage suspend les accès sans supprimer l’historique ; la restauration réactive l’organisation selon les memberships conservés.</p>
        {platformLoading ? <p className="mt-2 text-sm">Chargement…</p> : null}
        {platformError ? <p role="alert" className="mt-2 text-sm text-red-600">{platformError}</p> : null}
        <div className="mt-4 rounded-xl border border-[#D8D3C7] dark:border-[#082F56] p-3">
          <h3 className="text-sm font-semibold">Attribuer une organisation ou une boutique à un compte</h3>
          <p className="mt-1 text-xs text-[#5F6C64] dark:text-[#B6C1B9]">Affectation directe d’un compte Supabase existant et confirmé. Les droits sont limités au rôle et aux boutiques sélectionnés.</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <label className="text-xs">Organisation
              <select value={platformAssignOrganizationId} onChange={event=>setPlatformAssignOrganizationId(event.target.value)}
                className="mt-1 min-h-11 w-full rounded-lg border bg-transparent px-2 text-sm">
                <option value="">Choisir une organisation</option>
                {platformOrganizations.filter(org=>!org.deleted_at && org.status==='active').map(org=><option key={org.id} value={org.id}>{org.name}</option>)}
              </select>
            </label>
            <label className="text-xs">Compte utilisateur (e-mail)
              <input type="email" value={platformAssignEmail} onChange={event=>setPlatformAssignEmail(event.target.value)}
                placeholder="utilisateur@exemple.com" className="mt-1 min-h-11 w-full rounded-lg border bg-transparent px-2 text-sm"/>
            </label>
            <label className="text-xs">Rôle
              <select value={platformAssignRole} onChange={event=>setPlatformAssignRole(event.target.value as typeof platformAssignRole)}
                className="mt-1 min-h-11 w-full rounded-lg border bg-transparent px-2 text-sm">
                <option value="admin">Admin</option><option value="manager">Gestionnaire</option>
                <option value="cashier">Caissier</option><option value="courier">Livreur</option>
              </select>
            </label>
            <label className="text-xs">Boutiques autorisées
              <select multiple value={platformAssignStores} onChange={event=>setPlatformAssignStores(Array.from(event.target.selectedOptions,o=>o.value))}
                className="mt-1 min-h-20 w-full rounded-lg border bg-transparent p-2 text-xs">
                {platformAssignAvailableStores.map(store=><option key={store.id} value={store.id}>{store.name}</option>)}
              </select>
            </label>
          </div>
          <button type="button" onClick={()=>void handlePlatformAssignAccount()}
            disabled={platformAssignBusy || !platformAssignOrganizationId || !platformAssignEmail.trim()}
            className="mt-3 min-h-11 w-full rounded-lg bg-[#082F56] px-4 text-sm font-semibold text-white disabled:opacity-50">
            {platformAssignBusy?'Attribution en cours…':'Attribuer l’accès'}
          </button>
        </div>
        <div className="mt-3">
          <label htmlFor="initial-admin-email" className="text-xs font-medium">Compte existant confirmé à désigner Admin initial</label>
          <input id="initial-admin-email" type="email" value={initialAdminEmail}
            onChange={(event) => setInitialAdminEmail(event.target.value)}
            className="mt-1 min-h-[44px] w-full rounded-lg border border-[#D8D3C7] dark:border-[#082F56] p-2.5 bg-transparent text-sm"
            placeholder="admin@exemple.com" />
          <p className="mt-1 text-[11px] text-[#5F6C64] dark:text-[#B6C1B9]">
            Le compte doit déjà exister dans Supabase et avoir confirmé son adresse. Le rôle Owner du compte reste distinct du Founder.
          </p>
        </div>
        <ul className="mt-3 space-y-2 max-h-80 overflow-auto">
          {platformOrganizations.map((organization) => (
            <li key={organization.id} className="rounded-lg bg-black/5 dark:bg-white/5 p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-medium text-sm">{organization.name}</div>
                  <div className="break-all text-xs text-[#5F6C64] dark:text-[#B6C1B9]">{organization.slug} · {organization.status}</div>
                </div>
                <span className={organization.deleted_at ? 'rounded-full bg-slate-200 px-2 py-1 text-[10px] font-semibold text-slate-700' : 'rounded-full bg-emerald-100 px-2 py-1 text-[10px] font-semibold text-emerald-800'}>
                  {organization.deleted_at ? 'Archivée' : 'Active'}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" onClick={() => void handleAssignInitialAdmin(organization.id)}
                  disabled={Boolean(organization.deleted_at) || !initialAdminEmail.trim() || adminAssignmentBusy === organization.id}
                  className="min-h-9 rounded-lg border px-3 py-1.5 text-xs disabled:opacity-40">
                  {adminAssignmentBusy === organization.id ? 'Attribution…' : 'Attribuer Admin initial'}
                </button>
                {organization.deleted_at ? (
                  <button type="button" onClick={() => { setRestoreTarget({ id: organization.id, name: organization.name, slug: organization.slug }); setRestoreConfirmation(''); }}
                    disabled={organizationActionBusy === organization.id}
                    className="min-h-9 rounded-lg border border-emerald-300 px-3 py-1.5 text-xs text-emerald-800 disabled:opacity-50">
                    {organizationActionBusy === organization.id ? 'Restauration…' : 'Restaurer'}
                  </button>
                ) : (
                  <button type="button" onClick={() => { setArchiveTarget({ id: organization.id, name: organization.name, slug: organization.slug }); setArchiveConfirmation(''); }}
                    className="min-h-9 rounded-lg border border-red-300 px-3 py-1.5 text-xs text-red-700">
                    Archiver
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
        {adminAssignmentMessage ? <p role="status" className="mt-2 text-xs text-emerald-700">{adminAssignmentMessage}</p> : null}
        {organizationActionMessage ? <p role="status" className="mt-2 rounded-lg bg-emerald-50 p-3 text-xs text-emerald-800">{organizationActionMessage}</p> : null}
        <div className="mt-4 border-t pt-4">
          <h3 className="text-sm font-semibold">Prévisualiser une fusion</h3>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <div className="rounded-lg bg-slate-50 p-2.5 text-xs dark:bg-white/5"><strong>Source</strong><p className="mt-1 text-slate-600 dark:text-slate-300">Organisation dont les dépendances seront inventoriées. Aucune donnée n’est déplacée pendant l’analyse.</p></div>
            <div className="rounded-lg bg-slate-50 p-2.5 text-xs dark:bg-white/5"><strong>Cible</strong><p className="mt-1 text-slate-600 dark:text-slate-300">Organisation qui recevrait les relations après une future procédure de fusion validée.</p></div>
          </div>
          <p className="mt-1 text-xs text-[#5F6C64] dark:text-[#B6C1B9]">
            Analyse en lecture seule des données de l’organisation source. La fusion effective reste verrouillée jusqu’à validation des mappings de toutes les relations et écritures financières.
          </p>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <select aria-label="Organisation source" value={mergeSourceId} onChange={(event) => { setMergeSourceId(event.target.value); setMergePreview(null); }}
              className="min-h-10 min-w-0 rounded-lg border bg-transparent px-2 text-xs">
              <option value="">Organisation source</option>
              {platformOrganizations.filter((org) => !org.deleted_at).map((org) => <option key={org.id} value={org.id}>{org.name}</option>)}
            </select>
            <select aria-label="Organisation cible" value={mergeTargetId} onChange={(event) => { setMergeTargetId(event.target.value); setMergePreview(null); }}
              className="min-h-10 min-w-0 rounded-lg border bg-transparent px-2 text-xs">
              <option value="">Organisation cible</option>
              {platformOrganizations.filter((org) => !org.deleted_at).map((org) => <option key={org.id} value={org.id}>{org.name}</option>)}
            </select>
          </div>
          <button type="button" onClick={() => void handlePreviewOrganizationMerge()}
            disabled={!mergeSourceId || !mergeTargetId || mergeSourceId === mergeTargetId || organizationActionBusy === 'merge-preview'}
            className="mt-2 min-h-10 w-full rounded-lg border px-3 py-2 text-xs font-semibold disabled:opacity-40">
            {organizationActionBusy === 'merge-preview' ? 'Analyse…' : 'Analyser les dépendances'}
          </button>
          {mergePreview ? (
            <div role="status" className="mt-3 rounded-lg border p-3 text-xs">
              <div className="font-semibold">{mergePreview.can_merge ? 'Fusion possible' : 'Fusion bloquée — sécurité des données'}</div>
              <p className="mt-1">Lignes source détectées : {mergePreview.source_rows ?? '—'}</p>
              <ul className="mt-2 max-h-32 space-y-1 overflow-auto">
                {(mergePreview.impact || []).map((item) => <li key={item.table} className="flex justify-between gap-3"><span>{item.table}</span><strong>{item.rows}</strong></li>)}
              </ul>
              {mergePreview.reason ? <p className="mt-2 text-[#5F6C64] dark:text-[#B6C1B9]">{mergePreview.reason}</p> : null}
            </div>
          ) : null}
        </div>
      </div>
      <div className="mt-4 rounded-xl border border-[#D8D3C7] dark:border-[#082F56] p-4">
        <div className="font-medium text-sm">Créer une organisation</div>
        <p className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">Cette action crée un périmètre organisationnel sans fabriquer de membership Owner. Après création, utilisez « Attribuer Admin initial » pour associer un utilisateur existant et confirmé. Le rôle Founder reste réservé au registre système.</p>
        <input value={organizationName} onChange={(event) => setOrganizationName(event.target.value)}
          maxLength={120} className="mt-3 min-h-[44px] w-full rounded-lg border border-[#D8D3C7] dark:border-[#082F56] p-3 bg-transparent" placeholder="Nom de l’organisation" />
        <button onClick={() => void handleCreateOrganization()} disabled={busy}
          className="mt-3 min-h-[44px] w-full rounded-lg bg-[#082F56] text-white p-3 font-medium disabled:opacity-50">
          {busy ? 'Création…' : 'Créer sans membership Owner'}
        </button>
      </div>
      {error ? <p role="alert" className="mt-3 text-sm text-red-600">{error}</p> : null}
      {restoreTarget ? (
        <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" role="presentation">
          <section role="dialog" aria-modal="true" aria-labelledby="restore-organization-title"
            className="w-full max-w-lg rounded-t-2xl border bg-white p-5 shadow-2xl dark:border-[#082F56] dark:bg-[#061F3A] sm:rounded-2xl">
            <h2 id="restore-organization-title" className="text-lg font-semibold">Restaurer l’organisation</h2>
            <p className="mt-2 text-sm text-[#5F6C64] dark:text-[#B6C1B9]">
              L’organisation sera réactivée et les memberships retrouveront les statuts et rôles enregistrés avant l’archivage.
            </p>
            <label htmlFor="restore-confirmation" className="mt-4 block text-xs font-medium">Saisir exactement le slug : {restoreTarget.slug}</label>
            <input id="restore-confirmation" value={restoreConfirmation} onChange={(event) => setRestoreConfirmation(event.target.value)}
              autoComplete="off" className="mt-1 min-h-11 w-full rounded-lg border bg-transparent px-3 text-sm" />
            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => setRestoreTarget(null)} className="min-h-11 rounded-lg border px-4 text-sm">Annuler</button>
              <button type="button" onClick={() => void handleRestoreOrganization()}
                disabled={restoreConfirmation.trim().toLowerCase() !== restoreTarget.slug.toLowerCase() || organizationActionBusy === restoreTarget.id}
                className="min-h-11 rounded-lg bg-emerald-700 px-4 text-sm font-semibold text-white disabled:opacity-40">
                {organizationActionBusy === restoreTarget.id ? 'Restauration…' : 'Confirmer la restauration'}
              </button>
            </div>
          </section>
        </div>
      ) : null}
      {archiveTarget ? (
        <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" role="presentation">
          <section role="dialog" aria-modal="true" aria-labelledby="archive-organization-title"
            className="w-full max-w-lg rounded-t-2xl border bg-white p-5 shadow-2xl dark:border-[#082F56] dark:bg-[#061F3A] sm:rounded-2xl">
            <h2 id="archive-organization-title" className="text-lg font-semibold">Archiver l’organisation</h2>
            <p className="mt-2 text-sm text-[#5F6C64] dark:text-[#B6C1B9]">
              L’organisation sera retirée du site public et ses memberships suspendus. Les produits, commandes, ventes, stocks et journaux seront conservés. Cette opération est réversible par restauration.
            </p>
            <label htmlFor="archive-confirmation" className="mt-4 block text-xs font-medium">Saisir exactement le slug : {archiveTarget.slug}</label>
            <input id="archive-confirmation" value={archiveConfirmation} onChange={(event) => setArchiveConfirmation(event.target.value)}
              autoComplete="off" className="mt-1 min-h-11 w-full rounded-lg border bg-transparent px-3 text-sm" />
            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => setArchiveTarget(null)} className="min-h-11 rounded-lg border px-4 text-sm">Annuler</button>
              <button type="button" onClick={() => void handleArchiveOrganization()}
                disabled={archiveConfirmation.trim().toLowerCase() !== archiveTarget.slug.toLowerCase() || organizationActionBusy === archiveTarget.id}
                className="min-h-11 rounded-lg bg-red-700 px-4 text-sm font-semibold text-white disabled:opacity-40">
                {organizationActionBusy === archiveTarget.id ? 'Archivage…' : 'Confirmer l’archivage'}
              </button>
            </div>
          </section>
        </div>
      ) : null}
      <button onClick={() => void handleSignOut()} className="mt-5 min-h-[48px] w-full rounded-xl border border-[#D8D3C7] bg-white p-3 font-semibold transition hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 dark:border-[#082F56] dark:bg-[#061F3A] dark:hover:bg-white/5">Se déconnecter</button>
        </div>
      </div>
    </Panel>;
  }

  if (state.status === 'account_admin_no_organization' || state.status === 'account_owner_no_organization') {
    const isAccountOwner = state.status === 'account_owner_no_organization';
    return <Panel>
      <p className="text-xs font-semibold tracking-widest text-[#082F56] uppercase">Compte acheteur · {isAccountOwner ? 'Propriétaire du compte' : 'Administrateur'}</p>
      <h1 className="text-2xl font-semibold mt-2 text-[#061F3A] dark:text-white">Gérer le compte et son organisation unique</h1>
      <p className="mt-3 text-sm text-[#5F6C64] dark:text-[#B6C1B9]">
        {isAccountOwner ? 'Votre rôle account_owner est confirmé par PostgreSQL. Vous gérez le compte commercial, sans privilèges Founder.' : 'Votre rôle account_admin est confirmé par PostgreSQL. La création vérifie la licence et son quota côté serveur.'}
      </p>
      {isAccountOwner ? <div className="mt-4 rounded-xl border border-[#D8D3C7] dark:border-[#082F56] p-3">
        <label htmlFor="account-admin-mode" className="block text-xs font-medium">Mode d’administration</label>
        <select id="account-admin-mode" value={accountAdminMode} onChange={(event) => setAccountAdminMode(event.target.value as 'single_admin' | 'per_organization')}
          className="mt-1 min-h-10 w-full rounded-lg border bg-transparent px-3 text-sm">
          <option value="single_admin">Un administrateur pour tout le compte</option>
          <option value="per_organization">Un administrateur distinct par organisation</option>
        </select>
        <button type="button" onClick={() => void handleSaveAccountAdminMode()} disabled={accountOrganizationBusy}
          className="mt-2 min-h-10 w-full rounded-lg border px-3 text-sm font-semibold disabled:opacity-50">Enregistrer le mode</button>
        <div className="mt-3 border-t border-[#D8D3C7] pt-3">
          <label className="block text-xs font-medium">E-mail de l’administrateur</label>
          {accountAdminMode === 'per_organization' ? <select value={accountAdminOrganizationId} onChange={(event) => setAccountAdminOrganizationId(event.target.value)}
            className="mt-1 min-h-10 w-full rounded-lg border bg-transparent px-3 text-sm"><option value="">Choisir une organisation</option>
              {accountOrganizations.map((org) => <option key={org.id} value={org.id}>{org.name}</option>)}</select> : null}
          <input type="email" value={accountAdminEmail} onChange={(event) => setAccountAdminEmail(event.target.value)}
            placeholder="admin@entreprise.dz" className="mt-1 min-h-10 w-full rounded-lg border bg-transparent px-3 text-sm" />
          <button type="button" onClick={() => void handleAssignAccountAdmin()}
            disabled={accountOrganizationBusy || !accountAdminEmail.includes('@')}
            className="mt-2 min-h-10 w-full rounded-lg bg-[#082F56] px-3 text-sm font-semibold text-white disabled:opacity-50">Attribuer l’administrateur</button>
        </div>
        <div className="mt-4 border-t border-[#D8D3C7] dark:border-[#082F56] pt-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold">Administrateurs attribués</p>
            <button type="button" onClick={() => void handleLoadAccountAdmins()} disabled={accountAdminsBusy}
              className="min-h-9 rounded-lg border px-3 text-xs font-semibold disabled:opacity-50">
              {accountAdminsBusy ? 'Chargement…' : 'Actualiser'}
            </button>
          </div>
          {accountAdmins.length ? <ul className="mt-2 space-y-2">
            {accountAdmins.map((admin) => <li key={admin.user_id + (admin.organization_id || 'account')} className="rounded-lg border border-[#D8D3C7] dark:border-[#082F56] p-3 text-xs">
              <div className="font-semibold">{admin.display_name || admin.email}</div>
              <div className="text-[#5F6C64] dark:text-[#B6C1B9]">{admin.email} · {admin.organization_name || 'Tout le compte'} · {admin.status}</div>
              {admin.status === 'active' ? <button type="button" onClick={() => void handleRevokeAccountAdmin(admin.organization_id)}
                disabled={accountAdminsBusy} className="mt-2 min-h-8 rounded-lg border border-red-300 px-3 text-red-700 disabled:opacity-50">Révoquer</button> : null}
            </li>)}
          </ul> : <p className="mt-2 text-xs text-[#5F6C64] dark:text-[#B6C1B9]">Aucun administrateur chargé. Appuyez sur Actualiser.</p>}
        </div>
      </div> : null}
      {accountOrganizations.length ? <div className="mt-4 rounded-lg border border-[#D8D3C7] dark:border-[#082F56] p-3">
        <p className="text-xs font-semibold">Organisation unique du compte</p>
        <ul className="mt-2 space-y-1 text-sm">{accountOrganizations.map((org) => <li key={org.id}>{org.name}</li>)}</ul>
      </div> : null}
      <label htmlFor="account-organization-name" className="mt-5 block text-xs font-medium">Nom de l’organisation</label>
      <input id="account-organization-name" value={accountOrganizationName}
        onChange={(event) => setAccountOrganizationName(event.target.value)}
        maxLength={120} className="mt-1 min-h-11 w-full rounded-lg border border-[#D8D3C7] dark:border-[#082F56] bg-transparent px-3 text-sm"
        placeholder="Nom du magasin ou établissement" />
      {error ? <p role="alert" className="mt-3 text-sm text-red-600">{error}</p> : null}
      <button type="button" onClick={() => void handleCreateAccountOrganization()}
        disabled={accountOrganizationBusy || accountOrganizationName.trim().length < 2}
        className="mt-4 min-h-11 w-full rounded-lg bg-[#082F56] px-4 text-sm font-semibold text-white disabled:opacity-50">
        {accountOrganizationBusy ? 'Création transactionnelle…' : 'Créer l’organisation'}
      </button>
      <button onClick={() => void handleSignOut()} className="mt-3 min-h-11 w-full rounded-lg border border-[#D8D3C7] dark:border-[#082F56] p-3">Se déconnecter</button>
    </Panel>;
  }

  if (state.status === 'ready') {
    const membership = state.memberships.find((item) => item.organizationId === selectedOrganizationId) || state.memberships[0];
    const context: OrganizationContextValue = {
      user: state.user,
      organizationId: membership.organizationId,
      membership,
      memberships: state.memberships,
      setOrganizationId: setSelectedOrganizationId,
      localSessionToken: null,
    };
    return <OrganizationContext.Provider value={context}>
      <div className="mx-auto w-full max-w-6xl px-4 pt-3">
        <section className={`rounded-xl border p-3 text-sm ${membership.storeNames.length ? 'border-[#D8D3C7] bg-white text-[#1D2420] dark:border-[#082F56] dark:bg-[#061F3A] dark:text-[#EEF1EE]' : 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100'}`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider opacity-70">Organisation active</p>
              <p className="mt-1 truncate text-base font-semibold">{membership.organizationName}</p>
              <p className="mt-2 text-[11px] font-semibold uppercase tracking-wider opacity-70">Boutique(s) autorisée(s)</p>
              {membership.storeNames.length ? (
                <ul className="mt-1 flex flex-wrap gap-2">{membership.storeNames.map((name) => <li key={name} className="rounded-full border border-current/20 px-2.5 py-1 text-xs">{name}</li>)}</ul>
              ) : <p className="mt-1 text-xs">Aucune boutique active ou autorisée pour ce compte.</p>}
            </div>
            <span className="shrink-0 rounded-full border border-current/20 px-2.5 py-1 text-xs font-semibold capitalize">{membership.role}</span>
          </div>
          {!membership.storeNames.length ? (
            <p className="mt-3 text-xs leading-5">Les espaces et boutons correspondant à votre rôle sont disponibles. Les opérations de caisse resteront indisponibles jusqu’à ce qu’une boutique active et autorisée soit configurée. Vous pouvez demander un autre rôle depuis « Mon compte ».</p>
          ) : null}
            {!membership.storeNames.length && ['owner', 'admin'].includes(membership.role) ? (
              <div className="mt-3">
                <p className="text-xs">Initialiser rapidement une boutique de test (facultatif).</p>
                <button disabled={seedBusy} onClick={() => void handleSeedDemoData()} className="mt-2 min-h-10 rounded-lg border border-amber-700/40 px-3 py-2 text-xs font-semibold disabled:opacity-50">
                  {seedBusy ? 'Initialisation…' : 'Créer les données d’exemple'}
                </button>
                {seedMessage ? <p role="status" className="mt-2 text-xs">{seedMessage}</p> : null}
              </div>
            ) : null}
        </section>
      </div>
      {children}
    </OrganizationContext.Provider>;
  }

  if (state.status === 'loading' || state.status === 'checking_session') {
    return <Panel><p className="text-sm text-[#5F6C64] dark:text-[#B6C1B9]">Vérification sécurisée de la session…</p></Panel>;
  }

  if (state.status === 'configuration_error') {
    return <>
      <Panel>
        <p className="text-xs font-semibold tracking-widest text-[#082F56] uppercase">Installation client</p>
        <h1 className="text-xl font-semibold mt-2 mb-3">Connecter le projet Supabase</h1>
        <p className="text-sm text-[#5F6C64] dark:text-[#B6C1B9]">
          Chaque commerce utilise son propre projet Supabase. Renseignez l’URL du projet et sa clé publique. Cette configuration est enregistrée sur cet appareil ; aucune clé secrète serveur n’est acceptée.
        </p>
        <form className="mt-5 space-y-3" onSubmit={(event) => {
          event.preventDefault();
          setSupabaseConfigError('');
          try {
            saveSupabaseRuntimeConfig(supabaseUrlDraft, supabaseKeyDraft);
            window.location.reload();
          } catch (cause) {
            setSupabaseConfigError(cause instanceof Error ? cause.message : 'Configuration Supabase invalide.');
          }
        }}>
          <div>
            <label htmlFor="supabase-project-url" className="block text-xs font-medium mb-1">URL du projet</label>
            <input id="supabase-project-url" type="url" required value={supabaseUrlDraft}
              onChange={(event) => setSupabaseUrlDraft(event.target.value)}
              placeholder="https://xxxx.supabase.co"
              className="w-full min-h-[44px] rounded-lg border border-[#D8D3C7] dark:border-[#082F56] bg-transparent px-3 text-sm" />
          </div>
          <div>
            <label htmlFor="supabase-publishable-key" className="block text-xs font-medium mb-1">Clé publique (publishable / anon)</label>
            <input id="supabase-publishable-key" type="password" required value={supabaseKeyDraft}
              onChange={(event) => setSupabaseKeyDraft(event.target.value)}
              autoComplete="off" placeholder="sb_publishable_…"
              className="w-full min-h-[44px] rounded-lg border border-[#D8D3C7] dark:border-[#082F56] bg-transparent px-3 text-sm" />
          </div>
          {supabaseConfigError ? <p role="alert" className="text-sm text-red-600">{supabaseConfigError}</p> : null}
          <button type="submit" className="min-h-[44px] w-full rounded-lg bg-[#FF8500] px-4 py-2.5 text-sm font-semibold text-[#061F3A] hover:bg-[#E97800]">
            Enregistrer et connecter ce commerce
          </button>
        </form>
        <p className="mt-3 text-[11px] text-[#5F6C64] dark:text-[#B6C1B9]">
          Le schéma et les migrations requis doivent être installés dans le projet avant la première connexion.
        </p>
        <button type="button" onClick={() => setTutorialOpen(true)}
          className="mt-4 min-h-[44px] inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#D8D3C7] dark:border-[#082F56] p-2.5 text-xs font-semibold text-[#082F56] dark:text-[#FFD29A] hover:bg-[#F3EFE5] dark:hover:bg-[#0B2947]">
          <BookOpen className="h-3.5 w-3.5" /><span>Guide nouvel utilisateur</span>
        </button>
      </Panel>
      <OnboardingTutorialModal open={tutorialOpen} onClose={() => setTutorialOpen(false)} initialTrack="team" />
    </>;
  }

  const configuredStorefront = (import.meta.env.VITE_STOREFRONT_URL as string | undefined)?.trim();
  let storefrontReturnUrl = 'https://forslog.github.io/POS/#/';
  try {
    if (configuredStorefront) {
      const parsedStorefrontUrl = new URL(configuredStorefront);
      if (parsedStorefrontUrl.protocol === 'https:') storefrontReturnUrl = parsedStorefrontUrl.toString();
    }
  } catch {
    // Keep the public GitHub Pages storefront as a safe fallback.
  }

  return <>
  <Panel>
    <div className="mb-6">
      <p className="text-xs font-semibold tracking-widest text-[#082F56] uppercase">POS · Compte sécurisé</p>
      <h1 className="text-2xl font-semibold mt-2 text-[#061F3A] dark:text-white">
        {state.status === 'no_membership' ? 'Accès en attente' : 'Connexion'}
      </h1>
      <p className="mt-2 break-words text-sm text-[#5F6C64] dark:text-[#B6C1B9]">
        {state.status === 'no_membership'
          ? `Compte connecté : ${state.user.email || state.user.id}. Aucun membership actif n’est associé à ce compte. Demandez à l’administrateur de votre organisation de vous inviter ou d’approuver votre accès.`
          : new URLSearchParams(window.location.search).has('invite')
            ? 'Une invitation POS vous attend. Connectez-vous avec la même adresse email que celle qui a reçu le lien.'
            : 'Connectez-vous avec votre compte Google. Les droits sont chargés depuis les memberships PostgreSQL.'}
      </p>
    </div>
    {state.status === 'no_membership' ? (
      <MembershipRequestPanel
        displayName={typeof state.user.user_metadata?.full_name === 'string' ? state.user.user_metadata.full_name : undefined}
        onRefresh={() => void refreshSession(state.user, true)}
      />
    ) : null}
    <a
      href={storefrontReturnUrl}
      className="mt-3 inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[#FF8500] px-4 py-3 text-sm font-semibold text-[#061F3A] transition hover:bg-[#E97800] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#082F56]"
      aria-label="Retourner au site e-commerce"
    >
      ← Retour au site e-commerce
    </a>
    {state.status === 'no_membership' ? (
      <button onClick={() => void handleSignOut()} className="min-h-[44px] w-full p-2 text-sm underline">Changer de compte</button>
    ) : (
      <div className="mt-3 space-y-2">
        <button onClick={() => void handleGoogleSignIn()} disabled={busy}
          className="min-h-[44px] w-full rounded-lg border border-[#D8D3C7] dark:border-[#082F56] p-3 font-medium hover:bg-[#F3EFE5] dark:hover:bg-[#0B2947] disabled:opacity-50">
          {busy ? 'Connexion à Google…' : 'Continuer avec Google'}
        </button>
        {popupFallbackUrl ? (
          <a
            href={popupFallbackUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg border border-[#082F56] px-4 py-2 text-sm font-semibold text-[#082F56] dark:border-[#93C5FD] dark:text-[#93C5FD]"
          >
            Ouvrir la fenêtre Google dans un nouvel onglet
          </a>
        ) : null}
      </div>
    )}
    {(state.status === 'error' ? state.message : error) && (
      <p role="alert" className="mt-4 text-sm text-red-600">{state.status === 'error' ? state.message : error}</p>
    )}
    {state.status === 'error' && state.user && (
      <button onClick={() => void refreshSession(state.user!, true)} className="mt-3 min-h-[44px] text-sm underline">Réessayer</button>
    )}
    <div className="mt-5 border-t border-[#E2DDD0] dark:border-[#082F56] pt-4">
      <button
        type="button"
        onClick={() => setTutorialOpen(true)}
        className="min-h-[44px] inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#D8D3C7] dark:border-[#082F56] p-2.5 text-xs font-semibold text-[#082F56] dark:text-[#FFD29A] hover:bg-[#F3EFE5] dark:hover:bg-[#0B2947]"
      >
        <BookOpen className="h-3.5 w-3.5" />
        <span>Guide nouvel utilisateur</span>
      </button>
    </div>
  </Panel>
  <OnboardingTutorialModal open={tutorialOpen} onClose={() => setTutorialOpen(false)} initialTrack="team" />
  </>;
}

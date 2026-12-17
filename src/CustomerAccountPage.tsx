import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase, supabaseConfigured } from './auth/supabase';
import { OAUTH_BROADCAST_CHANNEL, reconcileOAuthCallback, startGoogleSignIn } from './auth/googleOAuth';

interface OrderLine {
  name: string;
  sku: string | null;
  quantity: number;
  unit_price_minor: number;
  tax_minor: number;
  line_total_minor: number;
}
interface TrackingEvent {
  event_type: string;
  order_status: string;
  delivery_status: string;
  description: string;
  location_label: string | null;
  occurred_at: string;
}
interface CustomerOrder {
  id: string;
  order_number: string;
  status: string;
  delivery_status: string;
  payment_status: string;
  currency: string;
  subtotal_minor: number;
  shipping_minor: number;
  discount_minor: number;
  tax_minor: number;
  requires_invoice?: boolean;
  total_minor: number;
  created_at: string;
  shipping_snapshot: Record<string, unknown>;
  address_snapshot: Record<string, unknown>;
  lines: OrderLine[];
  events: TrackingEvent[];
}

function formatMoney(amountMinor: number, currency: string) {
  return new Intl.NumberFormat('fr-DZ', { style: 'currency', currency: currency || 'DZD', maximumFractionDigits: 2 }).format(amountMinor / 100);
}

export function CustomerAccountPage({ onBack }: { onBack: () => void }) {
  const [email, setEmail] = useState('');
  const [userId, setUserId] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [magicLinkSent, setMagicLinkSent] = useState(false);
  const [orders, setOrders] = useState<CustomerOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [popupFallbackUrl, setPopupFallbackUrl] = useState('');
  const [orderActionBusy, setOrderActionBusy] = useState('');
  const [confirmCancelId, setConfirmCancelId] = useState('');
  const [error, setError] = useState('');
  const popupWatchTimerRef = useRef<number | null>(null);

  const loadOrders = useCallback(async () => {
    if (!supabaseConfigured) {
      setOrders([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    const { data, error: rpcError } = await supabase.rpc('pos_list_my_web_orders');
    if (rpcError) setError(rpcError.message);
    else setOrders((data || []) as unknown as CustomerOrder[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    let active = true;
    if (!supabaseConfigured) {
      setLoading(false);
      return () => { active = false; };
    }

    const syncSession = async (showCallbackError = false) => {
      const outcome = await reconcileOAuthCallback();
      if (!active) return;
      if (outcome.error && showCallbackError) {
        setError(outcome.error);
      }
      const user = outcome.session?.user;
      setEmail(user?.email || '');
      setUserId(user?.id || '');
      if (user) {
        setPopupFallbackUrl('');
        setBusy(false);
        await loadOrders();
      } else {
        setLoading(false);
        if (outcome.error) setBusy(false);
      }
    };

    void syncSession(true);

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setEmail(session?.user.email || '');
      setUserId(session?.user.id || '');
      if (session?.user) {
        setPopupFallbackUrl('');
        setBusy(false);
        window.setTimeout(() => { if (active) void loadOrders(); }, 0);
      } else {
        setOrders([]);
        setLoading(false);
      }
    });

    const onOAuthSyncPayload = (payload: unknown) => {
      if (!active || !payload || typeof payload !== 'object') return;
      const msg = payload as { type?: string; ok?: boolean; error?: string };
      if (msg.type !== 'pos-oauth-complete') return;
      if (msg.ok) {
        void syncSession(false);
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
      void syncSession(false);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void syncSession(false);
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
      listener.subscription.unsubscribe();
      channel?.close();
      window.removeEventListener('message', onWindowMessage);
      window.removeEventListener('storage', onStorageChange);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (popupWatchTimerRef.current !== null) {
        window.clearInterval(popupWatchTimerRef.current);
        popupWatchTimerRef.current = null;
      }
    };
  }, [loadOrders]);

  useEffect(() => {
    if (!supabaseConfigured || !userId) return;
    const channel = supabase.channel(`customer-orders:${userId}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'web_orders',
        filter: `customer_uid=eq.${userId}`,
      }, () => { void loadOrders(); })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [userId, loadOrders]);

  async function signIn() {
    if (!supabaseConfigured) {
      setError('Connexion Supabase non configurée dans cet environnement.');
      return;
    }
    setBusy(true);
    setError('');
    setPopupFallbackUrl('');
    try {
      const targetHash = window.location.hash.startsWith('#/account') ? window.location.hash : '#/account';
      const outcome = await startGoogleSignIn({ targetHash });
      if (outcome.status === 'native_signed_in') {
        const { data } = await supabase.auth.getSession();
        setEmail(data.session?.user.email || '');
        setUserId(data.session?.user.id || '');
        if (data.session?.user) await loadOrders();
        setBusy(false);
        return;
      }
      if (outcome.status === 'popup_blocked') {
        setPopupFallbackUrl(outcome.authUrl || '');
        setError('La fenêtre de connexion Google a été bloquée par le navigateur. Utilisez le lien ci-dessous.');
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
            void supabase.auth.getSession().then(async ({ data }) => {
              if (data.session?.user) {
                setEmail(data.session.user.email || '');
                setUserId(data.session.user.id || '');
                setPopupFallbackUrl('');
                await loadOrders();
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

  async function signInWithEmail() {
    if (!supabaseConfigured) {
      setError('Connexion Supabase non configurée dans cet environnement.');
      return;
    }
    const address = emailInput.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      setError('Adresse e-mail invalide.');
      return;
    }
    setBusy(true);
    setError('');
    setMagicLinkSent(false);
    const redirect = new URL(window.location.href.split(/[?#]/, 1)[0]);
    redirect.hash = '#/account';
    const { error: otpError } = await supabase.auth.signInWithOtp({
      email: address,
      options: { emailRedirectTo: redirect.toString(), shouldCreateUser: true },
    });
    if (otpError) setError(otpError.message);
    else setMagicLinkSent(true);
    setBusy(false);
  }

  async function cancelOrder(orderId: string) {
    setOrderActionBusy(orderId);
    setConfirmCancelId('');
    setError('');
    const { error: cancelError } = await supabase.rpc('pos_cancel_my_web_order', { p_order_id: orderId });
    if (cancelError) setError(cancelError.message);
    else await loadOrders();
    setOrderActionBusy('');
  }

  async function signOut() {
    setBusy(true);
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) {
      setError(signOutError.message);
      setBusy(false);
      return;
    }
    onBack();
  }

  return (
    <main className="min-h-screen bg-[#F9F7F2] text-slate-900 pb-10">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3">
          <button type="button" onClick={onBack} className="min-h-[44px] inline-flex items-center px-2 -ml-2 text-sm font-semibold text-[#082F56] whitespace-nowrap shrink-0">← Boutique</button>
          <span className="text-sm font-semibold">Espace client</span>
        </div>
      </header>
      <div className="mx-auto max-w-4xl px-3.5 py-6 sm:px-4 sm:py-10">
        <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-8">
          <h1 className="text-xl sm:text-2xl font-bold">Mon compte client</h1>
          <p className="mt-2 text-sm text-slate-600">Connectez-vous pour retrouver vos commandes associées à ce compte.</p>
          {!supabaseConfigured ? (
            <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              Configuration Supabase requise (<code className="font-mono">VITE_SUPABASE_URL</code> et <code className="font-mono">VITE_SUPABASE_PUBLISHABLE_KEY</code>) pour accéder au compte client.
            </div>
          ) : !userId ? (
            <>
            <form onSubmit={(event) => { event.preventDefault(); void signInWithEmail(); }} className="mt-6 space-y-3">
              <label htmlFor="customer-email" className="block text-xs font-semibold text-slate-600">Adresse e-mail</label>
              <input id="customer-email" type="email" autoComplete="email" required value={emailInput}
                onChange={(event) => setEmailInput(event.target.value)} placeholder="vous@exemple.com"
                className="min-h-[44px] w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm" />
              <button type="submit" disabled={busy} className="min-h-[44px] w-full rounded-xl bg-[#082F56] px-4 py-3 text-sm font-semibold text-white disabled:opacity-50">
                {busy ? 'Envoi…' : 'Recevoir un lien de connexion'}
              </button>
            </form>
            {magicLinkSent ? <p role="status" className="mt-3 text-sm text-emerald-700">Lien envoyé. Consultez votre boîte e-mail pour ouvrir votre compte.</p> : null}
            <div className="my-4 flex items-center gap-3 text-xs text-slate-400"><span className="h-px flex-1 bg-slate-200" />ou<span className="h-px flex-1 bg-slate-200" /></div>
            <div className="space-y-2">
              <button type="button" onClick={() => void signIn()} disabled={busy}
                className="min-h-[44px] w-full rounded-xl border border-slate-200 px-4 py-3 text-sm font-semibold text-[#082F56] disabled:opacity-50">
                {busy ? 'Connexion à Google…' : 'Continuer avec Google'}
              </button>
              {popupFallbackUrl ? (
                <a
                  href={popupFallbackUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-[#082F56] px-4 py-2.5 text-sm font-semibold text-[#082F56]"
                >
                  Ouvrir la fenêtre Google dans un nouvel onglet
                </a>
              ) : null}
            </div>
            </>
          ) : (
            <>
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 p-3.5">
                <span className="min-w-0 break-all text-sm">{email || userId}</span>
                <button type="button" onClick={() => void signOut()} disabled={busy} className="min-h-[38px] px-2 text-xs font-semibold text-red-700 whitespace-nowrap shrink-0">Se déconnecter</button>
              </div>
              <div className="mt-7 flex items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">Mes commandes</h2>
                <button type="button" onClick={() => void loadOrders()} className="min-h-[40px] px-2 text-xs font-semibold text-[#082F56] whitespace-nowrap shrink-0">Actualiser</button>
              </div>
              {loading ? <p className="mt-4 text-sm text-slate-500">Chargement…</p> : orders.length ? (
                <div className="mt-4 space-y-3">
                  {orders.map((order) => (
                    <article key={order.id} className="rounded-xl border border-slate-200 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold tabular-nums">{order.order_number}</p>
                          <p className="text-xs text-slate-500 tabular-nums">{new Date(order.created_at).toLocaleString('fr-DZ')}</p>
                        </div>
                        <span className="text-xs font-semibold uppercase tracking-wide text-[#082F56]">
                          {order.delivery_status.replaceAll('_', ' ')}
                        </span>
                        {order.status === 'placed' && order.delivery_status === 'not_scheduled' ? (
                          confirmCancelId === order.id ? (
                            <div className="flex items-center gap-2">
                              <button type="button" onClick={() => void cancelOrder(order.id)} disabled={orderActionBusy === order.id}
                                className="min-h-[40px] rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50 whitespace-nowrap shrink-0">
                                {orderActionBusy === order.id ? 'Annulation…' : 'Confirmer'}
                              </button>
                              <button type="button" onClick={() => setConfirmCancelId('')}
                                className="min-h-[40px] rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 whitespace-nowrap shrink-0">
                                Garder
                              </button>
                            </div>
                          ) : (
                            <button type="button" onClick={() => setConfirmCancelId(order.id)} disabled={orderActionBusy === order.id}
                              className="min-h-[40px] rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700 disabled:opacity-50 whitespace-nowrap shrink-0">
                              Annuler
                            </button>
                          )
                        ) : null}
                      </div>
                      <ul className="mt-3 space-y-2 text-sm text-slate-600">
                        {order.lines.map((line, index) => (
                          <li key={`${order.id}-${index}`} className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="font-medium text-slate-800">{line.name}</p>
                              <p className="text-xs text-slate-500 tabular-nums">
                                Prix unitaire : {formatMoney(line.unit_price_minor, order.currency)} × {line.quantity}
                              </p>
                            </div>
                            <span className="shrink-0 font-medium tabular-nums">{formatMoney(line.line_total_minor, order.currency)}</span>
                          </li>
                        ))}
                      </ul>
                      <div className="mt-3 space-y-1 border-t border-slate-100 pt-3 text-xs text-slate-600 tabular-nums">
                        <div className="flex justify-between"><span>Sous-total</span><span>{formatMoney(order.subtotal_minor, order.currency)}</span></div>
                        {(order.requires_invoice || order.tax_minor > 0) ? (
                          <div className="flex justify-between font-medium text-[#082F56]">
                            <span>TVA (Facture demandée)</span>
                            <span>{formatMoney(order.tax_minor, order.currency)}</span>
                          </div>
                        ) : null}
                        <div className="flex justify-between"><span>Livraison</span><span>{order.shipping_minor > 0 ? formatMoney(order.shipping_minor, order.currency) : 'Gratuite'}</span></div>
                        <div className="flex justify-between pt-1 text-sm font-bold text-slate-900"><span>Total</span><span>{formatMoney(order.total_minor, order.currency)}</span></div>
                      </div>
                      <div className="mt-4 border-t border-slate-100 pt-3">
                        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Suivi de livraison</p>
                        {order.events?.length ? <ol className="mt-3 space-y-3 border-l border-slate-200 pl-4">
                          {order.events.map((event, index) => <li key={`${order.id}-event-${index}`} className="relative">
                            <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-[#082F56]" />
                            <p className="text-sm font-medium">{event.description}</p>
                            <p className="text-[11px] text-slate-500 tabular-nums">{new Date(event.occurred_at).toLocaleString('fr-DZ')}{event.location_label ? ` · ${event.location_label}` : ''}</p>
                          </li>)}
                        </ol> : <p className="mt-2 text-xs text-slate-500">Le suivi détaillé apparaîtra dès la prise en charge de la commande.</p>}
                      </div>
                    </article>
                  ))}
                </div>
              ) : <p className="mt-4 rounded-xl bg-slate-50 p-5 text-sm text-slate-500">Aucune commande associée à ce compte pour le moment.</p>}
            </>
          )}
          {error ? <p role="alert" className="mt-4 text-sm text-red-700">{error}</p> : null}
        </section>
      </div>
    </main>
  );
}

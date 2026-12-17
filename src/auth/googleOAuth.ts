import { Capacitor } from '@capacitor/core';
import type { Session } from '@supabase/supabase-js';
import { signInWithGoogleNative } from './googleNative';
import { supabase } from './supabase';

export const OAUTH_RETURN_HASH_KEY = 'pos.oauth-return-hash.v1';
export const OAUTH_BROADCAST_CHANNEL = 'pos-oauth-sync';

const OAUTH_QUERY_PARAMS = ['code', 'sb_flow_id', 'error', 'error_code', 'error_description', 'oauth_popup'] as const;

export interface OAuthUrlFeedback {
  code: string | null;
  flowId: string | null;
  accessToken: string | null;
  errorCode: string | null;
  errorDescription: string | null;
  readableError: string | null;
  isPopup: boolean;
  hasCallbackPayload: boolean;
}

function parseHashQueryParams(rawHash: string): { routePath: string; params: URLSearchParams } {
  const withoutHash = rawHash.replace(/^#/, '');
  const queryStart = withoutHash.indexOf('?');
  if (queryStart >= 0) {
    return {
      routePath: withoutHash.slice(0, queryStart),
      params: new URLSearchParams(withoutHash.slice(queryStart + 1)),
    };
  }
  if (withoutHash.includes('=') && !withoutHash.startsWith('/')) {
    return {
      routePath: '',
      params: new URLSearchParams(withoutHash),
    };
  }
  return {
    routePath: withoutHash,
    params: new URLSearchParams(),
  };
}

export function formatOAuthErrorMessage(errorCode: string | null, description: string | null): string | null {
  if (!errorCode && !description) return null;
  const desc = (description || '').trim();
  const code = (errorCode || '').trim().toLowerCase();

  if (code === 'access_denied' || /access_denied/i.test(desc)) {
    return 'Connexion Google annulée. Sélectionnez un compte Google pour continuer.';
  }
  if (code === 'server_error' && /invalid_client|client secret/i.test(desc)) {
    return 'Connexion Google impossible : le Client Secret Google enregistré dans Supabase est invalide. L’administrateur doit le remplacer dans Authentication → Sign In / Providers → Google.';
  }
  if (/redirect_uri_mismatch|redirect/i.test(`${code} ${desc}`)) {
    return `URL de redirection OAuth non autorisée dans Supabase ou Google (${desc || code}).`;
  }
  if (/code verifier|pkce/i.test(`${code} ${desc}`)) {
    return 'La session d’authentification Google a expiré ou vient d’une autre fenêtre. Cliquez à nouveau sur « Continuer avec Google ».';
  }
  return desc || code || 'La connexion Google a échoué. Réessayez.';
}

export function extractOAuthUrlFeedback(href: string): OAuthUrlFeedback {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return {
      code: null,
      flowId: null,
      accessToken: null,
      errorCode: null,
      errorDescription: null,
      readableError: null,
      isPopup: false,
      hasCallbackPayload: false,
    };
  }

  const { params: hashParams } = parseHashQueryParams(url.hash);
  const query = url.searchParams;

  const code = query.get('code') || hashParams.get('code');
  const flowId = query.get('sb_flow_id') || hashParams.get('sb_flow_id');
  const accessToken = query.get('access_token') || hashParams.get('access_token');
  const errorCode = query.get('error_code') || hashParams.get('error_code') || query.get('error') || hashParams.get('error');
  const errorDescription = query.get('error_description') || hashParams.get('error_description');
  const isPopup = query.get('oauth_popup') === '1' || hashParams.get('oauth_popup') === '1';

  return {
    code,
    flowId,
    accessToken,
    errorCode,
    errorDescription,
    readableError: formatOAuthErrorMessage(errorCode, errorDescription),
    isPopup,
    hasCallbackPayload: Boolean(code || accessToken || errorCode || errorDescription),
  };
}

export function stripOAuthParamsFromUrl(href: string): string {
  try {
    const url = new URL(href);
    for (const key of OAUTH_QUERY_PARAMS) {
      url.searchParams.delete(key);
    }

    const { routePath, params: hashParams } = parseHashQueryParams(url.hash);
    if (url.hash) {
      for (const key of OAUTH_QUERY_PARAMS) {
        hashParams.delete(key);
      }
      // Also remove implicit tokens if present
      for (const implicitKey of ['access_token', 'refresh_token', 'expires_in', 'expires_at', 'token_type', 'provider_token', 'provider_refresh_token', 'type']) {
        hashParams.delete(implicitKey);
      }
      const remaining = hashParams.toString();
      if (routePath) {
        url.hash = `#${routePath}${remaining ? `?${remaining}` : ''}`;
      } else {
        url.hash = remaining ? `#${remaining}` : '';
      }
    }
    return url.toString();
  } catch {
    return href;
  }
}

export function buildGoogleOAuthRedirectUrl(input: {
  currentHref: string;
  configuredRedirectBase?: string;
  targetHash: string;
  invitationToken?: string | null;
  isPopup?: boolean;
}): string {
  const currentUrl = new URL(input.currentHref);
  let baseUrl = new URL(`${currentUrl.origin}${currentUrl.pathname}`);

  const configured = (input.configuredRedirectBase || '').trim();
  if (configured) {
    try {
      const parsedConfigured = new URL(configured);
      // Only honor VITE_AUTH_REDIRECT_URL when it matches the active origin (so PKCE verifier in
      // localStorage remains readable on callback) or when running in a non-HTTP shell.
      if (parsedConfigured.origin === currentUrl.origin || !/^https?:$/i.test(currentUrl.protocol)) {
        baseUrl = new URL(`${parsedConfigured.origin}${parsedConfigured.pathname}`);
      }
    } catch {
      // Ignore malformed configured URL and stay on active origin.
    }
  }

  for (const key of OAUTH_QUERY_PARAMS) {
    baseUrl.searchParams.delete(key);
  }
  if (input.invitationToken) {
    baseUrl.searchParams.set('invite', input.invitationToken);
  }
  if (input.isPopup) {
    baseUrl.searchParams.set('oauth_popup', '1');
  }
  baseUrl.hash = input.targetHash.startsWith('#') ? input.targetHash : `#${input.targetHash}`;
  return baseUrl.toString();
}

export function isAllowedReturnHash(hash: string | null | undefined): hash is string {
  if (!hash) return false;
  return /^#\/(staff|account)(\?.*)?$/.test(hash.trim());
}

export function resolveReturnHashAfterOAuth(input: {
  currentHash: string;
  storedReturnHash: string | null;
  hadOAuthCallback: boolean;
}): string | null {
  if (!input.hadOAuthCallback) return null;
  if (input.currentHash && input.currentHash !== '#' && input.currentHash !== '#/') {
    return null;
  }
  if (isAllowedReturnHash(input.storedReturnHash)) {
    return input.storedReturnHash;
  }
  return null;
}

export function savePendingOAuthReturnHash(hash: string): void {
  if (!isAllowedReturnHash(hash) || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(OAUTH_RETURN_HASH_KEY, hash);
  } catch {
    // Storage optional
  }
}

export function consumePendingOAuthReturnHash(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const value = window.localStorage.getItem(OAUTH_RETURN_HASH_KEY);
    if (value) window.localStorage.removeItem(OAUTH_RETURN_HASH_KEY);
    return value;
  } catch {
    return null;
  }
}

function broadcastOAuthResult(payload: { type: 'pos-oauth-complete'; ok: boolean; error?: string }) {
  if (typeof window === 'undefined') return;
  try {
    if ('BroadcastChannel' in window) {
      const channel = new BroadcastChannel(OAUTH_BROADCAST_CHANNEL);
      channel.postMessage(payload);
      channel.close();
    }
  } catch {
    // BroadcastChannel optional
  }
  try {
    if (window.opener && !window.opener.closed) {
      window.opener.postMessage(payload, window.location.origin);
    }
  } catch {
    // Opener cross-origin or closed
  }
}

let activeCallbackPromise: Promise<{ session: Session | null; error: string | null; isPopupHandled: boolean }> | null = null;

export async function reconcileOAuthCallback(): Promise<{
  session: Session | null;
  error: string | null;
  isPopupHandled: boolean;
}> {
  if (typeof window === 'undefined') {
    return { session: null, error: null, isPopupHandled: false };
  }
  if (activeCallbackPromise) {
    return activeCallbackPromise;
  }

  activeCallbackPromise = (async () => {
    const feedback = extractOAuthUrlFeedback(window.location.href);

    if (feedback.readableError) {
      const cleaned = stripOAuthParamsFromUrl(window.location.href);
      if (cleaned !== window.location.href) {
        window.history.replaceState(window.history.state, '', cleaned);
      }
      if (feedback.isPopup) {
        broadcastOAuthResult({ type: 'pos-oauth-complete', ok: false, error: feedback.readableError });
      }
      return { session: null, error: feedback.readableError, isPopupHandled: false };
    }

    const { data: initialData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) {
      return { session: null, error: sessionError.message, isPopupHandled: false };
    }

    let session = initialData.session;

    // GoTrueClient._initialize() swallows exchangeCodeForSession errors inside initializePromise
    // and leaves ?code=... sitting in the URL when PKCE verifier lookup failed or code came after hash.
    if (!session && feedback.code) {
      const { data: exchangeData, error: exchangeError } = await supabase.auth.exchangeCodeForSession(
        feedback.code,
        feedback.flowId ? { flowId: feedback.flowId } : undefined,
      );

      const cleaned = stripOAuthParamsFromUrl(window.location.href);
      if (cleaned !== window.location.href) {
        window.history.replaceState(window.history.state, '', cleaned);
      }

      if (exchangeError) {
        const readable = formatOAuthErrorMessage('pkce_exchange_error', exchangeError.message) || exchangeError.message;
        if (feedback.isPopup) {
          broadcastOAuthResult({ type: 'pos-oauth-complete', ok: false, error: readable });
        }
        return { session: null, error: readable, isPopupHandled: false };
      }

      session = exchangeData.session;
    } else if (feedback.hasCallbackPayload) {
      const cleaned = stripOAuthParamsFromUrl(window.location.href);
      if (cleaned !== window.location.href) {
        window.history.replaceState(window.history.state, '', cleaned);
      }
    }

    if (session && (feedback.isPopup || (feedback.hasCallbackPayload && window.opener && !window.opener.closed))) {
      broadcastOAuthResult({ type: 'pos-oauth-complete', ok: true });
      if (window.opener && !window.opener.closed) {
        window.setTimeout(() => {
          try {
            window.close();
          } catch {
            // Browser prevented auto-close; page stays usable and authenticated.
          }
        }, 250);
      }
      return { session, error: null, isPopupHandled: true };
    }

    return { session, error: null, isPopupHandled: false };
  })().finally(() => {
    activeCallbackPromise = null;
  });

  return activeCallbackPromise;
}

export function isEmbeddedViewport(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export interface GoogleSignInOutcome {
  status: 'native_signed_in' | 'redirecting' | 'popup_opened' | 'popup_blocked';
  authUrl?: string;
  popup?: Window | null;
}

export async function startGoogleSignIn(options: {
  targetHash: '#/staff' | '#/account' | string;
  invitationToken?: string | null;
  forcePopup?: boolean;
}): Promise<GoogleSignInOutcome> {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    await signInWithGoogleNative();
    return { status: 'native_signed_in' };
  }

  savePendingOAuthReturnHash(options.targetHash);

  const shouldUsePopup = Boolean(options.forcePopup) || isEmbeddedViewport();
  const redirectTo = buildGoogleOAuthRedirectUrl({
    currentHref: window.location.href,
    configuredRedirectBase: import.meta.env.VITE_AUTH_REDIRECT_URL,
    targetHash: options.targetHash,
    invitationToken: options.invitationToken,
    isPopup: shouldUsePopup,
  });

  if (shouldUsePopup) {
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo,
        skipBrowserRedirect: true,
        queryParams: { prompt: 'select_account' },
      },
    });
    if (error) throw error;
    if (!data?.url) {
      throw new Error('Impossible d’obtenir l’URL de connexion Google depuis Supabase.');
    }

    const width = 520;
    const height = 680;
    const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
    const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));
    const popup = window.open(
      data.url,
      'pos_google_oauth',
      `popup=yes,width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`,
    );

    if (!popup || popup.closed) {
      return { status: 'popup_blocked', authUrl: data.url, popup: null };
    }
    try {
      popup.focus();
    } catch {
      // Ignore focus error
    }
    return { status: 'popup_opened', authUrl: data.url, popup };
  }

  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo,
      queryParams: { prompt: 'select_account' },
    },
  });
  if (error) throw error;
  return { status: 'redirecting' };
}

import { Capacitor } from '@capacitor/core';
import { supabase } from './supabase';

let initialization: Promise<void> | undefined;

function randomNonce(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function getSocialLogin() {
  return import('@capgo/capacitor-social-login');
}

export async function initializeGoogleNative(): Promise<void> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') {
    throw new Error('Google Sign-In natif est disponible uniquement sur Android.');
  }

  const webClientId = import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID?.trim();
  if (!webClientId) {
    throw new Error('Configuration Google Android manquante : VITE_GOOGLE_WEB_CLIENT_ID doit contenir le Client ID OAuth de type Application Web (pas le Client ID Android) et être défini avant npm run build.');
  }

  const { SocialLogin } = await getSocialLogin();
  initialization ??= SocialLogin.initialize({
    google: {
      webClientId,
      mode: 'online',
      // POS only needs Google's ID token for Supabase Auth. Skipping the
      // optional Google API authorization step avoids a known Credential
      // Manager hang on Android when no Google API access token is needed.
      skipAuthOnlyAuthorizationAfterSignIn: true,
    },
  }).catch((error: unknown) => {
    initialization = undefined;
    throw error;
  });
  await initialization;
}

export async function signInWithGoogleNative(): Promise<void> {
  await initializeGoogleNative();
  const { SocialLogin } = await getSocialLogin();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const rawNonce = randomNonce();
    const nonceDigest = await sha256Hex(rawNonce);
    const login = await SocialLogin.login({
      provider: 'google',
      // Email/profile are included in Google's default OpenID scopes. Do not
      // request extra scopes: POS authenticates with the ID token only.
      options: { nonce: nonceDigest },
    });

    const googleResult = login.result;
    if (!googleResult || googleResult.responseType !== 'online' || !googleResult.idToken) {
      throw new Error('Google n’a retourné aucun jeton ID. Vérifiez le compte Google sur cet appareil et Google Play Services.');
    }

    const { data, error } = await supabase.auth.signInWithIdToken({
      provider: 'google',
      token: googleResult.idToken,
      nonce: rawNonce,
    });
    if (error) {
      if (attempt === 0 && error.message.toLowerCase().includes('nonce')) {
        await SocialLogin.logout({ provider: 'google' }).catch(() => undefined);
        continue;
      }
      throw error;
    }
    if (!data.session?.user) {
      throw new Error('Google a répondu, mais Supabase n’a créé aucune session utilisateur.');
    }
    return;
  }
  throw new Error('Google Sign-In a échoué après une nouvelle tentative.');

}

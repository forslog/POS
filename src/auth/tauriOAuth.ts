import { isTauri } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-shell';
import { supabase } from './supabase';

let deepLinkListenerReady: Promise<void> | undefined;

export function isWindowsNativeApp(): boolean {
  return isTauri();
}

export async function initializeWindowsOAuthCallback(
  onError: (message: string) => void,
): Promise<void> {
  if (!isTauri() || deepLinkListenerReady) return;
  deepLinkListenerReady = (async () => {
    const deepLink = await import('@tauri-apps/plugin-deep-link');
    const handledUrls = new Set<string>();
    const handleUrl = async (url: string) => {
      if (!url.startsWith('pos://auth/callback') || handledUrls.has(url)) return;
      handledUrls.add(url);
      const { error } = await supabase.auth.exchangeCodeForSession(url);
      if (error) onError(error.message);
    };

    await deepLink.onOpenUrl(async (urls) => {
      for (const url of urls) await handleUrl(url);
    });
    const current = await deepLink.getCurrent();
    for (const url of current ?? []) await handleUrl(url);
  })().catch((error: unknown) => {
    deepLinkListenerReady = undefined;
    onError(error instanceof Error ? error.message : 'Impossible d’initialiser le retour OAuth Windows.');
  });
  await deepLinkListenerReady;
}

export async function signInWithGoogleWindows(): Promise<void> {
  if (!isTauri()) throw new Error('Cette authentification est réservée à l’application Windows.');
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: 'pos://auth/callback',
      skipBrowserRedirect: true,
      queryParams: { prompt: 'select_account' },
    },
  });
  if (error) throw error;
  if (!data.url) throw new Error('Supabase n’a pas fourni d’URL OAuth.');
  await open(data.url);
}

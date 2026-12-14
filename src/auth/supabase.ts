import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../lib/database.types';

const PLACEHOLDER_URL = 'https://placeholder.supabase.co';
const PLACEHOLDER_KEY = 'placeholder-publishable-key';
const RUNTIME_CONFIG_KEY = 'pos.supabase.connection.v1';

interface RuntimeSupabaseConfig { url: string; publishableKey: string }

const env = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env ?? {};

export function parseValidSupabaseUrl(raw: string | undefined): string {
  const cleaned = (raw || '').trim().replace(/^["']|["']$/g, '').trim();
  if (!cleaned || /^https?:\/\/$/i.test(cleaned)) return '';
  if (/[<>]/.test(cleaned) || cleaned.includes('...')) return '';
  try {
    const parsed = new URL(cleaned.endsWith('/') ? cleaned : `${cleaned}/`);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    if (!parsed.hostname || parsed.hostname === 'placeholder.supabase.co') return '';
    return cleaned.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

function parseValidPublishableKey(raw: string | undefined): string {
  const cleaned = (raw || '').trim().replace(/^["']|["']$/g, '').trim();
  if (!cleaned || cleaned === 'undefined' || cleaned === 'null' || /[<>]/.test(cleaned)) {
    return '';
  }
  return cleaned;
}

function readRuntimeConfig(): RuntimeSupabaseConfig | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(RUNTIME_CONFIG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const storedUrl = parseValidSupabaseUrl(typeof parsed.url === 'string' ? parsed.url : undefined);
    const storedKey = parseValidPublishableKey(typeof parsed.publishableKey === 'string' ? parsed.publishableKey : undefined);
    if (!storedUrl || !storedKey || /^sb_secret_/i.test(storedKey) || /service_role/i.test(storedKey)) return null;
    return { url: storedUrl, publishableKey: storedKey };
  } catch {
    return null;
  }
}

/** Stores a per-installation public Supabase connection. Never accepts server-side secrets. */
export function saveSupabaseRuntimeConfig(rawUrl: string, rawPublishableKey: string): void {
  const nextUrl = parseValidSupabaseUrl(rawUrl);
  const nextKey = parseValidPublishableKey(rawPublishableKey);
  if (!nextUrl) throw new Error('URL Supabase invalide. Utilisez l’URL HTTPS du projet.');
  if (!nextKey || /^sb_secret_/i.test(nextKey) || /service_role/i.test(nextKey)) {
    throw new Error('Clé invalide : utilisez uniquement la clé publique publishable/anon, jamais une clé secrète ou service_role.');
  }
  if (typeof window === 'undefined') throw new Error('La configuration doit être enregistrée depuis l’application.');
  window.localStorage.setItem(RUNTIME_CONFIG_KEY, JSON.stringify({ url: nextUrl, publishableKey: nextKey }));
}

const runtimeConfig = readRuntimeConfig();
const url = runtimeConfig?.url || parseValidSupabaseUrl(env.VITE_SUPABASE_URL);
const publishableKey = runtimeConfig?.publishableKey || parseValidPublishableKey(env.VITE_SUPABASE_PUBLISHABLE_KEY);

const clientOptions = {
  auth: {
    flowType: 'pkce' as const,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: true,
  },
};

function createSafeSupabaseClient(): { client: SupabaseClient<Database>; configured: boolean } {
  if (url && publishableKey) {
    try {
      return {
        client: createClient<Database>(url, publishableKey, clientOptions),
        configured: true,
      };
    } catch {
      // Fall through to safe placeholder client so malformed env vars do not crash app boot.
    }
  }
  return {
    client: createClient<Database>(PLACEHOLDER_URL, PLACEHOLDER_KEY, clientOptions),
    configured: false,
  };
}

const initialized = createSafeSupabaseClient();

export const supabaseConfigured = initialized.configured;
export const supabase = initialized.client;


/** Returns only the public connection details needed by the native Auth verifier. */
export function getSupabasePublicRuntimeConfig(): RuntimeSupabaseConfig | null {
  if (!url || !publishableKey) return null;
  return { url, publishableKey };
}

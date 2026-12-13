import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../lib/database.types';

const PLACEHOLDER_URL = 'https://placeholder.supabase.co';
const PLACEHOLDER_KEY = 'placeholder-publishable-key';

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

const url = parseValidSupabaseUrl(env.VITE_SUPABASE_URL);
const publishableKey = parseValidPublishableKey(env.VITE_SUPABASE_PUBLISHABLE_KEY);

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


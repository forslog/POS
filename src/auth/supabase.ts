import { createClient } from '@supabase/supabase-js';
import type { Database } from '../lib/database.types';

const url = import.meta.env.VITE_SUPABASE_URL?.trim() || '';
const publishableKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

export const supabaseConfigured = Boolean(url && publishableKey);

export const supabase = createClient<Database>(
  url || 'https://placeholder.supabase.co',
  publishableKey || 'placeholder-publishable-key',
  {
    auth: {
      flowType: 'pkce',
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: true,
    },
  },
);

import { invoke } from '@tauri-apps/api/core';

export interface LocalRuntimeStatus {
  state: 'starting' | 'installing' | 'starting' | 'engine_ready' | 'stopped' | 'error' | string;
  message: string;
  postgresql_version: string | null;
  api_url: string;
}

export function getLocalRuntimeStatus(): Promise<LocalRuntimeStatus> {
  return invoke<LocalRuntimeStatus>('get_local_runtime_status');
}

export interface VerifiedSupabaseIdentity {
  user_id: string;
  email: string | null;
}

/** Verifies the current Supabase access token from the native Rust process. */
export function verifySupabaseSession(
  url: string,
  publishableKey: string,
  accessToken: string,
): Promise<VerifiedSupabaseIdentity> {
  return invoke<VerifiedSupabaseIdentity>('verify_supabase_session', {
    rawUrl: url,
    publishableKey,
    accessToken,
  });
}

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

export interface LocalSession {
  session_id: string;
  user_id: string;
  token: string;
  expires_at_unix: number;
}

export interface AuthenticatedLocalSession {
  session_id: string;
  user_id: string;
  expires_at_unix: number;
}

/** Exchanges a Supabase-verified identity for an opaque, expiring local session. */
export function createLocalSession(
  url: string,
  publishableKey: string,
  accessToken: string,
): Promise<LocalSession> {
  return invoke<LocalSession>('create_local_session', {
    rawUrl: url,
    publishableKey,
    accessToken,
  });
}

export function verifyLocalSession(sessionToken: string): Promise<AuthenticatedLocalSession> {
  return invoke<AuthenticatedLocalSession>('verify_local_session', { sessionToken });
}

export function revokeLocalSession(sessionToken: string): Promise<boolean> {
  return invoke<boolean>('revoke_local_session', { sessionToken });
}

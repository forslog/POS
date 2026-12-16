export type HealthResponse = { status: 'ok'; service: string };
export type ReadinessResponse = { status: 'ready' | 'not_ready'; database: 'connected' | 'unavailable' };
export type InstallationStatus = {
  installation_id: string;
  cluster_id: string | null;
  role: 'first_run' | 'discovery' | 'standalone_server' | 'client_pending' | 'client' | 'server_conflict' | 'transfer_backup' | 'transfer_pending' | 'fenced' | 'recovery_required';
  epoch: number;
  created_at_unix_seconds: number;
};
export type DemoStatus = {
  status: 'not_started' | 'active' | 'expired';
  remaining_seconds: number | null;
  expired: boolean;
};
export type SyncStatus = {
  pending: number;
  in_flight: number;
  acked: number;
  conflict: number;
  dead_letter: number;
};

export type Banner = {
  id: string; enabled: boolean; text: string; logo_media_id: string | null;
  position: 'top' | 'bottom' | 'top_left' | 'top_right' | 'bottom_left' | 'bottom_right';
  size: 'small' | 'medium' | 'large'; color: string; background: string;
  opacity: number; scroll: boolean;
};
export type Playlist = {
  id: string;
  name: string;
  enabled: boolean;
  repeat: boolean;
  shuffle: boolean;
  fit: 'contain' | 'cover' | 'stretch';
  transition: 'cut' | 'fade';
  items: { media_id: string; order: number; duration_seconds: number | null }[];
  banners: Banner[];
};
export type DisplaySelector = 'primary' | 'any_secondary' | { device_path: string };
export type SignageConfig = {
  contract_version: number;
  enabled: boolean;
  timezone: string;
  default_playlist_id: string | null;
  displays: {
    id: string;
    label: string;
    selector: DisplaySelector;
    enabled: boolean;
    playlist_id: string | null;
    fit: Playlist['fit'];
    audio_enabled: boolean;
    muted: boolean;
    priority: number;
  }[];
  campaigns: {
    id: string; name: string; priority: number; enabled: boolean;
    starts_at_unix: number | null; ends_at_unix: number | null;
    windows: { weekday: number; start_second: number; end_second: number }[];
    display_ids: string[]; playlist_id: string;
  }[];
  playlists: Playlist[];
  media: {
    id: string; kind: 'image' | 'video'; cache_key: string; content_sha256: string;
    mime_type: string; duration_seconds: number | null; enabled: boolean;
  }[];
};
export type SignageMonitor = {
  device_path: string;
  gdi_name: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  primary: boolean;
  observed_at_unix_seconds: number;
};
export type SignageSnapshot = { revision: number; config: SignageConfig };

export class StoreApiError extends Error {
  constructor(message: string, readonly status?: number, readonly code?: string) {
    super(message);
    this.name = 'StoreApiError';
  }
}

export class StoreApi {
  constructor(private readonly baseUrl = 'http://127.0.0.1:8765') {}

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: { Accept: 'application/json', ...init?.headers },
      });
    } catch {
      throw new StoreApiError('Serveur magasin inaccessible. Vérifiez que le service POS est démarré.');
    }

    const body = await response.json().catch(() => null);
    if (!response.ok) {
      const message = body && typeof body.message === 'string'
        ? body.message
        : `Le serveur a répondu HTTP ${response.status}.`;
      throw new StoreApiError(message, response.status, body?.code);
    }
    return body as T;
  }

  health(): Promise<HealthResponse> {
    return this.request('/health');
  }

  readiness(): Promise<ReadinessResponse> {
    return this.request('/ready');
  }

  installationStatus(): Promise<InstallationStatus> {
    return this.request('/api/v1/installation/status');
  }

  demoStatus(): Promise<DemoStatus> {
    return this.request('/api/v1/demo/status');
  }

  startDemo(): Promise<DemoStatus> {
    return this.request('/api/v1/demo/start', { method: 'POST' });
  }

  signageConfig(token: string): Promise<SignageSnapshot> {
    return this.request('/api/v1/signage/config', { headers: { 'x-pos-admin-token': token } });
  }

  signageMonitors(token: string): Promise<SignageMonitor[]> {
    return this.request('/api/v1/signage/monitors', { headers: { 'x-pos-admin-token': token } });
  }

  saveSignageConfig(token: string, revision: number, config: SignageConfig): Promise<SignageSnapshot> {
    return this.request('/api/v1/signage/config', {
      method: 'PUT',
      headers: { 'x-pos-admin-token': token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ expected_revision: revision, config }),
    });
  }

  importSignageMedia(token: string): Promise<number> {
    return this.request('/api/v1/signage/media/import', { method: 'POST', headers: { 'x-pos-admin-token': token } });
  }

  signageMediaSource(token: string, sha: string) {
    return { uri: `${this.baseUrl}/api/v1/signage/media/${sha}`, headers: { 'x-pos-admin-token': token } };
  }

  syncStatus(): Promise<SyncStatus> {
    return this.request('/api/v1/sync/status');
  }
}

export const storeApi = new StoreApi();

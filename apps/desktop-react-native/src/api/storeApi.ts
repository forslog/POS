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

  syncStatus(): Promise<SyncStatus> {
    return this.request('/api/v1/sync/status');
  }
}

export const storeApi = new StoreApi();

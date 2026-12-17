import type { SignageConfig, SignageRuntimeState } from '../api/storeApi';

export function formatHhMm(sec: number): string {
  const clamped = Math.max(0, Math.min(86_400, Math.floor(sec)));
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function parseHhMm(value: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const h = Number.parseInt(m[1], 10);
  const min = Number.parseInt(m[2], 10);
  if (h > 24 || min >= 60 || (h === 24 && min > 0)) return null;
  return h * 3600 + min * 60;
}

export function formatUnixToDateInput(unixSeconds: number | null): string {
  if (unixSeconds === null || !Number.isFinite(unixSeconds)) return '';
  return new Date(unixSeconds * 1000).toISOString().slice(0, 10);
}

export function parseDateInputToUnix(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const ms = Date.parse(`${trimmed}T00:00:00Z`);
  if (!Number.isFinite(ms)) return null;
  return Math.floor(ms / 1000);
}

export function parseSimulationTimestamp(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d{10,13}$/.test(trimmed)) {
    const num = Number.parseInt(trimmed, 10);
    return trimmed.length === 13 ? Math.floor(num / 1000) : num;
  }
  const normalized = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
  const ms = Date.parse(normalized);
  if (!Number.isFinite(ms)) return null;
  return Math.floor(ms / 1000);
}

export function collectReferencedMediaIds(config: SignageConfig): Set<string> {
  const referenced = new Set<string>();
  for (const playlist of config.playlists) {
    for (const item of playlist.items) {
      referenced.add(item.media_id);
    }
    for (const banner of playlist.banners ?? []) {
      if (banner.logo_media_id) {
        referenced.add(banner.logo_media_id);
      }
    }
  }
  return referenced;
}

export function runtimeStateLabel(state: SignageRuntimeState): string {
  switch (state) {
    case 'playing':
      return 'Lecture en cours';
    case 'idle':
      return 'En attente';
    case 'display_missing':
      return 'Écran déconnecté';
    case 'media_missing':
      return 'Média manquant';
    case 'decoder_error':
      return 'Erreur décodeur';
    case 'stopped':
      return 'Arrêté';
    case 'paused':
      return 'En pause';
    case 'ready':
      return 'Prêt';
    case 'stopping':
      return 'Arrêt en cours';
    case 'degraded':
      return 'Dégradé';
    case 'unassigned':
    default:
      return 'Non affecté';
  }
}

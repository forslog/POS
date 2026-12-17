import type {
  CampaignStatus,
  Playlist,
  SignageConfig,
  SignageDisplay,
  SignageMediaAsset,
  SignageRuntimeState,
  WindowMode,
} from '../api/storeApi';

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

export function isProtectedMedia(
  asset: Pick<SignageMediaAsset, 'id' | 'pinned'>,
  referencedIds: Set<string>,
): boolean {
  return Boolean(asset.pinned) || referencedIds.has(asset.id);
}

export function collectPurgeableMediaIds(config: SignageConfig): string[] {
  const referenced = collectReferencedMediaIds(config);
  return config.media.filter((m) => !isProtectedMedia(m, referenced)).map((m) => m.id);
}

export function normalizeSignageConfig(raw: SignageConfig): SignageConfig {
  return {
    ...raw,
    max_cache_bytes: raw.max_cache_bytes ?? 2 * 1024 * 1024 * 1024,
    autostart_with_pos: raw.autostart_with_pos ?? true,
    prevent_sleep: raw.prevent_sleep ?? true,
    reduced_motion: raw.reduced_motion ?? false,
    performance_mode: raw.performance_mode ?? false,
    displays: raw.displays.map((d) => ({
      ...d,
      window_mode: d.window_mode ?? 'borderless_fullscreen',
      clone_from_display_id: d.clone_from_display_id ?? null,
    })),
    campaigns: raw.campaigns.map((c) => ({
      ...c,
      status: c.status ?? 'published',
      exceptions: c.exceptions ?? [],
      version: c.version ?? 1,
    })),
    media: raw.media.map((m) => ({
      ...m,
      pinned: m.pinned ?? false,
    })),
  };
}

export function duplicatePlaylist(source: Playlist, existingIds: Iterable<string>): Playlist {
  const used = new Set(existingIds);
  let suffix = 1;
  let candidateId = `${source.id}-copy`;
  while (used.has(candidateId)) {
    suffix += 1;
    candidateId = `${source.id}-copy-${suffix}`;
  }
  return {
    ...source,
    id: candidateId,
    name: `${source.name} (copie)`,
    items: source.items.map((item, idx) => ({ ...item, order: idx + 1 })),
    banners: (source.banners ?? []).map((banner, idx) => ({
      ...banner,
      id: `${banner.id}-copy-${idx + 1}`,
    })),
  };
}

export function formatByteSize(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) {
    return '—';
  }
  if (bytes < 1024) return `${Math.floor(bytes)} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Kio`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} Mio`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} Gio`;
}

export function formatUptime(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return '—';
  }
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m ${String(rem).padStart(2, '0')}s`;
  return `${rem}s`;
}

export function interpolateBannerTokens(text: string, now: Date = new Date()): string {
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const mo = String(now.getMonth() + 1).padStart(2, '0');
  const yyyy = String(now.getFullYear());
  return text.replace(/\{heure\}/g, `${hh}:${mm}`).replace(/\{date\}/g, `${dd}/${mo}/${yyyy}`);
}

export function filterMediaAssets(
  media: SignageMediaAsset[],
  query: string,
  filter: 'all' | 'image' | 'video' | 'pinned' | 'orphan',
  referencedIds: Set<string>,
): SignageMediaAsset[] {
  const needle = query.trim().toLowerCase();
  return media.filter((asset) => {
    if (!asset.enabled) return false;
    if (filter === 'image' && asset.kind !== 'image') return false;
    if (filter === 'video' && asset.kind !== 'video') return false;
    if (filter === 'pinned' && !asset.pinned) return false;
    if (filter === 'orphan' && isProtectedMedia(asset, referencedIds)) return false;
    if (!needle) return true;
    return (
      asset.id.toLowerCase().includes(needle) ||
      asset.mime_type.toLowerCase().includes(needle) ||
      asset.content_sha256.toLowerCase().includes(needle) ||
      (asset.codec ?? '').toLowerCase().includes(needle)
    );
  });
}

export function validateDisplayCloneTarget(
  displays: Pick<SignageDisplay, 'id' | 'clone_from_display_id'>[],
  displayId: string,
  targetId: string | null,
): string | null {
  if (!targetId) return null;
  if (targetId === displayId) {
    return 'Un écran ne peut pas se cloner lui-même.';
  }
  const byId = new Map(displays.map((d) => [d.id, d]));
  if (!byId.has(targetId)) {
    return 'Écran source de clonage introuvable.';
  }
  const visited = new Set<string>([displayId]);
  let cursor: string | null | undefined = targetId;
  while (cursor) {
    if (visited.has(cursor)) {
      return 'Boucle de clonage détectée entre écrans.';
    }
    visited.add(cursor);
    cursor = byId.get(cursor)?.clone_from_display_id;
  }
  return null;
}

export function campaignStatusLabel(status?: CampaignStatus): string {
  switch (status) {
    case 'draft':
      return 'Brouillon';
    case 'archived':
      return 'Archivée';
    case 'published':
    default:
      return 'Publiée';
  }
}

export function windowModeLabel(mode?: WindowMode): string {
  switch (mode) {
    case 'maximized':
      return 'Maximisé';
    case 'windowed':
      return 'Fenêtré';
    case 'borderless_fullscreen':
    default:
      return 'Plein écran';
  }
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

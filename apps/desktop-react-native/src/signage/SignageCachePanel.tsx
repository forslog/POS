import React, { useState } from 'react';
import { Text, View } from 'react-native';
import type { SignageCacheStats, SignageConfig, SignageRuntimeStatus } from '../api/storeApi';
import { collectPurgeableMediaIds, formatByteSize } from '../utils/signage';
import { Button, StatTile, s } from './SignageShared';

type Props = {
  config: SignageConfig;
  cacheStats: SignageCacheStats | null;
  runtimeStatuses: SignageRuntimeStatus[];
  busy: boolean;
  dirty: boolean;
  onRefreshCacheStats: () => void;
  onPurgeCache: () => Promise<void>;
  onChangeConfig: (next: Partial<SignageConfig>) => void;
};

const QUOTA_PRESETS: [number, string][] = [
  [512 * 1024 * 1024, '512 Mio'],
  [2 * 1024 * 1024 * 1024, '2 Gio'],
  [5 * 1024 * 1024 * 1024, '5 Gio'],
  [10 * 1024 * 1024 * 1024, '10 Gio'],
];

export function SignageCachePanel({
  config,
  cacheStats,
  runtimeStatuses,
  busy,
  dirty,
  onRefreshCacheStats,
  onPurgeCache,
  onChangeConfig,
}: Props) {
  const [confirmPurge, setConfirmPurge] = useState(false);

  const purgeableIds = collectPurgeableMediaIds(config);
  const pinnedCount = config.media.filter((m) => m.pinned && m.enabled).length;
  const currentQuota = config.max_cache_bytes ?? 2 * 1024 * 1024 * 1024;
  const playerStatusWithCache = runtimeStatuses.find(
    (st) => st.cache_bytes !== undefined && st.cache_bytes !== null,
  );

  return (
    <View style={{ gap: 12 }}>
      <View style={s.statRow}>
        <StatTile
          label="Disque serveur média"
          value={cacheStats ? formatByteSize(cacheStats.total_bytes) : '—'}
        />
        <StatTile
          label="Fichiers en cache serveur"
          value={cacheStats ? String(cacheStats.file_count) : '—'}
        />
        <StatTile
          label="Médias épinglés (protégés)"
          value={String(cacheStats?.pinned_media_count ?? pinnedCount)}
          tone="ok"
        />
        <StatTile
          label="Orphelins purgeables"
          value={String(cacheStats?.orphan_purgeable_count ?? purgeableIds.length)}
          tone={purgeableIds.length > 0 ? 'warn' : undefined}
        />
        <StatTile
          label="Cache local lecteur Windows"
          value={
            playerStatusWithCache?.cache_bytes !== undefined &&
            playerStatusWithCache?.cache_bytes !== null
              ? `${formatByteSize(playerStatusWithCache.cache_bytes)} (${playerStatusWithCache.cached_assets_count ?? 0})`
              : 'Lecteur hors ligne'
          }
        />
      </View>

      <View style={s.card}>
        <View style={s.toolbar}>
          <Text style={[s.heading, { marginTop: 0, flex: 1 }]}>
            Quota LRU & résilience hors-ligne
          </Text>
          <Button label="Actualiser stats cache" disabled={busy} onPress={onRefreshCacheStats} />
        </View>
        <Text style={s.muted}>
          Le quota LRU s’applique côté serveur et lecteur Windows. Les médias actifs dans les
          playlists ou épinglés manuellement ne sont jamais évincés automatiquement.
        </Text>
        <View style={s.toolbar}>
          <Text style={s.muted}>Quota maximum :</Text>
          {QUOTA_PRESETS.map(([bytes, label]) => (
            <Button
              key={bytes}
              label={label}
              active={currentQuota === bytes}
              onPress={() => onChangeConfig({ max_cache_bytes: bytes })}
            />
          ))}
        </View>
        <Text style={s.muted}>
          Dossier serveur configuré (POS_SIGNAGE_MEDIA_DIR) :{' '}
          {cacheStats ? (cacheStats.media_dir_configured ? 'Oui' : 'Non configuré') : 'Inconnu'}
        </Text>
      </View>

      <View style={s.card}>
        <Text style={[s.heading, { marginTop: 0 }]}>Nettoyage des orphelins non épinglés</Text>
        <Text style={s.muted}>
          Supprime uniquement les fichiers non utilisés par aucune playlist/bandeau et non épinglés.
        </Text>
        <View style={s.toolbar}>
          <Button
            label={
              confirmPurge
                ? `Confirmer purge (${purgeableIds.length} orphelin(s))`
                : `Purger le cache (${purgeableIds.length} orphelin(s))`
            }
            disabled={busy || dirty || purgeableIds.length === 0}
            danger={confirmPurge}
            onPress={() => {
              if (confirmPurge) {
                setConfirmPurge(false);
                void onPurgeCache();
              } else {
                setConfirmPurge(true);
              }
            }}
          />
          {confirmPurge && (
            <Button label="Annuler" onPress={() => setConfirmPurge(false)} />
          )}
        </View>
        {dirty && (
          <Text style={s.message}>
            Enregistrez vos modifications avant de purger le cache serveur.
          </Text>
        )}
      </View>
    </View>
  );
}

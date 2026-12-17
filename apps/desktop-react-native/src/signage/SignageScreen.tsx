import React, { useEffect, useMemo, useState } from 'react';
import { Image, ImageSourcePropType, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import {
  DeviceCredentials,
  Playlist,
  SignageAuditEntry,
  SignageAuth,
  SignageCacheStats,
  SignageConfig,
  SignageMediaAsset,
  SignageMonitor,
  SignageRuntimeStatus,
  SignageSimulationReply,
  StoreApiError,
  storeApi,
} from '../api/storeApi';
import {
  collectPurgeableMediaIds,
  collectReferencedMediaIds,
  duplicatePlaylist,
  formatByteSize,
  normalizeSignageConfig,
  runtimeStateLabel,
} from '../utils/signage';
import { BannerEditor } from './BannerEditor';
import { SignageCachePanel } from './SignageCachePanel';
import { SignageCampaignsPanel } from './SignageCampaignsPanel';
import { SignageDisplaysPanel } from './SignageDisplaysPanel';
import { SignageMediaPanel } from './SignageMediaPanel';
import { SignageSettingsPanel } from './SignageSettingsPanel';
import { Button, clock, cover, DEFAULT_SECONDS, s, StatTile } from './SignageShared';

type SignageTab =
  | 'overview'
  | 'playlists'
  | 'displays'
  | 'media'
  | 'campaigns'
  | 'cache'
  | 'settings';

const TABS: [SignageTab, string][] = [
  ['overview', 'Vue d’ensemble'],
  ['playlists', 'Playlists'],
  ['displays', 'Écrans'],
  ['media', 'Médiathèque'],
  ['campaigns', 'Campagnes'],
  ['cache', 'Cache & Hors-ligne'],
  ['settings', 'Paramètres & Audit'],
];

type SignageProps = {
  visible: boolean;
  canManage: boolean;
  organizationId?: string | null;
  storeId?: string | null;
  sessionToken?: string | null;
  device?: DeviceCredentials | null;
};

export function SignageScreen({ visible, canManage, organizationId, storeId, sessionToken, device }: SignageProps) {
  const [token, setToken] = useState('');
  const [tab, setTab] = useState<SignageTab>('overview');
  const [config, setConfig] = useState<SignageConfig | null>(null);
  const [monitors, setMonitors] = useState<SignageMonitor[]>([]);
  const [runtimeStatuses, setRuntimeStatuses] = useState<SignageRuntimeStatus[]>([]);
  const [auditEntries, setAuditEntries] = useState<SignageAuditEntry[]>([]);
  const [auditFilter, setAuditFilter] = useState('');
  const [cacheStats, setCacheStats] = useState<SignageCacheStats | null>(null);
  const [simulation, setSimulation] = useState<SignageSimulationReply | null>(null);
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmRelease, setConfirmRelease] = useState(false);

  const [queueId, setQueueId] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [playing, setPlaying] = useState(false);

  const auth: SignageAuth = useMemo(
    () => ({
      adminToken: token.trim() || undefined,
      sessionToken: sessionToken ?? undefined,
      device: device ?? undefined,
      organizationId,
      storeId,
    }),
    [token, sessionToken, device, organizationId, storeId],
  );
  const canAutoLoad = Boolean(token.trim() || (sessionToken && device));

  useEffect(() => {
    if (!canManage) setTab('overview');
  }, [canManage]);

  const playlist = config?.playlists.find((p) => p.id === selected);
  const queue = config?.playlists.find((p) => p.id === queueId);
  const track = queue?.items[index];
  const media = (id: string) => config?.media.find((m) => m.id === id);
  const seconds = (item: Playlist['items'][number]) =>
    item.duration_seconds ?? media(item.media_id)?.duration_seconds ?? DEFAULT_SECONDS;
  const length = track ? seconds(track) : 0;
  const hasConfig = config !== null;

  const referencedMediaIds = useMemo(
    () => (config ? collectReferencedMediaIds(config) : new Set<string>()),
    [config],
  );
  const purgeableCount = useMemo(
    () => (config ? collectPurgeableMediaIds(config).length : 0),
    [config],
  );

  useEffect(() => {
    if (visible && !hasConfig && sessionToken && device) {
      void run(false);
    }
  }, [visible, hasConfig, sessionToken, device?.deviceId]);

  useEffect(() => {
    if (!visible || !hasConfig) return undefined;
    let active = true;
    const refresh = () => {
      Promise.all([
        storeApi.signageMonitors(auth).catch(() => [] as SignageMonitor[]),
        storeApi.signageRuntimeStatus(auth).catch(() => [] as SignageRuntimeStatus[]),
      ]).then(([inventory, statuses]) => {
        if (!active) return;
        setMonitors(inventory);
        setRuntimeStatuses(statuses);
      });
    };
    refresh();
    const timer = setInterval(refresh, 15_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [visible, hasConfig, auth]);

  useEffect(() => {
    if (!playing) return undefined;
    const timer = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(timer);
  }, [playing]);

  function skip(step: number) {
    if (!queue?.items.length) return;
    const count = queue.items.length;
    if (!queue.repeat && step > 0 && index === count - 1) {
      setPlaying(false);
      setElapsed(length);
      return;
    }
    let next = (index + step + count) % count;
    if (queue.shuffle && count > 1) {
      next = (index + 1 + Math.floor(Math.random() * (count - 1))) % count;
    }
    setIndex(next);
    setElapsed(0);
  }

  useEffect(() => {
    if (playing && length > 0 && elapsed >= length) skip(1);
  }, [elapsed, length, playing]);

  function play(id: string, at = 0) {
    setQueueId(id);
    setIndex(at);
    setElapsed(0);
    setPlaying(true);
  }

  function change(next: Partial<SignageConfig>) {
    setConfig((c) => (c ? { ...c, ...next } : c));
    setDirty(true);
    setConfirmRelease(false);
    setMessage('');
  }

  function patchPlaylist(values: Partial<Playlist>) {
    if (!config || !selected) return;
    change({
      playlists: config.playlists.map((p) => (p.id === selected ? { ...p, ...values } : p)),
    });
  }

  function setItems(items: Playlist['items'], enabled = playlist!.enabled) {
    patchPlaylist({
      items: items.map((item, i) => ({ ...item, order: i + 1 })),
      enabled: items.length > 0 && enabled,
    });
    if (queueId === selected) {
      setPlaying(false);
      setIndex(0);
      setElapsed(0);
    }
  }

  function moveItem(from: number, step: number) {
    if (!playlist) return;
    const items = [...playlist.items];
    [items[from], items[from + step]] = [items[from + step], items[from]];
    setItems(items);
  }

  function createPlaylist() {
    if (!config) return;
    const id = `playlist-${Date.now().toString(36)}`;
    const created: Playlist = {
      id,
      name: 'Nouvelle playlist',
      enabled: false,
      repeat: true,
      shuffle: false,
      fit: 'contain',
      transition: 'fade',
      items: [],
      banners: [],
    };
    change({ playlists: [...config.playlists, created] });
    setSelected(id);
    setTab('playlists');
  }

  function duplicateActivePlaylist() {
    if (!config || !playlist) return;
    const cloned = duplicatePlaylist(
      playlist,
      config.playlists.map((p) => p.id),
    );
    change({ playlists: [...config.playlists, cloned] });
    setSelected(cloned.id);
    setTab('playlists');
    setMessage(`Playlist « ${playlist.name} » dupliquée.`);
  }

  function removePlaylist() {
    if (!config || !selected) return;
    if (config.campaigns.some((c) => c.playlist_id === selected)) {
      setMessage(
        'Une campagne utilise cette playlist. Réaffectez la campagne avant de la supprimer.',
      );
    } else {
      change({
        playlists: config.playlists.filter((p) => p.id !== selected),
        default_playlist_id:
          config.default_playlist_id === selected ? null : config.default_playlist_id,
        displays: config.displays.map((d) =>
          d.playlist_id === selected ? { ...d, playlist_id: null } : d,
        ),
      });
      if (queueId === selected) {
        setQueueId(null);
        setPlaying(false);
      }
      setSelected(null);
    }
    setConfirmDelete(false);
  }

  async function applySnapshot(
    snapshot: { revision: number; config: SignageConfig },
    note: string,
    auditActionFilter = auditFilter,
  ) {
    const normalized = normalizeSignageConfig(snapshot.config);
    setConfig(normalized);
    setRevision(snapshot.revision);
    const [inv, statuses, aud, cStats] = await Promise.all([
      storeApi.signageMonitors(auth).catch(() => [] as SignageMonitor[]),
      storeApi.signageRuntimeStatus(auth).catch(() => [] as SignageRuntimeStatus[]),
      storeApi.signageAudit(auth, auditActionFilter).catch(() => [] as SignageAuditEntry[]),
      storeApi.signageCacheStats(auth).catch(() => null),
    ]);
    setMonitors(inv);
    setRuntimeStatuses(statuses);
    setAuditEntries(aud);
    if (cStats) setCacheStats(cStats);
    setDirty(false);
    setConfirmRelease(false);
    setPlaying(false);
    setQueueId(null);
    setSelected((id) =>
      normalized.playlists.some((p) => p.id === id)
        ? id
        : (normalized.playlists[0]?.id ?? null),
    );
    setMessage(note);
  }

  async function run(save: boolean) {
    setBusy(true);
    try {
      const snapshot = save
        ? await storeApi.saveSignageConfig(auth, revision, config!)
        : await storeApi.signageConfig(auth);
      await applySnapshot(snapshot, save ? 'Modifications enregistrées.' : '');
    } catch (err) {
      const status = err instanceof StoreApiError ? err.status : undefined;
      setMessage(
        status === 401
          ? 'Jeton administrateur ou session refusée.'
          : status === 409
            ? 'La configuration a changé sur un autre poste. Rechargez avant d’enregistrer.'
            : status === 422
              ? err instanceof StoreApiError
                ? err.message
                : 'Configuration refusée : vérifiez les noms, quotas, dates et clonages.'
              : err instanceof Error
                ? err.message
                : 'Erreur inconnue.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function refreshMonitors() {
    setBusy(true);
    try {
      const [inv, statuses] = await Promise.all([
        storeApi.signageMonitors(auth),
        storeApi.signageRuntimeStatus(auth).catch(() => [] as SignageRuntimeStatus[]),
      ]);
      setMonitors(inv);
      setRuntimeStatuses(statuses);
      setMessage('Inventaire et état temps réel des écrans actualisés.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Inventaire des écrans indisponible.');
    } finally {
      setBusy(false);
    }
  }

  async function refreshCacheStats() {
    setBusy(true);
    try {
      const stats = await storeApi.signageCacheStats(auth);
      setCacheStats(stats);
      setMessage('Statistiques du cache média actualisées.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Stats cache indisponibles.');
    } finally {
      setBusy(false);
    }
  }

  async function filterAudit(actionPrefix: string) {
    setAuditFilter(actionPrefix);
    setBusy(true);
    try {
      const aud = await storeApi.signageAudit(auth, actionPrefix);
      setAuditEntries(aud);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Journal indisponible.');
    } finally {
      setBusy(false);
    }
  }

  async function releaseScreens() {
    setBusy(true);
    try {
      const snapshot = await storeApi.releaseSignageScreens(auth);
      await applySnapshot(snapshot, 'Arrêt d’urgence effectué : écrans libérés.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Libération impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function runSimulation(timestampUnix?: number) {
    if (!config) return;
    setBusy(true);
    try {
      const reply = await storeApi.simulateSignage(auth, {
        timestamp_unix: timestampUnix,
        config,
      });
      setSimulation(reply);
      setMessage(
        `Simulation calculée pour ${new Date(reply.unix_seconds * 1000).toISOString()} (${reply.timezone}).`,
      );
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Simulation impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function importFolder() {
    setBusy(true);
    try {
      const added = await storeApi.importSignageMedia(auth);
      await run(false);
      setMessage(added ? `${added} média(s) importé(s).` : 'Aucun nouveau média dans le dossier.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Import impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function uploadMedia(payload: {
    filename: string;
    data_base64: string;
    duration_seconds?: number;
    pinned: boolean;
  }): Promise<boolean> {
    setBusy(true);
    try {
      const reply = await storeApi.uploadSignageMedia(auth, payload);
      await applySnapshot(
        reply.snapshot,
        reply.added
          ? `Média « ${reply.asset.id} » téléversé et mis en cache.`
          : `Média déjà présent sous « ${reply.asset.id} ».`,
      );
      return true;
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Téléversement impossible.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function toggleMediaPin(mediaId: string, pinned: boolean) {
    setBusy(true);
    try {
      const snapshot = await storeApi.setSignageMediaPin(auth, mediaId, pinned);
      await applySnapshot(
        snapshot,
        pinned
          ? `Média « ${mediaId} » épinglé pour la lecture hors-ligne.`
          : `Média « ${mediaId} » désépinglé.`,
      );
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Modification impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function deleteMedia(mediaId: string) {
    setBusy(true);
    try {
      const snapshot = await storeApi.deleteSignageMedia(auth, mediaId);
      await applySnapshot(snapshot, `Média « ${mediaId} » supprimé.`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Suppression impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function purgeCache() {
    setBusy(true);
    try {
      const reply = await storeApi.purgeSignageCache(auth);
      await applySnapshot(
        reply.snapshot,
        `Cache purgé : ${reply.removed_media_count} média(s) et ${reply.removed_files_count} fichier(s) supprimé(s).`,
      );
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Purge impossible.');
    } finally {
      setBusy(false);
    }
  }

  const guardedImageSource = (sha: string): ImageSourcePropType | null => {
    if (!/^[0-9a-f]{64}$/i.test(sha)) return null;
    return storeApi.signageMediaSource(auth, sha);
  };

  function thumbnail(id: string) {
    const asset = media(id);
    const src = asset?.kind === 'image' ? guardedImageSource(asset.content_sha256) : null;
    return src ? (
      <Image source={src} accessibilityIgnoresInvertColors style={s.thumb} />
    ) : (
      <View style={[s.thumb, s.rowActive]}>
        <Text style={s.text}>{asset?.kind === 'video' ? '▶' : '•'}</Text>
      </View>
    );
  }

  if (!visible) return null;

  if (!config) {
    return (
      <View style={[s.root, s.login]}>
        <Text style={s.title}>Affichage dynamique multi-écrans</Text>
        <Text style={s.muted}>
          {sessionToken && device
            ? 'Session magasin active — ouvrez la console pour piloter écrans, playlists et campagnes.'
            : 'Connectez-vous avec un compte autorisé : Owner/Admin pour administrer, Gérant pour consulter, ou utilisez le jeton administrateur local.'}
        </Text>
        <TextInput
          style={s.input}
          value={token}
          onChangeText={setToken}
          secureTextEntry
          accessibilityLabel="Jeton administrateur local (optionnel si connecté)"
          placeholder="Jeton administrateur local (optionnel)"
          placeholderTextColor="#a7a7b3"
        />
        <Button
          label={busy ? 'Chargement…' : 'Ouvrir la console d’affichage'}
          disabled={busy || !canAutoLoad}
          active
          onPress={() => void run(false)}
        />
        {!!message && <Text style={s.message}>{message}</Text>}
      </View>
    );
  }

  const playingCount = runtimeStatuses.filter((st) => st.state === 'playing').length;
  const errorCount = runtimeStatuses.filter(
    (st) =>
      st.state === 'display_missing' ||
      st.state === 'media_missing' ||
      st.state === 'decoder_error' ||
      st.state === 'degraded',
  ).length;
  const publishedCampaigns = config.campaigns.filter(
    (c) => (c.status ?? 'published') === 'published' && c.enabled,
  ).length;

  return (
    <View style={s.root}>
      <View style={s.columns}>
        {canManage && (
        <ScrollView style={s.library}>
          <Text style={[s.heading, { marginTop: 0 }]}>Playlists ({config.playlists.length})</Text>
          {canManage && (
            <View style={{ gap: 6, marginBottom: 10 }}>
              <Button label="+ Nouvelle playlist" active onPress={createPlaylist} />
              {playlist && (
                <Button label="Dupliquer la sélection" onPress={duplicateActivePlaylist} />
              )}
            </View>
          )}
          {config.playlists.map((p) => (
            <Pressable
              key={p.id}
              accessibilityRole="button"
              accessibilityState={{ selected: p.id === selected }}
              onPress={() => {
                setSelected(p.id);
                setConfirmDelete(false);
                if (tab === 'overview') setTab('playlists');
              }}
              style={[s.row, p.id === selected && s.rowActive]}
            >
              <View style={[s.thumb, { backgroundColor: cover(p.id) }]}>
                <Text style={s.text}>{p.name.slice(0, 1).toUpperCase()}</Text>
              </View>
              <View style={s.grow}>
                <Text numberOfLines={1} style={s.text}>
                  {p.name}
                </Text>
                <Text style={s.muted}>
                  {p.items.length} média(s)
                  {config.default_playlist_id === p.id ? ' · Défaut' : ''}
                </Text>
              </View>
            </Pressable>
          ))}
        </ScrollView>
        )}

        <ScrollView style={s.grow} contentContainerStyle={s.main}>
          {canManage && (
          <View style={s.toolbar}>
            <Button
              label={config.enabled ? 'Diffusion : Active' : 'Diffusion : Coupée'}
              active={config.enabled}
              onPress={() => change({ enabled: !config.enabled })}
            />
            <Button
              label={busy ? 'Enregistrement…' : dirty ? 'Enregistrer *' : 'Enregistré'}
              active={dirty}
              disabled={busy || !dirty}
              onPress={() => void run(true)}
            />
            <Button
              label={dirty ? 'Annuler' : 'Recharger'}
              disabled={busy}
              onPress={() => void run(false)}
            />
            <Button
              label={confirmRelease ? 'Confirmer libération d’urgence' : 'Libérer les écrans'}
              disabled={busy || !config.enabled}
              danger={confirmRelease}
              onPress={() => {
                if (confirmRelease) {
                  void releaseScreens();
                } else {
                  setConfirmRelease(true);
                }
              }}
            />
            <Text style={s.muted}>
              r{revision} · {config.timezone}
            </Text>
          </View>
          )}

          {!canManage && (
            <Text style={s.muted}>Mode supervision — consultation en lecture seule.</Text>
          )}
          <View style={s.tabsBar}>
            {TABS.filter(([key]) => canManage || key === 'overview').map(([key, label]) => (
              <Button
                key={key}
                label={label}
                active={tab === key}
                onPress={() => setTab(key)}
              />
            ))}
          </View>

          {!!message && (
            <Text accessibilityLiveRegion="polite" style={s.message}>
              {message}
            </Text>
          )}

          {tab === 'overview' && (
            <View style={{ gap: 12 }}>
              <View style={s.statRow}>
                <StatTile
                  label="État général"
                  value={config.enabled ? 'En diffusion' : 'Arrêté'}
                  tone={config.enabled ? 'ok' : 'warn'}
                />
                <StatTile
                  label="Écrans Windows détectés"
                  value={String(monitors.length)}
                />
                <StatTile
                  label="Écrans en lecture"
                  value={`${playingCount} / ${config.displays.filter((d) => d.enabled).length}`}
                  tone={errorCount > 0 ? 'err' : playingCount > 0 ? 'ok' : undefined}
                />
                <StatTile
                  label="Campagnes publiées"
                  value={`${publishedCampaigns} / ${config.campaigns.length}`}
                />
                <StatTile
                  label="Médiathèque & orphelins"
                  value={`${config.media.filter((m) => m.enabled).length} (${purgeableCount} orph.)`}
                />
                <StatTile
                  label="Cache serveur"
                  value={cacheStats ? formatByteSize(cacheStats.total_bytes) : '—'}
                />
              </View>

              <View style={s.card}>
                <View style={s.toolbar}>
                  <Text style={[s.heading, { marginTop: 0, flex: 1 }]}>
                    Supervision temps réel par écran
                  </Text>
                  {canManage && <Button label="Gérer les écrans" onPress={() => setTab('displays')} />}
                </View>
                {config.displays.length === 0 ? (
                  <Text style={s.muted}>Aucun écran configuré.</Text>
                ) : (
                  config.displays.map((d) => {
                    const st = runtimeStatuses.find((x) => x.display_id === d.id);
                    const isErr =
                      st &&
                      (st.state === 'display_missing' ||
                        st.state === 'media_missing' ||
                        st.state === 'decoder_error' ||
                        st.state === 'degraded');
                    return (
                      <View key={d.id} style={s.subCard}>
                        <Text style={isErr ? s.errorText : s.text}>
                          {d.label} · {st ? runtimeStateLabel(st.state) : 'Hors ligne'}
                          {d.clone_from_display_id ? ` · Clone de ${d.clone_from_display_id}` : ''}
                        </Text>
                        <Text style={s.muted}>
                          Mode : {d.window_mode ?? 'borderless_fullscreen'} · Cadrage : {d.fit}
                          {st?.last_error ? ` · Alerte : ${st.last_error}` : ''}
                        </Text>
                      </View>
                    );
                  })
                )}
              </View>

              {auditEntries.length > 0 && (
                <View style={s.card}>
                  <View style={s.toolbar}>
                    <Text style={[s.heading, { marginTop: 0, flex: 1 }]}>
                      Derniers événements ({auditEntries.slice(0, 5).length})
                    </Text>
                    {canManage && <Button label="Voir tout le journal" onPress={() => setTab('settings')} />}
                  </View>
                  {auditEntries.slice(0, 5).map((entry) => (
                    <Text key={entry.id} style={s.muted}>
                      r{entry.config_revision} · {entry.action} · {entry.actor_id} · {entry.occurred_at}
                    </Text>
                  ))}
                </View>
              )}
            </View>
          )}

          {canManage && tab === 'playlists' && (
            <>
              {!playlist ? (
                <View style={s.card}>
                  <Text style={s.muted}>Créez ou sélectionnez une playlist dans la colonne de gauche.</Text>
                </View>
              ) : (
                <View style={{ gap: 12 }}>
                  <View style={[s.hero, { backgroundColor: cover(playlist.id) }]}>
                    <TextInput
                      style={s.name}
                      value={playlist.name}
                      onChangeText={(name: string) => patchPlaylist({ name })}
                      accessibilityLabel="Nom de la playlist"
                    />
                    <Text style={s.text}>
                      {playlist.items.length} média(s) · durée totale{' '}
                      {clock(playlist.items.reduce((n, i) => n + seconds(i), 0))}
                    </Text>
                  </View>

                  <View style={s.toolbar}>
                    <Button
                      label="Lire l’aperçu"
                      active
                      disabled={!playlist.items.length}
                      onPress={() => play(playlist.id)}
                    />
                    <Button
                      label="Aléatoire"
                      active={playlist.shuffle}
                      onPress={() => patchPlaylist({ shuffle: !playlist.shuffle })}
                    />
                    <Button
                      label="Répéter"
                      active={playlist.repeat}
                      onPress={() => patchPlaylist({ repeat: !playlist.repeat })}
                    />
                    <Button
                      label={`Transition : ${playlist.transition === 'fade' ? 'Fondu' : 'Coupe'}`}
                      active={playlist.transition === 'fade'}
                      onPress={() =>
                        patchPlaylist({
                          transition: playlist.transition === 'fade' ? 'cut' : 'fade',
                        })
                      }
                    />
                    {(['contain', 'cover', 'stretch'] as const).map((fit) => (
                      <Button
                        key={fit}
                        label={`Cadrage : ${fit}`}
                        active={playlist.fit === fit}
                        onPress={() => patchPlaylist({ fit })}
                      />
                    ))}
                    <Button
                      label="Playlist par défaut"
                      active={config.default_playlist_id === playlist.id}
                      onPress={() => change({ default_playlist_id: playlist.id })}
                    />
                    <Button
                      label={confirmDelete ? 'Confirmer suppression' : 'Supprimer playlist'}
                      danger={confirmDelete}
                      onPress={confirmDelete ? removePlaylist : () => setConfirmDelete(true)}
                    />
                  </View>

                  <View style={s.card}>
                    <View style={s.toolbar}>
                      <Text style={[s.heading, { marginTop: 0, flex: 1 }]}>
                        Éléments de la playlist ({playlist.items.length})
                      </Text>
                      <Button label="Ajouter depuis la médiathèque" onPress={() => setTab('media')} />
                    </View>
                    {playlist.items.length === 0 && (
                      <Text style={s.muted}>
                        Playlist vide. Ajoutez des médias depuis l’onglet Médiathèque.
                      </Text>
                    )}
                    {playlist.items.map((item, i) => {
                      const current = queueId === playlist.id && index === i;
                      return (
                        <View key={`${item.media_id}-${item.order}-${i}`} style={[s.row, current && s.rowActive]}>
                          <Button
                            label={current && playing ? '❚❚' : String(i + 1)}
                            a11y={`Lire le média ${i + 1}`}
                            onPress={() =>
                              current && playing ? setPlaying(false) : play(playlist.id, i)
                            }
                          />
                          {thumbnail(item.media_id)}
                          <View style={s.grow}>
                            <Text numberOfLines={1} style={s.text}>
                              {item.media_id}
                            </Text>
                            <Text style={s.muted}>
                              {media(item.media_id)?.kind === 'video' ? 'Vidéo' : 'Image'}
                            </Text>
                          </View>
                          <Button
                            label="−5 s"
                            disabled={seconds(item) <= 5}
                            onPress={() =>
                              setItems(
                                playlist.items.map((x, n) =>
                                  n === i ? { ...x, duration_seconds: seconds(x) - 5 } : x,
                                ),
                              )
                            }
                          />
                          <Text style={s.time}>{clock(seconds(item))}</Text>
                          <Button
                            label="+5 s"
                            onPress={() =>
                              setItems(
                                playlist.items.map((x, n) =>
                                  n === i ? { ...x, duration_seconds: seconds(x) + 5 } : x,
                                ),
                              )
                            }
                          />
                          <Button
                            label="↑"
                            a11y="Monter"
                            disabled={i === 0}
                            onPress={() => moveItem(i, -1)}
                          />
                          <Button
                            label="↓"
                            a11y="Descendre"
                            disabled={i === playlist.items.length - 1}
                            onPress={() => moveItem(i, 1)}
                          />
                          <Button
                            label="Retirer"
                            onPress={() => setItems(playlist.items.filter((_, n) => n !== i))}
                          />
                        </View>
                      );
                    })}
                  </View>

                  <BannerEditor
                    banners={playlist.banners ?? []}
                    logos={config.media
                      .filter((m) => m.enabled && m.kind === 'image')
                      .map((m) => m.id)}
                    source={(id) => guardedImageSource(media(id)?.content_sha256 ?? '')}
                    preview={
                      playlist.items.find((item) => media(item.media_id)?.kind === 'image')
                        ?.media_id ?? null
                    }
                    reducedMotion={Boolean(config.reduced_motion)}
                    onChange={(banners) => patchPlaylist({ banners })}
                  />
                </View>
              )}
            </>
          )}

          {canManage && tab === 'displays' && (
            <SignageDisplaysPanel
              config={config}
              activePlaylist={playlist}
              monitors={monitors}
              runtimeStatuses={runtimeStatuses}
              busy={busy}
              onRefreshMonitors={() => void refreshMonitors()}
              onChangeConfig={change}
              onMessage={setMessage}
            />
          )}

          {canManage && tab === 'media' && (
            <SignageMediaPanel
              config={config}
              activePlaylist={playlist}
              referencedMediaIds={referencedMediaIds}
              busy={busy}
              dirty={dirty}
              imageSource={guardedImageSource}
              onImportFolder={() => void importFolder()}
              onUploadMedia={uploadMedia}
              onTogglePin={(id, pinned) => void toggleMediaPin(id, pinned)}
              onDeleteMedia={(id) => void deleteMedia(id)}
              onAddToPlaylist={(asset: SignageMediaAsset, dur: number) => {
                if (!playlist) return;
                setItems(
                  [
                    ...playlist.items,
                    { media_id: asset.id, order: 0, duration_seconds: dur },
                  ],
                  playlist.items.length ? playlist.enabled : true,
                );
                setMessage(`« ${asset.id} » ajouté à « ${playlist.name} ».`);
              }}
              onMessage={setMessage}
            />
          )}

          {canManage && tab === 'campaigns' && (
            <SignageCampaignsPanel
              config={config}
              activePlaylist={playlist}
              simulation={simulation}
              busy={busy}
              onChangeConfig={change}
              onSimulate={(ts) => void runSimulation(ts)}
              onMessage={setMessage}
            />
          )}

          {canManage && tab === 'cache' && (
            <SignageCachePanel
              config={config}
              cacheStats={cacheStats}
              runtimeStatuses={runtimeStatuses}
              busy={busy}
              dirty={dirty}
              onRefreshCacheStats={() => void refreshCacheStats()}
              onPurgeCache={purgeCache}
              onChangeConfig={change}
            />
          )}

          {canManage && tab === 'settings' && (
            <SignageSettingsPanel
              config={config}
              auditEntries={auditEntries}
              auditFilter={auditFilter}
              busy={busy}
              onChangeConfig={change}
              onFilterAudit={(prefix) => void filterAudit(prefix)}
            />
          )}
        </ScrollView>
      </View>

      <View style={s.player}>
        {track && thumbnail(track.media_id)}
        <View style={s.nowPlaying}>
          <Text numberOfLines={1} style={s.text}>
            {track ? track.media_id : 'Aucune lecture'}
          </Text>
          <Text numberOfLines={1} style={s.muted}>
            {queue ? `Aperçu : ${queue.name}` : 'Aperçu sur ce poste uniquement'}
          </Text>
        </View>
        <Button label="⏮" a11y="Précédent" disabled={!track} onPress={() => skip(-1)} />
        <Button
          label={playing ? '❚❚' : '▶'}
          a11y={playing ? 'Pause' : 'Lecture'}
          active
          disabled={!track}
          onPress={() => setPlaying(!playing)}
        />
        <Button label="⏭" a11y="Suivant" disabled={!track} onPress={() => skip(1)} />
        <Text style={s.time}>{clock(elapsed)}</Text>
        <View style={s.progress}>
          <View
            style={[
              s.progressFill,
              { width: `${length ? Math.min(100, (elapsed / length) * 100) : 0}%` },
            ]}
          />
        </View>
        <Text style={s.time}>{clock(length)}</Text>
      </View>
    </View>
  );
}

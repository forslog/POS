import React, { useEffect, useMemo, useState } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleProp,
  StyleSheet,
  Text,
  TextInput,
  View,
  ViewStyle,
} from 'react-native';
import {
  DeviceCredentials,
  Playlist,
  SignageAuditEntry,
  SignageAuth,
  SignageConfig,
  SignageMonitor,
  SignageRuntimeStatus,
  SignageSimulationReply,
  StoreApiError,
  storeApi,
} from '../api/storeApi';
import {
  collectReferencedMediaIds,
  formatHhMm,
  formatUnixToDateInput,
  parseDateInputToUnix,
  parseHhMm,
  parseSimulationTimestamp,
  runtimeStateLabel,
} from '../utils/signage';
import { BannerEditor } from './BannerEditor';

const DEFAULT_SECONDS = 10;
const COVERS = ['#3158c9', '#8a3ffc', '#007d79', '#b8470f', '#9f1853'];
const WEEKDAYS: [number, string][] = [
  [1, 'Lun'],
  [2, 'Mar'],
  [3, 'Mer'],
  [4, 'Jeu'],
  [5, 'Ven'],
  [6, 'Sam'],
  [7, 'Dim'],
];
const cover = (id: string) =>
  COVERS[[...id].reduce((n, c) => n + c.charCodeAt(0), 0) % COVERS.length];
const clock = (s: number) =>
  `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

type ButtonProps = {
  label: string;
  onPress: () => void;
  a11y?: string;
  disabled?: boolean;
  active?: boolean;
  style?: StyleProp<ViewStyle>;
};

function Button({ label, onPress, a11y, disabled, active, style }: ButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      accessibilityState={{ disabled, selected: active }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }: { pressed: boolean }) => [
        s.button,
        active && s.buttonActive,
        style,
        pressed && s.pressed,
        disabled && s.disabled,
      ]}
    >
      <Text style={s.text}>{label}</Text>
    </Pressable>
  );
}

type SignageProps = {
  visible: boolean;
  sessionToken?: string | null;
  device?: DeviceCredentials | null;
};

export function SignageScreen({ visible, sessionToken, device }: SignageProps) {
  const [token, setToken] = useState('');
  const [config, setConfig] = useState<SignageConfig | null>(null);
  const [monitors, setMonitors] = useState<SignageMonitor[]>([]);
  const [runtimeStatuses, setRuntimeStatuses] = useState<SignageRuntimeStatus[]>([]);
  const [auditEntries, setAuditEntries] = useState<SignageAuditEntry[]>([]);
  const [simulation, setSimulation] = useState<SignageSimulationReply | null>(null);
  const [simulationInput, setSimulationInput] = useState('');
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [editingCampaignId, setEditingCampaignId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmRelease, setConfirmRelease] = useState(false);
  const [confirmPurge, setConfirmPurge] = useState(false);
  const [queueId, setQueueId] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [playing, setPlaying] = useState(false);

  const [newCampaignName, setNewCampaignName] = useState('');
  const [newCampaignPriority, setNewCampaignPriority] = useState('10');
  const [newWinWeekday, setNewWinWeekday] = useState(1);
  const [newWinStart, setNewWinStart] = useState('08:00');
  const [newWinEnd, setNewWinEnd] = useState('20:00');

  const [editWinWeekday, setEditWinWeekday] = useState(1);
  const [editWinStart, setEditWinStart] = useState('09:00');
  const [editWinEnd, setEditWinEnd] = useState('18:00');

  const [showUploadForm, setShowUploadForm] = useState(false);
  const [uploadFilename, setUploadFilename] = useState('');
  const [uploadDuration, setUploadDuration] = useState('10');
  const [uploadBase64, setUploadBase64] = useState('');

  const auth: SignageAuth = useMemo(
    () => ({
      adminToken: token.trim() || undefined,
      sessionToken: sessionToken ?? undefined,
      device: device ?? undefined,
    }),
    [token, sessionToken, device],
  );
  const canAutoLoad = Boolean(token.trim() || (sessionToken && device));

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
  const unreferencedCount = useMemo(
    () =>
      config
        ? config.media.filter((m) => !referencedMediaIds.has(m.id)).length
        : 0,
    [config, referencedMediaIds],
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
    const timer = setInterval(refresh, 15000);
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
    if (playing && elapsed >= length) skip(1);
  }, [elapsed, playing]);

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
    setConfirmPurge(false);
    setMessage('');
  }

  function patch(values: Partial<Playlist>) {
    if (!config) return;
    change({
      playlists: config.playlists.map((p) => (p.id === selected ? { ...p, ...values } : p)),
    });
  }

  function patchCampaign(
    campaignId: string,
    updater: (c: SignageConfig['campaigns'][number]) => SignageConfig['campaigns'][number],
  ) {
    if (!config) return;
    change({
      campaigns: config.campaigns.map((c) => (c.id === campaignId ? updater(c) : c)),
    });
  }

  function assignMonitor(monitor: SignageMonitor) {
    if (!playlist || !config) return;
    const existing = config.displays.find(
      (display) =>
        typeof display.selector === 'object' &&
        display.selector.device_path === monitor.device_path,
    );
    if (existing) {
      change({
        displays: config.displays.map((display) =>
          display.id === existing.id
            ? { ...display, enabled: true, playlist_id: playlist.id }
            : display,
        ),
      });
      return;
    }
    change({
      displays: [
        ...config.displays,
        {
          id: `display-${Date.now().toString(36)}`,
          label: monitor.label,
          selector: { device_path: monitor.device_path },
          enabled: true,
          playlist_id: playlist.id,
          fit: playlist.fit,
          audio_enabled: false,
          muted: true,
          priority: 0,
        },
      ],
    });
  }

  async function refreshMonitors() {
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
    }
  }

  function setItems(items: Playlist['items'], enabled = playlist!.enabled) {
    patch({
      items: items.map((item, i) => ({ ...item, order: i + 1 })),
      enabled: items.length > 0 && enabled,
    });
    if (queueId === selected) {
      setPlaying(false);
      setIndex(0);
      setElapsed(0);
    }
  }

  function move(from: number, step: number) {
    const items = [...playlist!.items];
    [items[from], items[from + step]] = [items[from + step], items[from]];
    setItems(items);
  }

  function create() {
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
    change({ playlists: [...config!.playlists, created] });
    setSelected(id);
  }

  function remove() {
    if (config!.campaigns.some((c) => c.playlist_id === selected)) {
      setMessage(
        'Une campagne utilise cette playlist. Retirez-la de la campagne avant de la supprimer.',
      );
    } else {
      change({
        playlists: config!.playlists.filter((p) => p.id !== selected),
        default_playlist_id:
          config!.default_playlist_id === selected ? null : config!.default_playlist_id,
        displays: config!.displays.map((d) =>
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

  function addCampaign() {
    if (!config || !playlist) return;
    const name = newCampaignName.trim();
    if (!name) {
      setMessage('Saisissez un nom de campagne.');
      return;
    }
    const priority = Number.parseInt(newCampaignPriority, 10) || 10;
    const startSec = parseHhMm(newWinStart);
    const endSec = parseHhMm(newWinEnd);
    const windows =
      startSec !== null && endSec !== null && startSec !== endSec
        ? [{ weekday: newWinWeekday, start_second: startSec, end_second: endSec }]
        : [];
    const createdId = `camp-${Date.now().toString(36)}`;
    change({
      campaigns: [
        ...config.campaigns,
        {
          id: createdId,
          name,
          priority,
          enabled: true,
          starts_at_unix: null,
          ends_at_unix: null,
          windows,
          display_ids: [],
          playlist_id: playlist.id,
        },
      ],
    });
    setEditingCampaignId(createdId);
    setNewCampaignName('');
  }

  async function applySnapshot(snapshot: { revision: number; config: SignageConfig }, note: string) {
    setConfig(snapshot.config);
    setRevision(snapshot.revision);
    const [inv, statuses, aud] = await Promise.all([
      storeApi.signageMonitors(auth).catch(() => [] as SignageMonitor[]),
      storeApi.signageRuntimeStatus(auth).catch(() => [] as SignageRuntimeStatus[]),
      storeApi.signageAudit(auth).catch(() => [] as SignageAuditEntry[]),
    ]);
    setMonitors(inv);
    setRuntimeStatuses(statuses);
    setAuditEntries(aud);
    setDirty(false);
    setConfirmRelease(false);
    setConfirmPurge(false);
    setPlaying(false);
    setQueueId(null);
    setSelected((id) =>
      snapshot.config.playlists.some((p) => p.id === id)
        ? id
        : (snapshot.config.playlists[0]?.id ?? null),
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
            ? 'La configuration a changé sur un autre poste. Rechargez, puis refaites vos modifications.'
            : status === 422
              ? 'Configuration refusée : vérifiez les noms, durées et horaires.'
              : err instanceof Error
                ? err.message
                : 'Erreur inconnue.',
      );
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

  async function runSimulation(useCustomTimestamp: boolean) {
    if (!config) return;
    let timestampUnix: number | undefined;
    if (useCustomTimestamp) {
      const parsed = parseSimulationTimestamp(simulationInput);
      if (parsed === null) {
        setMessage('Format de date invalide. Exemple : 2026-12-19 14:30 ou ISO UTC.');
        return;
      }
      timestampUnix = parsed;
    }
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

  async function uploadMedia() {
    const filename = uploadFilename.trim();
    const b64 = uploadBase64.trim();
    if (!filename || !b64) {
      setMessage('Saisissez un nom de fichier et un contenu base64.');
      return;
    }
    const parsedDuration = Number.parseInt(uploadDuration, 10);
    setBusy(true);
    try {
      const reply = await storeApi.uploadSignageMedia(auth, {
        filename,
        data_base64: b64,
        duration_seconds: Number.isFinite(parsedDuration) && parsedDuration > 0 ? parsedDuration : undefined,
      });
      await applySnapshot(
        reply.snapshot,
        reply.added
          ? `Média "${reply.asset.id}" téléversé et mis en cache.`
          : `Média déjà présent sous "${reply.asset.id}".`,
      );
      setUploadFilename('');
      setUploadBase64('');
      setShowUploadForm(false);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Téléversement impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function deleteMedia(mediaId: string) {
    setBusy(true);
    try {
      const snapshot = await storeApi.deleteSignageMedia(auth, mediaId);
      await applySnapshot(snapshot, `Média "${mediaId}" supprimé.`);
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
        `Cache purgé : ${reply.removed_media_count} média(s) orphelin(s) et ${reply.removed_files_count} fichier(s) supprimé(s).`,
      );
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Purge impossible.');
    } finally {
      setBusy(false);
    }
  }

  function thumbnail(id: string) {
    const asset = media(id);
    return asset?.kind === 'image' ? (
      <Image
        source={storeApi.signageMediaSource(auth, asset.content_sha256)}
        accessibilityIgnoresInvertColors
        style={s.thumb}
      />
    ) : (
      <View style={[s.thumb, s.rowActive]}>
        <Text style={s.text}>▶</Text>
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
            ? 'Session magasin active — cliquez pour charger la configuration.'
            : 'Connectez-vous avec un compte store.manage ou saisissez le jeton administrateur local.'}
        </Text>
        <TextInput
          style={s.input}
          value={token}
          onChangeText={(txt: string) => setToken(txt)}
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

  const secondary = config.displays.find((d) => d.selector === 'any_secondary');
  const primary = config.displays.find((d) => d.selector === 'primary');
  const playingCount = runtimeStatuses.filter((st) => st.state === 'playing').length;
  const errorCount = runtimeStatuses.filter(
    (st) => st.state === 'display_missing' || st.state === 'media_missing' || st.state === 'decoder_error',
  ).length;

  return (
    <View style={s.root}>
      <View style={s.columns}>
        <ScrollView style={s.library}>
          <Text style={s.heading}>Vos playlists</Text>
          <Button label="Créer une playlist" onPress={create} />
          {config.playlists.map((p) => (
            <Pressable
              key={p.id}
              accessibilityRole="button"
              accessibilityState={{ selected: p.id === selected }}
              onPress={() => {
                setSelected(p.id);
                setConfirmDelete(false);
              }}
              style={[s.row, p.id === selected && s.rowActive]}
            >
              <View style={[s.thumb, { backgroundColor: cover(p.id) }]}>
                <Text style={s.text}>{p.name.slice(0, 1)}</Text>
              </View>
              <View style={s.grow}>
                <Text numberOfLines={1} style={s.text}>
                  {p.name}
                </Text>
                <Text style={s.muted}>{p.items.length} média(s)</Text>
              </View>
            </Pressable>
          ))}
        </ScrollView>

        <ScrollView style={s.grow} contentContainerStyle={s.main}>
          <View style={s.toolbar}>
            <Button
              label={config.enabled ? 'Affichage activé' : 'Affichage désactivé'}
              active={config.enabled}
              onPress={() => change({ enabled: !config.enabled })}
            />
            <Button
              label={busy ? 'Enregistrement…' : 'Enregistrer'}
              disabled={busy || !dirty}
              onPress={() => void run(true)}
            />
            <Button
              label={dirty ? 'Annuler les modifications' : 'Recharger'}
              disabled={busy}
              onPress={() => void run(false)}
            />
            <Button
              label={confirmRelease ? 'Confirmer libération d’urgence' : 'Libérer les écrans'}
              disabled={busy || !config.enabled}
              style={confirmRelease ? s.buttonDanger : undefined}
              onPress={() => {
                if (confirmRelease) {
                  void releaseScreens();
                } else {
                  setConfirmRelease(true);
                }
              }}
            />
          </View>
          <View style={s.toolbar}>
            <Text style={s.muted}>Fuseau horaire : </Text>
            <TextInput
              style={[s.input, { width: 220, paddingVertical: 6 }]}
              value={config.timezone}
              onChangeText={(tz: string) => change({ timezone: tz })}
              accessibilityLabel="Fuseau horaire IANA"
              placeholder="Africa/Algiers"
              placeholderTextColor="#a7a7b3"
            />
            <Text style={s.muted}>
              Révision r{revision} · Supervision : {playingCount} en lecture
              {errorCount > 0 ? ` · ${errorCount} alerte(s)` : ''}
            </Text>
          </View>
          {!!message && (
            <Text accessibilityLiveRegion="polite" style={s.message}>
              {message}
            </Text>
          )}
          {!playlist ? (
            <Text style={s.muted}>Créez ou choisissez une playlist.</Text>
          ) : (
            <>
              <View style={[s.hero, { backgroundColor: cover(playlist.id) }]}>
                <TextInput
                  style={s.name}
                  value={playlist.name}
                  onChangeText={(name: string) => patch({ name })}
                  accessibilityLabel="Nom de la playlist"
                />
                <Text style={s.text}>
                  {playlist.items.length} média(s), durée{' '}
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
                  onPress={() => patch({ shuffle: !playlist.shuffle })}
                />
                <Button
                  label="Répéter"
                  active={playlist.repeat}
                  onPress={() => patch({ repeat: !playlist.repeat })}
                />
                <Button
                  label={`Transition : ${playlist.transition === 'fade' ? 'Fondu' : 'Coupe'}`}
                  active={playlist.transition === 'fade'}
                  onPress={() =>
                    patch({ transition: playlist.transition === 'fade' ? 'cut' : 'fade' })
                  }
                />
                {(['contain', 'cover', 'stretch'] as const).map((fit) => (
                  <Button
                    key={fit}
                    label={`Cadrage : ${fit}`}
                    active={playlist.fit === fit}
                    onPress={() => patch({ fit })}
                  />
                ))}
                <Button
                  label="Playlist par défaut"
                  active={config.default_playlist_id === playlist.id}
                  onPress={() => change({ default_playlist_id: playlist.id })}
                />
                <Button
                  label={confirmDelete ? 'Confirmer la suppression' : 'Supprimer'}
                  onPress={confirmDelete ? remove : () => setConfirmDelete(true)}
                />
              </View>

              <Text style={s.heading}>Diffuser sur ({config.displays.length} écran(s))</Text>
              <View style={s.toolbar}>
                {!primary && (
                  <Button
                    label="Ajouter l’écran principal"
                    onPress={() =>
                      change({
                        displays: [
                          ...config.displays,
                          {
                            id: 'primary',
                            label: 'Écran principal',
                            selector: 'primary',
                            enabled: true,
                            playlist_id: playlist.id,
                            fit: playlist.fit,
                            audio_enabled: false,
                            muted: true,
                            priority: 0,
                          },
                        ],
                      })
                    }
                  />
                )}
                {!secondary && (
                  <Button
                    label="Ajouter l’écran secondaire"
                    onPress={() =>
                      change({
                        displays: [
                          ...config.displays,
                          {
                            id: 'secondary',
                            label: 'Écran secondaire',
                            selector: 'any_secondary',
                            enabled: true,
                            playlist_id: playlist.id,
                            fit: playlist.fit,
                            audio_enabled: false,
                            muted: true,
                            priority: 0,
                          },
                        ],
                      })
                    }
                  />
                )}
              </View>

              {config.displays.map((d) => {
                const status = runtimeStatuses.find((st) => st.display_id === d.id);
                const hasError =
                  status &&
                  (status.state === 'display_missing' ||
                    status.state === 'media_missing' ||
                    status.state === 'decoder_error');
                return (
                  <View key={d.id} style={s.card}>
                    <View style={s.toolbar}>
                      <Button
                        label={`${d.label}${d.playlist_id === playlist.id ? ' (actif)' : ''}`}
                        active={d.playlist_id === playlist.id}
                        onPress={() =>
                          change({
                            displays: config.displays.map((x) =>
                              x.id === d.id ? { ...x, playlist_id: playlist.id } : x,
                            ),
                          })
                        }
                      />
                      <Button
                        label={d.enabled ? 'Écran actif' : 'Écran coupé'}
                        active={d.enabled}
                        onPress={() =>
                          change({
                            displays: config.displays.map((x) =>
                              x.id === d.id ? { ...x, enabled: !x.enabled } : x,
                            ),
                          })
                        }
                      />
                      <Button
                        label={d.audio_enabled && !d.muted ? 'Son activé' : 'Muet'}
                        active={d.audio_enabled && !d.muted}
                        onPress={() =>
                          change({
                            displays: config.displays.map((x) =>
                              x.id === d.id
                                ? {
                                    ...x,
                                    audio_enabled: !(x.audio_enabled && !x.muted),
                                    muted: x.audio_enabled && !x.muted,
                                  }
                                : x,
                            ),
                          })
                        }
                      />
                      {(['contain', 'cover', 'stretch'] as const).map((fit) => (
                        <Button
                          key={fit}
                          label={fit}
                          active={d.fit === fit}
                          onPress={() =>
                            change({
                              displays: config.displays.map((x) =>
                                x.id === d.id ? { ...x, fit } : x,
                              ),
                            })
                          }
                        />
                      ))}
                      <Button
                        label="Retirer écran"
                        onPress={() =>
                          change({
                            displays: config.displays.filter((x) => x.id !== d.id),
                            campaigns: config.campaigns.map((c) => ({
                              ...c,
                              display_ids: c.display_ids.filter((id) => id !== d.id),
                            })),
                          })
                        }
                      />
                    </View>
                    <Text style={hasError ? s.message : s.muted}>
                      État player :{' '}
                      {status ? runtimeStateLabel(status.state) : 'Hors ligne / non reporté'}
                      {status?.current_media_sha
                        ? ` · média ${status.current_media_sha.slice(0, 8)}`
                        : ''}
                      {status?.last_error ? ` · ${status.last_error}` : ''}
                    </Text>
                  </View>
                );
              })}

              <Text style={s.heading}>Écrans Windows détectés</Text>
              <View style={s.toolbar}>
                <Button
                  label="Actualiser l’inventaire"
                  disabled={busy}
                  onPress={() => void refreshMonitors()}
                />
                {monitors.map((monitor) => {
                  const assigned = config.displays.find(
                    (display) =>
                      typeof display.selector === 'object' &&
                      display.selector.device_path === monitor.device_path,
                  );
                  return (
                    <Button
                      key={monitor.device_path}
                      label={`${monitor.label}${monitor.primary ? ' · principal' : ''}${assigned ? ' · affecté' : ''}`}
                      active={assigned?.playlist_id === playlist.id}
                      onPress={() => assignMonitor(monitor)}
                    />
                  );
                })}
              </View>
              {monitors.length === 0 && (
                <Text style={s.muted}>
                  Aucun écran physique remonté. Le player natif doit être lancé sur ce poste pour
                  publier l’inventaire Windows.
                </Text>
              )}

              <Text style={s.heading}>Campagnes, planification & simulation</Text>
              <View style={s.card}>
                <View style={s.toolbar}>
                  <TextInput
                    style={[s.input, { width: 220 }]}
                    value={newCampaignName}
                    onChangeText={(txt: string) => setNewCampaignName(txt)}
                    placeholder="Nom campagne (ex: Promo week-end)"
                    placeholderTextColor="#a7a7b3"
                  />
                  <TextInput
                    style={[s.input, { width: 90 }]}
                    value={newCampaignPriority}
                    onChangeText={(txt: string) => setNewCampaignPriority(txt)}
                    placeholder="Priorité"
                    placeholderTextColor="#a7a7b3"
                  />
                  <TextInput
                    style={[s.input, { width: 90 }]}
                    value={newWinStart}
                    onChangeText={(txt: string) => setNewWinStart(txt)}
                    placeholder="08:00"
                    placeholderTextColor="#a7a7b3"
                  />
                  <TextInput
                    style={[s.input, { width: 90 }]}
                    value={newWinEnd}
                    onChangeText={(txt: string) => setNewWinEnd(txt)}
                    placeholder="20:00"
                    placeholderTextColor="#a7a7b3"
                  />
                </View>
                <View style={s.toolbar}>
                  {WEEKDAYS.map(([day, label]) => (
                    <Button
                      key={day}
                      label={label}
                      active={newWinWeekday === day}
                      onPress={() => setNewWinWeekday(day)}
                    />
                  ))}
                  <Button
                    label={`Planifier "${playlist.name}"`}
                    active
                    onPress={addCampaign}
                  />
                </View>

                {config.campaigns.map((camp) => {
                  const isEditing = editingCampaignId === camp.id;
                  return (
                    <View key={camp.id} style={[s.card, s.rowActive]}>
                      <View style={s.row}>
                        <View style={s.grow}>
                          <Text style={s.text}>
                            {camp.name} · Priorité {camp.priority} · Playlist{' '}
                            {config.playlists.find((p) => p.id === camp.playlist_id)?.name ??
                              camp.playlist_id}
                          </Text>
                          <Text style={s.muted}>
                            {camp.windows.length
                              ? camp.windows
                                  .map(
                                    (w) =>
                                      `${WEEKDAYS.find((d) => d[0] === w.weekday)?.[1] ?? w.weekday} ${formatHhMm(w.start_second)}-${formatHhMm(w.end_second)}`,
                                  )
                                  .join(', ')
                              : 'Active en permanence'}
                            {' · '}
                            {camp.display_ids.length
                              ? `${camp.display_ids.length} écran(s) ciblé(s)`
                              : 'Tous les écrans'}
                            {(camp.starts_at_unix !== null || camp.ends_at_unix !== null) &&
                              ` · Dates ${formatUnixToDateInput(camp.starts_at_unix) || '…'} → ${formatUnixToDateInput(camp.ends_at_unix) || '…'}`}
                          </Text>
                        </View>
                        <Button
                          label={isEditing ? 'Fermer' : 'Modifier'}
                          active={isEditing}
                          onPress={() => setEditingCampaignId(isEditing ? null : camp.id)}
                        />
                        <Button
                          label={camp.enabled ? 'Active' : 'En pause'}
                          active={camp.enabled}
                          onPress={() =>
                            patchCampaign(camp.id, (c) => ({ ...c, enabled: !c.enabled }))
                          }
                        />
                        <Button
                          label="Supprimer"
                          onPress={() => {
                            if (isEditing) setEditingCampaignId(null);
                            change({
                              campaigns: config.campaigns.filter((c) => c.id !== camp.id),
                            });
                          }}
                        />
                      </View>

                      {isEditing && (
                        <View style={s.card}>
                          <View style={s.toolbar}>
                            <TextInput
                              style={[s.input, { width: 200, paddingVertical: 8 }]}
                              value={camp.name}
                              onChangeText={(txt: string) =>
                                patchCampaign(camp.id, (c) => ({ ...c, name: txt }))
                              }
                              placeholder="Nom campagne"
                              placeholderTextColor="#a7a7b3"
                            />
                            <TextInput
                              style={[s.input, { width: 84, paddingVertical: 8 }]}
                              value={String(camp.priority)}
                              onChangeText={(txt: string) => {
                                const parsed = Number.parseInt(txt, 10);
                                if (!Number.isNaN(parsed)) {
                                  patchCampaign(camp.id, (c) => ({ ...c, priority: parsed }));
                                }
                              }}
                              placeholder="Priorité"
                              placeholderTextColor="#a7a7b3"
                            />
                            <TextInput
                              style={[s.input, { width: 125, paddingVertical: 8 }]}
                              value={formatUnixToDateInput(camp.starts_at_unix)}
                              onChangeText={(txt: string) =>
                                patchCampaign(camp.id, (c) => ({
                                  ...c,
                                  starts_at_unix: parseDateInputToUnix(txt),
                                }))
                              }
                              placeholder="Début YYYY-MM-DD"
                              placeholderTextColor="#a7a7b3"
                            />
                            <TextInput
                              style={[s.input, { width: 125, paddingVertical: 8 }]}
                              value={formatUnixToDateInput(camp.ends_at_unix)}
                              onChangeText={(txt: string) =>
                                patchCampaign(camp.id, (c) => ({
                                  ...c,
                                  ends_at_unix: parseDateInputToUnix(txt),
                                }))
                              }
                              placeholder="Fin YYYY-MM-DD"
                              placeholderTextColor="#a7a7b3"
                            />
                          </View>

                          <Text style={s.muted}>Playlist cible :</Text>
                          <View style={s.toolbar}>
                            {config.playlists.map((pl) => (
                              <Button
                                key={pl.id}
                                label={pl.name}
                                active={camp.playlist_id === pl.id}
                                onPress={() =>
                                  patchCampaign(camp.id, (c) => ({ ...c, playlist_id: pl.id }))
                                }
                              />
                            ))}
                          </View>

                          <Text style={s.muted}>
                            Écrans ciblés (aucun = tous les écrans actifs) :
                          </Text>
                          <View style={s.toolbar}>
                            <Button
                              label="Tous les écrans"
                              active={camp.display_ids.length === 0}
                              onPress={() =>
                                patchCampaign(camp.id, (c) => ({ ...c, display_ids: [] }))
                              }
                            />
                            {config.displays.map((d) => {
                              const targeted = camp.display_ids.includes(d.id);
                              return (
                                <Button
                                  key={d.id}
                                  label={d.label}
                                  active={targeted}
                                  onPress={() =>
                                    patchCampaign(camp.id, (c) => ({
                                      ...c,
                                      display_ids: targeted
                                        ? c.display_ids.filter((id) => id !== d.id)
                                        : [...c.display_ids, d.id],
                                    }))
                                  }
                                />
                              );
                            })}
                          </View>

                          <Text style={s.muted}>Fenêtres horaires hebdomadaires :</Text>
                          <View style={s.toolbar}>
                            {WEEKDAYS.map(([day, label]) => (
                              <Button
                                key={day}
                                label={label}
                                active={editWinWeekday === day}
                                onPress={() => setEditWinWeekday(day)}
                              />
                            ))}
                            <TextInput
                              style={[s.input, { width: 84, paddingVertical: 8 }]}
                              value={editWinStart}
                              onChangeText={(txt: string) => setEditWinStart(txt)}
                              placeholder="09:00"
                              placeholderTextColor="#a7a7b3"
                            />
                            <TextInput
                              style={[s.input, { width: 84, paddingVertical: 8 }]}
                              value={editWinEnd}
                              onChangeText={(txt: string) => setEditWinEnd(txt)}
                              placeholder="18:00"
                              placeholderTextColor="#a7a7b3"
                            />
                            <Button
                              label="+ Fenêtre"
                              active
                              onPress={() => {
                                const startSec = parseHhMm(editWinStart);
                                const endSec = parseHhMm(editWinEnd);
                                if (startSec === null || endSec === null || startSec === endSec) {
                                  setMessage('Horaires HH:MM invalides.');
                                  return;
                                }
                                patchCampaign(camp.id, (c) => ({
                                  ...c,
                                  windows: [
                                    ...c.windows,
                                    {
                                      weekday: editWinWeekday,
                                      start_second: startSec,
                                      end_second: endSec,
                                    },
                                  ],
                                }));
                              }}
                            />
                          </View>
                          {camp.windows.map((w, wi) => (
                            <View key={`${w.weekday}-${w.start_second}-${wi}`} style={s.toolbar}>
                              <Text style={s.text}>
                                {WEEKDAYS.find((d) => d[0] === w.weekday)?.[1] ?? w.weekday}{' '}
                                {formatHhMm(w.start_second)} – {formatHhMm(w.end_second)}
                              </Text>
                              <Button
                                label="Retirer fenêtre"
                                onPress={() =>
                                  patchCampaign(camp.id, (c) => ({
                                    ...c,
                                    windows: c.windows.filter((_, idx) => idx !== wi),
                                  }))
                                }
                              />
                            </View>
                          ))}
                        </View>
                      )}
                    </View>
                  );
                })}

                <View style={s.toolbar}>
                  <TextInput
                    style={[s.input, { width: 220, paddingVertical: 8 }]}
                    value={simulationInput}
                    onChangeText={(txt: string) => setSimulationInput(txt)}
                    placeholder="Date simu (YYYY-MM-DD HH:MM)"
                    placeholderTextColor="#a7a7b3"
                  />
                  <Button
                    label="Simuler maintenant"
                    active
                    disabled={busy}
                    onPress={() => void runSimulation(false)}
                  />
                  <Button
                    label="Simuler cette date"
                    disabled={busy || !simulationInput.trim()}
                    onPress={() => void runSimulation(true)}
                  />
                </View>

                {simulation && (
                  <View style={s.card}>
                    <Text style={s.text}>
                      Simulation ({simulation.timezone} · jour ISO {simulation.weekday} ·{' '}
                      {formatHhMm(simulation.second_of_day)}) :
                    </Text>
                    {simulation.displays.map((sim) => {
                      const plName = sim.selected_playlist_id
                        ? (config.playlists.find((p) => p.id === sim.selected_playlist_id)?.name ??
                          sim.selected_playlist_id)
                        : 'Aucune';
                      const campName = sim.selected_campaign_id
                        ? (config.campaigns.find((c) => c.id === sim.selected_campaign_id)?.name ??
                          sim.selected_campaign_id)
                        : null;
                      return (
                        <View key={sim.display_id}>
                          <Text style={s.muted}>
                            • {sim.display_label} : {plName}
                            {campName ? ` (campagne "${campName}")` : ''} [{sim.reason}]
                          </Text>
                          {sim.overlapping_campaign_ids.length > 0 && (
                            <Text style={s.message}>
                              Chevauchement détecté (priorité inférieure) :{' '}
                              {sim.overlapping_campaign_ids
                                .map(
                                  (cid) =>
                                    config.campaigns.find((c) => c.id === cid)?.name ?? cid,
                                )
                                .join(', ')}
                            </Text>
                          )}
                        </View>
                      );
                    })}
                  </View>
                )}
              </View>

              {playlist.items.map((item, i) => {
                const current = queueId === playlist.id && index === i;
                return (
                  <View key={item.order} style={[s.row, current && s.rowActive]}>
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
                      onPress={() => move(i, -1)}
                    />
                    <Button
                      label="↓"
                      a11y="Descendre"
                      disabled={i === playlist.items.length - 1}
                      onPress={() => move(i, 1)}
                    />
                    <Button
                      label="Retirer"
                      onPress={() => setItems(playlist.items.filter((_, n) => n !== i))}
                    />
                  </View>
                );
              })}

              <BannerEditor
                banners={playlist.banners ?? []}
                logos={config.media
                  .filter((m) => m.enabled && m.kind === 'image')
                  .map((m) => m.id)}
                source={(id) =>
                  storeApi.signageMediaSource(auth, media(id)?.content_sha256 ?? '')
                }
                preview={
                  playlist.items.find((item) => media(item.media_id)?.kind === 'image')
                    ?.media_id ?? null
                }
                onChange={(banners) => patch({ banners })}
              />
              <Text style={s.heading}>Médiathèque & cache local</Text>
              <View style={s.toolbar}>
                <Button
                  label="Importer le dossier"
                  disabled={busy || dirty}
                  onPress={() => void importFolder()}
                />
                <Button
                  label={showUploadForm ? 'Fermer téléversement' : 'Téléverser (base64 HTTP)'}
                  active={showUploadForm}
                  disabled={busy || dirty}
                  onPress={() => setShowUploadForm(!showUploadForm)}
                />
                <Button
                  label={
                    confirmPurge
                      ? `Confirmer purge (${unreferencedCount} orphelin(s))`
                      : `Purger le cache (${unreferencedCount} orphelin(s))`
                  }
                  disabled={busy || dirty}
                  style={confirmPurge ? s.buttonDanger : undefined}
                  onPress={() => {
                    if (confirmPurge) {
                      void purgeCache();
                    } else {
                      setConfirmPurge(true);
                    }
                  }}
                />
              </View>
              {showUploadForm && (
                <View style={s.card}>
                  <View style={s.toolbar}>
                    <TextInput
                      style={[s.input, { width: 200, paddingVertical: 8 }]}
                      value={uploadFilename}
                      onChangeText={(txt: string) => setUploadFilename(txt)}
                      placeholder="Nom (ex: promo.png)"
                      placeholderTextColor="#a7a7b3"
                    />
                    <TextInput
                      style={[s.input, { width: 90, paddingVertical: 8 }]}
                      value={uploadDuration}
                      onChangeText={(txt: string) => setUploadDuration(txt)}
                      placeholder="Durée s"
                      placeholderTextColor="#a7a7b3"
                    />
                  </View>
                  <TextInput
                    style={[s.input, { width: '100%', paddingVertical: 8 }]}
                    value={uploadBase64}
                    onChangeText={(txt: string) => setUploadBase64(txt)}
                    placeholder="Base64 (ou data:image/png;base64,…)"
                    placeholderTextColor="#a7a7b3"
                  />
                  <Button
                    label="Envoyer vers le serveur magasin"
                    active
                    disabled={busy}
                    onPress={() => void uploadMedia()}
                  />
                </View>
              )}
              {dirty && (
                <Text style={s.muted}>
                  Enregistrez vos modifications avant d’importer, téléverser ou purger la médiathèque.
                </Text>
              )}
              {!config.media.some((m) => m.enabled) && (
                <Text style={s.muted}>
                  La médiathèque est vide. Déposez des images ou des vidéos MP4 dans le dossier média
                  du serveur, ou téléversez via base64 HTTP.
                </Text>
              )}
              {config.media
                .filter((m) => m.enabled)
                .map((m) => {
                  const inUse = referencedMediaIds.has(m.id);
                  return (
                    <View key={m.id} style={s.row}>
                      {thumbnail(m.id)}
                      <View style={s.grow}>
                        <Text numberOfLines={1} style={s.text}>
                          {m.id}
                        </Text>
                        <Text style={s.muted}>
                          {m.mime_type} · {m.content_sha256.slice(0, 8)} ·{' '}
                          {inUse ? 'Utilisé' : 'Orphelin'}
                        </Text>
                      </View>
                      <Button
                        label="Ajouter"
                        a11y={`Ajouter ${m.id}`}
                        onPress={() =>
                          setItems(
                            [
                              ...playlist.items,
                              {
                                media_id: m.id,
                                order: 0,
                                duration_seconds: m.duration_seconds ?? DEFAULT_SECONDS,
                              },
                            ],
                            playlist.items.length ? playlist.enabled : true,
                          )
                        }
                      />
                      {!inUse && (
                        <Button
                          label="Supprimer média"
                          disabled={busy || dirty}
                          onPress={() => void deleteMedia(m.id)}
                        />
                      )}
                    </View>
                  );
                })}

              {auditEntries.length > 0 && (
                <>
                  <Text style={s.heading}>Journal d’audit affichage (récent)</Text>
                  {auditEntries.slice(0, 8).map((entry) => (
                    <Text key={entry.id} style={s.muted}>
                      r{entry.config_revision} · {entry.action} · {entry.actor_id} ·{' '}
                      {entry.occurred_at}
                    </Text>
                  ))}
                </>
              )}
            </>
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

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#14141a' },
  login: { alignItems: 'center', justifyContent: 'center', gap: 12 },
  columns: { flex: 1, flexDirection: 'row' },
  library: { flexGrow: 0, width: 240, padding: 12, backgroundColor: '#1c1c24' },
  main: { padding: 24, gap: 8 },
  grow: { flex: 1, minWidth: 0 },
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  card: { gap: 8, padding: 12, borderRadius: 8, backgroundColor: '#1c1c24' },
  hero: {
    borderRadius: 12,
    padding: 24,
    minHeight: 144,
    justifyContent: 'flex-end',
    gap: 8,
  },
  title: { color: '#fff', fontSize: 24, fontWeight: '700' },
  heading: { color: '#fff', fontSize: 16, fontWeight: '700', marginVertical: 8 },
  name: { color: '#fff', fontSize: 32, fontWeight: '700', padding: 0 },
  text: { color: '#fff', fontSize: 14 },
  muted: { color: '#a7a7b3', fontSize: 12 },
  message: { color: '#ffd479', fontSize: 14 },
  input: {
    color: '#fff',
    borderWidth: 1,
    borderColor: '#777785',
    borderRadius: 8,
    padding: 12,
    width: 320,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 8,
    borderRadius: 8,
    minHeight: 56,
  },
  rowActive: { backgroundColor: '#2b2b37' },
  thumb: {
    width: 40,
    height: 40,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  button: {
    minWidth: 44,
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: '#777785',
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonActive: { backgroundColor: '#3158c9', borderColor: '#3158c9' },
  buttonDanger: { backgroundColor: '#9f1853', borderColor: '#da1e28' },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.4 },
  player: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    backgroundColor: '#1c1c24',
  },
  nowPlaying: { width: 216 },
  time: {
    color: '#fff',
    fontSize: 12,
    fontVariant: ['tabular-nums'],
    minWidth: 40,
    textAlign: 'center',
  },
  progress: { flex: 1, height: 4, borderRadius: 2, backgroundColor: '#44444f' },
  progressFill: { height: 4, borderRadius: 2, backgroundColor: '#fff' },
});

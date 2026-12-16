import React, { useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, StyleProp, StyleSheet, Text, TextInput, View, ViewStyle } from 'react-native';
import { Playlist, SignageConfig, SignageMonitor, StoreApiError, storeApi } from '../api/storeApi';
import { BannerEditor } from './BannerEditor';

const DEFAULT_SECONDS = 10;
const COVERS = ['#3158c9', '#8a3ffc', '#007d79', '#b8470f', '#9f1853'];
const cover = (id: string) => COVERS[[...id].reduce((n, c) => n + c.charCodeAt(0), 0) % COVERS.length];
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

type ButtonProps = { label: string; onPress: () => void; a11y?: string; disabled?: boolean; active?: boolean; style?: StyleProp<ViewStyle> };
function Button({ label, onPress, a11y, disabled, active, style }: ButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      accessibilityState={{ disabled, selected: active }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [s.button, active && s.buttonActive, style, pressed && s.pressed, disabled && s.disabled]}>
      <Text style={s.text}>{label}</Text>
    </Pressable>
  );
}

export function SignageScreen({ visible }: { visible: boolean }) {
  const [token, setToken] = useState('');
  const [config, setConfig] = useState<SignageConfig | null>(null);
  const [monitors, setMonitors] = useState<SignageMonitor[]>([]);
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [queueId, setQueueId] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [playing, setPlaying] = useState(false);

  const playlist = config?.playlists.find((p) => p.id === selected);
  const queue = config?.playlists.find((p) => p.id === queueId);
  const track = queue?.items[index];
  const media = (id: string) => config?.media.find((m) => m.id === id);
  const seconds = (item: Playlist['items'][number]) =>
    item.duration_seconds ?? media(item.media_id)?.duration_seconds ?? DEFAULT_SECONDS;
  const length = track ? seconds(track) : 0;
  const hasConfig = config !== null;

  useEffect(() => {
    if (!visible || !hasConfig) return undefined;
    let active = true;
    const refresh = () => {
      storeApi.signageMonitors(token)
        .then((inventory) => { if (active) setMonitors(inventory); })
        .catch(() => { if (active) setMonitors([]); });
    };
    refresh();
    const timer = setInterval(refresh, 15000);
    return () => { active = false; clearInterval(timer); };
  }, [visible, hasConfig, token]);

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
    if (queue.shuffle && count > 1) next = (index + 1 + Math.floor(Math.random() * (count - 1))) % count;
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
    setMessage('');
  }

  function patch(values: Partial<Playlist>) {
    change({ playlists: config!.playlists.map((p) => (p.id === selected ? { ...p, ...values } : p)) });
  }

  function assignMonitor(monitor: SignageMonitor) {
    if (!playlist || !config) return;
    const existing = config.displays.find(
      (display) => typeof display.selector === 'object' &&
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
      displays: [...config.displays, {
        id: `display-${Date.now().toString(36)}`,
        label: monitor.label,
        selector: { device_path: monitor.device_path },
        enabled: true,
        playlist_id: playlist.id,
        fit: playlist.fit,
        audio_enabled: false,
        muted: true,
        priority: 0,
      }],
    });
  }

  async function refreshMonitors() {
    try {
      setMonitors(await storeApi.signageMonitors(token));
      setMessage('Inventaire des écrans actualisé.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Inventaire des écrans indisponible.');
    }
  }

  function setItems(items: Playlist['items'], enabled = playlist!.enabled) {
    patch({ items: items.map((item, i) => ({ ...item, order: i + 1 })), enabled: items.length > 0 && enabled });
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
    const created: Playlist = { id, name: 'Nouvelle playlist', enabled: false, repeat: true, shuffle: false, fit: 'contain', transition: 'fade', items: [], banners: [] };
    change({ playlists: [...config!.playlists, created] });
    setSelected(id);
  }

  function remove() {
    if (config!.campaigns.some((c) => c.playlist_id === selected)) {
      setMessage('Une campagne utilise cette playlist. Retirez-la de la campagne avant de la supprimer.');
    } else {
      change({
        playlists: config!.playlists.filter((p) => p.id !== selected),
        default_playlist_id: config!.default_playlist_id === selected ? null : config!.default_playlist_id,
        displays: config!.displays.map((d) => (d.playlist_id === selected ? { ...d, playlist_id: null } : d)),
      });
      if (queueId === selected) {
        setQueueId(null);
        setPlaying(false);
      }
      setSelected(null);
    }
    setConfirmDelete(false);
  }

  async function run(save: boolean) {
    setBusy(true);
    try {
      const snapshot = save
        ? await storeApi.saveSignageConfig(token, revision, config!)
        : await storeApi.signageConfig(token);
      setConfig(snapshot.config);
      setRevision(snapshot.revision);
      try { setMonitors(await storeApi.signageMonitors(token)); }
      catch { setMonitors([]); }
      setDirty(false);
      setPlaying(false);
      setQueueId(null);
      setSelected((id) => (snapshot.config.playlists.some((p) => p.id === id) ? id : snapshot.config.playlists[0]?.id ?? null));
      setMessage(save ? 'Modifications enregistrées.' : '');
    } catch (error) {
      const status = error instanceof StoreApiError ? error.status : undefined;
      setMessage(
        status === 401 ? 'Jeton administrateur refusé.'
          : status === 409 ? 'La configuration a changé sur un autre poste. Rechargez, puis refaites vos modifications.'
            : status === 422 ? 'Configuration refusée : vérifiez les noms et les durées.'
              : error instanceof Error ? error.message : 'Erreur inconnue.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function importFolder() {
    setBusy(true);
    try {
      const added = await storeApi.importSignageMedia(token);
      await run(false);
      setMessage(added ? `${added} média(s) importé(s).` : 'Aucun nouveau média dans le dossier.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Import impossible.');
    } finally {
      setBusy(false);
    }
  }

  function thumbnail(id: string) {
    const asset = media(id);
    return asset?.kind === 'image'
      ? <Image source={storeApi.signageMediaSource(token, asset.content_sha256)} accessibilityIgnoresInvertColors style={s.thumb} />
      : <View style={[s.thumb, s.rowActive]}><Text style={s.text}>▶</Text></View>;
  }

  if (!visible) return null;

  if (!config) {
    return (
      <View style={[s.root, s.login]}>
        <Text style={s.title}>Affichage dynamique</Text>
        <TextInput style={s.input} value={token} onChangeText={setToken} secureTextEntry accessibilityLabel="Jeton administrateur local" placeholder="Jeton administrateur local" placeholderTextColor="#a7a7b3" />
        <Button label={busy ? 'Chargement…' : 'Ouvrir les playlists'} disabled={busy || !token} active onPress={() => run(false)} />
        {!!message && <Text style={s.message}>{message}</Text>}
      </View>
    );
  }

  const secondary = config.displays.find((d) => d.selector === 'any_secondary');

  return (
    <View style={s.root}>
      <View style={s.columns}>
        <ScrollView style={s.library}>
          <Text style={s.heading}>Vos playlists</Text>
          <Button label="Créer une playlist" onPress={create} />
          {config.playlists.map((p) => (
            <Pressable key={p.id} accessibilityRole="button" accessibilityState={{ selected: p.id === selected }} onPress={() => { setSelected(p.id); setConfirmDelete(false); }} style={[s.row, p.id === selected && s.rowActive]}>
              <View style={[s.thumb, { backgroundColor: cover(p.id) }]}><Text style={s.text}>{p.name.slice(0, 1)}</Text></View>
              <View style={s.grow}>
                <Text numberOfLines={1} style={s.text}>{p.name}</Text>
                <Text style={s.muted}>{p.items.length} média(s)</Text>
              </View>
            </Pressable>
          ))}
        </ScrollView>

        <ScrollView style={s.grow} contentContainerStyle={s.main}>
          <View style={s.toolbar}>
            <Button label={config.enabled ? 'Affichage activé' : 'Affichage désactivé'} active={config.enabled} onPress={() => change({ enabled: !config.enabled })} />
            <Button label={busy ? 'Enregistrement…' : 'Enregistrer'} disabled={busy || !dirty} onPress={() => run(true)} />
            <Button label={dirty ? 'Annuler les modifications' : 'Recharger'} disabled={busy} onPress={() => run(false)} />
          </View>
          {!!message && <Text accessibilityLiveRegion="polite" style={s.message}>{message}</Text>}
          {!playlist ? <Text style={s.muted}>Créez ou choisissez une playlist.</Text> : (
            <>
              <View style={[s.hero, { backgroundColor: cover(playlist.id) }]}>
                <TextInput style={s.name} value={playlist.name} onChangeText={(name) => patch({ name })} accessibilityLabel="Nom de la playlist" />
                <Text style={s.text}>{playlist.items.length} média(s), durée {clock(playlist.items.reduce((n, i) => n + seconds(i), 0))}</Text>
              </View>
              <View style={s.toolbar}>
                <Button label="Lire l’aperçu" active disabled={!playlist.items.length} onPress={() => play(playlist.id)} />
                <Button label="Aléatoire" active={playlist.shuffle} onPress={() => patch({ shuffle: !playlist.shuffle })} />
                <Button label="Répéter" active={playlist.repeat} onPress={() => patch({ repeat: !playlist.repeat })} />
                <Button label="Playlist par défaut" active={config.default_playlist_id === playlist.id} onPress={() => change({ default_playlist_id: playlist.id })} />
                <Button label={confirmDelete ? 'Confirmer la suppression' : 'Supprimer'} onPress={confirmDelete ? remove : () => setConfirmDelete(true)} />
              </View>

              <Text style={s.heading}>Diffuser sur</Text>
              <View style={s.toolbar}>
                {config.displays.map((d) => (
                  <Button key={d.id} label={d.label} active={d.playlist_id === playlist.id} onPress={() => change({ displays: config.displays.map((x) => (x.id === d.id ? { ...x, playlist_id: playlist.id } : x)) })} />
                ))}
                {!secondary && (
                  <Button label="Ajouter l’écran secondaire" onPress={() => change({ displays: [...config.displays, { id: 'secondary', label: 'Écran secondaire', selector: 'any_secondary', enabled: true, playlist_id: playlist.id, fit: 'contain', audio_enabled: false, muted: true, priority: 0 }] })} />
                )}
              </View>
              <Text style={s.heading}>Écrans Windows détectés</Text>
              <View style={s.toolbar}>
                <Button label="Actualiser l’inventaire" disabled={busy} onPress={refreshMonitors} />
                {monitors.map((monitor) => {
                  const assigned = config.displays.find(
                    (display) => typeof display.selector === 'object' &&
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
                <Text style={s.muted}>Aucun écran physique remonté. Le player natif doit être lancé sur ce poste pour publier l’inventaire Windows.</Text>
              )}

              {playlist.items.map((item, i) => {
                const current = queueId === playlist.id && index === i;
                return (
                  <View key={item.order} style={[s.row, current && s.rowActive]}>
                    <Button label={current && playing ? '❚❚' : String(i + 1)} a11y={`Lire le média ${i + 1}`} onPress={() => (current && playing ? setPlaying(false) : play(playlist.id, i))} />
                    {thumbnail(item.media_id)}
                    <View style={s.grow}>
                      <Text numberOfLines={1} style={s.text}>{item.media_id}</Text>
                      <Text style={s.muted}>{media(item.media_id)?.kind === 'video' ? 'Vidéo' : 'Image'}</Text>
                    </View>
                    <Button label="−5 s" disabled={seconds(item) <= 5} onPress={() => setItems(playlist.items.map((x, n) => (n === i ? { ...x, duration_seconds: seconds(x) - 5 } : x)))} />
                    <Text style={s.time}>{clock(seconds(item))}</Text>
                    <Button label="+5 s" onPress={() => setItems(playlist.items.map((x, n) => (n === i ? { ...x, duration_seconds: seconds(x) + 5 } : x)))} />
                    <Button label="↑" a11y="Monter" disabled={i === 0} onPress={() => move(i, -1)} />
                    <Button label="↓" a11y="Descendre" disabled={i === playlist.items.length - 1} onPress={() => move(i, 1)} />
                    <Button label="Retirer" onPress={() => setItems(playlist.items.filter((_, n) => n !== i))} />
                  </View>
                );
              })}

              <BannerEditor
                banners={playlist.banners ?? []}
                logos={config.media.filter((m) => m.enabled && m.kind === 'image').map((m) => m.id)}
                source={(id) => storeApi.signageMediaSource(token, media(id)?.content_sha256 ?? '')}
                preview={playlist.items.find((item) => media(item.media_id)?.kind === 'image')?.media_id ?? null}
                onChange={(banners) => patch({ banners })}
              />
              <Text style={s.heading}>Ajouter depuis la médiathèque</Text>
              <Button label="Importer le dossier" disabled={busy || dirty} onPress={importFolder} />
              {dirty && <Text style={s.muted}>Enregistrez vos modifications avant d’importer.</Text>}
              {!config.media.some((m) => m.enabled) && <Text style={s.muted}>La médiathèque est vide. Déposez des images ou des vidéos MP4 dans le dossier média du serveur, puis importez-les.</Text>}
              {config.media.filter((m) => m.enabled).map((m) => (
                <View key={m.id} style={s.row}>
                  {thumbnail(m.id)}
                  <Text numberOfLines={1} style={[s.text, s.grow]}>{m.id}</Text>
                  <Button label="Ajouter" a11y={`Ajouter ${m.id}`} onPress={() => setItems([...playlist.items, { media_id: m.id, order: 0, duration_seconds: m.duration_seconds ?? DEFAULT_SECONDS }], playlist.items.length ? playlist.enabled : true)} />
                </View>
              ))}
            </>
          )}
        </ScrollView>
      </View>

      <View style={s.player}>
        {track && thumbnail(track.media_id)}
        <View style={s.nowPlaying}>
          <Text numberOfLines={1} style={s.text}>{track ? track.media_id : 'Aucune lecture'}</Text>
          <Text numberOfLines={1} style={s.muted}>{queue ? `Aperçu : ${queue.name}` : 'Aperçu sur ce poste uniquement'}</Text>
        </View>
        <Button label="⏮" a11y="Précédent" disabled={!track} onPress={() => skip(-1)} />
        <Button label={playing ? '❚❚' : '▶'} a11y={playing ? 'Pause' : 'Lecture'} active disabled={!track} onPress={() => setPlaying(!playing)} />
        <Button label="⏭" a11y="Suivant" disabled={!track} onPress={() => skip(1)} />
        <Text style={s.time}>{clock(elapsed)}</Text>
        <View style={s.progress}><View style={[s.progressFill, { width: `${length ? Math.min(100, (elapsed / length) * 100) : 0}%` }]} /></View>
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
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  hero: { borderRadius: 12, padding: 24, minHeight: 144, justifyContent: 'flex-end', gap: 8 },
  title: { color: '#fff', fontSize: 24, fontWeight: '700' },
  heading: { color: '#fff', fontSize: 16, fontWeight: '700', marginVertical: 8 },
  name: { color: '#fff', fontSize: 32, fontWeight: '700', padding: 0 },
  text: { color: '#fff', fontSize: 14 },
  muted: { color: '#a7a7b3', fontSize: 12 },
  message: { color: '#ffd479', fontSize: 14 },
  input: { color: '#fff', borderWidth: 1, borderColor: '#777785', borderRadius: 8, padding: 12, width: 320 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8, borderRadius: 8, minHeight: 56 },
  rowActive: { backgroundColor: '#2b2b37' },
  thumb: { width: 40, height: 40, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  button: { minWidth: 44, minHeight: 44, paddingHorizontal: 12, borderRadius: 24, borderWidth: 1, borderColor: '#777785', alignItems: 'center', justifyContent: 'center' },
  buttonActive: { backgroundColor: '#3158c9', borderColor: '#3158c9' },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.4 },
  player: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, backgroundColor: '#1c1c24' },
  nowPlaying: { width: 216 },
  time: { color: '#fff', fontSize: 12, fontVariant: ['tabular-nums'], minWidth: 40, textAlign: 'center' },
  progress: { flex: 1, height: 4, borderRadius: 2, backgroundColor: '#44444f' },
  progressFill: { height: 4, borderRadius: 2, backgroundColor: '#fff' },
});

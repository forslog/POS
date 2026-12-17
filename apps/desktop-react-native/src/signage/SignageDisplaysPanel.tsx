import React from 'react';
import { Text, TextInput, View } from 'react-native';
import type {
  Playlist,
  SignageConfig,
  SignageMonitor,
  SignageRuntimeStatus,
  WindowMode,
} from '../api/storeApi';
import {
  formatByteSize,
  formatUptime,
  runtimeStateLabel,
  validateDisplayCloneTarget,
  windowModeLabel,
} from '../utils/signage';
import { Button, s } from './SignageShared';

type Props = {
  config: SignageConfig;
  activePlaylist: Playlist | undefined;
  monitors: SignageMonitor[];
  runtimeStatuses: SignageRuntimeStatus[];
  busy: boolean;
  onRefreshMonitors: () => void;
  onChangeConfig: (next: Partial<SignageConfig>) => void;
  onMessage: (msg: string) => void;
};

const WINDOW_MODES: WindowMode[] = ['borderless_fullscreen', 'maximized', 'windowed'];

export function SignageDisplaysPanel({
  config,
  activePlaylist,
  monitors,
  runtimeStatuses,
  busy,
  onRefreshMonitors,
  onChangeConfig,
  onMessage,
}: Props) {
  const primary = config.displays.find((d) => d.selector === 'primary');
  const secondary = config.displays.find((d) => d.selector === 'any_secondary');

  const patchDisplay = (
    id: string,
    updater: (d: SignageConfig['displays'][number]) => SignageConfig['displays'][number],
  ) => {
    onChangeConfig({
      displays: config.displays.map((d) => (d.id === id ? updater(d) : d)),
    });
  };

  const assignMonitor = (monitor: SignageMonitor) => {
    const playlistId = activePlaylist?.id ?? config.default_playlist_id ?? config.playlists[0]?.id ?? null;
    const existing = config.displays.find(
      (display) =>
        typeof display.selector === 'object' &&
        display.selector.device_path === monitor.device_path,
    );
    if (existing) {
      patchDisplay(existing.id, (d) => ({
        ...d,
        enabled: true,
        playlist_id: playlistId,
      }));
      return;
    }
    onChangeConfig({
      displays: [
        ...config.displays,
        {
          id: `display-${Date.now().toString(36)}`,
          label: monitor.friendly_name ? `${monitor.friendly_name} (${monitor.gdi_name})` : monitor.label,
          selector: { device_path: monitor.device_path },
          enabled: true,
          playlist_id: playlistId,
          fit: activePlaylist?.fit ?? 'contain',
          audio_enabled: false,
          muted: true,
          priority: 0,
          window_mode: 'borderless_fullscreen',
          clone_from_display_id: null,
        },
      ],
    });
  };

  return (
    <View style={{ gap: 12 }}>
      <View style={s.card}>
        <View style={s.toolbar}>
          <Text style={[s.heading, { marginTop: 0, flex: 1 }]}>
            Écrans physiques détectés ({monitors.length})
          </Text>
          <Button
            label="Actualiser l’inventaire"
            disabled={busy}
            onPress={onRefreshMonitors}
          />
        </View>
        {monitors.length === 0 ? (
          <Text style={s.muted}>
            Aucun écran physique remonté. Vérifiez que le lecteur natif Windows est démarré sur ce poste.
          </Text>
        ) : (
          monitors.map((monitor) => {
            const assigned = config.displays.find(
              (display) =>
                typeof display.selector === 'object' &&
                display.selector.device_path === monitor.device_path,
            );
            const hwTags = [
              monitor.friendly_name,
              monitor.edid_manufacturer && monitor.edid_product_code
                ? `EDID ${monitor.edid_manufacturer}:${monitor.edid_product_code}`
                : monitor.edid_manufacturer,
              monitor.output_technology,
              `${monitor.width}×${monitor.height}`,
              monitor.refresh_rate_hz ? `${monitor.refresh_rate_hz} Hz` : null,
              monitor.orientation,
              monitor.scale_percent ? `DPI ${monitor.scale_percent}%` : null,
              monitor.primary ? 'Principal' : 'Secondaire',
            ].filter(Boolean);

            return (
              <View key={monitor.device_path} style={s.subCard}>
                <View style={s.toolbar}>
                  <View style={s.grow}>
                    <Text style={s.text}>{monitor.label}</Text>
                    <Text style={s.muted}>{hwTags.join(' · ')}</Text>
                    <Text numberOfLines={1} style={s.muted}>
                      Chemin stable : {monitor.device_path}
                    </Text>
                  </View>
                  <Button
                    label={assigned ? 'Affecter playlist active' : 'Créer écran depuis ce moniteur'}
                    active={Boolean(assigned)}
                    onPress={() => assignMonitor(monitor)}
                  />
                </View>
              </View>
            );
          })
        )}
      </View>

      <View style={s.card}>
        <View style={s.toolbar}>
          <Text style={[s.heading, { marginTop: 0, flex: 1 }]}>
            Écrans logiques configurés ({config.displays.length})
          </Text>
          {!primary && (
            <Button
              label="+ Écran principal (auto)"
              onPress={() =>
                onChangeConfig({
                  displays: [
                    ...config.displays,
                    {
                      id: 'primary',
                      label: 'Écran principal',
                      selector: 'primary',
                      enabled: true,
                      playlist_id: activePlaylist?.id ?? null,
                      fit: activePlaylist?.fit ?? 'contain',
                      audio_enabled: false,
                      muted: true,
                      priority: 0,
                      window_mode: 'borderless_fullscreen',
                      clone_from_display_id: null,
                    },
                  ],
                })
              }
            />
          )}
          {!secondary && (
            <Button
              label="+ Écran secondaire (auto)"
              onPress={() =>
                onChangeConfig({
                  displays: [
                    ...config.displays,
                    {
                      id: 'secondary',
                      label: 'Écran secondaire',
                      selector: 'any_secondary',
                      enabled: true,
                      playlist_id: activePlaylist?.id ?? null,
                      fit: activePlaylist?.fit ?? 'contain',
                      audio_enabled: false,
                      muted: true,
                      priority: 0,
                      window_mode: 'borderless_fullscreen',
                      clone_from_display_id: null,
                    },
                  ],
                })
              }
            />
          )}
        </View>

        {config.displays.length === 0 && (
          <Text style={s.muted}>
            Aucun écran logique configuré. Ajoutez un écran détecté ou un sélecteur automatique ci-dessus.
          </Text>
        )}

        {config.displays.map((d) => {
          const status = runtimeStatuses.find((st) => st.display_id === d.id);
          const hasError =
            status &&
            (status.state === 'display_missing' ||
              status.state === 'media_missing' ||
              status.state === 'decoder_error' ||
              status.state === 'degraded');

          const activePlaylistName = status?.active_playlist_id
            ? config.playlists.find((p) => p.id === status.active_playlist_id)?.name ??
              status.active_playlist_id
            : null;
          const activeCampaignName = status?.active_campaign_id
            ? config.campaigns.find((c) => c.id === status.active_campaign_id)?.name ??
              status.active_campaign_id
            : null;

          return (
            <View key={d.id} style={s.subCard}>
              <View style={s.toolbar}>
                <TextInput
                  style={[s.input, { width: 240, paddingVertical: 8 }]}
                  value={d.label}
                  onChangeText={(label: string) => patchDisplay(d.id, (x) => ({ ...x, label }))}
                  placeholder="Nom de l'écran"
                  placeholderTextColor="#a7a7b3"
                />
                <Button
                  label={d.enabled ? 'Activé' : 'Désactivé'}
                  active={d.enabled}
                  onPress={() => patchDisplay(d.id, (x) => ({ ...x, enabled: !x.enabled }))}
                />
                <Button
                  label={d.audio_enabled && !d.muted ? 'Audio actif' : 'Muet'}
                  active={d.audio_enabled && !d.muted}
                  onPress={() =>
                    patchDisplay(d.id, (x) => ({
                      ...x,
                      audio_enabled: !(x.audio_enabled && !x.muted),
                      muted: x.audio_enabled && !x.muted,
                    }))
                  }
                />
                <Button
                  label="Supprimer écran"
                  danger
                  onPress={() =>
                    onChangeConfig({
                      displays: config.displays
                        .filter((x) => x.id !== d.id)
                        .map((x) =>
                          x.clone_from_display_id === d.id
                            ? { ...x, clone_from_display_id: null }
                            : x,
                        ),
                      campaigns: config.campaigns.map((c) => ({
                        ...c,
                        display_ids: c.display_ids.filter((id) => id !== d.id),
                      })),
                    })
                  }
                />
              </View>

              <View style={s.toolbar}>
                <Text style={s.muted}>Mode fenêtre :</Text>
                {WINDOW_MODES.map((mode) => (
                  <Button
                    key={mode}
                    label={windowModeLabel(mode)}
                    active={(d.window_mode ?? 'borderless_fullscreen') === mode}
                    onPress={() => patchDisplay(d.id, (x) => ({ ...x, window_mode: mode }))}
                  />
                ))}
                <Text style={s.muted}>Cadrage :</Text>
                {(['contain', 'cover', 'stretch'] as const).map((fit) => (
                  <Button
                    key={fit}
                    label={fit}
                    active={d.fit === fit}
                    onPress={() => patchDisplay(d.id, (x) => ({ ...x, fit }))}
                  />
                ))}
              </View>

              <View style={s.toolbar}>
                <Text style={s.muted}>Playlist dédiée :</Text>
                {activePlaylist && d.playlist_id !== activePlaylist.id && (
                  <Button
                    label={`Assigner "${activePlaylist.name}"`}
                    active
                    onPress={() =>
                      patchDisplay(d.id, (x) => ({ ...x, playlist_id: activePlaylist.id }))
                    }
                  />
                )}
                <Button
                  label="Aucune (défaut global)"
                  active={d.playlist_id === null}
                  onPress={() => patchDisplay(d.id, (x) => ({ ...x, playlist_id: null }))}
                />
                {config.playlists.map((pl) => (
                  <Button
                    key={pl.id}
                    label={pl.name}
                    active={d.playlist_id === pl.id}
                    onPress={() => patchDisplay(d.id, (x) => ({ ...x, playlist_id: pl.id }))}
                  />
                ))}
              </View>

              {config.displays.length > 1 && (
                <View style={s.toolbar}>
                  <Text style={s.muted}>Clonage explicite depuis :</Text>
                  <Button
                    label="Aucun (indépendant)"
                    active={!d.clone_from_display_id}
                    onPress={() =>
                      patchDisplay(d.id, (x) => ({ ...x, clone_from_display_id: null }))
                    }
                  />
                  {config.displays
                    .filter((other) => other.id !== d.id)
                    .map((other) => (
                      <Button
                        key={other.id}
                        label={`Cloner "${other.label}"`}
                        active={d.clone_from_display_id === other.id}
                        onPress={() => {
                          const err = validateDisplayCloneTarget(
                            config.displays,
                            d.id,
                            other.id,
                          );
                          if (err) {
                            onMessage(err);
                            return;
                          }
                          patchDisplay(d.id, (x) => ({
                            ...x,
                            clone_from_display_id: other.id,
                          }));
                        }}
                      />
                    ))}
                </View>
              )}

              <Text style={hasError ? s.errorText : s.muted}>
                État lecteur : {status ? runtimeStateLabel(status.state) : 'Hors ligne / non reporté'}
                {activePlaylistName ? ` · Playlist : ${activePlaylistName}` : ''}
                {activeCampaignName ? ` · Campagne : ${activeCampaignName}` : ''}
                {status?.current_media_sha ? ` · SHA ${status.current_media_sha.slice(0, 8)}` : ''}
                {status?.player_pid ? ` · PID ${status.player_pid}` : ''}
                {status?.uptime_seconds !== undefined && status?.uptime_seconds !== null
                  ? ` · Uptime ${formatUptime(status.uptime_seconds)}`
                  : ''}
                {status?.restart_count ? ` · Relances ${status.restart_count}` : ''}
                {status?.cache_bytes !== undefined && status?.cache_bytes !== null
                  ? ` · Cache local ${formatByteSize(status.cache_bytes)}`
                  : ''}
                {status?.last_error ? ` · ${status.last_error}` : ''}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

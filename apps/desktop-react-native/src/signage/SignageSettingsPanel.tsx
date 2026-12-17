import React from 'react';
import { Text, TextInput, View } from 'react-native';
import type { SignageAuditEntry, SignageConfig } from '../api/storeApi';
import { Button, s } from './SignageShared';

type Props = {
  config: SignageConfig;
  auditEntries: SignageAuditEntry[];
  auditFilter: string;
  busy: boolean;
  onChangeConfig: (next: Partial<SignageConfig>) => void;
  onFilterAudit: (filter: string) => void;
};

const AUDIT_FILTERS: [string, string][] = [
  ['', 'Tous'],
  ['media', 'Médias & cache'],
  ['config', 'Configuration'],
  ['player.', 'Événements Player'],
  ['emergency', 'Urgences'],
];

export function SignageSettingsPanel({
  config,
  auditEntries,
  auditFilter,
  busy,
  onChangeConfig,
  onFilterAudit,
}: Props) {
  return (
    <View style={{ gap: 12 }}>
      <View style={s.card}>
        <Text style={[s.heading, { marginTop: 0 }]}>Paramètres du lecteur & système</Text>
        <View style={s.toolbar}>
          <Text style={s.muted}>Fuseau horaire IANA :</Text>
          <TextInput
            style={[s.input, { width: 220, paddingVertical: 8 }]}
            value={config.timezone}
            onChangeText={(timezone: string) => onChangeConfig({ timezone })}
            accessibilityLabel="Fuseau horaire IANA"
            placeholder="Africa/Algiers"
            placeholderTextColor="#a7a7b3"
          />
        </View>

        <View style={s.toolbar}>
          <Button
            label={config.autostart_with_pos !== false ? 'Démarrage auto : Activé' : 'Démarrage auto : Désactivé'}
            active={config.autostart_with_pos !== false}
            onPress={() =>
              onChangeConfig({ autostart_with_pos: !(config.autostart_with_pos !== false) })
            }
          />
          <Button
            label={config.prevent_sleep !== false ? 'Anti-veille écran : Activé' : 'Anti-veille écran : Désactivé'}
            active={config.prevent_sleep !== false}
            onPress={() => onChangeConfig({ prevent_sleep: !(config.prevent_sleep !== false) })}
          />
          <Button
            label={config.reduced_motion ? 'Mouvement réduit : Activé' : 'Mouvement réduit : Normal'}
            active={Boolean(config.reduced_motion)}
            onPress={() => onChangeConfig({ reduced_motion: !config.reduced_motion })}
          />
          <Button
            label={config.performance_mode ? 'Mode éco / faible perf : Activé' : 'Mode perf : Standard'}
            active={Boolean(config.performance_mode)}
            onPress={() => onChangeConfig({ performance_mode: !config.performance_mode })}
          />
        </View>

        <View style={s.toolbar}>
          <Text style={s.muted}>Playlist de repli globale :</Text>
          <Button
            label="Aucune"
            active={config.default_playlist_id === null}
            onPress={() => onChangeConfig({ default_playlist_id: null })}
          />
          {config.playlists.map((pl) => (
            <Button
              key={pl.id}
              label={pl.name}
              active={config.default_playlist_id === pl.id}
              onPress={() => onChangeConfig({ default_playlist_id: pl.id })}
            />
          ))}
        </View>
      </View>

      <View style={s.card}>
        <View style={s.toolbar}>
          <Text style={[s.heading, { marginTop: 0, flex: 1 }]}>
            Journal d’audit affichage ({auditEntries.length})
          </Text>
          {AUDIT_FILTERS.map(([prefix, label]) => (
            <Button
              key={prefix || 'all'}
              label={label}
              active={auditFilter === prefix}
              disabled={busy}
              onPress={() => onFilterAudit(prefix)}
            />
          ))}
        </View>

        {auditEntries.length === 0 ? (
          <Text style={s.muted}>Aucun événement trouvé pour ce filtre.</Text>
        ) : (
          auditEntries.map((entry) => (
            <View key={entry.id} style={s.subCard}>
              <Text style={s.text}>
                r{entry.config_revision} · {entry.action} · {entry.actor_id} · {entry.occurred_at}
              </Text>
              <Text numberOfLines={2} style={s.muted}>
                {JSON.stringify(entry.details)}
              </Text>
            </View>
          ))
        )}
      </View>
    </View>
  );
}

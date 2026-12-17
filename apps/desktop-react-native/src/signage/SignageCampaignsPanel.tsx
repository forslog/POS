import React, { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import type {
  CampaignStatus,
  Playlist,
  SignageCampaign,
  SignageConfig,
  SignageSimulationReply,
} from '../api/storeApi';
import {
  campaignStatusLabel,
  formatHhMm,
  formatUnixToDateInput,
  parseDateInputToUnix,
  parseHhMm,
  parseSimulationTimestamp,
} from '../utils/signage';
import { Button, DraftDateInput, DraftIntInput, s, WEEKDAYS } from './SignageShared';

type Props = {
  config: SignageConfig;
  activePlaylist: Playlist | undefined;
  simulation: SignageSimulationReply | null;
  busy: boolean;
  onChangeConfig: (next: Partial<SignageConfig>) => void;
  onSimulate: (timestampUnix?: number) => void;
  onMessage: (msg: string) => void;
};

const STATUSES: CampaignStatus[] = ['draft', 'published', 'archived'];

export function SignageCampaignsPanel({
  config,
  activePlaylist,
  simulation,
  busy,
  onChangeConfig,
  onSimulate,
  onMessage,
}: Props) {
  const [editingCampaignId, setEditingCampaignId] = useState<string | null>(null);
  const [newCampaignName, setNewCampaignName] = useState('');
  const [newCampaignPriority, setNewCampaignPriority] = useState('10');
  const [newWinWeekday, setNewWinWeekday] = useState(1);
  const [newWinStart, setNewWinStart] = useState('08:00');
  const [newWinEnd, setNewWinEnd] = useState('20:00');

  const [editWinWeekday, setEditWinWeekday] = useState(1);
  const [editWinStart, setEditWinStart] = useState('09:00');
  const [editWinEnd, setEditWinEnd] = useState('18:00');

  const [excStart, setExcStart] = useState('');
  const [excEnd, setExcEnd] = useState('');
  const [excReason, setExcReason] = useState('');

  const [simulationInput, setSimulationInput] = useState('');

  const patchCampaign = (
    campaignId: string,
    updater: (c: SignageCampaign) => SignageCampaign,
  ) => {
    onChangeConfig({
      campaigns: config.campaigns.map((c) => {
        if (c.id !== campaignId) return c;
        const updated = updater(c);
        return { ...updated, version: (c.version ?? 1) + 1 };
      }),
    });
  };

  const addCampaign = () => {
    const targetPlaylist = activePlaylist ?? config.playlists[0];
    if (!targetPlaylist) {
      onMessage('Créez d’abord une playlist avant de planifier une campagne.');
      return;
    }
    const name = newCampaignName.trim();
    if (!name) {
      onMessage('Saisissez un nom de campagne.');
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
    onChangeConfig({
      campaigns: [
        ...config.campaigns,
        {
          id: createdId,
          name,
          priority,
          enabled: true,
          status: 'draft',
          starts_at_unix: null,
          ends_at_unix: null,
          windows,
          exceptions: [],
          display_ids: [],
          playlist_id: targetPlaylist.id,
          version: 1,
        },
      ],
    });
    setEditingCampaignId(createdId);
    setNewCampaignName('');
  };

  const runCustomSimulation = () => {
    const parsed = parseSimulationTimestamp(simulationInput);
    if (parsed === null) {
      onMessage('Format de date invalide. Exemple : 2026-12-19 14:30 ou ISO UTC.');
      return;
    }
    onSimulate(parsed);
  };

  return (
    <View style={{ gap: 12 }}>
      <View style={s.card}>
        <Text style={[s.heading, { marginTop: 0 }]}>Nouvelle campagne planifiée</Text>
        <View style={s.toolbar}>
          <TextInput
            style={[s.input, { width: 230, paddingVertical: 8 }]}
            value={newCampaignName}
            onChangeText={setNewCampaignName}
            placeholder="Nom campagne (ex: Promo week-end)"
            placeholderTextColor="#a7a7b3"
          />
          <TextInput
            style={[s.input, { width: 90, paddingVertical: 8 }]}
            value={newCampaignPriority}
            onChangeText={setNewCampaignPriority}
            placeholder="Priorité"
            placeholderTextColor="#a7a7b3"
          />
          <TextInput
            style={[s.input, { width: 90, paddingVertical: 8 }]}
            value={newWinStart}
            onChangeText={setNewWinStart}
            placeholder="08:00"
            placeholderTextColor="#a7a7b3"
          />
          <TextInput
            style={[s.input, { width: 90, paddingVertical: 8 }]}
            value={newWinEnd}
            onChangeText={setNewWinEnd}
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
            label={`Créer brouillon (${activePlaylist?.name ?? config.playlists[0]?.name ?? 'playlist'})`}
            active
            onPress={addCampaign}
          />
        </View>
      </View>

      <View style={s.card}>
        <Text style={[s.heading, { marginTop: 0 }]}>
          Campagnes ({config.campaigns.length})
        </Text>
        {config.campaigns.length === 0 && (
          <Text style={s.muted}>
            Aucune campagne configurée. Les écrans diffusent leur playlist affectée ou la playlist par défaut.
          </Text>
        )}

        {config.campaigns.map((camp) => {
          const isEditing = editingCampaignId === camp.id;
          const status: CampaignStatus = camp.status ?? 'published';
          const plName =
            config.playlists.find((p) => p.id === camp.playlist_id)?.name ?? camp.playlist_id;
          return (
            <View key={camp.id} style={s.subCard}>
              <View style={s.row}>
                <View style={s.grow}>
                  <Text style={s.text}>
                    {camp.name} · [{campaignStatusLabel(status)}] · v{camp.version ?? 1} · Priorité{' '}
                    {camp.priority} · Playlist {plName}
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
                    {(camp.exceptions?.length ?? 0) > 0 &&
                      ` · ${camp.exceptions!.length} exception(s)`}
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
                  onPress={() => patchCampaign(camp.id, (c) => ({ ...c, enabled: !c.enabled }))}
                />
                <Button
                  label="Supprimer"
                  danger
                  onPress={() => {
                    if (isEditing) setEditingCampaignId(null);
                    onChangeConfig({
                      campaigns: config.campaigns.filter((c) => c.id !== camp.id),
                    });
                  }}
                />
              </View>

              {isEditing && (
                <View style={{ gap: 10, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#343445' }}>
                  <View style={s.toolbar}>
                    <TextInput
                      style={[s.input, { width: 220, paddingVertical: 8 }]}
                      value={camp.name}
                      onChangeText={(txt: string) =>
                        patchCampaign(camp.id, (c) => ({ ...c, name: txt }))
                      }
                      placeholder="Nom campagne"
                      placeholderTextColor="#a7a7b3"
                    />
                    <DraftIntInput
                      value={camp.priority}
                      placeholder="Priorité"
                      onCommit={(priority) => patchCampaign(camp.id, (c) => ({ ...c, priority }))}
                    />
                    <DraftDateInput
                      valueUnix={camp.starts_at_unix}
                      placeholder="Début YYYY-MM-DD"
                      format={formatUnixToDateInput}
                      parse={parseDateInputToUnix}
                      onCommit={(starts_at_unix) =>
                        patchCampaign(camp.id, (c) => ({ ...c, starts_at_unix }))
                      }
                    />
                    <DraftDateInput
                      valueUnix={camp.ends_at_unix}
                      placeholder="Fin YYYY-MM-DD"
                      format={formatUnixToDateInput}
                      parse={parseDateInputToUnix}
                      onCommit={(ends_at_unix) =>
                        patchCampaign(camp.id, (c) => ({ ...c, ends_at_unix }))
                      }
                    />
                  </View>

                  <View style={s.toolbar}>
                    <Text style={s.muted}>Statut :</Text>
                    {STATUSES.map((st) => (
                      <Button
                        key={st}
                        label={campaignStatusLabel(st)}
                        active={status === st}
                        onPress={() => patchCampaign(camp.id, (c) => ({ ...c, status: st }))}
                      />
                    ))}
                  </View>

                  <View style={s.toolbar}>
                    <Text style={s.muted}>Playlist cible :</Text>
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

                  <View style={s.toolbar}>
                    <Text style={s.muted}>Écrans ciblés :</Text>
                    <Button
                      label="Tous les écrans"
                      active={camp.display_ids.length === 0}
                      onPress={() => patchCampaign(camp.id, (c) => ({ ...c, display_ids: [] }))}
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

                  <View style={s.toolbar}>
                    <Text style={s.muted}>Fenêtres hebdo :</Text>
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
                      onChangeText={setEditWinStart}
                      placeholder="09:00"
                      placeholderTextColor="#a7a7b3"
                    />
                    <TextInput
                      style={[s.input, { width: 84, paddingVertical: 8 }]}
                      value={editWinEnd}
                      onChangeText={setEditWinEnd}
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
                          onMessage('Horaires HH:MM invalides.');
                          return;
                        }
                        patchCampaign(camp.id, (c) => ({
                          ...c,
                          windows: [
                            ...c.windows,
                            { weekday: editWinWeekday, start_second: startSec, end_second: endSec },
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

                  <Text style={s.muted}>Exceptions / jours d’exclusion :</Text>
                  <View style={s.toolbar}>
                    <TextInput
                      style={[s.input, { width: 150, paddingVertical: 8 }]}
                      value={excStart}
                      onChangeText={setExcStart}
                      placeholder="Début YYYY-MM-DD"
                      placeholderTextColor="#a7a7b3"
                    />
                    <TextInput
                      style={[s.input, { width: 150, paddingVertical: 8 }]}
                      value={excEnd}
                      onChangeText={setExcEnd}
                      placeholder="Fin YYYY-MM-DD"
                      placeholderTextColor="#a7a7b3"
                    />
                    <TextInput
                      style={[s.input, { width: 200, paddingVertical: 8 }]}
                      value={excReason}
                      onChangeText={setExcReason}
                      placeholder="Motif (ex: Inventaire)"
                      placeholderTextColor="#a7a7b3"
                    />
                    <Button
                      label="+ Exception"
                      onPress={() => {
                        const start = parseDateInputToUnix(excStart);
                        const endBase = parseDateInputToUnix(excEnd || excStart);
                        const reason = excReason.trim();
                        if (start === null || endBase === null || !reason) {
                          onMessage('Renseignez une date YYYY-MM-DD et un motif.');
                          return;
                        }
                        const end = endBase + 86_399;
                        if (end < start) {
                          onMessage('La date de fin d’exception doit être postérieure au début.');
                          return;
                        }
                        patchCampaign(camp.id, (c) => ({
                          ...c,
                          exceptions: [
                            ...(c.exceptions ?? []),
                            {
                              id: `exc-${Date.now().toString(36)}`,
                              starts_at_unix: start,
                              ends_at_unix: end,
                              reason,
                            },
                          ],
                        }));
                        setExcStart('');
                        setExcEnd('');
                        setExcReason('');
                      }}
                    />
                  </View>

                  {(camp.exceptions ?? []).map((exc) => (
                    <View key={exc.id} style={s.toolbar}>
                      <Text style={s.text}>
                        {formatUnixToDateInput(exc.starts_at_unix)} →{' '}
                        {formatUnixToDateInput(exc.ends_at_unix)} · {exc.reason}
                      </Text>
                      <Button
                        label="Retirer exception"
                        onPress={() =>
                          patchCampaign(camp.id, (c) => ({
                            ...c,
                            exceptions: (c.exceptions ?? []).filter((e) => e.id !== exc.id),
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
      </View>

      <View style={s.card}>
        <Text style={[s.heading, { marginTop: 0 }]}>Simulation avant publication</Text>
        <View style={s.toolbar}>
          <TextInput
            style={[s.input, { width: 230, paddingVertical: 8 }]}
            value={simulationInput}
            onChangeText={setSimulationInput}
            placeholder="YYYY-MM-DD HH:MM ou UTC"
            placeholderTextColor="#a7a7b3"
          />
          <Button
            label="Simuler maintenant"
            active
            disabled={busy}
            onPress={() => onSimulate()}
          />
          <Button
            label="Simuler cette date"
            disabled={busy || !simulationInput.trim()}
            onPress={runCustomSimulation}
          />
        </View>

        {simulation && (
          <View style={s.subCard}>
            <Text style={s.text}>
              Résultat ({simulation.timezone} · jour ISO {simulation.weekday} ·{' '}
              {formatHhMm(simulation.second_of_day)}) :
            </Text>
            {simulation.displays.map((sim) => {
              const plName = sim.selected_playlist_id
                ? config.playlists.find((p) => p.id === sim.selected_playlist_id)?.name ??
                  sim.selected_playlist_id
                : 'Aucune';
              const campName = sim.selected_campaign_id
                ? config.campaigns.find((c) => c.id === sim.selected_campaign_id)?.name ??
                  sim.selected_campaign_id
                : null;
              return (
                <View key={sim.display_id}>
                  <Text style={s.muted}>
                    • {sim.display_label} : {plName}
                    {campName ? ` (campagne « ${campName} »)` : ''} [{sim.reason}]
                  </Text>
                  {sim.overlapping_campaign_ids.length > 0 && (
                    <Text style={s.message}>
                      Chevauchement (priorité inférieure) :{' '}
                      {sim.overlapping_campaign_ids
                        .map((cid) => config.campaigns.find((c) => c.id === cid)?.name ?? cid)
                        .join(', ')}
                    </Text>
                  )}
                </View>
              );
            })}
          </View>
        )}
      </View>
    </View>
  );
}

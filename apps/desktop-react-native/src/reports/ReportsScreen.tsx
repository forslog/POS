import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  AuthenticatedActor,
  DeviceCredentials,
  OutboxEventDto,
  RegisterSessionDto,
  SyncStatus,
  ZReportDto,
  storeApi,
} from '../api/storeApi';
import { actorHasPermission } from '../auth/LocalAuthPanel';

type Props = {
  sessionToken: string;
  device: DeviceCredentials;
  orgId: string;
  storeId: string;
  actor: AuthenticatedActor;
};

function formatDzd(minor: number): string {
  return `${(minor / 100).toFixed(2)} DA`;
}

export function ReportsScreen({ sessionToken, device, orgId, storeId, actor }: Props) {
  const [sessions, setSessions] = useState<RegisterSessionDto[]>([]);
  const [selectedZ, setSelectedZ] = useState<ZReportDto | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [outboxEvents, setOutboxEvents] = useState<OutboxEventDto[]>([]);
  const [receiptInputs, setReceiptInputs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const canManageSync = actorHasPermission(actor, orgId, null, 'sync.manage');

  useEffect(() => {
    void refreshReports();
  }, [sessionToken, device.deviceId, storeId, orgId]);

  async function refreshReports() {
    setBusy(true);
    setError('');
    try {
      const sessList = await storeApi.listRegisterSessions(sessionToken, device, storeId);
      setSessions(sessList);
      if (canManageSync) {
        const [st, ev] = await Promise.all([
          storeApi.syncStatus(sessionToken, device),
          storeApi.listOutboxEvents(sessionToken, device, orgId, false),
        ]);
        setSyncStatus(st);
        setOutboxEvents(ev);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Chargement rapports impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleInspectZ(sessionId: string) {
    setBusy(true);
    setError('');
    try {
      const report = await storeApi.getSessionZReport(sessionToken, device, storeId, sessionId);
      setSelectedZ(report);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Chargement rapport Z impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleClaimOutbox() {
    setBusy(true);
    setError('');
    try {
      const claimed = await storeApi.listOutboxEvents(sessionToken, device, orgId, true);
      setMessage(`${claimed.length} événement(s) outbox réservé(s) pour transmission cloud.`);
      await refreshReports();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Réservation outbox impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAckOutbox(eventId: string) {
    const claimToken = outboxEvents.find((event) => event.id === eventId)?.claim_token;
    if (!claimToken) {
      setError('Cet événement doit être réservé par ce poste avant acquittement.');
      return;
    }
    const receipt = (receiptInputs[eventId] ?? '').trim();
    if (receipt.length < 4) {
      setError('Un remote_receipt_id réel (4+ car.) confirmé par le cloud est obligatoire pour acquitter.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await storeApi.ackOutboxEvent(sessionToken, device, {
        organization_id: orgId,
        event_id: eventId,
        claim_token: claimToken,
        result: 'acked',
        remote_receipt_id: receipt,
      });
      setMessage(`Événement ${eventId.slice(0, 8)} acquitté avec reçu ${receipt}.`);
      await refreshReports();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Acquittement impossible.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View>
      <View style={styles.panel}>
        <Text style={styles.title}>Sessions de caisse & Rapports Z ({sessions.length})</Text>
        {sessions.map((s) => (
          <View key={s.id} style={styles.rowItem}>
            <View style={styles.flex1}>
              <Text style={styles.itemTitle}>
                {s.opened_by_name} · {s.status === 'open' ? 'Ouverte' : 'Clôturée'}
              </Text>
              <Text style={styles.meta}>
                Ouverture : {s.opened_at} · Fond : {formatDzd(s.opening_cash_minor)}
                {s.expected_cash_minor !== null ? ` · Attendu : ${formatDzd(s.expected_cash_minor)}` : ''}
                {s.variance_minor !== null ? ` · Écart : ${formatDzd(s.variance_minor)}` : ''}
              </Text>
            </View>
            <Pressable onPress={() => void handleInspectZ(s.id)} style={styles.smallBtn}>
              <Text style={styles.smallBtnText}>Voir Z</Text>
            </Pressable>
          </View>
        ))}

        {selectedZ ? (
          <View style={styles.zCard}>
            <Text style={styles.itemTitle}>Rapport Z — Session {selectedZ.session_id.slice(0, 8)}</Text>
            <Text style={styles.meta}>
              Tickets : {selectedZ.ticket_count} · Brut TTC : {formatDzd(selectedZ.gross_ttc_minor)} · Net HT : {formatDzd(selectedZ.net_ht_minor)} · TVA : {formatDzd(selectedZ.vat_minor)}
            </Text>
            <Text style={styles.meta}>
              Espèces : {formatDzd(selectedZ.cash_sales_minor)} · Carte : {formatDzd(selectedZ.card_sales_minor)} · Mixte : {formatDzd(selectedZ.mixed_sales_minor)}
            </Text>
            <Text style={styles.meta}>
              Espèces attendues : {formatDzd(selectedZ.expected_cash_minor)} · Écart : {formatDzd(selectedZ.variance_minor)}
            </Text>
          </View>
        ) : null}

        {error ? <Text style={styles.error}>{error}</Text> : null}
        {message ? <Text style={styles.success}>{message}</Text> : null}
      </View>

      {canManageSync ? (
        <View style={styles.panel}>
          <Text style={styles.title}>File de synchronisation local-first (Outbox)</Text>
          {syncStatus ? (
            <Text style={styles.meta}>
              En attente : {syncStatus.pending} · En cours : {syncStatus.in_flight} · Acquittés : {syncStatus.acked} · Conflits : {syncStatus.conflict} · Dead letter : {syncStatus.dead_letter}
            </Text>
          ) : null}
          <View style={[styles.row, { marginTop: 8 }]}>
            <Pressable onPress={() => void handleClaimOutbox()} disabled={busy} style={styles.secondaryBtn}>
              <Text style={styles.secondaryBtnText}>Réserver un lot (in_flight)</Text>
            </Pressable>
            <Pressable onPress={() => void refreshReports()} disabled={busy} style={styles.secondaryBtn}>
              <Text style={styles.secondaryBtnText}>Actualiser</Text>
            </Pressable>
          </View>
          {outboxEvents.slice(0, 12).map((ev) => (
            <View key={ev.id} style={styles.rowItem}>
              <View style={styles.flex1}>
                <Text style={styles.itemTitle}>
                  {ev.event_type} · [{ev.state}] (tentatives : {ev.attempts})
                </Text>
                <Text style={styles.meta}>
                  {ev.occurred_at} · {ev.aggregate_type}/{ev.aggregate_id.slice(0, 8)}
                </Text>
              </View>
              {ev.state === 'in_flight' && ev.claim_token ? (
                <View style={styles.row}>
                  <TextInput
                    value={receiptInputs[ev.id] ?? ''}
                    onChangeText={(txt: string) => setReceiptInputs((prev) => ({ ...prev, [ev.id]: txt }))}
                    placeholder="remote_receipt_id"
                    style={[styles.input, { width: 150, marginBottom: 0 }]}
                  />
                  <Pressable onPress={() => void handleAckOutbox(ev.id)} style={styles.smallBtn}>
                    <Text style={styles.smallBtnText}>Acquitter</Text>
                  </Pressable>
                </View>
              ) : ev.state !== 'acked' ? (
                <Text style={styles.meta}>Réserver cet événement avant acquittement.</Text>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { backgroundColor: '#fff', borderRadius: 14, padding: 20, marginBottom: 16, borderWidth: 1, borderColor: '#e7ebf1' },
  title: { color: '#1b293d', fontSize: 16, fontWeight: '700', marginBottom: 10 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 8 },
  rowItem: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#f1f5f9', gap: 8 },
  flex1: { flex: 1, minWidth: 160 },
  itemTitle: { color: '#172235', fontSize: 13, fontWeight: '700' },
  meta: { color: '#637187', fontSize: 12, lineHeight: 18 },
  input: { borderWidth: 1, borderColor: '#d0d7e2', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13, color: '#172235', backgroundColor: '#fafbfd', marginBottom: 8 },
  secondaryBtn: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 9, backgroundColor: '#f8fafc', alignSelf: 'flex-start' },
  secondaryBtnText: { color: '#1b293d', fontSize: 12, fontWeight: '700' },
  smallBtn: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 6, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: '#fff' },
  smallBtnText: { color: '#1b293d', fontSize: 11, fontWeight: '700' },
  zCard: { backgroundColor: '#f8fafc', borderRadius: 10, padding: 12, marginTop: 10, borderWidth: 1, borderColor: '#dce3ee' },
  error: { color: '#b91c1c', fontSize: 12, fontWeight: '600', marginTop: 8 },
  success: { color: '#047857', fontSize: 12, fontWeight: '600', marginTop: 8 },
});

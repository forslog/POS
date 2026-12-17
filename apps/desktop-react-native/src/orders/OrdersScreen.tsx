import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  AuthenticatedActor,
  CodCollectionDto,
  DeliveryZoneDto,
  DeviceCredentials,
  ProductWithStockDto,
  WebOrderDto,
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

const VALID_SIGNATURE_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

export function OrdersScreen({ sessionToken, device, orgId, storeId, actor }: Props) {
  const [zones, setZones] = useState<DeliveryZoneDto[]>([]);
  const [orders, setOrders] = useState<WebOrderDto[]>([]);
  const [products, setProducts] = useState<ProductWithStockDto[]>([]);
  const [codCollections, setCodCollections] = useState<CodCollectionDto[]>([]);

  const [zoneWilaya, setZoneWilaya] = useState('Alger');
  const [zoneCommune, setZoneCommune] = useState('Hydra');
  const [zoneFeeDzd, setZoneFeeDzd] = useState('400');

  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [orderWilaya, setOrderWilaya] = useState('Alger');
  const [orderCommune, setOrderCommune] = useState('Hydra');
  const [orderAddress, setOrderAddress] = useState('');
  const [selectedProdId, setSelectedProdId] = useState('');
  const [orderQty, setOrderQty] = useState('1');

  const [otpInputs, setOtpInputs] = useState<Record<string, string>>({});
  const [courierUid, setCourierUid] = useState(actor.user_id);
  const [courierName, setCourierName] = useState(actor.display_name);
  const [handedOverDzd, setHandedOverDzd] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const canManageZones = actorHasPermission(actor, orgId, storeId, 'deliveries.manage_zones');
  const canRecordCod = actorHasPermission(actor, orgId, storeId, 'cod.record_collection');
  const canReconcile = actorHasPermission(actor, orgId, storeId, 'cod.reconcile');

  useEffect(() => {
    void refreshOrders();
  }, [sessionToken, device.deviceId, storeId]);

  async function refreshOrders() {
    setBusy(true);
    setError('');
    try {
      const [zList, oList, pList, cList] = await Promise.all([
        storeApi.listDeliveryZones(sessionToken, device, storeId),
        storeApi.listOrders(sessionToken, device, storeId),
        storeApi.listProducts(sessionToken, device, storeId).catch(() => []),
        storeApi.listCodCollections(sessionToken, device, storeId).catch(() => []),
      ]);
      setZones(zList);
      setOrders(oList);
      setProducts(pList);
      setCodCollections(cList);
      if (!selectedProdId && pList[0]) {
        setSelectedProdId(pList[0].id);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Chargement commandes impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveZone() {
    setBusy(true);
    setError('');
    try {
      const feeMinor = Math.round((Number.parseFloat(zoneFeeDzd) || 0) * 100);
      await storeApi.upsertDeliveryZone(sessionToken, device, storeId, {
        wilaya: zoneWilaya.trim(),
        commune: zoneCommune.trim(),
        fee_minor: feeMinor,
      });
      setMessage(`Zone ${zoneWilaya} / ${zoneCommune} enregistrée.`);
      await refreshOrders();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Enregistrement zone impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateOrder() {
    if (!selectedProdId) return;
    setBusy(true);
    setError('');
    try {
      const qty = Number.parseFloat(orderQty) || 1;
      const res = await storeApi.createOrder(sessionToken, device, storeId, {
        idempotency_key: `ord-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        customer_name: custName.trim(),
        customer_phone: custPhone.trim(),
        wilaya: orderWilaya.trim(),
        commune: orderCommune.trim(),
        address_line: orderAddress.trim(),
        fulfillment_mode: 'home_delivery',
        items: [{ product_id: selectedProdId, quantity: qty }],
      });
      setCustName('');
      setCustPhone('');
      setOrderAddress('');
      setMessage(`Commande ${res.order.orderNumber} créée (OTP livraison : ${res.order.deliveryOtp}).`);
      await refreshOrders();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Création commande impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleOrderStep(orderId: string, nextStatus: string) {
    setBusy(true);
    setError('');
    try {
      const updated = await storeApi.transitionOrder(sessionToken, device, storeId, orderId, nextStatus);
      setMessage(`Commande ${updated.orderNumber} -> ${updated.orderStatus}.`);
      await refreshOrders();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Transition commande impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeliveryStep(orderId: string, nextStatus: string) {
    setBusy(true);
    setError('');
    try {
      const updated = await storeApi.transitionDelivery(sessionToken, device, storeId, orderId, {
        next_status: nextStatus,
        assigned_courier_uid: nextStatus === 'assigned' ? actor.user_id : undefined,
        assigned_courier_name: nextStatus === 'assigned' ? actor.display_name : undefined,
      });
      setMessage(`Livraison ${updated.orderNumber} -> ${updated.deliveryStatus}.`);
      await refreshOrders();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Transition livraison impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRecordCod(order: WebOrderDto) {
    setBusy(true);
    setError('');
    try {
      const otp = (otpInputs[order.id] ?? '').trim();
      const res = await storeApi.recordCodCollection(sessionToken, device, storeId, order.id, {
        idempotency_key: `cod-${order.id}-${Date.now()}`,
        amount_minor: order.totalMinor,
        recipient_name: order.customerName,
        otp_input: otp,
        signature_data_url: VALID_SIGNATURE_PNG,
      });
      setMessage(`COD ${formatDzd(res.collection.amountMinor)} encaissé pour ${order.orderNumber}.`);
      await refreshOrders();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Encaissement COD refusé.');
    } finally {
      setBusy(false);
    }
  }

  async function handleReconcileCod() {
    setBusy(true);
    setError('');
    try {
      const handedMinor = Math.round((Number.parseFloat(handedOverDzd) || 0) * 100);
      const rec = await storeApi.reconcileCod(sessionToken, device, storeId, {
        courier_uid: courierUid.trim(),
        courier_name: courierName.trim(),
        handed_over_minor: handedMinor,
      });
      setHandedOverDzd('');
      setMessage(
        `Rapprochement COD effectué : attendu ${formatDzd(rec.expectedMinor)}, remis ${formatDzd(rec.handedOverMinor)}, écart ${formatDzd(rec.varianceMinor)}.`,
      );
      await refreshOrders();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Rapprochement COD impossible.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View>
      {canManageZones ? (
        <View style={styles.panel}>
          <Text style={styles.title}>Zones de livraison ({zones.length})</Text>
          <View style={styles.row}>
            <TextInput value={zoneWilaya} onChangeText={setZoneWilaya} placeholder="Wilaya" style={[styles.input, styles.flex1]} />
            <TextInput value={zoneCommune} onChangeText={setZoneCommune} placeholder="Commune" style={[styles.input, styles.flex1]} />
            <TextInput value={zoneFeeDzd} onChangeText={setZoneFeeDzd} keyboardType="numeric" placeholder="Frais (DA)" style={[styles.input, styles.flex1]} />
            <Pressable onPress={() => void handleSaveZone()} disabled={busy} style={styles.secondaryBtn}>
              <Text style={styles.secondaryBtnText}>Enregistrer zone</Text>
            </Pressable>
          </View>
          {zones.map((z) => (
            <Text key={z.id} style={styles.meta}>
              • {z.wilaya} / {z.commune || 'Toutes'} : {formatDzd(z.feeMinor)}
            </Text>
          ))}
        </View>
      ) : null}

      <View style={styles.panel}>
        <Text style={styles.title}>Créer une commande locale / livraison</Text>
        <View style={styles.chipRow}>
          {products.slice(0, 8).map((p) => (
            <Pressable
              key={p.id}
              onPress={() => setSelectedProdId(p.id)}
              style={[styles.chip, selectedProdId === p.id && styles.chipActive]}
            >
              <Text style={selectedProdId === p.id ? styles.chipTextActive : styles.chipText}>
                {p.name} ({formatDzd(p.unit_price_minor)})
              </Text>
            </Pressable>
          ))}
        </View>
        <View style={styles.row}>
          <TextInput value={custName} onChangeText={setCustName} placeholder="Client" style={[styles.input, styles.flex1]} />
          <TextInput value={custPhone} onChangeText={setCustPhone} placeholder="Téléphone" style={[styles.input, styles.flex1]} />
          <TextInput value={orderQty} onChangeText={setOrderQty} keyboardType="numeric" placeholder="Qté" style={[styles.input, { width: 80 }]} />
        </View>
        <View style={styles.row}>
          <TextInput value={orderWilaya} onChangeText={setOrderWilaya} placeholder="Wilaya" style={[styles.input, styles.flex1]} />
          <TextInput value={orderCommune} onChangeText={setOrderCommune} placeholder="Commune" style={[styles.input, styles.flex1]} />
          <TextInput value={orderAddress} onChangeText={setOrderAddress} placeholder="Adresse" style={[styles.input, styles.flex1]} />
        </View>
        <Pressable onPress={() => void handleCreateOrder()} disabled={busy || !selectedProdId} style={styles.primaryBtn}>
          <Text style={styles.primaryBtnText}>Enregistrer la commande</Text>
        </Pressable>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {message ? <Text style={styles.success}>{message}</Text> : null}
      </View>

      <View style={styles.panel}>
        <Text style={styles.title}>Commandes & livraisons ({orders.length})</Text>
        {orders.map((ord) => (
          <View key={ord.id} style={styles.card}>
            <Text style={styles.itemTitle}>
              {ord.orderNumber} · {ord.customerName} ({ord.customerPhone}) · {formatDzd(ord.totalMinor)}
            </Text>
            <Text style={styles.meta}>
              {ord.wilaya}/{ord.commune} · Commande : {ord.orderStatus} · Livraison : {ord.deliveryStatus} · Paiement : {ord.paymentStatus} · OTP : {ord.deliveryOtp}
            </Text>
            <View style={styles.chipRow}>
              {ord.orderStatus === 'placed' ? (
                <Pressable onPress={() => void handleOrderStep(ord.id, 'accepted')} style={styles.smallBtn}>
                  <Text style={styles.smallBtnText}>Accepter (réserver stock)</Text>
                </Pressable>
              ) : null}
              {ord.orderStatus === 'accepted' ? (
                <Pressable onPress={() => void handleOrderStep(ord.id, 'preparing')} style={styles.smallBtn}>
                  <Text style={styles.smallBtnText}>Préparer</Text>
                </Pressable>
              ) : null}
              {ord.orderStatus === 'preparing' ? (
                <Pressable onPress={() => void handleOrderStep(ord.id, 'ready_for_dispatch')} style={styles.smallBtn}>
                  <Text style={styles.smallBtnText}>Prête expédition</Text>
                </Pressable>
              ) : null}
              {ord.orderStatus === 'ready_for_dispatch' && ord.deliveryStatus === 'scheduled' ? (
                <Pressable onPress={() => void handleDeliveryStep(ord.id, 'assigned')} style={styles.smallBtn}>
                  <Text style={styles.smallBtnText}>M'assigner la livraison</Text>
                </Pressable>
              ) : null}
              {ord.deliveryStatus === 'assigned' ? (
                <Pressable onPress={() => void handleDeliveryStep(ord.id, 'out_for_delivery')} style={styles.smallBtn}>
                  <Text style={styles.smallBtnText}>En tournée</Text>
                </Pressable>
              ) : null}
            </View>
            {canRecordCod && ord.deliveryStatus === 'out_for_delivery' ? (
              <View style={styles.row}>
                <TextInput
                  value={otpInputs[ord.id] ?? ''}
                  onChangeText={(txt: string) => setOtpInputs((prev) => ({ ...prev, [ord.id]: txt }))}
                  placeholder="OTP client"
                  style={[styles.input, { width: 140, marginBottom: 0 }]}
                />
                <Pressable onPress={() => void handleRecordCod(ord)} style={styles.primaryBtn}>
                  <Text style={styles.primaryBtnText}>Confirmer livraison + COD</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        ))}
      </View>

      {canReconcile ? (
        <View style={styles.panel}>
          <Text style={styles.title}>Rapprochement espèces COD ({codCollections.filter((c) => !c.reconciled).length} en attente)</Text>
          {codCollections.slice(0, 8).map((c) => (
            <Text key={c.id} style={styles.meta}>
              • {c.orderNumber} · {c.courierName} · {formatDzd(c.amountMinor)} · {c.reconciled ? 'Rapproché' : 'En attente'}
            </Text>
          ))}
          <View style={[styles.row, { marginTop: 10 }]}>
            <TextInput value={courierUid} onChangeText={setCourierUid} placeholder="UID livreur" style={[styles.input, styles.flex1]} />
            <TextInput value={courierName} onChangeText={setCourierName} placeholder="Nom livreur" style={[styles.input, styles.flex1]} />
            <TextInput value={handedOverDzd} onChangeText={setHandedOverDzd} keyboardType="numeric" placeholder="Espèces remises (DA)" style={[styles.input, styles.flex1]} />
            <Pressable onPress={() => void handleReconcileCod()} disabled={busy} style={styles.primaryBtn}>
              <Text style={styles.primaryBtnText}>Rapprocher</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { backgroundColor: '#fff', borderRadius: 14, padding: 20, marginBottom: 16, borderWidth: 1, borderColor: '#e7ebf1' },
  title: { color: '#1b293d', fontSize: 16, fontWeight: '700', marginBottom: 10 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 8 },
  flex1: { flex: 1, minWidth: 140 },
  input: { borderWidth: 1, borderColor: '#d0d7e2', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13, color: '#172235', backgroundColor: '#fafbfd', marginBottom: 8 },
  primaryBtn: { backgroundColor: '#3158c9', borderRadius: 8, paddingHorizontal: 16, paddingVertical: 10, alignSelf: 'flex-start' },
  primaryBtnText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  secondaryBtn: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 9, backgroundColor: '#f8fafc', alignSelf: 'flex-start' },
  secondaryBtnText: { color: '#1b293d', fontSize: 12, fontWeight: '700' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6, marginBottom: 8 },
  chip: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 16, paddingHorizontal: 10, paddingVertical: 5, backgroundColor: '#f8fafc' },
  chipActive: { borderColor: '#3158c9', backgroundColor: '#e9efff' },
  chipText: { color: '#475569', fontSize: 12, fontWeight: '600' },
  chipTextActive: { color: '#244fbe', fontSize: 12, fontWeight: '700' },
  card: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  itemTitle: { color: '#172235', fontSize: 13, fontWeight: '700' },
  meta: { color: '#637187', fontSize: 12, lineHeight: 18 },
  smallBtn: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 6, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: '#fff' },
  smallBtnText: { color: '#1b293d', fontSize: 11, fontWeight: '700' },
  error: { color: '#b91c1c', fontSize: 12, fontWeight: '600', marginTop: 8 },
  success: { color: '#047857', fontSize: 12, fontWeight: '600', marginTop: 8 },
});

import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  AuthenticatedActor,
  DeviceCredentials,
  PurchaseOrderDto,
  StockBalanceDto,
  StockCountDto,
  StockMovementDto,
  SupplierDto,
  storeApi,
} from '../api/storeApi';
import { actorHasPermission } from '../auth/LocalAuthPanel';
import { extractScanIdentifiers, resolveScannedProduct, shouldIgnoreDuplicateScanBurst } from '../utils/scanner';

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

export function StockScreen({ sessionToken, device, orgId, storeId, actor }: Props) {
  const [balances, setBalances] = useState<StockBalanceDto[]>([]);
  const [movements, setMovements] = useState<StockMovementDto[]>([]);
  const [counts, setCounts] = useState<StockCountDto[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierDto[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrderDto[]>([]);

  const [selectedProductId, setSelectedProductId] = useState('');
  const [adjustDelta, setAdjustDelta] = useState('');
  const [adjustNote, setAdjustNote] = useState('');
  const [countNote, setCountNote] = useState('');
  const [countQtyInputs, setCountQtyInputs] = useState<Record<string, string>>({});

  const [supName, setSupName] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supWilaya, setSupWilaya] = useState('Alger');
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poProductId, setPoProductId] = useState('');
  const [poQty, setPoQty] = useState('10');
  const [poCostDzd, setPoCostDzd] = useState('100');
  const [scanCode, setScanCode] = useState('');
  const [lastScan, setLastScan] = useState<{ code: string; atMs: number } | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const canManageSuppliers = actorHasPermission(actor, orgId, storeId, 'suppliers.manage');

  useEffect(() => {
    void refreshStock();
  }, [sessionToken, device.deviceId, storeId]);

  async function refreshStock() {
    setBusy(true);
    setError('');
    try {
      const [stockRes, countList, supList, poList] = await Promise.all([
        storeApi.listStock(sessionToken, device, storeId),
        storeApi.listStockCounts(sessionToken, device, storeId),
        storeApi.listSuppliers(sessionToken, device, storeId).catch(() => []),
        storeApi.listPurchaseOrders(sessionToken, device, storeId).catch(() => []),
      ]);
      setBalances(stockRes.balances);
      setMovements(stockRes.recent_movements);
      setCounts(countList);
      setSuppliers(supList);
      setPurchaseOrders(poList);
      if (!selectedProductId && stockRes.balances[0]) {
        setSelectedProductId(stockRes.balances[0].product_id);
      }
      if (!poProductId && stockRes.balances[0]) {
        setPoProductId(stockRes.balances[0].product_id);
      }
      if (!poSupplierId && supList[0]) {
        setPoSupplierId(supList[0].id);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Chargement stock impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAdjustStock() {
    if (!selectedProductId) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const delta = Number.parseFloat(adjustDelta);
      if (!Number.isFinite(delta) || delta === 0) {
        throw new Error('Quantité d’ajustement invalide.');
      }
      await storeApi.adjustStock(sessionToken, device, storeId, {
        idempotency_key: `adj-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        product_id: selectedProductId,
        delta,
        reason: 'adjustment',
        note: adjustNote.trim() || undefined,
      });
      setAdjustDelta('');
      setAdjustNote('');
      setMessage('Mouvement de stock enregistré.');
      await refreshStock();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Ajustement stock impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleStartCount() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const started = await storeApi.startStockCount(sessionToken, device, storeId, countNote.trim() || undefined);
      setCountNote('');
      setMessage(`Inventaire ${started.count_number} démarré.`);
      await refreshStock();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Démarrage inventaire impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRecordCountLine(countId: string, productId: string) {
    const qty = Number.parseFloat(countQtyInputs[productId] ?? '');
    if (!Number.isFinite(qty) || qty < 0) {
      setError('Saisissez une quantité comptée valide (>= 0).');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await storeApi.recordStockCountLine(sessionToken, device, storeId, countId, productId, qty);
      setMessage('Ligne comptée enregistrée.');
      await refreshStock();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Enregistrement comptage impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleFinalizeCount(countId: string) {
    setBusy(true);
    setError('');
    try {
      const res = await storeApi.finalizeStockCount(sessionToken, device, storeId, countId);
      setMessage(`Inventaire ${res.count_number} clôturé (${res.adjustments} écart(s) appliqués).`);
      await refreshStock();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Finalisation inventaire impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateSupplier() {
    setBusy(true);
    setError('');
    try {
      const created = await storeApi.createSupplier(sessionToken, device, storeId, {
        name: supName.trim(),
        phone: supPhone.trim(),
        wilaya: supWilaya.trim(),
      });
      setSupName('');
      setSupPhone('');
      setPoSupplierId(created.id);
      setMessage(`Fournisseur ${created.name} ajouté.`);
      await refreshStock();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Création fournisseur impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreatePo() {
    if (!poSupplierId || !poProductId) return;
    setBusy(true);
    setError('');
    try {
      const qty = Number.parseFloat(poQty) || 0;
      const costMinor = Math.round((Number.parseFloat(poCostDzd) || 0) * 100);
      const po = await storeApi.createPurchaseOrder(sessionToken, device, storeId, {
        supplier_id: poSupplierId,
        lines: [{ product_id: poProductId, quantity: qty, unit_cost_minor: costMinor }],
      });
      setMessage(`Bon d'achat ${po.poNumber} créé.`);
      await refreshStock();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Création bon de commande impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleReceivePo(poId: string) {
    setBusy(true);
    setError('');
    try {
      const updated = await storeApi.receivePurchaseOrder(sessionToken, device, storeId, poId);
      setMessage(`Bon ${updated.poNumber} réceptionné et stock incrémenté.`);
      await refreshStock();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Réception impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleStockScan() {
    const raw = scanCode.trim();
    if (!raw) return;
    const nowMs = Date.now();
    if (shouldIgnoreDuplicateScanBurst(lastScan, raw, nowMs)) {
      setScanCode('');
      return;
    }
    setLastScan({ code: raw.toLowerCase(), atMs: nowMs });
    const identifiers = extractScanIdentifiers(raw);
    const lookupCode = identifiers.at(-1) ?? raw;
    setError('');
    try {
      const scanned = await storeApi.scanProduct(sessionToken, device, storeId, lookupCode);
      const localMatch = resolveScannedProduct([scanned], raw) ?? scanned;
      setSelectedProductId(localMatch.id);
      setPoProductId(localMatch.id);
      setScanCode('');
      setMessage(`Article sélectionné par scan : ${localMatch.name} (${localMatch.sku}).`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Code scanné introuvable en stock.');
    }
  }

  const activeCount = counts.find((c) => c.status === 'in_progress') ?? null;

  return (
    <View>
      <View style={styles.panel}>
        <Text style={styles.title}>Niveaux de stock & ajustement manuel</Text>
        <View style={styles.row}>
          <TextInput
            value={scanCode}
            onChangeText={setScanCode}
            onSubmitEditing={() => void handleStockScan()}
            placeholder="Scanner un code-barres, SKU ou QR…"
            style={[styles.input, styles.flex1]}
          />
          <Pressable onPress={() => void handleStockScan()} disabled={busy} style={styles.secondaryBtn}>
            <Text style={styles.secondaryBtnText}>Cibler l'article</Text>
          </Pressable>
        </View>
        <View style={styles.chipRow}>
          {balances.slice(0, 12).map((b) => (
            <Pressable
              key={b.product_id}
              onPress={() => setSelectedProductId(b.product_id)}
              style={[styles.chip, selectedProductId === b.product_id && styles.chipActive]}
            >
              <Text style={selectedProductId === b.product_id ? styles.chipTextActive : styles.chipText}>
                {b.name} ({b.available_quantity})
              </Text>
            </Pressable>
          ))}
        </View>
        <View style={styles.row}>
          <TextInput
            value={adjustDelta}
            onChangeText={setAdjustDelta}
            keyboardType="numeric"
            placeholder="Variation (+10 ou -2)"
            style={[styles.input, styles.flex1]}
          />
          <TextInput
            value={adjustNote}
            onChangeText={setAdjustNote}
            placeholder="Motif / note"
            style={[styles.input, styles.flex1]}
          />
          <Pressable onPress={() => void handleAdjustStock()} disabled={busy || !selectedProductId} style={styles.primaryBtn}>
            <Text style={styles.primaryBtnText}>Appliquer</Text>
          </Pressable>
        </View>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {message ? <Text style={styles.success}>{message}</Text> : null}
      </View>

      <View style={styles.panel}>
        <Text style={styles.title}>Inventaire tournant / physique</Text>
        {activeCount ? (
          <View>
            <Text style={styles.notice}>
              Inventaire actif : {activeCount.count_number} ({activeCount.lines.length} articles)
            </Text>
            {activeCount.lines.slice(0, 15).map((line) => (
              <View key={line.id} style={styles.lineRow}>
                <View style={styles.flex1}>
                  <Text style={styles.itemTitle}>
                    {line.snapshot_name} ({line.snapshot_sku})
                  </Text>
                  <Text style={styles.meta}>
                    Attendu : {line.expected_quantity} · Compté :{' '}
                    {line.counted_quantity === null ? 'Non saisi' : line.counted_quantity}
                  </Text>
                </View>
                <TextInput
                  value={countQtyInputs[line.product_id] ?? ''}
                  onChangeText={(txt: string) =>
                    setCountQtyInputs((prev) => ({ ...prev, [line.product_id]: txt }))
                  }
                  keyboardType="numeric"
                  placeholder="Qté"
                  style={[styles.input, { width: 80, marginBottom: 0 }]}
                />
                <Pressable
                  onPress={() => void handleRecordCountLine(activeCount.id, line.product_id)}
                  style={styles.smallBtn}
                >
                  <Text style={styles.smallBtnText}>OK</Text>
                </Pressable>
              </View>
            ))}
            <View style={[styles.row, { marginTop: 10 }]}>
              <Pressable onPress={() => void handleFinalizeCount(activeCount.id)} style={styles.primaryBtn}>
                <Text style={styles.primaryBtnText}>Clôturer l'inventaire</Text>
              </Pressable>
              <Pressable
                onPress={() => void storeApi.cancelStockCount(sessionToken, device, storeId, activeCount.id).then(refreshStock)}
                style={styles.secondaryBtn}
              >
                <Text style={styles.secondaryBtnText}>Annuler</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <View style={styles.row}>
            <TextInput
              value={countNote}
              onChangeText={setCountNote}
              placeholder="Libellé de l'inventaire"
              style={[styles.input, styles.flex1]}
            />
            <Pressable onPress={() => void handleStartCount()} disabled={busy} style={styles.primaryBtn}>
              <Text style={styles.primaryBtnText}>Démarrer un inventaire</Text>
            </Pressable>
          </View>
        )}
      </View>

      {canManageSuppliers ? (
        <View style={styles.panel}>
          <Text style={styles.title}>Fournisseurs & bons de commande d'achat</Text>
          <View style={styles.row}>
            <TextInput value={supName} onChangeText={setSupName} placeholder="Nom fournisseur" style={[styles.input, styles.flex1]} />
            <TextInput value={supPhone} onChangeText={setSupPhone} placeholder="Téléphone" style={[styles.input, styles.flex1]} />
            <TextInput value={supWilaya} onChangeText={setSupWilaya} placeholder="Wilaya" style={[styles.input, styles.flex1]} />
            <Pressable onPress={() => void handleCreateSupplier()} disabled={busy || !supName.trim()} style={styles.secondaryBtn}>
              <Text style={styles.secondaryBtnText}>Ajouter fournisseur</Text>
            </Pressable>
          </View>

          {suppliers.length > 0 && balances.length > 0 ? (
            <View style={styles.section}>
              <Text style={styles.subTitle}>Créer un bon de commande</Text>
              <View style={styles.chipRow}>
                {suppliers.map((s) => (
                  <Pressable
                    key={s.id}
                    onPress={() => setPoSupplierId(s.id)}
                    style={[styles.chip, poSupplierId === s.id && styles.chipActive]}
                  >
                    <Text style={poSupplierId === s.id ? styles.chipTextActive : styles.chipText}>{s.name}</Text>
                  </Pressable>
                ))}
              </View>
              <View style={styles.row}>
                <TextInput value={poQty} onChangeText={setPoQty} keyboardType="numeric" placeholder="Qté" style={[styles.input, styles.flex1]} />
                <TextInput value={poCostDzd} onChangeText={setPoCostDzd} keyboardType="numeric" placeholder="Coût unitaire (DA)" style={[styles.input, styles.flex1]} />
                <Pressable onPress={() => void handleCreatePo()} disabled={busy} style={styles.primaryBtn}>
                  <Text style={styles.primaryBtnText}>Créer bon d'achat</Text>
                </Pressable>
              </View>
            </View>
          ) : null}

          {purchaseOrders.map((po) => (
            <View key={po.id} style={styles.lineRow}>
              <View style={styles.flex1}>
                <Text style={styles.itemTitle}>
                  {po.poNumber} · {po.supplierName} · {formatDzd(po.totalCostMinor)}
                </Text>
                <Text style={styles.meta}>
                  Statut : {po.status} · {po.lines.length} ligne(s)
                </Text>
              </View>
              {po.status === 'ordered' || po.status === 'partially_received' ? (
                <Pressable onPress={() => void handleReceivePo(po.id)} style={styles.smallBtn}>
                  <Text style={styles.smallBtnText}>Réceptionner</Text>
                </Pressable>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}

      <View style={styles.panel}>
        <Text style={styles.title}>Journal immuable des mouvements ({movements.length})</Text>
        {movements.slice(0, 15).map((m) => (
          <Text key={m.id} style={styles.meta}>
            {m.created_at} · {m.sku} {m.product_name} : {m.delta > 0 ? `+${m.delta}` : m.delta} ({m.reason} / {m.reference_id})
          </Text>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { backgroundColor: '#fff', borderRadius: 14, padding: 20, marginBottom: 16, borderWidth: 1, borderColor: '#e7ebf1' },
  title: { color: '#1b293d', fontSize: 16, fontWeight: '700', marginBottom: 10 },
  subTitle: { color: '#1b293d', fontSize: 14, fontWeight: '700', marginBottom: 8 },
  notice: { color: '#047857', fontSize: 13, fontWeight: '600', marginBottom: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 8 },
  flex1: { flex: 1, minWidth: 140 },
  input: { borderWidth: 1, borderColor: '#d0d7e2', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13, color: '#172235', backgroundColor: '#fafbfd', marginBottom: 8 },
  primaryBtn: { backgroundColor: '#3158c9', borderRadius: 8, paddingHorizontal: 16, paddingVertical: 10, alignSelf: 'flex-start' },
  primaryBtnText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  secondaryBtn: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 9, backgroundColor: '#f8fafc', alignSelf: 'flex-start' },
  secondaryBtnText: { color: '#1b293d', fontSize: 12, fontWeight: '700' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  chip: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 16, paddingHorizontal: 10, paddingVertical: 5, backgroundColor: '#f8fafc' },
  chipActive: { borderColor: '#3158c9', backgroundColor: '#e9efff' },
  chipText: { color: '#475569', fontSize: 12, fontWeight: '600' },
  chipTextActive: { color: '#244fbe', fontSize: 12, fontWeight: '700' },
  section: { marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: '#edf0f4' },
  lineRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#f1f5f9', gap: 8 },
  itemTitle: { color: '#172235', fontSize: 13, fontWeight: '700' },
  meta: { color: '#637187', fontSize: 12, lineHeight: 18 },
  smallBtn: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 6, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: '#fff' },
  smallBtnText: { color: '#1b293d', fontSize: 11, fontWeight: '700' },
  error: { color: '#b91c1c', fontSize: 12, fontWeight: '600', marginTop: 8 },
  success: { color: '#047857', fontSize: 12, fontWeight: '600', marginTop: 8 },
});

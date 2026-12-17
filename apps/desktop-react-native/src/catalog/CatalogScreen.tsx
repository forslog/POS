import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  AuthenticatedActor,
  DeviceCredentials,
  ProductWithStockDto,
  storeApi,
} from '../api/storeApi';
import { actorHasPermission } from '../auth/LocalAuthPanel';
import { extractScanIdentifiers } from '../utils/scanner';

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

export function CatalogScreen({ sessionToken, device, orgId, storeId, actor }: Props) {
  const [products, setProducts] = useState<ProductWithStockDto[]>([]);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [priceDzd, setPriceDzd] = useState('');
  const [costDzd, setCostDzd] = useState('');
  const [taxPct, setTaxPct] = useState('19');
  const [initialStock, setInitialStock] = useState('0');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editPriceDzd, setEditPriceDzd] = useState('');

  const canUpdatePrice = actorHasPermission(actor, orgId, storeId, 'products.update_price');

  useEffect(() => {
    void loadProducts();
  }, [sessionToken, device.deviceId, storeId]);

  async function loadProducts(search = query) {
    setBusy(true);
    setError('');
    try {
      const identifiers = extractScanIdentifiers(search);
      const effectiveSearch = identifiers.length > 1 ? (identifiers.at(-1) ?? search) : search;
      const list = await storeApi.listProducts(sessionToken, device, storeId, effectiveSearch);
      setProducts(list);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Chargement catalogue impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateProduct() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const unitPriceMinor = Math.round((Number.parseFloat(priceDzd) || 0) * 100);
      const costPriceMinor = Math.round((Number.parseFloat(costDzd) || 0) * 100);
      const taxBps = Math.round((Number.parseFloat(taxPct) || 0) * 100);
      const stockQty = Number.parseFloat(initialStock) || 0;

      const created = await storeApi.createProduct(sessionToken, device, storeId, {
        sku: sku.trim(),
        barcode: barcode.trim(),
        name: name.trim(),
        category: category.trim(),
        unit: 'pcs',
        unit_price_minor: unitPriceMinor,
        cost_price_minor: costPriceMinor,
        tax_bps: taxBps,
        initial_stock: stockQty > 0 ? stockQty : undefined,
      });
      setSku('');
      setBarcode('');
      setName('');
      setCategory('');
      setPriceDzd('');
      setCostDzd('');
      setInitialStock('0');
      setMessage(`Article ${created.sku} créé avec succès.`);
      await loadProducts();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Création article impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSavePrice(product: ProductWithStockDto) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const newMinor = Math.round((Number.parseFloat(editPriceDzd) || 0) * 100);
      await storeApi.updateProduct(sessionToken, device, storeId, product.id, {
        expected_version: product.version,
        unit_price_minor: newMinor,
      });
      setEditingId(null);
      setMessage(`Prix de ${product.name} mis à jour.`);
      await loadProducts();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Mise à jour prix impossible.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View>
      <View style={styles.panel}>
        <Text style={styles.title}>Nouvel article</Text>
        <View style={styles.row}>
          <TextInput value={sku} onChangeText={setSku} placeholder="SKU (ex. ROB-001)" style={[styles.input, styles.flex1]} />
          <TextInput value={barcode} onChangeText={setBarcode} placeholder="Code-barres EAN" style={[styles.input, styles.flex1]} />
        </View>
        <View style={styles.row}>
          <TextInput value={name} onChangeText={setName} placeholder="Désignation" style={[styles.input, styles.flex1]} />
          <TextInput value={category} onChangeText={setCategory} placeholder="Catégorie" style={[styles.input, styles.flex1]} />
        </View>
        <View style={styles.row}>
          <TextInput value={priceDzd} onChangeText={setPriceDzd} keyboardType="numeric" placeholder="Prix vente TTC (DA)" style={[styles.input, styles.flex1]} />
          <TextInput value={costDzd} onChangeText={setCostDzd} keyboardType="numeric" placeholder="Prix achat (DA)" style={[styles.input, styles.flex1]} />
          <TextInput value={taxPct} onChangeText={setTaxPct} keyboardType="numeric" placeholder="TVA %" style={[styles.input, styles.flex1]} />
          <TextInput value={initialStock} onChangeText={setInitialStock} keyboardType="numeric" placeholder="Stock initial" style={[styles.input, styles.flex1]} />
        </View>
        <Pressable onPress={() => void handleCreateProduct()} disabled={busy} style={[styles.primaryBtn, busy && styles.disabled]}>
          <Text style={styles.primaryBtnText}>Créer l'article</Text>
        </Pressable>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {message ? <Text style={styles.success}>{message}</Text> : null}
      </View>

      <View style={styles.panel}>
        <Text style={styles.title}>Catalogue magasin ({products.length})</Text>
        <View style={styles.row}>
          <TextInput value={query} onChangeText={setQuery} placeholder="Filtrer par nom, SKU, code-barres…" style={[styles.input, styles.flex1]} />
          <Pressable onPress={() => void loadProducts(query)} disabled={busy} style={styles.secondaryBtn}>
            <Text style={styles.secondaryBtnText}>Rechercher</Text>
          </Pressable>
        </View>

        {products.map((p) => (
          <View key={p.id} style={styles.card}>
            <View style={styles.flex1}>
              <Text style={styles.itemTitle}>
                {p.name} ({p.sku})
              </Text>
              <Text style={styles.meta}>
                Code-barres : {p.barcode || '—'} · Prix : {formatDzd(p.unit_price_minor)} · TVA : {(p.tax_bps / 100).toFixed(0)}% · Stock dispo : {p.available_quantity} {p.unit}
              </Text>
            </View>
            {canUpdatePrice ? (
              editingId === p.id ? (
                <View style={styles.row}>
                  <TextInput
                    value={editPriceDzd}
                    onChangeText={setEditPriceDzd}
                    keyboardType="numeric"
                    placeholder="Nouveau prix DA"
                    style={[styles.input, { width: 120, marginBottom: 0 }]}
                  />
                  <Pressable onPress={() => void handleSavePrice(p)} style={styles.smallBtn}>
                    <Text style={styles.smallBtnText}>Valider</Text>
                  </Pressable>
                  <Pressable onPress={() => setEditingId(null)} style={styles.smallBtn}>
                    <Text style={styles.smallBtnText}>Annuler</Text>
                  </Pressable>
                </View>
              ) : (
                <Pressable
                  onPress={() => {
                    setEditingId(p.id);
                    setEditPriceDzd((p.unit_price_minor / 100).toString());
                  }}
                  style={styles.smallBtn}
                >
                  <Text style={styles.smallBtnText}>Modifier prix</Text>
                </Pressable>
              )
            ) : null}
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { backgroundColor: '#fff', borderRadius: 14, padding: 20, marginBottom: 16, borderWidth: 1, borderColor: '#e7ebf1' },
  title: { color: '#1b293d', fontSize: 16, fontWeight: '700', marginBottom: 10 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 8 },
  flex1: { flex: 1, minWidth: 150 },
  input: { borderWidth: 1, borderColor: '#d0d7e2', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13, color: '#172235', backgroundColor: '#fafbfd', marginBottom: 8 },
  primaryBtn: { backgroundColor: '#3158c9', borderRadius: 8, paddingHorizontal: 16, paddingVertical: 10, alignSelf: 'flex-start' },
  primaryBtnText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  secondaryBtn: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 9, backgroundColor: '#f8fafc', alignSelf: 'flex-start' },
  secondaryBtnText: { color: '#1b293d', fontSize: 12, fontWeight: '700' },
  disabled: { opacity: 0.5 },
  card: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#f1f5f9', gap: 10 },
  itemTitle: { color: '#172235', fontSize: 13, fontWeight: '700' },
  meta: { color: '#637187', fontSize: 12, marginTop: 2 },
  smallBtn: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 6, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: '#fff' },
  smallBtnText: { color: '#1b293d', fontSize: 11, fontWeight: '700' },
  error: { color: '#b91c1c', fontSize: 12, fontWeight: '600', marginTop: 8 },
  success: { color: '#047857', fontSize: 12, fontWeight: '600', marginTop: 8 },
});

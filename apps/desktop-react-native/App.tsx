import React, { useMemo, useState } from 'react';
import {
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  Pressable,
  View,
} from 'react-native';

type Space = 'caisse' | 'catalogue' | 'stock' | 'commandes' | 'rapports';

const spaces: { id: Space; label: string; description: string }[] = [
  { id: 'caisse', label: 'Caisse', description: 'Ventes, paiements et sessions de caisse' },
  { id: 'catalogue', label: 'Catalogue', description: 'Articles, prix et codes-barres' },
  { id: 'stock', label: 'Stock', description: 'Quantités, mouvements et inventaires' },
  { id: 'commandes', label: 'Commandes', description: 'Commandes, livraisons et retours' },
  { id: 'rapports', label: 'Rapports', description: 'Clôtures, marges et activité' },
];

const API_BASE_URL = 'http://127.0.0.1:8765';

export default function App() {
  const [active, setActive] = useState<Space>('caisse');
  const [serverState, setServerState] = useState<'unknown' | 'online' | 'offline'>('unknown');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('Connectez le serveur magasin pour commencer.');

  const current = useMemo(() => spaces.find((space) => space.id === active)!, [active]);

  async function checkStoreServer() {
    setBusy(true);
    try {
      const response = await fetch(`${API_BASE_URL}/health`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setServerState('online');
      setNotice('Serveur magasin accessible. Les parcours métier seront activés au fur et à mesure du raccordement des API.');
    } catch {
      setServerState('offline');
      setNotice('Serveur magasin indisponible. Aucune vente ne sera simulée ni confirmée.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="#101827" />
      <View style={styles.topbar}>
        <View>
          <Text style={styles.brand}>FORSLOG POS</Text>
          <Text style={styles.subtitle}>Application Windows native · React Native</Text>
        </View>
        <View style={styles.serverBadge}>
          <View style={[styles.dot, serverState === 'online' ? styles.dotOnline : serverState === 'offline' ? styles.dotOffline : null]} />
          <Text style={styles.serverText}>{serverState === 'online' ? 'Serveur connecté' : serverState === 'offline' ? 'Hors ligne' : 'Non vérifié'}</Text>
        </View>
      </View>

      <View style={styles.body}>
        <View style={styles.sidebar}>
          <Text style={styles.sectionLabel}>ESPACE DE TRAVAIL</Text>
          {spaces.map((space) => (
            <Pressable key={space.id} onPress={() => setActive(space.id)} style={[styles.navItem, active === space.id && styles.navItemActive]}>
              <Text style={[styles.navText, active === space.id && styles.navTextActive]}>{space.label}</Text>
            </Pressable>
          ))}
          <View style={styles.sidebarFooter}>
            <Text style={styles.muted}>Serveur local</Text>
            <Text style={styles.muted}>127.0.0.1:8765</Text>
          </View>
        </View>

        <ScrollView style={styles.content} contentContainerStyle={styles.contentInner}>
          <Text style={styles.eyebrow}>POINT DE VENTE</Text>
          <Text style={styles.heading}>{current.label}</Text>
          <Text style={styles.description}>{current.description}</Text>

          <View style={styles.panel}>
            <Text style={styles.panelTitle}>Connexion au serveur magasin</Text>
            <Text style={styles.panelCopy}>Le client Windows communique uniquement avec le serveur Rust local. Il ne contacte pas directement Supabase pour les opérations de caisse.</Text>
            <Pressable onPress={checkStoreServer} disabled={busy} style={[styles.primaryButton, busy && styles.disabledButton]}>
              <Text style={styles.primaryButtonText}>{busy ? 'Vérification…' : 'Vérifier le serveur'}</Text>
            </Pressable>
            <Text style={styles.notice}>{notice}</Text>
          </View>

          <View style={styles.panel}>
            <Text style={styles.panelTitle}>Migration en cours</Text>
            <Text style={styles.panelCopy}>Cette base React Native native remplace progressivement l'interface egui. Les ventes, stocks, paiements, retours, périphériques et rapports ne sont pas encore tous raccordés à l'API Rust.</Text>
            <Text style={styles.warning}>Aucune opération commerciale fictive : les commandes restent désactivées tant que leur API transactionnelle n'est pas disponible.</Text>
          </View>
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f3f5f8' },
  topbar: { minHeight: 76, paddingHorizontal: 28, paddingVertical: 14, backgroundColor: '#101827', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brand: { color: '#fff', fontSize: 20, fontWeight: '800', letterSpacing: 1.2 },
  subtitle: { color: '#aab6c7', fontSize: 12, marginTop: 3 },
  serverBadge: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#202d40', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 18 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#94a3b8' },
  dotOnline: { backgroundColor: '#34d399' },
  dotOffline: { backgroundColor: '#fb7185' },
  serverText: { color: '#e2e8f0', fontSize: 12, fontWeight: '600' },
  body: { flex: 1, flexDirection: 'row' },
  sidebar: { width: 220, backgroundColor: '#fff', borderRightWidth: 1, borderRightColor: '#e2e8f0', padding: 16 },
  sectionLabel: { color: '#8491a3', fontSize: 10, fontWeight: '800', letterSpacing: 1, marginBottom: 14, marginTop: 10 },
  navItem: { paddingHorizontal: 14, paddingVertical: 12, borderRadius: 9, marginBottom: 5 },
  navItemActive: { backgroundColor: '#e9efff' },
  navText: { color: '#536174', fontWeight: '600', fontSize: 14 },
  navTextActive: { color: '#244fbe' },
  sidebarFooter: { marginTop: 'auto', borderTopWidth: 1, borderTopColor: '#edf0f4', paddingTop: 14 },
  muted: { color: '#8491a3', fontSize: 11, marginBottom: 3 },
  content: { flex: 1 },
  contentInner: { padding: 32, maxWidth: 1050, width: '100%' },
  eyebrow: { color: '#4969c8', fontSize: 11, fontWeight: '800', letterSpacing: 1.5 },
  heading: { color: '#172235', fontSize: 30, fontWeight: '800', marginTop: 8 },
  description: { color: '#69778a', fontSize: 14, marginTop: 6, marginBottom: 24 },
  panel: { backgroundColor: '#fff', borderRadius: 14, padding: 22, marginBottom: 16, borderWidth: 1, borderColor: '#e7ebf1' },
  panelTitle: { color: '#1b293d', fontSize: 17, fontWeight: '700', marginBottom: 8 },
  panelCopy: { color: '#637187', fontSize: 13, lineHeight: 20, marginBottom: 16 },
  primaryButton: { alignSelf: 'flex-start', backgroundColor: '#3158c9', borderRadius: 8, paddingHorizontal: 18, paddingVertical: 11 },
  disabledButton: { opacity: 0.6 },
  primaryButtonText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  notice: { color: '#59677a', fontSize: 12, lineHeight: 18, marginTop: 12 },
  warning: { color: '#925d12', backgroundColor: '#fff7e6', padding: 12, borderRadius: 8, fontSize: 12, lineHeight: 18 },
});

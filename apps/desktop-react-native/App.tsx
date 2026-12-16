import React, { useEffect, useMemo, useState } from 'react';
import {
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  Pressable,
  View,
} from 'react-native';
import { DemoStatus, InstallationStatus, ReadinessResponse, StoreApiError, storeApi } from './src/api/storeApi';
import { SignageScreen } from './src/signage/SignageScreen';

type Space = 'accueil' | 'caisse' | 'catalogue' | 'stock' | 'commandes' | 'rapports' | 'contact' | 'apropos' | 'affichage';
const spaces: { id: Space; label: string; description: string }[] = [
  { id: 'accueil', label: 'Accueil', description: 'Activation et démarrage du point de vente' },
  { id: 'caisse', label: 'Caisse', description: 'Ventes, paiements et sessions de caisse' },
  { id: 'catalogue', label: 'Catalogue', description: 'Articles, prix et codes-barres' },
  { id: 'stock', label: 'Stock', description: 'Quantités, mouvements et inventaires' },
  { id: 'commandes', label: 'Commandes', description: 'Commandes, livraisons et retours' },
  { id: 'rapports', label: 'Rapports', description: 'Clôtures, marges et activité' },
  { id: 'contact', label: 'Contact', description: 'Assistance et coordonnées' },
  { id: 'apropos', label: 'À propos', description: 'Informations sur FORSLOG POS' },
  { id: 'affichage', label: 'Affichage', description: 'Playlists et affectation des écrans' },
];

function formatDuration(seconds: number | null): string {
  if (seconds === null) return 'Non démarrée';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days} j ${hours} h ${minutes.toString().padStart(2, '0')} min restantes`;
  return `${hours} h ${minutes.toString().padStart(2, '0')} min restantes`;
}

export default function App() {
  const [active, setActive] = useState<Space>('accueil');
  const [serverState, setServerState] = useState<'unknown' | 'online' | 'offline'>('unknown');
  const [readiness, setReadiness] = useState<ReadinessResponse | null>(null);
  const [installation, setInstallation] = useState<InstallationStatus | null>(null);
  const [demo, setDemo] = useState<DemoStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('Vérifiez le serveur magasin pour commencer.');

  const current = useMemo(() => spaces.find((space) => space.id === active)!, [active]);

  useEffect(() => {
    void refreshServer();
  }, []);

  // Keep the header and demo panel countdown live between server refreshes.
  // The server remains authoritative: refreshServer rehydrates the exact value.
  useEffect(() => {
    if (demo?.status !== 'active') return undefined;
    const timer = setInterval(() => {
      setDemo((currentDemo) => {
        if (!currentDemo || currentDemo.status !== 'active' || currentDemo.remaining_seconds === null) {
          return currentDemo;
        }
        const remaining = Math.max(0, currentDemo.remaining_seconds - 1);
        return remaining === 0
          ? { status: 'expired', expired: true, remaining_seconds: 0 }
          : { ...currentDemo, remaining_seconds: remaining };
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [demo?.status]);

  async function refreshServer() {
    setBusy(true);
    try {
      await storeApi.health();
      setServerState('online');
      const ready = await storeApi.readiness();
      setReadiness(ready);
      const identity = await storeApi.installationStatus();
      setInstallation(identity);
      const status = await storeApi.demoStatus();
      setDemo(status);
      setNotice(ready.status === 'ready'
        ? 'Serveur et base PostgreSQL prêts.'
        : 'Serveur démarré, mais PostgreSQL n’est pas prêt.');
    } catch (error) {
      setServerState(error instanceof StoreApiError && error.status ? 'online' : 'offline');
      setNotice(error instanceof Error ? error.message : 'Erreur de connexion au serveur.');
    } finally {
      setBusy(false);
    }
  }

  async function beginDemo() {
    setBusy(true);
    try {
      const status = await storeApi.startDemo();
      setDemo(status);
      setNotice('Mode Démo démarré et enregistré par le serveur local.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Impossible de démarrer le mode Démo.');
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
          <Text style={styles.subtitle}>Windows natif · React Native for Windows</Text>
        </View>
        <View style={styles.topbarStatus}>
          {demo?.status === 'active' && (
            <View style={styles.trialBadge}>
              <Text style={styles.trialBadgeText}>Démo · {formatDuration(demo.remaining_seconds)}</Text>
            </View>
          )}
          <View style={styles.serverBadge}>
            <View style={[styles.dot, serverState === 'online' ? styles.dotOnline : serverState === 'offline' ? styles.dotOffline : null]} />
            <Text style={styles.serverText}>{serverState === 'online' ? 'Serveur accessible' : serverState === 'offline' ? 'Hors ligne' : 'Non vérifié'}</Text>
          </View>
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

        <SignageScreen visible={active === 'affichage'} />
        <ScrollView style={[styles.content, active === 'affichage' && styles.hidden]} contentContainerStyle={styles.contentInner}>
          <Text style={styles.eyebrow}>{active === 'accueil' ? 'BIENVENUE' : 'POINT DE VENTE'}</Text>
          <Text style={styles.heading}>{current.label}</Text>
          <Text style={styles.description}>{current.description}</Text>

          {active === 'accueil' && (
            <View style={styles.panel}>
              <Text style={styles.panelTitle}>Bienvenue dans FORSLOG POS</Text>
              <Text style={styles.panelCopy}>Cette application Windows fonctionne en React Native natif. Aucune connexion Google, page web embarquée ou authentification Supabase n'est requise pour afficher cet accueil.</Text>
              <Text style={styles.demoState}>Activation du magasin</Text>
              <Text style={styles.panelCopy}>L'activation commerciale par QR code et PIN sera disponible lorsque le service sécurisé d'émission et de vérification sera raccordé. Aucun QR code ni PIN fictif n'est affiché.</Text>
              <Text style={styles.demoState}>Essayer gratuitement</Text>
              <Text style={styles.panelCopy}>Vous pouvez démarrer l'essai local de 15 jours lorsque le serveur magasin et PostgreSQL sont prêts. L'essai est enregistré localement.</Text>
              {demo?.status === 'not_started' && (
                <Pressable onPress={beginDemo} disabled={busy || readiness?.status !== 'ready'} style={[styles.primaryButton, (busy || readiness?.status !== 'ready') && styles.disabledButton]}>
                  <Text style={styles.primaryButtonText}>Commencer à tester</Text>
                </Pressable>
              )}
              {demo?.status === 'active' && <Text style={styles.notice}>Essai actif : {formatDuration(demo.remaining_seconds)}</Text>}
              {demo?.status === 'expired' && <Text style={styles.warning}>L'essai est terminé. L'activation et la récupération restent à raccorder.</Text>}
              <Pressable onPress={() => setActive('contact')} style={styles.secondaryButton}><Text style={styles.secondaryButtonText}>Contact</Text></Pressable>
              <Pressable onPress={() => setActive('apropos')} style={styles.secondaryButton}><Text style={styles.secondaryButtonText}>À propos</Text></Pressable>
            </View>
          )}
          {active === 'contact' && (
            <View style={styles.panel}>
              <Text style={styles.panelTitle}>Contact</Text>
              <Text style={styles.panelCopy}>Les coordonnées officielles du support doivent être configurées par l'éditeur avant publication. Aucun numéro ni adresse e-mail non vérifié n'est affiché.</Text>
              <Text style={styles.notice}>Assistance : informations de contact à configurer.</Text>
            </View>
          )}
          {active === 'apropos' && (
            <View style={styles.panel}>
              <Text style={styles.panelTitle}>À propos de FORSLOG POS</Text>
              <Text style={styles.panelCopy}>Application de point de vente Windows native construite avec React Native for Windows.</Text>
              <Text style={styles.notice}>Architecture : client natif offline-first, serveur magasin local Rust, synchronisation différée prévue.</Text>
              <Text style={styles.notice}>Version : 0.1.0 (préversion).</Text>
              <Text style={styles.notice}>Cette préversion n'est pas encore une version commerciale prête à déployer.</Text>
            </View>
          )}
          {active !== 'contact' && active !== 'apropos' && (
          <>
          <View style={styles.panel}>
            <Text style={styles.panelTitle}>État du serveur magasin</Text>
            <Text style={styles.panelCopy}>Le client interroge l’API Rust locale. Les données métier ne sont pas envoyées directement à Supabase par cette application.</Text>
            <Pressable onPress={refreshServer} disabled={busy} style={[styles.primaryButton, busy && styles.disabledButton]}>
              <Text style={styles.primaryButtonText}>{busy ? 'Vérification…' : 'Actualiser la connexion'}</Text>
            </Pressable>
            {readiness && <Text style={styles.notice}>PostgreSQL : {readiness.database === 'connected' ? 'connecté' : 'indisponible'}</Text>}
            <Text style={styles.notice}>{notice}</Text>
          </View>

          <View style={styles.panel}>
            <Text style={styles.panelTitle}>Identité de cette installation</Text>
            <Text style={styles.panelCopy}>Identifiant local persistant, généré une seule fois par le serveur. Le poste démarre en première installation : il ne s'élit pas automatiquement serveur et ne rejoint aucun autre magasin sans découverte et confirmation explicites.</Text>
            <Text style={styles.demoState}>Rôle : {installation?.role ?? 'non vérifié'}</Text>
            <Text style={styles.notice}>Installation : {installation?.installation_id ?? 'indisponible'}</Text>
            <Text style={styles.notice}>Cluster : {installation?.cluster_id ?? 'non attribué'}</Text>
            <Text style={styles.notice}>Époque de sécurité : {installation?.epoch ?? '—'}</Text>
          </View>

          <View style={styles.panel}>
            <Text style={styles.panelTitle}>Activation et mode Démo</Text>
            <Text style={styles.panelCopy}>État fourni par le serveur local. Le démarrage de la Démo nécessite le serveur et sa base de données opérationnels.</Text>
            <Text style={styles.demoState}>État : {demo?.status ?? 'non vérifié'}</Text>
            <Text style={styles.notice}>{formatDuration(demo?.remaining_seconds ?? null)}</Text>
            {demo?.status === 'not_started' && (
              <Pressable onPress={beginDemo} disabled={busy || readiness?.status !== 'ready'} style={[styles.primaryButton, (busy || readiness?.status !== 'ready') && styles.disabledButton]}>
                <Text style={styles.primaryButtonText}>Commencer à tester</Text>
              </Pressable>
            )}
            {demo?.status === 'expired' && <Text style={styles.warning}>La période Démo est terminée. L’activation commerciale n’est pas encore raccordée à ce client.</Text>}
          </View>

          <View style={styles.panel}>
            <Text style={styles.panelTitle}>Écrans métier à migrer</Text>
            <Text style={styles.panelCopy}>La navigation est posée, mais ces rubriques ne sont pas encore des écrans métier fonctionnels. Elles seront raccordées aux API transactionnelles du serveur magasin au fil de la migration.</Text>
            <Text style={styles.warning}>Aucune vente, paiement, modification de stock ou clôture fictive n’est proposée. La version Windows native reste en préversion jusqu’à la validation complète de cette migration.</Text>
          </View>
          </>
          )}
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
  topbarStatus: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  trialBadge: { backgroundColor: '#34435b', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 18 },
  trialBadgeText: { color: '#f8d98a', fontSize: 11, fontWeight: '700' },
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
  hidden: { display: 'none' },
  contentInner: { padding: 32, maxWidth: 1050, width: '100%' },
  eyebrow: { color: '#4969c8', fontSize: 11, fontWeight: '800', letterSpacing: 1.5 },
  heading: { color: '#172235', fontSize: 30, fontWeight: '800', marginTop: 8 },
  description: { color: '#69778a', fontSize: 14, marginTop: 6, marginBottom: 24 },
  panel: { backgroundColor: '#fff', borderRadius: 14, padding: 22, marginBottom: 16, borderWidth: 1, borderColor: '#e7ebf1' },
  panelTitle: { color: '#1b293d', fontSize: 17, fontWeight: '700', marginBottom: 8 },
  panelCopy: { color: '#637187', fontSize: 13, lineHeight: 20, marginBottom: 16 },
  primaryButton: { alignSelf: 'flex-start', backgroundColor: '#3158c9', borderRadius: 8, paddingHorizontal: 18, paddingVertical: 11, marginTop: 8 },
  disabledButton: { opacity: 0.6 },
  primaryButtonText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  secondaryButton: { alignSelf: 'flex-start', paddingHorizontal: 4, paddingVertical: 10, marginTop: 4 },
  secondaryButtonText: { color: '#3158c9', fontSize: 13, fontWeight: '700' },
  notice: { color: '#59677a', fontSize: 12, lineHeight: 18, marginTop: 10 },
  demoState: { color: '#1b293d', fontSize: 14, fontWeight: '700' },
  warning: { color: '#925d12', backgroundColor: '#fff7e6', padding: 12, borderRadius: 8, fontSize: 12, lineHeight: 18, marginTop: 10 },
});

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
import {
  AuthenticatedActor,
  DemoStatus,
  DeviceCredentials,
  InstallationStatus,
  LicenseStatusSnapshot,
  LocalOrganizationSummary,
  ReadinessResponse,
  StoreApiError,
  storeApi,
} from './src/api/storeApi';
import { LocalAuthPanel, actorHasPermission } from './src/auth/LocalAuthPanel';
import { CatalogScreen } from './src/catalog/CatalogScreen';
import { OrdersScreen } from './src/orders/OrdersScreen';
import { PosScreen } from './src/pos/PosScreen';
import { ReportsScreen } from './src/reports/ReportsScreen';
import { SignageScreen } from './src/signage/SignageScreen';
import { StockScreen } from './src/stock/StockScreen';

type Space = 'accueil' | 'caisse' | 'catalogue' | 'stock' | 'commandes' | 'rapports' | 'contact' | 'apropos' | 'affichage';
const spaces: { id: Space; label: string; description: string }[] = [
  { id: 'accueil', label: 'Accueil', description: 'Connexion locale, activation et comptes' },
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
  const [licenseStatus, setLicenseStatus] = useState<LicenseStatusSnapshot | null>(null);
  const [demo, setDemo] = useState<DemoStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('Vérifiez le serveur magasin pour commencer.');
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [actor, setActor] = useState<AuthenticatedActor | null>(null);
  const [organizations, setOrganizations] = useState<LocalOrganizationSummary[]>([]);
  const [activeOrgId, setActiveOrgId] = useState<string | null>(null);
  const [activeStoreId, setActiveStoreId] = useState<string | null>(null);
  const [deviceCredentials, setDeviceCredentials] = useState<DeviceCredentials | null>(null);

  const visibleSpaces = useMemo(() => {
    return spaces.filter((space) => {
      if (space.id === 'accueil' || space.id === 'contact' || space.id === 'apropos') {
        return true;
      }
      if (!actor || actor.must_change_password || !activeOrgId) {
        return false;
      }
      switch (space.id) {
        case 'caisse':
          return actorHasPermission(actor, activeOrgId, activeStoreId, 'pos.access');
        case 'catalogue':
          return actorHasPermission(actor, activeOrgId, activeStoreId, 'products.manage');
        case 'stock':
          return actorHasPermission(actor, activeOrgId, activeStoreId, 'stock.adjust');
        case 'commandes':
          return (
            actorHasPermission(actor, activeOrgId, activeStoreId, 'orders.view') ||
            actorHasPermission(actor, activeOrgId, activeStoreId, 'deliveries.view')
          );
        case 'rapports':
          return actorHasPermission(actor, activeOrgId, activeStoreId, 'sales.view_all');
        case 'affichage':
          return (
            actorHasPermission(actor, activeOrgId, activeStoreId, 'signage.view') ||
            actorHasPermission(actor, activeOrgId, null, 'signage.view')
          );
        default:
          return false;
      }
    });
  }, [actor, activeOrgId, activeStoreId]);

  const current = useMemo(
    () => visibleSpaces.find((space) => space.id === active) ?? spaces[0],
    [visibleSpaces, active],
  );

  useEffect(() => {
    if (!visibleSpaces.some((space) => space.id === active)) {
      setActive('accueil');
    }
  }, [visibleSpaces, active]);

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
      const [ready, identity, status, lic] = await Promise.all([
        storeApi.readiness(),
        storeApi.installationStatus(),
        storeApi.demoStatus(),
        storeApi.licenseStatus().catch(() => null),
      ]);
      setReadiness(ready);
      setInstallation(identity);
      if (lic) setLicenseStatus(lic);

      // The 15-day local trial starts on the first successful, ready installation.
      // The server is authoritative and persists the start; never start it while
      // PostgreSQL or migrations are unavailable, and never replace an active license.
      let effectiveDemo = status;
      if (ready.status === 'ready' && !lic?.entitled && status.status === 'not_started') {
        effectiveDemo = await storeApi.startDemo();
      }
      setDemo(effectiveDemo);
      setNotice(ready.status === 'ready'
        ? effectiveDemo.status === 'active'
          ? 'POS prêt en mode Démo local. Créez le compte propriétaire lors du premier démarrage.'
          : effectiveDemo.status === 'expired'
            ? 'La période Démo est terminée. Activez une licence commerciale.'
            : 'Serveur et base PostgreSQL prêts.'
        : 'Serveur démarré, mais PostgreSQL ou les migrations locales ne sont pas prêts.');
    } catch (error) {
      // A responding HTTP endpoint is not sufficient: only a successful /health
      // response from the POS Store Server proves that the expected API is present.
      // In particular, HTTP 404 must never be displayed as "Serveur accessible".
      setServerState('offline');
      setReadiness(null);
      setInstallation(null);
      setDemo(null);
      setNotice(
        error instanceof StoreApiError && error.status
          ? `API POS indisponible ou incompatible (HTTP ${error.status}). Vérifiez que le Store Server FORSLOG POS est installé et écoute sur 127.0.0.1:8765.`
          : error instanceof Error
            ? error.message
            : 'Erreur de connexion au serveur.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function syncSessionContext(token: string, nextActor: AuthenticatedActor) {
    setSessionToken(token);
    setActor(nextActor);
    if (nextActor.must_change_password) {
      setOrganizations([]);
      setActiveOrgId(null);
      setActiveStoreId(null);
      return;
    }
    const orgs = await storeApi.listOrganizations(token);
    setOrganizations(orgs);
    const chosenOrg = orgs.find((o) => o.id === activeOrgId) ?? orgs[0] ?? null;
    setActiveOrgId(chosenOrg?.id ?? null);
    const chosenStore =
      chosenOrg?.stores.find((s) => s.id === activeStoreId) ?? chosenOrg?.stores[0] ?? null;
    setActiveStoreId(chosenStore?.id ?? null);
    if (
      chosenOrg &&
      chosenStore &&
      actorHasPermission(nextActor, chosenOrg.id, chosenStore.id, 'pos.access')
    ) {
      setActive('caisse');
    }
  }

  async function handleSignedOut() {
    if (sessionToken) {
      await storeApi.logout(sessionToken).catch(() => undefined);
    }
    setSessionToken(null);
    setActor(null);
    setOrganizations([]);
    setActiveOrgId(null);
    setActiveStoreId(null);
    setActive('accueil');
  }

  async function handleRefreshSession() {
    if (!sessionToken) return;
    try {
      const updatedActor = await storeApi.me(sessionToken);
      await syncSessionContext(sessionToken, updatedActor);
    } catch {
      await handleSignedOut();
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

  const businessEntitled = Boolean(licenseStatus?.entitled || demo?.status === 'active');
  const isBusinessSpace =
    active === 'caisse' ||
    active === 'catalogue' ||
    active === 'stock' ||
    active === 'commandes' ||
    active === 'rapports';

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="#101827" />
      <View style={styles.topbar}>
        <View>
          <Text style={styles.brand}>FORSLOG POS</Text>
          <Text style={styles.subtitle}>Windows natif · React Native for Windows</Text>
        </View>
        <View style={styles.topbarStatus}>
          {actor && (
            <View style={styles.trialBadge}>
              <Text style={styles.trialBadgeText}>
                {actor.display_name} · {actor.memberships[0]?.role ?? 'session'}
              </Text>
            </View>
          )}
          {licenseStatus?.entitled ? (
            <View style={styles.trialBadge}>
              <Text style={styles.trialBadgeText}>
                {licenseStatus.status === 'offline_grace' ? 'Licence · Grâce hors ligne' : 'Licence active'}
              </Text>
            </View>
          ) : (
            demo?.status === 'active' && (
              <View style={styles.trialBadge}>
                <Text style={styles.trialBadgeText}>Démo · {formatDuration(demo.remaining_seconds)}</Text>
              </View>
            )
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
          {visibleSpaces.map((space) => (
            <Pressable key={space.id} onPress={() => setActive(space.id)} style={[styles.navItem, active === space.id && styles.navItemActive]}>
              <Text style={[styles.navText, active === space.id && styles.navTextActive]}>{space.label}</Text>
            </Pressable>
          ))}
          <View style={styles.sidebarFooter}>
            <Text style={styles.muted}>Serveur local</Text>
            <Text style={styles.muted}>127.0.0.1:8765</Text>
          </View>
        </View>

        <SignageScreen
          visible={active === 'affichage'}
          canManage={Boolean(
            actor &&
            activeOrgId &&
            (actorHasPermission(actor, activeOrgId, activeStoreId, 'signage.manage') ||
              actorHasPermission(actor, activeOrgId, null, 'signage.manage'))
          )}
          organizationId={activeOrgId}
          storeId={activeStoreId}
          sessionToken={sessionToken}
          device={deviceCredentials}
        />
        <ScrollView style={[styles.content, active === 'affichage' && styles.hidden]} contentContainerStyle={styles.contentInner}>
          <Text style={styles.eyebrow}>{active === 'accueil' ? 'BIENVENUE' : 'POINT DE VENTE'}</Text>
          <Text style={styles.heading}>{current.label}</Text>
          <Text style={styles.description}>{current.description}</Text>

          {active === 'accueil' && (
            <>
              <LocalAuthPanel
                ready={readiness?.status === 'ready'}
                sessionToken={sessionToken}
                actor={actor}
                organizations={organizations}
                activeOrgId={activeOrgId}
                activeStoreId={activeStoreId}
                deviceCredentials={deviceCredentials}
                licenseStatus={licenseStatus}
                onChangeDeviceCredentials={setDeviceCredentials}
                onLicenseUpdated={setLicenseStatus}
                onSelectStore={(orgId, storeId) => {
                  setActiveOrgId(orgId);
                  setActiveStoreId(storeId);
                }}
                onSignedIn={syncSessionContext}
                onSignedOut={handleSignedOut}
                onRefreshSession={handleRefreshSession}
              />
              <View style={styles.panel}>
                <Text style={styles.panelTitle}>État du serveur et essai local</Text>
                <Text style={styles.panelCopy}>
                  Démarrez l’essai local de 15 jours ou activez une licence commerciale Ed25519 ci-dessus.
                </Text>
                {!licenseStatus?.entitled && demo?.status === 'not_started' && (
                  <Pressable onPress={beginDemo} disabled={busy || readiness?.status !== 'ready'} style={[styles.primaryButton, (busy || readiness?.status !== 'ready') && styles.disabledButton]}>
                    <Text style={styles.primaryButtonText}>Commencer l’essai 15 jours</Text>
                  </Pressable>
                )}
                {demo?.status === 'active' && !licenseStatus?.entitled && (
                  <Text style={styles.notice}>Essai actif : {formatDuration(demo.remaining_seconds)}</Text>
                )}
                {demo?.status === 'expired' && !licenseStatus?.entitled && (
                  <Text style={styles.warning}>
                    L'essai est terminé. Activez une licence commerciale ou utilisez la récupération Propriétaire ci-dessus.
                  </Text>
                )}
                <View style={{ flexDirection: 'row', gap: 12, marginTop: 8 }}>
                  <Pressable onPress={() => setActive('contact')} style={styles.secondaryButton}><Text style={styles.secondaryButtonText}>Contact</Text></Pressable>
                  <Pressable onPress={() => setActive('apropos')} style={styles.secondaryButton}><Text style={styles.secondaryButtonText}>À propos</Text></Pressable>
                </View>
              </View>
              <View style={styles.panel}>
                <Text style={styles.panelTitle}>Serveur magasin & PostgreSQL local</Text>
                <Pressable onPress={refreshServer} disabled={busy} style={[styles.primaryButton, busy && styles.disabledButton]}>
                  <Text style={styles.primaryButtonText}>{busy ? 'Vérification…' : 'Actualiser la connexion'}</Text>
                </Pressable>
                {readiness && (
                  <Text style={styles.notice}>
                    PostgreSQL : {readiness.database === 'connected' ? 'connecté' : 'indisponible'}
                    {readiness.migrations
                      ? ` · Migrations : ${readiness.migrations.applied_count}/${readiness.migrations.expected_count}`
                      : ''}
                  </Text>
                )}
                <Text style={styles.notice}>
                  Installation : {installation?.installation_id ?? 'indisponible'} ({installation?.role ?? '—'})
                </Text>
                <Text style={styles.notice}>{notice}</Text>
              </View>
            </>
          )}

          {isBusinessSpace && (
            !sessionToken || !actor || !activeOrgId || !activeStoreId ? (
              <View style={styles.panel}>
                <Text style={styles.panelTitle}>Session requise</Text>
                <Text style={styles.warning}>Connectez-vous et sélectionnez un magasin dans Accueil.</Text>
                <Pressable onPress={() => setActive('accueil')} style={styles.primaryButton}>
                  <Text style={styles.primaryButtonText}>Aller à l’Accueil</Text>
                </Pressable>
              </View>
            ) : !deviceCredentials ? (
              <View style={styles.panel}>
                <Text style={styles.panelTitle}>Appairage du poste requis</Text>
                <Text style={styles.warning}>
                  Ce poste terminal doit être appairé et autorisé dans Accueil (Appairage du poste terminal) pour accéder aux opérations métier.
                </Text>
                <Pressable onPress={() => setActive('accueil')} style={styles.primaryButton}>
                  <Text style={styles.primaryButtonText}>Configurer le poste dans Accueil</Text>
                </Pressable>
              </View>
            ) : !businessEntitled ? (
              <View style={styles.panel}>
                <Text style={styles.panelTitle}>Licence ou essai actif requis</Text>
                <Text style={styles.warning}>
                  Démarrez l’essai gratuit ou activez une licence commerciale Ed25519 dans Accueil pour accéder aux opérations métier.
                </Text>
                <Pressable onPress={() => setActive('accueil')} style={styles.primaryButton}>
                  <Text style={styles.primaryButtonText}>Activer dans Accueil</Text>
                </Pressable>
              </View>
            ) : (
              <>
                {active === 'caisse' && (
                  <PosScreen
                    sessionToken={sessionToken}
                    device={deviceCredentials}
                    orgId={activeOrgId}
                    storeId={activeStoreId}
                    actor={actor}
                  />
                )}
                {active === 'catalogue' && (
                  <CatalogScreen
                    sessionToken={sessionToken}
                    device={deviceCredentials}
                    orgId={activeOrgId}
                    storeId={activeStoreId}
                    actor={actor}
                  />
                )}
                {active === 'stock' && (
                  <StockScreen
                    sessionToken={sessionToken}
                    device={deviceCredentials}
                    orgId={activeOrgId}
                    storeId={activeStoreId}
                    actor={actor}
                  />
                )}
                {active === 'commandes' && (
                  <OrdersScreen
                    sessionToken={sessionToken}
                    device={deviceCredentials}
                    orgId={activeOrgId}
                    storeId={activeStoreId}
                    actor={actor}
                  />
                )}
                {active === 'rapports' && (
                  <ReportsScreen
                    sessionToken={sessionToken}
                    device={deviceCredentials}
                    orgId={activeOrgId}
                    storeId={activeStoreId}
                    actor={actor}
                  />
                )}
              </>
            )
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
              <Text style={styles.notice}>Architecture : client natif offline-first, serveur magasin local Rust, synchronisation local-first.</Text>
              <Text style={styles.notice}>Version : 0.1.0.</Text>
            </View>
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

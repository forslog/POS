import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  AuthenticatedActor,
  BackupEnvelope,
  DeviceCredentials,
  LicenseStatusSnapshot,
  LocalAuditEntry,
  LocalOrganizationSummary,
  LocalUserSummary,
  Permission,
  StaffRole,
  storeApi,
} from '../api/storeApi';

type AuthPanelProps = {
  ready: boolean;
  sessionToken: string | null;
  actor: AuthenticatedActor | null;
  organizations: LocalOrganizationSummary[];
  activeOrgId: string | null;
  activeStoreId: string | null;
  deviceCredentials: DeviceCredentials | null;
  licenseStatus: LicenseStatusSnapshot | null;
  onChangeDeviceCredentials: (credentials: DeviceCredentials | null) => void;
  onLicenseUpdated: (snapshot: LicenseStatusSnapshot) => void;
  onSelectStore: (orgId: string, storeId: string) => void;
  onSignedIn: (token: string, actor: AuthenticatedActor) => Promise<void>;
  onSignedOut: () => Promise<void>;
  onRefreshSession: () => Promise<void>;
};

const ASSIGNABLE_ROLES: { role: StaffRole; label: string }[] = [
  { role: 'cashier', label: 'Caissier' },
  { role: 'manager', label: 'Gérant' },
  { role: 'courier', label: 'Livreur' },
  { role: 'admin', label: 'Admin' },
  { role: 'owner', label: 'Propriétaire' },
];

export function actorHasPermission(
  actor: AuthenticatedActor | null,
  orgId: string | null,
  storeId: string | null,
  permission: Permission,
): boolean {
  if (!actor || actor.status !== 'active' || actor.must_change_password || !orgId) {
    return false;
  }
  return actor.memberships.some((m) => {
    if (m.organization_id !== orgId) return false;
    const scopeOk = storeId === null ? m.store_id === null : m.store_id === null || m.store_id === storeId;
    return scopeOk && m.permissions.includes(permission);
  });
}

export function LocalAuthPanel({
  ready,
  sessionToken,
  actor,
  organizations,
  activeOrgId,
  activeStoreId,
  deviceCredentials,
  licenseStatus,
  onChangeDeviceCredentials,
  onLicenseUpdated,
  onSelectStore,
  onSignedIn,
  onSignedOut,
  onRefreshSession,
}: AuthPanelProps) {
  const [initialized, setInitialized] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // Bootstrap form
  const [orgName, setOrgName] = useState('');
  const [storeName, setStoreName] = useState('');
  const [bootUsername, setBootUsername] = useState('');
  const [bootDisplayName, setBootDisplayName] = useState('');
  const [bootPassword, setBootPassword] = useState('');

  // Login & Reset consume form
  const [loginUsername, setLoginUsername] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [resetMode, setResetMode] = useState(false);
  const [resetToken, setResetToken] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');

  // Password change form
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  // Admin state
  const [users, setUsers] = useState<LocalUserSummary[]>([]);
  const [audit, setAudit] = useState<LocalAuditEntry[]>([]);
  const [issuedResetToken, setIssuedResetToken] = useState<string | null>(null);
  const [newUserUsername, setNewUserUsername] = useState('');
  const [newUserDisplayName, setNewUserDisplayName] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserRole, setNewUserRole] = useState<StaffRole>('cashier');
  const [newUserStoreIds, setNewUserStoreIds] = useState<string[]>([]);
  const [newStoreName, setNewStoreName] = useState('');

  // Terminal pairing state
  const [pairingDeviceId, setPairingDeviceId] = useState(deviceCredentials?.deviceId ?? 'caisse-win-01');
  const [pairingDisplayName, setPairingDisplayName] = useState('Poste Windows Principal');
  const [pairingAdminToken, setPairingAdminToken] = useState('');
  const [pairingTokenInput, setPairingTokenInput] = useState(deviceCredentials?.deviceToken ?? '');

  // License activation & Recovery state
  const [licenseEnvelopeText, setLicenseEnvelopeText] = useState('');
  const [backupJsonText, setBackupJsonText] = useState('');

  const activeOrg = organizations.find((o) => o.id === activeOrgId) ?? organizations[0] ?? null;
  const canManageUsers = actorHasPermission(actor, activeOrg?.id ?? null, null, 'users.manage');
  const canManageStores = actorHasPermission(actor, activeOrg?.id ?? null, null, 'store.manage');
  const isOwner = Boolean(
    actor &&
      activeOrg &&
      !actor.must_change_password &&
      actor.memberships.some((m) => m.organization_id === activeOrg.id && m.role === 'owner'),
  );

  useEffect(() => {
    if (!ready || sessionToken) return;
    let active = true;
    void storeApi
      .authBootstrapStatus()
      .then((res) => {
        if (active) setInitialized(res.initialized);
      })
      .catch(() => {
        if (active) setInitialized(null);
      });
    return () => {
      active = false;
    };
  }, [ready, sessionToken]);

  useEffect(() => {
    if (!sessionToken || !activeOrg || !canManageUsers) {
      setUsers([]);
      setAudit([]);
      return;
    }
    void refreshAdminData(sessionToken, activeOrg.id);
  }, [sessionToken, activeOrg?.id, canManageUsers]);

  async function refreshAdminData(token: string, orgId: string) {
    try {
      const [loadedUsers, loadedAudit] = await Promise.all([
        storeApi.listUsers(token, orgId),
        storeApi.listAuthAudit(token, orgId),
      ]);
      setUsers(loadedUsers);
      setAudit(loadedAudit);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Chargement impossible.');
    }
  }

  async function handleBootstrap() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const reply = await storeApi.bootstrapOwner({
        organization_name: orgName,
        store_name: storeName,
        username: bootUsername,
        display_name: bootDisplayName,
        password: bootPassword,
      });
      const loadedActor = await storeApi.me(reply.token);
      await onSignedIn(reply.token, loadedActor);
      setBootPassword('');
      setMessage('Compte propriétaire local initialisé.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Initialisation impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleLogin() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const reply = await storeApi.login(loginUsername, loginPassword);
      const loadedActor = await storeApi.me(reply.token);
      await onSignedIn(reply.token, loadedActor);
      setLoginPassword('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Connexion locale impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleConsumeReset() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await storeApi.consumePasswordReset(resetToken, resetNewPassword);
      setResetToken('');
      setResetNewPassword('');
      setResetMode(false);
      setMessage('Mot de passe réinitialisé. Connectez-vous avec votre nouveau mot de passe.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Réinitialisation impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleChangePassword() {
    if (!sessionToken) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await storeApi.changePassword(sessionToken, currentPassword, newPassword);
      const updatedActor = await storeApi.me(res.token);
      await onSignedIn(res.token, updatedActor);
      setCurrentPassword('');
      setNewPassword('');
      setMessage('Mot de passe mis à jour. Toutes les anciennes sessions ont été révoquées.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Modification impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateUser() {
    if (!sessionToken || !activeOrg) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await storeApi.createUser(sessionToken, {
        organization_id: activeOrg.id,
        username: newUserUsername,
        display_name: newUserDisplayName,
        password: newUserPassword,
        role: newUserRole,
        store_ids: newUserStoreIds,
        must_change_password: true,
      });
      setNewUserUsername('');
      setNewUserDisplayName('');
      setNewUserPassword('');
      setNewUserStoreIds([]);
      setMessage('Compte local créé (changement du mot de passe imposé à la 1re connexion).');
      await refreshAdminData(sessionToken, activeOrg.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Création du compte impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateStore() {
    if (!sessionToken || !activeOrg) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await storeApi.createStore(sessionToken, activeOrg.id, newStoreName);
      setNewStoreName('');
      await onRefreshSession();
      setMessage('Magasin local créé.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Création du magasin impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleUserStatus(user: LocalUserSummary) {
    if (!sessionToken || !activeOrg) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const nextStatus = user.status === 'active' ? 'suspended' : 'active';
      await storeApi.setUserStatus(sessionToken, activeOrg.id, user.id, nextStatus);
      setMessage(
        nextStatus === 'suspended'
          ? `Compte ${user.username} suspendu et toutes ses sessions révoquées.`
          : `Compte ${user.username} réactivé.`,
      );
      await refreshAdminData(sessionToken, activeOrg.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Mise à jour du statut impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeSessions(user: LocalUserSummary) {
    if (!sessionToken || !activeOrg) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await storeApi.revokeUserSessions(sessionToken, activeOrg.id, user.id);
      setMessage(`${res.revoked_count} session(s) révoquée(s) pour ${user.username}.`);
      await refreshAdminData(sessionToken, activeOrg.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Révocation impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleIssueReset(user: LocalUserSummary) {
    if (!sessionToken || !activeOrg) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await storeApi.issuePasswordReset(sessionToken, activeOrg.id, user.id);
      setIssuedResetToken(`${user.username} : ${res.token}`);
      setMessage('Jeton local à usage unique généré (valable 15 minutes).');
      await refreshAdminData(sessionToken, activeOrg.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Génération impossible.');
    } finally {
      setBusy(false);
    }
  }

  function toggleStoreSelection(storeId: string) {
    setNewUserStoreIds((prev) =>
      prev.includes(storeId) ? prev.filter((id) => id !== storeId) : [...prev, storeId],
    );
  }

  async function handleRequestAndApproveDevice() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const id = pairingDeviceId.trim();
      if (!id) throw new Error('Renseignez un identifiant de poste.');
      await storeApi.requestDevicePairing(id, pairingDisplayName.trim() || id);
      if (pairingAdminToken.trim()) {
        const approved = await storeApi.approveDevice(pairingAdminToken.trim(), id);
        setPairingTokenInput(approved.credential);
        onChangeDeviceCredentials({ deviceId: approved.device_id, deviceToken: approved.credential });
        setMessage(`Poste ${approved.device_id} appairé et activé pour les routes métier.`);
      } else {
        setMessage('Demande d’appairage envoyée. Saisissez le jeton approuvé ci-dessous.');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Appairage du poste impossible.');
    } finally {
      setBusy(false);
    }
  }

  function handleSaveDeviceCredentials() {
    const id = pairingDeviceId.trim();
    const token = pairingTokenInput.trim();
    if (!id || !token) {
      setError('Renseignez l’identifiant du poste et son jeton d’autorisation.');
      return;
    }
    onChangeDeviceCredentials({ deviceId: id, deviceToken: token });
    setError('');
    setMessage(`Identifiants du poste ${id} enregistrés pour la session.`);
  }

  async function handleGenerateLicenseChallenge() {
    if (!sessionToken) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const snapshot = await storeApi.requestLicenseChallenge(sessionToken);
      onLicenseUpdated(snapshot);
      setMessage('Défi cryptographique d’activation généré (valable 15 min).');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Génération du défi impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleActivateLicense() {
    if (!sessionToken) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const snapshot = await storeApi.activateLicense(sessionToken, licenseEnvelopeText.trim());
      onLicenseUpdated(snapshot);
      setLicenseEnvelopeText('');
      setMessage('Licence commerciale signée Ed25519 activée.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Activation de licence refusée.');
    } finally {
      setBusy(false);
    }
  }

  async function handleExportBackup() {
    if (!sessionToken || !activeOrg || !deviceCredentials) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const env = await storeApi.exportBackup(sessionToken, deviceCredentials, activeOrg.id);
      setBackupJsonText(JSON.stringify(env, null, 2));
      setMessage(`Sauvegarde exportée (SHA-256 : ${env.checksum_sha256.slice(0, 16)}…).`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Export de sauvegarde impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyBackup() {
    if (!sessionToken || !deviceCredentials) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const parsed = JSON.parse(backupJsonText) as BackupEnvelope;
      const summary = await storeApi.verifyBackup(sessionToken, deviceCredentials, parsed);
      setMessage(
        `Sauvegarde valide (${summary.organization_name}) : ${summary.products} articles, ${summary.sales} ventes, ${summary.stock_movements} mouvements.`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Vérification de sauvegarde échouée.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRestoreBackup() {
    if (!sessionToken || !deviceCredentials) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const parsed = JSON.parse(backupJsonText) as BackupEnvelope;
      const res = await storeApi.restoreBackup(sessionToken, deviceCredentials, parsed);
      await onRefreshSession();
      setMessage(`Restauration terminée : ${res.summary.products} articles et soldes recalculés.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Restauration impossible.');
    } finally {
      setBusy(false);
    }
  }

  if (!ready) {
    return (
      <View style={styles.panel}>
        <Text style={styles.title}>Identité locale et connexion hors ligne</Text>
        <Text style={styles.copy}>
          Le serveur magasin et PostgreSQL local doivent être prêts pour ouvrir une session hors ligne.
        </Text>
      </View>
    );
  }

  if (!actor || !sessionToken) {
    return (
      <View style={styles.panel}>
        <Text style={styles.title}>
          {initialized === false
            ? 'Initialisation du propriétaire local'
            : resetMode
              ? 'Réinitialiser un mot de passe local'
              : 'Connexion hors ligne'}
        </Text>
        <Text style={styles.copy}>
          Authentification Argon2id locale sur le serveur du magasin. Aucun accès Internet requis.
        </Text>

        {initialized === false ? (
          <>
            <TextInput
              value={orgName}
              onChangeText={setOrgName}
              placeholder="Nom de l'organisation (ex. Quincaillerie Centrale)"
              style={styles.input}
            />
            <TextInput
              value={storeName}
              onChangeText={setStoreName}
              placeholder="Nom du premier magasin (ex. Magasin Principal)"
              style={styles.input}
            />
            <TextInput
              value={bootUsername}
              onChangeText={setBootUsername}
              autoCapitalize="none"
              placeholder="Identifiant propriétaire (ex. admin.local)"
              style={styles.input}
            />
            <TextInput
              value={bootDisplayName}
              onChangeText={setBootDisplayName}
              placeholder="Nom complet"
              style={styles.input}
            />
            <TextInput
              value={bootPassword}
              onChangeText={setBootPassword}
              secureTextEntry
              placeholder="Mot de passe (12+ car., min, MAJ, chiffre)"
              style={styles.input}
            />
            <Pressable
              onPress={handleBootstrap}
              disabled={busy}
              style={[styles.primaryButton, busy && styles.disabled]}
            >
              <Text style={styles.primaryButtonText}>Créer le compte propriétaire local</Text>
            </Pressable>
          </>
        ) : resetMode ? (
          <>
            <TextInput
              value={resetToken}
              onChangeText={setResetToken}
              autoCapitalize="none"
              placeholder="Jeton à usage unique remis par l'administrateur"
              style={styles.input}
            />
            <TextInput
              value={resetNewPassword}
              onChangeText={setResetNewPassword}
              secureTextEntry
              placeholder="Nouveau mot de passe (12+ car., min, MAJ, chiffre)"
              style={styles.input}
            />
            <Pressable
              onPress={handleConsumeReset}
              disabled={busy}
              style={[styles.primaryButton, busy && styles.disabled]}
            >
              <Text style={styles.primaryButtonText}>Valider la réinitialisation</Text>
            </Pressable>
            <Pressable onPress={() => setResetMode(false)} style={styles.linkButton}>
              <Text style={styles.linkText}>Retour à la connexion</Text>
            </Pressable>
          </>
        ) : (
          <>
            <TextInput
              value={loginUsername}
              onChangeText={setLoginUsername}
              autoCapitalize="none"
              placeholder="Identifiant local"
              style={styles.input}
            />
            <TextInput
              value={loginPassword}
              onChangeText={setLoginPassword}
              secureTextEntry
              placeholder="Mot de passe"
              style={styles.input}
            />
            <Pressable
              onPress={handleLogin}
              disabled={busy}
              style={[styles.primaryButton, busy && styles.disabled]}
            >
              <Text style={styles.primaryButtonText}>Se connecter hors ligne</Text>
            </Pressable>
            <Pressable onPress={() => setResetMode(true)} style={styles.linkButton}>
              <Text style={styles.linkText}>Utiliser un jeton de réinitialisation local</Text>
            </Pressable>
          </>
        )}

        {error ? <Text style={styles.error}>{error}</Text> : null}
        {message ? <Text style={styles.notice}>{message}</Text> : null}
      </View>
    );
  }

  return (
    <View>
      <View style={styles.panel}>
        <Text style={styles.title}>Session locale active</Text>
        <Text style={styles.copy}>
          {actor.display_name} (@{actor.username}) · Statut : {actor.status}
        </Text>

        {actor.must_change_password ? (
          <View style={styles.warningBox}>
            <Text style={styles.warningText}>
              Changement du mot de passe initial obligatoire avant d'accéder au point de vente.
            </Text>
          </View>
        ) : null}

        {activeOrg ? (
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>Magasins autorisés ({activeOrg.name})</Text>
            <View style={styles.chipRow}>
              {activeOrg.stores.map((store) => (
                <Pressable
                  key={store.id}
                  onPress={() => onSelectStore(activeOrg.id, store.id)}
                  style={[styles.chip, activeStoreId === store.id && styles.chipActive]}
                >
                  <Text style={[styles.chipText, activeStoreId === store.id && styles.chipTextActive]}>
                    {store.name}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Changer mon mot de passe</Text>
          <TextInput
            value={currentPassword}
            onChangeText={setCurrentPassword}
            secureTextEntry
            placeholder="Mot de passe actuel"
            style={styles.input}
          />
          <TextInput
            value={newPassword}
            onChangeText={setNewPassword}
            secureTextEntry
            placeholder="Nouveau mot de passe (12+ car., min, MAJ, chiffre)"
            style={styles.input}
          />
          <Pressable
            onPress={handleChangePassword}
            disabled={busy}
            style={[styles.primaryButton, busy && styles.disabled]}
          >
            <Text style={styles.primaryButtonText}>Mettre à jour le mot de passe</Text>
          </Pressable>
        </View>

        <Pressable onPress={() => void onSignedOut()} style={styles.secondaryButton}>
          <Text style={styles.secondaryButtonText}>Se déconnecter</Text>
        </Pressable>

        {error ? <Text style={styles.error}>{error}</Text> : null}
        {message ? <Text style={styles.notice}>{message}</Text> : null}
      </View>

      {canManageUsers && activeOrg ? (
        <View style={styles.panel}>
          <Text style={styles.title}>Administration des comptes et magasins</Text>
          <Text style={styles.copy}>
            Les comptes locaux sont vérifiés côté Rust (Argon2id, sessions révocables, rôles et périmètres magasin).
          </Text>

          {canManageStores ? (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>Ajouter un magasin local</Text>
              <TextInput
                value={newStoreName}
                onChangeText={setNewStoreName}
                placeholder="Nom du magasin"
                style={styles.input}
              />
              <Pressable
                onPress={handleCreateStore}
                disabled={busy || newStoreName.trim().length < 2}
                style={[styles.primaryButton, (busy || newStoreName.trim().length < 2) && styles.disabled]}
              >
                <Text style={styles.primaryButtonText}>Créer le magasin</Text>
              </Pressable>
            </View>
          ) : null}

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>Créer un utilisateur local</Text>
            <TextInput
              value={newUserUsername}
              onChangeText={setNewUserUsername}
              autoCapitalize="none"
              placeholder="Identifiant (ex. caisse.samira)"
              style={styles.input}
            />
            <TextInput
              value={newUserDisplayName}
              onChangeText={setNewUserDisplayName}
              placeholder="Nom complet"
              style={styles.input}
            />
            <TextInput
              value={newUserPassword}
              onChangeText={setNewUserPassword}
              secureTextEntry
              placeholder="Mot de passe initial (12+ car., min, MAJ, chiffre)"
              style={styles.input}
            />
            <View style={styles.chipRow}>
              {ASSIGNABLE_ROLES.filter((item) => item.role !== 'owner' || isOwner).map((item) => (
                <Pressable
                  key={item.role}
                  onPress={() => setNewUserRole(item.role)}
                  style={[styles.chip, newUserRole === item.role && styles.chipActive]}
                >
                  <Text style={[styles.chipText, newUserRole === item.role && styles.chipTextActive]}>
                    {item.label}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.subLabel}>Magasins autorisés :</Text>
            <View style={styles.chipRow}>
              {activeOrg.stores.map((store) => (
                <Pressable
                  key={store.id}
                  onPress={() => toggleStoreSelection(store.id)}
                  style={[styles.chip, newUserStoreIds.includes(store.id) && styles.chipActive]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      newUserStoreIds.includes(store.id) && styles.chipTextActive,
                    ]}
                  >
                    {store.name}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Pressable
              onPress={handleCreateUser}
              disabled={busy}
              style={[styles.primaryButton, busy && styles.disabled]}
            >
              <Text style={styles.primaryButtonText}>Créer le compte</Text>
            </Pressable>
          </View>

          {issuedResetToken ? (
            <View style={styles.warningBox}>
              <Text style={styles.warningText}>Jeton de réinitialisation à usage unique : {issuedResetToken}</Text>
            </View>
          ) : null}

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>Utilisateurs de l'organisation ({users.length})</Text>
            {users.map((user) => (
              <View key={user.id} style={styles.userCard}>
                <Text style={styles.userName}>
                  {user.display_name} (@{user.username}) · {user.status}
                </Text>
                <Text style={styles.userMeta}>
                  {user.memberships
                    .map((m) => `${m.role}${m.store_name ? ` (${m.store_name})` : ' (tous magasins)'}`)
                    .join(' · ')}
                </Text>
                {user.id !== actor.user_id ? (
                  <View style={styles.chipRow}>
                    <Pressable onPress={() => handleToggleUserStatus(user)} style={styles.smallButton}>
                      <Text style={styles.smallButtonText}>
                        {user.status === 'active' ? 'Suspendre' : 'Réactiver'}
                      </Text>
                    </Pressable>
                    <Pressable onPress={() => handleRevokeSessions(user)} style={styles.smallButton}>
                      <Text style={styles.smallButtonText}>Révoquer sessions</Text>
                    </Pressable>
                    <Pressable onPress={() => handleIssueReset(user)} style={styles.smallButton}>
                      <Text style={styles.smallButtonText}>Jeton reset</Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            ))}
          </View>

          {audit.length > 0 ? (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>Journal d'audit récent</Text>
              {audit.slice(0, 8).map((entry) => (
                <Text key={entry.id} style={styles.auditLine}>
                  {entry.occurred_at} · {entry.action}
                </Text>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}

      {!actor.must_change_password ? (
        <View style={styles.panel}>
          <Text style={styles.title}>Appairage du poste terminal (Device Gate)</Text>
          <Text style={styles.copy}>
            Les routes métier (caisse, catalogue, stock, commandes, sauvegarde) exigent un poste appairé et autorisé.
          </Text>
          <Text style={styles.notice}>
            État : {deviceCredentials ? `Poste prêt (${deviceCredentials.deviceId})` : 'Poste non configuré sur ce client'}
          </Text>
          <TextInput
            value={pairingDeviceId}
            onChangeText={setPairingDeviceId}
            autoCapitalize="none"
            placeholder="Identifiant du poste (ex. caisse-win-01)"
            style={styles.input}
          />
          <TextInput
            value={pairingDisplayName}
            onChangeText={setPairingDisplayName}
            placeholder="Nom affiché du poste"
            style={styles.input}
          />
          <TextInput
            value={pairingAdminToken}
            onChangeText={setPairingAdminToken}
            secureTextEntry
            placeholder="Jeton admin local (optionnel pour approbation directe)"
            style={styles.input}
          />
          <Pressable
            onPress={() => void handleRequestAndApproveDevice()}
            disabled={busy}
            style={[styles.primaryButton, busy && styles.disabled]}
          >
            <Text style={styles.primaryButtonText}>
              {pairingAdminToken.trim() ? 'Demander et approuver ce poste' : 'Envoyer la demande d’appairage'}
            </Text>
          </Pressable>
          <TextInput
            value={pairingTokenInput}
            onChangeText={setPairingTokenInput}
            secureTextEntry
            placeholder="Jeton du poste approuvé (x-pos-device-token)"
            style={[styles.input, { marginTop: 10 }]}
          />
          <View style={styles.chipRow}>
            <Pressable onPress={handleSaveDeviceCredentials} style={styles.smallButton}>
              <Text style={styles.smallButtonText}>Enregistrer l’appairage</Text>
            </Pressable>
            {deviceCredentials ? (
              <Pressable onPress={() => onChangeDeviceCredentials(null)} style={styles.smallButton}>
                <Text style={styles.smallButtonText}>Dissocier ce poste</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      {(canManageStores || canManageUsers) && !actor.must_change_password ? (
        <View style={styles.panel}>
          <Text style={styles.title}>Licence commerciale hors ligne (Ed25519)</Text>
          <Text style={styles.copy}>
            État : {licenseStatus?.status ?? 'unlicensed'} {licenseStatus?.entitled ? '(Droits commerciaux actifs)' : '(Non activée)'}
          </Text>
          {licenseStatus ? (
            <>
              <Text style={styles.auditLine}>Installation : {licenseStatus.installation_id}</Text>
              <Text style={styles.auditLine}>Empreinte matérielle : {licenseStatus.device_key_fingerprint}</Text>
              {licenseStatus.pending_challenge_nonce ? (
                <Text style={styles.warningText}>
                  Défi actif : {licenseStatus.pending_challenge_nonce}
                </Text>
              ) : null}
              {licenseStatus.message ? <Text style={styles.auditLine}>{licenseStatus.message}</Text> : null}
            </>
          ) : null}
          <Pressable
            onPress={() => void handleGenerateLicenseChallenge()}
            disabled={busy}
            style={[styles.secondaryButton, { marginBottom: 10 }]}
          >
            <Text style={styles.secondaryButtonText}>Générer un défi d’activation local</Text>
          </Pressable>
          <TextInput
            value={licenseEnvelopeText}
            onChangeText={setLicenseEnvelopeText}
            multiline
            placeholder='Collez l’enveloppe JSON signée Ed25519 ({ "envelope_version": 1, ... })'
            style={[styles.input, { minHeight: 72 }]}
          />
          <Pressable
            onPress={() => void handleActivateLicense()}
            disabled={busy || !licenseEnvelopeText.trim()}
            style={[styles.primaryButton, (busy || !licenseEnvelopeText.trim()) && styles.disabled]}
          >
            <Text style={styles.primaryButtonText}>Activer la licence</Text>
          </Pressable>
        </View>
      ) : null}

      {isOwner && activeOrg && !actor.must_change_password ? (
        <View style={styles.panel}>
          <Text style={styles.title}>Sauvegarde & récupération locale (Propriétaire)</Text>
          <Text style={styles.copy}>
            Exportez, vérifiez (SHA-256) ou restaurez l’organisation locale. Accessible même si la démo est expirée.
          </Text>
          {!deviceCredentials ? (
            <Text style={styles.warningText}>Appairez ce poste ci-dessus pour exporter ou restaurer une sauvegarde.</Text>
          ) : (
            <>
              <View style={styles.chipRow}>
                <Pressable onPress={() => void handleExportBackup()} disabled={busy} style={styles.smallButton}>
                  <Text style={styles.smallButtonText}>Exporter sauvegarde JSON</Text>
                </Pressable>
                <Pressable
                  onPress={() => void handleVerifyBackup()}
                  disabled={busy || !backupJsonText.trim()}
                  style={styles.smallButton}
                >
                  <Text style={styles.smallButtonText}>Vérifier intégrité</Text>
                </Pressable>
                <Pressable
                  onPress={() => void handleRestoreBackup()}
                  disabled={busy || !backupJsonText.trim()}
                  style={styles.smallButton}
                >
                  <Text style={styles.smallButtonText}>Restaurer</Text>
                </Pressable>
              </View>
              <TextInput
                value={backupJsonText}
                onChangeText={setBackupJsonText}
                multiline
                placeholder="Contenu JSON de sauvegarde (checksum_sha256 + payload)"
                style={[styles.input, { minHeight: 90, marginTop: 10 }]}
              />
            </>
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    backgroundColor: '#fff',
    borderRadius: 14,
    padding: 22,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#e7ebf1',
  },
  title: { color: '#1b293d', fontSize: 17, fontWeight: '700', marginBottom: 8 },
  copy: { color: '#637187', fontSize: 13, lineHeight: 20, marginBottom: 14 },
  section: { marginTop: 14, paddingTop: 14, borderTopWidth: 1, borderTopColor: '#edf0f4' },
  sectionLabel: { color: '#1b293d', fontSize: 13, fontWeight: '700', marginBottom: 8 },
  subLabel: { color: '#637187', fontSize: 12, fontWeight: '600', marginTop: 8, marginBottom: 6 },
  input: {
    borderWidth: 1,
    borderColor: '#d0d7e2',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    color: '#172235',
    marginBottom: 10,
    backgroundColor: '#fafbfd',
  },
  primaryButton: {
    alignSelf: 'flex-start',
    backgroundColor: '#3158c9',
    borderRadius: 8,
    paddingHorizontal: 18,
    paddingVertical: 11,
    marginTop: 4,
  },
  disabled: { opacity: 0.6 },
  primaryButtonText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  secondaryButton: {
    alignSelf: 'flex-start',
    marginTop: 14,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#d0d7e2',
  },
  secondaryButtonText: { color: '#1b293d', fontSize: 12, fontWeight: '700' },
  linkButton: { alignSelf: 'flex-start', marginTop: 10 },
  linkText: { color: '#3158c9', fontSize: 12, fontWeight: '600' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
  chip: {
    borderWidth: 1,
    borderColor: '#d0d7e2',
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: '#f8fafc',
  },
  chipActive: { borderColor: '#3158c9', backgroundColor: '#e9efff' },
  chipText: { color: '#475569', fontSize: 12, fontWeight: '600' },
  chipTextActive: { color: '#244fbe' },
  userCard: {
    borderWidth: 1,
    borderColor: '#e7ebf1',
    borderRadius: 10,
    padding: 12,
    marginBottom: 8,
    backgroundColor: '#fafbfd',
  },
  userName: { color: '#172235', fontSize: 13, fontWeight: '700' },
  userMeta: { color: '#637187', fontSize: 12, marginTop: 4 },
  smallButton: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    backgroundColor: '#fff',
  },
  smallButtonText: { color: '#1b293d', fontSize: 11, fontWeight: '700' },
  error: { color: '#b91c1c', fontSize: 12, marginTop: 10, fontWeight: '600' },
  notice: { color: '#047857', fontSize: 12, marginTop: 10, fontWeight: '600' },
  warningBox: {
    backgroundColor: '#fff7e6',
    borderRadius: 8,
    padding: 12,
    marginTop: 10,
    marginBottom: 8,
  },
  warningText: { color: '#925d12', fontSize: 12, fontWeight: '600' },
  auditLine: { color: '#637187', fontSize: 11, marginTop: 4 },
});

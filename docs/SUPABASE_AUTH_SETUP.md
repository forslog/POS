# Configuration Supabase Auth — POS

Le projet Supabase connecté est la source de vérité du schéma actuel. Vérification actualisée le 17 décembre 2026 : migrations additives du modèle Owner/organisation unique/boutiques appliquées ; les tests de tenancy, licences et invitations sont exécutés en transaction puis annulés. Ne pas réutiliser les anciens comptes de test ni les anciens nombres d'objets comme état courant.

## 1. Projet et schéma réellement déployé

Projet : `mevzxtxsctuxmogywwyw`, région `eu-west-1`, état `ACTIVE_HEALTHY`.

Migrations présentes dans l'historique distant :
- `20261211212100_pos_core_schema_and_storage`
- `20261211212229_pos_integrity_bootstrap_and_privileges`
- `20261211212325_pos_compat_returns_expenses_and_bootstrap`
- `20261211212348_lock_down_admin_rpc_and_helpers`
- `20261211212449_pos_store_scoped_rls_storefront_and_realtime`
- `20261211212614_pos_public_catalog_and_scoped_access`
- `20261211212831_pos_updated_at_and_ledger_immutability`

Le dépôt contenait un ancien `0001_initial_schema.sql` incompatible avec ce schéma réel. Ne pas l'appliquer sur le projet connecté. Le fichier doit être archivé/remplacé par une baseline récupérée depuis la base distante avant de reprendre les migrations locales.

La table `organization_members` conserve `firebase_uid text`. Pour les nouvelles connexions Supabase Auth, cette colonne reçoit le `auth.users.id` (UUID) converti en texte ; les policies existantes comparent cette valeur au claim JWT `sub`. Ne pas créer une seconde colonne d'identité sans migration de compatibilité contrôlée.

## 2. Google OAuth

Dans Supabase Dashboard :
1. Ouvrir **Authentication → Sign In / Providers → Google** et activer Google.
2. Créer un client OAuth Web dans Google Cloud Console.
3. Copier le Client ID et le Client Secret dans le fournisseur Google de Supabase.
4. Ajouter l'URL de callback OAuth fournie par Supabase aux URI autorisées du client Google.
5. Dans **Authentication → URL Configuration**, définir le Site URL et les URL de redirection autorisées.

Pour ce dépôt, l'origine JavaScript Google est `https://forslog.github.io` (sans chemin). Dans Supabase → Authentication → URL Configuration, ajouter l'URL exacte de retour Web `https://forslog.github.io/POS/` aux Redirect URLs et la définir comme Site URL si cette application est le site principal. La callback Google vers Supabase (`https://mevzxtxsctuxmogywwyw.supabase.co/auth/v1/callback`) doit être déclarée dans les Authorized redirect URIs du client OAuth Google ; elle est distincte de la redirection finale vers GitHub Pages.

## 3. Variables frontend

```dotenv
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_<key>
VITE_GOOGLE_WEB_CLIENT_ID=<web-client-id>.apps.googleusercontent.com
VITE_AUTH_REDIRECT_URL=https://forslog.github.io/POS/
```

La clé publishable est publique. `VITE_SUPABASE_PUBLISHABLE_KEY` côté navigateur et `SUPABASE_PUBLISHABLE_KEY` côté Edge Function sont deux noms d'environnement pouvant contenir exactement la même valeur ; ce ne sont pas deux clés distinctes. `SUPABASE_SERVICE_ROLE_KEY` reste exclusivement côté Edge Function et ne doit jamais être exposée au navigateur.

Le workflow GitHub Pages injecte explicitement `VITE_AUTH_REDIRECT_URL=https://forslog.github.io/POS/` au build. Toute modification du propriétaire ou du nom du dépôt doit être répercutée dans `.github/workflows/pages.yml`, `.github/workflows/release.yml` et dans les Redirect URLs Supabase. Le client Supabase est typé avec `src/lib/database.types.ts`, généré depuis la base distante. Regénérer ces types après toute migration.

## 4. Authentification et bootstrap Owner

1. Supabase JS utilise PKCE et `signInWithOAuth({ provider: 'google' })`.
2. Le Founder crée le compte acheteur, attribue une licence et désigne un utilisateur Auth confirmé comme `account_owner`.
3. `AuthGate` recherche d'abord le membership commercial `account_owner`. Si l'organisation unique n'existe pas, seul l'Owner voit le formulaire de bootstrap ; un Admin attend le provisionnement du propriétaire.
4. Le bootstrap appelle `pos_create_account_organization(p_account_id, p_organization_name)`. Le RPC vérifie côté serveur le rôle `account_owner`, le compte actif et la licence active, crée une seule organisation, les rôles/permissions, l'abonnement et le membership organisationnel `owner` dans une transaction.
5. Si l'organisation existe déjà, la RPC est idempotente et retourne la même organisation. L'index unique `organizations_one_per_customer_account` empêche toute deuxième organisation pour le même acheteur.
6. Une fois l'organisation présente, `AuthGate` charge le membership Owner et ouvre le workspace. L'Owner crée plusieurs boutiques et caisses selon les quotas de licence.

L'Edge Function `bootstrap-organization` est un wrapper de compatibilité sécurisé : elle vérifie le JWT avec `auth.getUser(token)`, retrouve l'unique membership `account_owner` avec le JWT appelant, puis appelle la même RPC. Elle n'utilise pas la clé `service_role` et ne retourne aucun secret.

## 5. État de l'Edge Function

- Nom : `bootstrap-organization`
- Statut : ACTIVE
- Version déployée : 2
- Vérification JWT : activée
- Source : `supabase/functions/bootstrap-organization/index.ts`
- Contrat : un compte acheteur, une organisation unique ; Owner uniquement ; appel de `pos_create_account_organization` sous le JWT utilisateur.

## 6. Authentification native Android et Windows

### Android — Capacitor 8 + Google Credential Manager

Le dépôt utilise `@capgo/capacitor-social-login` v8, maintenu pour Capacitor 8. L'ID token Google natif est transmis à Supabase par `signInWithIdToken()`. Le nonce brut est généré aléatoirement dans l'application ; son SHA-256 est envoyé à Google et le nonce brut à Supabase afin de prévenir le rejeu.

Configuration requise :
1. Dans Google Cloud, créer un client OAuth Web et le renseigner dans `VITE_GOOGLE_WEB_CLIENT_ID`.
2. Créer un client OAuth Android pour le package `<ANDROID_APPLICATION_ID>`.
3. Enregistrer les SHA-1 des certificats debug et release réellement utilisés.
4. Ajouter les IDs clients Web et Android dans les clients autorisés du fournisseur Google Supabase.

Empreinte relevée directement sur l'APK Release v1.0.4 généré par GitHub Actions le 14 décembre 2026 :
- Release : `6F:BD:7E:30:1C:D3:44:C9:07:BB:14:4F:33:C3:B5:EC:FB:08:CB:53`

Cette empreinte correspond au keystore fourni au workflow par les secrets `ANDROID_KEYSTORE_*`. Elle reste valable tant que le même certificat de signature est conservé. Si le keystore est remplacé, relever à nouveau le SHA-1 de l'APK signé.

Le SHA-1 Debug observé sur un APK CI de cette date (`2C:F2:7B:07:6D:8C:E4:E9:36:69:B9:E0:AC:23:D4:C2:5D:9A:F9:94`) provient du keystore debug éphémère du runner GitHub Actions : il peut changer à chaque exécution et ne doit pas être considéré comme une empreinte Debug stable.

Pour obtenir le SHA-1 Debug de l'environnement local, après `npx cap add android` / `npx cap sync android`, lancer depuis le dépôt :
```bash
cd android
./gradlew signingReport
```
Relever la valeur `SHA1` de la variante `debug`. Sur Windows, lancer `gradlew.bat signingReport` depuis `android\\`.

Le workflow CI affiche désormais le SHA-1 du certificat de l'APK Debug produit, afin de pouvoir diagnostiquer précisément chaque build.
5. Garder Google Play Services disponibles sur l'appareil. Les émulateurs doivent utiliser une image Google Play.
6. Exécuter `npx cap sync android`, puis `npm run android:prepare` pour configurer le callback natif requis par le plugin.

Le plugin historique `@codetrix-studio/capacitor-google-auth` est archivé et n'est pas utilisé.

### Windows — application native Rust/egui

Le binaire Windows distribué est apps/desktop-native (Rust/egui, sans WebView). Il utilise directement Supabase Auth pour l'authentification e-mail/mot de passe et Google OAuth. Le backend Tauri src-tauri est historique/de développement et n'est pas le binaire Windows publié.

Le flux Google natif ouvre le navigateur système et utilise PKCE. L'application démarre un listener temporaire sur 127.0.0.1 et reçoit le code sur http://127.0.0.1:<port>/auth/callback. Le vérificateur PKCE et state sont générés par le RNG cryptographique du système (256 bits chacun). Le refresh token est stocké dans le gestionnaire d'identifiants Windows ; sa rotation est réécrite après un refresh automatique.

Dans Supabase → Authentication → URL Configuration → Redirect URLs, autoriser le motif http://127.0.0.1:** pour ce retour loopback. Le client OAuth Web Google doit toujours autoriser uniquement le callback fournisseur Supabase https://<project-ref>.supabase.co/auth/v1/callback ; ne pas ajouter l'URL loopback dans les URI autorisées du client Google. Le Client ID et le Client Secret Google Web restent configurés côté fournisseur Supabase, jamais dans le bundle Windows.

Les endpoints Supabase distants doivent utiliser HTTPS. HTTP n'est autorisé que pour un serveur de développement local sur localhost/loopback. Les clés sb_secret_ et les anciens JWT dont le claim role vaut service_role sont refusés.

### Web et PWA

Web/PWA continue d'utiliser `signInWithOAuth({ provider: 'google' })` avec PKCE et la redirection HTTPS autorisée du site.

### Limites de validation

Le code natif et les workflows sont présents, mais le build CI natif et les tests sur appareil Windows/Android doivent réussir avant certification. La configuration Google Cloud (IDs OAuth et SHA-1 de signature) est propre au projet et ne peut pas être inventée ou validée sans les identifiants configurés.

## 7. Sécurité et vérifications restantes

- Le garde React protège l'interface, pas les données ; toutes les tables et tous les buckets doivent être protégés par RLS/Storage policies.
- Les advisors Supabase remontent actuellement 3 avertissements de performance RLS et 1 cas de policies permissives multiples ; aucun avertissement de sécurité de sévérité warning/critical n'a été retourné par ce scan.
- Quatre tables ont RLS activé sans policy : `cloud_outbox`, `mutation_receipts`, `schema_versions`, `sync_cursors`. Cela peut être intentionnel pour accès backend seulement ; confirmer l'intention avant d'ajouter des policies.
- Vérifier les policies des 5 buckets Storage avec tests d'accès anonymes, utilisateurs membres et utilisateurs d'une autre organisation.
- GitHub Pages héberge uniquement les fichiers statiques. Il n'exécute pas `server.ts`, Express, les routes `/api/*`, ni un stockage local persistant.
- Le endpoint historique `POST /api/sync/push` renvoie volontairement HTTP 503 tant que l'Outbox transactionnelle n'est pas implémentée. Aucun événement ne doit être marqué synchronisé sans commit durable.
- Le serveur Express ne doit pas être exposé avant authentification de toutes les routes, contrôle RBAC en base et sécurisation des paramètres d'intégration.
- Ne pas ouvrir l'espace métier tant que les repositories réels ne remplacent pas les jeux de données `DEMO_*`.


## 8. Diagnostic et correctif Google Sign-In — 14 décembre 2026

Une revue des journaux Auth du projet connecté a mis en évidence deux chemins distincts :

- Le flux OAuth par code d'autorisation échoue sur \`GET /auth/v1/callback\` avec \`invalid_client: The provided client secret is invalid\` et HTTP 500. Le secret du client OAuth Google Web actuellement enregistré dans **Supabase → Authentication → Sign In / Providers → Google** ne correspond plus au secret Google Cloud actif (ou a été copié incorrectement).
- Le flux natif Android \`grant_type=id_token\` a également des connexions terminées avec HTTP 200. Il ne faut donc pas confondre le défaut du secret OAuth Web avec le parcours Android ID token.

Correctif applicatif livré :
- Android utilise uniquement le jeton ID Google pour Supabase Auth. Le plugin est configuré avec \`skipAuthOnlyAuthorizationAfterSignIn: true\` et ne demande plus les scopes email/profile redondants ni l'autorisation Google API supplémentaire. POS n'a besoin que de l'identité Google.
- Après le retour du plugin natif, \`AuthGate\` relit explicitement la session Supabase persistée puis appelle \`refreshSession\`. Le passage au workspace ne dépend donc plus uniquement de l'événement asynchrone \`onAuthStateChange\`.
- Les erreurs OAuth renvoyées dans la query string ou le fragment URL sont affichées à l'écran. L'erreur \`invalid_client\` fournit une explication exploitable.

Action de configuration indispensable pour le Web/PWA (non réalisable depuis le dépôt) :
1. Dans Google Cloud Console → APIs & Services → Credentials, ouvrir le client OAuth de type **Web** utilisé par Supabase.
2. Générer un nouveau Client Secret si l'actuel est invalide/expiré/révoqué, et copier sa **valeur** (pas son identifiant de secret).
3. Dans Supabase Dashboard → Authentication → Sign In / Providers → Google, remplacer le Client Secret par cette valeur, conserver le Client ID correspondant, vérifier que Google est activé et enregistrer.
4. Garder l'URI de callback Google autorisée exactement égale à \`https://mevzxtxsctuxmogywwyw.supabase.co/auth/v1/callback\`.
5. Refaire une connexion depuis la PWA et vérifier qu'aucun \`invalid_client\` ne revient dans Auth Logs.

Ne jamais mettre le Client Secret dans une variable \`VITE_*\`, dans GitHub, dans le dépôt ou dans l'APK. Il doit rester uniquement dans la configuration serveur du fournisseur Supabase.

État des autorisations du projet lors de l'audit : 3 comptes Google ont été créés/connectés au cours des dernières 24 heures, aucun n'avait de membership organisationnel actif à cet instant ; aucune organisation active n'était présente. Un des comptes Google concernés correspond au System Owner enregistré. Le contrôle de membership n'est pas une étape de connexion Google : il s'exécute après authentification. Le correctif AuthGate déclenche désormais explicitement cette vérification après le login natif ; aucun rôle métier n'est attribué automatiquement à un compte ordinaire.

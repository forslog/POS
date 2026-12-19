# FORSLOG POS — Caisse Windows native, gestion commerciale et Web/PWA

FORSLOG POS est une solution de point de vente et de gestion multi-organisation. Le chantier Windows actif migre l'interface de caisse vers **WinUI 3 natif (C# / .NET 10 / XAML)**. Le moteur métier reste le **Store Server Rust** et la base durable locale reste **PostgreSQL**.

> **État du chantier au 19/12/2026 :** le client WinUI contient une première version de l'authentification locale, de l'appairage de terminal, de la caisse, du catalogue, du stock/inventaire, des fournisseurs/achats, des rapports et des paramètres du magasin. La migration est en cours et la parité fonctionnelle n'est pas atteinte. Les commandes/livraisons/COD, les retours, l'impression physique, la gestion d'équipe et les sauvegardes ne sont pas encore portés dans WinUI. Le build Windows du commit 76a53c40 (workflow 50418385266) a réussi en Debug et Release x64 ; l'exécution sur un poste Windows propre reste à valider.

## Architecture de référence

- **Windows Desktop :** WinUI 3, C#, .NET 10, XAML. Application native sans navigateur embarqué, WebView ou runtime JavaScript.
- **Métier local :** service Rust (Axum), seul composant autorisé à exécuter les règles métier et à accéder à PostgreSQL.
- **Base locale :** PostgreSQL. SQLite est exclu. La base est l'autorité durable pour les ventes, les stocks, les sessions et les données magasin.
- **Web/PWA :** application React/TypeScript/Vite, qui conserve les fonctions publiques de la boutique, le catalogue e-commerce, le compte client et les espaces Web déjà disponibles. Son canal Supabase/Cloud est séparé du client Windows local.
- **Anciennes interfaces :** React Native Windows et les anciens binaires egui/Tauri sont des éléments de transition et de référence jusqu'à validation de la parité WinUI. Ils ne remplacent pas la décision ADR-003.
- **Signage :** player Windows compagnon, avec sa propre évolution ; sa présence dans les releases ne signifie pas qu'il est intégré à l'installateur Windows POS final.

## Invariants d'architecture

1. Le client WinUI ne se connecte jamais directement à PostgreSQL : il appelle le Store Server Rust sur loopback.
2. Le serveur vérifie l'identité, le terminal, le tenant, le magasin, les permissions, les plafonds et les états métier.
3. Une vente n'est déclarée confirmée qu'après commit serveur durable ; la clé d'idempotence permet de reprendre un appel dont la réponse a été perdue.
4. Une vente finalisée est immuable. Les corrections passent par les processus de retour/remboursement.
5. Le ledger stock est autoritaire ; ne jamais modifier le stock uniquement dans l'interface.
6. L'écoute réseau reste limitée à loopback tant que TLS/mTLS, identité LAN, pairing réseau et tests de sécurité ne sont pas livrés.
7. Le cloud ne doit pas être requis pour les opérations locales que le client Windows a déjà le droit d'exécuter.
8. Le parcours Web POS actuel dépend de Supabase pour son checkout ; ne pas confondre cette limite avec l'objectif offline du client Windows local.

## Distribution Windows — objectif non encore livré

L'objectif produit est un **unique installateur EXE hors ligne** contenant le client WinUI, .NET/Windows App SDK nécessaires, le serveur Rust, PostgreSQL et ses outils, les migrations, les ressources, les notices de licences et les scripts de cycle de vie. L'installation ne doit télécharger aucun prérequis et doit préserver les données sous `%PROGRAMDATA%\Forslog\POS`.

**Cet installateur autonome final n'est pas encore produit.** L'actuel `installer/windows-pos.iss` référence encore l'ancien exécutable Windows ; les anciennes releases qui demandent PostgreSQL installé séparément ne satisfont pas la nouvelle exigence. Voir [ADR-003](docs/ADR-003-WINUI3-DESKTOP.md) et [plan de migration WinUI](docs/WINDOWS_WINUI_MIGRATION_PLAN.md).

## Audit fonctionnel de référence

- [Audit détaillé Web/POS, caisse, e-commerce, rôles, permissions, options et règles métier](docs/WEB_FEATURE_RULES_DEEP_AUDIT_2026-12-19.md).
- [Plan de parité et migration Windows](docs/WINDOWS_WINUI_MIGRATION_PLAN.md).
- [Décision architecture WinUI 3](docs/ADR-003-WINUI3-DESKTOP.md).
- [État PostgreSQL local, LAN et synchronisation Cloud](docs/POSTGRES_LAN_CLOUD_SYNC_STATUS_2026-12-18.md).

## Configuration

En production, chaque installation cliente peut sélectionner son propre projet Supabase depuis l'écran de configuration initiale (URL + clé publique). La configuration runtime locale prévaut sur les valeurs de build, ce qui évite de recompiler le logiciel pour chaque client. Pour le développement/CI, copier .env.example vers .env.local et renseigner :

\`\`\`dotenv
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
VITE_GOOGLE_WEB_CLIENT_ID=...apps.googleusercontent.com
VITE_AUTH_REDIRECT_URL=https://<owner>.github.io/<repository>/
\`\`\`

VITE_SUPABASE_PUBLISHABLE_KEY est une clé publique. Le nom serveur SUPABASE_PUBLISHABLE_KEY peut contenir exactement la même valeur pour les Edge Functions. Il ne s'agit pas de deux clés différentes. SUPABASE_SERVICE_ROLE_KEY reste exclusivement côté serveur / Edge Functions.

Ne jamais placer de clé service_role, sb_secret, secret Google OAuth ou secret de signature dans une variable VITE_*.

## Architecture locale et Web

- **Windows** : le client WinUI appelle le Store Server Rust sur 127.0.0.1:8765. Le client n'accède jamais directement à PostgreSQL.
- **PostgreSQL local** : base métier persistante ; le serveur Rust gère les migrations, transactions, inventaire, ventes, sessions, commandes et journalisation.
- **API locale** : les routes /health et /ready vérifient le service et l'état de la base. Les familles métier sont présentes dans Rust : authentification/appairage, POS, catalogue/stock, inventaire, achats, commandes/COD, rapports, paramètres, retours, impression et récupération.
- **Parité WinUI** : seules certaines familles sont déjà connectées à l'interface native. Voir l'audit détaillé et le plan de migration pour le statut par écran.
- **Cloud** : Supabase continue d'alimenter le site Web (auth, publication, catalogue et commandes Web) selon les fonctionnalités existantes. Les primitives locales outbox/inbox existent, mais la réplication complète cloud bidirectionnelle, la gestion des conflits et l'acquittement bout-en-bout ne sont pas déclarés terminés.
- **Internet** : le checkout POS Web dépend actuellement de Supabase. Le parcours de caisse locale Windows doit être validé indépendamment et ne pas attendre le cloud pour ses transactions autorisées.
- **Réseau** : le Store Server reste loopback-only. Le pairing d'un terminal local ne constitue pas une ouverture LAN ; ne pas exposer le port PostgreSQL ni le port API au réseau avant TLS/mTLS, identité réseau et recette de sécurité.
- **SQLite** : interdit ; PostgreSQL est conservé comme demandé.

## Développement Web

\`\`\`bash
npm install
npm run lint
npm test
npm run dev:web
\`\`\`

## Développement du client Windows WinUI 3

Le projet cible est apps/desktop-winui (WinUI 3, C#, .NET 10, XAML, x64). Ouvrir apps/desktop-winui/ForslogPOS.Desktop.csproj dans Visual Studio 2026 ou utiliser le SDK .NET 10 et une toolchain Windows compatible.

Commandes de build utilisées par la CI :

```powershell
cd apps/desktop-winui
dotnet restore .\ForslogPOS.Desktop.csproj
dotnet build .\ForslogPOS.Desktop.csproj -c Debug -p:Platform=x64
dotnet build .\ForslogPOS.Desktop.csproj -c Release -p:Platform=x64
```

La compilation CI vérifie le projet XAML/.NET ; elle ne remplace pas le test d'exécution sur une machine Windows propre, la recette de périphériques ou le test de l'installateur autonome. L'API locale doit être démarrée et prête avant les opérations métier.

## Android natif

Prérequis : Android SDK, JDK 21, Node.js 22 et un émulateur/appareil Android **API 24 minimum (Android 7.0)** avec Google Play Services. Un appareil plus ancien ne peut pas installer l'APK actuel.

\`\`\`bash
npm install
npm run build
npx cap add android
npx cap sync android
npm run android:prepare
npx cap open android
\`\`\`

Google Sign-In utilise le client OAuth Web comme VITE_GOOGLE_WEB_CLIENT_ID. Il faut aussi créer un client OAuth Android dans le même projet Google Cloud, avec le package <ANDROID_APPLICATION_ID> et les SHA-1 des certificats debug et release. Ajouter les client IDs Web et Android dans la configuration du fournisseur Google Supabase.

Pour vérifier le certificat local : cd android && ./gradlew signingReport.

## CI/CD et Releases

- `.github/workflows/ci.yml` : validation du Web/TypeScript, tests de domaine, Rust et cibles historiques ; son résultat global doit être vérifié sur le commit courant.
- `.github/workflows/pages.yml` : déploiement du site Web/PWA sur GitHub Pages.
- `.github/workflows/winui3.yml` : restauration et compilation Debug/Release x64 du client natif WinUI 3 sur runner Windows lors des changements dans `apps/desktop-winui`.
- `.github/workflows/release.yml` : pipeline de publication des artefacts actuellement configurés, dont des composants historiques et le player Signage. Il ne doit pas être interprété comme la preuve que le nouvel installateur WinUI + PostgreSQL autonome est prêt.
- Les builds CI ne remplacent ni le test d'exécution sur Windows propre, ni les essais de périphériques, ni les tests d'installation/mise à niveau hors ligne.
- Le package final attendu reste un seul EXE Inno Setup contenant tous les composants requis, sans téléchargement au moment de l'installation.

Variables GitHub Actions :
- Repository variables : VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, VITE_GOOGLE_WEB_CLIENT_ID.
- Repository secrets : ANDROID_KEYSTORE_BASE64, ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_ALIAS, ANDROID_KEY_PASSWORD.
- Le workflow de release exige les quatre secrets du keystore et échoue si l'un manque. Seule la CI produit un APK debug de validation ; il n'est jamais publié comme APK de production.
- La CI Android et la release Android utilisent Ubuntu 24.04 et JDK 21, sans émulateur. La CI utilise le cache Gradle, limite les workers Gradle et retente les résolutions Gradle en cas d'échec transitoire ; elle compile l'APK debug et vérifie son certificat.
- La CI Android utilise le miroir Google de Maven Central en complément du dépôt Maven Central pour réduire l'impact des réponses HTTP 429. Le workflow de release conserve actuellement une stratégie de quatre tentatives Gradle espacées de 30 secondes.

## Données et sécurité

- **Site Web/Supabase :** les sessions Auth sont vérifiées par Supabase ; RLS et RPC contrôlent l'accès aux données cloud. Les clés service_role et secrets ne doivent jamais entrer dans le bundle client.
- **Client Windows local :** l'identité est fournie par une session locale du Store Server Rust. Le terminal doit être approuvé et envoyer ses éléments d'identité ; les routes métier contrôlent membership actif, organisation, magasin, permission, plafonds et états de licence/démo.
- **Séparation des secrets :** jetons de session, jetons de terminal, jeton administrateur local, clé de licence et secrets Cloud ont des usages distincts. Un secret privilégié n'est jamais codé dans WinUI.
- **PostgreSQL :** seul le Store Server Rust ouvre des connexions SQL. Aucun navigateur ou client WinUI ne se connecte à la base.
- **Multi-tenant :** chaque lecture et écriture doit être limitée par organisation et magasin. Tester les refus cross-tenant, cross-store et accès compte suspendu.
- **Transactions :** vente, paiement, mouvement stock, audit et outbox doivent préserver une cohérence transactionnelle. Les réponses idempotentes doivent permettre une reprise sûre après timeout.
- **Immutabilité :** une vente terminée ne se modifie pas ; les retours/remboursements sont des documents compensatoires distincts.
- **Démo :** les données de test sont isolées des transactions réelles, marquées par lot et nettoyées de façon ciblée ; le checkout démo ne doit pas devenir un vrai paiement.
- **Sauvegarde :** vérifier l'intégrité et la version de schéma avant toute restauration ; ne jamais écraser les données magasin sans sauvegarde validée et choix explicite.
- **Audit/sync :** un événement ne peut être acquitté comme synchronisé qu'après persistance distante vérifiée. L'outbox/inbox locale est un socle, pas une preuve que la réplication cloud est achevée.

## Documentation

- [Cahier des charges](docs/CAHIER_DES_CHARGES_FINAL.md)
- [Décisions d'architecture](docs/DECISIONS.md)
- [ADR-003 — Client Windows natif WinUI 3](docs/ADR-003-WINUI3-DESKTOP.md)
- [Plan de migration Windows WinUI](docs/WINDOWS_WINUI_MIGRATION_PLAN.md)
- [Pipeline de release](docs/RELEASE_PIPELINE.md)
- [Configuration Supabase et Google](docs/SUPABASE_AUTH_SETUP.md)
- [État des chantiers](docs/WORKLOG.md)
- [Architecture multi-clients et modèle commercial](docs/ARCHITECTURE_MULTI_CLIENTS.md)
- [Schéma Supabase réel](supabase/README.md)
- [Architecture PostgreSQL local multiposte](docs/LOCAL_POSTGRESQL.md)
- [Activation locale et licences hors ligne](docs/LOCAL_LICENSE_ACTIVATION.md)


## Clients historiques et migration Windows — état exact

- **Client Windows actif :** `apps/desktop-winui` — WinUI 3 natif, C#/.NET 10/XAML.
- **Client précédent de référence :** `apps/desktop-react-native` conserve des parcours métier Web/Desktop et sert de référence fonctionnelle pendant la migration.
- **Ancien binaire egui/Tauri :** transition historique ; ne pas le confondre avec le client cible WinUI.
- **État WinUI :** authentification locale, pairing, première caisse, catalogue, stock/inventaire, achats, rapports et paramètres sont présents en première version. Commandes, retours, livraison/COD, impression réelle, équipe et backup ne sont pas encore portés.
- **API serveur :** les routes métier Rust sont plus complètes que les écrans WinUI. La présence d'une route n'est pas preuve qu'elle est accessible dans l'interface.
- **Réseau :** l'API reste liée à `127.0.0.1:8765`. Aucun support LAN sécurisé n'est déclaré prêt.
- **Bascule :** ne retirer aucun ancien client avant parité, build vert, test d'installation propre et recette matérielle.

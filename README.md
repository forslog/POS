# FORSLOG POS — Caisse Windows native, gestion commerciale et Web/PWA

FORSLOG POS est une solution de point de vente et de gestion multi-organisation. Le chantier Windows actif migre l'interface de caisse vers **WinUI 3 natif (C# / .NET 10 / XAML)**. Le moteur métier reste le **Store Server Rust** et la base durable locale reste **PostgreSQL**.

> **État du chantier au 19/12/2026 :** le client WinUI contient une première version de l'authentification locale, de l'appairage de terminal, de la caisse, du catalogue, du stock/inventaire, des fournisseurs/achats, des rapports et des paramètres du magasin. La migration est en cours et la parité fonctionnelle n'est pas atteinte. Les commandes/livraisons/COD, les retours, l'impression physique, la gestion d'équipe et les sauvegardes ne sont pas encore portés dans WinUI. Le build Windows du commit 85ec469 est en cours de validation.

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

## Architecture local-first / cloud

- **Caisse en magasin** : PostgreSQL local est la source de vérité. Une vente n'est confirmée dans l'interface qu'après commit local durable.
- **Transaction métier** : vente, mouvements de stock, paiements, journal et événement outbox doivent être écrits dans une seule transaction PostgreSQL locale.
- **Panne Internet / Supabase** : les ventes, encaissements, retours autorisés et clôtures locales doivent continuer sans attendre le cloud.
- **Cloud par organisation** : chaque organisation peut configurer son propre projet Supabase ou désactiver la synchronisation cloud.
- **Synchronisation** : outbox/inbox idempotentes, reprise après panne, détection des conflits et acquittement uniquement après persistance distante vérifiée.
- **E-commerce** : les commandes distantes restent en attente jusqu'à acceptation et réservation par le POS local. Un stock affiché en ligne n'est pas une réservation ferme tant que le POS ne l'a pas confirmée.
- **Android / LAN** : les terminaux Android doivent passer par une API locale authentifiée. Aucun client ne se connecte directement au port PostgreSQL.
- **État technique actuel** : le runtime démarre PostgreSQL local et expose `/health`, `/ready`, `/api/v1/demo/status`, `/api/v1/demo/start` et `/api/v1/sync/status` sur `127.0.0.1:8765`. La session locale (hash du jeton, TTL et révocation) existe, mais elle ne confère pas encore d'autorisation tenant/magasin. Le serveur n'écoute pas sur le LAN ; les routes transactionnelles de caisse/stock, le pairing et la synchronisation métier restent non livrés.
- **SQLite** : interdit dans ce projet.

## Développement Web

\`\`\`bash
npm install
npm run lint
npm test
npm run dev:web
\`\`\`

## Windows natif Rust

Prérequis : Rust stable, Visual Studio Build Tools avec le workload C++ Desktop, WebView2 Runtime et Node.js 22.

\`\`\`bash
npm install
npm run tauri:dev
\`\`\`

Build installateur :

\`\`\`bash
npm run tauri:build
\`\`\`

Le frontend React est embarqué dans Tauri. Le callback Google utilise le navigateur système puis le schéma pos://auth/callback pour revenir dans l'application. Ajouter cette URI dans Supabase → Authentication → URL Configuration → Redirect URLs.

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

- .github/workflows/ci.yml : TypeScript, tests domaine, build Web (racine et sous-chemin GitHub Pages), tests Rust Windows et build Android debug et vérification du certificat, sans émulateur.
- .github/workflows/pages.yml : déploiement PWA sur GitHub Pages.
- .github/workflows/release.yml : build Web/PWA, exécutable Windows natif Rust/egui, archive portable Windows (ZIP), APK Android signé et publication des binaires + SHA-256 dans GitHub Releases. Le workflow actuel ne produit pas d'installateur Tauri NSIS.
- Application Windows native Rust (egui, sans WebView) : exe publié en release, voir [Migration Rust desktop](docs/RUST_DESKTOP_MIGRATION.md).
- Toutes les versions distribuables doivent être publiées en GitHub Release, y compris alpha/beta/RC.

Variables GitHub Actions :
- Repository variables : VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, VITE_GOOGLE_WEB_CLIENT_ID.
- Repository secrets : ANDROID_KEYSTORE_BASE64, ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_ALIAS, ANDROID_KEY_PASSWORD.
- Le workflow de release exige les quatre secrets du keystore et échoue si l'un manque. Seule la CI produit un APK debug de validation ; il n'est jamais publié comme APK de production.
- La CI Android et la release Android utilisent Ubuntu 24.04 et JDK 21, sans émulateur. La CI utilise le cache Gradle, limite les workers Gradle et retente les résolutions Gradle en cas d'échec transitoire ; elle compile l'APK debug et vérifie son certificat.
- La CI Android utilise le miroir Google de Maven Central en complément du dépôt Maven Central pour réduire l'impact des réponses HTTP 429. Le workflow de release conserve actuellement une stratégie de quatre tentatives Gradle espacées de 30 secondes.

## Données et sécurité

- Les données métier ne doivent pas être codées en dur dans le bundle. Les données du POS local sont persistées dans PostgreSQL local ; les données du site Web sont persistées dans Supabase.
- Les données de démonstration, si activées, doivent être créées dans PostgreSQL dans une organisation isolée et accessibles via RLS ; elles ne doivent jamais être injectées dans les données réelles.
- Les écritures de vente, stock, retour et paiement doivent être transactionnelles côté PostgreSQL.
- Un événement ne peut être acquitté comme synchronisé qu'après commit durable.
- Toutes les routes et fonctions privilégiées doivent vérifier le JWT et les permissions en base.
- Les écrans métier restent verrouillés tant que les repositories réels ne remplacent pas les jeux de données historiques.

## Documentation

- [Cahier des charges](docs/CAHIER_DES_CHARGES_FINAL.md)
- [Décisions d'architecture](docs/DECISIONS.md)
- [ADR-002 — Serveur magasin Rust et React Native natif](docs/ADR-002-STORE-SERVER-REACT-NATIVE.md)
- [Pipeline de release](docs/RELEASE_PIPELINE.md)
- [Configuration Supabase et Google](docs/SUPABASE_AUTH_SETUP.md)
- [État des chantiers](docs/WORKLOG.md)
- [Architecture multi-clients et modèle commercial](docs/ARCHITECTURE_MULTI_CLIENTS.md)
- [Schéma Supabase réel](supabase/README.md)
- [Architecture PostgreSQL local multiposte](docs/LOCAL_POSTGRESQL.md)
- [Activation locale et licences hors ligne](docs/LOCAL_LICENSE_ACTIVATION.md)


## Migration Windows React Native — état exact

- **Projet :** `apps/desktop-react-native`.
- **Rendu :** React Native for Windows/Fabric ; aucun navigateur embarqué, WebView/WebView2, Tauri ou egui dans le nouveau client.
- **Dépendances :** React Native 0.85.3, React Native Windows 0.85.4.
- **Fonctions réellement raccordées :** santé du serveur, readiness PostgreSQL, lecture de l'état Démo et démarrage de la Démo via l'API Rust locale.
- **Fonctions non encore migrées :** authentification et pairing, ouverture de caisse, panier/scan, ventes/paiements/tickets, catalogue, mouvements de stock/inventaires, commandes/livraisons, retours/remboursements, achats, rapports/clôtures, imprimantes/scanners/tiroir-caisse et gestion multiposte.
- **API serveur actuelle :** `GET /health`, `GET /ready`, `GET /api/v1/demo/status`, `POST /api/v1/demo/start`, `GET /api/v1/sync/status`. L'API de synchronisation est protégée par la gate Démo ; il n'existe pas encore de routes transactionnelles POS.
- **Serveur local :** actuellement limité à `127.0.0.1:8765`. TLS LAN, pairing et accès multi-postes ne sont pas encore livrés.
- **Licence :** aucune protection TPM n'est exigée. Le parcours d'activation commerciale n'est pas encore raccordé au client RNW.
- **Build :** le projet natif `windows/` est généré par `npm run windows:init` sur Windows avec la toolchain Microsoft. La CI dédiée doit valider sa compilation avant de remplacer l'exécutable egui.
- **Transition :** `apps/desktop-native` (egui) reste la version distribuable. Aucun binaire RNW n'est déclaré prêt à la production avant parité métier, tests de périphériques et recette.

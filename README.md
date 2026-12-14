# POS universel — architecture local-first, React, Rust/Tauri et Android

Application universelle de point de vente, gestion commerciale et e-commerce multi-organisation, configurable pour tout secteur d'activité. Le frontend est React + Vite. Le POS en magasin est conçu local-first : PostgreSQL embarqué sur le serveur local est l'autorité des opérations de caisse, stock, paiements et retours. Supabase est un service cloud optionnel de synchronisation, sauvegarde et réception des commandes distantes ; sa disponibilité ne doit pas conditionner les ventes locales. Windows utilise Tauri 2 ; Android utilise Capacitor 8.

> **État de livraison :** le socle PostgreSQL local, les migrations initiales, l'identité d'installation, le service de santé local et le traitement transactionnel COD sont en cours de construction. L'API Rust est actuellement limitée à 127.0.0.1 et à /health : aucune route métier ni authentification de session locale n'est encore exposée. Les ventes, stocks, paiements et retours ne sont donc pas encore déclarés opérationnels local-first. Les builds natifs et les tests sur appareils réels restent à certifier.

## Stack

- React 19 + TypeScript + Vite 8.
- Supabase Auth (Google), PostgreSQL, RLS, Storage et Realtime pour les fonctions cloud configurées par organisation.
- Windows : Tauri 2, Rust stable, WebView2, installateur NSIS x64.
- Android : Capacitor 8, @capgo/capacitor-social-login v8, Google Credential Manager.
- Web : PWA et GitHub Pages.
- SQLite est exclu. PostgreSQL local est la base durable et l'autorité des opérations en magasin. Supabase n'est pas requis pour finaliser une vente locale déjà autorisée.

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
- **État technique actuel** : le runtime démarre PostgreSQL local et expose uniquement /health sur 127.0.0.1:8765. Le serveur n'écoute pas encore sur le LAN ; l'authentification locale, les routes métier, le protocole de pairing et la synchronisation ne sont pas encore livrés.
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

Prérequis : Android SDK, JDK 21, Node.js 22 et un émulateur/appareil Android avec Google Play Services.

\`\`\`bash
npm install
npm run build
npx cap add android
npx cap sync android
npm run android:prepare
npx cap open android
\`\`\`

Google Sign-In utilise le client OAuth Web comme VITE_GOOGLE_WEB_CLIENT_ID. Il faut aussi créer un client OAuth Android dans le même projet Google Cloud, avec le package dz.selsebil.pos et les SHA-1 des certificats debug et release. Ajouter les client IDs Web et Android dans la configuration du fournisseur Google Supabase.

Pour vérifier le certificat local : cd android && ./gradlew signingReport.

## CI/CD et Releases

- .github/workflows/ci.yml : TypeScript, tests domaine et build Web.
- .github/workflows/pages.yml : déploiement PWA sur GitHub Pages.
- .github/workflows/release.yml : build Web, installateur Windows Tauri NSIS, version portable Windows (ZIP sans installateur), APK Android et publication des binaires + SHA-256 dans GitHub Releases.
- Application Windows native Rust (egui, sans WebView) : exe publié en release, voir [Migration Rust desktop](docs/RUST_DESKTOP_MIGRATION.md).
- Toutes les versions distribuables doivent être publiées en GitHub Release, y compris alpha/beta/RC.

Variables GitHub Actions :
- Repository variables : VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, VITE_GOOGLE_WEB_CLIENT_ID.
- Repository secrets : ANDROID_KEYSTORE_BASE64, ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_ALIAS, ANDROID_KEY_PASSWORD.
- Sans keystore, le workflow génère un APK debug clairement non destiné à la distribution publique.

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
- [Pipeline de release](docs/RELEASE_PIPELINE.md)
- [Configuration Supabase et Google](docs/SUPABASE_AUTH_SETUP.md)
- [État des chantiers](docs/WORKLOG.md)
- [Architecture multi-clients et modèle commercial](docs/ARCHITECTURE_MULTI_CLIENTS.md)
- [Schéma Supabase réel](supabase/README.md)
- [Architecture PostgreSQL local multiposte](docs/LOCAL_POSTGRESQL.md)
- [Activation locale et licences hors ligne](docs/LOCAL_LICENSE_ACTIVATION.md)

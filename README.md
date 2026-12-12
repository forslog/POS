# POS — React, Supabase, Rust/Tauri et Android

Application de point de vente, gestion commerciale et e-commerce multi-organisation. Le frontend est React + Vite. Supabase PostgreSQL/Auth/Storage/Realtime constitue le backend cloud. Windows utilise Tauri 2 avec un hôte natif Rust. Android utilise Capacitor 8 avec Google Sign-In natif.

> **État de livraison :** les cibles Tauri/Android et les flux OAuth sont intégrés au dépôt et aux workflows. Ils doivent encore passer les builds natifs et les tests sur appareils réels avant d'être déclarés certifiés production. Les écrans métier ne doivent pas être ouverts tant que les repositories Supabase et les opérations transactionnelles ne sont pas terminés.

## Stack

- React 19 + TypeScript + Vite 8.
- Supabase Auth (Google), PostgreSQL, RLS, Storage et Realtime.
- Windows : Tauri 2, Rust stable, WebView2, installateur NSIS x64.
- Android : Capacitor 8, @capgo/capacitor-social-login v8, Google Credential Manager.
- Web : PWA et GitHub Pages.
- Pas de SQLite imposé. La persistance métier centrale est PostgreSQL ; une base locale ne sera ajoutée que si le mode hors ligne transactionnel est spécifié et validé.

## Configuration

Copier .env.example vers .env.local et renseigner :

\`\`\`dotenv
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
VITE_GOOGLE_WEB_CLIENT_ID=...apps.googleusercontent.com
VITE_AUTH_REDIRECT_URL=https://<owner>.github.io/<repository>/
\`\`\`

VITE_SUPABASE_PUBLISHABLE_KEY est une clé publique. Le nom serveur SUPABASE_PUBLISHABLE_KEY peut contenir exactement la même valeur pour les Edge Functions. Il ne s'agit pas de deux clés différentes. SUPABASE_SERVICE_ROLE_KEY reste exclusivement côté serveur / Edge Functions.

Ne jamais placer de clé service_role, sb_secret, secret Google OAuth ou secret de signature dans une variable VITE_*.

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
- .github/workflows/release.yml : build Web, installateur Windows Tauri NSIS, APK Android et publication des binaires + SHA-256 dans GitHub Releases.
- Toutes les versions distribuables doivent être publiées en GitHub Release, y compris alpha/beta/RC.

Variables GitHub Actions :
- Repository variables : VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, VITE_GOOGLE_WEB_CLIENT_ID.
- Repository secrets : ANDROID_KEYSTORE_BASE64, ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_ALIAS, ANDROID_KEY_PASSWORD.
- Sans keystore, le workflow génère un APK debug clairement non destiné à la distribution publique.

## Données et sécurité

- Les données métier ne doivent pas être codées en dur dans le bundle.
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
- [Schéma Supabase réel](supabase/README.md)

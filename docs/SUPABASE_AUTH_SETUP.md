# Configuration Supabase Auth — POS

Ce dépôt utilise Supabase Auth comme fournisseur d'identité et Google comme fournisseur OAuth. L'interface est React + Vite ; la cible desktop est Rust. Le client React interroge les memberships via RLS et crée la première organisation au moyen d'une RPC SQL transactionnelle. Les routes Express ne sont pas nécessaires au flux d'authentification Web/PWA.

## 1. Projet Supabase

Créer un projet Supabase dédié à POS. Région recommandée : `eu-west-1` ou `eu-central-1`, à confirmer par mesure de latence depuis les postes cibles.

Appliquer les migrations du dossier `supabase/migrations` dans l'ordre :
- `0001_initial_schema.sql` : schéma métier historique.
- `0002_supabase_auth_memberships.sql` : liaison des memberships à `auth.users.id`, policies de lecture RLS et RPC de bootstrap Owner.

La migration 0002 est additive : elle conserve `firebase_uid` et les lignes existantes. Elle doit d'abord être appliquée sur un environnement de test puis vérifiée avec les tests RLS avant application sur la base de production.

## 2. Activer Google OAuth

Dans Supabase Dashboard :
1. Ouvrir **Authentication → Sign In / Providers → Google** et activer Google.
2. Créer un client OAuth Web dans Google Cloud Console.
3. Copier le Client ID et le Client Secret dans le fournisseur Google de Supabase.
4. Ajouter l'URL de callback OAuth fournie par Supabase aux URI autorisées du client Google.
5. Dans **Authentication → URL Configuration**, définir le Site URL et les URL de redirection autorisées.

Ajouter l'origine exacte de GitHub Pages, y compris son sous-chemin, à la liste des redirections autorisées. La callback Google vers Supabase et la redirection finale vers l'application sont deux URL différentes.

## 3. Variables frontend

```dotenv
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_<key>
VITE_AUTH_REDIRECT_URL=https://<owner>.github.io/<repository>/
```

La clé publishable (ou ancienne clé anon) est publique et peut être embarquée dans le bundle. Elle ne donne aucun droit d'administration. Ne jamais utiliser une clé `service_role` dans une variable `VITE_*`.

Les workflows CI et Pages doivent recevoir `VITE_SUPABASE_URL` et `VITE_SUPABASE_ANON_KEY` ou `VITE_SUPABASE_PUBLISHABLE_KEY` comme variables de dépôt. Sans elles, l'application affiche un état de configuration manquante.

## 4. Parcours authentification / membership

1. Supabase JS initialise l'authentification en PKCE avec persistance et renouvellement de session.
2. Le bouton Google utilise `signInWithOAuth({ provider: 'google' })`.
3. `AuthGate` bloque l'interface métier tant que la session et les memberships ne sont pas chargés.
4. Le client lit `organization_members` avec `supabase_user_id = auth.uid()` et `is_active = true`. La policy RLS `organization_members_read_own` limite la lecture aux memberships de l'utilisateur courant.
5. Si aucun membership n'existe, le client appelle `bootstrap_organization(p_name)`. Cette fonction SQL exige `auth.uid()`, valide le nom, verrouille les créations concurrentes pour l'utilisateur et insère l'organisation et son Owner dans une seule transaction.
6. Les memberships existants ne sont pas convertis automatiquement : le rattachement des comptes historiques nécessite une procédure de correspondance contrôlée entre Firebase UID et UUID Supabase.

Le garde React protège l'interface, pas les données. Chaque accès aux tables métier doit être protégé par RLS. Toute API serveur devra valider le JWT auprès de Supabase et recharger les rôles depuis PostgreSQL ; elle ne doit jamais faire confiance à `actorRole` ou `organizationId` envoyés par le client.

## 5. Android et Windows

Le flux OAuth PKCE navigateur couvre Web/PWA. Les applications natives devront ajouter leurs propres URL de deep-link/callback et les autoriser dans Supabase.
- Android : intégrer un flux Google natif compatible avec React/Capacitor puis transmettre l'ID token à Supabase via `signInWithIdToken`, ou conserver OAuth système avec deep-link après validation sur appareil.
- Windows : cible Rust native ; utiliser le navigateur système avec callback local/deep-link et PKCE. Le wrapper Electron présent dans l'ancien workflow n'est pas la cible validée.
- Le package Flutter `google_sign_in` n'est pas directement utilisable dans ce dépôt React. Ne pas ajouter une dépendance Flutter dans le frontend React.

Ces deux parcours natifs ne sont pas encore implémentés ni certifiés.

## 6. État serveur et sécurité

GitHub Pages héberge uniquement les fichiers statiques. Il n'exécute pas `server.ts`, Express, les routes `/api/*`, ni un stockage local persistant.

Le serveur Express actuel ne doit pas être exposé en production avant :
- authentification de chaque route par JWT Supabase ;
- contrôle serveur des memberships et rôles ;
- sécurisation des routes de configuration intégration ;
- remplacement de la synchronisation historique par une Outbox transactionnelle ;
- ACK uniquement après commit durable.

Le endpoint historique `POST /api/sync/push` renvoie volontairement HTTP 503 tant que cette implémentation n'existe pas. Aucun événement ne doit être marqué synchronisé par défaut ou simplement inscrit dans un ledger local.

## 7. Vérifications avant production

- Appliquer les migrations sur une base de test.
- Tester un utilisateur non connecté, un compte sans membership, le bootstrap Owner, un membre actif et un compte révoqué.
- Vérifier les accès croisés entre deux organisations : ils doivent échouer côté PostgreSQL, même en appelant directement l'API Supabase.
- Vérifier que les tables métier et Storage ont des policies RLS adaptées.
- Vérifier les buckets Storage et la publication Realtime séparément ; leur existence n'est pas prouvée par ce guide.
- Scanner le bundle compilé pour confirmer l'absence de clé `service_role`.
- Ne pas ouvrir l'espace métier tant que les repositories réels ne remplacent pas les jeux de données `DEMO_*`.
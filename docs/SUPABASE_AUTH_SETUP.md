# Configuration Supabase Auth — POS

Le projet Supabase connecté est la source de vérité du schéma actuel. Audit du 12 décembre 2026 : 62 tables publiques, 198 policies RLS, 5 buckets Storage, 7 migrations distantes appliquées ; aucune organisation ni membership n'est encore créé.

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

Ajouter l'origine exacte de GitHub Pages, y compris son sous-chemin, à la liste des redirections autorisées. La callback Google vers Supabase et la redirection finale vers l'application sont deux URL différentes.

## 3. Variables frontend

```dotenv
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_<key>
VITE_AUTH_REDIRECT_URL=https://<owner>.github.io/<repository>/
```

La clé publishable (ou ancienne clé anon) est publique. Ne jamais utiliser une clé `service_role` ou `sb_secret` dans une variable `VITE_*`.

Le client Supabase est typé avec `src/lib/database.types.ts`, généré depuis la base distante. Regénérer ces types après toute migration.

## 4. Authentification et bootstrap Owner

1. Supabase JS utilise PKCE et `signInWithOAuth({ provider: 'google' })`.
2. `AuthGate` lit `organization_members` en filtrant `firebase_uid = user.id`, `is_active = true` et `status = 'active'`. Les policies RLS existantes filtrent l'utilisateur courant.
3. Si aucun membership actif n'existe, le client appelle l'Edge Function `bootstrap-organization`.
4. La fonction est déployée sur le projet connecté avec `verify_jwt=true). Elle vérifie le token avec `auth.getUser(token)), ignore tout identifiant utilisateur fourni par le client, puis appelle `public.bootstrap_organization(p_auth_user_id, p_organization_name, p_display_name)` avec le client service-role côté serveur.
5. Le RPC distant crée l'organisation, le membership Owner, les rôles, permissions et abonnement initial dans une transaction. Son exécution directe reste limitée à `service_role`.

L'Edge Function ne retourne jamais la clé service-role. Le bootstrap est idempotent au niveau métier : un compte qui possède déjà un membership actif reçoit un conflit et ne crée pas une deuxième organisation.

## 5. État de l'Edge Function

- Nom : `bootstrap-organization`
- Statut : ACTIVE
- Version déployée : 1
- Vérification JWT : activée
- Source : `supabase/functions/bootstrap-organization/index.ts`

## 6. Android et Windows

Le flux OAuth PKCE navigateur couvre Web/PWA. Les applications natives devront ajouter leurs propres URL de deep-link/callback et les autoriser dans Supabase.
- Android : intégrer un flux Google natif compatible avec React/Capacitor puis transmettre l'ID token à Supabase via `signInWithIdToken`, ou conserver OAuth système avec deep-link après validation sur appareil.
- Windows : cible Rust native ; utiliser le navigateur système avec callback local/deep-link et PKCE.
- Le package Flutter `google_sign_in` n'est pas directement utilisable dans ce dépôt React.

Ces deux parcours natifs ne sont pas encore implémentés ni certifiés.

## 7. Sécurité et vérifications restantes

- Le garde React protège l'interface, pas les données ; toutes les tables et tous les buckets doivent être protégés par RLS/Storage policies.
- Les advisors Supabase remontent actuellement 3 avertissements de performance RLS et 1 cas de policies permissives multiples ; aucun avertissement de sécurité de sévérité warning/critical n'a été retourné par ce scan.
- Quatre tables ont RLS activé sans policy : `cloud_outbox`, `mutation_receipts`, `schema_versions`, `sync_cursors`. Cela peut être intentionnel pour accès backend seulement ; confirmer l'intention avant d'ajouter des policies.
- Vérifier les policies des 5 buckets Storage avec tests d'accès anonymes, utilisateurs membres et utilisateurs d'une autre organisation.
- GitHub Pages héberge uniquement les fichiers statiques. Il n'exécute pas `server.ts), Express, les routes `/api/*), ni un stockage local persistant.
- Le endpoint historique `POST /api/sync/push` renvoie volontairement HTTP 503 tant que l'Outbox transactionnelle n'est pas implémentée. Aucun événement ne doit être marqué synchronisé sans commit durable.
- Le serveur Express ne doit pas être exposé avant authentification de toutes les routes, contrôle RBAC en base et sécurisation des paramètres d'intégration.
- Ne pas ouvrir l'espace métier tant que les repositories réels ne remplacent pas les jeux de données `DEMO_*`.

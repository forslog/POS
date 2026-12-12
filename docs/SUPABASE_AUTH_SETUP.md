# Configuration Supabase Auth — POS

Cette application utilise Supabase Auth comme fournisseur d'identité. Le navigateur obtient une session OAuth Google en flux PKCE. L'API Express vérifie chaque access token auprès de Supabase Auth avant de consulter les adhésions et les rôles dans PostgreSQL.

## 1. Projet Supabase dédié

Créer un projet Supabase réservé à POS. Ne pas réutiliser un projet d'une autre application.

Région recommandée : `eu-west-1` ou `eu-central-1`, selon la latence et la disponibilité souhaitées depuis l'Algérie.

Appliquer les migrations du dossier `supabase/migrations` dans l'ordre. Les fonctions de bootstrap doivent être exécutées uniquement par le backend avec `service_role`.

## 2. Activer Google OAuth

Dans Supabase Dashboard :

1. Ouvrir **Authentication → Sign In / Providers → Google** et activer Google.
2. Créer un client OAuth de type Web dans Google Cloud Console.
3. Copier le Client ID et le Client Secret dans le fournisseur Google de Supabase.
4. Copier l'URL de callback OAuth affichée par Supabase et l'ajouter dans les URI de redirection autorisés du client OAuth Google.
5. Dans **Authentication → URL Configuration**, définir le Site URL et ajouter les URL de redirection de chaque environnement.

Les URL de redirection Supabase doivent inclure au minimum l'origine de développement locale et l'URL publique exacte de l'application (y compris le sous-chemin GitHub Pages si utilisé). Ne pas confondre l'URL de callback Google Supabase avec l'URL de retour de l'application.

## 3. Variables d'environnement

### Build frontend

```dotenv
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_<key>
VITE_AUTH_REDIRECT_URL=https://<application-origin>/<optional-base-path>/
VITE_API_BASE_URL=https://<api-origin>
```

La clé publishable (`sb_publishable_...`) est publique et peut être embarquée dans le bundle. Elle ne donne aucun droit d'administration.

### Serveur Express

```dotenv
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_PUBLISHABLE_KEY=sb_publishable_<key>
SUPABASE_SERVICE_ROLE_KEY=<service-role-secret>
CORS_ALLOWED_ORIGINS=https://<application-origin>
```

**Ne jamais** définir `SUPABASE_SERVICE_ROLE_KEY` avec un préfixe `VITE_`, dans un fichier versionné, ou dans le bundle frontend.

## 4. Flux d'authentification et autorisations

- Le client initialise Supabase JS avec PKCE, persistance de session, détection du callback et renouvellement automatique.
- Le bouton Google démarre `signInWithOAuth`.
- `AuthGate` bloque l'application pendant le chargement, sans session, ou sans adhésion active.
- `GET /api/session` transmet l'access token au serveur.
- Le serveur appelle `/auth/v1/user` avec la clé publique pour vérifier le token auprès de Supabase Auth. Il ne fait pas confiance à un JWT simplement décodé côté client.
- Le serveur charge les adhésions actives et contrôle le rôle pour l'organisation demandée. Les routes API restent protégées côté serveur ; le garde React n'est qu'une protection d'interface.
- Le bootstrap de la première organisation est exécuté côté serveur via RPC avec la clé `service_role`.

Le schéma conserve pour l'instant la colonne historique `organization_members.firebase_uid` afin de ne pas casser les migrations existantes. Pour les nouveaux comptes Supabase, elle contient la valeur `auth.users.id` (claim JWT `sub`). Une migration de renommage sera faite séparément après audit des données existantes.

## 5. Limites de déploiement natif

Le dépôt actuel expose un frontend React/Vite et une API Express. Le flux OAuth navigateur couvre Web et PWA. Un éventuel conteneur Android ou Windows natif devra déclarer ses URL de deep-link et les autoriser dans Supabase avant de considérer le parcours natif comme validé.

## 6. Vérifications avant mise en production

- Configurer les variables frontend et serveur dans les environnements de déploiement.
- Activer Google OAuth et vérifier les origines / redirect URLs.
- Appliquer et tester toutes les migrations sur le projet POS dédié.
- Tester un compte sans adhésion, le bootstrap Owner, un membre actif, un compte révoqué et un token expiré.
- Vérifier que l'API renvoie 401 pour un token invalide et 403 pour une adhésion absente.
- Vérifier qu'aucune clé `service_role` ne figure dans les assets compilés.
- Ne pas activer le trafic réel tant que les repositories métier ne remplacent pas les données locales de démonstration présentes dans l'application.

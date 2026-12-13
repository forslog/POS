# POS — état d'exécution du modèle de comptes acheteurs

Date : 13 décembre 2026, audit connecté au projet Supabase `mevzxtxsctuxmogywwyw`.
Dépôt : `forslog/POS`, branche `main`.
HEAD audité : `c20b57a29c489e8ac088f9698b72ce1d2038669b`.

## Résultat de l'audit en lecture seule

- Historique Supabase : 103 entrées.
- Sources SQL locales : 94 fichiers dans `supabase/migrations`.
- Dix entrées distantes n'ont pas de source locale identifiable : sept migrations fondatrices, deux migrations membership et une migration multi-panier.
- Le schéma contient 70 tables physiques publiques, 201 policies RLS publiques, 80 fonctions dans `public/private`, 99 triggers non internes, 357 index publics et 5 buckets Storage.
- Auth : 9 utilisateurs ; `private.system_owners` contient un Founder enregistré.
- Aucune opération destructive, DDL persistante, modification Auth/OAuth ou modification Storage n'a été exécutée pendant cet audit.

## Modèle acheteur : écarts confirmés

Le schéma actuel ne contient aucune table `customer_accounts`, `customer_account_members` ou `customer_account_licenses`. `organizations.customer_account_id` n'existe pas. `subscriptions` et `entitlements` sont encore rattachés à l'organisation. Il n'existe donc pas encore de périmètre `account_admin` fiable côté serveur.

L'identité opérationnelle est encore stockée dans `organization_members.firebase_uid text`. Le code la compare à l'UUID Supabase Auth (`user.id` / JWT `sub`) : le nom de colonne est une dette historique, pas la preuve d'une dépendance Firebase active. Son remplacement nécessite une migration coordonnée des RPC, policies, triggers, Edge Functions et clients.

Le Founder est séparé via `private.system_owners` et `private.is_system_owner()`. La création actuelle `pos_create_organization(text)` est réservée au Founder et crée les rôles, permissions, abonnement et audit. Elle ne constitue pas le flux d'un administrateur de compte acheteur.

## Sécurité observée

Security Advisor :
- 8 tables avec RLS sans policies. Plusieurs sont internes et protégées par ACL ; elles doivent être vérifiées individuellement.
- 2 RPC storefront `SECURITY DEFINER` exécutables par anon ; leur accès public est intentionnel à examiner, pas à révoquer en bloc.
- 46 RPC `SECURITY DEFINER` exécutables par authenticated ; chaque fonction doit être vérifiée pour identité, rôle, tenant, search_path et ACL.
- Protection Auth contre les mots de passe compromis désactivée.

Aucun changement global de privilèges n'est justifié par ces seuls avertissements. Une révocation massive casserait potentiellement des flux métier.

## Décision opérationnelle

Le reset reste autorisé par le propriétaire produit, mais non exécuté. Il reste bloqué par l'absence des sources SQL historiques et d'une baseline reproduite sur une base isolée. Les noms des migrations ne permettent pas de reconstruire fidèlement leurs définitions. Un snapshot de schéma live seul ne prouve pas que les migrations post-baseline peuvent être rejouées dans le bon ordre.

Le connecteur disponible permet l'introspection SQL et la lecture/écriture de fichiers GitHub, mais ne fournit pas de dump PostgreSQL natif ni d'environnement jetable isolé pour vérifier un `pg_dump --schema-only` suivi d'un replay complet. Il serait incorrect de déclarer la baseline prête avec les seuls résultats partiels d'introspection.

## Suite nécessaire

1. Récupérer les dix sources SQL manquantes depuis l'environnement/auteur qui les a appliquées, ou obtenir un dump schéma officiel via Supabase CLI/pg_dump depuis un environnement opérateur autorisé.
2. Reconstituer une baseline et vérifier son replay complet dans un projet/database jetable, sans toucher au projet actif.
3. Ajouter le modèle compte acheteur, membership account_admin, licence/quota, liaison d'organisation et RPC transactionnelle de création.
4. Ajouter les helpers RLS/ACL et les tests négatifs A/B, quota, licence, créations concurrentes et Founder.
5. Adapter AuthGate et le sélecteur d'organisation au scope account_admin ; migrer l'identité Firebase-nommée vers une convention Supabase Auth après inventaire de tous les consommateurs.
6. Vérifier les advisors, CI et les parcours avant le reset autorisé. Préserver le provider Google OAuth et la configuration du projet ; reprovisionner Founder via une procédure serveur contrôlée.

## Interdictions maintenues

Jusqu'à validation de la baseline : pas de `db push`, `migration repair`, `db reset`, TRUNCATE/DELETE global, suppression d'utilisateurs Auth ou d'objets Storage. Aucun SQL manquant ne sera inventé, et aucun compte ne sera promu Founder sur la seule base de son e-mail ou de ses métadonnées client.

# POS — état d'exécution du modèle de comptes acheteurs

Date : 13 décembre 2026, audit connecté au projet Supabase `mevzxtxsctuxmogywwyw`.
Dépôt : `forslog/POS`, branche `main`.

> **Supersédé le 17/12/2026 :** la règle métier est désormais un compte acheteur avec une organisation unique et plusieurs boutiques. Voir `CLIENT_ACCOUNT_ORGANIZATION_MODEL.md` et `WORKLOG.md` pour l'état courant. Les mentions historiques de plusieurs organisations dans ce rapport décrivent l'ancienne conception et ne sont plus la règle métier.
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


## Implémentation additive du modèle compte acheteur (13/12/2026)

HEAD au moment de l'ajout : `7357dbe460be4825dbb7fa0e7d61a978461fdd89`.

Quatre migrations additives sont appliquées au projet Supabase et versionnées dans `supabase/migrations` :
- `20261213211033_customer_account_tenancy_and_account_admin.sql`
- `20261213211133_harden_customer_account_assignment_and_owner_boundary.sql`
- `20261213211246_founder_customer_account_provisioning_by_email.sql`
- `20261213211355_customer_account_admin_management_and_fk_indexes.sql`

Le modèle inclut les tables account/licence/memberships, quota verrouillé en transaction, RLS, provisioning Founder, création d'organisation par account_admin, affectation Founder des organisations historiques, et ajout d'administrateurs supplémentaires. AuthGate, AccountPanel, App et les types Supabase sont adaptés. Le sélecteur d'organisation conserve le choix localement et réinitialise les états opérationnels dépendants au changement d'organisation.

Tests rollback-only passés sur le projet réel : provisioning par Founder et e-mail confirmé, création d'organisation par account_admin, visibilité RLS, refus de création de compte par non-Founder, refus de promotion au rôle organisationnel owner, refus de réaffectation du tenant, respect du quota, ajout d'un second account_admin et création par ce second admin. Les tests sont transactionnels et ont été rollbackés ; comptes=0, organisations=0 dans les nouvelles tables au contrôle final.

CI du commit `363d87a` a révélé un typecheck rouge dû aux types Supabase non régénérés. Les types ont été régénérés directement depuis le schéma distant et commités. Le CI sur le HEAD plus récent doit être vérifié avant de déclarer le chantier vert.

La baseline historique reste incomplète (10 sources SQL distantes manquantes). Les données de test n'ont pas été supprimées ; Auth/Google OAuth et la configuration du projet restent préservés.


## Addendum — état actualisé après poursuite du chantier (13/12/2026)

Le présent addendum remplace les nombres et états antérieurs lorsqu'ils divergent du relevé ci-dessous.

- Historique Supabase : **115 migrations** ; dépôt : **106 fichiers SQL locaux**. Dix sources historiques restent non récupérées. Voir `docs/MIGRATION_RECONCILIATION.md` pour la liste exacte et les deux fichiers locaux non appariés.
- Le modèle compte acheteur est désormais appliqué en base et utilisé par AuthGate / AccountPanel : gestion Founder des comptes et licences, quota, compte suspendu/annulé, ajout d'account_admin, provisioning des admins sur les nouvelles organisations. Le test `customer_account_license_lifecycle.sql` a été exécuté avec succès en transaction rollback-only.
- Le champ d'expiration d'une licence est nullable en base. Le type TypeScript de `pos_manage_customer_account_license.p_expires_at` a été corrigé en `string | null` (commit `db7a69f`) pour permettre les licences sans expiration.
- Les RPC `pos_create_web_order` et `pos_receive_purchase_order` ont été renforcées : contrôle de boutique avant replay d'idempotence ; contrôle d'autorisation de réception avant verrouillage du bon ; devise de l'organisation ; variante et lignée Populate des lignes reçues. Voir migrations `20261213213356` et `20261213213740`.
- Quatre index FK supplémentaires sont appliqués et vérifiés : lignée de batch Populate et références produit/variante des lignes de réception.
- Contrôle SECURITY DEFINER : 59 fonctions dans `public`, aucune sans `search_path` fixé ; seules les deux fonctions de lecture storefront sont ouvertes à `anon`. 54 fonctions restent exécutables par `authenticated` et nécessitent un audit fonctionnel continu, sans révocation globale aveugle.
- Tests SQL rollback-only vérifiés pendant la reprise : isolation tenant, compte acheteur, licences, Owner, achat/réception, checkout, privacy storefront, démo checkout, Populate, stock count, suivi privé, keepalive. Le test multi-paniers est SKIP faute de fixtures actives ; il ne constitue pas une validation positive du scénario.
- CI : un run sur le commit `db7a69f` a validé typecheck, tests métier et builds Web root/Pages, puis a été annulé avant la fin des jobs natifs par un nouveau push documentaire. Le run du HEAD documentaire courant doit confirmer Android et Windows ; aucun APK/EXE ni release n'est déclaré.
- La baseline n'est toujours pas reproductible : dix sources historiques manquent et aucun replay complet sur base jetable n'a été réalisé. Le reset autorisé des données Auth/métier/Storage n'a pas été exécuté. La configuration Supabase et Google OAuth reste préservée.
- Blocage externe restant : la protection Auth contre les mots de passe compromis doit être activée dans les paramètres du projet ; elle n'est pas activable par les migrations SQL.


## Test multi-paniers — validation autonome (13/12/2026)

Le test `supabase/tests/cart_draft_multi_ticket.sql` ne dépend plus d'une session de caisse déjà ouverte. Il sélectionne des fixtures existantes, ouvre une session dans sa propre transaction via `pos_open_register_session`, crée deux brouillons, gare les deux, reprend le premier, puis vérifie l'isolation des versions, états, clients et quantités. Exécution réelle sur le projet Supabase : PASS ; rollback intégral de la session et des brouillons. Le test ne modifie aucune donnée persistante.


## Réconciliation finale des noms de migrations (13/12/2026)

- Relevé corrigé : 118 migrations distantes et 108 fichiers actifs dans `supabase/migrations`.
- Les dix sources historiques absentes sont listées dans `docs/MIGRATION_RECONCILIATION.md`.
- Les deux fichiers locaux non appariés ont été sortis de la file active et archivés sous `supabase/patches/archive/` ; ils sont conservés pour audit et ne doivent pas être appliqués.
- Les migrations locales actives correspondent maintenant toutes à une entrée de l'historique distant par nom/version. Cela ne reconstitue pas le SQL des dix migrations historiques manquantes et ne rend donc pas encore la baseline rejouable.


## Correction — correspondance exacte des versions (13/12/2026)

Le contrôle final est basé sur le couple exact version + nom, pas uniquement sur le nom de migration : 118 entrées distantes, 106 fichiers actifs locaux, 0 fichier local non apparié, 12 entrées distantes sans fichier local exact (11 noms distincts). Les 12 entrées manquantes sont les sept migrations fondatrices, deux migrations membership, les deux versions dupliquées d'affectation du premier administrateur et la migration multi-panier. Les 56 préfixes locaux décalés ont été réalignés atomiquement sur les versions attribuées par Supabase. La baseline reste bloquée par les 12 sources exactes manquantes ; aucun reset ou `db push` n'a été exécuté.

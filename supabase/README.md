# Supabase — source de vérité du schéma

## État distant vérifié le 13 décembre 2026 — audit actualisé

Projet : `mevzxtxsctuxmogywwyw` (région `eu-west-1`, `ACTIVE_HEALTHY`). Dernière extraction : 13/12/2026.

- 70 tables physiques dans `public` (867 colonnes)
- 201 policies RLS dans `public`; 19 policies Storage
- 80 fonctions dans `public/private`, 99 triggers non internes et 357 index publics
- 5 buckets Storage : `product-images` (public), `organization-assets`, `receipts`, `documents`, `imports-exports` (privés)
- 103 entrées dans l'historique distant des migrations
- 94 fichiers SQL présents dans `supabase/migrations`; 10 migrations distantes n'ont pas de source SQL locale
- 9 comptes Auth, 6 organisations et 7 memberships de test au moment de l'audit

Le rapport détaillé et les gates de reset sont dans `docs/SUPABASE_BASELINE_AUDIT_2026-12-13.md`. Les anciens relevés ci-dessous sont historiques et ne remplacent pas cet état.

## Mise à jour du modèle acheteur — 17 décembre 2026

Le modèle courant est désormais : un compte acheteur, une organisation unique, plusieurs boutiques, serveurs locaux et caisses. Les migrations additives `20261217210000` à `20261217280000` ont été appliquées au projet actif via le runner Supabase connecté ; les versions distantes sont enregistrées par le runner et peuvent différer des noms locaux. Ne pas rejouer ces migrations à l'aveugle. Les tests rollback-only `customer_account_tenancy.sql`, `customer_account_license_lifecycle.sql`, `organization_invitations.sql` et `system_owner_security.sql` ont passé. Au moment de cette vérification, aucun compte acheteur ni organisation liée à un compte acheteur n'était présent dans la base ; les tests ont été annulés.


### Écart migration local/distant

- Dernière migration additive appliquée : version distante `20261213110129`, nom `demo_product_import_mbb_homepage_anchor_urls`. Son fichier local est `20261213110000_demo_product_import_mbb_homepage_anchor_urls.sql` (suffixe identique, horodatage différent de 129 secondes, valeur attribuée par le runner MCP). Ne pas la rejouer ni tenter de réparer cet écart automatiquement.


La liste Supabase MCP contient des versions d'application et des noms de migration qui ne correspondent pas toujours au préfixe/nom des fichiers locaux. Plusieurs migrations de base/historiques ne possèdent pas de source SQL locale ; certains noms historiques ont été appliqués sous un libellé différent. Les migrations e-commerce et durcissement les plus récentes sont suivies dans le dépôt, mais la baseline globale n'est pas encore reproductible par Supabase CLI.

**Ne pas exécuter `supabase db push`, `migration repair`, `db reset` ou une réinitialisation distante avant d'avoir produit une table de correspondance version distante ↔ fichier local et récupéré les sources historiques manquantes.** Les opérations DDL effectuées par MCP sont déjà présentes sur le projet actif ; ne pas les réappliquer aveuglément.

Le schéma a 4 tables sans `organization_id` : `organizations` (racine tenant), `permissions` et `schema_versions` (globales), `keepalive_pings` (heartbeat). Cinq tables RLS n'ont aucune policy et sont réservées à l'infrastructure/RPC : `cloud_outbox`, `mutation_receipts`, `sync_cursors`, `schema_versions`, `pos_cart_drafts`.

Le détail de l'audit RLS/grants est dans `docs/SECURITY_TENANT_MATRIX.md`. Le risque `keepalive_pings` (policy ALL anon/authenticated) reste ouvert tant que son caller externe n'est pas identifié.

L'ancien `supabase/migrations/0001_initial_schema.sql` décrivait un schéma Firebase historique incompatible ; il a été déplacé vers `supabase/legacy/` et ne doit jamais être appliqué au projet actif.

## Récupérer la baseline officielle

Utiliser Supabase CLI avec accès autorisé au projet :

```bash
supabase --version
supabase link --project-ref mevzxtxsctuxmogywwyw
supabase migration list
supabase db pull
```

Vérifier le diff et l'historique générés avant de committer les fichiers récupérés. Ne pas lancer `db push`, ne pas réinitialiser le projet et ne pas appliquer de schéma historique sur la base distante.

La CLI Supabase v3 est locale par défaut et peut demander confirmation pour les changements hébergés. Toute modification distante doit rester explicite et être précédée d'un audit.

## Contrat TypeScript

`src/lib/database.types.ts` est généré depuis le schéma réel avec Supabase MCP. Après chaque migration :

1. Régénérer les types depuis le projet.
2. Remplacer le fichier dans le dépôt.
3. Exécuter `npm run lint` et les tests.
4. Vérifier les policies RLS, les grants et les Storage policies ; les types seuls ne prouvent pas la sécurité.

## Identité

La table distante `organization_members` utilise encore `firebase_uid text`. Pour Supabase Auth, elle stocke l'UUID Supabase sous forme de texte, correspondant au claim JWT `sub`. Le Founder provisionne le compte acheteur et son `account_owner`. L'Owner crée l'organisation unique via `pos_create_account_organization(p_account_id, p_organization_name)`, qui vérifie le rôle, la licence, crée le membership `owner` et reste idempotente. L'Edge Function `bootstrap-organization` v2 vérifie le JWT, résout le membership `account_owner` et appelle cette même RPC avec le JWT utilisateur ; elle n'utilise pas `service_role`.

Ne pas introduire une colonne `supabase_user_id` ni réactiver l'ancien RPC self-service `bootstrap_organization` sans audit de compatibilité avec les policies et les rôles déjà déployés.

## Jeu de données d'exemple (optionnel)

Les enregistrements d'exemple ne sont plus importés dans le bundle React. Le module historique `src/domain/seed.ts` a été supprimé ; les seuls objets fictifs conservés sont dans `tests/fixtures/domain.ts`, importé exclusivement par les tests.

Un jeu d'exemple optionnel peut être créé dans PostgreSQL pour l'organisation active :
- Migration : `supabase/migrations/20261212092716_seed_demo_catalog.sql` (appliquée sur le projet connecté).
- RPC : `public.seed_demo_catalog(text, uuid)`, exécutable uniquement par `service_role`.
- Edge Function : `seed-demo-data`, déployée avec `verify_jwt=true`.
- Autorisation : le token est vérifié par Supabase Auth et le membership doit être Owner/Admin actif.
- Données créées : magasin, dépôt, caisse, trois catégories, trois produits avec SKU `DEMO-*`, 30 unités de stock initial (10 par référence) et une zone de livraison.
- Aucune vente, commande, client, paiement ou encaissement fictif n'est créé.

Le bouton de l'AuthGate est explicite et facultatif. Le seed est idempotent : une deuxième demande sur la même organisation retourne un conflit au lieu de dupliquer les lignes. Les données d'exemple sont déjà présentes dans l'organisation active vérifiée : un magasin, un dépôt, une caisse, trois produits, trois mouvements de stock initial et une zone. Le bouton de seed reconnaît maintenant cet état au lieu de traiter le conflit d'idempotence comme un échec.

Les données de démonstration sont stockées dans Supabase et soumises aux politiques RLS de l'organisation ; elles ne sont pas chargées depuis un tableau statique du frontend.

## Transactions POS et commerce ajoutées le 12 décembre 2026

### POS et stock

Les RPC suivantes sont déployées et leurs sources sont suivies dans `supabase/migrations` :

- `pos_open_register_session` / `pos_close_register_session` : ouverture et clôture de caisse atomiques.
- `pos_finalize_sale` : vente serveur autoritaire, prix/taxes relus depuis PostgreSQL, contrôle stock sous verrou, paiements, mouvement ledger, audit, outbox et reçu d'idempotence.
- `pos_create_product` / `pos_update_product` : création/modification articles côté serveur, contrôle rôle, idempotence et verrouillage optimiste.
- `pos_adjust_stock` : réception/ajustement atomiques, contrôle solde négatif, ledger et audit.
- Workflow inventaire physique : snapshot, comptage, verrouillage des mouvements et finalisation transactionnelle.
- TVA hiérarchique : override article > catégorie > organisation, snapshot au niveau vente et allocation après remise.

### Storefront et commandes web

- `pos_list_public_storefronts` / `pos_get_public_storefront` : catalogue public par slug et zones de livraison ; les tables magasins/zones/clients ne sont plus lisibles directement par anon.
- `pos_create_web_order` : checkout COD authentifié, prix/TVA/frais recalculés côté serveur, vérification et décrément stock dans la même transaction, snapshots, audit et idempotence.
- `pos_cancel_my_web_order` : annulation client avant prise en charge avec restitution ledger/balance idempotente.
- `pos_list_my_web_orders` : historique privé filtré par l'UID authentifié.
- `pos_transition_web_order`, `pos_assign_web_order_courier`, `pos_transition_web_delivery` : traitement staff et progression du livreur.
- `web_order_tracking_events` : timeline persistée par trigger et publiée Realtime ; RLS livreur limitée aux commandes explicitement affectées.

Le frontend utilise un storefront public par défaut, un compte client séparé et un espace professionnel dédié. L'auth client fonctionne par lien e-mail ou Google OAuth. Le paiement disponible dans ce parcours est COD ; la collecte COD et son rapprochement ne sont pas encore persistés transactionnellement. Le suivi est interne au POS : aucune intégration DHL/UPS n'est revendiquée.

Les écritures directes anon/authenticated sur `web_orders` et `web_order_lines` sont révoquées ; authenticated conserve SELECT sous RLS. Toutes les mutations passent par les RPC ci-dessus.

### Limites restantes

- Recette réelle OAuth/Magic Link, checkout, annulation et suivi avec comptes distincts.
- Encaissement COD, rapprochement livreur, retours/remboursements post-dispatch.
- Intégration transporteur externe après obtention d'un contrat/API et secrets réels.
- Baseline de migrations locale/distance à réconcilier avant usage de Supabase CLI en écriture.



## Audit de cohérence — 13 décembre 2026

Le contrôle direct du catalogue PostgreSQL confirme : 68 tables physiques dans `public`, RLS activé sur les 68, 204 policies, 44 fonctions `SECURITY DEFINER` dans `public` et 72 lignes dans l'historique de migrations. Cinq tables RLS n'ont aucune policy : `cloud_outbox`, `mutation_receipts`, `pos_cart_drafts`, `schema_versions`, `sync_cursors`. Leur exposition est réservée aux RPC et rôles d'infrastructure ; vérifier les GRANTs directs séparément avant toute modification.


### État actuel des vitrines publiques

Le contrôle SQL du 13/12/2026 constate `public_storefront_enabled=true` pour Plomberie et POS. `pos_list_public_storefronts()` renvoie les deux vitrines, mais `pos_get_public_storefront()` renvoie `products=[]` pour chacune : zéro produit réel public. Les 28 fiches `DEMO-SCRAPE-*` restent inactives et exclues du storefront. Aucun flag de publication n'a été modifié pendant la reprise ; ne pas désactiver ou activer ces vitrines sans décision explicite.

### Réconciliation migrations — statut bloquant

- Dépôt : 62 fichiers dans `supabase/migrations`.
- Base distante : 72 entrées dans `supabase_migrations.schema_migrations`.
- Neuf noms distants n'ont aucune source locale identifiable, et un nom distant de membership a un candidat local de renommage non prouvé. Vingt entrées distantes incluent le timestamp local complet dans leur champ `name` alors que leur `version` diffère du préfixe local. Un nom distant est enregistré deux fois sous deux versions. Voir `docs/MIGRATION_RECONCILIATION.md` pour la table complète.
- Cinq préfixes de versions sont dupliqués dans les fichiers locaux : `20261212193000`, `20261212194500`, `20261212195000`, `20261212195500`, `20261212200000`.
- Plusieurs migrations locales sont enregistrées à distance sous une version différente du préfixe de leur fichier. Le nom seul ne suffit pas à prouver une correspondance ; comparer les effets SQL, objets et contraintes.

Le fichier `supabase/legacy/0001_initial_schema.sql` est un ancien schéma Firebase incompatible et **ne constitue pas** la baseline du projet actuel. Il ne faut pas le réappliquer. La récupération fiable de la baseline nécessite Supabase CLI connecté au projet et un `supabase db pull` contrôlé, ou un dump complet du schéma depuis un accès PostgreSQL autorisé. Tant que cette opération n'est pas faite, ne pas lancer `db push`, `migration repair`, `db reset` ni aucune nouvelle migration DDL distante.

### Types TypeScript

Le 13 décembre, `src/lib/database.types.ts` a été régénéré depuis le schéma réel Supabase via MCP et commité. Le contrôle de structure confirme 68 tables et 45 fonctions typées, sans différence de noms entre les types régénérés et le contrat précédent. Le fichier régénéré est plus long car il reflète les définitions courantes des colonnes, vues, relations et fonctions.

### Security Advisor

Les avertissements observés restent : deux RPC publiques `SECURITY DEFINER` destinées au catalogue public (`pos_get_public_storefront`, `pos_list_public_storefronts`), 40 RPC `SECURITY DEFINER` exécutables par `authenticated` et la protection contre les mots de passe compromis désactivée. Les 40 RPC métier ne doivent pas être révoquées en bloc : leurs contrôles d'identité, de rôle, de tenant et de magasin doivent être audités individuellement. Les 8 alertes initplan concernent des policies spécifiques et nécessitent une correction ciblée si leurs expressions ne sont pas déjà optimisées.


Détail exhaustif du rapprochement : `docs/MIGRATION_RECONCILIATION.md`.

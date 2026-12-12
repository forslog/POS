# Matrice de sécurité multi-organisation — 12/12/2026

## Périmètre et méthode

Audit en lecture du schéma Supabase du projet POS, des tables `public`, des politiques RLS, des grants, des fonctions SECURITY DEFINER et des RPC de storefront/commandes. Les tests de mutations sont exécutés dans des transactions SQL terminées par `ROLLBACK`. Aucun compte, commande, mouvement de stock ou donnée métier de test n'est conservé.

## Résultat global

| Contrôle | Résultat observé |
|---|---:|
| Tables physiques dans `public` | 68 |
| Tables sans RLS | 0 |
| Politiques RLS dans `public` | 205 |
| Tables RLS sans aucune policy | 5 |
| Tables sans colonne `organization_id` | 4 |
| SECURITY DEFINER sans configuration `search_path` | 0 |
| CREATE sur les schémas `public` / `private` pour anon/authenticated | Refusé |

Les quatre tables sans `organization_id` sont des racines ou objets système : `organizations`, `permissions`, `schema_versions`, `keepalive_pings`. `organizations` est la racine tenant ; `permissions` et `schema_versions` sont globales ; `keepalive_pings` est un heartbeat système.

Les cinq tables RLS sans policy sont `cloud_outbox`, `mutation_receipts`, `sync_cursors`, `schema_versions`, `pos_cart_drafts`. Elles sont destinées à l'infrastructure/RPC. Aucun accès direct anon/authenticated n'est conservé sur ces tables après durcissement de `pos_cart_drafts`.

## Contrôles appliqués pendant cet audit

### Commandes web

- `web_orders`, `web_order_lines` et `web_order_tracking_events` : accès direct anon supprimé.
- Authenticated conserve uniquement SELECT ; INSERT/UPDATE/DELETE directs sont révoqués. Les mutations passent par les RPC SECURITY DEFINER qui valident l'identité, le tenant, le magasin, le rôle, l'état métier et l'idempotence.
- Les événements de suivi sont en lecture staff Owner/Admin/Manager ou courier explicitement affecté à la commande.
- Les lignes de commande sont en lecture Owner/Admin/Manager ou courier affecté.
- Le courier n'a plus de droit UPDATE direct sur `web_orders`; ses transitions passent par `pos_transition_web_delivery`.

### Données publiques storefront

- Accès direct anon supprimé sur `stores`, `delivery_zones`, `customers` et `customer_addresses`.
- Les visiteurs utilisent uniquement `pos_list_public_storefronts` et `pos_get_public_storefront`.
- Les RPC exposent uniquement magasins actifs (id/nom), produits explicitement publics et actifs (id/SKU/nom/description/catégorie/unité/prix/TVA/image publique) et zones actives (nom/régions/frais/pays).
- Téléphone/e-mail internes du magasin et code-barres ne sont pas exposés dans le payload public.
- Les RPC publiques sont SECURITY DEFINER, `search_path = ''`, et limitées aux organisations/magasins actifs et produits `is_public = true`.

### Fonctions SECURITY DEFINER

Aucune fonction SECURITY DEFINER publique ne présente une absence de configuration `search_path`. Certaines fonctions historiques utilisent `search_path = public, private, pg_temp`. Les privilèges CREATE sur `public` et `private` sont refusés à anon/authenticated et `pg_temp` est positionné en dernier ; ces fonctions restent à convertir progressivement vers des noms qualifiés et `search_path = ''` lorsqu'un audit de leur corps aura confirmé l'absence de dépendances implicites.

## Risque ouvert — heartbeat

`keepalive_pings` possède une policy `ALL` pour `anon, authenticated` avec `USING true` et `WITH CHECK true`. La table ne contient que `id`, `label`, `note`, `created_at`, `updated_at`, et trois pings horodatés ont été observés le 12/12/2026.

Cette policy permet à tout visiteur d'insérer, lire, modifier et supprimer les lignes. Elle n'a pas été restreinte dans cette passe car le caller externe du heartbeat n'est pas encore identifié ; une modification prématurée pourrait interrompre le mécanisme de maintien en activité. Action requise : retrouver le job/caller, le remplacer par une RPC minimale (upsert d'un seul heartbeat) ou un endpoint protégé, puis supprimer la policy ALL.

## Validation ciblée

- `has_table_privilege` confirme : anon ne peut plus lire stores/zones/customers ; authenticated peut lire les commandes selon RLS, mais ne peut plus insérer/modifier directement commandes ou lignes.
- Les RPC checkout/annulation/transitions/affectation/livraison restent exécutables par authenticated et refusées à anon.
- Test après durcissement : appel checkout authenticated via RPC toujours fonctionnel ; l'écriture directe reste interdite.
- Test courier : sur deux commandes d'un même tenant, un courier sans store scope voit uniquement la commande explicitement affectée, sa ligne et son événement (1/1/1).

## Test inter-tenant A/B

Deux UUID Owner existants et distincts ont été utilisés comme `request.jwt.claim.sub` dans des transactions SQL terminées par ROLLBACK :

- Owner A : voit 1 magasin et 3 mouvements dans son organisation ; voit 0 magasin, 0 mouvement et 0 membre dans l'organisation B.
- Owner B : voit 1 magasin et 4 mouvements dans son organisation ; voit 0 magasin, 0 mouvement et 0 membre dans l'organisation A.
- Avec une commande/lignes/événement synthétiques insérés puis rollbackés dans l'organisation B : Owner A voit 0 commande, 0 ligne et 0 événement ; Owner B voit 1 de chacun.

Ce test confirme les policies RLS sur les magasins, ledger, memberships, commandes, lignes et événements pour deux tenants distincts. Il utilise les UUID d'Owner réels mais un claim JWT simulé en transaction ; il ne remplace pas la recette navigateur avec deux sessions authentifiées réelles.

## Limites de l'audit

L'isolation tenant complète doit encore être testée en navigateur avec deux comptes réels non-Owner appartenant chacun à une organisation différente. Les tests SQL simulés ont été rollbackés et ne remplacent pas cette recette.


## État de la baseline migrations

La commande Supabase MCP `list_migrations` retourne 55 entrées ; le dépôt contient 45 fichiers SQL sous `supabase/migrations`. L'écart de 10 versions reste à réconcilier précisément. Les noms et versions distants ne sont pas toujours identiques aux préfixes/identifiants des fichiers locaux. Sept migrations initiales et plusieurs migrations historiques n'ont pas de source SQL locale ou ont été appliquées sous un libellé différent.

Les nouvelles migrations storefront/checkout/tracking/courier et le durcissement des grants apparaissent dans la liste distante. Le dépôt n'est toutefois pas encore une baseline entièrement reproductible. Ne pas lancer `supabase db push`, `migration repair` ou `db reset` avant de construire une correspondance exhaustive et de récupérer les sources manquantes. Aucun changement manuel de `supabase_migrations.schema_migrations` n'a été effectué.


## 2026-12-13 — Durcissement direct de public.organizations et test A/B

- Migration distante `20261212231042_harden_organization_public_access` appliquée via le canal Supabase connecté.
- La policy anon `organizations_public_catalog` a été supprimée ; privilèges directs `PUBLIC` et `anon` révoqués sur `public.organizations`.
- Vérification post-migration : 68/68 tables public ont RLS ; 204 policies public restantes ; anon SELECT sur organizations = false ; authenticated SELECT = true ; RPC `pos_list_public_storefronts` et `pos_get_public_storefront` toujours exécutables par anon.
- `supabase/tests/tenant_isolation.sql` exécuté sur la base distante sans exception, transaction rollback : lecture directe anon refusée ; RPC storefront conservées ; deux comptes Auth confirmés rattachés à deux organisations distinctes ; visibilité positive de leurs propres organisations, magasins, memberships et produits ; aucune ligne de l'autre organisation dans les 14 tables testées lorsque la colonne organization_id est présente.
- Limite : comptes utilisés = deux Owners existants ; claims JWT simulés dans la transaction SQL. La recette avec deux sessions navigateur réelles et comptes non-Owner reste requise.
- La migration locale est nommée avec la version distante exacte `20261212231042`. L'écart historique entre baseline locale et distante reste ouvert ; aucun db push, repair ou reset n'a été exécuté.

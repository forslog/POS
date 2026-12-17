# Matrice de sécurité multi-tenant — audit historique 14/12/2026

> **Mise à jour métier du 17/12/2026 :** chaque compte acheteur possède désormais une organisation unique avec plusieurs boutiques. Les tests A/B ci-dessous restent pertinents comme tests de deux acheteurs distincts, chacun avec sa propre organisation ; les nombres et snapshots sont des observations historiques du 14/12/2026, pas l'état courant.

> Source active de suivi : [docs/WORKLOG.md](WORKLOG.md), section P0.
> Projet contrôlé par le connecteur Supabase POS. Aucun reset, aucun repair de migration et aucune suppression de données métier.

## Résumé de sécurité vérifié

| Contrôle | Résultat |
|---|---:|
| Tables physiques dans public | 75 |
| Tables publiques avec RLS | 75/75 |
| Policies RLS publiques | 205 |
| Tables publiques RLS sans policy | 7 |
| Tables physiques dans private | 4 |
| Tables privées avec RLS | 3/4 |
| Fonctions SECURITY DEFINER publiques | 76 |
| SECURITY DEFINER sans search_path | 0 |
| Fonctions SECURITY DEFINER exécutables par anon | 2 (storefront uniquement) |
| Fonctions SECURITY DEFINER exécutables par authenticated | 71 |
| Tables public avec privilèges directs anon | 1 (INSERT heartbeat uniquement) |
| Tables public avec DML/droits dangereux authenticated | 0 |
| Policies publiques permissives true restantes | 1 (SELECT permissions authenticated) |

Les 7 tables publiques RLS sans policy sont `cloud_outbox`, `demo_population_batches`, `mutation_receipts`, `organization_invitations`, `pos_cart_drafts`, `schema_versions` et `sync_cursors`. Elles n'ont aucun grant direct anon/authenticated. Deux tables privées supplémentaires sans policy sont `private.demo_population_ledger_refs` et `private.system_owners`, protégées par l'absence de grants directs. Une quatrième table privée, `private.web_order_delivery_secrets`, a RLS désactivé : voir l'alerte dédiée ci-dessous.

## Correctifs appliqués sur la base distante

### 1. Storefront public
Le RPC `pos_get_public_storefront(text)` n'expose plus les quantités exactes par magasin, les commandes en cours, les volumes achetés, les règles internes de stock ou les coûts. Il retourne `is_available` et `availability_by_store` en booléens. Le frontend affiche uniquement En stock / Indisponible. Le contrôle de quantité reste côté RPC checkout/finalisation.

### 2. Heartbeat
`keepalive_pings` est limité à un INSERT anon avec identifiant positif, format ISO, timestamp récent et policy restrictive. Aucun SELECT/UPDATE/DELETE/TRUNCATE n'est possible pour anon. Le trigger de rétention est SECURITY DEFINER, `search_path = ''`, et non exécutable directement par les rôles API. Le rôle authenticated n'a pas de droit d'écriture heartbeat.

### 3. Privilèges de tables et fonctions
- Tous les grants directs anon sur les tables public ont été révoqués ; seul INSERT keepalive est réaccordé.
- authenticated conserve SELECT soumis à RLS, mais aucun DML, TRUNCATE, TRIGGER, REFERENCES ou MAINTAIN direct sur les tables public.
- Les mutations passent par les RPC transactionnelles et leurs contrôles de tenant/rôle.
- Les seules fonctions publiques exécutables par anon sont `pos_get_public_storefront(text)` et `pos_list_public_storefronts()`.
- Les default privileges du rôle applicatif postgres dans public ne donnent plus de tables à anon, ni de DML à authenticated, ni EXECUTE sur les nouvelles fonctions à anon/authenticated.
- Les 10 fonctions SECURITY DEFINER sensibles qui utilisaient un search_path non vide ont été passées à `search_path = ''`. Les 48 fonctions SECURITY DEFINER publiques ont toutes un search_path explicite.
- Les policies anon de lecture directe brands/categories/product_prices/products ont été supprimées ; le storefront passe uniquement par les RPC publiques.

### 4. Checkout démo
Le RPC standard `pos_create_web_order(jsonb)` refusait désormais toute commande contenant un produit Populate sans le contexte transactionnel créé par `pos_create_demo_web_order(jsonb)`. Le contexte doit correspondre au magasin, à l'organisation, à un lot actif et à `demo_checkout_enabled=true`. Un panier réel ne peut pas être mélangé à ce contexte. Le test a exercé le refus de l'appel direct puis le chemin wrapper valide avec activation temporaire du flag dans une transaction rollbackée ; le flag est resté `false` après le test.

Le rôle connecté postgres ne peut pas modifier les default privileges du rôle plateforme `supabase_admin`. Les migrations applicatives doivent rester exécutées par postgres ; ne pas créer de tables applicatives sous supabase_admin.

## Migrations distantes et fichiers locaux correspondants

- `20261213170721_public_storefront_inventory_privacy.sql`
- `20261213170809_critical_security_boundary_hardening.sql`
- `20261213170828_keepalive_policy_timestamp_compat.sql`
- `20261213171051_public_api_table_privilege_hardening.sql`
- `20261213171224_authenticated_rpc_only_table_writes.sql`
- `20261213171338_remove_dead_public_catalog_policies.sql`
- `20261213172216_web_order_demo_checkout_enforcement.sql`
- `20261213190000_correct_system_owner_email.sql` (intermédiaire historique, supersédé)
- `20261213193000_system_owner_registry.sql` (source effective)

Les sept versions ont été confirmées dans `list_migrations`. Les fichiers correspondants sont versionnés sous `supabase/migrations`.

## Tests exécutés contre la base distante

Tous les scripts ci-dessous ont été récupérés depuis `main` puis exécutés contre le projet Supabase connecté :

- `supabase/tests/public_storefront_privacy.sql` — PASS
- `supabase/tests/demo_checkout_rpc_boundary.sql` — PASS (direct RPC refusé, wrapper valide en rollback, flag restauré à false)
- `supabase/tests/populate_demo_checkout.sql` — PASS
- `supabase/tests/keepalive_insert_only.sql` — PASS, y compris un INSERT anon transactionnel terminé par ROLLBACK
- `supabase/tests/security_surface_regression.sql` — PASS
- `supabase/tests/system_owner_security.sql` — PASS négatif et positif : le registre contient maintenant un Owner Auth confirmé ; le test prouve l'accès système indépendant des memberships d'organisation. Cela ne prouve pas que le compte enregistré est le fondateur attendu.
- `supabase/tests/tenant_isolation.sql` — PASS, claims JWT simulés dans transactions rollbackées
- `supabase/tests/security_definer_internal_acl.sql` — PASS
- `supabase/tests/stock_ledger_privileges.sql` — PASS

Les tests ne conservent aucune ligne de test.


## Revalidation sessions et permissions — 14/12/2026

- Snapshot agrégé : 9 utilisateurs Auth confirmés, 6 organisations, 7 memberships, 1 entrée Owner confirmée, 2 sessions non expirées, 6 demandes de membership en attente.
- Parmi les 2 sessions actives : 1 possède un membership organisationnel actif ; 1 n'a aucune autorisation (ni membership actif, ni account membership, ni Owner) et possède une demande d'accès en attente. Le portail `AuthGate` la traite comme `no_membership`. Aucune session active du compte Owner enregistré n'a été observée au moment du snapshot.
- Le compte fondateur attendu `forslog@gmail.com` est absent de `auth.users` et du registre privé. L'unique Owner enregistré est un autre compte confirmé ; aucune modification de registre ou promotion n'a été faite.
- Tests SQL rollback-only exécutés sans exception : `system_owner_security.sql` (voie positive désormais exercée), `tenant_isolation.sql`, `security_surface_regression.sql`, `security_definer_internal_acl.sql`, `organization_member_management.sql`.
- Les RPC de liste et décision des demandes sont tenant-scoped côté serveur ; les décisions vérifient l'autorisation avant `FOR UPDATE`, revérifient le tenant après verrouillage et journalisent l'action. Les notifications sont filtrées par destinataire ou rôle admin dans l'organisation.
- Limites : aucune session OAuth réelle n'a été ouverte/contrôlée dans un navigateur pendant cet audit ; les lignes `auth.sessions` attestent l'existence de sessions, pas le succès du parcours UI. La recette avec deux navigateurs/comptes non-Owner reste à faire. Les tests Storage/Realtime navigateur restent ouverts.

## Policies sans helper de rôle : justification

Après suppression des quatre policies anon de catalogue, les deux policies publiques sans helper tenant sont :
- `keepalive_anon_insert` : anon uniquement, INSERT contrôlé par expression et fraîcheur de timestamp.
- `permissions_read_authenticated` : SELECT authentifié du référentiel global de permissions.

Les autres policies publiques font appel aux helpers de rôle, de magasin ou d'entrepôt, ou à des conditions explicites d'identité/commande publique. Cette classification est une vérification de surface, pas une revue sémantique exhaustive de chaque expression.

## Audit Storage et Realtime — état SQL

- Buckets : `documents`, `imports-exports`, `organization-assets` et `receipts` sont privés ; seul `product-images` est public et limité aux images JPEG/PNG/WebP/AVIF.
- Les policies `storage.objects` sont `authenticated` uniquement. Elles imposent un premier segment de chemin UUID d'organisation et `private.has_org_role` ; les droits de suppression sont limités Owner/Admin ou aux rôles prévus par bucket. Aucune policy Storage anon n'a été trouvée.
- La publication `supabase_realtime` contient 11 tables du schéma public. Toutes ont RLS activé, anon n'a pas SELECT et authenticated ne reçoit que les lignes autorisées par les policies de chaque table.
- Aucune policy `realtime.messages` n'est définie. Les Broadcast privés ne doivent pas être utilisés tant que leurs ACL ne sont pas conçues.
- Reste : tester en navigateur les uploads/downloads, les URLs signées, le contenu réellement stocké dans le bucket public et l'absence de fuite d'événements entre deux organisations.

## État de la baseline migrations (chantier séparé)

L'inventaire local/distant reste divergent : 87 fichiers SQL locaux, 97 versions distantes, 81 timestamps locaux uniques et 6 timestamps dupliqués dans les fichiers locaux. Dix migrations historiques distantes n'ont plus de source locale, et un nom local ne correspond pas exactement à un nom distant. Plusieurs noms distants embarquent un ancien timestamp dans leur champ name. Les sept nouvelles migrations de sécurité sont, elles, présentes localement et enregistrées à distance.

**Ne pas exécuter `supabase db push`, `migration repair` ou un reset** avant réconciliation contrôlée des contenus et de l'historique. La sécurité de la base en place a été durcie par les migrations ciblées, mais la reproductibilité complète d'une installation vierge n'est pas prouvée.

## Blocages et limites P0

1. Aucun e-mail ni UUID n'est codé en dur. `private.system_owners` contient 1 compte confirmé, mais l'identité attendue `forslog@gmail.com` n'existe pas dans `auth.users` et n'est pas inscrite au registre. Ne pas substituer le compte actuellement enregistré ; le rattachement du fondateur exact reste externe. Migration effective : `20261213193000_system_owner_registry.sql`.
2. L'advisor Supabase signale `auth_leaked_password_protection`. Le connecteur disponible ne permet pas de modifier ce réglage Auth. L'activer dans Dashboard > Authentication > Settings > Password Security.
3. Le test inter-tenant existant utilise des claims simulés ; il faut une recette navigateur avec deux sessions réelles non-Owner.
4. Les 43 RPC SECURITY DEFINER exécutables par authenticated ont un garde-fou d'identité/rôle détectable statiquement, mais la revue sémantique fonction par fonction reste à achever.
5. Le schéma Storage/Realtime est audité ; les tests navigateur des fichiers et des subscriptions restent ouverts. Les default privileges du rôle plateforme supabase_admin ne sont pas modifiables par le rôle postgres connecté.

**Conclusion :** la surface de privilèges publics est durcie et les tests SQL négatifs et positifs ciblés passent. Le chantier P0 n'est pas DONE : le compte fondateur attendu est absent de Auth et du registre Owner ; la configuration Auth, les validations navigateur Storage/Realtime et la revue sémantique restante demeurent ouvertes.

---

## Archive — état historique du 12/12/2026

Les chiffres et conclusions ci-dessous sont conservés pour traçabilité ; ils ont été supersédés par l'audit courant ci-dessus.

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


## System Owner global — registre privé

L'identité System Owner n'est pas déterminée par une adresse e-mail codée en dur. La table `private.system_owners` contient les UUID Auth sélectionnés manuellement par un opérateur Supabase. `private.is_system_owner()` compare uniquement `auth.uid()` au registre, et vérifie que l'utilisateur Auth est confirmé et non supprimé. Aucun accès direct au registre n'est accordé aux rôles applicatifs. Les métadonnées JWT modifiables par l'utilisateur ne sont jamais une source d'autorisation. Migration : `20261213193000_system_owner_registry`.


## Snapshot live et alerte RLS privée — 14/12/2026

Le projet connecté est ACTIVE_HEALTHY (PostgreSQL 17.12). L'introspection SQL confirme 75/75 tables publiques avec RLS et 3/4 tables privées avec RLS. La table restante est private.web_order_delivery_secrets.

L'advisory Supabase la classe critical car RLS est désactivé. La vérification effective des permissions a cependant établi :
- anon n'a pas USAGE sur le schéma private ;
- authenticated possède USAGE sur private mais aucun privilège SELECT/INSERT/UPDATE/DELETE sur private.web_order_delivery_secrets ;
- aucun grant de table n'est présent pour anon/authenticated ;
- aucune policy RLS n'est définie sur cette table.

Le risque d'accès direct via les rôles API n'est donc pas démontré par les privilèges observés. L'état RLS reste néanmoins une défense en profondeur manquante. Ne pas appliquer automatiquement ALTER TABLE private.web_order_delivery_secrets ENABLE ROW LEVEL SECURITY sans examiner les fonctions SECURITY DEFINER qui lisent/écrivent cette table et décider des politiques nécessaires.

Autres contrôles live : 76 fonctions SECURITY DEFINER publiques, 0 sans search_path, 2 exécutables par anon (les RPC storefront prévues publiques), 71 exécutables par authenticated, 8 alertes de performance auth_rls_initplan, 3 clés étrangères sans index couvrant et 76 index signalés inutilisés. Ne pas révoquer globalement les RPC authenticated ni supprimer les index sans revue sémantique et mesure de charge.

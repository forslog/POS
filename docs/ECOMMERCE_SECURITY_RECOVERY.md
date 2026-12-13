# POS — Audit sécurité e-commerce, migrations et nettoyage démo

Date : 13 décembre 2026, audit du HEAD `d1f8e6cfc15db08492694ff0eebba2507cb8cc44` sur `main`.
Projet Supabase : `mevzxtxsctuxmogywwyw`.

## Décision immédiate

Aucune migration DDL n'a été appliquée pendant cet audit. La baseline est incohérente entre le dépôt et l'historique distant ; toute correction SQL doit rester préparée, mais non appliquée, jusqu'à obtention d'une installation reproductible.

## 1. Contrôle du storefront au checkout

### Contrôle serveur déjà effectif

La fonction `public.pos_create_web_order(jsonb)` ne vérifie pas explicitement `organizations.public_storefront_enabled` au début de son exécution. Toutefois, la base possède le trigger `private.guard_public_web_order()` sur `web_orders`. Pour chaque insertion dont la clé commence par `web:`, ce trigger exige :
- organisation active et non supprimée ;
- `public_storefront_enabled = true` ;
- magasin actif ;
- contexte démo valide si la commande est démo.

Une commande nouvelle ne peut donc pas être enregistrée par simple appel RPC lorsque la boutique est désactivée : le trigger la rejette dans la même transaction. Le contrôle n'est pas seulement frontend.

### Durcissement recommandé

Ajouter un contrôle explicite immédiatement après le chargement de l'organisation et avant le traitement de l'idempotence, la lecture de la mutation receipt et la mise à jour/création du client. Cela rend le contrat de la RPC explicite et empêche également le replay d'une ancienne réponse avec token de tracking lorsque la boutique est désactivée. Le trigger doit rester comme défense en profondeur.

Cas de test obligatoires :
- storefront actif + produit réel : accepté ;
- storefront désactivé + produit réel : rejeté avant toute écriture ;
- storefront désactivé + clé idempotente déjà connue : rejeté ;
- magasin désactivé : rejeté ;
- storefront actif + produit Populate via RPC standard : rejeté ;
- tentative de panier mixte ou multi-lots : rejetée.

## 2. Mode de recette e-commerce Populate

Un mode de recette existe déjà dans le schéma et ne doit pas être remplacé par un deuxième mécanisme :
- `organizations.demo_checkout_enabled`, désactivé par défaut ;
- `public.pos_set_demo_checkout_enabled(uuid,boolean)`, Owner/Admin uniquement ;
- `public.pos_create_demo_web_order(jsonb)`, wrapper de checkout dédié ;
- contrôle du lot actif, du magasin, de l'appartenance de chaque produit au lot et de l'état du storefront ;
- UID client synthétique déterministe afin de ne pas modifier la fiche CRM du véritable utilisateur ;
- clé d'idempotence préfixée `demo:` et contexte transactionnel temporaire ;
- le checkout standard refuse les produits démo hors de ce contexte.

La recette utilise les mêmes règles de calcul, disponibilité, stock, commande et tracking, mais les commandes, clients, mouvements et projections doivent conserver leur lineage démo. Il s'agit d'un checkout fonctionnel de recette, pas d'une transaction commerciale réelle. Aucun paiement réel ne doit être déclenché ; le mode courant est COD de test.

Garde-fous de mise en service :
1. activer explicitement le checkout démo uniquement sur une boutique non commerciale ;
2. ne jamais mélanger produits réels et produits Populate dans un même panier de recette ;
3. garder le flag désactivé par défaut ;
4. désactiver le flag après recette ;
5. le checkout de production doit continuer à rejeter tout produit `is_demo` ou portant un batch démo.

## 3. Baseline Supabase et réconciliation

État vérifié :
- historique distant : 102 entrées ;
- fichiers locaux : 92 migrations SQL ;
- six préfixes locaux dupliqués : `20261212193000`, `20261212194500`, `20261212195000`, `20261212195500`, `20261212200000`, `20261213150000` ;
- le nom distant `system_owner_initial_organization_admin_assignment` apparaît deux fois avec deux versions distantes ;
- les versions locales et distantes ne sont pas toujours identiques ; plusieurs migrations distantes sont sans fichier local exact.

Interdictions maintenues : pas de `supabase db push`, `migration repair`, `db reset`, suppression/renommage de migration, SQL vide de rattrapage, ni déclaration manuelle d'une migration comme appliquée.

Plan :
1. sauvegarde officielle de la base et export complet de `supabase_migrations.schema_migrations` ;
2. récupération des sources originales manquantes auprès de l'auteur ou du poste ayant appliqué les migrations ;
3. extraction d'un snapshot du schéma courant sans push ;
4. comparaison tables, colonnes, contraintes, index, extensions, fonctions, triggers, policies, grants et données de référence ;
5. création d'une baseline locale depuis snapshot vérifié, séparée des migrations historiques ;
6. installation depuis base vierge locale et comparaison de schéma ;
7. réconciliation documentaire des 102 versions et 92 fichiers, sans modifier l'historique distant ;
8. seulement après preuve, décision sur les migrations correctives futures.

Le connecteur MCP permet la lecture du schéma et de l'historique, mais ne fournit pas le dump/CLI nécessaire pour reconstruire seul les sources manquantes. La baseline reste BLOQUÉE.

## 4. Audit SECURITY DEFINER et RLS

Résultats de catalogue :
- 69/69 tables du schéma public ont RLS activé ;
- 6 tables RLS n'ont aucune policy : `cloud_outbox`, `demo_population_batches`, `mutation_receipts`, `pos_cart_drafts`, `schema_versions`, `sync_cursors` ;
- ces six tables n'accordent aucun SELECT/INSERT/UPDATE/DELETE direct à `anon` ou `authenticated` ;
- 51 fonctions SECURITY DEFINER publiques ;
- 0 fonction SECURITY DEFINER sans configuration `search_path` ;
- 2 fonctions SECURITY DEFINER exécutables par `anon` : `pos_get_public_storefront(text)` et `pos_list_public_storefronts()` ;
- 46 fonctions SECURITY DEFINER exécutables par `authenticated`.

Les six tables sans policy ne sont pas une vulnérabilité avérée avec les grants actuels. Maintenir le refus d'accès direct et documenter explicitement les RPC qui les utilisent.

Les 43 fonctions authentifiées doivent être revues sémantiquement, pas révoquées en bloc : identité, rôle, tenant, magasin/dépôt, colonnes mutables, transitions, idempotence, verrouillage et effets de bord. Le comptage statique de contrôles ne vaut pas preuve fonctionnelle.

## 5. Recette Windows, Android et Web

Le HEAD audité possède deux runs GitHub Actions réussis :
- CI validation/tests : run `49149316815` ;
- GitHub Pages : run `49149316825`.

Ces résultats prouvent la compilation et les tests automatisés configurés. Ils ne prouvent pas une recette manuelle authentifiée ni le comportement sur appareils physiques.

Matrice externe encore BLOQUÉE :
- Web : session client réelle, panier, checkout production/démo, tracking, désactivation storefront, deux organisations ;
- Windows : installation propre, connexion, droits Owner/Admin, storefront webview, checkout, reprise après redémarrage ;
- Android physique : Google Sign-In, session, panier, checkout, liens de tracking, réseau interrompu/rétabli ;
- tous : aucune commande ou écriture stock persistante lors des tests négatifs ; vérification des mouvements et audit logs après checkout démo.

Ne jamais marquer ces essais comme exécutés à partir d'un build CI.

## 6. Lots démo et anciens imports

État de données observé :
- 85 produits `is_demo=true` ;
- 48 avec `demo_population_batch_id` explicite ;
- 37 sans lineage de colonne ;
- 28 SKU commencent par `DEMO-SCRAPE-` ;
- deux lots Populate : un actif (`2b9d730e-2d53-4f26-9f70-ae1225d551fe`) et un déjà nettoyé (`4d466b56-66bb-43f9-abd0-d46149084835`).

La ventilation des 37 produits sans batch est maintenant établie : 23 du lot historique `demo-import:20261213-cad-23-v1` et 5 du lot `demo-import:20261213-energical-5-v1` (28 produits DEMO-SCRAPE au total), tous déjà inactifs, non publics et sans références dans les tables métier contrôlées ; les 9 autres produits n'ont aucun marqueur de lot historique, sont tous actifs, 3 sont publics, et les 9 ont des références métier. Les produits DEMO-EVA concernés incluent des références d'inventaire, de vente ou de mouvements. Les 28 produits scrape sont déjà masqués ; leur suppression physique n'apporte pas de gain fonctionnel et reste conditionnée au contrôle des FK, images, variantes et journaux d'import. Les 9 autres doivent être conservés. Les imports scrape portent un identifiant de lot historique dans `metadata.demo_batch_id`, pas dans la colonne de lineage Populate.

Le cleanup Populate courant est batch-scoped et ne doit pas être appelé avec un lot fictif pour nettoyer ces anciens imports. Il conserve achats/réceptions et ledger append-only, protège les références externes, et utilise encore certains marqueurs metadata pour l'archivage produit. La cohérence colonne/metadata doit être couverte par un test de régression avant d'étendre le cleanup.

Procédure exigée avant tout nettoyage :
1. regrouper par `metadata.demo_batch_id`, source, SKU et organisation ;
2. calculer toutes les références (ventes, commandes Web, achats/réceptions, inventaires, paniers, réservations, transferts, balances et mouvements) ;
3. produire un rapport de prévisualisation par lot et produit ;
4. archiver/dépublier uniquement les produits sans dépendance métier ;
5. conserver les produits référencés et tous les événements/ledgers append-only ;
6. appliquer des compensations de stock, jamais de suppression du ledger ;
7. exécuter d'abord sur transaction rollback-only et comparer les invariants.

Aucune donnée ancienne n'a été supprimée pendant cet audit.

## État des six chantiers

| Chantier | État |
|---|---|
| Contrôle storefront RPC | Défense DB existante ; contrôle explicite pré-idempotence à ajouter après baseline |
| Mode recette Populate | Backend déjà présent ; recette réelle et UX à terminer |
| Baseline migrations | BLOQUÉE — sources manquantes, 102/92, doublons locaux |
| SECURITY DEFINER / RLS | Audit de surface effectué ; revue sémantique des 43 RPC ouverte |
| Tests Windows/Android/Web | CI verte ; parcours manuels/physiques BLOQUÉS |
| Nettoyage anciens lots | Inventaire partiel ; dépendances à auditer, aucune suppression autorisée à ce stade |


## Mise à jour du 13 décembre 2026 — contrôle replay et baseline

Le contrôle approfondi de la fonction live a confirmé un cas non couvert par le trigger : `pos_create_web_order` lit `mutation_receipts` et retourne le résultat idempotent avant tout contrôle explicite de `public_storefront_enabled`. Une ancienne commande peut donc être rejouée après désactivation de la boutique si l'appelant détient la même clé et le token. Le trigger protège seulement le chemin d'insertion.

Un patch complet dérivé de la fonction live est préparé dans `supabase/patches/checkout_storefront_replay_guard.sql`. Le contrôle est placé avant le verrou idempotent et le replay. Un test rollback-only dédié est ajouté dans `supabase/tests/checkout_storefront_disabled_replay.sql`. Ni patch ni test n'ont été exécutés/appliqués ; l'application attend la baseline.

L'inventaire de migration est actualisé dans `docs/MIGRATION_RECONCILIATION.md` : 102 versions distantes, 92 fichiers locaux, 10 sources distantes absentes, un fichier local sans correspondance, six préfixes dupliqués. Aucun changement d'historique distant.


## Revue du chantier fournisseurs / réceptions (13 décembre 2026)

La migration `20261213200000_persistent_supplier_purchase_receipts.sql` est bien enregistrée à distance sous la version `20261213193004`. Les trois RPC nouvelles sont SECURITY DEFINER, owned by postgres, `search_path` vide, accessibles à authenticated uniquement (anon=false). La table `goods_receipt_lines` a RLS, une policy SELECT par accès entrepôt et aucun droit d'écriture direct accordé à authenticated.

Le test `supabase/tests/purchase_receipt_rpc_workflow.sql` a passé sur Supabase en transaction rollback-only. Il couvre la création/relecture idempotente d'un fournisseur et d'un PO, deux réceptions partielles et leur effet sur le ledger/projection. Après rollback, aucun enregistrement de test ne subsiste.

Points de durcissement détectés dans le SQL déjà appliqué : absence de contrôle explicite organisation active/non supprimée dans les RPC création PO et réception ; absence de validation stricte des lignes de réception (IDs inconnus/doublons ignorés) ; devise DZD codée en dur ; dimension variant_id non conservée dans la ligne de réception et ignorée lors de la création du PO ; lineage démo des lignes de réception à préciser si Populate les utilise. Ne pas modifier cette migration historique ; préparer une migration additive après baseline.


Le test de régression checkout a ensuite été exécuté contre le code live pré-correctif. Il échoue sur l'assertion précise `disabled_storefront_idempotency_replay_was_accepted`, ce qui confirme le contournement par replay. La transaction de test a été annulée et les vérifications post-run confirment qu'aucun produit, commande ou client de test n'a persisté. Le test doit devenir vert après application contrôlée du patch.


## Mise à jour sécurité / RLS — 13 décembre 2026

Après application distante de la migration achats, le catalogue contient 70 tables publiques, toutes avec RLS activé. Six tables restent sans policy mais aucun privilège direct anon/authenticated n'est accordé sur ces tables. Le catalogue compte 51 fonctions SECURITY DEFINER publiques, toutes configurées avec `search_path`; 2 sont exécutables par anon (les deux RPC storefront publiques attendues) et 46 par authenticated.

Tests SQL réussis sur la base live :
- `security_surface_regression.sql` : RLS, search_path, grants API, politiques anon, privilèges par défaut et fonctions identity-guard.
- `security_definer_internal_acl.sql` : fonctions trigger/internal non exposées aux rôles API.
- `stock_ledger_privileges.sql` : privilèges du ledger et des projections stock.

`tenant_isolation.sql` n'a pas pu être validé car le projet ne fournit pas deux utilisateurs Auth confirmés actifs dans deux organisations distinctes ; le test s'arrête sur son prérequis. Prévoir un environnement de test dédié avec deux identités et deux tenants.

Les Security Issues Supabase signalent également la protection des mots de passe compromis désactivée. Aucun changement Auth n'a été fait ; vérifier d'abord si le flux mot de passe est activé, car le projet utilise notamment Google Sign-In.


## Validation du mode recette Populate

Le test rollback-only `supabase/tests/populate_demo_checkout.sql` a réussi sur la base live après isolation du flag storefront dans la transaction de test. Il valide le cycle complet Populate → checkout dédié → idempotence → lineage du client synthétique/commande/lignes/ledger → rejet du checkout standard → rejet du mode recette désactivé → cleanup avec compensation et ledger préservé.

Après rollback, les flags storefront et demo checkout sont restés désactivés et aucun batch, produit ou commande de test n'a persisté. Le mode recette backend est donc fonctionnel dans ce scénario de test. La vulnérabilité indépendante du replay standard après désactivation reste prouvée et non corrigée.

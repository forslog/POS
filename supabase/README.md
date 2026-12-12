# Supabase — source de vérité du schéma

## État distant vérifié le 12 décembre 2026

Projet : `mevzxtxsctuxmogywwyw` (région `eu-west-1`, `ACTIVE_HEALTHY`).

- 62 tables dans `public`
- 198 policies RLS dans `public`
- 5 buckets Storage : `product-images`, `organization-assets`, `receipts`, `documents`, `imports-exports`
- 15 migrations déjà appliquées :
  - `20261211212100_pos_core_schema_and_storage`
  - `20261211212229_pos_integrity_bootstrap_and_privileges`
  - `20261211212325_pos_compat_returns_expenses_and_bootstrap`
  - `20261211212348_lock_down_admin_rpc_and_helpers`
  - `20261211212449_pos_store_scoped_rls_storefront_and_realtime`
  - `20261211212614_pos_public_catalog_and_scoped_access`
  - `20261211212831_pos_updated_at_and_ledger_immutability`
  - `20261212092716_seed_demo_catalog`
  - `20261212093959_demo_stock_opening_balance`
  - `20261212094441_demo_seed_idempotency`
  - `20261212135848_pos_transactional_register_and_sales`
  - `20261212135920_stock_balance_null_variant_and_sale_validation`
  - `20261212135947_stock_balance_ledger_bootstrap`
  - `20261212140410_pos_transactional_product_catalog`
  - `20261212140544_pos_transactional_stock_adjustment`

Les sources SQL des sept migrations de base (du 11 décembre) restent absentes du dépôt ; les trois migrations transactionnelles ajoutées le 12 décembre sont désormais versionnées avec les versions exactes enregistrées par Supabase. Le dépôt ne constitue donc pas encore une baseline complète et reproductible. L'ancien `supabase/migrations/0001_initial_schema.sql` décrivait un schéma Firebase historique incompatible ; il a été déplacé vers `supabase/legacy/` et ne doit jamais être appliqué au projet actif.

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

La table distante `organization_members` utilise encore `firebase_uid text`. Pour Supabase Auth, elle stocke l'UUID Supabase sous forme de texte, correspondant au claim JWT `sub`. L'Edge Function `bootstrap-organization` vérifie le JWT puis appelle le RPC protégé `bootstrap_organization(p_auth_user_id, p_organization_name, p_display_name)`.

Ne pas introduire une colonne `supabase_user_id` ni remplacer le RPC sans audit de compatibilité avec les policies et les rôles déjà déployés.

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

## Transactions POS ajoutées le 12 décembre 2026

Les RPC suivantes sont déployées et leurs sources sont suivies dans `supabase/migrations` :

- `pos_open_register_session` : ouverture de caisse avec vérification du membre actif, du rôle et du périmètre magasin.
- `pos_close_register_session` : clôture atomique, calcul du cash attendu et verrouillage de la session.
- `pos_finalize_sale` : vente serveur autoritaire, prix/taxes relus depuis PostgreSQL, contrôle du stock sous verrou, paiement, mouvement de stock, audit, outbox et reçu d'idempotence dans une transaction.
- `pos_create_product` / `pos_update_product` : création et modification d'articles côté serveur, contrôle du rôle, idempotence à la création et verrouillage optimiste par version à la modification.
- `pos_adjust_stock` : réception et ajustement de stock atomiques, contrôle du solde négatif, journal de mouvements et audit.
- Projection de stock initialisée depuis le ledger des mouvements lorsqu'une ligne de solde manque ; unicité renforcée pour les variantes nulles.

Le frontend POS appelle ces RPC pour ouvrir/clôturer une caisse, finaliser une vente, créer/modifier les produits et enregistrer les mouvements manuels de stock. Une clé d'idempotence stable est conservée pendant les tentatives de renvoi. Les ventes hors ligne restent bloquées tant que l'Outbox locale transactionnelle n'est pas livrée. Les autres domaines (achats, fournisseurs, retours, e-commerce, livraisons, membres et configuration) ne doivent pas être considérés comme persistés tant que leurs handlers n'ont pas été raccordés à des transactions Supabase.

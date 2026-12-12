# Supabase — source de vérité du schéma

## État distant vérifié le 12 décembre 2026

Projet : `mevzxtxsctuxmogywwyw` (région `eu-west-1`, `ACTIVE_HEALTHY`).

- 62 tables dans `public`
- 198 policies RLS dans `public`
- 5 buckets Storage : `product-images`, `organization-assets`, `receipts`, `documents`, `imports-exports`
- 7 migrations déjà appliquées :
  - `20261211212100_pos_core_schema_and_storage`
  - `20261211212229_pos_integrity_bootstrap_and_privileges`
  - `20261211212325_pos_compat_returns_expenses_and_bootstrap`
  - `20261211212348_lock_down_admin_rpc_and_helpers`
  - `20261211212449_pos_store_scoped_rls_storefront_and_realtime`
  - `20261211212614_pos_public_catalog_and_scoped_access`
  - `20261211212831_pos_updated_at_and_ledger_immutability`

Le dépôt ne contenait pas les sources SQL correspondant à ces migrations. L'ancien `supabase/migrations/0001_initial_schema.sql` décrivait un schéma Firebase historique incompatible ; il a été déplacé vers `supabase/legacy/` et ne doit jamais être appliqué au projet actif.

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

# Revue sémantique des fonctions `SECURITY DEFINER`

> **Périmètre** : les 96 fonctions `SECURITY DEFINER` déclarées dans `supabase/migrations/` (schémas `public` et `private`), dernière définition par fonction (ordre lexicographique des migrations).
> **Base d'audit** : `main` @ `98591ed` (snapshot `/tmp/sd_final.json`, parseur statique Python v2).
> **Type d'audit** : revue statique de code SQL. Ne remplace pas des tests SQL négatifs exécutés sur l'environnement distant (voir « Limites »).

## 1. Méthodologie

1. **Extraction** : parseur Python (regex `create\s+or\s+replace\s+function\s+(public|private)\.<nom>\s*\(`) sur les 143+ migrations ; extraction de l'en-tête jusqu'au premier délimiteur de corps (`$$` ou `$<tag>$`), en gérant les délimiteurs personnalisés (faux positifs éliminés entre v1 et v2 du parseur).
2. **Dernière définition retenue** : en cas de redéfinition d'une fonction, seule la dernière version (migration la plus récente) est auditée ; l'historique complet reste dans git.
3. **`search_path`** : lecture de la clause `set search_path` de chaque en-tête ; `''` compte comme path vide (durci).
4. **Détection de garde** : motifs dans le corps — `auth.uid()`, `private.has_org_role`, `private.has_store_access`, `private.is_system_owner` / `private.system_owners`, `private.has_customer_account_role`.
5. **ACL** : `grep` des `grant`/`revoke` sur chaque fonction, y compris la migration d'ACL globale `20261212185659_security_definer_internal_function_acl.sql`.
6. **Cas limites** : inspection ligne à ligne de tout fonction sans garde détectée par les motifs (5 cas initiaux, tous résolus — voir §3).

## 2. Conclusions clés

1. **96/96 fonctions ont un `search_path` explicite** : 78 en `''` (path vide, durcissement maximal) et 18 en path non vide (`public, private, pg_temp` et variantes). **Aucune fonction ne s'exécute avec le `search_path` par défaut** — le vecteur de détournement de recherche de chemins est neutralisé à la source.
2. **Les 18 fonctions à `search_path` non vide sont sûres en l'état** : leurs seules références non qualifiées sont `auth.uid()` (qualifié par schéma, non détournable) et des tables existant dans `public`. Comme `public` est recherché **avant** `pg_temp`, une table fantôme `pg_temp` ne peut pas faire ombre ; et `CREATE` est révoqué aux rôles API (anon/authenticated), donc aucun `pg_temp` hostile ne peut être créé via l'API. **Conversion en `search_path=''` différée, justifiée** — à entreprendre opportunistiquement lors des prochaines retouches de ces fonctions, sans urgence sécurité.
3. **Aucun helper interne exécutable publiquement** : les 9 helpers catégorie C et les 2 cas E sont couverts par `revoke all on function … from public, anon, authenticated` (migration `20261212185659_security_definer_internal_function_acl.sql` + revokes dédiés dans `20261213144313_populate_demo_checkout.sql`, `20261213133534_populate_immutable_ledger_lineage.sql`, `20261213170809_critical_security_boundary_hardening.sql`, `20261212181907_system_owner_security_boundary.sql`).
4. **Les 2 RPC anonymes storefront (D) sont volatarisés par construction** : gating `o.public_storefront_enabled = true` + `status='active'` + `deleted_at is null`, projection stricte de champs publics (pas de coût, pas de données client, pas de secret), produits limités à `is_public and is_active`.

## 3. Cas spéciaux (sans garde par motif)

| Fonction | Verdict |
|---|---|
| `public.bootstrap_organization` (`20261212181907_system_owner_security_boundary.sql`) | **Tombstone volontairement désactivée** : le corps est un `raise exception 'self_service_owner_bootstrap_disabled'` (`42501`). Aucun accès données. `revoke all … from public, anon, authenticated, service_role`. Le bootstrap réel passe par `pos_create_organization` (garde system-owner). **SAFE.** |
| `public.keepalive_cap` (`20261213170809_critical_security_boundary_hardening.sql`) | **Fonction de trigger de rétention** (`returns trigger`, purge des `keepalive_pings` au-delà de 200 lignes), non destinée à être appelée directement. Référence qualifiée `public.keepalive_pings`. `revoke all … from public, anon, authenticated` (asserté par `supabase/tests/keepalive_insert_only.sql`). Le DDL `create trigger` correspondant n'est pas dans les migrations locales (dérive baseline connue). **SAFE.** |
| `public.pos_list_customer_account_admins` | Garde détectée manuellement : `private.has_customer_account_role(p_account_id, ['account_owner'])` → `42501` sinon. **Catégorie A.** |
| `public.pos_set_customer_account_admin_mode` | Idem, garde `account_owner` + verrou `for update` + validation `admin_mode`. **Catégorie A.** |
| `public.seed_demo_catalog` | Garde de rôle explicite sur `organization_members` (`owner`/`admin`, actif) + idempotence (`demo_catalog_already_seeded`). Références toutes qualifiées `public.*`. `search_path='public, pg_temp'`. **Catégorie B.** |

*Note : `pos_list_customer_account_admins`, `pos_set_customer_account_admin_mode` et `seed_demo_catalog` ont été reclassées en A/B après inspection ; elles apparaissent donc sous leur catégorie finale dans la matrice. Les deux premières lignes restent classées **E** dans la matrice (cas spéciaux, verdict SAFE).*

## 4. Classification

| Catégorie | Définition | Nombre |
|---|---|---|
| **A** | `search_path=''` + garde uid/rôle/tenant/store détectée | 70 |
| **B** | `search_path` non vide + garde (conversion différée justifiée, cf. §2.2) | 13 |
| **C** | Helpers privés / fonctions de trigger sans garde directe — appelés uniquement depuis d'autres fonctions `definer` ou triggers ; `revoke all` vérifié | 9 |
| **D** | RPC anonymes storefront — gating `public_storefront_enabled` + projection publique stricte | 2 |
| **E** | Cas spéciaux sans garde par motif, verdicts ligne à ligne (§3) | 2 |
| | **Total** | **96** |

## 5. Matrice complète

Légende gardes : `uid` = `auth.uid()` ; `role` = `has_org_role` ; `store` = `has_store_access` ; `sysowner` = `is_system_owner`/`system_owners` ; `acct-role` = `has_customer_account_role`.

| Fonction | Cat. | Dernière définition | `search_path` | Gardes |
|---|---|---|---|---|
| `private.capture_web_order_tracking_event` | A | `20261212194352_20261212233000_web_order_tracking_events.sql` | `''` | uid |
| `private.guard_customer_account_assignment` | A | `20261213211133_harden_customer_account_assignment_and_owner_boundary.sql` | `''` | sysowner |
| `private.guard_organization_owner_membership` | A | `20261212181907_system_owner_security_boundary.sql` | `''` | sysowner |
| `private.guard_organization_owner_role` | A | `20261213211806_protect_founder_owner_memberships.sql` | `''` | sysowner |
| `private.guard_organization_owner_uid` | A | `20261212181907_system_owner_security_boundary.sql` | `''` | sysowner |
| `private.has_customer_account_organization_role` | A | `20261214100558_scope_account_admin_rls_by_organization.sql` | `''` | uid |
| `private.has_customer_account_role` | A | `20261214100558_scope_account_admin_rls_by_organization.sql` | `''` | uid |
| `private.has_org_role` | A | `20261212181907_system_owner_security_boundary.sql` | `''` | sysowner |
| `private.has_store_access` | A | `20261212184408_stock_count_atomic_workflow.sql` | `''` | sysowner |
| `private.is_system_owner` | A | `20261213175855_20261213193000_system_owner_registry.sql` | `''` | uid, sysowner |
| `public.pos_accept_organization_invitation` | A | `20261214005325_organization_invitation_acceptance_scope_guards.sql` | `''` | uid |
| `public.pos_add_customer_account_admin_by_email` | A | `20261214101001_enforce_single_account_admin.sql` | `''` | uid, acct-role |
| `public.pos_archive_organization` | A | `20261213090241_restore_archived_organization_memberships.sql` | `''` | uid, sysowner |
| `public.pos_assign_customer_account_admin_to_organization` | A | `20261214100816_revoke_replaced_scoped_account_admin.sql` | `''` | uid, acct-role |
| `public.pos_assign_organization_to_customer_account` | A | `20261213211650_count_archived_organizations_in_customer_license_quota.sql` | `''` | uid, sysowner |
| `public.pos_assign_web_order_courier` | A | `20261212195604_20261212245000_courier_order_scoped_reads.sql` | `''` | uid |
| `public.pos_cancel_my_web_order` | A | `20261212195005_20261212241000_customer_web_order_cancellation.sql` | `''` | uid |
| `public.pos_cancel_purchase_order` | A | `20261214002458_purchase_order_edit_and_cancellation.sql` | `''` | uid, store |
| `public.pos_cancel_stock_count` | A | `20261212184452_stock_count_audit_uuid_fix.sql` | `''` | uid, sysowner |
| `public.pos_close_register_session` | A | `20261212202820_20261212223000_prevent_closing_register_with_unfinished_carts.sql` | `''` | uid |
| `public.pos_create_account_organization` | A | `20261214100914_preserve_archived_org_account_quota.sql` | `''` | uid, acct-role |
| `public.pos_create_customer_account` | A | `20261214100416_align_customer_account_roles_and_admin_modes.sql` | `''` | uid, sysowner |
| `public.pos_create_customer_account_by_email` | A | `20261214100416_align_customer_account_roles_and_admin_modes.sql` | `''` | sysowner |
| `public.pos_create_demo_web_order` | A | `20261213144313_populate_demo_checkout.sql` | `''` | uid |
| `public.pos_create_organization` | A | `20261212181907_system_owner_security_boundary.sql` | `''` | uid, sysowner |
| `public.pos_create_organization_invitation` | A | `20261214005307_organization_member_invitation_links.sql` | `''` | uid |
| `public.pos_create_purchase_order` | A | `20261213213740_purchase_receipt_authorization_and_currency_hardening.sql` | `''` | uid, store |
| `public.pos_create_supplier` | A | `20261213193004_persistent_supplier_purchase_receipts.sql` | `''` | uid, role |
| `public.pos_create_web_order` | A | `20261213235125_checkout_legacy_delivery_otp_replay.sql` | `''` | uid |
| `public.pos_finalize_stock_count` | A | `20261212184452_stock_count_audit_uuid_fix.sql` | `''` | uid, sysowner |
| `public.pos_get_shop_brand_settings` | A | `20261213232208_shop_brand_member_read.sql` | `''` | uid, role, sysowner |
| `public.pos_is_system_owner` | A | `20261212181907_system_owner_security_boundary.sql` | `''` | sysowner |
| `public.pos_list_admin_notifications` | A | `20261212190151_membership_request_and_notification_read_apis.sql` | `''` | uid, role |
| `public.pos_list_customer_account_admins` | A | `20261214103056_customer_account_admin_lifecycle.sql` | `''` | acct-role |
| `public.pos_list_customer_accounts_for_founder` | A | `20261213214129_manage_customer_account_licenses.sql` | `''` | sysowner |
| `public.pos_list_demo_populations` | A | `20261213112853_populate_demo_data.sql` | `''` | uid, role |
| `public.pos_list_joinable_organizations` | A | `20261213170809_critical_security_boundary_hardening.sql` | `''` | uid |
| `public.pos_list_membership_requests` | A | `20261212190151_membership_request_and_notification_read_apis.sql` | `''` | uid, role |
| `public.pos_list_my_customer_account_admins` | A | `20261213212355_list_customer_account_admins.sql` | `''` | uid |
| `public.pos_list_my_membership_requests` | A | `20261212190151_membership_request_and_notification_read_apis.sql` | `''` | uid |
| `public.pos_list_my_role_change_requests` | A | `20261212193429_20261212221000_membership_role_change_requests.sql` | `''` | uid |
| `public.pos_list_my_web_orders` | A | `20261212194352_20261212233000_web_order_tracking_events.sql` | `''` | uid |
| `public.pos_list_org_role_change_requests` | A | `20261215204847_fix_role_change_request_email_result_type.sql` | `''` | role |
| `public.pos_list_organization_invitations` | A | `20261214005307_organization_member_invitation_links.sql` | `''` | uid |
| `public.pos_list_platform_organization_members` | A | `20261215205048_platform_system_owner_member_role_management.sql` | `''` | sysowner |
| `public.pos_manage_customer_account_license` | A | `20261213214129_manage_customer_account_licenses.sql` | `''` | uid, sysowner |
| `public.pos_platform_update_organization_member` | A | `20261215205048_platform_system_owner_member_role_management.sql` | `''` | uid, sysowner |
| `public.pos_preview_organization_merge` | A | `20261213085201_public_empty_storefront_and_organization_lifecycle.sql` | `''` | sysowner |
| `public.pos_receive_purchase_order` | A | `20261213213740_purchase_receipt_authorization_and_currency_hardening.sql` | `''` | uid, store |
| `public.pos_reconcile_courier_cod` | A | `20261214001027_cod_reconciliation_idempotency_lock.sql` | `''` | uid, role, sysowner |
| `public.pos_record_cod_collection` | A | `20261213234907_cod_collection_actor_attribution.sql` | `''` | uid, role, sysowner |
| `public.pos_record_stock_count_line` | A | `20261212184408_stock_count_atomic_workflow.sql` | `''` | uid, sysowner |
| `public.pos_request_role_change` | A | `20261212193429_20261212221000_membership_role_change_requests.sql` | `''` | uid |
| `public.pos_restore_organization` | A | `20261213090241_restore_archived_organization_memberships.sql` | `''` | uid, sysowner |
| `public.pos_review_membership_request` | A | `20261213212132_authorize_membership_reviews_before_row_locks.sql` | `''` | uid, role |
| `public.pos_review_role_change_request` | A | `20261213212132_authorize_membership_reviews_before_row_locks.sql` | `''` | uid, role |
| `public.pos_revoke_customer_account_admin` | A | `20261214103156_use_suspended_status_for_revoked_account_admins.sql` | `''` | uid, acct-role |
| `public.pos_revoke_organization_invitation` | A | `20261214005325_organization_invitation_acceptance_scope_guards.sql` | `''` | uid |
| `public.pos_set_customer_account_admin_mode` | A | `20261214100416_align_customer_account_roles_and_admin_modes.sql` | `''` | acct-role |
| `public.pos_set_demo_checkout_enabled` | A | `20261213144313_populate_demo_checkout.sql` | `''` | uid, role |
| `public.pos_set_public_storefront_enabled` | A | `20261213085201_public_empty_storefront_and_organization_lifecycle.sql` | `''` | uid |
| `public.pos_start_stock_count` | A | `20261212184452_stock_count_audit_uuid_fix.sql` | `''` | uid, sysowner |
| `public.pos_transition_cart_draft` | A | `20261212202820_20261212223000_prevent_closing_register_with_unfinished_carts.sql` | `''` | uid, store |
| `public.pos_transition_web_delivery` | A | `20261212195349_20261212244000_courier_web_order_workflow.sql` | `''` | uid |
| `public.pos_transition_web_order` | A | `20261212195105_20261212242000_staff_web_order_transitions.sql` | `''` | uid |
| `public.pos_update_organization_member` | A | `20261214004421_suspended_members_allow_empty_store_scopes.sql` | `''` | uid |
| `public.pos_update_purchase_order` | A | `20261214002931_purchase_order_update_array_validation.sql` | `''` | uid, store |
| `public.pos_update_shop_brand_settings` | A | `20261215090000_shop_brand_storefront_header.sql` | `''` | uid, role, sysowner |
| `public.pos_update_supplier` | A | `20261214001334_supplier_update_and_soft_deactivation.sql` | `''` | uid, role |
| `public.pos_upsert_delivery_zone` | A | `20261213233059_delivery_zone_commune_and_public_projection.sql` | `''` | uid, role, sysowner |
| `private.pos_cleanup_demo_population_internal` | B | `20261213184935_populate_cleanup_count_reason_accuracy.sql` | `'public', 'private', 'pg_temp'` | uid, role |
| `private.pos_cleanup_demo_products_internal` | B | `20261213083703_demo_product_batch_cleanup.sql` | `public, pg_temp` | uid, role |
| `private.pos_import_demo_products_internal` | B | `20261213110129_demo_product_import_mbb_homepage_anchor_urls.sql` | `'public', 'pg_temp'` | uid |
| `private.pos_populate_demo_data_internal` | B | `20261213114653_populate_suppliers_and_purchases.sql` | `public, private, pg_temp` | uid, role |
| `public.pos_adjust_stock` | B | `20261212184408_stock_count_atomic_workflow.sql` | `'public', 'private', 'pg_temp'` | uid |
| `public.pos_create_product` | B | `20261212140410_pos_transactional_product_catalog.sql` | `public, private, pg_temp` | uid |
| `public.pos_finalize_sale` | B | `20261212233406_pos_atomic_cart_draft_owner_replay_guard.sql` | `'public', 'private', 'pg_temp'` | uid |
| `public.pos_finalize_sale_v1_internal` | B | `20261212184408_stock_count_atomic_workflow.sql` | `'public', 'private', 'pg_temp'` | uid |
| `public.pos_open_register_session` | B | `20261212135848_pos_transactional_register_and_sales.sql` | `public, private, pg_temp` | uid |
| `public.pos_save_cart_draft` | B | `20261212233646_pos_cart_draft_update_replay_safety.sql` | `'public', 'private', 'pg_temp'` | uid, store |
| `public.pos_set_tax_configuration` | B | `20261212182745_system_owner_tax_configuration_scope.sql` | `public, private, pg_temp` | uid, sysowner |
| `public.pos_update_product` | B | `20261212140410_pos_transactional_product_catalog.sql` | `public, private, pg_temp` | uid |
| `public.seed_demo_catalog` | B | `20261212094441_demo_seed_idempotency.sql` | `public, pg_temp` | — |
| `private.guard_public_web_order` | C | `20261213144313_populate_demo_checkout.sql` | `''` | — |
| `private.guard_public_web_order_line` | C | `20261213144313_populate_demo_checkout.sql` | `''` | — |
| `private.guard_stock_movement_during_count` | C | `20261212184408_stock_count_atomic_workflow.sql` | `''` | — |
| `private.initialize_stock_balance_from_ledger` | C | `20261212135947_stock_balance_ledger_bootstrap.sql` | `public, private, pg_temp` | — |
| `private.on_category_tax_changed` | C | `20261212192526_20261212193000_vat_inherited_product_versioning.sql` | `public, private, pg_temp` | — |
| `private.on_org_default_tax_changed` | C | `20261212174349_hierarchical_vat_configuration.sql` | `public, private, pg_temp` | — |
| `private.recompute_org_product_tax` | C | `20261212192526_20261212193000_vat_inherited_product_versioning.sql` | `public, private, pg_temp` | — |
| `private.register_demo_ledger_lineage` | C | `20261213133608_fix_populate_ledger_trigger_row_types.sql` | `''` | — |
| `private.sync_product_effective_tax` | C | `20261212174349_hierarchical_vat_configuration.sql` | `public, private, pg_temp` | — |
| `public.pos_get_public_storefront` | D | `20261215090000_shop_brand_storefront_header.sql` | `''` | — |
| `public.pos_list_public_storefronts` | D | `20261215204851_public_storefront_directory_previews.sql` | `''` | — |
| `public.bootstrap_organization` | E1 | `20261212181907_system_owner_security_boundary.sql` | `''` | — |
| `public.keepalive_cap` | E2 | `20261213170809_critical_security_boundary_hardening.sql` | `''` | — |

## 6. Recommandations

1. **Court terme (hygiène)** : lors des prochaines modifications des 13 fonctions catégorie B, profiter de la retouche pour passer en `search_path=''` avec qualification complète (`public.`, `private.`, `auth.`). Aucun changement urgent.
2. **Moyen terme** : ajouter des **tests SQL négatifs** sur l'environnement de staging (comptes anon/authenticated tentant `private.*` et les fonctions `revoke`-ées → `42501` attendu), afin de transformer cette revue statique en régression automatisée. Peut s'intégrer au harnais `tests/e2e/` existant.
3. **Surveillance** : toute nouvelle fonction `SECURITY DEFINER` doit : (a) déclarer `set search_path=''`, (b) qualifier toutes les références, (c) comporter sa garde uid/rôle/tenant, (d) faire l'objet d'un `revoke all … from public, anon, authenticated` si elle n'est pas un RPC exposé.

## 7. Limites

- Revue **statique** : elle ne vérifie pas le comportement à l'exécution (droits réels, RLS en profondeur, ordre des vérifications). Les tests négatifs distants restent nécessaires (backlog P0).
- Le snapshot couvre `main` @ `98591ed` ; les migrations postérieures ne sont pas couvertes.
- La détection de garde est par motifs ; elle peut rater des gardes écrites différemment (cas résolus en §3) — un faux « sans garde » doit toujours être inspecté manuellement.

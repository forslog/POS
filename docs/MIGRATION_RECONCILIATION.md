# Réconciliation des migrations Supabase

Date de vérification : 13 décembre 2026. Projet : `mevzxtxsctuxmogywwyw` (PostgreSQL 17.12, ACTIVE_HEALTHY).

## Résumé

- Historique distant : **72** entrées.
- Fichiers locaux : **62**.
- Les versions locales ont **5 préfixes dupliqués** : `20261212193000` (system_owner_security_boundary, vat_inherited_product_versioning); `20261212194500` (remove_duplicate_inventory_index_and_rls_policy, tax_recompute_product_version); `20261212195000` (pos_cart_draft_fk_indexes, tax_category_lifecycle_recompute); `20261212195500` (pos_cart_draft_session_fk_index, system_owner_tax_configuration_scope); `20261212200000` (harden_keepalive_trigger_function, pos_sale_discount_vat_allocation).
- 20 entrées distantes stockent le nom complet du fichier local (timestamp inclus) dans le champ `name`, alors que la version distante diffère du préfixe local.
- 42 entrées distantes correspondent au suffixe local après retrait du timestamp.
- Une ligne distante est répétée sous le même nom `system_owner_initial_organization_admin_assignment` avec les versions `20261212190504` et `20261212190519`.
- Un fichier local n'a pas de correspondance exacte : `20261212213000_membership_requests_multi_org_scope.sql`. Il peut être lié à `membership_requests_allow_multi_org_and_validate_decision`, mais cela doit être prouvé par comparaison du SQL et du schéma.
- Dix entrées distantes n'ont pas de source locale sous le nom historique indiqué : neuf sans candidat identifiable et une avec un candidat de renommage non prouvé. Ne pas confondre ce nombre avec les 30 lignes sans correspondance suffixe : 20 de ces lignes ont le timestamp local inclus dans le champ distant `name`.

## Historique distant et source locale

| Version distante | Nom distant | Fichier local candidat | Statut |
|---|---|---|---|
| 20261211212100 | `pos_core_schema_and_storage` | — | ABSENT (possible semantic rename only after review) |
| 20261211212229 | `pos_integrity_bootstrap_and_privileges` | — | ABSENT (possible semantic rename only after review) |
| 20261211212325 | `pos_compat_returns_expenses_and_bootstrap` | — | ABSENT (possible semantic rename only after review) |
| 20261211212348 | `lock_down_admin_rpc_and_helpers` | — | ABSENT (possible semantic rename only after review) |
| 20261211212449 | `pos_store_scoped_rls_storefront_and_realtime` | — | ABSENT (possible semantic rename only after review) |
| 20261211212614 | `pos_public_catalog_and_scoped_access` | — | ABSENT (possible semantic rename only after review) |
| 20261211212831 | `pos_updated_at_and_ledger_immutability` | — | ABSENT (possible semantic rename only after review) |
| 20261212092716 | `seed_demo_catalog` | `20261212092716_seed_demo_catalog.sql` | suffix exact du fichier |
| 20261212093959 | `demo_stock_opening_balance` | `20261212093959_demo_stock_opening_balance.sql` | suffix exact du fichier |
| 20261212094441 | `demo_seed_idempotency` | `20261212094441_demo_seed_idempotency.sql` | suffix exact du fichier |
| 20261212135848 | `pos_transactional_register_and_sales` | `20261212135848_pos_transactional_register_and_sales.sql` | suffix exact du fichier |
| 20261212135920 | `stock_balance_null_variant_and_sale_validation` | `20261212135920_stock_balance_null_variant_and_sale_validation.sql` | suffix exact du fichier |
| 20261212135947 | `stock_balance_ledger_bootstrap` | `20261212135947_stock_balance_ledger_bootstrap.sql` | suffix exact du fichier |
| 20261212140410 | `pos_transactional_product_catalog` | `20261212140410_pos_transactional_product_catalog.sql` | suffix exact du fichier |
| 20261212140544 | `pos_transactional_stock_adjustment` | `20261212140544_pos_transactional_stock_adjustment.sql` | suffix exact du fichier |
| 20261212174349 | `hierarchical_vat_configuration` | `20261212180000_hierarchical_vat_configuration.sql` | suffix exact du fichier; version distante différente du préfixe local |
| 20261212181907 | `system_owner_security_boundary` | `20261212193000_system_owner_security_boundary.sql` | suffix exact du fichier; version distante différente du préfixe local |
| 20261212182556 | `tax_recompute_product_version` | `20261212194500_tax_recompute_product_version.sql` | suffix exact du fichier; version distante différente du préfixe local |
| 20261212182614 | `tax_category_lifecycle_recompute` | `20261212195000_tax_category_lifecycle_recompute.sql` | suffix exact du fichier; version distante différente du préfixe local |
| 20261212182745 | `system_owner_tax_configuration_scope` | `20261212195500_system_owner_tax_configuration_scope.sql` | suffix exact du fichier; version distante différente du préfixe local |
| 20261212183053 | `pos_sale_discount_vat_allocation` | `20261212200000_pos_sale_discount_vat_allocation.sql` | suffix exact du fichier; version distante différente du préfixe local |
| 20261212183208 | `pos_sale_tax_snapshot_after_discount` | `20261212200500_pos_sale_tax_snapshot_after_discount.sql` | suffix exact du fichier; version distante différente du préfixe local |
| 20261212183250 | `pos_sale_discount_vat_precompute` | `20261212201000_pos_sale_discount_vat_precompute.sql` | suffix exact du fichier; version distante différente du préfixe local |
| 20261212183725 | `rebuild_missing_stock_balance_projections` | `20261212202000_rebuild_missing_stock_balance_projections.sql` | suffix exact du fichier; version distante différente du préfixe local |
| 20261212184408 | `stock_count_atomic_workflow` | `20261212203000_stock_count_atomic_workflow.sql` | suffix exact du fichier; version distante différente du préfixe local |
| 20261212184452 | `stock_count_audit_uuid_fix` | `20261212203500_stock_count_audit_uuid_fix.sql` | suffix exact du fichier; version distante différente du préfixe local |
| 20261212185133 | `stock_ledger_client_privilege_hardening` | `20261212205500_stock_ledger_client_privilege_hardening.sql` | suffix exact du fichier; version distante différente du préfixe local |
| 20261212185659 | `security_definer_internal_function_acl` | `20261212211000_security_definer_internal_function_acl.sql` | suffix exact du fichier; version distante différente du préfixe local |
| 20261212190030 | `pending_membership_requests_and_admin_notifications` | — | ABSENT (possible semantic rename only after review) |
| 20261212190052 | `membership_requests_allow_multi_org_and_validate_decision` | — | ABSENT; candidat possible: 20261212213000_membership_requests_multi_org_scope.sql (non prouvé) |
| 20261212190151 | `membership_request_and_notification_read_apis` | `20261212214000_membership_request_and_notification_read_apis.sql` | suffix exact du fichier; version distante différente du préfixe local |
| 20261212190504 | `system_owner_initial_organization_admin_assignment` | `20261212215000_system_owner_initial_organization_admin_assignment.sql` | suffix exact du fichier; version distante différente du préfixe local |
| 20261212190519 | `system_owner_initial_organization_admin_assignment` | `20261212215000_system_owner_initial_organization_admin_assignment.sql` | suffix exact du fichier; version distante différente du préfixe local |
| 20261212191404 | `20261212230000_pos_multi_cart_drafts` | — | ABSENT; aucune source locale |
| 20261212192526 | `20261212193000_vat_inherited_product_versioning` | `20261212193000_vat_inherited_product_versioning.sql` | nom exact du fichier; version distante différente du préfixe local |
| 20261212192945 | `20261212194500_remove_duplicate_inventory_index_and_rls_policy` | `20261212194500_remove_duplicate_inventory_index_and_rls_policy.sql` | nom exact du fichier; version distante différente du préfixe local |
| 20261212192955 | `20261212195000_pos_cart_draft_fk_indexes` | `20261212195000_pos_cart_draft_fk_indexes.sql` | nom exact du fichier; version distante différente du préfixe local |
| 20261212193010 | `20261212195500_pos_cart_draft_session_fk_index` | `20261212195500_pos_cart_draft_session_fk_index.sql` | nom exact du fichier; version distante différente du préfixe local |
| 20261212193043 | `20261212200000_harden_keepalive_trigger_function` | `20261212200000_harden_keepalive_trigger_function.sql` | nom exact du fichier; version distante différente du préfixe local |
| 20261212193429 | `20261212221000_membership_role_change_requests` | `20261212221000_membership_role_change_requests.sql` | nom exact du fichier; version distante différente du préfixe local |
| 20261212194042 | `20261212230000_public_storefront_read_api` | `20261212230000_public_storefront_read_api.sql` | nom exact du fichier; version distante différente du préfixe local |
| 20261212194249 | `20261212232000_customer_order_history_api` | `20261212232000_customer_order_history_api.sql` | nom exact du fichier; version distante différente du préfixe local |
| 20261212194352 | `20261212233000_web_order_tracking_events` | `20261212233000_web_order_tracking_events.sql` | nom exact du fichier; version distante différente du préfixe local |
| 20261212194618 | `20261212235000_transactional_web_order_checkout` | `20261212235000_transactional_web_order_checkout.sql` | nom exact du fichier; version distante différente du préfixe local |
| 20261212194656 | `20261212240000_public_delivery_zone_catalog` | `20261212240000_public_delivery_zone_catalog.sql` | nom exact du fichier; version distante différente du préfixe local |
| 20261212195005 | `20261212241000_customer_web_order_cancellation` | `20261212241000_customer_web_order_cancellation.sql` | nom exact du fichier; version distante différente du préfixe local |
| 20261212195105 | `20261212242000_staff_web_order_transitions` | `20261212242000_staff_web_order_transitions.sql` | nom exact du fichier; version distante différente du préfixe local |
| 20261212195307 | `20261212243000_web_order_tracking_realtime` | `20261212243000_web_order_tracking_realtime.sql` | nom exact du fichier; version distante différente du préfixe local |
| 20261212195349 | `20261212244000_courier_web_order_workflow` | `20261212244000_courier_web_order_workflow.sql` | nom exact du fichier; version distante différente du préfixe local |
| 20261212195604 | `20261212245000_courier_order_scoped_reads` | `20261212245000_courier_order_scoped_reads.sql` | nom exact du fichier; version distante différente du préfixe local |
| 20261212200433 | `20261212250000_public_data_and_order_write_hardening` | `20261212250000_public_data_and_order_write_hardening.sql` | nom exact du fichier; version distante différente du préfixe local |
| 20261212201615 | `20261212252000_public_storefront_explicit_enablement` | `20261212252000_public_storefront_explicit_enablement.sql` | nom exact du fichier; version distante différente du préfixe local |
| 20261212201636 | `20261212253000_scope_storefront_publication_rpc` | `20261212253000_scope_storefront_publication_rpc.sql` | nom exact du fichier; version distante différente du préfixe local |
| 20261212202820 | `20261212223000_prevent_closing_register_with_unfinished_carts` | `20261212223000_prevent_closing_register_with_unfinished_carts.sql` | nom exact du fichier; version distante différente du préfixe local |
| 20261212231042 | `harden_organization_public_access` | `20261212231042_harden_organization_public_access.sql` | suffix exact du fichier |
| 20261212232448 | `pos_cart_draft_client_idempotency` | `20261212232448_pos_cart_draft_client_idempotency.sql` | suffix exact du fichier |
| 20261212232522 | `pos_cart_draft_create_payload_hash` | `20261212232522_pos_cart_draft_create_payload_hash.sql` | suffix exact du fichier |
| 20261212232805 | `pos_atomic_cart_draft_sale_completion` | `20261212232805_pos_atomic_cart_draft_sale_completion.sql` | suffix exact du fichier |
| 20261212233406 | `pos_atomic_cart_draft_owner_replay_guard` | `20261212233406_pos_atomic_cart_draft_owner_replay_guard.sql` | suffix exact du fichier |
| 20261212233646 | `pos_cart_draft_update_replay_safety` | `20261212233646_pos_cart_draft_update_replay_safety.sql` | suffix exact du fichier |
| 20261212235209 | `web_order_private_tracking_token` | `20261212235209_web_order_private_tracking_token.sql` | suffix exact du fichier |
| 20261213001257 | `optimize_rls_identity_lookups` | `20261213001257_optimize_rls_identity_lookups.sql` | suffix exact du fichier |
| 20261213080835 | `demo_product_batch_import` | `20261213080835_demo_product_batch_import.sql` | suffix exact du fichier |
| 20261213081041 | `demo_product_import_private_executor` | `20261213081041_demo_product_import_private_executor.sql` | suffix exact du fichier |
| 20261213081302 | `demo_product_import_sources` | `20261213081302_demo_product_import_sources.sql` | suffix exact du fichier |
| 20261213081852 | `demo_product_import_mbb_urls` | `20261213081852_demo_product_import_mbb_urls.sql` | suffix exact du fichier |
| 20261213083703 | `demo_product_batch_cleanup` | `20261213083703_demo_product_batch_cleanup.sql` | suffix exact du fichier |
| 20261213083704 | `public_storefront_product_metrics` | `20261213083704_public_storefront_product_metrics.sql` | suffix exact du fichier |
| 20261213083738 | `revoke_anon_sale_line_access` | `20261213083738_revoke_anon_sale_line_access.sql` | suffix exact du fichier |
| 20261213085201 | `public_empty_storefront_and_organization_lifecycle` | `20261213090000_public_empty_storefront_and_organization_lifecycle.sql` | suffix exact du fichier; version distante différente du préfixe local |
| 20261213090241 | `restore_archived_organization_memberships` | `20261213090241_restore_archived_organization_memberships.sql` | suffix exact du fichier |
| 20261213110129 | `demo_product_import_mbb_homepage_anchor_urls` | `20261213110000_demo_product_import_mbb_homepage_anchor_urls.sql` | suffix exact ; version distante générée par MCP différente du préfixe local (écart de 129 secondes), SQL appliqué et vérifié |

## Fichier local sans correspondance exacte

| Fichier local | État |
|---|---|
| `20261212213000_membership_requests_multi_org_scope.sql` | Aucun nom distant identique. Candidat possible pour `membership_requests_allow_multi_org_and_validate_decision`, sans preuve de correspondance. Ne pas renommer ni modifier l'historique avant comparaison SQL et schéma. |

## Décision de sécurité

**Baseline globale toujours bloquante : aucune autre migration DDL distante ne doit être exécutée avant la reconstruction d'une baseline reproductible.** Une seule exception contrôlée a été appliquée après audit du code : `demo_product_import_mbb_homepage_anchor_urls`, enregistrée à distance sous la version `20261213110129` et suivie localement par `20261213110000_demo_product_import_mbb_homepage_anchor_urls.sql`. Elle remplace uniquement le corps de la fonction privée d'import pour valider les ancres MBB et la référence fabricant ; aucun changement de table ni de données. Le test rollback-only confirme l'acceptation d'une ancre valide et le rejet d'une référence discordante.

Interdits tant que la baseline n'est pas reconstruite : `supabase db push`, `supabase migration repair`, `supabase db reset`, suppression/renommage arbitraire de fichiers, SQL vides pour les versions manquantes, ou marquage d'une migration comme appliquée sans vérification de ses effets. Le décalage 20261213110000/20261213110129 est documenté et ne doit pas être réparé automatiquement.

Le fichier `supabase/legacy/0001_initial_schema.sql` est un schéma Firebase historique incompatible, pas une baseline.

## Procédure de récupération requise

1. Depuis un environnement opérateur autorisé, vérifier la version de Supabase CLI et s'authentifier avec le compte/projet POS.
2. Sauvegarder la base et l'historique avant toute opération.
3. Extraire uniquement le schéma courant avec `supabase db pull` (sans `db push`) et examiner les fichiers générés.
4. Obtenir les sources des migrations initiales manquantes depuis le poste/auteur qui les a appliquées, ou reconstruire un snapshot de baseline depuis un dump officiel.
5. Comparer tables, colonnes, contraintes, index, fonctions, triggers, policies, grants et extensions ; les noms seuls ne constituent pas une preuve.
6. Vérifier sur une base locale vierge qu'une installation complète reproduit le schéma cible et que les tests SQL passent.
7. Seulement après cette preuve, décider comment normaliser les versions locales sans réécrire l'historique distant.

Le connecteur MCP donne accès au schéma, à l'historique, aux types et aux requêtes de contrôle, mais ne fournit pas ici l'accès CLI/dump nécessaire pour récupérer les sources historiques. La baseline reste **non terminée**.

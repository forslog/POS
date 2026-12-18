# Réconciliation des migrations Supabase

Date de vérification : 13 décembre 2026. Projet : `mevzxtxsctuxmogywwyw` (PostgreSQL 17.12, ACTIVE_HEALTHY).

## Résumé

- Dernière vérification initiale : 72 entrées distantes et 62 fichiers locaux (voir la section d'actualisation en fin de document : les chiffres courants sont 102/92).
- Les versions locales avaient **5 préfixes dupliqués** : `20261212193000` (system_owner_security_boundary, vat_inherited_product_versioning); `20261212194500` (remove_duplicate_inventory_index_and_rls_policy, tax_recompute_product_version); `20261212195000` (pos_cart_draft_fk_indexes, tax_category_lifecycle_recompute); `20261212195500` (pos_cart_draft_session_fk_index, system_owner_tax_configuration_scope); `20261212200000` (harden_keepalive_trigger_function, pos_sale_discount_vat_allocation).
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


## Vérification actualisée — 13 décembre 2026, 19:25 UTC

Cette section remplace les anciens totaux du résumé ci-dessus. Les tableaux historiques précédents sont conservés comme traces de l'analyse initiale ; ils ne constituent pas l'inventaire exhaustif des migrations récentes.

- Historique distant Supabase : **103 entrées** ; aucune version distante dupliquée.
- Fichiers locaux `supabase/migrations` : **93**.
- 93 correspondances exactes ou par suffixe nom/version entre les 103 entrées et les 93 fichiers. Cela ne prouve pas l'équivalence du contenu SQL.
- **10 sources distantes absentes** du dépôt :
- `20261211212100` — `pos_core_schema_and_storage`
- `20261211212229` — `pos_integrity_bootstrap_and_privileges`
- `20261211212325` — `pos_compat_returns_expenses_and_bootstrap`
- `20261211212348` — `lock_down_admin_rpc_and_helpers`
- `20261211212449` — `pos_store_scoped_rls_storefront_and_realtime`
- `20261211212614` — `pos_public_catalog_and_scoped_access`
- `20261211212831` — `pos_updated_at_and_ledger_immutability`
- `20261212190030` — `pending_membership_requests_and_admin_notifications`
- `20261212190052` — `membership_requests_allow_multi_org_and_validate_decision`
- `20261212191404` — `20261212230000_pos_multi_cart_drafts`
- **1 fichier local sans correspondance distante** : `20261212213000_membership_requests_multi_org_scope.sql`.
- **6 préfixes locaux dupliqués** : `20261212193000`, `20261212194500`, `20261212195000`, `20261212195500`, `20261212200000`, `20261213150000`.
- Le nom distant `system_owner_initial_organization_admin_assignment` est présent sous deux versions distinctes ; conserver cette anomalie historique et retrouver les sources avant toute décision.
- 23 noms distants incluent le timestamp local complet ; 69 utilisent un suffixe sans timestamp ou un nom direct. La correspondance de nom ne suffit pas à établir une correspondance de contenu.

### Migrations récentes — correspondance distante / locale

| Version distante | Nom distant | Fichier local candidat |
|---|---|---|
| 20261213112853 | `populate_demo_data` | `20261213130000_populate_demo_data.sql` |
| 20261213113052 | `populate_cleanup_preserve_ledger` | `20261213131500_populate_cleanup_preserve_ledger.sql` |
| 20261213113345 | `populate_cleanup_retry_status` | `20261213132000_populate_cleanup_retry_status.sql` |
| 20261213114012 | `populate_fulfillment_mode_alignment` | `20261213133000_populate_fulfillment_mode_alignment.sql` |
| 20261213114123 | `populate_cleanup_customer_cart_guard` | `20261213134000_populate_cleanup_customer_cart_guard.sql` |
| 20261213114248 | `populate_cleanup_preserve_referenced_orders` | `20261213135000_populate_cleanup_preserve_referenced_orders.sql` |
| 20261213114653 | `populate_suppliers_and_purchases` | `20261213143000_populate_suppliers_and_purchases.sql` |
| 20261213114738 | `populate_supplier_result_counts` | `20261213144000_populate_supplier_result_counts.sql` |
| 20261213114837 | `populate_home_delivery_alignment` | `20261213144500_populate_home_delivery_alignment.sql` |
| 20261213114907 | `populate_customer_cart_guard` | `20261213145500_populate_customer_cart_guard.sql` |
| 20261213114951 | `populate_cleanup_purchase_order_reference_guard` | `20261213150000_populate_cleanup_purchase_order_reference_guard.sql` |
| 20261213115047 | `populate_cleanup_protected_supplier_count` | `20261213150000_populate_cleanup_protected_supplier_count.sql` |
| 20261213115148 | `populate_order_product_reference_guard` | `20261213151500_populate_order_product_reference_guard.sql` |
| 20261213133122 | `populate_explicit_demo_lineage` | `20261213160000_populate_explicit_demo_lineage.sql` |
| 20261213133321 | `populate_cleanup_explicit_lineage` | `20261213161000_populate_cleanup_explicit_lineage.sql` |
| 20261213133534 | `populate_immutable_ledger_lineage` | `20261213162000_populate_immutable_ledger_lineage.sql` |
| 20261213133608 | `fix_populate_ledger_trigger_row_types` | `20261213163000_fix_populate_ledger_trigger_row_types.sql` |
| 20261213144313 | `populate_demo_checkout` | `20261213144313_populate_demo_checkout.sql` |
| 20261213170721 | `public_storefront_inventory_privacy` | `20261213170721_public_storefront_inventory_privacy.sql` |
| 20261213170809 | `critical_security_boundary_hardening` | `20261213170809_critical_security_boundary_hardening.sql` |
| 20261213170828 | `keepalive_policy_timestamp_compat` | `20261213170828_keepalive_policy_timestamp_compat.sql` |
| 20261213171051 | `public_api_table_privilege_hardening` | `20261213171051_public_api_table_privilege_hardening.sql` |
| 20261213171224 | `authenticated_rpc_only_table_writes` | `20261213171224_authenticated_rpc_only_table_writes.sql` |
| 20261213171338 | `remove_dead_public_catalog_policies` | `20261213171338_remove_dead_public_catalog_policies.sql` |
| 20261213172216 | `web_order_demo_checkout_enforcement` | `20261213172216_web_order_demo_checkout_enforcement.sql` |
| 20261213175710 | `20261213190000_correct_system_owner_email` | `20261213190000_correct_system_owner_email.sql` |
| 20261213175855 | `20261213193000_system_owner_registry` | `20261213193000_system_owner_registry.sql` |
| 20261213184426 | `populate_cleanup_empty_count_manual_adjustments` | `20261213184426_populate_cleanup_empty_count_manual_adjustments.sql` |
| 20261213184538 | `populate_cleanup_cancel_operator_owned_empty_stock_count` | `20261213184538_populate_cleanup_cancel_operator_owned_empty_stock_count.sql` |
| 20261213184935 | `populate_cleanup_count_reason_accuracy` | `20261213184935_populate_cleanup_count_reason_accuracy.sql` |
| 20261213193004 | `persistent_supplier_purchase_receipts` | `20261213200000_persistent_supplier_purchase_receipts.sql` (version distante MCP différente du préfixe local) |

### Correctif checkout préparé, non appliqué

Le contrôle live de `public.pos_create_web_order(jsonb)` confirme que la fonction vérifie l'organisation active, puis effectue le replay de `mutation_receipts` sans vérifier `public_storefront_enabled`. Le trigger `private.guard_public_web_order()` protège les nouvelles insertions, mais ne s'exécute pas lors d'un replay idempotent. C'est donc un chemin de contournement réel de la désactivation, limité au rejeu d'une commande déjà créée.

- Correctif non migration : `supabase/patches/checkout_storefront_replay_guard.sql`.
- Test rollback-only : `supabase/tests/checkout_storefront_disabled_replay.sql`.
- Le test doit échouer sur la fonction live pré-correctif et réussir après application du patch. Il n'a pas encore été exécuté.
- Le patch ajoute un contrôle `public_storefront_enabled IS TRUE` immédiatement après le chargement de l'organisation et avant le verrou idempotent / la lecture du reçu.
- Le patch est volontairement hors de `supabase/migrations` et **n'a pas été appliqué**. Après baseline, il devra être converti en migration additive unique et testée sur une base de validation avant production.

### Blocage inchangé

Ne pas lancer `supabase db push`, `migration repair`, `db reset`, ni appliquer le patch checkout avant sauvegarde, récupération des dix sources absentes, snapshot du schéma, réconciliation de contenu et validation d'installation vierge. L'historique distant n'a pas été modifié pendant cette vérification.


### Mise à jour après le chantier fournisseurs / réceptions — 13 décembre 2026, 19:33 UTC

La migration locale `20261213200000_persistent_supplier_purchase_receipts.sql` est présente sur `main` et son application distante est confirmée dans `supabase_migrations.schema_migrations` sous la version `20261213193004`, nom `persistent_supplier_purchase_receipts`. L'historique distant est donc à **103 entrées** et le dépôt à **93 fichiers de migration**. Cette correspondance est documentée ; ne pas renuméroter ni réécrire la version distante.

Le test rollback-only `supabase/tests/purchase_receipt_rpc_workflow.sql` a été exécuté sur la base live et a réussi : création fournisseur, création/replay de bon d'achat, réception partielle, replay de réception, deuxième réception, fermeture de commande, 2 lignes de réception, 2 mouvements append-only et projection stock reconstruite depuis le ledger. Contrôle après rollback : zéro fournisseur, bon d'achat ou réception de test résiduel.

La revue du nouveau SQL laisse les corrections suivantes à préparer dans une migration additive future, sans modifier le fichier historique déjà appliqué :
- `pos_create_purchase_order` et `pos_receive_purchase_order` doivent vérifier explicitement que l'organisation est active et non supprimée. Les helpers `has_store_access` / `has_warehouse_access` vérifient l'accès et l'appartenance, pas l'état de l'organisation.
- `pos_receive_purchase_order` doit vérifier que le magasin et l'entrepôt sont toujours actifs ; actuellement, le PO est verrouillé avant l'autorisation et seul l'accès warehouse est contrôlé.
- Le tableau `items` doit refuser les identifiants de lignes inconnus, les doublons et les objets mal formés. La sélection actuelle `LIMIT 1` ignore les doublons et les éléments non associés au PO.
- La devise `DZD` est codée en dur pour les bons d'achat et mouvements ; utiliser `organizations.currency` (ou la source de devise canonique) pour éviter une incohérence multi-organisation.
- `purchase_order_lines.variant_id` est ignoré lors de la création du PO et `goods_receipt_lines` ne possède pas de `variant_id`, alors que le mouvement de stock conserve cette dimension. La réception perd donc le détail de variante.
- `goods_receipt_lines` n'a pas de lineage démo propre ; si Populate crée des lignes de réception, ajouter un marqueur ou une référence explicite au lot parent et un test de nettoyage.

Sécurité vérifiée sur les trois nouvelles RPC : propriétaires `postgres`, `SECURITY DEFINER`, `search_path` vide, exécution `authenticated=true`, `anon=false`. `goods_receipt_lines` a RLS activé, une policy SELECT scoped, SELECT accordé à authenticated, aucun droit direct INSERT/UPDATE/DELETE.


### Test de régression checkout — exécution pré-correctif

Le test `supabase/tests/checkout_storefront_disabled_replay.sql` a été exécuté sur la base live avant application du patch. Il échoue exactement sur l'assertion attendue `disabled_storefront_idempotency_replay_was_accepted` : après création d'une commande et désactivation du storefront dans la même transaction de test, le replay idempotent retourne encore la commande. La transaction a été rollbackée ; contrôles après exécution : zéro produit TEST-REPLAY, zéro commande de test, zéro client synthétique résiduel. Le test est donc une preuve de régression actuelle, pas un test vert. Il devra passer après application contrôlée du patch.

## Actualisation après audit SQL du 13/12/2026 — HEAD aed37cac

- Historique distant : **103 migrations** (aucune nouvelle migration appliquée pendant cet audit).
- Fichiers locaux : **94**.
- Sources distantes absentes du dépôt : **10**.
- Fichiers locaux sans correspondance distante : **2** :
  - `20261212213000_membership_requests_multi_org_scope.sql` (écart historique déjà documenté) ;
  - `20261213210000_harden_purchase_receipt_and_storefront_replay.sql` (nouveau correctif préparé, non déployé).
- Préfixes locaux dupliqués : **6** (inchangés).
- La nouvelle migration contient les correctifs checkout replay et achats/réceptions. Elle a été exécutée dans une transaction de validation globale sur la base live, avec rollback final. Les tests checkout et achats/réceptions ont réussi. Après rollback, les colonnes ajoutées et les nouveaux corps de fonctions n'existent pas en production.
- Le correctif n'est donc **pas appliqué en production**. Son déploiement reste bloqué par la baseline : récupérer les dix sources distantes manquantes et un snapshot complet officiel, comparer le contenu SQL, puis établir une procédure de migration reproductible. Ne pas lancer `db push`, `migration repair`, `db reset` ou appliquer la migration persistante avant cette étape.
- La validation transactionnelle prouve la syntaxe, la compatibilité avec le schéma courant et les scénarios testés ; elle ne prouve pas encore l'installation depuis une base vierge ni la reproductibilité de la baseline.


## Actualisation après correctifs du 13/12/2026

- Historique distant vérifié : **115 migrations** ; dépôt : **106 fichiers SQL**.
- Dix entrées distantes restent sans source locale identifiable :
  - `pos_core_schema_and_storage`
  - `pos_integrity_bootstrap_and_privileges`
  - `pos_compat_returns_expenses_and_bootstrap`
  - `lock_down_admin_rpc_and_helpers`
  - `pos_store_scoped_rls_storefront_and_realtime`
  - `pos_public_catalog_and_scoped_access`
  - `pos_updated_at_and_ledger_immutability`
  - `pending_membership_requests_and_admin_notifications`
  - `membership_requests_allow_multi_org_and_validate_decision`
  - `20261212230000_pos_multi_cart_drafts`
- Deux fichiers locaux ne correspondent pas directement à un nom distant : `membership_requests_multi_org_scope` et `harden_purchase_receipt_and_storefront_replay`. Une entrée distante historique `system_owner_initial_organization_admin_assignment` est présente sous deux versions.
- Les migrations ajoutées pendant la reprise ont été réalignées sur les versions réellement enregistrées par Supabase :
  - `20261213213356_checkout_storefront_disabled_replay_guard.sql`
  - `20261213213740_purchase_receipt_authorization_and_currency_hardening.sql`
- La correspondance des deux dernières migrations est exacte par version et nom. Cela ne résout pas les dix sources historiques absentes.
- Aucun `migration repair`, `db reset`, reset Auth ou reset Storage n'a été exécuté. Le reset des données d'essai reste autorisé mais bloqué par l'absence de baseline reproductible et de validation isolée.


## Relevé après migrations du 13/12/2026 au soir

- Historique distant : **118 migrations**.
- Fichiers actifs dans `supabase/migrations` : **108**.
- Écart : exactement **10 migrations distantes** sans source locale identifiable ; aucune migration locale active supplémentaire n'est désormais non appariée par nom/version.
- Les deux brouillons locaux non présents dans l'historique distant ont été conservés mais déplacés hors de la file de migrations :
  - `supabase/patches/archive/20261212213000_membership_requests_multi_org_scope.sql` : définitions de fonctions différentes du schéma actuellement déployé ; ne pas appliquer sans réconciliation.
  - `supabase/patches/archive/20261213210000_harden_purchase_receipt_and_storefront_replay.sql` : supersédé par les migrations de checkout et de réception appliquées.
- Les deux migrations les plus récentes sont alignées sur les versions distantes exactes :
  - `20261213214129_manage_customer_account_licenses.sql`
  - `20261213214413_index_demo_and_receipt_foreign_keys.sql`
- Aucun reset, `migration repair` ou `db push` n'a été exécuté. La baseline reste non reproductible tant que les dix sources distantes ne sont pas récupérées ou qu'un dump officiel n'est pas obtenu et rejoué sur une base jetable.


## Correction après alignement des versions exactes (13/12/2026)

Le relevé précédent comptait les noms distincts, pas toutes les entrées de version. Le contrôle final compare désormais exactement `<version>_<name>.sql` à `supabase_migrations.schema_migrations`.

- Historique distant : **118 entrées**.
- Fichiers actifs locaux : **106**.
- Fichiers locaux sans correspondance exacte version + nom : **0**.
- Entrées distantes sans fichier local exact : **12**, soit **11 noms distincts** (car `system_owner_initial_organization_admin_assignment` existe deux fois dans l'historique).
- Les 12 entrées absentes sont : les sept migrations fondatrices, deux migrations membership, les deux versions de la migration d'affectation du premier administrateur, et la migration multi-panier.
- Les 34 migrations à nom simple et 22 migrations dont le nom distant contenait déjà l'ancien préfixe ont été réalignées en une seule opération Git atomique sur `main`. Les fichiers actifs locaux sont maintenant exactement appariés aux versions distantes qu'ils représentent.
- La source d'affectation du premier administrateur reste archivée, car les deux entrées distantes du même nom ne permettent pas d'identifier quelle version correspond au fichier local.
- La baseline demeure non reproductible tant que les 12 entrées manquantes ne sont pas récupérées et rejouées dans un environnement jetable. Aucun reset, repair ou db push n'a été exécuté.


## Reconciliation exacte après les migrations du compte client — 14/12/2026

Contrôle effectué après refetch de main et comparaison stricte du couple version + name entre les fichiers actifs et Supabase :

- Fichiers SQL actifs locaux : **137**.
- Entrées de migration distantes : **149**.
- Fichiers locaux sans entrée distante exacte : **0**.
- Entrées distantes sans fichier local exact : **12**.
- Mismatches de nom pour une version commune : **0**.

Huit fichiers avaient le bon nom de migration mais un préfixe timestamp local différent du timestamp réellement enregistré à distance. Ils ont été renommés sans modifier leur contenu, en réutilisant les mêmes blobs Git :

| Ancien fichier | Version distante retenue |
|---|---|
| 20261214120000_customer_account_owner_and_admin_scope.sql | 20261214093804 |
| 20261214150000_align_customer_account_roles_and_admin_modes.sql | 20261214100416 |
| 20261214153000_scope_account_admin_rls_by_organization.sql | 20261214100558 |
| 20261214160000_revoke_replaced_scoped_account_admin.sql | 20261214100816 |
| 20261214161000_preserve_archived_org_account_quota.sql | 20261214100914 |
| 20261214162000_enforce_single_account_admin.sql | 20261214101001 |
| 20261214163000_customer_account_admin_lifecycle.sql | 20261214103056 |
| 20261214164000_use_suspended_status_for_revoked_account_admins.sql | 20261214103156 |

Commit de renommage : 8ac9b65e4b6714ca042d87e6134355fa349d1d75. Aucun SQL n'a été exécuté, appliqué, réparé ou rejoué pendant cette réconciliation.

Les 12 entrées distantes sans source locale exacte restent historiques et non reconstituées :

1. 20261211212100 — pos_core_schema_and_storage
2. 20261211212229 — pos_integrity_bootstrap_and_privileges
3. 20261211212325 — pos_compat_returns_expenses_and_bootstrap
4. 20261211212348 — lock_down_admin_rpc_and_helpers
5. 20261211212449 — pos_store_scoped_rls_storefront_and_realtime
6. 20261211212614 — pos_public_catalog_and_scoped_access
7. 20261211212831 — pos_updated_at_and_ledger_immutability
8. 20261212190030 — pending_membership_requests_and_admin_notifications
9. 20261212190052 — membership_requests_allow_multi_org_and_validate_decision
10. 20261212190504 — system_owner_initial_organization_admin_assignment
11. 20261212190519 — system_owner_initial_organization_admin_assignment
12. 20261212191404 — 20261212230000_pos_multi_cart_drafts

La correspondance des fichiers actifs récents est désormais exacte, mais la baseline complète demeure non reproductible sans les 12 sources historiques ou un dump officiel vérifié. Ne pas lancer db push, migration repair ou db reset pour supprimer cet écart.


## Relevé exact version + nom — 18 décembre 2026

Le relevé ci-dessous remplace les anciens totaux pour l'état actuel de `main`. La comparaison est faite sur la clé exacte `<version>_<name>.sql`, et non sur le seul suffixe du nom.

- Historique Supabase distant : **168 entrées**.
- Fichiers actifs `supabase/migrations` : **154**.
- Correspondances exactes version + nom : **144**.
- Fichiers locaux sans entrée distante exacte : **10** (ils ont un suffixe de nom présent à distance, mais un timestamp différent).
- Entrées distantes sans fichier local exact : **24**.
- Parmi ces 24 entrées : **10** ont un fichier local au même suffixe de nom avec timestamp différent ; **14** n'ont aucun fichier local de même suffixe.

Les dix écarts timestamp/nom sont :

| Fichier local | Version distante portant le même suffixe |
|---|---|
| `20261215090000_shop_brand_storefront_header.sql` | `20261215080000_shop_brand_storefront_header` |
| `20261217196000_assign_org_store_access_by_email.sql` | `20261217192749_assign_org_store_access_by_email` (plus deux migrations distantes distinctes de hardening/owner guard) |
| `20261217210000_single_organization_store_quotas_and_provisioning.sql` | `20261217200045_single_organization_store_quotas_and_provisioning` |
| `20261217220000_bootstrap_single_org_owner_membership.sql` | `20261217200614_bootstrap_single_org_owner_membership` |
| `20261217230000_backfill_owner_memberships_for_single_org.sql` | `20261217200715_backfill_owner_memberships_for_single_org` |
| `20261217240000_allow_verified_account_owner_membership_bootstrap.sql` | `20261217200738_allow_verified_account_owner_membership_bootstrap` |
| `20261217250000_allow_owner_membership_bootstrap_guard.sql` | `20261217200801_allow_owner_membership_bootstrap_guard` |
| `20261217260000_enforce_single_account_admin_scope.sql` | `20261217200900_enforce_single_account_admin_scope` |
| `20261217270000_reconcile_account_owner_org_memberships.sql` | `20261217201019_reconcile_account_owner_org_memberships` |
| `20261217280000_prevent_license_downgrade_below_register_usage.sql` | `20261217202042_prevent_license_downgrade_below_register_usage` |

Les 14 entrées sans même suffixe local sont les sept migrations fondatrices, les deux migrations de membership, les deux versions historiques `system_owner_initial_organization_admin_assignment`, la migration multi-panier, et les deux migrations supplémentaires `assign_org_store_access_by_email_hardening` / `assign_org_store_access_by_email_owner_role_guard`.

**Décision :** ne pas renommer automatiquement les dix fichiers et ne pas dupliquer le contenu du fichier d'affectation par email sur les trois versions distantes. Les migrations sont des opérations ordonnées, pas des snapshots interchangeables. Il faut obtenir les sources historiques ou reconstruire une baseline complète et prouver les effets de chaque version avant de corriger les timestamps. Aucun `db push`, `migration repair`, `db reset` ni SQL correctif n'a été exécuté pour ce relevé.

## Migrations PostgreSQL locales du Store Server

Les migrations locales du serveur Rust sont une file distincte de `supabase/migrations` et utilisent SQLx :

- Le démarrage normal ne lance pas de DDL. L'installateur exécute explicitement `pos-store-server.exe --migrate-only` avant d'enregistrer la tâche planifiée.
- Le rôle propriétaire/migrateur est séparé du login runtime. Le rôle applicatif `pos_app` est forcé en `NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`; le runner vérifie que le login runtime est non privilégié et lui accorde `pos_app`.
- `/ready` compare maintenant les versions SQLx attendues et appliquées ; toute version inconnue ou migration manquante bloque la readiness.
- La CI rejoue les migrations embarquées sur un PostgreSQL 17 vierge, puis démarre le serveur avec le login runtime et vérifie `/ready`.
- La migration `20261218140000_outbox_claim_leases.sql` ajoute les leases, jetons de claim, reçus distants et horodatages d'acquittement. Son test rollback-only vérifie la reprise d'un lease expiré, l'absence de reprise automatique des conflits, le non-vol d'un lease actif et le rejet d'un jeton de claim obsolète.

La réussite de cette CI prouvera la reproductibilité du schéma local Store Server depuis une base vierge. Elle ne réparera pas les sources manquantes de l'historique Supabase Cloud, qui reste un chantier bloquant distinct.

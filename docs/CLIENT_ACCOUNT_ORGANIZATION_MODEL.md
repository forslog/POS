# POS — Compte acheteur, organisation unique, boutiques et rôles

**Statut :** modèle cible aligné sur `main`; migrations SQL appliquées au projet Supabase connecté.  
**Date de mise à jour :** 17 décembre 2026.  
**Branche :** `main`.

## 1. Hiérarchie métier

```text
FOUNDER / system_owner (éditeur POS)
  └── Compte acheteur + licence
        └── account_owner (propriétaire principal)
              └── ORGANISATION UNIQUE
                    ├── BOUTIQUE A
                    │     ├── Serveur local A (Online / Offline)
                    │     ├── Caisse POS 1
                    │     └── Caisse POS 2
                    ├── BOUTIQUE B
                    │     ├── Serveur local B (Online / Offline)
                    │     └── Caisse POS 3
                    └── Membres et rôles
                          ├── account_admin / admin
                          ├── manager
                          ├── cashier
                          └── courier
```

Le Founder crée le compte acheteur, désigne un utilisateur Auth confirmé comme `account_owner` et attribue la licence. L'Owner est propriétaire du compte et reçoit également le membership `owner` de l'organisation unique lors de son bootstrap. Il ne reçoit jamais le rôle Founder.

Chaque compte acheteur possède exactement une organisation. Les unités multiples d'exploitation sont les boutiques, les caisses POS et les serveurs locaux. Une boutique peut être Online ou Offline ; un serveur local Online continue de servir son réseau de caisses si Internet tombe.

## 2. Rôles et périmètres

| Rôle technique | Dénomination | Périmètre |
|---|---|---|
| `system_owner` | Founder | Plateforme POS : comptes acheteurs, licences et administration globale |
| `account_owner` | Owner | Compte acheteur, organisation unique, boutiques, équipes et délégation des Admins |
| `account_admin` | Admin du compte | Administration déléguée dans l'unique organisation et toutes les boutiques |
| `owner` | Owner organisationnel | Rôle local protégé, lié à l'Owner du compte pour le bootstrap |
| `admin` | Admin | Administration opérationnelle selon permissions et boutiques affectées |
| `manager` | Manager | Gestion opérationnelle limitée aux permissions et boutiques affectées |
| `cashier` | Caissier | Opérations de caisse autorisées |
| `courier` | Livreur | Opérations de livraison autorisées |

L'Owner peut déléguer l'administration du compte. Les membres Admin, Manager, Caissier et Livreur sont affectés à l'organisation unique et aux boutiques autorisées. Les contrôles sont appliqués côté serveur, via RPC/RLS/API, et non uniquement par l'interface.

## 3. Modèle de données et quotas

- `customer_accounts` : un compte commercial acheteur.
- `customer_account_members` : rôles `account_owner` et `account_admin`.
- `organizations.customer_account_id` : relation vers le compte acheteur ; index unique garantissant au plus une organisation par compte.
- `customer_account_licenses.max_organizations` : champ historique conservé pour compatibilité, valeur imposée à `1`.
- `customer_account_licenses.max_stores` : nombre maximal de boutiques actives.
- `customer_account_licenses.max_servers` : nombre maximal de serveurs locaux autorisés.
- `customer_account_licenses.max_registers` : nombre maximal de caisses POS.
- `customer_account_licenses.max_terminals` : nombre maximal de terminaux enrôlés.
- `stores` : boutiques appartenant à l'organisation unique.
- `registers` : caisses rattachées à une boutique et à l'organisation.
- `devices` : terminaux enrôlés dans le périmètre organisation/boutique/caisse.

Les quotas sont contrôlés dans les RPC transactionnels. Le Founder peut modifier les quotas et la validité de la licence. Le compte acheteur ne peut pas augmenter lui-même ses quotas.

## 4. Provisionnement et administration

1. Le Founder crée le compte acheteur pour un utilisateur Auth confirmé.
2. Le compte reçoit automatiquement `account_owner` et une licence avec une organisation, des boutiques, serveurs, caisses et terminaux autorisés.
3. L'Owner crée l'organisation unique. La RPC crée aussi le membership organisationnel `owner` ; l'opération est idempotente et ne crée jamais une deuxième organisation.
4. L'Owner crée plusieurs boutiques via `pos_create_account_store`, sous le quota `max_stores`.
5. L'Owner crée les caisses POS via `pos_create_store_register`, sous le quota `max_registers`.
6. L'Owner peut attribuer ou révoquer l'Admin du compte. Les invitations de rôles opérationnels passent par les RPC d'invitation organisationnelle existants et restent limitées aux boutiques autorisées.
7. Les changements sont audités ; le rôle Owner et les limites de licence sont protégés côté base.

Le mode historique `per_organization` est supprimé. Le compte est en mode `single_admin` uniquement, puisque son organisation est unique.

## 5. Migrations livrées sur main et appliquées

- `20261217210000_single_organization_store_quotas_and_provisioning.sql` : organisation unique, quotas de boutiques/serveurs/caisses/terminaux, RPC Founder v2, création des boutiques et caisses.
- `20261217220000_bootstrap_single_org_owner_membership.sql` : bootstrap idempotent de l'organisation et création du membership Owner.
- `20261217230000_backfill_owner_memberships_for_single_org.sql` : rattachement des Owners existants à leur organisation unique lorsque le membership manquait.
- `20261217240000_allow_verified_account_owner_membership_bootstrap.sql` et `20261217250000_allow_owner_membership_bootstrap_guard.sql` : exceptions strictement bornées aux triggers de protection du rôle Owner pour le bootstrap du compte propriétaire.
- `20261217260000_enforce_single_account_admin_scope.sql` : suppression du mode multi-organisation et normalisation de l'Admin global.
- `20261217270000_reconcile_account_owner_org_memberships.sql` : réconciliation sûre du membership Owner.
- `20261217280000_prevent_license_downgrade_below_register_usage.sql` : empêche la baisse du quota de caisses sous l'usage actif.
- `AuthGate.tsx` : licences Founder par boutiques/serveurs/caisses/terminaux ; l'Owner entre dans le workspace après bootstrap de l'organisation.
- `AccountPanel.tsx` : création de boutiques, caisses et Admin du compte.
- `apps/store-server/src/license.rs` : capacité `max_stores` ajoutée au paquet local, avec lecture rétrocompatible des anciens paquets.
- `database.types.ts` : types des nouvelles colonnes et RPC.

## 6. Vérifications

- Test rollback-only `supabase/tests/customer_account_tenancy.sql` exécuté sur le projet Supabase : PASS. Il vérifie Founder → Owner, une seule organisation, membership Owner, création de plusieurs boutiques, quota boutique, création de caisse, quota caisse, attribution Admin et isolation entre acheteurs.
- Les migrations ont été appliquées avec succès au projet Supabase connecté.
- Le parcours complet QR Owner → serveur local → boutique, la création du registre des serveurs, l'authentification des caisses par l'API Rust LAN et la synchronisation Online/Offline ne sont pas encore livrés. Ils restent un chantier distinct ; ne pas présenter le pairing comme opérationnel.
- CI Rust (formatage, tests et build store-server) : PASS sur le commit des quotas locaux. CI Web/TypeScript : run final à confirmer avant certification complète.
- La recette manuelle sur appareils Windows/Android, scanners QR, réseau LAN coupé et reconnexion Cloud reste requise.

## 7. Politique de données

Ne pas supprimer les données métier historiques ni convertir arbitrairement les organisations qui ne sont pas rattachées à un compte acheteur. La migration bloque explicitement si un compte acheteur possède déjà plusieurs organisations : ce cas doit être réconcilié avant migration, sans fusion automatique des données.

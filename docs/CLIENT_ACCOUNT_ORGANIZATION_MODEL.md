# POS — Modèle de comptes acheteurs, rôles et organisations

**Statut :** modèle validé ; première implémentation SQL et AuthGate déployée sur `main`.  
**Date de mise à jour :** 14 décembre 2026.  
**Branche :** `main`.

## 1. Hiérarchie métier

```text
FOUNDER / system_owner (éditeur de POS)
  └── Compte commercial acheteur
        ├── account_owner (un propriétaire du compte)
        ├── Mode single_admin
        │     └── account_admin (administration de toutes les organisations)
        ├── OU mode per_organization
        │     ├── Organisation A → account_admin A
        │     └── Organisation B → account_admin B
        └── Organisations
              ├── owner (rôle local, distinct de account_owner)
              ├── admin (administrateur local)
              ├── manager
              ├── cashier
              └── courier
```

Le Founder possède la plateforme. Le Account Owner possède le compte commercial client. Un Account Owner n'est ni Founder ni automatiquement Owner local d'une organisation. Un Account Admin est un rôle opérationnel délégué, global au compte ou limité à une organisation selon le mode choisi par le Account Owner.

## 2. Dénominations et périmètres

| Rôle technique | Dénomination affichée | Périmètre |
|---|---|---|
| `system_owner` | Founder | Plateforme entière : provisionnement des comptes, licences et interventions globales |
| `account_owner` | Propriétaire du compte | Un compte commercial : choix du mode admin, création d'organisations et attribution des administrateurs |
| `account_admin` en mode `single_admin` | Administrateur du compte | Toutes les organisations du compte ; création d'organisations dans la limite de licence |
| `account_admin` en mode `per_organization` | Administrateur d'organisation | Une seule organisation affectée ; aucun accès implicite aux autres organisations |
| `owner` | Responsable de l'organisation | Une organisation ; rôle local existant |
| `admin` | Administrateur d'organisation | Une organisation |
| `manager` | Gestionnaire | Une organisation et permissions opérationnelles |
| `cashier` | Caissier | Opérations de caisse autorisées |
| `courier` | Livreur | Opérations de livraison autorisées |

Les rôles compte et les rôles organisation sont deux relations séparées. Un admin local ne reçoit jamais les droits d'un Account Owner. Le Founder reste enregistré dans `private.system_owners`.

## 3. Modèle de données

- `customer_accounts.admin_mode` : `single_admin` ou `per_organization`.
- `customer_account_members` : membres de compte avec rôles `account_owner` et `account_admin`; `organization_id IS NULL` pour un rôle de compte entier et non nul pour un admin limité à une organisation.
- Un seul `account_owner` par compte.
- Un seul admin global par compte en mode `single_admin`.
- Un seul Account Admin par organisation en mode `per_organization`.
- `organizations.customer_account_id` rattache chaque organisation cliente à un seul compte.
- `organization_members` conserve les rôles locaux `owner`, `admin`, `manager`, `cashier`, `courier`.

## 4. Provisionnement et administration

1. Founder crée le compte commercial et désigne un utilisateur Auth confirmé comme `account_owner`.
2. Founder attribue la licence et le quota d'organisations.
3. Account Owner choisit `single_admin` ou `per_organization`.
4. Account Owner crée les organisations dans la limite de la licence.
5. En mode `single_admin`, il attribue un admin global ; celui-ci reçoit un membership admin local dans chaque organisation existante et future.
6. En mode `per_organization`, il attribue un admin distinct à chaque organisation. Cet admin ne reçoit qu'un membership local dans l'organisation choisie.
7. Les RPC serveur vérifient les rôles, le mode et le périmètre ; le frontend ne constitue jamais une barrière d'autorisation.

Un changement de mode est refusé tant que des admins actifs sont attribués. Le propriétaire doit d'abord révoquer ou réattribuer ces admins. L'attribution d'un admin à une organisation en mode `per_organization` remplace l'admin désigné pour cette organisation.

## 5. Sécurité et isolation

- Founder est vérifié exclusivement par `private.system_owners` et `private.is_system_owner()`.
- `private.has_customer_account_role` reconnaît uniquement le propriétaire et l'admin global du compte.
- `private.has_customer_account_organization_role` applique le périmètre organisationnel : propriétaire du compte, admin global, ou admin affecté à l'organisation demandée.
- Les policies RLS des organisations et de leurs memberships appliquent ce périmètre.
- Les données Auth utilisateur (`raw_user_meta_data`) ne sont jamais une source d'autorisation.
- Les RPC `SECURITY DEFINER` utilisent un `search_path` vide, des ACL explicites et vérifient le rôle dans leur corps.
- Les données métier et financières ne sont pas supprimées par un changement de rôle ou une révocation de membership.

## 6. Implémentation déjà déployée

- Migration `20261214120000_customer_account_owner_and_admin_scope.sql` : rôle propriétaire, rôle admin et modes d'administration.
- Migration `20261214150000_align_customer_account_roles_and_admin_modes.sql` : provisioning Founder → Account Owner, création d'organisation, choix du mode et attribution des admins.
- Migration `20261214153000_scope_account_admin_rls_by_organization.sql` : séparation des contrôles de compte entier et de périmètre organisationnel.
- Migration `20261214160000_revoke_replaced_scoped_account_admin.sql` : révocation du membership local de l'ancien admin lors d'un remplacement.
- Migration `20261214163000_customer_account_admin_lifecycle.sql` : liste des admins et révocation contrôlée par le propriétaire.
- Migration `20261214164000_use_suspended_status_for_revoked_account_admins.sql` : utilise le statut `suspended` accepté par la contrainte SQL des membres de compte.
- Migration `20261214161000_preserve_archived_org_account_quota.sql` : les organisations archivées continuent de consommer le quota.
- `src/auth/AuthGate.tsx` : détection du Account Owner, espace de gestion du compte, choix du mode, attribution, consultation et révocation des administrateurs.
- `src/lib/database.types.ts` : colonnes et RPC ajoutées au typage.
- `MembershipAdminPanel.tsx` : libellés français des rôles locaux.

## 7. Vérifications et travail restant

- Le test SQL rollback-only `supabase/tests/customer_account_tenancy.sql` couvre Founder → Account Owner, admin global, admins par organisation, isolation inter-organisations, refus de création par admin scoped et révocation lors d'un remplacement. Il a été exécuté sur le projet Supabase et les fixtures Auth/comptes ont bien été annulées.
- Vérifier le résultat final de CI TypeScript, tests domaine et build Web pour le dernier commit.
- La liste, la révocation globale et la révocation par organisation sont implémentées ; le test rollback-only vérifie qu'un changement de mode devient possible après révocation de tous les admins actifs.
- Vérifier les écrans de gestion de membres, les permissions par rôle et les parcours d'invitation avec les deux modes.
- Revoir les libellés restants dans les écrans et notifications pour que `Founder`, `Propriétaire du compte`, `Administrateur du compte`, `Administrateur d'organisation`, `Gestionnaire`, `Caissier` et `Livreur` ne soient jamais confondus.

## 8. Politique de données

Le Founder existant doit être conservé dans `private.system_owners`. Ne pas restaurer les anciennes données métier après le reset demandé. Ne pas supprimer ou recréer le compte Founder sans instruction explicite. Les changements de rôles et d'administrateurs doivent être additifs, audités et ne doivent pas supprimer les données des organisations.

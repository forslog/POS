# POS — Modèle de comptes acheteurs et d'organisations

**Statut :** spécification validée par le propriétaire produit ; implémentation bloquée par la baseline Supabase.  
**Date :** 13 décembre 2026.  
**Branche :** `main`.

## 1. Hiérarchie métier

```text
FOUNDER / SYSTEM_OWNER (éditeur du logiciel)
  └── Compte commercial acheteur A
        ├── account_admin (administration globale du compte A)
        ├── Organisation A1
        │     ├── admin local
        │     ├── manager
        │     └── cashier / courier
        ├── Organisation A2
        │     └── admin local
        └── Licence A (quota d'organisations et modules)

  └── Compte commercial acheteur B
        ├── account_admin (administration globale du compte B)
        ├── Organisation B1
        └── Licence B
```

Le Founder est le propriétaire du logiciel, pas un Owner métier affecté à chaque organisation. Un acheteur n'acquiert pas la propriété du logiciel : il reçoit un compte commercial, une licence et des droits d'administration sur ses propres organisations.

## 2. Rôles et périmètres

| Rôle | Périmètre | Droits |
|---|---|---|
| `system_owner` / Founder | Plateforme entière | Provisionner les comptes acheteurs, gérer les licences et intervenir globalement |
| `account_admin` | Un compte acheteur | Administrer toutes les organisations de ce compte et en créer dans la limite de licence |
| `admin` | Une organisation | Administrer uniquement cette organisation |
| `manager` | Une organisation | Gestion opérationnelle autorisée |
| `cashier` / `courier` | Une organisation et périmètre opérationnel | Vente ou livraison selon permissions |

Un utilisateur peut cumuler un membership `account_admin` et un ou plusieurs memberships locaux. Ces droits restent deux relations distinctes. Un admin local n'obtient pas automatiquement les autres organisations du compte.

## 3. Modèle de données cible

- `customer_accounts` : compte commercial acheteur, statut, identité légale et métadonnées contractuelles.
- `customer_account_members` : lien `account_id + auth_user_id`, rôle `account_admin`, état, invitation, audit. Aucun champ de métadonnées Auth modifiable par l'utilisateur ne sert à l'autorisation.
- `organizations.customer_account_id` : FK obligatoire vers un compte acheteur pour toute nouvelle organisation. Une organisation appartient à un seul compte.
- `customer_account_licenses` (ou entitlements équivalents) : `account_id`, `plan_code`, `status`, `max_organizations`, `starts_at`, `ends_at`, modules/options, dates d'audit.
- `subscriptions` existant : reste au niveau organisation tant qu'une migration commerciale distincte n'a pas décidé de son rôle. Ne pas l'utiliser implicitement comme quota de compte.

Le schéma final doit tenir compte des contraintes et références existantes avant d'ajouter les clés étrangères ou de modifier `organizations`.

## 4. Provisioning et création d'organisation

1. Le Founder crée ou active le compte acheteur.
2. Le Founder attribue une licence et son quota d'organisations.
3. Le Founder désigne un premier `account_admin` à partir d'un compte Auth confirmé.
4. L'Admin global crée une organisation depuis son espace compte.
5. Une RPC serveur transactionnelle vérifie le membership `account_admin`, l'état du compte et de la licence, verrouille l'entitlement, compte les organisations actives et vérifie le quota.
6. La même transaction crée l'organisation, les rôles et permissions par défaut, le membership `admin` initial et les événements d'audit.
7. Toute création concurrente est sérialisée par verrou sur la licence ; aucune vérification de quota ne doit reposer uniquement sur le frontend.

Une organisation archivée ne doit pas être supprimée physiquement. Sa restauration doit revalider le quota. La politique de comptage des organisations suspendues/archivées sera définie explicitement dans le contrat de licence.

## 5. Autorisation et isolation

- Le Founder est vérifié exclusivement par `private.system_owners` et `private.is_system_owner()`.
- L'accès `account_admin` est dérivé côté serveur depuis `customer_account_members` et le compte parent de l'organisation.
- Le rôle `admin` local continue d'être vérifié via le membership de l'organisation.
- Ne jamais accepter `account_id`, `organization_id`, rôle ou quota fourni par le client comme preuve d'autorisation.
- Créer un RPC de liste des organisations accessibles : union contrôlée entre les organisations des memberships locaux et celles du compte pour lequel l'utilisateur est `account_admin`.
- Adapter AuthGate, le sélecteur d'organisation, les RPC métier, les policies RLS, Storage et Realtime. Un écran masqué ne constitue pas une barrière de sécurité.
- Les RPC `SECURITY DEFINER` doivent avoir un `search_path` vide, des ACL explicites, des contrôles d'identité et de périmètre avant tout verrouillage de lignes métier.
- Les clients e-commerce restent distincts des memberships du personnel.

## 6. Compatibilité avec l'existant

- Ne pas supprimer `private.system_owners` ni remplacer le Founder par un rôle client.
- Ne pas convertir automatiquement les memberships historiques `owner` en `admin`.
- `organizations.owner_uid` existe déjà et est protégé par trigger ; sa signification doit être clarifiée avant migration. Il ne doit pas devenir une source d'autorisation parallèle.
- Les organisations existantes doivent être rattachées à un compte commercial via une table de correspondance explicite et auditée. Aucun rattachement arbitraire.
- Les licences existantes et `subscriptions` doivent être rapprochées sans perte ni changement implicite de facturation.

## 7. Séquence d'implémentation

1. Réconcilier la baseline Supabase et récupérer les sources SQL manquantes.
2. Produire un mapping de toutes les organisations existantes vers les comptes acheteurs, avec validation du Founder.
3. Concevoir une migration additive et une stratégie de retour arrière.
4. Implémenter tables, contraintes, fonctions de provisioning et helpers RLS.
5. Écrire des tests SQL rollback-only : Founder, account_admin multi-org, admin local mono-org, compte B inaccessible depuis A, quota atteint, licence expirée/suspendue, créations concurrentes, restauration et changement de membership.
6. Adapter AuthGate et les écrans Backoffice/Owner, avec pagination des organisations.
7. Exécuter tests complets, build et CI sur un SHA unique, puis recette avec deux comptes réels.

## 8. Blocage actuel

La baseline Supabase est documentée comme non reproductible : 103 migrations distantes, 93 fichiers locaux, 10 sources distantes absentes et 6 préfixes locaux dupliqués au dernier relevé. Aucun `db push`, `migration repair`, `db reset` ou DDL persistante ne doit être exécuté avant la réconciliation. Cette spécification n'est pas une implémentation.


## 9. Politique de réinitialisation de l'environnement de test

Le propriétaire produit a confirmé que toutes les données actuellement présentes dans le projet Supabase sont fictives et jetables, y compris les comptes Auth de test. Il autorise une remise à zéro complète et une recréation des données de test.

Conséquences :
- Aucune donnée métier, aucun compte Auth de test, aucun membership, catalogue, stock, commande, fournisseur ou historique d'essai ne doit être conservé comme contrainte de compatibilité.
- Le reset peut vider les schémas applicatifs, les données Auth de test et les objets Storage de test, après inventaire des ressources concernées.
- La configuration du projet Supabase (URL, clés, provider Google/OAuth, paramètres de plateforme) ne doit pas être supprimée par inadvertance.
- Le compte Founder doit être reprovisionné explicitement après reset via un mécanisme serveur contrôlé. Aucun utilisateur ne doit pouvoir s'auto-attribuer le rôle Founder.
- Le reset n'est pas encore exécuté. Il doit suivre la reconstruction et la validation d'une baseline SQL unique, reproductible et versionnée dans le dépôt.

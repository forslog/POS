# POS — Matrice de recette physique RC — 18/12/2026

Cette recette concerne le binaire Store Server et les clients Windows/Android issus de la release candidate. Elle ne vaut pas homologation commerciale.

## Pré-requis Windows

- PostgreSQL 17 installé et accessible sur la machine serveur.
- Deux rôles de connexion distincts vers la même base :
  - `pos_migrator` : rôle autorisé à créer les rôles applicatifs et exécuter les migrations.
  - `pos_runtime_login` : rôle LOGIN non privilégié ; le migration runner lui accorde le rôle groupé `pos_app`.
- Les variables `POS_STORE_DATABASE_URL` et `POS_STORE_MIGRATION_DATABASE_URL` doivent viser le même hôte, port et base, mais utiliser des logins distincts.
- Le mot de passe migrateur est fourni à l'installateur uniquement pour l'étape de migration ; il n'est pas conservé dans l'environnement de la tâche planifiée.
- Le serveur reste sur `127.0.0.1:8765`. Ne pas configurer d'adresse LAN.

## Scénarios à exécuter

| ID | Scénario | Résultat attendu |
|---|---|---|
| DB-01 | Installation sur base locale vide | Les migrations SQLx s'appliquent une fois ; aucune erreur SQL. |
| DB-02 | Réexécuter `--migrate-only` | Aucun doublon ; migrations déjà appliquées vérifiées par SQLx. |
| DB-03 | Runtime avec login `pos_runtime_login` | Connexion réussie via appartenance `pos_app`, sans privilèges DDL/superuser. |
| DB-04 | `GET /ready` | HTTP 200, `status=ready`, aucune migration inconnue/en attente. |
| DB-05 | URL migrateur identique au runtime | Installation refusée avant exécution SQL. |
| DB-06 | Runtime superuser ou BYPASSRLS | Migration refusée. |
| LAN-01 | Vérifier le bind réseau | Écoute uniquement loopback ; toute adresse non-loopback est refusée. |
| DEV-01 | Demande de pairing locale | Terminal en attente, aucun accès métier avant approbation. |
| DEV-02 | Révoquer un terminal autorisé | L'ancien jeton ne permet plus de requête métier. |
| SYNC-01 | Réserver un lot outbox | Événements pending passent in_flight avec claim token et lease de 120 s. |
| SYNC-02 | Redémarrer avant acquittement | Un lease expiré peut être repris avec un nouveau token. |
| SYNC-03 | Acquitter avec ancien token | Refus ; l'événement reste non acquitté par l'ancien worker. |
| SYNC-04 | Acquitter avec reçu Cloud | Le reçu distant est persisté, lease/token supprimés et état acked. |
| SYNC-05 | Événement en conflit | N'est pas renvoyé automatiquement dans le lot. |

## Limites de la release candidate

- Le listener LAN reste volontairement désactivé : pas de TLS LAN, pas de découverte mDNS/broadcast authentifiée et pas de pairing réseau utilisable en production.
- La registry de terminaux actuelle reste un contrôle local expérimental, pas une identité réseau durable.
- L'Outbox/Inbox et les endpoints de claim sont des primitives locales. Le worker de réplication Supabase Cloud, le mapping événement → tables Cloud, le pull Cloud → LAN, les tombstones, les conflits métier et les tests de coupure bout-en-bout ne sont pas encore validés comme un cycle de synchronisation complet.
- La baseline Supabase Cloud reste non reproductible tant que les sources historiques manquantes et les écarts version/nom listés dans `docs/MIGRATION_RECONCILIATION.md` ne sont pas réconciliés.
- Ne pas ouvrir le port 8765 au LAN et ne pas utiliser cette RC pour des ventes réelles ou une synchronisation multi-postes en production.

## Preuves automatiques attendues

- GitHub Actions : format, tests Rust, build release, replay des migrations sur PostgreSQL 17 vierge, test SQL rollback-only outbox, vérification de `/ready`.
- Release GitHub : APK signé, installateur Windows, ZIP Store Server avec migrations, bundle Web/PWA, SHA256SUMS.
- Les tests d'installation physique, de redémarrage Windows, de réseau réel et d'Android réel restent à exécuter sur les appareils de recette.

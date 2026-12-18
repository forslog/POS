# POS — Matrice de recette physique RC5 — 18/12/2026

Cette recette concerne la release candidate **v1.0.22-rc.5**. Elle ne vaut pas homologation commerciale.

## Release physique publiée

[POS v1.0.22-rc.5 — GitHub Releases](https://github.com/forslog/POS/releases/tag/v1.0.22-rc.5)

- Windows : installateur unifié `POS-Setup-v1.0.22-rc.5.exe`, package MSIX ZIP, package portable ZIP.
- Store Server : `pos-store-server-v1.0.22-rc.5-win-x64.zip` avec migrations.
- Android : `pos-v1.0.22-rc.5.apk`, signé.
- Web/PWA : ZIP et TAR.GZ.
- Intégrité : `SHA256SUMS.txt` est fourni avec la release.
- Les releases RC2 et RC4 sont obsolètes ; installer uniquement RC5.

## Preuves CI / packaging RC5

- CI du commit RC5 : **PASS** — lint, tests TypeScript/domain, build Web, tests Rust, build Android et build Windows.
- Release workflow : **PASS** — build Web/PWA, déploiement Pages, APK signé, Store Server, MSIX, portable Windows, installateur Inno Setup et publication GitHub Release.
- Smoke test Windows automatisé : installation silencieuse réussie ; présence de `ForslogPOSWindows.exe`, `StoreServer/pos-store-server.exe` et du dossier `StoreServer/migrations` ; désinstallation silencieuse réussie et suppression de l'exécutable.
- Vérification des paquets : aucun `iconbrico.png`, `logoBrico` ou `bricoyaici-logo.svg` dans le bundle Web RC5, l'APK ou le paquet portable Windows.
- Branding : icônes Web/PWA, Android, AppX et installateur Windows basées sur le logo fondateur FORSLOG. Le logo Brico Yaïci est forcé sur FORSLOG ; les autres organisations conservent leur logo personnalisé.
- Le logo AppX Windows a été inspecté dans le MSIX ; le paquet portable contient `forslog.ico`.

## Pré-requis Windows

- PostgreSQL 17 installé et accessible sur la machine serveur.
- Deux rôles de connexion distincts vers la même base :
  - `pos_migrator` : rôle autorisé à créer les rôles applicatifs et exécuter les migrations.
  - `pos_runtime_login` : rôle LOGIN non privilégié ; le migration runner lui accorde le rôle groupé `pos_app`.
- Les variables `POS_STORE_DATABASE_URL` et `POS_STORE_MIGRATION_DATABASE_URL` doivent viser le même hôte, port et base, mais utiliser des logins distincts.
- Le mot de passe migrateur est fourni à l'installateur uniquement pour l'étape de migration ; il n'est pas conservé dans l'environnement de la tâche planifiée.
- Le serveur reste sur `127.0.0.1:8765`. Ne pas configurer d'adresse LAN.

## Scénarios à exécuter sur les appareils physiques

| ID | Scénario | Résultat attendu |
|---|---|---|
| DB-01 | Installation sur base locale vide | Les migrations SQLx s'appliquent une fois ; aucune erreur SQL. |
| DB-02 | Réexécuter `--migrate-only` | Aucun doublon ; migrations déjà appliquées vérifiées par SQLx. |
| DB-03 | Runtime avec login `pos_runtime_login` | Connexion réussie via appartenance `pos_app`, sans privilèges DDL/superuser. |
| DB-04 | `GET /ready` | HTTP 200, `status=ready`, aucune migration inconnue/en attente. |
| DB-05 | URL migrateur identique au runtime | Installation refusée avant exécution SQL. |
| DB-06 | Runtime superuser ou BYPASSRLS | Migration refusée. |
| UI-01 | Ouvrir POS Windows après installation | UI chargée, logo FORSLOG, connexion et navigation opérationnelles. |
| UI-02 | Installer APK Android | Installation, lancement et icône FORSLOG visibles. |
| UI-03 | Ouvrir PWA | Logo FORSLOG, catalogue public et navigation opérationnels. |
| UI-04 | Vérifier Brico Yaïci | Le logo de boutique est FORSLOG ; le nom commercial reste Brico Yaïci. |
| UI-05 | Vérifier une autre organisation | Son logo personnalisé reste disponible et affiché. |
| LAN-01 | Vérifier le bind réseau | Écoute uniquement loopback ; toute adresse non-loopback est refusée. |
| DEV-01 | Demande de pairing locale | Terminal en attente, aucun accès métier avant approbation. |
| DEV-02 | Révoquer un terminal autorisé | L'ancien jeton ne permet plus de requête métier. |
| SYNC-01 | Réserver un lot outbox | Événements pending passent in_flight avec claim token et lease de 120 s. |
| SYNC-02 | Redémarrer avant acquittement | Un lease expiré peut être repris avec un nouveau token. |
| SYNC-03 | Acquitter avec ancien token | Refus ; l'événement reste non acquitté par l'ancien worker. |
| SYNC-04 | Acquitter avec reçu Cloud | Le reçu distant est persisté, lease/token supprimés et état acked. |
| SYNC-05 | Événement en conflit | N'est pas renvoyé automatiquement dans le lot. |

## Limites bloquantes — ne pas interpréter la RC comme production

- Le listener LAN reste volontairement désactivé : pas de TLS/mTLS LAN, pas de découverte mDNS/broadcast authentifiée et pas de pairing réseau utilisable en production.
- La registry de terminaux actuelle est locale ; elle hash les jetons et permet leur révocation, mais ne constitue pas encore une identité réseau durable multi-serveur.
- L'Outbox/Inbox et les endpoints de claim sont des primitives locales. Le worker de réplication Supabase Cloud, le mapping événement → tables Cloud, le pull Cloud → LAN, les tombstones, les conflits métier et les tests de coupure bout-en-bout ne forment pas encore un cycle Cloud/LAN complet.
- La baseline Supabase Cloud reste non reproductible tant que les sources historiques manquantes et les écarts version/nom listés dans `docs/MIGRATION_RECONCILIATION.md` ne sont pas réconciliés.
- Les tests d'installation physique, de redémarrage Windows, de réseau réel et d'Android réel restent à exécuter sur les appareils de recette.
- Ne pas ouvrir le port 8765 au LAN et ne pas utiliser cette RC pour des ventes réelles ou une synchronisation multi-postes en production.

# PostgreSQL local — runtime livré et architecture multiposte cible

## État actuel au 19 décembre 2026 (rebasé sur `apps/store-server`)

> **Note historique :** les sections décrivant un runtime Tauri embarqué PostgreSQL 18 limité à `GET /health` (`src-tauri/`) correspondent à une ancienne architecture remplacée. Le runtime local actif dans ce dépôt est le serveur Rust autonome `apps/store-server` configuré par URL PostgreSQL (recette RC5 sur **PostgreSQL 17**).

| Élément | État vérifié dans `main` |
|---|---|
| Serveur local | `apps/store-server` (Rust / Axum) écoutant sur `127.0.0.1:8765` |
| Base PostgreSQL locale | PostgreSQL 17 configuré par URL (`DATABASE_URL`) ; **non embarqué** dans un installateur offline autonome à ce jour |
| Rôles PostgreSQL | Compte migrateur et rôle runtime séparés requis en production |
| Migrations | SQLx applique les migrations versionnées de `apps/store-server/migrations/` |
| Routes HTTP | Santé (`/health`, `/ready`), installation, licence/démo, Auth locale, pairing appareils, caisse/ventes/brouillons/Z, catalogue/scan/stock/inventaire, achats, commandes/COD, rapports, signalétique, sauvegarde/restauration et primitives outbox |
| Authentification locale | Implémentée (Argon2, sessions révocables, scopes organisation/magasin, permissions) |
| Écoute LAN / TLS / mTLS | **Non livré** — le serveur reste strictement lié à `127.0.0.1:8765` |
| Synchronisation Supabase | Primitives Outbox/Inbox avec leases présentes ; worker push/pull bout-en-bout **non livré** |
| Clients desktop | React Native Windows (`apps/desktop-react-native`) branché ; WinUI 3 (`apps/desktop-winui`) en cours de migration |
| Installateur EXE unique offline | **Objectif ouvert** : embarquement de PostgreSQL 17 et de tous les prérequis non démontré |

---

## Archive historique (13 décembre 2026 — ancienne architecture Tauri)

Les sections ci-dessous sont conservées uniquement pour traçabilité de l'ancien prototype `src-tauri/` (superseded par `apps/store-server`).

| Élément | État historique vérifié |
|---|---|
| PostgreSQL local | PostgreSQL 18 provisionné au démarrage par `postgresql_embedded` |
| Données durables | Répertoire de données sous le dossier local de l'application ; installation non temporaire |
| Identité installation/serveur | UUID persistant dans `installation-identity.json`, validation stricte |
| Secrets SQL | Secrets générés et conservés dans le dossier local `secrets` |
| Rôles PostgreSQL | Compte administrateur pour migrations et rôle runtime non privilégié |
| Migrations | SQLx applique les migrations versionnées au démarrage |
| API Rust | Axum écoute uniquement sur `127.0.0.1:8765` |
| Route HTTP | `GET /health` uniquement |
| Authentification locale | Non implémentée |
| API métier ventes/stock/paiements/retours | Non implémentée |
| Écoute LAN / pairing / TLS | Non implémentés |
| Service Windows indépendant | Non implémenté ; le runtime est supervisé par le shell Tauri |
| Sauvegarde/restauration automatisée | Non implémentée et non certifiée |
| Synchronisation Supabase | Pas de protocole de réplication POS complet livré |

**Conséquence :** dans l'architecture actuelle (`apps/store-server`), les routes métier existent sur loopback, mais l'ouverture LAN/TLS, le worker Cloud sync complet et l'installateur unique embarquant PostgreSQL 17 restent à livrer et valider.

## Portée réelle par plateforme

- **Windows desktop (Tauri)** : c'est la seule cible qui démarre actuellement le runtime PostgreSQL embarqué depuis `src-tauri/src/lib.rs`. Le pipeline Windows compile l'application et produit un installateur NSIS.
- **Android (Capacitor 8)** : l'APK CI est construit avec Capacitor/Gradle à partir du frontend Web. Ce workflow ne compile pas le crate Tauri/Rust et ne démarre donc pas `postgresql_embedded`, Axum ou la base PostgreSQL locale. L'APK Android actuel n'est pas encore un terminal POS local-first connecté au serveur LAN.
- **Web/PWA** : aucun runtime PostgreSQL local n'est démarré dans le navigateur ; les parcours Web utilisent les services cloud autorisés.
- **iOS** : aucune cible ni recette n'est déclarée livrée.

Il faut conserver cette distinction dans les notes de version : « APK Android généré » signifie que le conteneur Capacitor est compilé, pas que le client Android LAN/local-first est fonctionnel.

## Runtime actuellement implémenté

Au démarrage Tauri, `run_local_runtime` :

1. crée le répertoire de données de l'application ;
2. charge ou crée l'identité persistante de l'installation ;
3. charge ou crée les secrets PostgreSQL locaux ;
4. configure PostgreSQL 18 sur `127.0.0.1:5433`, avec données persistantes ;
5. démarre PostgreSQL ;
6. crée la base si nécessaire ;
7. provisionne le rôle applicatif sans privilèges superuser, création de base, création de rôle ni bypass RLS ;
8. exécute les migrations SQLx avec le compte administrateur ;
9. ouvre un pool applicatif restreint ;
10. démarre Axum sur `127.0.0.1:8765`, avec la seule route `GET /health`.

Le port PostgreSQL n'est pas exposé au LAN. L'API HTTP n'écoute pas sur une interface réseau. Le shell Tauri demande l'arrêt du runtime à la fermeture de l'application.

## Séparation des rôles SQL

- Le compte administrateur local est réservé au provisionnement et aux migrations.
- Le rôle runtime applicatif reçoit uniquement `CONNECT`, `USAGE` sur le schéma et les droits explicitement accordés par les migrations.
- Le provisionnement au redémarrage ne révoque pas les grants de tables appartenant aux migrations.
- Les routes futures ne doivent jamais construire du SQL avec des identifiants/valeurs non validés ni exposer les identifiants PostgreSQL au frontend.

## Architecture cible multiposte

### Poste hôte Windows

- PostgreSQL local durable, accessible uniquement au service Rust sur loopback.
- API Rust comme seul accès applicatif à la base.
- Service Windows supervisé, démarrage automatique, arrêt propre, logs et readiness métier.
- Sauvegardes chiffrées, rétention configurable, restauration vérifiée et contrôle d'intégrité.
- Pare-feu limité à l'API LAN authentifiée ; jamais de port PostgreSQL ouvert au réseau.

### Clients Windows et Android

- Les clients utilisent l'API Rust LAN ; ils ne reçoivent aucun identifiant SQL.
- L'identité du terminal et celle de l'utilisateur sont authentifiées séparément.
- Le serveur vérifie à chaque requête le tenant, le magasin, le rôle et les permissions depuis une session vérifiée côté serveur.
- Les clients ne peuvent pas choisir librement un `organization_id` ni s'attribuer un rôle.
- En cas d'indisponibilité du serveur hôte, les clients ne basculent pas silencieusement vers une autre base ou vers Supabase pour enregistrer une vente.

### Monoposte

Le shell Tauri appelle la même API locale sur loopback. Les opérations métier devront emprunter les mêmes routes et transactions que les clients LAN ; aucun chemin de persistance parallèle ne sera ajouté.

## Séparation Supabase / POS local

- Web/PWA/e-commerce : Supabase Auth, PostgreSQL, RLS, Storage et Realtime.
- POS en magasin : PostgreSQL local via l'API Rust.
- Chaque organisation peut configurer son propre projet Supabase ou désactiver la synchronisation cloud.
- Supabase indisponible ne doit pas bloquer une opération locale déjà autorisée.
- Les commandes distantes restent en attente jusqu'à acceptation et réservation par le POS local.
- Realtime sert aux notifications, pas à la réplication transactionnelle.
- Une outbox locale n'est acquittée qu'après commit durable du destinataire distant.
- Les ventes, paiements et mouvements de stock ne sont jamais résolus par last-write-wins.

## Contrat de sécurité à respecter avant toute route métier

1. Vérifier un jeton Supabase côté Rust auprès d'un endpoint Auth officiel ; ne jamais décoder seulement le JWT et lui faire confiance.
2. Vérifier l'appartenance active à l'organisation et les permissions avec le JWT de l'utilisateur ; ne jamais utiliser une clé service-role dans le client.
3. Émettre un ticket de session local opaque, à durée limitée, révocable et lié à l'utilisateur, à l'installation, à l'organisation et aux scopes autorisés.
4. Le client ne peut pas modifier le tenant ou les permissions en changeant le payload HTTP.
5. Une session hors ligne ne peut être réutilisée qu'après une authentification initiale vérifiée, avec cache local chiffré, durée bornée et stratégie de révocation explicite.
6. Protéger les routes LAN par TLS ou mécanisme d'appairage cryptographique avant d'ouvrir l'écoute réseau.
7. Appliquer limites de débit, taille maximale, validation stricte, idempotence, audit et transactions SQL.
8. Ne jamais exposer de route COD/refund/checkout tant que les contrôles d'autorisation, d'intégrité et de concurrence ne sont pas démontrés.

## Ordre de livraison restant

1. Concevoir et implémenter le pont d'authentification Supabase → session Rust locale, puis ses tests de jetons invalides/expirés, membership retiré, tenant falsifié et révocation.
2. Définir les scopes de permissions et le modèle d'appairage des appareils.
3. Ajouter une première API métier minimale et transactionnelle, en commençant par les opérations locales les plus simples ; pas de route de mutation avant l'authentification.
4. Implémenter ventes, paiements, ledger stock, retours et outbox dans des transactions locales.
5. Ajouter synchronisation Inbox/Outbox idempotente et tests de reprise après panne.
6. Ajouter l'accès LAN, TLS, service Windows et clients Android/Windows.
7. Ajouter sauvegarde/restauration et tests de récupération.
8. Tester concurrence, crash, redémarrage, panne Internet, hôte indisponible et absence de double écriture.
9. Publier une release avec binaires et checksums après validation CI et recette réelle.

## Références code

- `src-tauri/src/local_runtime.rs` : provisionnement PostgreSQL, rôles, migrations, Axum et arrêt.
- `src-tauri/src/installation_identity.rs` : identité persistante d'installation.
- `src-tauri/src/server_role.rs` : évaluation descriptive des annonces de serveurs ; elle ne constitue pas un protocole de fencing/lease.
- `src-tauri/src/cod.rs` : service transactionnel COD isolé ; il n'est pas encore exposé par HTTP.
- `src-tauri/migrations/` : schéma local initial et migrations métier locales.

## Validation

Les builds CI ne remplacent pas les tests de runtime sur une machine Windows vierge. Avant de déclarer le moteur opérationnel, il faut vérifier installation, premier démarrage, redémarrage, conservation des données, migration, arrêt propre, restauration et absence de processus PostgreSQL orphelin.

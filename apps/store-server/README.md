# POS Store Server

Independent Rust process for a store installation, separate from all graphical clients.

## Current milestone

- Standalone Axum binary.
- PostgreSQL connection configured outside the UI process.
- Liveness endpoint GET /health and database readiness endpoint GET /ready.
- Local outbox counters at GET /api/v1/sync/status.
- Graceful shutdown with a final demo-runtime checkpoint.
- Local demo trial runtime persisted to `POS_DEMO_STATE_PATH`, checkpointed every 10 seconds and on graceful shutdown. By default, server state is stored in a stable platform data directory: `%PROGRAMDATA%/Forslog/POS` on Windows, `$XDG_STATE_HOME/forslog-pos` when configured, or `$HOME/.local/state/forslog-pos` on Unix. `POS_STORE_DATA_DIR` overrides the directory; individual `POS_DEMO_STATE_PATH`, `POS_DEVICE_REGISTRY_PATH` and `POS_INSTALLATION_STATE_PATH` overrides remain available. State is no longer tied to the process working directory. The 15-day period is calendar time and continues while the host is powered off.
- The persisted start timestamp and last-observed time floor are used with a monotonic clock anchor while the process runs. This prevents a simple wall-clock rollback during one process lifetime and avoids moving behind the last persisted timestamp after restart; it is not tamper-proof secure storage.
- Legacy state files are migrated once while preserving the elapsed runtime already recorded. Downtime before that migration cannot be reconstructed because the old format did not record timestamps.
- `GET /api/v1/demo/status` returns `not_started`, `active` with `remaining_seconds`, or `expired`.
- `POST /api/v1/demo/start` starts the 15-calendar-day trial once and persists its timestamp before confirming success.
- Existing business API routes are grouped behind a demo-entitlement middleware. The current `/api/v1/sync/status` route returns HTTP 423 (`DEMO_NOT_STARTED`) until a trial is started and HTTP 423 (`DEMO_EXPIRED`) after expiry; health/readiness and demo status/start remain reachable for activation and diagnostics.
- Add every future business route to the `business_routes` router in `main.rs` so it inherits the expiry gate.
- Plain HTTP is restricted to loopback. LAN binding is rejected until TLS listener, pairing and device identity are implemented.

## Run

Set POS_STORE_DATABASE_URL to the local PostgreSQL connection string and run:

    cargo run --manifest-path apps/store-server/Cargo.toml

Optional POS_STORE_BIND defaults to 127.0.0.1:8765. `POS_STORE_DATA_DIR` can pin the persistent data directory explicitly for a Windows service installation. Do not expose this process to the LAN yet. Set POS_LOCAL_ADMIN_TOKEN to a randomly generated secret of at least 32 characters to unlock local device-list/approve/revoke endpoints; without it, those administrative endpoints fail closed with HTTP 503. Send the value only in the x-pos-admin-token header from a trusted local administration surface. The pairing-request endpoint remains separate and does not grant access. The extracted SQL migrations are stored under `apps/store-server/migrations`. They are not yet automatically applied at startup; migration execution and upgrade/backup policy must be implemented and tested before enabling them on a live store.

## Important demo-runtime limitations

The JSON state file is ordinary local storage, not hardware-backed or cryptographically rollback-resistant. A failed checkpoint preserves the in-memory time anchor. This milestone does not provide TPM binding, secure anti-rollback, comprehensive route enforcement for business endpoints that have not yet been implemented, LAN session revocation, import/export recovery endpoints, commercial QR/PIN activation, or the web/native header countdown. The policy explicitly keeps DataRecovery outside the expiry lockout, but no recovery endpoint is wired yet. The expiry gate currently covers the existing sync-status business API only. The current server remains loopback-only. Do not treat the demo lockout or commercial license activation as production-complete until these controls and their negative tests are delivered.

## Planned responsibilities

This process will be the sole LAN gateway and Supabase synchronization worker for product/catalog updates, stock quantities, notifications, delivery tracking and license refresh/validation. LAN clients must call this API; they must not connect directly to PostgreSQL or Supabase for store operations.


## Portage transactionnel — prérequis de sécurité identifiés

Les migrations cloud `20261212135848_pos_transactional_register_and_sales.sql`, `20261212140410_pos_transactional_product_catalog.sql` et `20261212140544_pos_transactional_stock_adjustment.sql` définissent déjà des opérations atomiques (ouverture/fermeture de caisse, finalisation vente, catalogue et mouvements de stock), avec contrôle organisation/magasin, rôles, verrouillage et idempotence. Elles sont toutefois des RPC Supabase : elles appellent `auth.uid()`, `organization_members.firebase_uid` et le contexte JWT Supabase. Elles ne sont pas directement exécutables par le PostgreSQL local du serveur.

Avant de les porter, le serveur local doit posséder son propre modèle d'identité/session de poste + utilisateur, son mapping organisation/magasin, ses rôles/scopes et une couche de migrations locale versionnée. Les opérations métier doivent être réécrites en transactions SQL locales à partir des mêmes invariants métier, et non exposées comme proxy des RPC cloud. Les tests doivent couvrir isolation multi-tenant, refus sans session, rôle/scopes, concurrence caisse/stock, idempotence et reprise après crash. Aucun changement Supabase ni schéma local n'est appliqué par cette étape d'audit.


## Comptes locaux, identité cloud facultative et administration

Le compte utilisateur local est autonome : sa création, son authentification et son utilisation ne dépendent ni d'Internet ni de Supabase Auth. Un administrateur local autorisé peut créer un utilisateur avec identifiant, mot de passe, nom, rôle et périmètres organisation/magasin. Un compte peut rester local pendant toute sa durée de vie.

Le rattachement cloud est facultatif et peut être effectué à la création ou plus tard. Les méthodes acceptées sont Google Sign-In et compte cloud e-mail/mot de passe, y compris le rattachement d'une identité cloud existante. La liaison exige une authentification cloud réellement vérifiée ou un code de liaison à usage unique délivré après cette authentification ; aucune correspondance automatique par nom, e-mail ou téléphone. Le compte local et son secret local restent distincts des identifiants cloud.

Cycle de vie et opérations d'administration à fournir :
- création locale hors ligne et connexion locale ; compte cloud facultatif (Google ou e-mail/mot de passe) et liaison/déliaison ultérieure ;
- changement de mot de passe avec session valide ; récupération cloud par e-mail lorsque le cloud est joignable ; procédure locale de récupération/réinitialisation par administrateur autorisé lorsque le magasin est hors ligne ;
- modification des informations de profil, rôle et périmètres, avec contrôle d'autorisation côté serveur et journal d'audit ;
- révocation de toutes les sessions locales, désactivation/réactivation du compte, déliaison cloud et suppression logique contrôlée ;
- suppression/désactivation d'une identité cloud via le flux cloud approprié et autorisé, sans prétendre qu'une révocation cloud est une suppression locale ;
- conservation des références d'auteur dans les ventes, paiements, mouvements de stock et audits. La suppression d'un utilisateur ne supprime jamais l'historique métier ;
- traitement idempotent des liaisons en attente, reprise après coupure, conflits explicites et aucune perte d'événements locaux.

Règles de sécurité : mots de passe locaux hachés avec Argon2id ; jetons de session opaques et stockés hashés ; secrets Google/cloud jamais stockés dans le profil local ; permissions et périmètres vérifiés par Rust à chaque opération ; suppression logique et anonymisation contrôlée plutôt que suppression en cascade des références historiques. La réinitialisation locale hors ligne est réservée à un administrateur autorisé et doit révoquer les sessions de l'utilisateur.

**État réel au 16/12/2026 :** seule une table de sessions expérimentale existe dans une migration historique sous src-tauri/migrations ; elle ne comporte pas encore de table utilisateurs, de relation tenant/magasin, ni de flux de connexion/création/liaison. Le serveur Rust indépendant n'expose aucune API de gestion de comptes. Toutes les fonctions listées ci-dessus sont des exigences validées, pas des fonctions livrées.


### Création des comptes par un administrateur et attribution des rôles

La création d'un compte utilisateur est réservée à un administrateur authentifié disposant de la permission de gestion des utilisateurs, dans son périmètre organisation/magasin. Depuis l'interface d'administration, il crée le compte local (nom, identifiant, mot de passe initial ou invitation), choisit un rôle prédéfini, attribue uniquement les magasins autorisés et peut ajuster les permissions dans les limites de son propre niveau d'autorité. Le compte est utilisable immédiatement hors ligne. Le système doit imposer un changement du mot de passe initial à la première connexion lorsque l'administrateur l'a défini.

Les rôles existants du domaine POS sont la base de la matrice (Owner, Manager, Cashier et autres rôles effectivement déclarés dans StaffRole) ; ne pas inventer de rôles techniques ni donner implicitement les droits Owner. La création d'un Owner ou l'élévation de privilèges est réservée à un Owner autorisé et doit être auditée. Chaque compte possède une appartenance d'organisation et un ou plusieurs périmètres de magasin. Le serveur Rust vérifie l'autorité du créateur, le rôle, les permissions et les scopes à chaque requête ; masquer un bouton dans l'interface ne constitue jamais un contrôle d'accès.

L'écran d'administration doit permettre de modifier le rôle/périmètre, désactiver/réactiver le compte, révoquer ses sessions et déclencher une réinitialisation locale. Toute action sensible est journalisée avec acteur, cible, horodatage et résultat. **Statut : exigence validée ; aucune API/écran de gestion de comptes n'est encore livrée.**


## LAN server/client election (planned, not enabled)

See docs/LAN_SERVER_ELECTION.md for first-install discovery, explicit client pairing, conflict alerts when two independent servers meet, safe data migration and split-brain protection. The current server intentionally remains loopback-only until authenticated discovery, TLS, device identity, pairing, revocation and fencing are implemented and tested. A negative discovery result is never proof that no server exists.

## Algeria fiscal profile (planned, not implemented)

See docs/fiscal/ALGERIA_DZA_2026.md for the Algeria 2026 profile requirements, DZD defaults, tax-regime selection, VAT applicability, IFU treatment, article 51 bis safeguards and immutable fiscal snapshots. This is not a claim of fiscal certification or delivered country compliance.

## Approved POS devices (first implementation)

The local store server now persists a device registry in `POS_DEVICE_REGISTRY_PATH` (default `pos-devices.json`). A terminal can request pairing with `POST /api/v1/devices/request`; it remains pending and receives no business access. A local operator can inspect `GET /api/v1/devices`, approve with `POST /api/v1/devices/approve`, and revoke with `POST /api/v1/devices/revoke`. Approval returns a random opaque bearer credential once; only its SHA-256 digest is persisted. Business API requests must include `x-pos-device-id` and `Authorization: Bearer <credential>`. Revocation invalidates the credential immediately.

**Security boundary:** the server still rejects non-loopback binds. The local admin API now fails closed unless a strong local admin token is configured, but this is not yet a LAN-ready administrator UI or authenticated TLS protocol. Do not change the bind restriction or expose these endpoints on a LAN until TLS, a protected administrator approval surface, rate limiting, audit events, and end-to-end tests are delivered. This first slice is device authorization only; it does not replace local user login or role authorization.


## Device credential verification hardening — 16/12/2026

- Device bearer-token digests are now compared with a fixed-length, constant-time byte comparison rather than an early-exit string equality check.
- Added a regression test for valid credentials, modified credentials, and wrong-length values.
- This hardens credential verification only; it does not make the pairing/admin API safe to expose on a LAN. The listener remains loopback-only until an authenticated administrator surface, TLS, client credential storage, and end-to-end revocation tests are complete.


## Local administration API hardening — 16/12/2026

- Added POS_LOCAL_ADMIN_TOKEN (minimum 32 characters) for device list/approve/revoke endpoints.
- The secret is compared without early-exit byte comparison and is never returned by the API.
- If the secret is not configured, administrative routes return HTTP 503; a missing or incorrect header returns HTTP 401.
- Pairing requests remain a separate endpoint and never grant device access.
- Registry last-seen telemetry no longer forces a JSON disk rewrite on every business request.
- The server remains loopback-only. This is an interim local admin gate, not a substitute for TLS, a protected native admin UI, rate limiting, audit logging and E2E tests.


## Device lifecycle administration — 16/12/2026

- Added protected local-admin endpoints: `POST /api/v1/devices/rename`, `/disable`, and `/reactivate`.
- Renaming validates a non-empty display name of at most 80 characters.
- Disabling immediately removes the credential digest and increments the credential generation. A disabled or revoked device can only return to Pending through explicit administrator reactivation; it must then be approved again to receive a new one-time credential.
- Approval now accepts Pending devices only, preventing an accidental repeat approval from silently rotating an active credential.
- Registry records append device lifecycle audit events (timestamp, local-admin actor marker, action, device ID) in the same persisted JSON document.
- This is a local-loopback interim control plane. The actor marker is not a real named administrator identity, the audit log is not tamper-evident, and the JSON registry is not safe for multiple server processes. TLS, a native admin UI, client-side secure credential storage, rate limiting, durable tamper-resistant audit, and E2E tests remain mandatory before LAN exposure.

- Protected audit read endpoint: `GET /api/v1/devices/audit` returns the persisted lifecycle events to the local administrator.


## Device administration audit and route tests

The protected local-admin API also exposes `GET /api/v1/devices/audit`. It returns the persisted device lifecycle events and requires the same `x-pos-admin-token` header as the other administration routes. The audit actor is currently the generic `local_admin_token` marker, and the JSON log is not tamper-evident.

Router-level regression tests cover the fail-closed behavior when `POS_LOCAL_ADMIN_TOKEN` is absent (HTTP 503), rejection of missing/incorrect admin credentials (HTTP 401), successful access with the configured token, and the separation of the unauthenticated loopback pairing-request endpoint (HTTP 202). These tests are added to CI; their result must be checked on the resulting workflow run before treating them as verified.

The loopback-only bind restriction remains mandatory. These tests do not establish LAN readiness, TLS, client credential storage, rate limiting, named administrator identity, or end-to-end revocation.


## Atomic persistence of device lifecycle changes

Device approval, revocation, disable/reactivate, rename, and pairing requests are now applied to a cloned candidate registry. The candidate is written and synced to the temporary file, then atomically replaces the registry file; only after that succeeds is the candidate published in memory. A failed write therefore does not leave a credential newly active in memory without a durable record, nor does it clear a credential in memory while leaving the old authorization on disk to reappear after restart.

A regression test deliberately makes the registry parent path unwritable (a regular file) and verifies that failed approval remains Pending and failed revocation leaves the prior credential valid in both memory and the last durable file.

**CI verification:** on commit `d2438fa1f0bce6fe1c8d8feadd49a4914f73e23d`, the dedicated store-server workflow passed formatting, tests, and optimized Release build. Compiler warnings about the not-yet-wired license module remain non-fatal; this is not evidence that signed licensing is integrated into business-route enforcement.


## Digital signage — API de configuration locale

Migration : apps/store-server/migrations/20261216190000_digital_signage_config.sql. Elle crée une configuration locale singleton avec révision optimiste et journal d'audit.

Routes Signage protégées par `signage.view` / `signage.manage` côté serveur :
- Session du personnel : poste appairé + session active + `x-pos-organization-id` et `x-pos-store-id` obligatoires ; les permissions sont vérifiées dans le périmètre organisation/magasin.
- Owner et Admin : consultation et administration (`signage.view` + `signage.manage`).
- Gérant : consultation en lecture seule (`signage.view`) ; toutes les commandes de modification sont refusées.
- Vendeur/Caissier, Livreur et comptes clients : aucun accès Signage.
- `POST /api/v1/signage/simulate` est une opération de consultation ; les autres POST/PUT/DELETE nécessitent `signage.manage`.
- `POS_LOCAL_ADMIN_TOKEN` reste un accès d'administration locale de secours via `x-pos-admin-token` ; les secrets ne sont jamais transmis aux clients non autorisés.

Une révision obsolète renvoie HTTP 409 ; une configuration invalide renvoie HTTP 422. Configuration et audit sont écrits dans la même transaction. La migration doit être appliquée avant utilisation. Le serveur reste loopback-only. Le lecteur WPF natif et les routes locales de lecture sont fournis dans `apps/signage-player` et `src/signage_media.rs`. La détection est basée sur les écrans Windows actifs ; l’identité matérielle persistante des moniteurs reste à finaliser.

### Import des médias

Définir `POS_SIGNAGE_MEDIA_DIR`, y déposer des fichiers JPEG, PNG, WebP ou MP4 (200 Mo maximum chacun), puis appeler `POST /api/v1/signage/media/import` (ou le bouton « Importer le dossier » de la console). Le codec des vidéos n'est pas vérifié.


## Lecteur d'affichage natif Windows

Le paquet de release Store Server embarque désormais le player WPF `apps/signage-player` et son runtime .NET 8 autonome. `install-windows.ps1` installe les deux composants, enregistre leurs tâches de démarrage utilisateur et lance le player supervisé. Le player continue à interroger le serveur loopback et reprend la dernière configuration valide hors ligne. La désinstallation du Store Server arrête et retire les binaires du player, mais préserve son cache média, son état de reprise et ses journaux.

Le ZIP autonome `pos-signage-player-*-win-x64.zip` reste disponible pour mettre à jour/réinstaller uniquement le player. Son installateur utilise le même dossier et la même tâche planifiée que l'installation intégrée.

Lancement PowerShell depuis le dépôt :

```powershell
dotnet run --project apps/signage-player -c Release
```

Le serveur doit écouter sur loopback et la migration signage doit être appliquée. Les sélecteurs `primary` et `any_secondary` sont résolus sur les écrans Windows actifs. Le sélecteur `device_path` est actuellement rapproché du nom GDI `\\.\DISPLAYn`, qui peut changer après reconnexion d'un écran. Le son des vidéos reste désactivé dans cette première version ; la compatibilité MP4 dépend des codecs Windows installés.

## Tickets POS suspendus — persistance par caissier

Les tickets en cours/suspendus sont stockés dans PostgreSQL dans `pos_local_ticket_drafts`. L'accès est limité côté serveur à l'utilisateur authentifié, à son organisation et au magasin autorisé. Les écritures utilisent une révision optimiste ; une modification concurrente obsolète reçoit HTTP 409. Les brouillons ne sont pas des ventes fiscales : une vente finalisée reste enregistrée dans le flux des ventes, et le brouillon correspondant est supprimé après finalisation.

Les migrations locales PostgreSQL sont intégrées au binaire Store Server via SQLx. L'installateur Windows exécute `pos-store-server.exe --migrate-only` avant de démarrer le serveur. Les deux connexions doivent viser exactement le même hôte, port et base, avec deux rôles de connexion distincts :

- `POS_STORE_DATABASE_URL` : compte de connexion runtime dédié ; le migration runner valide ses attributs de sécurité et lui accorde automatiquement l'appartenance au rôle applicatif `pos_app`. Le rôle groupé `pos_app` est forcé en `NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`.
- `POS_STORE_MIGRATION_DATABASE_URL` : compte séparé autorisé à créer/mettre à niveau le schéma et le rôle applicatif.

L'installateur valide la cible PostgreSQL et les noms des rôles sans afficher leurs secrets. Il conserve uniquement l'URL runtime dans l'environnement utilisateur Windows. L'URL du rôle de migration est utilisée pendant l'installation, puis supprimée de l'environnement du processus et n'est jamais persistée pour la tâche planifiée. Ne transmettez jamais les identifiants de migration aux clients POS. Protégez le compte Windows et ses variables d'environnement comme des secrets.

Si la migration échoue, l'installation s'arrête et le serveur n'est pas démarré. Après une mise à niveau, vérifiez l'état de préparation du serveur et testez la reprise d'un ticket avec le même caissier et le même magasin. La migration doit encore être exécutée et vérifiée sur chaque base client réelle ; le succès du build CI ne prouve pas qu'une base de production a été migrée.



## Outbox local — leases et acquittements

Les événements métier sont insérés dans `pos_outbox_events` dans la même transaction que la mutation locale. Le claim passe les événements `pending` en `in_flight`, crée un `claim_token` aléatoire et réserve le lot pendant 120 secondes. Un worker peut reprendre un événement `in_flight` uniquement lorsque son lease a expiré ; les événements `conflict` ne sont jamais repris automatiquement.

Toute transition d'un événement réservé (ack, retry, conflit, dead-letter) doit présenter le jeton courant et intervenir avant l'expiration du lease. Le reçu distant et `acked_at` sont persistés à l'acquittement. Les consommateurs Cloud doivent dédupliquer par `event_id` : le modèle reste au moins une fois, jamais « exactement une fois » par magie.

**Limite explicite :** ces primitives et leur API locale ne constituent pas encore un worker de synchronisation Supabase. Aucun mapping complet des événements locaux vers les tables métier Cloud, aucun pull Cloud → LAN et aucune résolution des conflits métier n'est activé. Tant que ces composants ne sont pas implémentés et testés, ne configurez pas de faux reçus et ne présentez pas les compteurs Outbox comme une preuve de synchronisation Cloud.

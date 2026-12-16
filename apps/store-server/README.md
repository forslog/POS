# POS Store Server

Independent Rust process for a store installation, separate from Tauri and the desktop UI.

## Current milestone

- Standalone Axum binary.
- PostgreSQL connection configured outside the UI process.
- Liveness endpoint GET /health and database readiness endpoint GET /ready.
- Local outbox counters at GET /api/v1/sync/status.
- Graceful shutdown with a final demo-runtime checkpoint.
- Local demo trial runtime persisted to `POS_DEMO_STATE_PATH` (defaults to `pos-demo-state.json`), checkpointed every 10 seconds and on graceful shutdown. The timer uses `std::time::Instant` while the server process is running; powered-off time is not consumed.
- `GET /api/v1/demo/status` returns `not_started`, `active` with `remaining_seconds`, or `expired`.
- `POST /api/v1/demo/start` starts the 15-day active-runtime trial once and persists the start before confirming success.
- Existing business API routes are grouped behind a demo-entitlement middleware. The current `/api/v1/sync/status` route returns HTTP 423 (`DEMO_NOT_STARTED`) until a trial is started and HTTP 423 (`DEMO_EXPIRED`) after expiry; health/readiness and demo status/start remain reachable for activation and diagnostics.
- Add every future business route to the `business_routes` router in `main.rs` so it inherits the expiry gate.
- Plain HTTP is restricted to loopback. LAN binding is rejected until TLS listener, pairing and device identity are implemented.

## Run

Set POS_STORE_DATABASE_URL to the local PostgreSQL connection string and run:

    cargo run --manifest-path apps/store-server/Cargo.toml

Optional POS_STORE_BIND defaults to 127.0.0.1:8765. Do not expose this process to the LAN yet. The existing local schema migration currently lives in src-tauri/migrations; migration ownership will move to this service as part of the extraction, without applying schema changes to a live store automatically.

## Important demo-runtime limitations

The JSON state file is ordinary local storage, not hardware-backed or rollback-resistant. A failed checkpoint now preserves the in-memory monotonic anchor rather than discarding unpersisted runtime. This milestone does not provide TPM binding, secure anti-rollback, comprehensive route enforcement for business endpoints that have not yet been implemented, LAN session revocation, or the web/native header countdown. The expiry gate currently covers the existing sync-status business API only. The current server remains loopback-only. Do not treat the demo lockout or physical license binding as production-enforced until those controls and their negative tests are delivered.

## Planned responsibilities

This process will be the sole LAN gateway and Supabase synchronization worker for product/catalog updates, stock quantities, notifications, delivery tracking and license refresh/validation. LAN clients must call this API; they must not connect directly to PostgreSQL or Supabase for store operations.


## Portage transactionnel — prérequis de sécurité identifiés

Les migrations cloud `20261212135848_pos_transactional_register_and_sales.sql`, `20261212140410_pos_transactional_product_catalog.sql` et `20261212140544_pos_transactional_stock_adjustment.sql` définissent déjà des opérations atomiques (ouverture/fermeture de caisse, finalisation vente, catalogue et mouvements de stock), avec contrôle organisation/magasin, rôles, verrouillage et idempotence. Elles sont toutefois des RPC Supabase : elles appellent `auth.uid()`, `organization_members.firebase_uid` et le contexte JWT Supabase. Elles ne sont pas directement exécutables par le PostgreSQL local du serveur.

Avant de les porter, le serveur local doit posséder son propre modèle d'identité/session de poste + utilisateur, son mapping organisation/magasin, ses rôles/scopes et une couche de migrations locale versionnée. Les opérations métier doivent être réécrites en transactions SQL locales à partir des mêmes invariants métier, et non exposées comme proxy des RPC cloud. Les tests doivent couvrir isolation multi-tenant, refus sans session, rôle/scopes, concurrence caisse/stock, idempotence et reprise après crash. Aucun changement Supabase ni schéma local n'est appliqué par cette étape d'audit.


## Comptes locaux hors ligne et liaison cloud différée

Le compte utilisateur local est une identité autonome du magasin : sa création, son authentification et son utilisation quotidienne ne doivent pas dépendre d'Internet, de Supabase Auth ni d'un appel cloud. Un administrateur autorisé peut créer un compte depuis le serveur local, définir son rôle et ses périmètres organisation/magasin, puis l'utilisateur peut se connecter hors ligne.

Quand le cloud redevient disponible, le compte local peut être lié explicitement à une identité Supabase existante. La liaison doit être prouvée par une authentification cloud valide (ou un code de liaison à usage unique émis après cette authentification), jamais déduite du seul nom, e-mail ou téléphone. La liaison enregistre un identifiant cloud stable unique et un état de synchronisation ; elle ne remplace ni le mot de passe local ni les événements/audits locaux. Les conflits de rôle et de périmètre sont résolus par une règle explicite côté serveur, avec refus par défaut et journalisation. Les comptes non liés continuent de fonctionner localement.

Invariants de sécurité à livrer avant activation :
- mot de passe local haché avec un algorithme dédié aux mots de passe (Argon2id), jamais stocké en clair ni réutilisé comme secret cloud ;
- sessions locales opaques, stockées sous forme de hash, expirables et révocables ; aucune autorisation ne découle du seul fait d'avoir une session ;
- rôles/scopes et appartenance tenant/magasin vérifiés côté Rust pour chaque opération ;
- liaison cloud atomique, idempotente et auditée, avec unicité de l'identité cloud par tenant ; aucune fusion automatique de comptes ;
- file d'attente locale pour la liaison/synchronisation, reprise après coupure et traitement des collisions sans perte d'opérations ;
- procédure administrateur de déliaison/réassociation et récupération contrôlée du compte ;
- aucun client ne communique directement avec PostgreSQL ou Supabase pour les opérations métier.

**Statut : EXIGENCE PRODUIT VALIDÉE / SCHÉMA, API, AUTHENTIFICATION LOCALE, PARCOURS RNW ET SYNCHRONISATION DE LIAISON NON IMPLÉMENTÉS.**

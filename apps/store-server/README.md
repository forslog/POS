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
- Plain HTTP is restricted to loopback. LAN binding is rejected until TLS listener, pairing and device identity are implemented.

## Run

Set POS_STORE_DATABASE_URL to the local PostgreSQL connection string and run:

    cargo run --manifest-path apps/store-server/Cargo.toml

Optional POS_STORE_BIND defaults to 127.0.0.1:8765. Do not expose this process to the LAN yet. The existing local schema migration currently lives in src-tauri/migrations; migration ownership will move to this service as part of the extraction, without applying schema changes to a live store automatically.

## Important demo-runtime limitations

The JSON state file is ordinary local storage, not hardware-backed or rollback-resistant. This milestone does not provide TPM binding, secure anti-rollback, a business-route authorization middleware, LAN session revocation, or the web/native header countdown. The current server remains loopback-only. Do not treat the demo lockout or physical license binding as production-enforced until those controls and their negative tests are delivered.

## Planned responsibilities

This process will be the sole LAN gateway and Supabase synchronization worker for product/catalog updates, stock quantities, notifications, delivery tracking and license refresh/validation. LAN clients must call this API; they must not connect directly to PostgreSQL or Supabase for store operations.

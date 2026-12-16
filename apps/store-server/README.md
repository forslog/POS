# POS Store Server

Independent Rust process for a store installation, separate from Tauri and the desktop UI.

## Current milestone

- Standalone Axum binary.
- PostgreSQL connection configured outside the UI process.
- Liveness endpoint GET /health and database readiness endpoint GET /ready.
- Local outbox counters at GET /api/v1/sync/status.
- Graceful shutdown.
- Plain HTTP is restricted to loopback. LAN binding is rejected until TLS listener, pairing and device identity are implemented.

## Run

Set POS_STORE_DATABASE_URL to the local PostgreSQL connection string and run:

    cargo run --manifest-path apps/store-server/Cargo.toml

Optional POS_STORE_BIND defaults to 127.0.0.1:8765. Do not expose this process to the LAN yet. The existing local schema migration currently lives in src-tauri/migrations; migration ownership will move to this service as part of the extraction, without applying schema changes to a live store automatically.

## Planned responsibilities

This process will be the sole LAN gateway and Supabase synchronization worker for product/catalog updates, stock quantities, notifications, delivery tracking and license refresh/validation. LAN clients must call this API; they must not connect directly to PostgreSQL or Supabase for store operations.

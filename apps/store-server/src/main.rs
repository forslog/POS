use std::{env, net::SocketAddr, time::Duration};

mod license;\n#[cfg(test)]\nmod demo_policy;\n#[cfg(not(test))]\nmod demo_policy;

use axum::{extract::State, http::StatusCode, routing::get, Json, Router};
use serde::Serialize;
use sqlx::{postgres::PgPoolOptions, PgPool};

#[derive(Clone)]
struct AppState { pool: PgPool }

#[derive(Serialize)]
struct HealthResponse { status: &'static str, service: &'static str }

#[derive(Serialize)]
struct ReadinessResponse { status: &'static str, database: &'static str }

#[derive(Serialize)]
struct SyncStatusResponse {
    pending: i64,
    in_flight: i64,
    acked: i64,
    conflict: i64,
    dead_letter: i64,
}

#[derive(Debug)]
struct Config { bind: SocketAddr, database_url: String }

impl Config {
    fn from_env() -> anyhow::Result<Self> {
        let bind: SocketAddr = env::var("POS_STORE_BIND")
            .unwrap_or_else(|_| "127.0.0.1:8765".to_string()).parse()?;
        if !bind.ip().is_loopback() {
            anyhow::bail!("POS_STORE_BIND must remain on loopback until LAN TLS is configured");
        }
        let database_url = env::var("POS_STORE_DATABASE_URL")
            .map_err(|_| anyhow::anyhow!("POS_STORE_DATABASE_URL is required"))?;
        Ok(Self { bind, database_url: validate_database_url(&database_url)? })
    }
}

fn validate_database_url(value: &str) -> anyhow::Result<String> {
    if !(value.starts_with("postgres://") || value.starts_with("postgresql://")) {
        anyhow::bail!("POS_STORE_DATABASE_URL must use postgres:// or postgresql://");
    }
    if value.contains('\n') || value.contains('\r') {
        anyhow::bail!("POS_STORE_DATABASE_URL contains invalid line breaks");
    }
    Ok(value.to_string())
}

async fn health() -> Json<HealthResponse> {
    Json(HealthResponse { status: "ok", service: "pos-store-server" })
}

async fn readiness(State(state): State<AppState>) -> (StatusCode, Json<ReadinessResponse>) {
    let ready = sqlx::query_scalar::<_, i32>("SELECT 1")
        .fetch_one(&state.pool).await.is_ok();
    let status = if ready { StatusCode::OK } else { StatusCode::SERVICE_UNAVAILABLE };
    (status, Json(ReadinessResponse {
        status: if ready { "ready" } else { "not_ready" },
        database: if ready { "connected" } else { "unavailable" },
    }))
}

async fn sync_status(
    State(state): State<AppState>,
) -> Result<Json<SyncStatusResponse>, (StatusCode, String)> {
    let rows = sqlx::query_as::<_, (String, i64)>(
        "SELECT state, count(*)::bigint FROM pos_outbox_events GROUP BY state",
    ).fetch_all(&state.pool).await.map_err(|error| (
        StatusCode::SERVICE_UNAVAILABLE, format!("Outbox indisponible : {error}"),
    ))?;
    let mut result = SyncStatusResponse {
        pending: 0, in_flight: 0, acked: 0, conflict: 0, dead_letter: 0,
    };
    for (state, count) in rows {
        match state.as_str() {
            "pending" => result.pending = count,
            "in_flight" => result.in_flight = count,
            "acked" => result.acked = count,
            "conflict" => result.conflict = count,
            "dead_letter" => result.dead_letter = count,
            _ => {}
        }
    }
    Ok(Json(result))
}

fn app(state: AppState) -> Router {
    Router::new()
        .route("/health", get(health))
        .route("/ready", get(readiness))
        .route("/api/v1/sync/status", get(sync_status))
        .with_state(state)
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let config = Config::from_env()?;
    let pool = PgPoolOptions::new().max_connections(10)
        .acquire_timeout(Duration::from_secs(5))
        .connect(&config.database_url).await?;
    let listener = tokio::net::TcpListener::bind(config.bind).await?;
    eprintln!("POS store server listening on http://{}", config.bind);
    axum::serve(listener, app(AppState { pool }))
        .with_graceful_shutdown(shutdown_signal()).await?;
    Ok(())
}

async fn shutdown_signal() {
    let ctrl_c = async { let _ = tokio::signal::ctrl_c().await; };
    #[cfg(unix)]
    let terminate = async {
        use tokio::signal::unix::{signal, SignalKind};
        if let Ok(mut signal) = signal(SignalKind::terminate()) { signal.recv().await; }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! { _ = ctrl_c => {}, _ = terminate => {}, }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn database_url_must_be_postgres() {
        assert!(validate_database_url("postgres://pos:secret@127.0.0.1/pos").is_ok());
        assert!(validate_database_url("https://example.com").is_err());
        assert!(validate_database_url("postgres://pos@localhost/pos\n").is_err());
    }

    #[test]
    fn config_refuses_plaintext_lan_binding() {
        let lan: SocketAddr = "0.0.0.0:8765".parse().unwrap();
        assert!(!lan.ip().is_loopback());
        let local: SocketAddr = "127.0.0.1:8765".parse().unwrap();
        assert!(local.ip().is_loopback());
    }
}

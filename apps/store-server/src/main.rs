use std::{
    env,
    net::SocketAddr,
    path::PathBuf,
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

mod demo_policy;
mod devices;
mod installation;
mod license;
mod signage_media;

use axum::{
    extract::{Request, State},
    http::StatusCode,
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde::{Deserialize, Serialize};
use sqlx::{postgres::PgPoolOptions, PgPool};
use tokio::sync::Mutex;

#[derive(Debug, Clone, Deserialize, Serialize)]
pub(crate) struct SignageMonitorInfo {
    pub device_path: String,
    pub gdi_name: String,
    pub label: String,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub primary: bool,
    #[serde(default)]
    pub observed_at_unix_seconds: u64,
}

#[derive(Clone)]
struct AppState {
    pool: PgPool,
    demo: Arc<Mutex<DemoRuntime>>,
    devices: Arc<Mutex<devices::DeviceRegistry>>,
    installation: Arc<installation::InstallationIdentity>,
    signage_monitors: Arc<Mutex<Vec<SignageMonitorInfo>>>,
    admin_token: Arc<Option<String>>,
}

#[derive(Serialize)]
struct HealthResponse {
    status: &'static str,
    service: &'static str,
}

#[derive(Serialize)]
struct ReadinessResponse {
    status: &'static str,
    database: &'static str,
}

#[derive(Serialize)]
struct SyncStatusResponse {
    pending: i64,
    in_flight: i64,
    acked: i64,
    conflict: i64,
    dead_letter: i64,
}

#[derive(Debug)]
struct Config {
    bind: SocketAddr,
    database_url: String,
    demo_state_path: PathBuf,
    device_registry_path: PathBuf,
    installation_state_path: PathBuf,
    admin_token: Option<String>,
}

fn default_data_dir() -> anyhow::Result<PathBuf> {
    if let Some(path) = env::var_os("POS_STORE_DATA_DIR") {
        return Ok(PathBuf::from(path));
    }

    if cfg!(windows) {
        let program_data = env::var_os("PROGRAMDATA")
            .map(PathBuf::from)
            .ok_or_else(|| {
                anyhow::anyhow!("PROGRAMDATA is required; set POS_STORE_DATA_DIR explicitly")
            })?;
        return Ok(program_data.join("Forslog").join("POS"));
    }

    if let Some(state_home) = env::var_os("XDG_STATE_HOME") {
        return Ok(PathBuf::from(state_home).join("forslog-pos"));
    }
    if let Some(home) = env::var_os("HOME") {
        return Ok(PathBuf::from(home)
            .join(".local")
            .join("state")
            .join("forslog-pos"));
    }

    anyhow::bail!("No platform state directory found; set POS_STORE_DATA_DIR explicitly")
}

impl Config {
    fn from_env() -> anyhow::Result<Self> {
        let data_dir = default_data_dir()?;
        let bind: SocketAddr = env::var("POS_STORE_BIND")
            .unwrap_or_else(|_| "127.0.0.1:8765".to_string())
            .parse()?;
        if !bind.ip().is_loopback() {
            anyhow::bail!("POS_STORE_BIND must remain on loopback until LAN TLS is configured");
        }
        let database_url = env::var("POS_STORE_DATABASE_URL")
            .map_err(|_| anyhow::anyhow!("POS_STORE_DATABASE_URL is required"))?;
        let demo_state_path = env::var_os("POS_DEMO_STATE_PATH")
            .map(PathBuf::from)
            .unwrap_or_else(|| data_dir.join("pos-demo-state.json"));
        let device_registry_path = env::var_os("POS_DEVICE_REGISTRY_PATH")
            .map(PathBuf::from)
            .unwrap_or_else(|| data_dir.join("pos-devices.json"));
        let installation_state_path = env::var_os("POS_INSTALLATION_STATE_PATH")
            .map(PathBuf::from)
            .unwrap_or_else(|| data_dir.join("pos-installation.json"));
        let admin_token = env::var("POS_LOCAL_ADMIN_TOKEN").ok();
        if admin_token.as_ref().is_some_and(|token| token.len() < 32) {
            anyhow::bail!("POS_LOCAL_ADMIN_TOKEN must contain at least 32 characters");
        }
        Ok(Self {
            bind,
            database_url: validate_database_url(&database_url)?,
            demo_state_path,
            device_registry_path,
            installation_state_path,
            admin_token,
        })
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

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize)]
struct PersistedDemo {
    started: bool,
    // Retained for legacy migration and diagnostics; entitlement uses calendar time.
    accumulated_runtime_seconds: u64,
    #[serde(default)]
    started_at_unix_seconds: Option<u64>,
    #[serde(default)]
    last_observed_unix_seconds: Option<u64>,
}

struct DemoRuntime {
    persisted: PersistedDemo,
    session_started: Option<Instant>,
    session_epoch_anchor: Option<u64>,
    state_path: PathBuf,
}

fn unix_now_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

impl DemoRuntime {
    async fn load(path: PathBuf) -> anyhow::Result<Self> {
        let mut persisted = match tokio::fs::read(&path).await {
            Ok(bytes) => serde_json::from_slice::<PersistedDemo>(&bytes)?,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => PersistedDemo::default(),
            Err(error) => return Err(error.into()),
        };
        let mut session_started = None;
        let mut session_epoch_anchor = None;
        let mut migrated_legacy_state = false;

        if persisted.started {
            let now = unix_now_seconds();
            if persisted.started_at_unix_seconds.is_none() {
                // Preserve the elapsed runtime known by the legacy format. Downtime
                // before this migration cannot be reconstructed because it was not stored.
                persisted.started_at_unix_seconds =
                    Some(now.saturating_sub(persisted.accumulated_runtime_seconds));
                migrated_legacy_state = true;
            }
            let anchor = now.max(persisted.last_observed_unix_seconds.unwrap_or(0));
            persisted.last_observed_unix_seconds = Some(anchor);
            session_started = Some(Instant::now());
            session_epoch_anchor = Some(anchor);
        }

        let mut runtime = Self {
            persisted,
            session_started,
            session_epoch_anchor,
            state_path: path,
        };
        // Persist migration before startup succeeds; otherwise a failed write
        // could repeatedly reset the inferred legacy start time on each reboot.
        if migrated_legacy_state {
            runtime.checkpoint().await?;
        }
        Ok(runtime)
    }

    fn effective_now_unix_seconds(&self) -> u64 {
        let wall_clock =
            unix_now_seconds().max(self.persisted.last_observed_unix_seconds.unwrap_or(0));
        let monotonic_clock = self
            .session_epoch_anchor
            .map(|anchor| {
                anchor.saturating_add(
                    self.session_started
                        .map(|started| started.elapsed().as_secs())
                        .unwrap_or(0),
                )
            })
            .unwrap_or(0);
        wall_clock.max(monotonic_clock)
    }

    fn elapsed_seconds(&self) -> u64 {
        if !self.persisted.started {
            return 0;
        }
        self.effective_now_unix_seconds().saturating_sub(
            self.persisted
                .started_at_unix_seconds
                .unwrap_or_else(unix_now_seconds),
        )
    }

    fn start(&mut self) -> bool {
        if self.persisted.started {
            return false;
        }
        let now = unix_now_seconds();
        self.persisted.started = true;
        self.persisted.started_at_unix_seconds = Some(now);
        self.persisted.last_observed_unix_seconds = Some(now);
        self.session_epoch_anchor = Some(now);
        self.session_started = Some(Instant::now());
        true
    }

    async fn checkpoint(&mut self) -> anyhow::Result<()> {
        // Calendar time includes powered-off periods. While running, the monotonic
        // anchor prevents a wall-clock rollback from extending the trial. Across
        // restarts, last_observed_unix_seconds is the persisted rollback floor.
        let effective_now = self.effective_now_unix_seconds();
        let started_at = self.persisted.started_at_unix_seconds;
        let elapsed = started_at
            .map(|start| effective_now.saturating_sub(start))
            .unwrap_or(0);
        let candidate = PersistedDemo {
            started: self.persisted.started,
            accumulated_runtime_seconds: elapsed,
            started_at_unix_seconds: started_at,
            last_observed_unix_seconds: if self.persisted.started {
                Some(effective_now)
            } else {
                None
            },
        };
        let bytes = serde_json::to_vec(&candidate)?;
        let temp_path = self.state_path.with_extension("json.tmp");
        if let Some(parent) = self.state_path.parent() {
            if !parent.as_os_str().is_empty() {
                tokio::fs::create_dir_all(parent).await?;
            }
        }
        let mut file = tokio::fs::File::create(&temp_path).await?;
        use tokio::io::AsyncWriteExt;
        file.write_all(&bytes).await?;
        file.sync_all().await?;
        drop(file);
        tokio::fs::rename(&temp_path, &self.state_path).await?;

        self.persisted = candidate;
        if self.session_started.is_some() {
            self.session_started = Some(Instant::now());
            self.session_epoch_anchor = Some(effective_now);
        }
        Ok(())
    }

    fn status(&self) -> DemoStatusResponse {
        let elapsed = if self.persisted.started {
            Some(self.elapsed_seconds())
        } else {
            None
        };
        let state = demo_policy::state(elapsed);
        match state {
            demo_policy::DemoState::NotStarted => DemoStatusResponse {
                status: "not_started",
                remaining_seconds: None,
                expired: false,
            },
            demo_policy::DemoState::Active { remaining_seconds } => DemoStatusResponse {
                status: "active",
                remaining_seconds: Some(remaining_seconds),
                expired: false,
            },
            demo_policy::DemoState::Expired => DemoStatusResponse {
                status: "expired",
                remaining_seconds: Some(0),
                expired: true,
            },
        }
    }
}

#[derive(Serialize)]
struct DemoStatusResponse {
    status: &'static str,
    remaining_seconds: Option<u64>,
    expired: bool,
}

async fn health() -> Json<HealthResponse> {
    Json(HealthResponse {
        status: "ok",
        service: "pos-store-server",
    })
}

async fn installation_status(
    State(state): State<AppState>,
) -> Json<installation::InstallationSnapshot> {
    Json(state.installation.snapshot())
}

async fn readiness(State(state): State<AppState>) -> (StatusCode, Json<ReadinessResponse>) {
    let ready = sqlx::query_scalar::<_, i32>("SELECT 1")
        .fetch_one(&state.pool)
        .await
        .is_ok();
    let status = if ready {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    };
    (
        status,
        Json(ReadinessResponse {
            status: if ready { "ready" } else { "not_ready" },
            database: if ready { "connected" } else { "unavailable" },
        }),
    )
}

async fn sync_status(
    State(state): State<AppState>,
) -> Result<Json<SyncStatusResponse>, (StatusCode, String)> {
    let rows = sqlx::query_as::<_, (String, i64)>(
        "SELECT state, count(*)::bigint FROM pos_outbox_events GROUP BY state",
    )
    .fetch_all(&state.pool)
    .await
    .map_err(|error| {
        (
            StatusCode::SERVICE_UNAVAILABLE,
            format!("Outbox indisponible : {error}"),
        )
    })?;
    let mut result = SyncStatusResponse {
        pending: 0,
        in_flight: 0,
        acked: 0,
        conflict: 0,
        dead_letter: 0,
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

#[derive(Deserialize)]
struct PairingRequest {
    device_id: String,
    display_name: String,
}

#[derive(Deserialize)]
struct DeviceAction {
    device_id: String,
}

#[derive(Deserialize)]
struct DeviceRename {
    device_id: String,
    display_name: String,
}

#[derive(Serialize)]
struct DeviceSummary {
    device_id: String,
    display_name: String,
    status: devices::DeviceStatus,
    requested_at: u64,
    approved_at: Option<u64>,
    last_seen_at: Option<u64>,
    credential_generation: u64,
}

impl From<devices::DeviceRecord> for DeviceSummary {
    fn from(record: devices::DeviceRecord) -> Self {
        Self {
            device_id: record.device_id,
            display_name: record.display_name,
            status: record.status,
            requested_at: record.requested_at,
            approved_at: record.approved_at,
            last_seen_at: record.last_seen_at,
            credential_generation: record.credential_generation,
        }
    }
}

#[derive(Serialize)]
struct PairingApproved {
    device_id: String,
    credential: String,
    message: &'static str,
}

async fn request_device_pairing(
    State(state): State<AppState>,
    Json(input): Json<PairingRequest>,
) -> Result<StatusCode, (StatusCode, String)> {
    state
        .devices
        .lock()
        .await
        .request_pairing(input.device_id, input.display_name)
        .await
        .map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?;
    Ok(StatusCode::ACCEPTED)
}

async fn list_devices(State(state): State<AppState>) -> Json<Vec<DeviceSummary>> {
    Json(
        state
            .devices
            .lock()
            .await
            .list()
            .into_iter()
            .map(DeviceSummary::from)
            .collect(),
    )
}

async fn list_device_audit(State(state): State<AppState>) -> Json<Vec<devices::DeviceAuditEvent>> {
    Json(state.devices.lock().await.audit_events())
}

async fn approve_device(
    State(state): State<AppState>,
    Json(input): Json<DeviceAction>,
) -> Result<Json<PairingApproved>, (StatusCode, String)> {
    let credential = state
        .devices
        .lock()
        .await
        .approve(&input.device_id)
        .await
        .map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?;
    Ok(Json(PairingApproved {
        device_id: input.device_id,
        credential,
        message: "Conservez ce justificatif sur le poste client ; il ne sera affiché qu'une fois.",
    }))
}

async fn revoke_device(
    State(state): State<AppState>,
    Json(input): Json<DeviceAction>,
) -> Result<StatusCode, (StatusCode, String)> {
    state
        .devices
        .lock()
        .await
        .revoke(&input.device_id)
        .await
        .map_err(|e| (StatusCode::NOT_FOUND, e.to_string()))?;
    Ok(StatusCode::NO_CONTENT)
}

async fn rename_device(
    State(state): State<AppState>,
    Json(input): Json<DeviceRename>,
) -> Result<StatusCode, (StatusCode, String)> {
    state
        .devices
        .lock()
        .await
        .rename(&input.device_id, input.display_name)
        .await
        .map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?;
    Ok(StatusCode::NO_CONTENT)
}

async fn disable_device(
    State(state): State<AppState>,
    Json(input): Json<DeviceAction>,
) -> Result<StatusCode, (StatusCode, String)> {
    state
        .devices
        .lock()
        .await
        .disable(&input.device_id)
        .await
        .map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?;
    Ok(StatusCode::NO_CONTENT)
}

async fn reactivate_device(
    State(state): State<AppState>,
    Json(input): Json<DeviceAction>,
) -> Result<StatusCode, (StatusCode, String)> {
    state
        .devices
        .lock()
        .await
        .reactivate(&input.device_id)
        .await
        .map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?;
    Ok(StatusCode::NO_CONTENT)
}

async fn device_gate(
    State(devices): State<Arc<Mutex<devices::DeviceRegistry>>>,
    request: Request,
    next: Next,
) -> Response {
    let device_id = request
        .headers()
        .get("x-pos-device-id")
        .and_then(|v| v.to_str().ok());
    let token = request
        .headers()
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "));
    let (Some(device_id), Some(token)) = (device_id, token) else {
        return (StatusCode::UNAUTHORIZED, "Poste POS non autorisé").into_response();
    };
    match devices.lock().await.authorize(device_id, token).await {
        Ok(true) => next.run(request).await,
        Ok(false) => (
            StatusCode::UNAUTHORIZED,
            "Poste POS non autorisé ou révoqué",
        )
            .into_response(),
        Err(_) => (
            StatusCode::SERVICE_UNAVAILABLE,
            "Registre des postes indisponible",
        )
            .into_response(),
    }
}

fn constant_time_token_eq(expected: &str, candidate: &str) -> bool {
    if expected.len() != candidate.len() {
        return false;
    }
    expected
        .as_bytes()
        .iter()
        .zip(candidate.as_bytes())
        .fold(0_u8, |difference, (left, right)| {
            difference | (left ^ right)
        })
        == 0
}

async fn local_admin_gate(
    State(secret): State<Arc<Option<String>>>,
    request: Request,
    next: Next,
) -> Response {
    let Some(expected) = secret.as_deref() else {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            "Administration locale verrouillée : POS_LOCAL_ADMIN_TOKEN n'est pas configuré",
        )
            .into_response();
    };
    let supplied = request
        .headers()
        .get("x-pos-admin-token")
        .and_then(|value| value.to_str().ok());
    if !supplied.is_some_and(|value| constant_time_token_eq(expected, value)) {
        return (
            StatusCode::UNAUTHORIZED,
            "Authentification administrateur requise",
        )
            .into_response();
    }
    next.run(request).await
}

async fn demo_status(State(state): State<AppState>) -> Json<DemoStatusResponse> {
    Json(state.demo.lock().await.status())
}

#[derive(Serialize)]
struct ApiErrorResponse {
    code: &'static str,
    message: &'static str,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum DemoAccessDecision {
    Allow,
    NotStarted,
    Expired,
}

fn demo_access_decision(status: &DemoStatusResponse) -> DemoAccessDecision {
    match status.status {
        "not_started" => DemoAccessDecision::NotStarted,
        "expired" => DemoAccessDecision::Expired,
        "active" => DemoAccessDecision::Allow,
        _ => DemoAccessDecision::NotStarted,
    }
}

/// Gate the currently registered business API routes.
/// Commercial license verification is deliberately not implied here: until a
/// hardware-backed identity provider is wired in, only an active demo is allowed.
async fn demo_business_gate(
    State(demo): State<Arc<Mutex<DemoRuntime>>>,
    request: Request,
    next: Next,
) -> Response {
    let decision = demo_access_decision(&demo.lock().await.status());
    match decision {
        DemoAccessDecision::Allow => next.run(request).await,
        DemoAccessDecision::NotStarted => (
            StatusCode::LOCKED,
            Json(ApiErrorResponse {
                code: "DEMO_NOT_STARTED",
                message:
                    "Démarrez la période de démonstration ou activez une licence pour continuer.",
            }),
        )
            .into_response(),
        DemoAccessDecision::Expired => (
            StatusCode::LOCKED,
            Json(ApiErrorResponse {
                code: "DEMO_EXPIRED",
                message:
                    "La période de démonstration est terminée. Activez une licence pour continuer.",
            }),
        )
            .into_response(),
    }
}

async fn start_demo(
    State(state): State<AppState>,
) -> Result<(StatusCode, Json<DemoStatusResponse>), (StatusCode, String)> {
    let mut demo = state.demo.lock().await;
    let previous_persisted = demo.persisted;
    let previous_session_started = demo.session_started;
    let previous_session_epoch_anchor = demo.session_epoch_anchor;
    let newly_started = demo.start();
    if newly_started {
        if let Err(error) = demo.checkpoint().await {
            // A failed durable write must not leave a trial started only in RAM:
            // otherwise a retry could report success without persisting the start.
            demo.persisted = previous_persisted;
            demo.session_started = previous_session_started;
            demo.session_epoch_anchor = previous_session_epoch_anchor;
            return Err((
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Impossible de sauvegarder le démarrage de la Démo : {error}"),
            ));
        }
    }
    let response = demo.status();
    let status = if response.expired {
        StatusCode::CONFLICT
    } else {
        StatusCode::OK
    };
    Ok((status, Json(response)))
}

#[derive(Deserialize)]
struct SignageConfigUpdate {
    expected_revision: i64,
    config: pos_signage::SignageConfig,
}

#[derive(Serialize)]
struct SignageConfigSnapshot {
    revision: i64,
    config: pos_signage::SignageConfig,
}

#[derive(Serialize)]
struct SignageAuditEntry {
    id: i64,
    action: String,
    config_revision: i64,
    details: serde_json::Value,
    occurred_at: String,
}

async fn get_signage_config(
    State(state): State<AppState>,
) -> Result<Json<SignageConfigSnapshot>, (StatusCode, String)> {
    let row = sqlx::query_as::<_, (i64, serde_json::Value)>(
        "SELECT revision, config FROM pos_signage_config WHERE singleton = TRUE",
    )
    .fetch_optional(&state.pool)
    .await
    .map_err(|error| {
        (
            StatusCode::SERVICE_UNAVAILABLE,
            format!("Configuration signage indisponible ; appliquez la migration locale : {error}"),
        )
    })?
    .ok_or((
        StatusCode::SERVICE_UNAVAILABLE,
        "Configuration signage absente ; appliquez la migration locale".to_string(),
    ))?;
    let config = serde_json::from_value(row.1).map_err(|error| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Configuration signage persistée invalide : {error}"),
        )
    })?;
    Ok(Json(SignageConfigSnapshot {
        revision: row.0,
        config,
    }))
}

async fn update_signage_config(
    State(state): State<AppState>,
    Json(input): Json<SignageConfigUpdate>,
) -> Result<Json<SignageConfigSnapshot>, (StatusCode, String)> {
    if input.expected_revision < 0 {
        return Err((StatusCode::BAD_REQUEST, "Révision attendue invalide".into()));
    }
    input.config.validate().map_err(|error| {
        (
            StatusCode::UNPROCESSABLE_ENTITY,
            format!("Configuration signage refusée : {error}"),
        )
    })?;
    let value = serde_json::to_value(&input.config).map_err(|error| {
        (
            StatusCode::BAD_REQUEST,
            format!("Sérialisation signage impossible : {error}"),
        )
    })?;
    let mut transaction = state.pool.begin().await.map_err(|error| {
        (
            StatusCode::SERVICE_UNAVAILABLE,
            format!("Base locale indisponible : {error}"),
        )
    })?;
    let current = sqlx::query_scalar::<_, i64>(
        "SELECT revision FROM pos_signage_config WHERE singleton = TRUE FOR UPDATE",
    )
    .fetch_optional(&mut *transaction)
    .await
    .map_err(|error| {
        (
            StatusCode::SERVICE_UNAVAILABLE,
            format!("Migration signage absente ou base indisponible : {error}"),
        )
    })?
    .ok_or((
        StatusCode::SERVICE_UNAVAILABLE,
        "Configuration signage non initialisée".to_string(),
    ))?;

    if current != input.expected_revision {
        return Err((
            StatusCode::CONFLICT,
            format!(
                "Conflit de configuration : révision actuelle {current}, révision envoyée {}",
                input.expected_revision
            ),
        ));
    }

    let revision = sqlx::query_scalar::<_, i64>(
        "UPDATE pos_signage_config SET config = $1, revision = revision + 1, updated_at = now() WHERE singleton = TRUE RETURNING revision",
    )
    .bind(&value)
    .fetch_one(&mut *transaction)
    .await
    .map_err(|error| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Écriture signage impossible : {error}"),
        )
    })?;

    let details = serde_json::json!({
        "enabled": input.config.enabled,
        "display_count": input.config.displays.len(),
        "playlist_count": input.config.playlists.len(),
        "campaign_count": input.config.campaigns.len(),
        "media_count": input.config.media.len()
    });
    sqlx::query(
        "INSERT INTO pos_signage_audit (action, config_revision, actor_id, details) VALUES ('config_updated', $1, 'local_admin_token', $2)",
    )
    .bind(revision)
    .bind(details)
    .execute(&mut *transaction)
    .await
    .map_err(|error| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Journal signage impossible : {error}"),
        )
    })?;

    transaction.commit().await.map_err(|error| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Validation transaction signage impossible : {error}"),
        )
    })?;
    Ok(Json(SignageConfigSnapshot {
        revision,
        config: input.config,
    }))
}

async fn list_signage_audit(
    State(state): State<AppState>,
) -> Result<Json<Vec<SignageAuditEntry>>, (StatusCode, String)> {
    let rows = sqlx::query_as::<_, (i64, String, i64, serde_json::Value, String)>(
        "SELECT id, action, config_revision, details, to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') FROM pos_signage_audit ORDER BY id DESC LIMIT 100",
    )
    .fetch_all(&state.pool)
    .await
    .map_err(|error| {
        (
            StatusCode::SERVICE_UNAVAILABLE,
            format!("Journal signage indisponible : {error}"),
        )
    })?;
    Ok(Json(
        rows.into_iter()
            .map(|row| SignageAuditEntry {
                id: row.0,
                action: row.1,
                config_revision: row.2,
                details: row.3,
                occurred_at: row.4,
            })
            .collect(),
    ))
}

fn app(state: AppState) -> Router {
    // Keep all business routes in this gated router as the API grows.
    let business_routes = Router::new()
        .route("/api/v1/sync/status", get(sync_status))
        .route_layer(middleware::from_fn_with_state(
            Arc::clone(&state.devices),
            device_gate,
        ))
        .route_layer(middleware::from_fn_with_state(
            Arc::clone(&state.demo),
            demo_business_gate,
        ));

    let signage_admin_routes = Router::new()
        .route(
            "/api/v1/signage/config",
            get(get_signage_config).put(update_signage_config),
        )
        .route("/api/v1/signage/audit", get(list_signage_audit))
        .route("/api/v1/signage/monitors", get(signage_media::monitors))
        .route("/api/v1/signage/media/import", post(signage_media::import))
        .route("/api/v1/signage/media/{sha}", get(signage_media::file))
        .route_layer(middleware::from_fn_with_state(
            Arc::clone(&state.admin_token),
            local_admin_gate,
        ));

    let device_admin_routes = Router::new()
        .route("/api/v1/devices", get(list_devices))
        .route("/api/v1/devices/audit", get(list_device_audit))
        .route("/api/v1/devices/approve", post(approve_device))
        .route("/api/v1/devices/revoke", post(revoke_device))
        .route("/api/v1/devices/rename", post(rename_device))
        .route("/api/v1/devices/disable", post(disable_device))
        .route("/api/v1/devices/reactivate", post(reactivate_device))
        .route_layer(middleware::from_fn_with_state(
            Arc::clone(&state.admin_token),
            local_admin_gate,
        ));

    Router::new()
        .route("/health", get(health))
        .route("/ready", get(readiness))
        .route("/api/v1/installation/status", get(installation_status))
        .route("/api/v1/demo/status", get(demo_status))
        .route("/api/v1/demo/start", post(start_demo))
        .route(
            "/api/v1/signage/player/screens",
            get(signage_media::screens),
        )
        .route("/api/v1/signage/player/now", get(signage_media::now))
        .route(
            "/api/v1/signage/player/monitors",
            post(signage_media::update_monitors),
        )
        .route(
            "/api/v1/signage/player/media/{sha}",
            get(signage_media::file),
        )
        // Pairing requests are public on loopback; approval and device management are not.
        .route("/api/v1/devices/request", post(request_device_pairing))
        .merge(device_admin_routes)
        .merge(signage_admin_routes)
        .merge(business_routes)
        .with_state(state)
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let config = Config::from_env()?;
    let pool = PgPoolOptions::new()
        .max_connections(10)
        .acquire_timeout(Duration::from_secs(5))
        .connect(&config.database_url)
        .await?;
    let demo = Arc::new(Mutex::new(DemoRuntime::load(config.demo_state_path).await?));
    let devices = Arc::new(Mutex::new(
        devices::DeviceRegistry::load(config.device_registry_path).await?,
    ));
    let installation =
        Arc::new(installation::InstallationIdentity::load(config.installation_state_path).await?);
    let checkpoint_demo = Arc::clone(&demo);
    let checkpoint_task = tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(10));
        loop {
            interval.tick().await;
            if let Err(error) = checkpoint_demo.lock().await.checkpoint().await {
                eprintln!("Demo runtime checkpoint failed: {error}");
            }
        }
    });
    let listener = tokio::net::TcpListener::bind(config.bind).await?;
    eprintln!("POS store server listening on http://{}", config.bind);
    let result = axum::serve(
        listener,
        app(AppState {
            pool,
            demo: Arc::clone(&demo),
            devices: Arc::clone(&devices),
            installation: Arc::clone(&installation),
            signage_monitors: Arc::new(Mutex::new(Vec::new())),
            admin_token: Arc::new(config.admin_token.clone()),
        }),
    )
    .with_graceful_shutdown(shutdown_signal())
    .await;
    if let Err(error) = demo.lock().await.checkpoint().await {
        eprintln!("Final demo runtime checkpoint failed: {error}");
    }
    checkpoint_task.abort();
    result?;
    Ok(())
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        use tokio::signal::unix::{signal, SignalKind};
        if let Ok(mut signal) = signal(SignalKind::terminate()) {
            signal.recv().await;
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! { _ = ctrl_c => {}, _ = terminate => {}, }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_admin_token_comparison_rejects_wrong_and_truncated_tokens() {
        assert!(constant_time_token_eq(
            "0123456789abcdef0123456789abcdef",
            "0123456789abcdef0123456789abcdef"
        ));
        assert!(!constant_time_token_eq(
            "0123456789abcdef0123456789abcdef",
            "0123456789abcdef0123456789abcdeg"
        ));
        assert!(!constant_time_token_eq(
            "0123456789abcdef0123456789abcdef",
            "short"
        ));
    }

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

    #[test]
    fn calendar_time_keeps_running_while_server_is_stopped() {
        let now = unix_now_seconds();
        let started_at = now - (4 * 24 * 60 * 60);
        let persisted = PersistedDemo {
            started: true,
            accumulated_runtime_seconds: 0,
            started_at_unix_seconds: Some(started_at),
            last_observed_unix_seconds: Some(now - (24 * 60 * 60)),
        };
        let runtime = DemoRuntime {
            persisted,
            session_started: None,
            session_epoch_anchor: None,
            state_path: PathBuf::from("unused.json"),
        };
        assert_eq!(runtime.elapsed_seconds(), 4 * 24 * 60 * 60);
        assert_eq!(runtime.status().remaining_seconds, Some(11 * 24 * 60 * 60));
    }

    #[test]
    fn persisted_time_floor_prevents_clock_rollback_from_extending_trial() {
        let now = unix_now_seconds();
        let started_at = now - (10 * 24 * 60 * 60);
        let persisted = PersistedDemo {
            started: true,
            accumulated_runtime_seconds: 0,
            started_at_unix_seconds: Some(started_at),
            // Simulate a previously observed clock later than the current clock.
            last_observed_unix_seconds: Some(now + 3600),
        };
        let runtime = DemoRuntime {
            persisted,
            session_started: None,
            session_epoch_anchor: None,
            state_path: PathBuf::from("unused.json"),
        };
        assert_eq!(runtime.elapsed_seconds(), 10 * 24 * 60 * 60 + 3600);
    }

    #[test]
    fn business_access_is_denied_until_demo_starts_and_after_expiry() {
        let not_started = DemoStatusResponse {
            status: "not_started",
            remaining_seconds: None,
            expired: false,
        };
        let active = DemoStatusResponse {
            status: "active",
            remaining_seconds: Some(60),
            expired: false,
        };
        let expired = DemoStatusResponse {
            status: "expired",
            remaining_seconds: Some(0),
            expired: true,
        };
        assert_eq!(
            demo_access_decision(&not_started),
            DemoAccessDecision::NotStarted
        );
        assert_eq!(demo_access_decision(&active), DemoAccessDecision::Allow);
        assert_eq!(demo_access_decision(&expired), DemoAccessDecision::Expired);
    }

    async fn test_app(admin_token: Option<String>, suffix: &str) -> Router {
        let root = std::env::temp_dir().join(format!("pos-router-{suffix}-{}", std::process::id()));
        let pool = PgPoolOptions::new()
            .connect_lazy("postgres://pos:pos@127.0.0.1/pos")
            .expect("lazy test pool");
        let demo = Arc::new(Mutex::new(
            DemoRuntime::load(root.join("demo.json"))
                .await
                .expect("demo state"),
        ));
        let devices = Arc::new(Mutex::new(
            devices::DeviceRegistry::load(root.join("devices.json"))
                .await
                .expect("device registry"),
        ));
        let installation = Arc::new(
            installation::InstallationIdentity::load(root.join("installation.json"))
                .await
                .expect("installation identity"),
        );
        app(AppState {
            pool,
            demo,
            devices,
            installation,
            signage_monitors: Arc::new(Mutex::new(Vec::new())),
            admin_token: Arc::new(admin_token),
        })
    }

    #[tokio::test]
    async fn installation_status_exposes_stable_first_run_identity_without_server_election() {
        use axum::body::{to_bytes, Body};
        use axum::http::Request;
        use tower::ServiceExt;

        let first_response = test_app(None, "installation-status")
            .await
            .oneshot(
                Request::builder()
                    .uri("/api/v1/installation/status")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(first_response.status(), StatusCode::OK);
        let first_body = to_bytes(first_response.into_body(), usize::MAX)
            .await
            .unwrap();
        let first: installation::InstallationSnapshot =
            serde_json::from_slice(&first_body).unwrap();
        assert_eq!(first.role, installation::InstallationRole::FirstRun);
        assert!(first.cluster_id.is_none());
        assert_eq!(first.epoch, 0);

        let second_response = test_app(None, "installation-status")
            .await
            .oneshot(
                Request::builder()
                    .uri("/api/v1/installation/status")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let second_body = to_bytes(second_response.into_body(), usize::MAX)
            .await
            .unwrap();
        let second: installation::InstallationSnapshot =
            serde_json::from_slice(&second_body).unwrap();
        assert_eq!(second.installation_id, first.installation_id);
    }

    #[tokio::test]
    async fn device_admin_routes_require_admin_secret_and_complete_lifecycle_without_exposing_digest(
    ) {
        use axum::body::{to_bytes, Body};
        use axum::http::{Request, StatusCode};
        use tower::ServiceExt;

        let app_without_secret = test_app(None, "no-secret").await;
        let response = app_without_secret
            .oneshot(
                Request::builder()
                    .uri("/api/v1/devices")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);

        let admin_token = "0123456789abcdef0123456789abcdef";
        let app = test_app(Some(admin_token.to_string()), "protected").await;
        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/v1/devices")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);

        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/v1/devices")
                    .header("x-pos-admin-token", "wrong-token")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);

        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/v1/devices/request")
                    .header("content-type", "application/json")
                    .body(Body::from(
                        r#"{"device_id":"terminal-test","display_name":"Caisse test"}"#,
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::ACCEPTED);

        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/v1/devices/approve")
                    .header("x-pos-admin-token", admin_token)
                    .header("content-type", "application/json")
                    .body(Body::from(r#"{"device_id":"terminal-test"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let approved_body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        let approved: serde_json::Value = serde_json::from_slice(&approved_body).unwrap();
        assert_eq!(approved["device_id"], "terminal-test");
        let credential = approved["credential"].as_str().unwrap();
        assert_eq!(credential.len(), 43);

        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/v1/devices")
                    .header("x-pos-admin-token", admin_token)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let list_body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        let listed: serde_json::Value = serde_json::from_slice(&list_body).unwrap();
        assert_eq!(listed[0]["status"], "authorized");
        assert!(listed[0].get("credential_sha256").is_none());
        assert!(listed[0].get("credential").is_none());

        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/v1/devices/audit")
                    .header("x-pos-admin-token", admin_token)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let audit_body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        let audit: serde_json::Value = serde_json::from_slice(&audit_body).unwrap();
        assert!(audit.as_array().unwrap().iter().any(|event| {
            event["action"] == "device_approved" && event["device_id"] == "terminal-test"
        }));

        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/v1/devices/revoke")
                    .header("x-pos-admin-token", admin_token)
                    .header("content-type", "application/json")
                    .body(Body::from(r#"{"device_id":"terminal-test"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::NO_CONTENT);

        let response = app
            .oneshot(
                Request::builder()
                    .uri("/api/v1/devices")
                    .header("x-pos-admin-token", admin_token)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let list_body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        let listed: serde_json::Value = serde_json::from_slice(&list_body).unwrap();
        assert_eq!(listed[0]["status"], "revoked");
        assert!(credential.len() >= 40);
    }

    #[tokio::test]
    async fn failed_demo_start_persistence_does_not_leave_trial_started_in_memory() {
        let root = std::env::temp_dir().join(format!(
            "pos-demo-start-failure-{}-{}",
            std::process::id(),
            unix_now_seconds()
        ));
        let state_path = root.join("demo.json");
        tokio::fs::create_dir_all(state_path.with_extension("json.tmp"))
            .await
            .expect("create blocking temp path");
        let demo = Arc::new(Mutex::new(DemoRuntime {
            persisted: PersistedDemo::default(),
            session_started: None,
            session_epoch_anchor: None,
            state_path,
        }));
        let devices = Arc::new(Mutex::new(
            devices::DeviceRegistry::load(root.join("devices.json"))
                .await
                .expect("device registry"),
        ));
        let pool = PgPoolOptions::new()
            .connect_lazy("postgres://pos:pos@127.0.0.1/pos")
            .expect("lazy test pool");
        let installation = Arc::new(
            installation::InstallationIdentity::load(root.join("installation.json"))
                .await
                .expect("installation identity"),
        );
        let state = AppState {
            pool,
            demo: Arc::clone(&demo),
            devices,
            installation,
            signage_monitors: Arc::new(Mutex::new(Vec::new())),
            admin_token: Arc::new(None),
        };

        let result = start_demo(State(state)).await;
        assert!(result.is_err());
        let guard = demo.lock().await;
        assert!(!guard.persisted.started);
        assert_eq!(guard.status().status, "not_started");
        drop(guard);
        tokio::fs::remove_dir_all(root)
            .await
            .expect("cleanup test files");
    }

    #[tokio::test]
    async fn failed_checkpoint_does_not_discard_unpersisted_runtime() {
        let state_path =
            std::env::temp_dir().join(format!("pos-demo-checkpoint-{}", std::process::id()));
        tokio::fs::create_dir_all(&state_path)
            .await
            .expect("create blocking directory");
        let mut runtime = DemoRuntime {
            persisted: PersistedDemo {
                started: true,
                accumulated_runtime_seconds: 42,
                started_at_unix_seconds: Some(unix_now_seconds().saturating_sub(42)),
                last_observed_unix_seconds: Some(unix_now_seconds()),
            },
            session_started: Some(Instant::now()),
            session_epoch_anchor: Some(unix_now_seconds()),
            state_path: state_path.clone(),
        };
        let result = runtime.checkpoint().await;
        assert!(result.is_err());
        assert_eq!(runtime.persisted.accumulated_runtime_seconds, 42);
        assert!(runtime.session_started.is_some());
        tokio::fs::remove_dir_all(state_path)
            .await
            .expect("remove test directory");
    }
}

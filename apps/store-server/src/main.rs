use std::{
    env,
    net::SocketAddr,
    path::PathBuf,
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

mod auth;
mod catalog;
mod context;
mod db;
mod demo_policy;
mod devices;
mod installation;
mod license;
mod orders;
mod pos;
mod printer;
mod recovery;
mod reports;
mod signage_media;
mod sync;

use axum::{
    extract::{Request, State},
    http::StatusCode,
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{delete, get, patch, post, put},
    Extension, Json, Router,
};
use serde::{Deserialize, Serialize};
use sqlx::{postgres::PgPoolOptions, PgPool};
use tokio::sync::Mutex;

fn default_monitor_available() -> bool {
    true
}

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
    pub friendly_name: Option<String>,
    #[serde(default)]
    pub edid_manufacturer: Option<String>,
    #[serde(default)]
    pub edid_product_code: Option<String>,
    #[serde(default)]
    pub output_technology: Option<String>,
    #[serde(default)]
    pub orientation: Option<String>,
    #[serde(default)]
    pub dpi: Option<u32>,
    #[serde(default)]
    pub scale_percent: Option<u16>,
    #[serde(default)]
    pub refresh_rate_hz: Option<u32>,
    #[serde(default = "default_monitor_available")]
    pub available: bool,
    #[serde(default)]
    pub observed_at_unix_seconds: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub(crate) struct SignageDisplayRuntimeStatus {
    pub display_id: String,
    pub state: String,
    pub current_media_sha: Option<String>,
    pub last_error: Option<String>,
    #[serde(default)]
    pub active_campaign_id: Option<String>,
    #[serde(default)]
    pub active_playlist_id: Option<String>,
    #[serde(default)]
    pub player_pid: Option<u32>,
    #[serde(default)]
    pub uptime_seconds: Option<u64>,
    #[serde(default)]
    pub restart_count: Option<u32>,
    #[serde(default)]
    pub cache_bytes: Option<u64>,
    #[serde(default)]
    pub cached_assets_count: Option<usize>,
    #[serde(default)]
    pub observed_at_unix_seconds: u64,
}

#[derive(Clone, Debug)]
pub(crate) struct SignageActor(pub String);

#[derive(Clone)]
pub(crate) struct AppState {
    pub(crate) pool: PgPool,
    demo: Arc<Mutex<DemoRuntime>>,
    devices: Arc<Mutex<devices::DeviceRegistry>>,
    installation: Arc<installation::InstallationIdentity>,
    license: Arc<Mutex<license::LicenseRuntime>>,
    signage_monitors: Arc<Mutex<Vec<SignageMonitorInfo>>>,
    signage_statuses: Arc<Mutex<Vec<SignageDisplayRuntimeStatus>>>,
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
    migrations: db::MigrationStatus,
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
    migration_database_url: Option<String>,
    app_role: String,
    demo_state_path: PathBuf,
    device_registry_path: PathBuf,
    installation_state_path: PathBuf,
    license_state_path: PathBuf,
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

fn validate_loopback_bind(bind: SocketAddr) -> anyhow::Result<SocketAddr> {
    if !bind.ip().is_loopback() {
        anyhow::bail!("POS_STORE_BIND must remain on loopback until LAN TLS is configured");
    }
    Ok(bind)
}

impl Config {
    fn from_env() -> anyhow::Result<Self> {
        let data_dir = default_data_dir()?;
        let bind: SocketAddr = validate_loopback_bind(
            env::var("POS_STORE_BIND")
                .unwrap_or_else(|_| "127.0.0.1:8765".to_string())
                .parse()?,
        )?;
        let database_url = env::var("POS_STORE_DATABASE_URL")
            .map_err(|_| anyhow::anyhow!("POS_STORE_DATABASE_URL is required"))?;
        let migration_database_url = env::var("POS_STORE_MIGRATION_DATABASE_URL")
            .ok()
            .map(|v| validate_database_url(&v))
            .transpose()?;
        let app_role = env::var("POS_STORE_APP_ROLE").unwrap_or_else(|_| "pos_app".to_string());
        if !db::valid_sql_role_identifier(&app_role) {
            anyhow::bail!("POS_STORE_APP_ROLE must be a valid lowercase SQL role identifier");
        }
        if app_role != "pos_app" {
            anyhow::bail!(
                "POS_STORE_APP_ROLE must be 'pos_app' because the embedded SQL migrations grant runtime privileges to that role"
            );
        }
        let demo_state_path = env::var_os("POS_DEMO_STATE_PATH")
            .map(PathBuf::from)
            .unwrap_or_else(|| data_dir.join("pos-demo-state.json"));
        let device_registry_path = env::var_os("POS_DEVICE_REGISTRY_PATH")
            .map(PathBuf::from)
            .unwrap_or_else(|| data_dir.join("pos-devices.json"));
        let installation_state_path = env::var_os("POS_INSTALLATION_STATE_PATH")
            .map(PathBuf::from)
            .unwrap_or_else(|| data_dir.join("pos-installation.json"));
        let license_state_path = env::var_os("POS_LICENSE_STATE_PATH")
            .map(PathBuf::from)
            .unwrap_or_else(|| data_dir.join("pos-license.json"));
        let admin_token = env::var("POS_LOCAL_ADMIN_TOKEN").ok();
        if admin_token.as_ref().is_some_and(|token| token.len() < 32) {
            anyhow::bail!("POS_LOCAL_ADMIN_TOKEN must contain at least 32 characters");
        }
        Ok(Self {
            bind,
            database_url: validate_database_url(&database_url)?,
            migration_database_url,
            app_role,
            demo_state_path,
            device_registry_path,
            installation_state_path,
            license_state_path,
            admin_token,
        })
    }
}

fn validate_database_url(value: &str) -> anyhow::Result<String> {
    db::validate_postgres_url(value, "POS_STORE_DATABASE_URL")
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize)]
struct PersistedDemo {
    started: bool,
    /// Cumulative seconds while the local POS service is running.
    /// Unknown legacy calendar fields are intentionally ignored on load.
    accumulated_runtime_seconds: u64,
}

struct DemoRuntime {
    persisted: PersistedDemo,
    session_started: Option<Instant>,
    state_path: PathBuf,
}

impl DemoRuntime {
    async fn load(path: PathBuf) -> anyhow::Result<Self> {
        let persisted = match tokio::fs::read(&path).await {
            Ok(bytes) => serde_json::from_slice::<PersistedDemo>(&bytes)?,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => PersistedDemo::default(),
            Err(error) => return Err(error.into()),
        };
        let session_started = persisted.started.then(Instant::now);
        Ok(Self {
            persisted,
            session_started,
            state_path: path,
        })
    }

    fn elapsed_seconds(&self) -> u64 {
        if !self.persisted.started {
            return 0;
        }
        self.persisted.accumulated_runtime_seconds.saturating_add(
            self.session_started
                .map(|started| started.elapsed().as_secs())
                .unwrap_or(0),
        )
    }

    fn start(&mut self) -> bool {
        if self.persisted.started {
            return false;
        }
        self.persisted.started = true;
        self.persisted.accumulated_runtime_seconds = 0;
        self.session_started = Some(Instant::now());
        true
    }

    async fn checkpoint(&mut self) -> anyhow::Result<()> {
        // The trial consumes time only while this service process is running.
        // Instant is monotonic and is never reconstructed from the PC wall clock.
        let candidate = PersistedDemo {
            started: self.persisted.started,
            accumulated_runtime_seconds: self.elapsed_seconds(),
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
        self.session_started = self.persisted.started.then(Instant::now);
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
    let db_connected = sqlx::query_scalar::<_, i32>("SELECT 1")
        .fetch_one(&state.pool)
        .await
        .is_ok();
    let migrations = if db_connected {
        db::inspect_migrations(&state.pool).await
    } else {
        db::MigrationStatus {
            schema_ready: false,
            applied_count: 0,
            expected_count: db::MIGRATOR.iter().count(),
            pending_versions: db::MIGRATOR.iter().map(|m| m.version).collect(),
            unknown_versions: Vec::new(),
        }
    };
    let ready = db_connected && migrations.schema_ready;
    let status = if ready {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    };
    (
        status,
        Json(ReadinessResponse {
            status: if ready { "ready" } else { "not_ready" },
            database: if db_connected {
                "connected"
            } else {
                "unavailable"
            },
            migrations,
        }),
    )
}

async fn license_status(State(state): State<AppState>) -> Json<license::LicenseStatusSnapshot> {
    let installation_id = state.installation.snapshot().installation_id;
    let now_unix = context::unix_seconds_now() as i64;
    Json(
        state
            .license
            .lock()
            .await
            .status(&installation_id, now_unix),
    )
}

async fn issue_license_challenge(
    State(state): State<AppState>,
    Extension(actor): Extension<auth::AuthenticatedActor>,
) -> Result<Json<license::LicenseStatusSnapshot>, (StatusCode, String)> {
    if !(actor.has_any_org_permission(pos_core::types::Permission::StoreManage)
        || actor.has_any_org_permission(pos_core::types::Permission::UsersManage))
    {
        return Err((
            StatusCode::FORBIDDEN,
            "Permission store.manage ou users.manage requise pour générer un défi d'activation."
                .to_string(),
        ));
    }
    let installation_id = state.installation.snapshot().installation_id;
    let now_unix = context::unix_seconds_now() as i64;
    let snapshot = state
        .license
        .lock()
        .await
        .issue_challenge(&installation_id, now_unix)
        .await
        .map_err(|err| (StatusCode::INTERNAL_SERVER_ERROR, err.to_string()))?;
    Ok(Json(snapshot))
}

async fn activate_license(
    State(state): State<AppState>,
    Extension(actor): Extension<auth::AuthenticatedActor>,
    Json(input): Json<serde_json::Value>,
) -> Result<Json<license::LicenseStatusSnapshot>, (StatusCode, String)> {
    if !(actor.has_any_org_permission(pos_core::types::Permission::StoreManage)
        || actor.has_any_org_permission(pos_core::types::Permission::UsersManage))
    {
        return Err((
            StatusCode::FORBIDDEN,
            "Permission store.manage ou users.manage requise pour activer une licence.".to_string(),
        ));
    }
    let envelope_bytes = if let Some(raw_str) = input.get("envelope_json").and_then(|v| v.as_str())
    {
        raw_str.as_bytes().to_vec()
    } else if let Some(obj) = input.get("envelope") {
        serde_json::to_vec(obj).map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?
    } else {
        serde_json::to_vec(&input).map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?
    };
    let installation_id = state.installation.snapshot().installation_id;
    let now_unix = context::unix_seconds_now() as i64;
    let snapshot = state
        .license
        .lock()
        .await
        .activate_envelope(&envelope_bytes, &installation_id, now_unix)
        .await
        .map_err(|err| (StatusCode::UNPROCESSABLE_ENTITY, err.to_string()))?;
    Ok(Json(snapshot))
}

async fn sync_status(
    State(state): State<AppState>,
    Extension(actor): Extension<auth::AuthenticatedActor>,
) -> Result<Json<SyncStatusResponse>, (StatusCode, String)> {
    if !actor.has_any_org_permission(pos_core::types::Permission::SyncManage) {
        return Err((
            StatusCode::FORBIDDEN,
            "Permission sync.manage requise pour consulter la synchronisation".to_string(),
        ));
    }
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
        .get("x-pos-device-token")
        .and_then(|v| v.to_str().ok())
        .or_else(|| {
            request
                .headers()
                .get("authorization")
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.strip_prefix("Bearer "))
        });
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

pub(crate) fn constant_time_token_eq(expected: &str, candidate: &str) -> bool {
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

async fn signage_access_gate(
    State(state): State<AppState>,
    mut request: Request,
    next: Next,
) -> Response {
    let supplied_admin = request
        .headers()
        .get("x-pos-admin-token")
        .and_then(|value| value.to_str().ok());
    if let Some(candidate) = supplied_admin {
        let Some(expected) = state.admin_token.as_deref() else {
            return (
                StatusCode::SERVICE_UNAVAILABLE,
                "Administration locale verrouillée : POS_LOCAL_ADMIN_TOKEN n'est pas configuré",
            )
                .into_response();
        };
        if !constant_time_token_eq(expected, candidate) {
            return (
                StatusCode::UNAUTHORIZED,
                "Jeton administrateur local refusé",
            )
                .into_response();
        }
        request
            .extensions_mut()
            .insert(SignageActor("local_admin_token".to_string()));
        return next.run(request).await;
    }

    let device_id = request
        .headers()
        .get("x-pos-device-id")
        .and_then(|v| v.to_str().ok());
    let device_token = request
        .headers()
        .get("x-pos-device-token")
        .and_then(|v| v.to_str().ok());
    let session_token = auth::extract_session_token(request.headers()).map(str::to_string);

    if let (Some(dev_id), Some(dev_tok), Some(sess_tok)) = (device_id, device_token, session_token)
    {
        let authorized_device = match state.devices.lock().await.authorize(dev_id, dev_tok).await {
            Ok(ok) => ok,
            Err(_) => {
                return (
                    StatusCode::SERVICE_UNAVAILABLE,
                    "Registre des postes indisponible",
                )
                    .into_response()
            }
        };
        if !authorized_device {
            return (
                StatusCode::UNAUTHORIZED,
                "Poste POS non autorisé ou révoqué",
            )
                .into_response();
        }
        let actor = match auth::load_actor_by_token(&state.pool, &sess_tok).await {
            Ok(actor) => actor,
            Err(resp) => return resp,
        };
        if actor.must_change_password {
            return (
                StatusCode::FORBIDDEN,
                "Changement du mot de passe initial requis avant de gérer l'affichage",
            )
                .into_response();
        }
        let organization_id = request
            .headers()
            .get("x-pos-organization-id")
            .and_then(|value| value.to_str().ok())
            .and_then(|value| uuid::Uuid::parse_str(value).ok());
        let store_id = request
            .headers()
            .get("x-pos-store-id")
            .and_then(|value| value.to_str().ok())
            .and_then(|value| uuid::Uuid::parse_str(value).ok());
        let (Some(organization_id), Some(store_id)) = (organization_id, store_id) else {
            return (
                StatusCode::BAD_REQUEST,
                "Contexte organisation et magasin requis pour accéder au signage",
            )
                .into_response();
        };
        let read_only_request = request.method() == axum::http::Method::GET
            || request.method() == axum::http::Method::HEAD
            || request.uri().path() == "/api/v1/signage/simulate";
        let required_permission = if read_only_request {
            pos_core::types::Permission::SignageView
        } else {
            pos_core::types::Permission::SignageManage
        };
        if !actor.has_permission(organization_id, Some(store_id), required_permission) {
            let message = if read_only_request {
                "Permission signage.view requise pour consulter l'affichage dynamique"
            } else {
                "Permission signage.manage requise pour modifier l'affichage dynamique"
            };
            return (StatusCode::FORBIDDEN, message).into_response();
        }
        let label = format!("user:{}", actor.username);
        request.extensions_mut().insert(SignageActor(label));
        return next.run(request).await;
    }

    if state.admin_token.is_none() {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            "Administration signage verrouillée : configurez POS_LOCAL_ADMIN_TOKEN ou connectez un poste appairé avec signage.view/signage.manage",
        )
            .into_response();
    }

    (
        StatusCode::UNAUTHORIZED,
        "Authentification administrateur ou session signage.view/signage.manage requise",
    )
        .into_response()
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

/// Gate the registered business API routes: either a valid local commercial
/// license bound to this installation or an active local demo is required.
async fn entitlement_business_gate(
    State(state): State<AppState>,
    request: Request,
    next: Next,
) -> Response {
    let installation_id = state.installation.snapshot().installation_id;
    let now_unix = context::unix_seconds_now() as i64;
    if state
        .license
        .lock()
        .await
        .has_valid_entitlement(&installation_id, now_unix)
    {
        return next.run(request).await;
    }

    let decision = demo_access_decision(&state.demo.lock().await.status());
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
    let newly_started = demo.start();
    if newly_started {
        if let Err(error) = demo.checkpoint().await {
            // A failed durable write must not leave a trial started only in RAM:
            // otherwise a retry could report success without persisting the start.
            demo.persisted = previous_persisted;
            demo.session_started = previous_session_started;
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
pub(crate) struct SignageConfigSnapshot {
    pub revision: i64,
    pub config: pos_signage::SignageConfig,
}

#[derive(Serialize)]
struct SignageAuditEntry {
    id: i64,
    action: String,
    config_revision: i64,
    actor_id: String,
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
    Extension(SignageActor(actor_id)): Extension<SignageActor>,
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
        "INSERT INTO pos_signage_audit (action, config_revision, actor_id, details) VALUES ('config_updated', $1, $2, $3)",
    )
    .bind(revision)
    .bind(&actor_id)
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

#[derive(Deserialize)]
struct SignageAuditQuery {
    action: Option<String>,
    limit: Option<i64>,
}

async fn list_signage_audit(
    State(state): State<AppState>,
    axum::extract::Query(query): axum::extract::Query<SignageAuditQuery>,
) -> Result<Json<Vec<SignageAuditEntry>>, (StatusCode, String)> {
    let limit = query.limit.unwrap_or(100).clamp(1, 200);
    let action_filter = query
        .action
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 64)
        .map(ToString::to_string);
    let rows = sqlx::query_as::<_, (i64, String, i64, String, serde_json::Value, String)>(
        "SELECT id, action, config_revision, actor_id, details, to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')
         FROM pos_signage_audit
         WHERE ($1::text IS NULL OR action = $1)
         ORDER BY id DESC
         LIMIT $2",
    )
    .bind(action_filter)
    .bind(limit)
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
                actor_id: row.3,
                details: row.4,
                occurred_at: row.5,
            })
            .collect(),
    ))
}

fn app(state: AppState) -> Router {
    let auth_self_routes = Router::new()
        .route("/api/v1/auth/me", get(auth::me))
        .route("/api/v1/auth/logout", post(auth::logout))
        .route("/api/v1/auth/password/change", post(auth::change_password))
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            auth::session_gate,
        ));

    let auth_protected_routes = Router::new()
        .route("/api/v1/auth/cloud/link", post(auth::link_cloud_identity))
        .route(
            "/api/v1/auth/cloud/unlink",
            post(auth::unlink_cloud_identity),
        )
        .route("/api/v1/auth/organizations", get(auth::list_organizations))
        .route("/api/v1/auth/stores", post(auth::create_store))
        .route(
            "/api/v1/auth/users",
            get(auth::list_users).post(auth::create_user),
        )
        .route("/api/v1/auth/users/status", post(auth::set_user_status))
        .route(
            "/api/v1/auth/users/revoke-sessions",
            post(auth::revoke_user_sessions),
        )
        .route("/api/v1/auth/memberships", post(auth::upsert_membership))
        .route("/api/v1/auth/password/reset/issue", post(auth::issue_reset))
        .route("/api/v1/auth/audit", get(auth::list_auth_audit))
        .route("/api/v1/license/challenge", post(issue_license_challenge))
        .route("/api/v1/license/activate", post(activate_license))
        .route_layer(middleware::from_fn(auth::require_password_updated))
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            auth::session_gate,
        ));

    // Backup/verify/restore remain accessible to authenticated Owners on paired terminals even after demo expiry.
    let recovery_routes = Router::new()
        .route("/api/v1/recovery/backup", get(recovery::export_backup))
        .route("/api/v1/recovery/verify", post(recovery::verify_backup))
        .route("/api/v1/recovery/restore", post(recovery::restore_backup))
        .route_layer(middleware::from_fn(auth::require_password_updated))
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            auth::session_gate,
        ))
        .route_layer(middleware::from_fn_with_state(
            Arc::clone(&state.devices),
            device_gate,
        ));

    // Keep all transactional business routes in this gated router.
    let business_routes = Router::new()
        .route("/api/v1/sync/status", get(sync_status))
        .route("/api/v1/sync/outbox", get(sync::list_outbox_events))
        .route("/api/v1/sync/outbox/ack", post(sync::ack_outbox_event))
        .route("/api/v1/sync/inbox", post(sync::ingest_inbox_event))
        .route(
            "/api/v1/stores/{store_id}/access",
            get(auth::check_store_access),
        )
        // POS Register & Sales & Returns
        .route(
            "/api/v1/stores/{store_id}/register",
            get(pos::get_current_register),
        )
        .route(
            "/api/v1/stores/{store_id}/registers",
            get(pos::list_registers).post(pos::create_register),
        )
        .route(
            "/api/v1/stores/{store_id}/register/open",
            post(pos::open_register),
        )
        .route(
            "/api/v1/stores/{store_id}/register/close",
            post(pos::close_register),
        )
        .route(
            "/api/v1/stores/{store_id}/register/cash-movements",
            post(pos::record_cash_movement),
        )
        .route(
            "/api/v1/stores/{store_id}/register/sessions",
            get(pos::list_register_sessions),
        )
        .route(
            "/api/v1/stores/{store_id}/register/sessions/{session_id}/cash-movements",
            get(pos::list_cash_movements),
        )
        .route(
            "/api/v1/stores/{store_id}/register/sessions/{session_id}/z-report",
            get(pos::get_session_z_report),
        )
        .route(
            "/api/v1/stores/{store_id}/sales",
            get(pos::list_sales).post(pos::finalize_sale),
        )
        .route(
            "/api/v1/stores/{store_id}/ticket-drafts",
            get(pos::list_ticket_drafts).put(pos::save_ticket_draft),
        )
        .route(
            "/api/v1/stores/{store_id}/ticket-drafts/{draft_id}",
            delete(pos::delete_ticket_draft),
        )
        .route(
            "/api/v1/stores/{store_id}/sales/{sale_id}",
            get(pos::get_sale_receipt)
                .patch(pos::reject_sale_mutation)
                .delete(pos::reject_sale_mutation),
        )
        .route(
            "/api/v1/stores/{store_id}/sales/{sale_id}/receipt",
            get(printer::get_sale_receipt_preview),
        )
        .route(
            "/api/v1/stores/{store_id}/printers/print-sale",
            post(printer::print_sale_receipt),
        )
        .route(
            "/api/v1/stores/{store_id}/printers/print-z-report",
            post(printer::print_z_report),
        )
        .route(
            "/api/v1/stores/{store_id}/printers/test",
            post(printer::print_test_ticket),
        )
        .route(
            "/api/v1/stores/{store_id}/returns",
            get(pos::list_returns).post(pos::create_pos_return),
        )
        .route(
            "/api/v1/stores/{store_id}/returns/{return_id}/transition",
            post(pos::transition_return_handler),
        )
        // Catalog, Stock, Inventory Counts, Suppliers, Purchase Orders
        .route(
            "/api/v1/stores/{store_id}/products",
            get(catalog::list_products).post(catalog::create_product),
        )
        .route(
            "/api/v1/stores/{store_id}/products/scan",
            get(catalog::scan_product),
        )
        .route(
            "/api/v1/stores/{store_id}/products/{product_id}",
            patch(catalog::update_product),
        )
        .route("/api/v1/stores/{store_id}/stock", get(catalog::list_stock))
        .route(
            "/api/v1/stores/{store_id}/stock/adjust",
            post(catalog::adjust_stock),
        )
        .route(
            "/api/v1/stores/{store_id}/stock-counts",
            get(catalog::list_stock_counts).post(catalog::start_stock_count),
        )
        .route(
            "/api/v1/stores/{store_id}/stock-counts/{count_id}/lines",
            post(catalog::record_stock_count_line),
        )
        .route(
            "/api/v1/stores/{store_id}/stock-counts/{count_id}/finalize",
            post(catalog::finalize_stock_count),
        )
        .route(
            "/api/v1/stores/{store_id}/stock-counts/{count_id}/cancel",
            post(catalog::cancel_stock_count),
        )
        .route(
            "/api/v1/stores/{store_id}/suppliers",
            get(catalog::list_suppliers).post(catalog::create_supplier),
        )
        .route(
            "/api/v1/stores/{store_id}/suppliers/{supplier_id}",
            patch(catalog::update_supplier),
        )
        .route(
            "/api/v1/stores/{store_id}/purchase-orders",
            get(catalog::list_purchase_orders).post(catalog::create_purchase_order),
        )
        .route(
            "/api/v1/stores/{store_id}/purchase-orders/{po_id}/cancel",
            post(catalog::cancel_purchase_order),
        )
        .route(
            "/api/v1/stores/{store_id}/purchase-orders/{po_id}/receive",
            post(catalog::receive_purchase_order_handler),
        )
        // Orders, Delivery Zones, COD Collections & Reconciliation
        .route(
            "/api/v1/stores/{store_id}/delivery-zones",
            get(orders::list_delivery_zones).post(orders::upsert_delivery_zone_handler),
        )
        .route(
            "/api/v1/stores/{store_id}/orders",
            get(orders::list_orders).post(orders::create_order),
        )
        .route(
            "/api/v1/stores/{store_id}/orders/{order_id}",
            get(orders::get_order),
        )
        .route(
            "/api/v1/stores/{store_id}/orders/{order_id}/transition",
            post(orders::transition_order_handler),
        )
        .route(
            "/api/v1/stores/{store_id}/orders/{order_id}/delivery-transition",
            post(orders::transition_delivery_handler),
        )
        .route(
            "/api/v1/stores/{store_id}/orders/{order_id}/delivery-attempt",
            post(orders::record_delivery_attempt_handler),
        )
        .route(
            "/api/v1/stores/{store_id}/orders/{order_id}/cod",
            post(orders::record_cod_handler),
        )
        .route(
            "/api/v1/stores/{store_id}/cod/collections",
            get(orders::list_cod_collections),
        )
        .route(
            "/api/v1/stores/{store_id}/cod/reconcile",
            post(orders::reconcile_cod_handler),
        )
        .route(
            "/api/v1/stores/{store_id}/cod/reconciliations",
            get(orders::list_cod_reconciliations),
        )
        // Reports, CSV Export, Audit & Store Settings
        .route(
            "/api/v1/stores/{store_id}/reports/margins",
            get(reports::get_margin_report),
        )
        .route(
            "/api/v1/stores/{store_id}/reports/analytics",
            get(reports::get_demand_profit_analytics),
        )
        .route(
            "/api/v1/stores/{store_id}/reports/sales.csv",
            get(reports::export_sales_csv),
        )
        .route(
            "/api/v1/stores/{store_id}/audit",
            get(reports::list_store_audit),
        )
        .route(
            "/api/v1/stores/{store_id}/settings",
            get(reports::get_store_settings).put(reports::update_store_settings),
        )
        .route_layer(middleware::from_fn(auth::require_password_updated))
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            auth::session_gate,
        ))
        .route_layer(middleware::from_fn_with_state(
            Arc::clone(&state.devices),
            device_gate,
        ))
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            entitlement_business_gate,
        ));

    let signage_admin_routes = Router::new()
        .route(
            "/api/v1/signage/config",
            get(get_signage_config).put(update_signage_config),
        )
        .route("/api/v1/signage/audit", get(list_signage_audit))
        .route("/api/v1/signage/monitors", get(signage_media::monitors))
        .route("/api/v1/signage/status", get(signage_media::statuses))
        .route(
            "/api/v1/signage/cache/stats",
            get(signage_media::cache_stats),
        )
        .route("/api/v1/signage/simulate", post(signage_media::simulate))
        .route(
            "/api/v1/signage/release",
            post(signage_media::release_screens),
        )
        .route("/api/v1/signage/media/import", post(signage_media::import))
        .route(
            "/api/v1/signage/media/upload",
            post(signage_media::upload)
                .layer(axum::extract::DefaultBodyLimit::max(36 * 1024 * 1024)),
        )
        .route(
            "/api/v1/signage/media/purge",
            post(signage_media::purge_cache),
        )
        .route(
            "/api/v1/signage/media/{id}/pin",
            post(signage_media::set_media_pin),
        )
        .route(
            "/api/v1/signage/media/{sha}",
            get(signage_media::file).delete(signage_media::remove_media),
        )
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            signage_access_gate,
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
        .route("/api/v1/license/status", get(license_status))
        .route("/api/v1/demo/status", get(demo_status))
        .route("/api/v1/demo/start", post(start_demo))
        .route("/api/v1/auth/bootstrap-status", get(auth::bootstrap_status))
        .route("/api/v1/auth/bootstrap", post(auth::bootstrap_owner))
        .route("/api/v1/auth/login", post(auth::login))
        .route(
            "/api/v1/auth/password/reset/consume",
            post(auth::consume_reset),
        )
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
            "/api/v1/signage/player/status",
            post(signage_media::update_status),
        )
        .route(
            "/api/v1/signage/player/events",
            post(signage_media::ingest_player_events),
        )
        .route(
            "/api/v1/signage/player/media/{sha}",
            get(signage_media::file),
        )
        // Pairing requests are public on loopback; approval and device management are not.
        .route("/api/v1/devices/request", post(request_device_pairing))
        .merge(auth_self_routes)
        .merge(auth_protected_routes)
        .merge(recovery_routes)
        .merge(device_admin_routes)
        .merge(signage_admin_routes)
        .merge(business_routes)
        .with_state(state)
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let config = Config::from_env()?;
    let args: Vec<String> = env::args().collect();
    let migrate_only = args.iter().any(|arg| arg == "--migrate-only");
    let run_migrations = migrate_only
        || args.iter().any(|arg| arg == "--migrate")
        || env::var("POS_RUN_MIGRATIONS")
            .is_ok_and(|value| value == "1" || value.eq_ignore_ascii_case("true"));

    if run_migrations {
        let Some(migration_url) = config.migration_database_url.as_deref() else {
            anyhow::bail!(
                "POS_STORE_MIGRATION_DATABASE_URL is required when --migrate / POS_RUN_MIGRATIONS is set"
            );
        };
        db::validate_migration_and_runtime_separation(migration_url, &config.database_url)?;
        let count =
            db::run_migrations(migration_url, &config.database_url, &config.app_role).await?;
        eprintln!(
            "Applied/verified {count} local PostgreSQL migrations (runtime role: {}).",
            config.app_role
        );
        if migrate_only {
            return Ok(());
        }
    }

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
    let license = Arc::new(Mutex::new(
        license::LicenseRuntime::load(
            config.license_state_path,
            license::load_public_keys_from_env(),
        )
        .await?,
    ));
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
            license: Arc::clone(&license),
            signage_monitors: Arc::new(Mutex::new(Vec::new())),
            signage_statuses: Arc::new(Mutex::new(Vec::new())),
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
    fn store_server_bind_is_loopback_only_until_lan_tls_exists() {
        assert!(validate_loopback_bind("127.0.0.1:8765".parse().unwrap()).is_ok());
        assert!(validate_loopback_bind("[::1]:8765".parse().unwrap()).is_ok());
        assert!(validate_loopback_bind("0.0.0.0:8765".parse().unwrap()).is_err());
        assert!(validate_loopback_bind("192.168.1.10:8765".parse().unwrap()).is_err());
    }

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

    #[test]
    fn demo_consumes_only_monotonic_runtime_while_service_is_running() {
        let runtime = DemoRuntime {
            persisted: PersistedDemo {
                started: true,
                accumulated_runtime_seconds: 120,
            },
            session_started: Some(Instant::now() - Duration::from_secs(300)),
            state_path: PathBuf::from("unused.json"),
        };
        let elapsed = runtime.elapsed_seconds();
        assert!((420..=421).contains(&elapsed));
        assert_eq!(
            demo_policy::state(Some(elapsed)),
            demo_policy::DemoState::Active {
                remaining_seconds: 15 * 24 * 60 * 60 - elapsed
            }
        );
    }

    #[tokio::test]
    async fn demo_checkpoint_persists_active_runtime_and_restart_pauses_the_trial() {
        let path = std::env::temp_dir().join(format!(
            "pos-demo-active-runtime-{}-{}.json",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let mut runtime = DemoRuntime {
            persisted: PersistedDemo {
                started: true,
                accumulated_runtime_seconds: 120,
            },
            session_started: Some(Instant::now() - Duration::from_secs(5)),
            state_path: path.clone(),
        };
        runtime.checkpoint().await.unwrap();
        let saved = runtime.persisted.accumulated_runtime_seconds;
        assert!(saved >= 125);

        let restarted = DemoRuntime::load(path.clone()).await.unwrap();
        let resumed = restarted.elapsed_seconds();
        assert!(resumed >= saved);
        assert!(resumed <= saved + 1);
        tokio::fs::remove_file(path).await.unwrap();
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

    async fn test_app_with_license(
        admin_token: Option<String>,
        suffix: &str,
        keys: std::collections::BTreeMap<String, String>,
    ) -> Router {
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
        let license = Arc::new(Mutex::new(
            license::LicenseRuntime::load(root.join("license.json"), keys)
                .await
                .expect("license runtime"),
        ));
        app(AppState {
            pool,
            demo,
            devices,
            installation,
            license,
            signage_monitors: Arc::new(Mutex::new(Vec::new())),
            signage_statuses: Arc::new(Mutex::new(Vec::new())),
            admin_token: Arc::new(admin_token),
        })
    }

    async fn test_app(admin_token: Option<String>, suffix: &str) -> Router {
        test_app_with_license(admin_token, suffix, std::collections::BTreeMap::new()).await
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
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let state_path = root.join("demo.json");
        tokio::fs::create_dir_all(state_path.with_extension("json.tmp"))
            .await
            .expect("create blocking temp path");
        let demo = Arc::new(Mutex::new(DemoRuntime {
            persisted: PersistedDemo::default(),
            session_started: None,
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
        let license = Arc::new(Mutex::new(
            license::LicenseRuntime::load(
                root.join("license.json"),
                std::collections::BTreeMap::new(),
            )
            .await
            .expect("license runtime"),
        ));
        let state = AppState {
            pool,
            demo: Arc::clone(&demo),
            devices,
            installation,
            license,
            signage_monitors: Arc::new(Mutex::new(Vec::new())),
            signage_statuses: Arc::new(Mutex::new(Vec::new())),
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
            },
            session_started: Some(Instant::now()),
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

    #[tokio::test]
    async fn local_auth_routes_fail_closed_without_session() {
        use axum::body::Body;
        use axum::http::{Request, StatusCode};
        use tower::ServiceExt;

        let router = test_app(None, "auth-fail-closed").await;
        for (method, uri) in [
            ("GET", "/api/v1/auth/me"),
            ("POST", "/api/v1/auth/logout"),
            ("POST", "/api/v1/auth/password/change"),
            ("GET", "/api/v1/auth/organizations"),
            (
                "GET",
                "/api/v1/auth/users?organization_id=00000000-0000-0000-0000-000000000000",
            ),
            ("POST", "/api/v1/auth/users"),
            ("POST", "/api/v1/auth/users/status"),
            ("POST", "/api/v1/auth/users/revoke-sessions"),
            ("POST", "/api/v1/auth/memberships"),
            ("POST", "/api/v1/auth/password/reset/issue"),
            (
                "GET",
                "/api/v1/auth/audit?organization_id=00000000-0000-0000-0000-000000000000",
            ),
        ] {
            let response = router
                .clone()
                .oneshot(
                    Request::builder()
                        .method(method)
                        .uri(uri)
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(
                response.status(),
                StatusCode::UNAUTHORIZED,
                "{method} {uri} must reject unauthenticated callers"
            );
        }
    }

    #[tokio::test]
    async fn business_routes_require_demo_or_license_while_recovery_remains_gated_by_auth_only() {
        use axum::body::Body;
        use axum::http::{Request, StatusCode};
        use tower::ServiceExt;

        let router = test_app(None, "entitlement-gate").await;

        let blocked_business = router
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/v1/stores/00000000-0000-0000-0000-000000000000/sales")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(blocked_business.status(), StatusCode::LOCKED);

        let recovery_requires_device_auth = router
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/v1/recovery/verify")
                    .header("content-type", "application/json")
                    .body(Body::from("{}"))
                    .unwrap(),
            )
            .await
            .unwrap();
        // Recovery routes skip entitlement_business_gate so owners can export/restore even after demo expires,
        // reaching device_gate (401) rather than 423 LOCKED.
        assert_eq!(
            recovery_requires_device_auth.status(),
            StatusCode::UNAUTHORIZED
        );

        let license_status_resp = router
            .oneshot(
                Request::builder()
                    .uri("/api/v1/license/status")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(license_status_resp.status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn signage_admin_routes_fail_closed_and_accept_valid_admin_token() {
        use axum::body::Body;
        use axum::http::{Request, StatusCode};
        use tower::ServiceExt;

        let no_secret_app = test_app(None, "signage-no-secret").await;
        let resp_503 = no_secret_app
            .oneshot(
                Request::builder()
                    .uri("/api/v1/signage/monitors")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp_503.status(), StatusCode::SERVICE_UNAVAILABLE);

        let token = "0123456789abcdef0123456789abcdef";
        let app = test_app(Some(token.to_string()), "signage-with-secret").await;
        let resp_401 = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/v1/signage/monitors")
                    .header("x-pos-admin-token", "invalid")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp_401.status(), StatusCode::UNAUTHORIZED);

        let resp_ok = app
            .oneshot(
                Request::builder()
                    .uri("/api/v1/signage/monitors")
                    .header("x-pos-admin-token", token)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp_ok.status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn signage_runtime_status_and_new_admin_routes_enforce_validation_and_auth() {
        use axum::body::{to_bytes, Body};
        use axum::http::{Request, StatusCode};
        use tower::ServiceExt;

        let token = "0123456789abcdef0123456789abcdef";
        let app = test_app(Some(token.to_string()), "signage-status-routes").await;

        let bad_status = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/v1/signage/player/status")
                    .header("content-type", "application/json")
                    .body(Body::from(
                        r#"[{"display_id":"vitrine","state":"bogus_state","current_media_sha":null,"last_error":null}]"#,
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(bad_status.status(), StatusCode::UNPROCESSABLE_ENTITY);

        let good_sha = "a".repeat(64);
        let good_status = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/v1/signage/player/status")
                    .header("content-type", "application/json")
                    .body(Body::from(format!(
                        r#"[{{"display_id":"vitrine","state":"playing","current_media_sha":"{good_sha}","last_error":null}}]"#
                    )))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(good_status.status(), StatusCode::NO_CONTENT);

        let read_status = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/v1/signage/status")
                    .header("x-pos-admin-token", token)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(read_status.status(), StatusCode::OK);
        let status_body = to_bytes(read_status.into_body(), usize::MAX).await.unwrap();
        let parsed: Vec<SignageDisplayRuntimeStatus> =
            serde_json::from_slice(&status_body).unwrap();
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].display_id, "vitrine");
        assert_eq!(parsed[0].state, "playing");

        for (method, uri, body) in [
            ("GET", "/api/v1/signage/status", ""),
            ("GET", "/api/v1/signage/cache/stats", ""),
            ("POST", "/api/v1/signage/simulate", "{}"),
            ("POST", "/api/v1/signage/release", ""),
            (
                "POST",
                "/api/v1/signage/media/upload",
                r#"{"filename":"a.png","data_base64":"AAAA"}"#,
            ),
            (
                "POST",
                "/api/v1/signage/media/promo.png/pin",
                r#"{"pinned":true}"#,
            ),
            ("POST", "/api/v1/signage/media/purge", ""),
            ("DELETE", "/api/v1/signage/media/promo.png", ""),
        ] {
            let mut req = Request::builder().method(method).uri(uri);
            if !body.is_empty() {
                req = req.header("content-type", "application/json");
            }
            let resp = app
                .clone()
                .oneshot(req.body(Body::from(body.to_string())).unwrap())
                .await
                .unwrap();
            assert_eq!(
                resp.status(),
                StatusCode::UNAUTHORIZED,
                "{method} {uri} must require signage admin/store.manage auth"
            );
        }

        let bad_event = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/v1/signage/player/events")
                    .header("content-type", "application/json")
                    .body(Body::from(r#"[{"event_type":"unknown_event"}]"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(bad_event.status(), StatusCode::UNPROCESSABLE_ENTITY);

        let bad_monitor = app
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/v1/signage/player/monitors")
                    .header("content-type", "application/json")
                    .body(Body::from(
                        r#"[{"device_path":"\\\\?\\DISPLAY#DEL","gdi_name":"\\\\.\\DISPLAY2","label":"Dell","x":0,"y":0,"width":1920,"height":1080,"primary":false,"orientation":"upside_down_bogus"}]"#,
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(bad_monitor.status(), StatusCode::UNPROCESSABLE_ENTITY);
    }

    #[tokio::test]
    async fn business_printer_and_sync_routes_fail_closed_even_after_demo_starts() {
        use axum::body::Body;
        use axum::http::{Request, StatusCode};
        use tower::ServiceExt;

        let router = test_app(None, "printer-sync-fail-closed").await;
        let demo_start_resp = router
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/v1/demo/start")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(demo_start_resp.status(), StatusCode::OK);

        let store_id = "00000000-0000-0000-0000-000000000001";
        let sale_id = "00000000-0000-0000-0000-000000000002";
        let entity_id = "00000000-0000-0000-0000-000000000003";
        for (method, uri, body) in [
            (
                "GET",
                format!("/api/v1/stores/{store_id}/sales/{sale_id}/receipt"),
                "",
            ),
            (
                "POST",
                format!("/api/v1/stores/{store_id}/printers/test"),
                r#"{"target":{"kind":"tcp","host":"127.0.0.1","port":9100}}"#,
            ),
            (
                "POST",
                format!("/api/v1/stores/{store_id}/printers/print-sale"),
                r#"{"sale_id":"00000000-0000-0000-0000-000000000002","target":{"kind":"tcp","host":"127.0.0.1","port":9100}}"#,
            ),
            (
                "POST",
                format!("/api/v1/stores/{store_id}/printers/print-z-report"),
                r#"{"session_id":"00000000-0000-0000-0000-000000000003","target":{"kind":"tcp","host":"127.0.0.1","port":9100}}"#,
            ),
            (
                "GET",
                "/api/v1/sync/outbox?organization_id=00000000-0000-0000-0000-000000000001"
                    .to_string(),
                "",
            ),
            (
                "POST",
                "/api/v1/sync/outbox/ack".to_string(),
                r#"{"organization_id":"00000000-0000-0000-0000-000000000001","event_id":"00000000-0000-0000-0000-000000000004","claim_token":"00000000-0000-0000-0000-000000000005","result":"acked","remote_receipt_id":"rcp-1"}"#,
            ),
            ("GET", format!("/api/v1/stores/{store_id}/registers"), ""),
            (
                "POST",
                format!("/api/v1/stores/{store_id}/registers"),
                r#"{"name":"Caisse 2"}"#,
            ),
            (
                "GET",
                format!("/api/v1/stores/{store_id}/register/sessions/{entity_id}/cash-movements"),
                "",
            ),
            (
                "POST",
                format!("/api/v1/stores/{store_id}/register/cash-movements"),
                r#"{"movement_type":"pay_in","amount_minor":1000,"reason":"Fond","idempotency_key":"cm-1"}"#,
            ),
            (
                "POST",
                format!("/api/v1/stores/{store_id}/returns/{entity_id}/transition"),
                r#"{"next_status":"approved"}"#,
            ),
            (
                "PATCH",
                format!("/api/v1/stores/{store_id}/suppliers/{entity_id}"),
                r#"{"name":"Fournisseur Maj"}"#,
            ),
            (
                "POST",
                format!("/api/v1/stores/{store_id}/purchase-orders/{entity_id}/cancel"),
                r#"{"reason":"Erreur"}"#,
            ),
            ("GET", format!("/api/v1/stores/{store_id}/orders"), ""),
            (
                "GET",
                format!("/api/v1/stores/{store_id}/orders/{entity_id}"),
                "",
            ),
            (
                "POST",
                format!("/api/v1/stores/{store_id}/orders/{entity_id}/delivery-attempt"),
                r#"{"reason":"Client absent"}"#,
            ),
            (
                "GET",
                format!("/api/v1/stores/{store_id}/cod/reconciliations"),
                "",
            ),
            (
                "GET",
                format!("/api/v1/stores/{store_id}/reports/margins"),
                "",
            ),
            (
                "GET",
                format!("/api/v1/stores/{store_id}/ticket-drafts"),
                "",
            ),
            (
                "PUT",
                format!("/api/v1/stores/{store_id}/ticket-drafts"),
                r#"{"id":"00000000-0000-0000-0000-000000000001","label":"test","payload":{},"expected_revision":0}"#,
            ),
            (
                "DELETE",
                format!(
                    "/api/v1/stores/{store_id}/ticket-drafts/00000000-0000-0000-0000-000000000001"
                ),
                "",
            ),
            (
                "GET",
                format!("/api/v1/stores/{store_id}/reports/analytics"),
                "",
            ),
            (
                "GET",
                format!("/api/v1/stores/{store_id}/reports/sales.csv"),
                "",
            ),
            ("GET", format!("/api/v1/stores/{store_id}/audit"), ""),
            ("GET", format!("/api/v1/stores/{store_id}/settings"), ""),
            (
                "PUT",
                format!("/api/v1/stores/{store_id}/settings"),
                r#"{"default_tax_bps":1900}"#,
            ),
        ] {
            let mut req = Request::builder().method(method).uri(uri.as_str());
            if !body.is_empty() {
                req = req.header("content-type", "application/json");
            }
            let response = router
                .clone()
                .oneshot(req.body(Body::from(body.to_string())).unwrap())
                .await
                .unwrap();
            assert_eq!(
                response.status(),
                StatusCode::UNAUTHORIZED,
                "{method} {uri} must reject unauthenticated device/session callers even when demo is active"
            );
        }
    }
}

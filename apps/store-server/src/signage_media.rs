//! Imports files dropped in POS_SIGNAGE_MEDIA_DIR into a content-addressed cache.
//! Clients never send paths: the folder is chosen by whoever runs the server.

use std::{
    collections::HashSet,
    fs,
    path::{Path as FsPath, PathBuf},
};

use axum::{
    extract::{Path, Query, State},
    http::{header, StatusCode},
    response::IntoResponse,
    Extension, Json,
};
use base64::Engine as _;
use pos_signage::{
    cache::MediaCache, DisplaySimulation, MediaAsset, MediaKind, ScheduleMoment, SignageConfig,
};
use sha2::{Digest, Sha256};

use crate::{AppState, SignageActor, SignageConfigSnapshot, SignageDisplayRuntimeStatus, SignageMonitorInfo};

const MAX_BYTES: u64 = 200 * 1024 * 1024;
const MAX_UPLOAD_BYTES: usize = 25 * 1024 * 1024;
const MAX_UPLOAD_BASE64_BYTES: usize = 35 * 1024 * 1024;

/// Receives a fresh inventory from the native Windows player.
/// The store server is loopback-only; the admin-facing read route is separately gated.
pub(crate) async fn update_monitors(
    State(state): State<AppState>,
    Json(mut monitors): Json<Vec<SignageMonitorInfo>>,
) -> Result<StatusCode, Failure> {
    if monitors.len() > 32 {
        return Err((
            StatusCode::UNPROCESSABLE_ENTITY,
            "Inventaire limité à 32 écrans".into(),
        ));
    }

    let mut paths = HashSet::new();
    for monitor in &monitors {
        if monitor.device_path.trim().is_empty()
            || monitor.device_path.len() > 1024
            || monitor.gdi_name.trim().is_empty()
            || monitor.gdi_name.len() > 64
            || monitor.label.trim().is_empty()
            || monitor.label.len() > 128
            || !(1..=32_768).contains(&monitor.width)
            || !(1..=32_768).contains(&monitor.height)
            || !(-32_768..=32_768).contains(&monitor.x)
            || !(-32_768..=32_768).contains(&monitor.y)
            || !paths.insert(monitor.device_path.to_ascii_lowercase())
        {
            return Err((
                StatusCode::UNPROCESSABLE_ENTITY,
                "Inventaire écran invalide ou chemin périphérique dupliqué".into(),
            ));
        }
    }

    let observed_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    for monitor in &mut monitors {
        monitor.observed_at_unix_seconds = observed_at;
    }
    *state.signage_monitors.lock().await = monitors;
    Ok(StatusCode::NO_CONTENT)
}

/// Monitor inventory is exposed only through the local admin-token route.
pub(crate) async fn monitors(State(state): State<AppState>) -> Json<Vec<SignageMonitorInfo>> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let inventory = state.signage_monitors.lock().await.clone();
    Json(
        inventory
            .into_iter()
            .filter(|monitor| now.saturating_sub(monitor.observed_at_unix_seconds) <= 90)
            .collect(),
    )
}

fn valid_runtime_state(value: &str) -> bool {
    matches!(
        value,
        "unassigned"
            | "ready"
            | "idle"
            | "playing"
            | "paused"
            | "display_missing"
            | "media_missing"
            | "decoder_error"
            | "stopping"
            | "stopped"
            | "degraded"
    )
}

/// Receives per-display runtime telemetry from the native Windows player on loopback.
pub(crate) async fn update_status(
    State(state): State<AppState>,
    Json(mut entries): Json<Vec<SignageDisplayRuntimeStatus>>,
) -> Result<StatusCode, Failure> {
    if entries.len() > 32 {
        return Err((
            StatusCode::UNPROCESSABLE_ENTITY,
            "Télémétrie limitée à 32 écrans".into(),
        ));
    }

    let mut seen_ids = HashSet::new();
    for entry in &entries {
        if entry.display_id.trim().is_empty()
            || entry.display_id.len() > 128
            || !valid_runtime_state(&entry.state)
            || !seen_ids.insert(entry.display_id.as_str())
        {
            return Err((
                StatusCode::UNPROCESSABLE_ENTITY,
                "Statut d'écran signage invalide ou dupliqué".into(),
            ));
        }
        if let Some(sha) = &entry.current_media_sha {
            if sha.len() != 64 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
                return Err((
                    StatusCode::UNPROCESSABLE_ENTITY,
                    "Empreinte SHA-256 du média en cours invalide".into(),
                ));
            }
        }
        if entry
            .last_error
            .as_ref()
            .is_some_and(|err| err.len() > 512)
        {
            return Err((
                StatusCode::UNPROCESSABLE_ENTITY,
                "Message d'erreur signage trop long".into(),
            ));
        }
    }

    let observed_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    for entry in &mut entries {
        entry.observed_at_unix_seconds = observed_at;
    }
    *state.signage_statuses.lock().await = entries;
    Ok(StatusCode::NO_CONTENT)
}

pub(crate) async fn statuses(
    State(state): State<AppState>,
) -> Json<Vec<SignageDisplayRuntimeStatus>> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let entries = state.signage_statuses.lock().await.clone();
    Json(
        entries
            .into_iter()
            .filter(|entry| now.saturating_sub(entry.observed_at_unix_seconds) <= 90)
            .collect(),
    )
}

type Failure = (StatusCode, String);

fn internal(error: impl std::fmt::Display) -> Failure {
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        format!("Import signage impossible : {error}"),
    )
}

fn media_dir() -> Result<PathBuf, Failure> {
    std::env::var_os("POS_SIGNAGE_MEDIA_DIR")
        .map(PathBuf::from)
        .ok_or((
            StatusCode::SERVICE_UNAVAILABLE,
            "POS_SIGNAGE_MEDIA_DIR n'est pas configuré".into(),
        ))
}

/// The type comes from the file signature, never from the extension.
fn cached_media_is_valid(expected_sha: &str, bytes: &[u8]) -> bool {
    bytes.len() as u64 <= MAX_BYTES
        && format!("{:x}", Sha256::digest(bytes)) == expected_sha.to_ascii_lowercase()
        && sniff(bytes).is_some()
}

fn sniff(bytes: &[u8]) -> Option<(MediaKind, &'static str)> {
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some((MediaKind::Image, "image/jpeg"))
    } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some((MediaKind::Image, "image/png"))
    } else if bytes.len() > 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some((MediaKind::Image, "image/webp"))
    } else if bytes.len() > 12 && &bytes[4..8] == b"ftyp" {
        Some((MediaKind::Video, "video/mp4"))
    } else {
        None
    }
}

fn sanitize_media_filename(raw: &str) -> Result<String, Failure> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > 128
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
        || trimmed.chars().any(|c| c.is_control())
    {
        return Err((
            StatusCode::UNPROCESSABLE_ENTITY,
            "Nom de fichier média invalide".into(),
        ));
    }
    Ok(trimmed.to_string())
}

fn write_cache_atomic(root: &FsPath, sha: &str, bytes: &[u8]) -> std::io::Result<()> {
    let cache = root.join("cache");
    fs::create_dir_all(&cache)?;
    let target = cache.join(sha);
    if !target.exists() {
        let temporary = cache.join(format!("{sha}.{}.tmp", std::process::id()));
        let mut file = fs::File::create(&temporary)?;
        use std::io::Write as _;
        file.write_all(bytes)?;
        file.sync_all()?;
        fs::rename(temporary, target)?;
    }
    Ok(())
}

fn scan(root: &FsPath) -> std::io::Result<Vec<(String, MediaAsset)>> {
    let cache = root.join("cache");
    fs::create_dir_all(&cache)?;
    let mut found = Vec::new();
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        // Symlinks and subfolders are ignored.
        if !entry.file_type()?.is_file() || entry.metadata()?.len() > MAX_BYTES {
            continue;
        }
        let bytes = fs::read(entry.path())?;
        let Some((kind, mime)) = sniff(&bytes) else {
            continue;
        };
        let sha = format!("{:x}", Sha256::digest(&bytes));
        write_cache_atomic(root, &sha, &bytes)?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let duration_seconds = (kind == MediaKind::Image).then_some(10);
        found.push((
            name,
            MediaAsset {
                id: String::new(),
                kind,
                cache_key: format!("sha256/{sha}"),
                content_sha256: sha,
                mime_type: mime.into(),
                duration_seconds,
                enabled: true,
            },
        ));
    }
    found.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(found)
}

pub(crate) async fn import(
    State(state): State<AppState>,
    Extension(SignageActor(actor_id)): Extension<SignageActor>,
) -> Result<Json<usize>, Failure> {
    let root = media_dir()?;
    let found = tokio::task::spawn_blocking(move || scan(&root))
        .await
        .map_err(internal)?
        .map_err(internal)?;

    let mut transaction = state.pool.begin().await.map_err(internal)?;
    let value = sqlx::query_scalar::<_, serde_json::Value>(
        "SELECT config FROM pos_signage_config WHERE singleton = TRUE FOR UPDATE",
    )
    .fetch_one(&mut *transaction)
    .await
    .map_err(internal)?;
    let mut config: SignageConfig = serde_json::from_value(value).map_err(internal)?;

    let mut known: HashSet<String> = config
        .media
        .iter()
        .map(|m| m.content_sha256.clone())
        .collect();
    let mut added = 0;
    for (name, mut asset) in found {
        if !known.insert(asset.content_sha256.clone()) {
            continue;
        }
        asset.id = if config.media.iter().any(|m| m.id == name) {
            format!("{name} ({})", &asset.content_sha256[..8])
        } else {
            name
        };
        config.media.push(asset);
        added += 1;
    }

    if added > 0 {
        config.validate().map_err(internal)?;
        let value = serde_json::to_value(&config).map_err(internal)?;
        let revision = sqlx::query_scalar::<_, i64>(
            "UPDATE pos_signage_config SET config = $1, revision = revision + 1, updated_at = now() WHERE singleton = TRUE RETURNING revision",
        )
        .bind(value)
        .fetch_one(&mut *transaction)
        .await
        .map_err(internal)?;
        sqlx::query(
            "INSERT INTO pos_signage_audit (action, config_revision, actor_id, details) VALUES ('media_imported', $1, $2, $3)",
        )
        .bind(revision)
        .bind(&actor_id)
        .bind(serde_json::json!({ "added": added }))
        .execute(&mut *transaction)
        .await
        .map_err(internal)?;
        transaction.commit().await.map_err(internal)?;
    }
    Ok(Json(added))
}

#[derive(serde::Deserialize)]
pub(crate) struct UploadMediaInput {
    pub filename: String,
    pub data_base64: String,
    pub duration_seconds: Option<u32>,
}

#[derive(serde::Serialize)]
pub(crate) struct UploadMediaReply {
    pub added: bool,
    pub asset: MediaAsset,
    pub snapshot: SignageConfigSnapshot,
}

pub(crate) async fn upload(
    State(state): State<AppState>,
    Extension(SignageActor(actor_id)): Extension<SignageActor>,
    Json(input): Json<UploadMediaInput>,
) -> Result<Json<UploadMediaReply>, Failure> {
    let filename = sanitize_media_filename(&input.filename)?;
    if let Some(duration) = input.duration_seconds {
        if duration == 0 || duration > 86_400 {
            return Err((
                StatusCode::UNPROCESSABLE_ENTITY,
                "Durée média invalide (1 à 86400 s)".into(),
            ));
        }
    }
    let raw_b64 = input
        .data_base64
        .split_once(";base64,")
        .map(|(_, body)| body)
        .unwrap_or(&input.data_base64)
        .trim();
    if raw_b64.is_empty() || raw_b64.len() > MAX_UPLOAD_BASE64_BYTES {
        return Err((
            StatusCode::PAYLOAD_TOO_LARGE,
            "Charge utile média vide ou supérieure à la limite de 25 Mio".into(),
        ));
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(raw_b64)
        .map_err(|_| (StatusCode::BAD_REQUEST, "Contenu base64 invalide".into()))?;
    if bytes.is_empty() || bytes.len() > MAX_UPLOAD_BYTES {
        return Err((
            StatusCode::PAYLOAD_TOO_LARGE,
            "Fichier média vide ou supérieur à 25 Mio".into(),
        ));
    }
    let Some((kind, mime)) = sniff(&bytes) else {
        return Err((
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "Format non supporté : JPEG, PNG, WebP ou MP4 uniquement".into(),
        ));
    };

    let root = media_dir()?;
    let sha = format!("{:x}", Sha256::digest(&bytes));
    let sha_clone = sha.clone();
    tokio::task::spawn_blocking(move || write_cache_atomic(&root, &sha_clone, &bytes))
        .await
        .map_err(internal)?
        .map_err(internal)?;

    let mut transaction = state.pool.begin().await.map_err(internal)?;
    let (current_revision, value) = sqlx::query_as::<_, (i64, serde_json::Value)>(
        "SELECT revision, config FROM pos_signage_config WHERE singleton = TRUE FOR UPDATE",
    )
    .fetch_one(&mut *transaction)
    .await
    .map_err(internal)?;
    let mut config: SignageConfig = serde_json::from_value(value).map_err(internal)?;

    if let Some(existing) = config.media.iter().find(|m| m.content_sha256 == sha).cloned() {
        return Ok(Json(UploadMediaReply {
            added: false,
            asset: existing,
            snapshot: SignageConfigSnapshot {
                revision: current_revision,
                config,
            },
        }));
    }

    let id = if config.media.iter().any(|m| m.id == filename) {
        format!("{filename} ({})", &sha[..8])
    } else {
        filename
    };
    let asset = MediaAsset {
        id,
        kind: kind.clone(),
        cache_key: format!("sha256/{sha}"),
        content_sha256: sha,
        mime_type: mime.into(),
        duration_seconds: input
            .duration_seconds
            .or_else(|| (kind == MediaKind::Image).then_some(10)),
        enabled: true,
    };
    config.media.push(asset.clone());
    config.validate().map_err(|error| {
        (
            StatusCode::UNPROCESSABLE_ENTITY,
            format!("Média refusé : {error}"),
        )
    })?;
    let next_value = serde_json::to_value(&config).map_err(internal)?;
    let revision = sqlx::query_scalar::<_, i64>(
        "UPDATE pos_signage_config SET config = $1, revision = revision + 1, updated_at = now() WHERE singleton = TRUE RETURNING revision",
    )
    .bind(next_value)
    .fetch_one(&mut *transaction)
    .await
    .map_err(internal)?;
    sqlx::query(
        "INSERT INTO pos_signage_audit (action, config_revision, actor_id, details) VALUES ('media_uploaded', $1, $2, $3)",
    )
    .bind(revision)
    .bind(&actor_id)
    .bind(serde_json::json!({ "media_id": &asset.id, "sha256": &asset.content_sha256, "mime_type": &asset.mime_type }))
    .execute(&mut *transaction)
    .await
    .map_err(internal)?;
    transaction.commit().await.map_err(internal)?;

    Ok(Json(UploadMediaReply {
        added: true,
        asset,
        snapshot: SignageConfigSnapshot { revision, config },
    }))
}

pub(crate) async fn remove_media(
    State(state): State<AppState>,
    Extension(SignageActor(actor_id)): Extension<SignageActor>,
    Path(media_id): Path<String>,
) -> Result<Json<SignageConfigSnapshot>, Failure> {
    let mut transaction = state.pool.begin().await.map_err(internal)?;
    let value = sqlx::query_scalar::<_, serde_json::Value>(
        "SELECT config FROM pos_signage_config WHERE singleton = TRUE FOR UPDATE",
    )
    .fetch_one(&mut *transaction)
    .await
    .map_err(internal)?;
    let mut config: SignageConfig = serde_json::from_value(value).map_err(internal)?;

    let Some(pos) = config.media.iter().position(|m| m.id == media_id) else {
        return Err((StatusCode::NOT_FOUND, "Média introuvable".into()));
    };
    let unreferenced: HashSet<String> = config.unreferenced_media_ids().into_iter().collect();
    if !unreferenced.contains(&media_id) {
        return Err((
            StatusCode::CONFLICT,
            "Média utilisé par une playlist ou une bannière ; retirez-le d'abord.".into(),
        ));
    }

    let removed = config.media.remove(pos);
    config.validate().map_err(internal)?;
    let next_value = serde_json::to_value(&config).map_err(internal)?;
    let revision = sqlx::query_scalar::<_, i64>(
        "UPDATE pos_signage_config SET config = $1, revision = revision + 1, updated_at = now() WHERE singleton = TRUE RETURNING revision",
    )
    .bind(next_value)
    .fetch_one(&mut *transaction)
    .await
    .map_err(internal)?;
    sqlx::query(
        "INSERT INTO pos_signage_audit (action, config_revision, actor_id, details) VALUES ('media_deleted', $1, $2, $3)",
    )
    .bind(revision)
    .bind(&actor_id)
    .bind(serde_json::json!({ "media_id": &removed.id, "sha256": &removed.content_sha256 }))
    .execute(&mut *transaction)
    .await
    .map_err(internal)?;
    transaction.commit().await.map_err(internal)?;

    if !config
        .media
        .iter()
        .any(|m| m.content_sha256 == removed.content_sha256)
    {
        if let Ok(root) = media_dir() {
            let file_path = root.join("cache").join(&removed.content_sha256);
            let _ = tokio::fs::remove_file(file_path).await;
        }
    }

    Ok(Json(SignageConfigSnapshot { revision, config }))
}

#[derive(serde::Serialize)]
pub(crate) struct PurgeCacheReply {
    pub removed_media_count: usize,
    pub removed_files_count: usize,
    pub snapshot: SignageConfigSnapshot,
}

fn purge_cache_files(root: &FsPath, active_shas: &HashSet<String>) -> std::io::Result<usize> {
    let mut removed = 0;
    let flat_cache = root.join("cache");
    if flat_cache.exists() {
        for entry in fs::read_dir(&flat_cache)? {
            let entry = entry?;
            if !entry.file_type()?.is_file() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
            if name.len() == 64
                && name.bytes().all(|b| b.is_ascii_hexdigit())
                && !active_shas.contains(&name)
            {
                fs::remove_file(entry.path())?;
                removed += 1;
            }
        }
    }
    if let Ok(sharded) = MediaCache::new(root, MAX_BYTES as usize) {
        if let Ok(sharded_removed) = sharded.purge_unreferenced(active_shas) {
            removed += sharded_removed;
        }
    }
    Ok(removed)
}

pub(crate) async fn purge_cache(
    State(state): State<AppState>,
    Extension(SignageActor(actor_id)): Extension<SignageActor>,
) -> Result<Json<PurgeCacheReply>, Failure> {
    let mut transaction = state.pool.begin().await.map_err(internal)?;
    let (mut revision, value) = sqlx::query_as::<_, (i64, serde_json::Value)>(
        "SELECT revision, config FROM pos_signage_config WHERE singleton = TRUE FOR UPDATE",
    )
    .fetch_one(&mut *transaction)
    .await
    .map_err(internal)?;
    let mut config: SignageConfig = serde_json::from_value(value).map_err(internal)?;

    let unreferenced: HashSet<String> = config.unreferenced_media_ids().into_iter().collect();
    let before = config.media.len();
    if !unreferenced.is_empty() {
        config.media.retain(|m| !unreferenced.contains(&m.id));
    }
    let removed_media_count = before.saturating_sub(config.media.len());
    let active_shas: HashSet<String> = config
        .media
        .iter()
        .map(|m| m.content_sha256.to_ascii_lowercase())
        .collect();

    let removed_files_count = match media_dir() {
        Ok(root) => tokio::task::spawn_blocking(move || purge_cache_files(&root, &active_shas))
            .await
            .map_err(internal)?
            .map_err(internal)?,
        Err(_) => 0,
    };

    if removed_media_count > 0 || removed_files_count > 0 {
        config.validate().map_err(internal)?;
        let next_value = serde_json::to_value(&config).map_err(internal)?;
        revision = sqlx::query_scalar::<_, i64>(
            "UPDATE pos_signage_config SET config = $1, revision = revision + 1, updated_at = now() WHERE singleton = TRUE RETURNING revision",
        )
        .bind(next_value)
        .fetch_one(&mut *transaction)
        .await
        .map_err(internal)?;
        sqlx::query(
            "INSERT INTO pos_signage_audit (action, config_revision, actor_id, details) VALUES ('media_cache_purged', $1, $2, $3)",
        )
        .bind(revision)
        .bind(&actor_id)
        .bind(serde_json::json!({
            "removed_media_count": removed_media_count,
            "removed_files_count": removed_files_count
        }))
        .execute(&mut *transaction)
        .await
        .map_err(internal)?;
        transaction.commit().await.map_err(internal)?;
    }

    Ok(Json(PurgeCacheReply {
        removed_media_count,
        removed_files_count,
        snapshot: SignageConfigSnapshot { revision, config },
    }))
}

#[derive(serde::Deserialize)]
pub(crate) struct SimulateInput {
    pub timestamp_unix: Option<i64>,
    pub config: Option<SignageConfig>,
}

#[derive(serde::Serialize)]
pub(crate) struct SimulationReply {
    pub unix_seconds: i64,
    pub weekday: u8,
    pub second_of_day: u32,
    pub timezone: String,
    pub displays: Vec<DisplaySimulation>,
}

pub(crate) async fn simulate(
    State(state): State<AppState>,
    Json(input): Json<SimulateInput>,
) -> Result<Json<SimulationReply>, Failure> {
    let config = match input.config {
        Some(cfg) => {
            cfg.validate().map_err(|error| {
                (
                    StatusCode::UNPROCESSABLE_ENTITY,
                    format!("Configuration signage à simuler invalide : {error}"),
                )
            })?;
            cfg
        }
        None => {
            let value = sqlx::query_scalar::<_, serde_json::Value>(
                "SELECT config FROM pos_signage_config WHERE singleton = TRUE",
            )
            .fetch_one(&state.pool)
            .await
            .map_err(internal)?;
            serde_json::from_value(value).map_err(internal)?
        }
    };

    let (unix_seconds, weekday, second_of_day) = match input.timestamp_unix {
        Some(ts) => sqlx::query_as::<_, (i64, i32, i32)>(
            "SELECT $1::bigint, extract(isodow FROM to_timestamp($1) AT TIME ZONE $2)::int, floor(extract(epoch FROM (to_timestamp($1) AT TIME ZONE $2)::time))::int",
        )
        .bind(ts)
        .bind(&config.timezone)
        .fetch_one(&state.pool)
        .await
        .map_err(|error| {
            (
                StatusCode::UNPROCESSABLE_ENTITY,
                format!("Fuseau horaire ou horodatage de simulation invalide : {error}"),
            )
        })?,
        None => sqlx::query_as::<_, (i64, i32, i32)>(
            "SELECT floor(extract(epoch FROM now()))::bigint, extract(isodow FROM now() AT TIME ZONE $1)::int, floor(extract(epoch FROM (now() AT TIME ZONE $1)::time))::int",
        )
        .bind(&config.timezone)
        .fetch_one(&state.pool)
        .await
        .map_err(|error| {
            (
                StatusCode::UNPROCESSABLE_ENTITY,
                format!("Fuseau horaire signage invalide : {error}"),
            )
        })?,
    };

    let moment = ScheduleMoment {
        unix_seconds,
        weekday: weekday as u8,
        second_of_day: second_of_day as u32,
    };
    let displays = config.simulate_at(&moment);
    Ok(Json(SimulationReply {
        unix_seconds,
        weekday: moment.weekday,
        second_of_day: moment.second_of_day,
        timezone: config.timezone,
        displays,
    }))
}

pub(crate) async fn release_screens(
    State(state): State<AppState>,
    Extension(SignageActor(actor_id)): Extension<SignageActor>,
) -> Result<Json<SignageConfigSnapshot>, Failure> {
    let mut transaction = state.pool.begin().await.map_err(internal)?;
    let value = sqlx::query_scalar::<_, serde_json::Value>(
        "SELECT config FROM pos_signage_config WHERE singleton = TRUE FOR UPDATE",
    )
    .fetch_one(&mut *transaction)
    .await
    .map_err(internal)?;
    let mut config: SignageConfig = serde_json::from_value(value).map_err(internal)?;
    config.enabled = false;
    config.validate().map_err(internal)?;
    let next_value = serde_json::to_value(&config).map_err(internal)?;
    let revision = sqlx::query_scalar::<_, i64>(
        "UPDATE pos_signage_config SET config = $1, revision = revision + 1, updated_at = now() WHERE singleton = TRUE RETURNING revision",
    )
    .bind(next_value)
    .fetch_one(&mut *transaction)
    .await
    .map_err(internal)?;
    sqlx::query(
        "INSERT INTO pos_signage_audit (action, config_revision, actor_id, details) VALUES ('emergency_release', $1, $2, $3)",
    )
    .bind(revision)
    .bind(&actor_id)
    .bind(serde_json::json!({ "displays": config.displays.len() }))
    .execute(&mut *transaction)
    .await
    .map_err(internal)?;
    transaction.commit().await.map_err(internal)?;

    Ok(Json(SignageConfigSnapshot { revision, config }))
}

pub(crate) async fn file(
    State(state): State<AppState>,
    Path(sha): Path<String>,
) -> Result<impl IntoResponse, Failure> {
    let missing = || (StatusCode::NOT_FOUND, "Média introuvable".to_string());
    if sha.len() != 64 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(missing());
    }
    let registered = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS (SELECT 1 FROM pos_signage_config, jsonb_array_elements(config->'media') AS media WHERE singleton = TRUE AND media->>'content_sha256' = $1 AND COALESCE((media->>'enabled')::boolean, FALSE))",
    )
    .bind(&sha)
    .fetch_one(&state.pool)
    .await
    .map_err(internal)?;
    if !registered {
        return Err(missing());
    }
    let bytes = tokio::fs::read(media_dir()?.join("cache").join(&sha))
        .await
        .map_err(|_| missing())?;
    // The cache is content-addressed, but local disk contents can still be
    // modified after import. Re-verify every served object before returning it.
    // This also prevents a poisoned cache entry from being served under an old
    // immutable URL and content hash.
    if !cached_media_is_valid(&sha, &bytes) {
        return Err((
            StatusCode::INTERNAL_SERVER_ERROR,
            "Intégrité du média en cache invalide".into(),
        ));
    }
    let Some((_, mime)) = sniff(&bytes) else {
        return Err((
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "Format du média en cache non reconnu".into(),
        ));
    };
    Ok((
        [
            (header::CONTENT_TYPE, mime),
            (header::CACHE_CONTROL, "public, max-age=31536000, immutable"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        bytes,
    ))
}

/// Active display assignments for the native loopback player.
pub(crate) async fn screens(
    State(state): State<AppState>,
) -> Result<Json<serde_json::Value>, Failure> {
    let value = sqlx::query_scalar::<_, serde_json::Value>(
        "SELECT config FROM pos_signage_config WHERE singleton = TRUE",
    )
    .fetch_one(&state.pool)
    .await
    .map_err(internal)?;
    let config: SignageConfig = serde_json::from_value(value).map_err(internal)?;
    let displays: Vec<_> = config
        .displays
        .iter()
        .filter(|d| config.enabled && d.enabled)
        .collect();
    Ok(Json(serde_json::json!(displays)))
}

#[derive(serde::Deserialize)]
pub(crate) struct ScreenQuery {
    screen: String,
}

/// Resolves the active campaign/playlist for a display using the store timezone.
pub(crate) async fn now(
    State(state): State<AppState>,
    Query(query): Query<ScreenQuery>,
) -> Result<Json<serde_json::Value>, Failure> {
    let value = sqlx::query_scalar::<_, serde_json::Value>(
        "SELECT config FROM pos_signage_config WHERE singleton = TRUE",
    )
    .fetch_one(&state.pool)
    .await
    .map_err(internal)?;
    let config: SignageConfig = serde_json::from_value(value).map_err(internal)?;
    let (unix_seconds, weekday, second_of_day) = sqlx::query_as::<_, (i64, i32, i32)>(
        "SELECT floor(extract(epoch FROM now()))::bigint, extract(isodow FROM now() AT TIME ZONE $1)::int, floor(extract(epoch FROM (now() AT TIME ZONE $1)::time))::int",
    )
    .bind(&config.timezone)
    .fetch_one(&state.pool)
    .await
    .map_err(internal)?;
    let moment = ScheduleMoment {
        unix_seconds,
        weekday: weekday as u8,
        second_of_day: second_of_day as u32,
    };
    let Some(selection) = config.select_for_display(&query.screen, &moment) else {
        return Ok(Json(serde_json::Value::Null));
    };
    let Some(playlist) = config
        .playlists
        .iter()
        .find(|p| p.id == selection.playlist_id)
    else {
        return Ok(Json(serde_json::Value::Null));
    };
    let Some(display) = config
        .displays
        .iter()
        .find(|d| d.id == query.screen && d.enabled)
    else {
        return Ok(Json(serde_json::Value::Null));
    };
    let asset = |id: &str| config.media.iter().find(|m| m.id == id && m.enabled);
    let mut ordered: Vec<_> = playlist.items.iter().collect();
    ordered.sort_by_key(|item| item.order);
    let items: Vec<_> = ordered
        .into_iter()
        .filter_map(|item| {
            let media = asset(&item.media_id)?;
            Some(serde_json::json!({
                "sha": media.content_sha256,
                "kind": &media.kind,
                "seconds": item.duration_seconds.or(media.duration_seconds).unwrap_or(10),
            }))
        })
        .collect();
    let mut banners = Vec::new();
    for banner in playlist.banners.iter().filter(|b| b.enabled) {
        let mut value = serde_json::to_value(banner).map_err(internal)?;
        let logo_sha = banner
            .logo_media_id
            .as_deref()
            .and_then(asset)
            .map(|m| &m.content_sha256);
        value["logo_sha"] = serde_json::json!(logo_sha);
        banners.push(value);
    }
    Ok(Json(serde_json::json!({
        "items": items,
        "banners": banners,
        "repeat": playlist.repeat,
        "shuffle": playlist.shuffle,
        "fit": &display.fit,
        "audio_enabled": display.audio_enabled,
        "muted": display.muted,
        "transition": &playlist.transition,
    })))
}

#[cfg(test)]
mod cache_integrity_tests {
    use super::*;

    #[test]
    fn cached_media_requires_matching_hash_and_supported_format() {
        let bytes = b"\x89PNG\r\n\x1a\nvalid-test-payload";
        let digest = format!("{:x}", Sha256::digest(bytes));
        assert!(cached_media_is_valid(&digest, bytes));
        assert!(!cached_media_is_valid(
            &digest,
            b"\x89PNG\r\n\x1a\nmodified"
        ));
        assert!(!cached_media_is_valid(&digest, b"not a media file"));
        assert!(!cached_media_is_valid(&"0".repeat(64), bytes));
    }

    #[test]
    fn media_filename_sanitization_and_runtime_state_validation_hold() {
        assert_eq!(sanitize_media_filename("  promo.png  ").unwrap(), "promo.png");
        assert!(sanitize_media_filename("").is_err());
        assert!(sanitize_media_filename("../secret.png").is_err());
        assert!(sanitize_media_filename("sub/promo.png").is_err());
        assert!(sanitize_media_filename("sub\\promo.png").is_err());
        assert!(valid_runtime_state("playing"));
        assert!(valid_runtime_state("display_missing"));
        assert!(!valid_runtime_state("unknown_state"));
    }

    #[test]
    fn purge_cache_files_removes_only_unreferenced_flat_digests() {
        let root = std::env::temp_dir().join(format!("pos-signage-purge-{}", std::process::id()));
        let keep_bytes = b"\x89PNG\r\n\x1a\nkeep";
        let drop_bytes = b"\x89PNG\r\n\x1a\ndrop";
        let keep_sha = format!("{:x}", Sha256::digest(keep_bytes));
        let drop_sha = format!("{:x}", Sha256::digest(drop_bytes));
        write_cache_atomic(&root, &keep_sha, keep_bytes).unwrap();
        write_cache_atomic(&root, &drop_sha, drop_bytes).unwrap();

        let active = HashSet::from([keep_sha.clone()]);
        let removed = purge_cache_files(&root, &active).unwrap();
        assert_eq!(removed, 1);
        assert!(root.join("cache").join(&keep_sha).exists());
        assert!(!root.join("cache").join(&drop_sha).exists());
        let _ = fs::remove_dir_all(root);
    }
}

//! Imports files dropped in POS_SIGNAGE_MEDIA_DIR into a content-addressed cache.
//! Clients never send paths: the folder is chosen by whoever runs the server.

use std::{
    collections::{HashMap, HashSet},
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

use crate::{
    AppState, SignageActor, SignageConfigSnapshot, SignageDisplayRuntimeStatus, SignageMonitorInfo,
};

const MAX_BYTES: u64 = 200 * 1024 * 1024;
const MAX_UPLOAD_BYTES: usize = 25 * 1024 * 1024;
const MAX_UPLOAD_BASE64_BYTES: usize = 35 * 1024 * 1024;

fn valid_orientation(value: &str) -> bool {
    matches!(
        value,
        "landscape" | "portrait" | "landscape_flipped" | "portrait_flipped"
    )
}

fn valid_player_event_type(value: &str) -> bool {
    matches!(
        value,
        "player_started"
            | "player_restarted"
            | "display_connected"
            | "display_disconnected"
            | "display_missing"
            | "media_missing"
            | "decoder_error"
            | "media_fallback"
            | "cache_evicted"
            | "emergency_hotkey"
    )
}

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
            || monitor
                .friendly_name
                .as_ref()
                .is_some_and(|s| s.len() > 128)
            || monitor
                .edid_manufacturer
                .as_ref()
                .is_some_and(|s| s.len() > 16)
            || monitor
                .edid_product_code
                .as_ref()
                .is_some_and(|s| s.len() > 32)
            || monitor
                .output_technology
                .as_ref()
                .is_some_and(|s| s.len() > 32)
            || monitor
                .orientation
                .as_deref()
                .is_some_and(|o| !valid_orientation(o))
            || monitor.dpi.is_some_and(|d| !(48..=960).contains(&d))
            || monitor
                .scale_percent
                .is_some_and(|s| !(50..=500).contains(&s))
            || monitor
                .refresh_rate_hz
                .is_some_and(|hz| !(1..=500).contains(&hz))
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
            || entry
                .active_campaign_id
                .as_ref()
                .is_some_and(|s| s.len() > 128)
            || entry
                .active_playlist_id
                .as_ref()
                .is_some_and(|s| s.len() > 128)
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
        if entry.last_error.as_ref().is_some_and(|err| err.len() > 512) {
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

#[derive(serde::Deserialize)]
pub(crate) struct PlayerEventInput {
    pub event_type: String,
    #[serde(default)]
    pub display_id: Option<String>,
    #[serde(default)]
    pub media_sha: Option<String>,
    #[serde(default)]
    pub message: Option<String>,
    #[serde(default)]
    pub details: Option<serde_json::Value>,
}

/// Persists bounded runtime lifecycle / hot-plug / decoder events reported by the native player.
pub(crate) async fn ingest_player_events(
    State(state): State<AppState>,
    Json(events): Json<Vec<PlayerEventInput>>,
) -> Result<StatusCode, Failure> {
    if events.is_empty() || events.len() > 32 {
        return Err((
            StatusCode::UNPROCESSABLE_ENTITY,
            "Lot d'événements player vide ou supérieur à 32 entrées".into(),
        ));
    }

    for event in &events {
        if !valid_player_event_type(&event.event_type)
            || event.display_id.as_ref().is_some_and(|s| s.len() > 128)
            || event.message.as_ref().is_some_and(|s| s.len() > 512)
        {
            return Err((
                StatusCode::UNPROCESSABLE_ENTITY,
                "Événement runtime signage invalide".into(),
            ));
        }
        if let Some(sha) = &event.media_sha {
            if sha.len() != 64 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
                return Err((
                    StatusCode::UNPROCESSABLE_ENTITY,
                    "Empreinte SHA-256 d'événement invalide".into(),
                ));
            }
        }
    }

    let mut transaction = state.pool.begin().await.map_err(internal)?;
    let current_revision = sqlx::query_scalar::<_, i64>(
        "SELECT revision FROM pos_signage_config WHERE singleton = TRUE",
    )
    .fetch_optional(&mut *transaction)
    .await
    .map_err(internal)?
    .unwrap_or(0);

    for event in events {
        let action = format!("player.{}", event.event_type);
        let payload = serde_json::json!({
            "display_id": event.display_id,
            "media_sha": event.media_sha,
            "message": event.message,
            "details": event.details,
        });
        sqlx::query(
            "INSERT INTO pos_signage_audit (action, config_revision, actor_id, details) VALUES ($1, $2, 'signage-player', $3)",
        )
        .bind(action)
        .bind(current_revision)
        .bind(payload)
        .execute(&mut *transaction)
        .await
        .map_err(internal)?;
    }
    transaction.commit().await.map_err(internal)?;
    Ok(StatusCode::NO_CONTENT)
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

struct SniffedMedia {
    kind: MediaKind,
    mime: &'static str,
    codec: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
}

/// The type comes from the file signature, never from the extension.
fn cached_media_is_valid(expected_sha: &str, bytes: &[u8]) -> bool {
    bytes.len() as u64 <= MAX_BYTES
        && format!("{:x}", Sha256::digest(bytes)) == expected_sha.to_ascii_lowercase()
        && sniff(bytes).is_some()
}

fn parse_png_dimensions(bytes: &[u8]) -> (Option<u32>, Option<u32>) {
    if bytes.len() >= 24 && &bytes[12..16] == b"IHDR" {
        let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
        let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
        (Some(w), Some(h))
    } else {
        (None, None)
    }
}

fn parse_jpeg_dimensions(bytes: &[u8]) -> (Option<u32>, Option<u32>) {
    let mut i = 2;
    while i + 9 < bytes.len() {
        if bytes[i] != 0xFF {
            i += 1;
            continue;
        }
        let marker = bytes[i + 1];
        if marker == 0xD8 || marker == 0xD9 || marker == 0x00 || (0xD0..=0xD7).contains(&marker) {
            i += 2;
            continue;
        }
        let seg_len = u16::from_be_bytes([bytes[i + 2], bytes[i + 3]]) as usize;
        if seg_len < 2 || i + 2 + seg_len > bytes.len() {
            break;
        }
        if matches!(marker, 0xC0 | 0xC1 | 0xC2 | 0xC3) && seg_len >= 7 {
            let h = u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]) as u32;
            let w = u16::from_be_bytes([bytes[i + 7], bytes[i + 8]]) as u32;
            return (Some(w), Some(h));
        }
        i += 2 + seg_len;
    }
    (None, None)
}

fn detect_mp4_codec(bytes: &[u8]) -> Option<String> {
    if bytes.windows(4).any(|w| w == b"avc1" || w == b"avc3") {
        Some("h264".into())
    } else if bytes.windows(4).any(|w| w == b"hvc1" || w == b"hev1") {
        Some("hevc".into())
    } else if bytes.windows(4).any(|w| w == b"mp4v") {
        Some("mp4v".into())
    } else {
        None
    }
}

fn sniff_details(bytes: &[u8]) -> Option<SniffedMedia> {
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        let (width, height) = parse_jpeg_dimensions(bytes);
        Some(SniffedMedia {
            kind: MediaKind::Image,
            mime: "image/jpeg",
            codec: Some("jpeg".into()),
            width,
            height,
        })
    } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        let (width, height) = parse_png_dimensions(bytes);
        Some(SniffedMedia {
            kind: MediaKind::Image,
            mime: "image/png",
            codec: Some("png".into()),
            width,
            height,
        })
    } else if bytes.len() > 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some(SniffedMedia {
            kind: MediaKind::Image,
            mime: "image/webp",
            codec: Some("webp".into()),
            width: None,
            height: None,
        })
    } else if bytes.len() >= 24 && &bytes[4..8] == b"ftyp" && bytes.windows(4).any(|w| w == b"moov")
    {
        Some(SniffedMedia {
            kind: MediaKind::Video,
            mime: "video/mp4",
            codec: detect_mp4_codec(bytes),
            width: None,
            height: None,
        })
    } else {
        None
    }
}

fn sniff(bytes: &[u8]) -> Option<(MediaKind, &'static str)> {
    sniff_details(bytes).map(|info| (info.kind, info.mime))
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

fn collect_cache_file_stats(root: &FsPath) -> std::io::Result<(u64, usize)> {
    let mut total_bytes = 0_u64;
    let mut file_count = 0_usize;
    let flat_cache = root.join("cache");
    if flat_cache.exists() {
        for entry in fs::read_dir(&flat_cache)? {
            let entry = entry?;
            if !entry.file_type()?.is_file() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
            if name.len() == 64 && name.bytes().all(|b| b.is_ascii_hexdigit()) {
                total_bytes = total_bytes.saturating_add(entry.metadata()?.len());
                file_count += 1;
            }
        }
    }
    if let Ok(sharded) = MediaCache::new(root, MAX_BYTES as usize) {
        if let Ok(stats) = sharded.cache_stats() {
            total_bytes = total_bytes.saturating_add(stats.total_bytes);
            file_count += stats.file_count;
        }
    }
    Ok((total_bytes, file_count))
}

fn enforce_cache_quota(root: &FsPath, config: &SignageConfig) -> std::io::Result<usize> {
    let Some(max_bytes) = config.max_cache_bytes else {
        return Ok(0);
    };
    let protected = config.protected_media_shas();
    let mut removed = 0;

    if let Ok(sharded) = MediaCache::new(root, MAX_BYTES as usize) {
        if let Ok(report) = sharded.enforce_lru_quota(max_bytes, &protected) {
            removed += report.removed_files;
        }
    }

    let flat_cache = root.join("cache");
    if !flat_cache.exists() {
        return Ok(removed);
    }

    let mut entries = Vec::new();
    let mut total_bytes = 0_u64;
    for entry in fs::read_dir(&flat_cache)? {
        let entry = entry?;
        if !entry.file_type()?.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
        if name.len() != 64 || !name.bytes().all(|b| b.is_ascii_hexdigit()) {
            continue;
        }
        let meta = entry.metadata()?;
        total_bytes = total_bytes.saturating_add(meta.len());
        let modified = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        entries.push((name, entry.path(), meta.len(), modified));
    }

    if total_bytes <= max_bytes {
        return Ok(removed);
    }

    entries.retain(|(digest, _, _, _)| !protected.contains(digest));
    entries.sort_by(|a, b| a.3.cmp(&b.3).then_with(|| a.0.cmp(&b.0)));

    for (_, path, bytes, _) in entries {
        if total_bytes <= max_bytes {
            break;
        }
        fs::remove_file(path)?;
        removed += 1;
        total_bytes = total_bytes.saturating_sub(bytes);
    }
    Ok(removed)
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
        let Some(info) = sniff_details(&bytes) else {
            continue;
        };
        let sha = format!("{:x}", Sha256::digest(&bytes));
        write_cache_atomic(root, &sha, &bytes)?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let duration_seconds = (info.kind == MediaKind::Image).then_some(10);
        found.push((
            name,
            MediaAsset {
                id: String::new(),
                kind: info.kind,
                cache_key: format!("sha256/{sha}"),
                content_sha256: sha,
                mime_type: info.mime.into(),
                duration_seconds,
                enabled: true,
                pinned: false,
                byte_size: Some(bytes.len() as u64),
                source: Some("folder_import".into()),
                codec: info.codec,
                width: info.width,
                height: info.height,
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
    let root_for_scan = root.clone();
    let found = tokio::task::spawn_blocking(move || scan(&root_for_scan))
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
        let config_for_lru = config.clone();
        let _ =
            tokio::task::spawn_blocking(move || enforce_cache_quota(&root, &config_for_lru)).await;
    }
    Ok(Json(added))
}

#[derive(serde::Deserialize)]
pub(crate) struct UploadMediaInput {
    pub filename: String,
    pub data_base64: String,
    pub duration_seconds: Option<u32>,
    #[serde(default)]
    pub pinned: bool,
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
    let Some(info) = sniff_details(&bytes) else {
        return Err((
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "Format non supporté ou fichier corrompu : JPEG, PNG, WebP ou MP4 valide uniquement"
                .into(),
        ));
    };

    let byte_size = bytes.len() as u64;
    let root = media_dir()?;
    let root_for_write = root.clone();
    let sha = format!("{:x}", Sha256::digest(&bytes));
    let sha_clone = sha.clone();
    tokio::task::spawn_blocking(move || write_cache_atomic(&root_for_write, &sha_clone, &bytes))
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

    if let Some(existing) = config
        .media
        .iter()
        .find(|m| m.content_sha256 == sha)
        .cloned()
    {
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
        kind: info.kind.clone(),
        cache_key: format!("sha256/{sha}"),
        content_sha256: sha,
        mime_type: info.mime.into(),
        duration_seconds: input
            .duration_seconds
            .or_else(|| (info.kind == MediaKind::Image).then_some(10)),
        enabled: true,
        pinned: input.pinned,
        byte_size: Some(byte_size),
        source: Some("http_upload".into()),
        codec: info.codec,
        width: info.width,
        height: info.height,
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
    .bind(serde_json::json!({
        "media_id": &asset.id,
        "sha256": &asset.content_sha256,
        "mime_type": &asset.mime_type,
        "pinned": asset.pinned,
        "byte_size": byte_size
    }))
    .execute(&mut *transaction)
    .await
    .map_err(internal)?;
    transaction.commit().await.map_err(internal)?;

    let config_for_lru = config.clone();
    let _ = tokio::task::spawn_blocking(move || enforce_cache_quota(&root, &config_for_lru)).await;

    Ok(Json(UploadMediaReply {
        added: true,
        asset,
        snapshot: SignageConfigSnapshot { revision, config },
    }))
}

#[derive(serde::Deserialize)]
pub(crate) struct PinMediaInput {
    pub pinned: bool,
}

pub(crate) async fn set_media_pin(
    State(state): State<AppState>,
    Extension(SignageActor(actor_id)): Extension<SignageActor>,
    Path(media_id): Path<String>,
    Json(input): Json<PinMediaInput>,
) -> Result<Json<SignageConfigSnapshot>, Failure> {
    let mut transaction = state.pool.begin().await.map_err(internal)?;
    let value = sqlx::query_scalar::<_, serde_json::Value>(
        "SELECT config FROM pos_signage_config WHERE singleton = TRUE FOR UPDATE",
    )
    .fetch_one(&mut *transaction)
    .await
    .map_err(internal)?;
    let mut config: SignageConfig = serde_json::from_value(value).map_err(internal)?;

    let Some(asset) = config.media.iter_mut().find(|m| m.id == media_id) else {
        return Err((StatusCode::NOT_FOUND, "Média introuvable".into()));
    };
    asset.pinned = input.pinned;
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
        "INSERT INTO pos_signage_audit (action, config_revision, actor_id, details) VALUES ('media_pin_updated', $1, $2, $3)",
    )
    .bind(revision)
    .bind(&actor_id)
    .bind(serde_json::json!({ "media_id": &media_id, "pinned": input.pinned }))
    .execute(&mut *transaction)
    .await
    .map_err(internal)?;
    transaction.commit().await.map_err(internal)?;

    Ok(Json(SignageConfigSnapshot { revision, config }))
}

#[derive(serde::Serialize)]
pub(crate) struct CacheStatsReply {
    pub total_bytes: u64,
    pub file_count: usize,
    pub active_media_count: usize,
    pub pinned_media_count: usize,
    pub unreferenced_media_count: usize,
    pub orphan_purgeable_count: usize,
    pub max_cache_bytes: Option<u64>,
    pub media_dir_configured: bool,
}

pub(crate) async fn cache_stats(
    State(state): State<AppState>,
) -> Result<Json<CacheStatsReply>, Failure> {
    let value = sqlx::query_scalar::<_, serde_json::Value>(
        "SELECT config FROM pos_signage_config WHERE singleton = TRUE",
    )
    .fetch_one(&state.pool)
    .await
    .map_err(internal)?;
    let config: SignageConfig = serde_json::from_value(value).map_err(internal)?;

    let unreferenced: HashSet<String> = config.unreferenced_media_ids().into_iter().collect();
    let purgeable_count = config.auto_purgeable_media_ids().len();
    let pinned_media_count = config.media.iter().filter(|m| m.pinned).count();
    let active_media_count = config.media.len().saturating_sub(unreferenced.len());

    let (total_bytes, file_count, media_dir_configured) = match media_dir() {
        Ok(root) => {
            let (bytes, count) =
                tokio::task::spawn_blocking(move || collect_cache_file_stats(&root))
                    .await
                    .map_err(internal)?
                    .map_err(internal)?;
            (bytes, count, true)
        }
        Err(_) => (0, 0, false),
    };

    Ok(Json(CacheStatsReply {
        total_bytes,
        file_count,
        active_media_count,
        pinned_media_count,
        unreferenced_media_count: unreferenced.len(),
        orphan_purgeable_count: purgeable_count,
        max_cache_bytes: config.max_cache_bytes,
        media_dir_configured,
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
    if config.media[pos].pinned {
        return Err((
            StatusCode::CONFLICT,
            "Média épinglé hors ligne ; désépinglez-le avant de le supprimer.".into(),
        ));
    }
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
            if removed.content_sha256.len() >= 2 {
                let sharded_path = root
                    .join("sha256")
                    .join(&removed.content_sha256[..2])
                    .join(&removed.content_sha256);
                let _ = tokio::fs::remove_file(sharded_path).await;
            }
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

    // Pinned media are preserved offline even if temporarily unreferenced by any playlist.
    let purgeable: HashSet<String> = config.auto_purgeable_media_ids().into_iter().collect();
    let before = config.media.len();
    if !purgeable.is_empty() {
        config.media.retain(|m| !purgeable.contains(&m.id));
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
    let normalized = sha.to_ascii_lowercase();
    let registered = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS (SELECT 1 FROM pos_signage_config, jsonb_array_elements(config->'media') AS media WHERE singleton = TRUE AND lower(media->>'content_sha256') = $1 AND COALESCE((media->>'enabled')::boolean, FALSE))",
    )
    .bind(&normalized)
    .fetch_one(&state.pool)
    .await
    .map_err(internal)?;
    if !registered {
        return Err(missing());
    }
    let bytes = tokio::fs::read(media_dir()?.join("cache").join(&normalized))
        .await
        .map_err(|_| missing())?;
    // The cache is content-addressed, but local disk contents can still be
    // modified after import. Re-verify every served object before returning it.
    // This also prevents a poisoned cache entry from being served under an old
    // immutable URL and content hash.
    if !cached_media_is_valid(&normalized, &bytes) {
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
    let media_map: HashMap<&str, &MediaAsset> = config
        .media
        .iter()
        .filter(|m| m.enabled)
        .map(|m| (m.id.as_str(), m))
        .collect();
    let asset = |id: &str| media_map.get(id).copied();

    let mut ordered: Vec<_> = playlist.items.iter().collect();
    ordered.sort_by_key(|item| item.order);
    let mut preload_shas = Vec::new();
    let mut seen_preload = HashSet::new();

    let items: Vec<_> = ordered
        .into_iter()
        .filter_map(|item| {
            let media = asset(&item.media_id)?;
            if seen_preload.insert(media.content_sha256.clone()) {
                preload_shas.push(serde_json::json!({
                    "sha": &media.content_sha256,
                    "video": media.kind == MediaKind::Video,
                }));
            }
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
        if let Some(sha) = logo_sha {
            if seen_preload.insert((*sha).clone()) {
                preload_shas.push(serde_json::json!({
                    "sha": sha,
                    "video": false,
                }));
            }
        }
        value["logo_sha"] = serde_json::json!(logo_sha);
        banners.push(value);
    }

    let pinned_shas: Vec<_> = config
        .media
        .iter()
        .filter(|m| m.enabled && m.pinned)
        .map(|m| {
            serde_json::json!({
                "sha": &m.content_sha256,
                "video": m.kind == MediaKind::Video,
            })
        })
        .collect();

    Ok(Json(serde_json::json!({
        "campaign_id": selection.campaign_id,
        "playlist_id": &playlist.id,
        "playlist_name": &playlist.name,
        "items": items,
        "banners": banners,
        "repeat": playlist.repeat,
        "shuffle": playlist.shuffle,
        "fit": &display.fit,
        "window_mode": &display.window_mode,
        "audio_enabled": display.audio_enabled,
        "muted": display.muted,
        "transition": &playlist.transition,
        "prevent_sleep": config.prevent_sleep,
        "reduced_motion": config.reduced_motion,
        "performance_mode": config.performance_mode,
        "max_cache_bytes": config.max_cache_bytes,
        "preload_shas": preload_shas,
        "pinned_shas": pinned_shas,
    })))
}

#[cfg(test)]
mod cache_integrity_tests {
    use super::*;

    #[test]
    fn cached_media_requires_matching_hash_and_supported_format() {
        let bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR\x00\x00\x07\x80\x00\x00\x04\x38valid-test-payload";
        let digest = format!("{:x}", Sha256::digest(bytes));
        assert!(cached_media_is_valid(&digest, bytes));
        let info = sniff_details(bytes).unwrap();
        assert_eq!(info.width, Some(1920));
        assert_eq!(info.height, Some(1080));
        assert!(!cached_media_is_valid(
            &digest,
            b"\x89PNG\r\n\x1a\nmodified"
        ));
        assert!(!cached_media_is_valid(&digest, b"not a media file"));
        assert!(!cached_media_is_valid(&"0".repeat(64), bytes));
    }

    #[test]
    fn mp4_preflight_requires_moov_container_atom() {
        let truncated_mp4 = b"\x00\x00\x00\x14ftypisom\x00\x00\x02\x00isomiso2";
        assert!(sniff_details(truncated_mp4).is_none());

        let valid_mp4 = b"\x00\x00\x00\x14ftypisom\x00\x00\x02\x00isomiso2\x00\x00\x00\x20moovavc1";
        let info = sniff_details(valid_mp4).unwrap();
        assert_eq!(info.kind, MediaKind::Video);
        assert_eq!(info.codec.as_deref(), Some("h264"));
    }

    #[test]
    fn media_filename_sanitization_and_runtime_state_validation_hold() {
        assert_eq!(
            sanitize_media_filename("  promo.png  ").unwrap(),
            "promo.png"
        );
        assert!(sanitize_media_filename("").is_err());
        assert!(sanitize_media_filename("../secret.png").is_err());
        assert!(sanitize_media_filename("sub/promo.png").is_err());
        assert!(sanitize_media_filename("sub\\promo.png").is_err());
        assert!(valid_runtime_state("playing"));
        assert!(valid_runtime_state("display_missing"));
        assert!(!valid_runtime_state("unknown_state"));
        assert!(valid_orientation("portrait_flipped"));
        assert!(!valid_orientation("diagonal"));
        assert!(valid_player_event_type("decoder_error"));
        assert!(!valid_player_event_type("arbitrary_shell"));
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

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
    Json,
};
use pos_signage::{MediaAsset, MediaKind, ScheduleMoment, SignageConfig};
use sha2::{Digest, Sha256};

use crate::{AppState, SignageMonitorInfo};

const MAX_BYTES: u64 = 200 * 1024 * 1024;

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
        let target = cache.join(&sha);
        if !target.exists() {
            let temporary = cache.join(format!("{sha}.tmp"));
            fs::write(&temporary, &bytes)?;
            fs::rename(temporary, target)?;
        }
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

pub(crate) async fn import(State(state): State<AppState>) -> Result<Json<usize>, Failure> {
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
            "INSERT INTO pos_signage_audit (action, config_revision, actor_id, details) VALUES ('media_imported', $1, 'local_admin_token', $2)",
        )
        .bind(revision)
        .bind(serde_json::json!({ "added": added }))
        .execute(&mut *transaction)
        .await
        .map_err(internal)?;
        transaction.commit().await.map_err(internal)?;
    }
    Ok(Json(added))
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
}

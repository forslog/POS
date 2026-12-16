//! Imports files dropped in POS_SIGNAGE_MEDIA_DIR into a content-addressed cache.
//! Clients never send paths: the folder is chosen by whoever runs the server.

use std::{
    collections::HashSet,
    fs,
    path::{Path as FsPath, PathBuf},
};

use axum::{
    extract::{Path, State},
    http::{header, StatusCode},
    response::IntoResponse,
    Json,
};
use pos_signage::{MediaAsset, MediaKind, SignageConfig};
use sha2::{Digest, Sha256};

use crate::AppState;

const MAX_BYTES: u64 = 200 * 1024 * 1024;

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

pub(crate) async fn file(Path(sha): Path<String>) -> Result<impl IntoResponse, Failure> {
    let missing = || (StatusCode::NOT_FOUND, "Média introuvable".to_string());
    if sha.len() != 64 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(missing());
    }
    let bytes = tokio::fs::read(media_dir()?.join("cache").join(sha))
        .await
        .map_err(|_| missing())?;
    let mime = sniff(&bytes).map_or("application/octet-stream", |(_, mime)| mime);
    Ok(([(header::CONTENT_TYPE, mime)], bytes))
}

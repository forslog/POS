//! Safe, content-addressed local media cache for signage assets.
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};

static TEMP_SEQUENCE: AtomicU64 = AtomicU64::new(0);

#[derive(Debug)]
pub enum CacheError {
    Io(std::io::Error),
    InvalidDigest,
    SizeLimitExceeded { actual: usize, maximum: usize },
    HashMismatch,
    CorruptEntry,
}

impl std::fmt::Display for CacheError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Io(error) => write!(f, "media cache I/O error: {error}"),
            Self::InvalidDigest => write!(f, "invalid SHA-256 digest"),
            Self::SizeLimitExceeded { actual, maximum } => {
                write!(f, "media asset size {actual} exceeds limit {maximum}")
            }
            Self::HashMismatch => write!(f, "media content does not match its SHA-256 digest"),
            Self::CorruptEntry => write!(f, "cached media entry failed integrity verification"),
        }
    }
}

impl std::error::Error for CacheError {}

impl From<std::io::Error> for CacheError {
    fn from(value: std::io::Error) -> Self {
        Self::Io(value)
    }
}

/// A bounded cache whose paths are derived exclusively from validated SHA-256 digests.
#[derive(Debug, Clone)]
pub struct MediaCache {
    root: PathBuf,
    maximum_asset_bytes: usize,
}

impl MediaCache {
    pub fn new(root: impl Into<PathBuf>, maximum_asset_bytes: usize) -> Result<Self, CacheError> {
        let root = root.into();
        fs::create_dir_all(&root)?;
        Ok(Self {
            root,
            maximum_asset_bytes,
        })
    }

    /// Stores bytes atomically and returns a portable content-addressed key.
    pub fn put(&self, bytes: &[u8], expected_sha256: &str) -> Result<String, CacheError> {
        let digest = normalize_digest(expected_sha256)?;
        if bytes.len() > self.maximum_asset_bytes {
            return Err(CacheError::SizeLimitExceeded {
                actual: bytes.len(),
                maximum: self.maximum_asset_bytes,
            });
        }
        if sha256_hex(bytes) != digest {
            return Err(CacheError::HashMismatch);
        }

        let key = cache_key(&digest);
        let destination = self.root.join(&key);
        let parent = destination.parent().ok_or(CacheError::InvalidDigest)?;
        fs::create_dir_all(parent)?;

        if destination.exists() {
            return self.verify_existing(&destination, &digest).map(|_| key);
        }

        let sequence = TEMP_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let temporary = parent.join(format!(".{digest}.{}.{}.tmp", std::process::id(), sequence));
        let write_result = (|| -> Result<(), CacheError> {
            let mut file = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&temporary)?;
            file.write_all(bytes)?;
            file.sync_all()?;
            match fs::rename(&temporary, &destination) {
                Ok(()) => Ok(()),
                Err(error) if destination.exists() => {
                    self.verify_existing(&destination, &digest)?;
                    let _ = fs::remove_file(&temporary);
                    Ok(())
                }
                Err(error) => Err(CacheError::Io(error)),
            }
        })();

        if write_result.is_err() {
            let _ = fs::remove_file(&temporary);
        }
        write_result?;
        Ok(key)
    }

    /// Resolves a digest only after rechecking the file's content hash and size.
    pub fn resolve(&self, digest: &str) -> Result<PathBuf, CacheError> {
        let digest = normalize_digest(digest)?;
        let path = self.root.join(cache_key(&digest));
        self.verify_existing(&path, &digest)?;
        Ok(path)
    }

    /// Removes cached files whose 64-hex SHA-256 digests are not in `active_digests`.
    pub fn purge_unreferenced(
        &self,
        active_digests: &HashSet<String>,
    ) -> Result<usize, CacheError> {
        let sha_root = self.root.join("sha256");
        if !sha_root.exists() {
            return Ok(0);
        }
        let normalized_active: HashSet<String> = active_digests
            .iter()
            .map(|d| d.to_ascii_lowercase())
            .collect();
        let mut removed = 0;
        for shard in fs::read_dir(&sha_root)? {
            let shard = shard?;
            if !shard.file_type()?.is_dir() {
                continue;
            }
            for entry in fs::read_dir(shard.path())? {
                let entry = entry?;
                if !entry.file_type()?.is_file() {
                    continue;
                }
                let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
                if name.len() == 64
                    && name.bytes().all(|b| b.is_ascii_hexdigit())
                    && !normalized_active.contains(&name)
                {
                    fs::remove_file(entry.path())?;
                    removed += 1;
                }
            }
        }
        Ok(removed)
    }

    /// Computes total cached bytes and file count across the sharded content-addressed store.
    pub fn cache_stats(&self) -> Result<CacheStats, CacheError> {
        let mut stats = CacheStats::default();
        for entry in self.list_sharded_entries()? {
            stats.file_count += 1;
            stats.total_bytes = stats.total_bytes.saturating_add(entry.bytes);
        }
        Ok(stats)
    }

    /// Enforces a byte quota using LRU (oldest modified first), never deleting digests
    /// present in `protected_digests` (active playlists, banners, or pinned assets).
    pub fn enforce_lru_quota(
        &self,
        max_total_bytes: u64,
        protected_digests: &HashSet<String>,
    ) -> Result<LruPurgeReport, CacheError> {
        let protected: HashSet<String> = protected_digests
            .iter()
            .map(|d| d.to_ascii_lowercase())
            .collect();
        let mut entries = self.list_sharded_entries()?;
        let mut total_bytes: u64 = entries.iter().map(|e| e.bytes).sum();
        if total_bytes <= max_total_bytes {
            return Ok(LruPurgeReport {
                removed_files: 0,
                reclaimed_bytes: 0,
                remaining_bytes: total_bytes,
            });
        }

        entries.retain(|entry| !protected.contains(&entry.digest));
        entries.sort_by(|a, b| {
            a.modified_unix_nanos
                .cmp(&b.modified_unix_nanos)
                .then_with(|| a.digest.cmp(&b.digest))
        });

        let mut removed_files = 0;
        let mut reclaimed_bytes = 0_u64;
        for entry in entries {
            if total_bytes <= max_total_bytes {
                break;
            }
            fs::remove_file(&entry.path)?;
            removed_files += 1;
            reclaimed_bytes = reclaimed_bytes.saturating_add(entry.bytes);
            total_bytes = total_bytes.saturating_sub(entry.bytes);
        }

        Ok(LruPurgeReport {
            removed_files,
            reclaimed_bytes,
            remaining_bytes: total_bytes,
        })
    }

    fn list_sharded_entries(&self) -> Result<Vec<CachedEntry>, CacheError> {
        let sha_root = self.root.join("sha256");
        if !sha_root.exists() {
            return Ok(Vec::new());
        }
        let mut entries = Vec::new();
        for shard in fs::read_dir(&sha_root)? {
            let shard = shard?;
            if !shard.file_type()?.is_dir() {
                continue;
            }
            for entry in fs::read_dir(shard.path())? {
                let entry = entry?;
                if !entry.file_type()?.is_file() {
                    continue;
                }
                let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
                if name.len() != 64 || !name.bytes().all(|b| b.is_ascii_hexdigit()) {
                    continue;
                }
                let meta = entry.metadata()?;
                let modified_unix_nanos = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_nanos())
                    .unwrap_or(0);
                entries.push(CachedEntry {
                    digest: name,
                    path: entry.path(),
                    bytes: meta.len(),
                    modified_unix_nanos,
                });
            }
        }
        Ok(entries)
    }

    fn verify_existing(&self, path: &Path, digest: &str) -> Result<(), CacheError> {
        let metadata = fs::metadata(path)?;
        if metadata.len() > self.maximum_asset_bytes as u64 {
            return Err(CacheError::CorruptEntry);
        }
        let mut file = File::open(path)?;
        let mut hasher = Sha256::new();
        let mut buffer = [0_u8; 64 * 1024];
        let mut total = 0_u64;
        loop {
            let read = file.read(&mut buffer)?;
            if read == 0 {
                break;
            }
            total += read as u64;
            if total > self.maximum_asset_bytes as u64 {
                return Err(CacheError::CorruptEntry);
            }
            hasher.update(&buffer[..read]);
        }
        let actual = format!("{:x}", hasher.finalize());
        if actual != digest {
            return Err(CacheError::CorruptEntry);
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Default, serde::Serialize, serde::Deserialize)]
pub struct CacheStats {
    pub total_bytes: u64,
    pub file_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, serde::Serialize, serde::Deserialize)]
pub struct LruPurgeReport {
    pub removed_files: usize,
    pub reclaimed_bytes: u64,
    pub remaining_bytes: u64,
}

struct CachedEntry {
    digest: String,
    path: PathBuf,
    bytes: u64,
    modified_unix_nanos: u128,
}

fn normalize_digest(value: &str) -> Result<String, CacheError> {
    if value.len() != 64 || !value.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(CacheError::InvalidDigest);
    }
    Ok(value.to_ascii_lowercase())
}

fn cache_key(digest: &str) -> String {
    format!("sha256/{}/{}", &digest[..2], digest)
}

fn sha256_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_root() -> PathBuf {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("pos-signage-cache-{}-{nonce}", std::process::id()))
    }

    #[test]
    fn stores_and_resolves_content_addressed_media() {
        let root = temp_root();
        let cache = MediaCache::new(&root, 1024).unwrap();
        let bytes = b"poster content";
        let digest = sha256_hex(bytes);
        let key = cache.put(bytes, &digest).unwrap();
        assert_eq!(key, format!("sha256/{}/{}", &digest[..2], digest));
        assert_eq!(fs::read(cache.resolve(&digest).unwrap()).unwrap(), bytes);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn rejects_path_traversal_and_invalid_digest() {
        let root = temp_root();
        let cache = MediaCache::new(&root, 1024).unwrap();
        assert!(matches!(
            cache.resolve("../../outside"),
            Err(CacheError::InvalidDigest)
        ));
        assert!(matches!(
            cache.resolve(&"g".repeat(64)),
            Err(CacheError::InvalidDigest)
        ));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn rejects_wrong_hash_and_oversized_media_before_writing() {
        let root = temp_root();
        let cache = MediaCache::new(&root, 4).unwrap();
        let bytes = b"larger";
        let digest = sha256_hex(bytes);
        assert!(matches!(
            cache.put(bytes, &digest),
            Err(CacheError::SizeLimitExceeded { .. })
        ));
        assert!(matches!(
            cache.put(b"nope", &"0".repeat(64)),
            Err(CacheError::HashMismatch)
        ));
        assert!(!root.join("sha256").exists());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn repeated_upload_is_idempotent_and_case_insensitive() {
        let root = temp_root();
        let cache = MediaCache::new(&root, 1024).unwrap();
        let bytes = b"same bytes";
        let digest = sha256_hex(bytes);
        let first = cache.put(bytes, &digest).unwrap();
        let second = cache.put(bytes, &digest.to_uppercase()).unwrap();
        assert_eq!(first, second);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn purges_only_unreferenced_digests() {
        let root = temp_root();
        let cache = MediaCache::new(&root, 1024).unwrap();
        let keep_bytes = b"keep";
        let drop_bytes = b"drop";
        let keep_sha = sha256_hex(keep_bytes);
        let drop_sha = sha256_hex(drop_bytes);
        cache.put(keep_bytes, &keep_sha).unwrap();
        cache.put(drop_bytes, &drop_sha).unwrap();

        let active = HashSet::from([keep_sha.clone()]);
        assert_eq!(cache.purge_unreferenced(&active).unwrap(), 1);
        assert!(cache.resolve(&keep_sha).is_ok());
        assert!(cache.resolve(&drop_sha).is_err());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn enforces_lru_quota_while_preserving_protected_digests() {
        let root = temp_root();
        let cache = MediaCache::new(&root, 1024).unwrap();
        let pinned_bytes = b"pinned-12345";
        let old_bytes = b"older-123456";
        let new_bytes = b"newer-123456";
        let pinned_sha = sha256_hex(pinned_bytes);
        let old_sha = sha256_hex(old_bytes);
        let new_sha = sha256_hex(new_bytes);

        cache.put(pinned_bytes, &pinned_sha).unwrap();
        cache.put(old_bytes, &old_sha).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(15));
        cache.put(new_bytes, &new_sha).unwrap();

        let stats = cache.cache_stats().unwrap();
        assert_eq!(stats.file_count, 3);
        assert_eq!(stats.total_bytes, 36);

        let protected = HashSet::from([pinned_sha.clone()]);
        let report = cache.enforce_lru_quota(24, &protected).unwrap();
        assert_eq!(report.removed_files, 1);
        assert_eq!(report.remaining_bytes, 24);
        assert!(cache.resolve(&pinned_sha).is_ok());
        assert!(cache.resolve(&old_sha).is_err());
        assert!(cache.resolve(&new_sha).is_ok());

        let _ = fs::remove_dir_all(root);
    }
}

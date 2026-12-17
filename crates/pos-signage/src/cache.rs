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
    pub fn purge_unreferenced(&self, active_digests: &HashSet<String>) -> Result<usize, CacheError> {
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

    /// Removes cached files whose 64-hex SHA-256 digests are not in `active_digests`.
    pub fn purge_unreferenced(&self, active_digests: &HashSet<String>) -> Result<usize, CacheError> {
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
        assert!(matches!(cache.resolve("../../outside"), Err(CacheError::InvalidDigest)));
        assert!(matches!(cache.resolve(&"g".repeat(64)), Err(CacheError::InvalidDigest)));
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
}

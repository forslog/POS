use std::{
    collections::BTreeMap,
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};

use anyhow::{Context, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use rand::{rngs::OsRng, RngCore};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DeviceStatus {
    Pending,
    Authorized,
    Revoked,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct DeviceRecord {
    pub device_id: String,
    pub display_name: String,
    pub status: DeviceStatus,
    pub requested_at: u64,
    pub approved_at: Option<u64>,
    pub last_seen_at: Option<u64>,
    /// SHA-256 of the opaque bearer credential; never persist the raw token.
    pub credential_sha256: Option<String>,
    pub credential_generation: u64,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
pub struct DeviceRegistryFile {
    pub schema_version: u32,
    pub devices: BTreeMap<String, DeviceRecord>,
}

pub struct DeviceRegistry {
    path: PathBuf,
    data: DeviceRegistryFile,
}

fn now_unix() -> Result<u64> {
    Ok(SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs())
}

fn digest(token: &str) -> String {
    let bytes = Sha256::digest(token.as_bytes());
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Compare fixed-length credential digests without data-dependent early exit.
fn digest_matches(expected: &str, candidate: &str) -> bool {
    if expected.len() != candidate.len() {
        return false;
    }
    expected
        .as_bytes()
        .iter()
        .zip(candidate.as_bytes())
        .fold(0_u8, |difference, (left, right)| difference | (left ^ right))
        == 0
}

impl DeviceRegistry {
    pub async fn load(path: PathBuf) -> Result<Self> {
        let data = match tokio::fs::read(&path).await {
            Ok(bytes) => serde_json::from_slice(&bytes).context("Registre des postes illisible")?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => DeviceRegistryFile {
                schema_version: 1,
                devices: BTreeMap::new(),
            },
            Err(e) => return Err(e.into()),
        };
        if data.schema_version != 1 {
            anyhow::bail!("Version du registre des postes non prise en charge");
        }
        Ok(Self { path, data })
    }

    async fn persist(&self) -> Result<()> {
        if let Some(parent) = self.path.parent() {
            if !parent.as_os_str().is_empty() {
                tokio::fs::create_dir_all(parent).await?;
            }
        }
        let temp = self.path.with_extension("json.tmp");
        let bytes = serde_json::to_vec_pretty(&self.data)?;
        let mut file = tokio::fs::File::create(&temp).await?;
        use tokio::io::AsyncWriteExt;
        file.write_all(&bytes).await?;
        file.sync_all().await?;
        drop(file);
        tokio::fs::rename(&temp, &self.path).await?;
        Ok(())
    }

    /// A discovery request only creates a pending record; it never grants access.
    pub async fn request_pairing(&mut self, device_id: String, display_name: String) -> Result<()> {
        if device_id.trim().is_empty()
            || device_id.len() > 128
            || display_name.trim().is_empty()
            || display_name.len() > 80
        {
            anyhow::bail!("Identifiant ou nom de poste invalide");
        }
        if let Some(existing) = self.data.devices.get(&device_id) {
            if existing.status == DeviceStatus::Authorized {
                return Ok(());
            }
            if existing.status == DeviceStatus::Revoked {
                anyhow::bail!(
                    "Ce poste a été révoqué ; une réactivation administrateur est nécessaire"
                );
            }
        }
        let now = now_unix()?;
        self.data.devices.insert(
            device_id.clone(),
            DeviceRecord {
                device_id,
                display_name,
                status: DeviceStatus::Pending,
                requested_at: now,
                approved_at: None,
                last_seen_at: None,
                credential_sha256: None,
                credential_generation: 0,
            },
        );
        self.persist().await
    }

    /// Approval returns the raw opaque credential exactly once. Store only its digest.
    pub async fn approve(&mut self, device_id: &str) -> Result<String> {
        let record = self
            .data
            .devices
            .get_mut(device_id)
            .context("Poste inconnu")?;
        if record.status == DeviceStatus::Revoked {
            anyhow::bail!("Réactivez explicitement le poste avant approbation");
        }
        let mut raw = [0_u8; 32];
        OsRng.fill_bytes(&mut raw);
        let token = URL_SAFE_NO_PAD.encode(raw);
        record.status = DeviceStatus::Authorized;
        record.approved_at = Some(now_unix()?);
        record.credential_generation = record.credential_generation.saturating_add(1);
        record.credential_sha256 = Some(digest(&token));
        self.persist().await?;
        Ok(token)
    }

    pub async fn authorize(&mut self, device_id: &str, token: &str) -> Result<bool> {
        let Some(record) = self.data.devices.get_mut(device_id) else {
            return Ok(false);
        };
        if record.status != DeviceStatus::Authorized {
            return Ok(false);
        }
        let Some(expected) = record.credential_sha256.as_ref() else {
            return Ok(false);
        };
        if !digest_matches(expected, &digest(token)) {
            return Ok(false);
        }
        record.last_seen_at = Some(now_unix()?);
        self.persist().await?;
        Ok(true)
    }

    pub async fn revoke(&mut self, device_id: &str) -> Result<()> {
        let record = self
            .data
            .devices
            .get_mut(device_id)
            .context("Poste inconnu")?;
        record.status = DeviceStatus::Revoked;
        record.credential_sha256 = None;
        record.credential_generation = record.credential_generation.saturating_add(1);
        self.persist().await
    }

    pub fn list(&self) -> Vec<DeviceRecord> {
        self.data.devices.values().cloned().collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn pending_device_has_no_access_until_approved_and_revocation_is_immediate() {
        let path = std::env::temp_dir().join(format!(
            "pos-devices-{}-{}.json",
            std::process::id(),
            now_unix().unwrap()
        ));
        let mut registry = DeviceRegistry::load(path.clone()).await.unwrap();
        registry
            .request_pairing("terminal-1".into(), "Caisse 1".into())
            .await
            .unwrap();
        assert!(!registry
            .authorize("terminal-1", "anything")
            .await
            .unwrap());
        let token = registry.approve("terminal-1").await.unwrap();
        assert!(registry
            .authorize("terminal-1", &token)
            .await
            .unwrap());
        registry.revoke("terminal-1").await.unwrap();
        assert!(!registry
            .authorize("terminal-1", &token)
            .await
            .unwrap());
        let saved = tokio::fs::read(&path).await.unwrap();
        assert!(!String::from_utf8(saved).unwrap().contains(&token));
        tokio::fs::remove_file(path).await.unwrap();
    }

    #[test]
    fn credential_digest_does_not_equal_raw_credential() {
        assert_ne!(digest("opaque-secret"), "opaque-secret");
    }

    #[test]
    fn credential_digest_comparison_rejects_modified_and_wrong_length_values() {
        let expected = digest("opaque-secret");
        assert!(digest_matches(&expected, &digest("opaque-secret")));
        assert!(!digest_matches(&expected, &digest("different-secret")));
        assert!(!digest_matches(&expected, "short"));
    }
}

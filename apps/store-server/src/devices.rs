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
    Disabled,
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
    #[serde(default)]
    pub audit_events: Vec<DeviceAuditEvent>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct DeviceAuditEvent {
    pub occurred_at: u64,
    pub actor: String,
    pub action: String,
    pub device_id: String,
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
        .fold(0_u8, |difference, (left, right)| {
            difference | (left ^ right)
        })
        == 0
}

impl DeviceRegistry {
    pub async fn load(path: PathBuf) -> Result<Self> {
        let data = match tokio::fs::read(&path).await {
            Ok(bytes) => serde_json::from_slice(&bytes).context("Registre des postes illisible")?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => DeviceRegistryFile {
                schema_version: 1,
                devices: BTreeMap::new(),
                audit_events: Vec::new(),
            },
            Err(e) => return Err(e.into()),
        };
        if data.schema_version != 1 {
            anyhow::bail!("Version du registre des postes non prise en charge");
        }
        Ok(Self { path, data })
    }

    async fn persist_data(&self, data: &DeviceRegistryFile) -> Result<()> {
        if let Some(parent) = self.path.parent() {
            if !parent.as_os_str().is_empty() {
                tokio::fs::create_dir_all(parent).await?;
            }
        }
        let temp = self.path.with_extension("json.tmp");
        let bytes = serde_json::to_vec_pretty(data)?;
        let mut file = tokio::fs::File::create(&temp).await?;
        use tokio::io::AsyncWriteExt;
        file.write_all(&bytes).await?;
        file.sync_all().await?;
        drop(file);
        tokio::fs::rename(&temp, &self.path).await?;
        Ok(())
    }

    /// Persist the candidate first; publish it in memory only after the durable
    /// replacement succeeds. Failed disk writes must never partially apply a
    /// credential grant, revocation, or lifecycle transition.
    async fn persist_candidate(&mut self, candidate: DeviceRegistryFile) -> Result<()> {
        self.persist_data(&candidate).await?;
        self.data = candidate;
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
            if existing.status == DeviceStatus::Disabled {
                anyhow::bail!(
                    "Ce poste est désactivé ; une réactivation administrateur est nécessaire"
                );
            }
            if existing.status == DeviceStatus::Revoked {
                anyhow::bail!(
                    "Ce poste a été révoqué ; une réactivation administrateur est nécessaire"
                );
            }
        }
        let now = now_unix()?;
        let mut candidate = self.data.clone();
        candidate.devices.insert(
            device_id.clone(),
            DeviceRecord {
                device_id: device_id.clone(),
                display_name,
                status: DeviceStatus::Pending,
                requested_at: now,
                approved_at: None,
                last_seen_at: None,
                credential_sha256: None,
                credential_generation: 0,
            },
        );
        Self::audit(&mut candidate, "pairing_requested", &device_id)?;
        self.persist_candidate(candidate).await
    }

    /// Approval returns the raw opaque credential exactly once. Store only its digest.
    pub async fn approve(&mut self, device_id: &str) -> Result<String> {
        let mut candidate = self.data.clone();
        let record = candidate
            .devices
            .get_mut(device_id)
            .context("Poste inconnu")?;
        if record.status != DeviceStatus::Pending {
            anyhow::bail!("Seul un poste en attente peut être approuvé ; utilisez une réactivation explicite si nécessaire");
        }
        let mut raw = [0_u8; 32];
        OsRng.fill_bytes(&mut raw);
        let token = URL_SAFE_NO_PAD.encode(raw);
        record.status = DeviceStatus::Authorized;
        record.approved_at = Some(now_unix()?);
        record.credential_generation = record.credential_generation.saturating_add(1);
        record.credential_sha256 = Some(digest(&token));
        Self::audit(&mut candidate, "device_approved", device_id)?;
        self.persist_candidate(candidate).await?;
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
        // Keep last-seen telemetry in memory; never rewrite the registry on every business request.
        record.last_seen_at = Some(now_unix()?);
        Ok(true)
    }

    pub async fn revoke(&mut self, device_id: &str) -> Result<()> {
        let mut candidate = self.data.clone();
        let record = candidate
            .devices
            .get_mut(device_id)
            .context("Poste inconnu")?;
        record.status = DeviceStatus::Revoked;
        record.credential_sha256 = None;
        record.credential_generation = record.credential_generation.saturating_add(1);
        Self::audit(&mut candidate, "device_revoked", device_id)?;
        self.persist_candidate(candidate).await
    }

    pub async fn rename(&mut self, device_id: &str, display_name: String) -> Result<()> {
        let name = display_name.trim();
        if name.is_empty() || name.len() > 80 {
            anyhow::bail!("Le nom du poste doit contenir entre 1 et 80 caractères");
        }
        let mut candidate = self.data.clone();
        let record = candidate
            .devices
            .get_mut(device_id)
            .context("Poste inconnu")?;
        record.display_name = name.to_string();
        Self::audit(&mut candidate, "device_renamed", device_id)?;
        self.persist_candidate(candidate).await
    }

    pub async fn disable(&mut self, device_id: &str) -> Result<()> {
        let mut candidate = self.data.clone();
        let record = candidate
            .devices
            .get_mut(device_id)
            .context("Poste inconnu")?;
        if record.status == DeviceStatus::Revoked {
            anyhow::bail!("Un poste révoqué doit être réactivé explicitement");
        }
        record.status = DeviceStatus::Disabled;
        record.credential_sha256 = None;
        record.credential_generation = record.credential_generation.saturating_add(1);
        Self::audit(&mut candidate, "device_disabled", device_id)?;
        self.persist_candidate(candidate).await
    }

    pub async fn reactivate(&mut self, device_id: &str) -> Result<()> {
        let mut candidate = self.data.clone();
        let record = candidate
            .devices
            .get_mut(device_id)
            .context("Poste inconnu")?;
        if record.status != DeviceStatus::Disabled && record.status != DeviceStatus::Revoked {
            anyhow::bail!("Seul un poste désactivé ou révoqué peut être réactivé");
        }
        record.status = DeviceStatus::Pending;
        record.credential_sha256 = None;
        record.approved_at = None;
        record.requested_at = now_unix()?;
        record.credential_generation = record.credential_generation.saturating_add(1);
        Self::audit(&mut candidate, "device_reactivated_pending", device_id)?;
        self.persist_candidate(candidate).await
    }

    fn audit(data: &mut DeviceRegistryFile, action: &str, device_id: &str) -> Result<()> {
        data.audit_events.push(DeviceAuditEvent {
            occurred_at: now_unix()?,
            actor: "local_admin_token".to_string(),
            action: action.to_string(),
            device_id: device_id.to_string(),
        });
        Ok(())
    }

    pub fn list(&self) -> Vec<DeviceRecord> {
        self.data.devices.values().cloned().collect()
    }

    pub fn audit_events(&self) -> Vec<DeviceAuditEvent> {
        self.data.audit_events.clone()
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
        assert!(!registry.authorize("terminal-1", "anything").await.unwrap());
        let token = registry.approve("terminal-1").await.unwrap();
        assert!(registry.authorize("terminal-1", &token).await.unwrap());
        registry.revoke("terminal-1").await.unwrap();
        assert!(!registry.authorize("terminal-1", &token).await.unwrap());
        let saved = tokio::fs::read(&path).await.unwrap();
        assert!(!String::from_utf8(saved).unwrap().contains(&token));
        tokio::fs::remove_file(path).await.unwrap();
    }

    #[tokio::test]
    async fn lifecycle_requires_explicit_reapproval_and_invalidates_credentials() {
        let path = std::env::temp_dir().join(format!(
            "pos-devices-life-{}-{}.json",
            std::process::id(),
            now_unix().unwrap()
        ));
        let mut registry = DeviceRegistry::load(path.clone()).await.unwrap();
        registry
            .request_pairing("terminal-life".into(), "Caisse".into())
            .await
            .unwrap();
        let first = registry.approve("terminal-life").await.unwrap();
        registry
            .rename("terminal-life", "Caisse principale".into())
            .await
            .unwrap();
        registry.disable("terminal-life").await.unwrap();
        assert!(!registry.authorize("terminal-life", &first).await.unwrap());
        assert!(registry.approve("terminal-life").await.is_err());
        registry.reactivate("terminal-life").await.unwrap();
        assert!(registry.authorize("terminal-life", &first).await.unwrap() == false);
        let second = registry.approve("terminal-life").await.unwrap();
        assert_ne!(first, second);
        assert!(registry.authorize("terminal-life", &second).await.unwrap());
        registry.revoke("terminal-life").await.unwrap();
        assert!(registry.reactivate("terminal-life").await.is_ok());
        let records = registry.list();
        assert_eq!(records[0].display_name, "Caisse principale");
        assert!(registry.data.audit_events.len() >= 7);
        let saved = tokio::fs::read_to_string(&path).await.unwrap();
        assert!(saved.contains("device_reactivated_pending"));
        let reloaded = DeviceRegistry::load(path.clone()).await.unwrap();
        assert_eq!(
            reloaded.data.audit_events.len(),
            registry.data.audit_events.len()
        );
        assert_eq!(reloaded.list()[0].status, DeviceStatus::Pending);
        tokio::fs::remove_file(path).await.unwrap();
    }

    #[tokio::test]
    async fn failed_persistence_does_not_publish_approval_or_revocation_in_memory() {
        let root = std::env::temp_dir().join(format!(
            "pos-devices-atomic-{}-{}",
            std::process::id(),
            now_unix().unwrap()
        ));
        tokio::fs::create_dir_all(&root).await.unwrap();
        let durable_path = root.join("devices.json");
        let mut registry = DeviceRegistry::load(durable_path.clone()).await.unwrap();
        registry
            .request_pairing("terminal-atomic".into(), "Caisse atomique".into())
            .await
            .unwrap();

        let blocked_parent = root.join("not-a-directory");
        tokio::fs::write(&blocked_parent, b"block").await.unwrap();
        registry.path = blocked_parent.join("devices.json");
        assert!(registry.approve("terminal-atomic").await.is_err());
        assert_eq!(registry.list()[0].status, DeviceStatus::Pending);
        assert!(registry.list()[0].credential_sha256.is_none());

        registry.path = durable_path.clone();
        let token = registry.approve("terminal-atomic").await.unwrap();
        let blocked_revoke_parent = root.join("also-not-a-directory");
        tokio::fs::write(&blocked_revoke_parent, b"block")
            .await
            .unwrap();
        registry.path = blocked_revoke_parent.join("devices.json");
        assert!(registry.revoke("terminal-atomic").await.is_err());
        assert!(registry.authorize("terminal-atomic", &token).await.unwrap());

        let reloaded = DeviceRegistry::load(durable_path.clone()).await.unwrap();
        assert!(reloaded.data.devices["terminal-atomic"].status == DeviceStatus::Authorized);
        assert_eq!(
            reloaded.data.devices["terminal-atomic"].credential_sha256,
            Some(digest(&token))
        );
        tokio::fs::remove_dir_all(root).await.unwrap();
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

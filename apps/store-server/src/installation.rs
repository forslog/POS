use std::{
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};

use anyhow::{Context, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use rand::{rngs::OsRng, RngCore};
use serde::{Deserialize, Serialize};

const SCHEMA_VERSION: u32 = 1;

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum InstallationRole {
    FirstRun,
    Discovery,
    StandaloneServer,
    ClientPending,
    Client,
    ServerConflict,
    TransferBackup,
    TransferPending,
    Fenced,
    RecoveryRequired,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct InstallationSnapshot {
    pub installation_id: String,
    pub cluster_id: Option<String>,
    pub role: InstallationRole,
    pub epoch: u64,
    pub created_at_unix_seconds: u64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct InstallationFile {
    schema_version: u32,
    snapshot: InstallationSnapshot,
}

pub struct InstallationIdentity {
    snapshot: InstallationSnapshot,
}

fn now_unix_seconds() -> Result<u64> {
    Ok(SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs())
}

fn new_installation_id() -> String {
    let mut bytes = [0_u8; 24];
    OsRng.fill_bytes(&mut bytes);
    format!("pos_{}", URL_SAFE_NO_PAD.encode(bytes))
}

impl InstallationIdentity {
    /// Load the stable local installation identity, creating it exactly once on first start.
    /// A new installation deliberately starts in FirstRun: it is not silently elected
    /// as a server before LAN discovery and explicit operator confirmation are implemented.
    pub async fn load(path: PathBuf) -> Result<Self> {
        match tokio::fs::read(&path).await {
            Ok(bytes) => {
                let saved: InstallationFile =
                    serde_json::from_slice(&bytes).context("Identité d'installation illisible")?;
                if saved.schema_version != SCHEMA_VERSION {
                    anyhow::bail!("Version de l'identité d'installation non prise en charge");
                }
                if saved.snapshot.installation_id.trim().is_empty() {
                    anyhow::bail!("Identité d'installation invalide");
                }
                Ok(Self {
                    snapshot: saved.snapshot,
                })
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                let snapshot = InstallationSnapshot {
                    installation_id: new_installation_id(),
                    cluster_id: None,
                    role: InstallationRole::FirstRun,
                    epoch: 0,
                    created_at_unix_seconds: now_unix_seconds()?,
                };
                let file = InstallationFile {
                    schema_version: SCHEMA_VERSION,
                    snapshot: snapshot.clone(),
                };
                Self::persist_new(&path, &file).await?;
                Ok(Self { snapshot })
            }
            Err(error) => Err(error.into()),
        }
    }

    async fn persist_new(path: &PathBuf, file: &InstallationFile) -> Result<()> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                tokio::fs::create_dir_all(parent).await?;
            }
        }
        let bytes = serde_json::to_vec_pretty(file)?;
        let temp = path.with_extension("json.tmp");
        let mut output = tokio::fs::File::create(&temp).await?;
        use tokio::io::AsyncWriteExt;
        output.write_all(&bytes).await?;
        output.sync_all().await?;
        drop(output);
        tokio::fs::rename(&temp, path).await?;
        Ok(())
    }

    pub fn snapshot(&self) -> InstallationSnapshot {
        self.snapshot.clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_path(label: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "pos-installation-{label}-{}-{}.json",
            std::process::id(),
            now_unix_seconds().unwrap()
        ))
    }

    #[tokio::test]
    async fn first_start_creates_stable_identity_without_electing_a_server() {
        let path = test_path("first-run");
        let first = InstallationIdentity::load(path.clone()).await.unwrap();
        let snapshot = first.snapshot();
        assert!(snapshot.installation_id.starts_with("pos_"));
        assert!(snapshot.cluster_id.is_none());
        assert_eq!(snapshot.role, InstallationRole::FirstRun);
        assert_eq!(snapshot.epoch, 0);

        let restarted = InstallationIdentity::load(path.clone()).await.unwrap();
        assert_eq!(restarted.snapshot(), snapshot);
        tokio::fs::remove_file(path).await.unwrap();
    }

    #[tokio::test]
    async fn unsupported_schema_fails_closed_without_overwriting_state() {
        let path = test_path("bad-schema");
        tokio::fs::write(
            &path,
            br#"{"schema_version":99,"snapshot":{"installation_id":"pos_test","cluster_id":null,"role":"first_run","epoch":0,"created_at_unix_seconds":1}}"#,
        )
        .await
        .unwrap();
        assert!(InstallationIdentity::load(path.clone()).await.is_err());
        let saved = tokio::fs::read(&path).await.unwrap();
        assert!(String::from_utf8(saved)
            .unwrap()
            .contains("\"schema_version\":99"));
        tokio::fs::remove_file(path).await.unwrap();
    }

    #[tokio::test]
    async fn failed_initial_persistence_does_not_return_an_active_identity() {
        let root = test_path("blocked-parent");
        tokio::fs::write(&root, b"not a directory").await.unwrap();
        let path = root.join("identity.json");
        assert!(InstallationIdentity::load(path).await.is_err());
        tokio::fs::remove_file(root).await.unwrap();
    }
}

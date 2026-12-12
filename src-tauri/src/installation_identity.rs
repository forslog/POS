use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
};

use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Stable identity for one POS installation. It is deliberately not an authority
/// credential: cluster membership and write authority must be granted separately.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct InstallationIdentity {
    pub identity_version: u32,
    pub installation_id: String,
    pub server_id: String,
    pub cluster_id: Option<String>,
}

impl InstallationIdentity {
    fn new() -> Self {
        Self {
            identity_version: 1,
            installation_id: Uuid::new_v4().to_string(),
            server_id: Uuid::new_v4().to_string(),
            cluster_id: None,
        }
    }

    fn validate(&self) -> Result<()> {
        if self.identity_version != 1 {
            bail!(
                "Version d'identité POS non prise en charge : {}",
                self.identity_version
            );
        }
        Uuid::parse_str(&self.installation_id)
            .context("Identifiant d'installation POS invalide")?;
        Uuid::parse_str(&self.server_id).context("Identifiant serveur POS invalide")?;
        if let Some(cluster_id) = &self.cluster_id {
            Uuid::parse_str(cluster_id).context("Identifiant de cluster POS invalide")?;
        }
        Ok(())
    }
}

fn read_identity(path: &Path) -> Result<InstallationIdentity> {
    let bytes = fs::read(path)
        .with_context(|| format!("Lecture de l'identité POS impossible : {}", path.display()))?;
    let identity: InstallationIdentity = serde_json::from_slice(&bytes)
        .with_context(|| format!("Identité POS illisible : {}", path.display()))?;
    identity.validate()?;
    Ok(identity)
}

/// Load the stable local identity, or create it exactly once using an atomic rename.
/// A damaged existing identity is a hard error: silently generating a new ID could
/// split one installation into multiple apparent servers and orphan its data.
pub fn load_or_create_identity(data_root: &Path) -> Result<InstallationIdentity> {
    fs::create_dir_all(data_root).with_context(|| {
        format!(
            "Création du répertoire POS impossible : {}",
            data_root.display()
        )
    })?;

    let identity_path: PathBuf = data_root.join("installation-identity.json");
    if identity_path.exists() {
        return read_identity(&identity_path);
    }

    let identity = InstallationIdentity::new();
    let serialized = serde_json::to_vec_pretty(&identity)?;
    let temporary_path = data_root.join(format!(".installation-identity-{}.tmp", Uuid::new_v4()));

    let write_result = (|| -> Result<()> {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary_path)
            .with_context(|| {
                format!(
                    "Création du fichier temporaire impossible : {}",
                    temporary_path.display()
                )
            })?;
        file.write_all(&serialized)?;
        file.sync_all()?;
        Ok(())
    })();

    if let Err(error) = write_result {
        let _ = fs::remove_file(&temporary_path);
        return Err(error);
    }

    match fs::rename(&temporary_path, &identity_path) {
        Ok(()) => Ok(identity),
        Err(rename_error) if identity_path.exists() => {
            let _ = fs::remove_file(&temporary_path);
            // Another process may have initialized the installation first.
            read_identity(&identity_path).with_context(|| {
                format!("Une identité concurrente existe après échec de création : {rename_error}")
            })
        }
        Err(error) => {
            let _ = fs::remove_file(&temporary_path);
            Err(error).with_context(|| {
                format!(
                    "Finalisation de l'identité POS impossible : {}",
                    identity_path.display()
                )
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_root(label: &str) -> PathBuf {
        std::env::temp_dir().join(format!("pos-identity-{label}-{}", Uuid::new_v4()))
    }

    #[test]
    fn identity_is_stable_across_restarts() {
        let root = test_root("stable");
        let first = load_or_create_identity(&root).expect("identity creation");
        let second = load_or_create_identity(&root).expect("identity reload");
        assert_eq!(first, second);
        assert!(first.cluster_id.is_none());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn damaged_identity_fails_closed_instead_of_regenerating() {
        let root = test_root("damaged");
        fs::create_dir_all(&root).expect("test directory");
        fs::write(root.join("installation-identity.json"), b"{invalid")
            .expect("damaged identity fixture");

        assert!(load_or_create_identity(&root).is_err());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn unsupported_identity_version_fails_closed() {
        let root = test_root("version");
        fs::create_dir_all(&root).expect("test directory");
        let identity = InstallationIdentity {
            identity_version: 99,
            installation_id: Uuid::new_v4().to_string(),
            server_id: Uuid::new_v4().to_string(),
            cluster_id: None,
        };
        fs::write(
            root.join("installation-identity.json"),
            serde_json::to_vec(&identity).expect("serialize fixture"),
        )
        .expect("write fixture");

        assert!(load_or_create_identity(&root).is_err());
        let _ = fs::remove_dir_all(root);
    }
}

use std::{collections::BTreeMap, env, path::PathBuf};

use anyhow::{bail, Context, Result};
use base64::{
    engine::general_purpose::{STANDARD as BASE64, URL_SAFE_NO_PAD},
    Engine as _,
};
use ed25519_dalek::{Signature, VerifyingKey};
use rand::{rngs::OsRng, RngCore};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LicenseTerm {
    Subscription,
    Lifetime,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DeploymentMode {
    SinglePost,
    MultiPost,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct LicenseClaims {
    pub format_version: u32,
    pub license_id: String,
    pub customer_account_id: String,
    pub installation_id: String,
    pub device_key_fingerprint: String,
    pub challenge_nonce: String,
    pub license_term: LicenseTerm,
    pub deployment_mode: DeploymentMode,
    pub max_servers: u32,
    pub max_terminals: u32,
    /// Optional on legacy signed licenses; fallback is the former organization quota.
    #[serde(default)]
    pub max_stores: Option<u32>,
    /// Optional on legacy signed licenses; fallback is the former terminal quota.
    #[serde(default)]
    pub max_registers: Option<u32>,
    /// Deprecated compatibility claim. Customer accounts now own exactly one organization.
    pub max_organizations: u32,
    pub issued_at: i64,
    pub not_before: i64,
    pub expires_at: Option<i64>,
    pub offline_valid_until: i64,
    pub key_id: String,
    pub modules: Vec<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct SignedLicense {
    pub envelope_version: u32,
    pub key_id: String,
    pub payload_base64: String,
    pub signature_base64: String,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum LicenseState {
    Active,
    OfflineGrace,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct PendingChallenge {
    pub nonce: String,
    pub issued_at_unix: i64,
    pub expires_at_unix: i64,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
pub struct LicensePersistedState {
    pub schema_version: u32,
    pub device_key_fingerprint: String,
    pub pending_challenge: Option<PendingChallenge>,
    pub activated_envelope: Option<SignedLicense>,
    pub activated_challenge_nonce: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct LicenseStatusSnapshot {
    pub status: &'static str,
    pub entitled: bool,
    pub installation_id: String,
    pub device_key_fingerprint: String,
    pub pending_challenge_nonce: Option<String>,
    pub pending_challenge_expires_at: Option<i64>,
    pub license_id: Option<String>,
    pub customer_account_id: Option<String>,
    pub license_term: Option<LicenseTerm>,
    pub deployment_mode: Option<DeploymentMode>,
    pub max_servers: Option<u32>,
    pub max_terminals: Option<u32>,
    pub max_stores: Option<u32>,
    pub max_registers: Option<u32>,
    pub max_organizations: Option<u32>,
    pub expires_at: Option<i64>,
    pub offline_valid_until: Option<i64>,
    pub modules: Vec<String>,
    pub message: Option<String>,
}

pub struct LicenseRuntime {
    state_path: PathBuf,
    persisted: LicensePersistedState,
    public_keys: BTreeMap<String, String>,
}

pub fn load_public_keys_from_env() -> BTreeMap<String, String> {
    let mut keys = BTreeMap::new();
    if let Ok(raw_json) = env::var("POS_LICENSE_PUBLIC_KEYS_JSON") {
        if let Ok(parsed) = serde_json::from_str::<BTreeMap<String, String>>(&raw_json) {
            for (k, v) in parsed {
                let k_trimmed = k.trim().to_string();
                let v_trimmed = v.trim().to_string();
                if !k_trimmed.is_empty() && !v_trimmed.is_empty() {
                    keys.insert(k_trimmed, v_trimmed);
                }
            }
        }
    }
    if let Ok(raw_pairs) = env::var("POS_LICENSE_PUBLIC_KEYS") {
        for pair in raw_pairs.split(',') {
            if let Some((k, v)) = pair.split_once('=') {
                let k_trimmed = k.trim().to_string();
                let v_trimmed = v.trim().to_string();
                if !k_trimmed.is_empty() && !v_trimmed.is_empty() {
                    keys.insert(k_trimmed, v_trimmed);
                }
            }
        }
    }
    keys
}

fn generate_hex_fingerprint() -> String {
    let mut bytes = [0_u8; 32];
    OsRng.fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn generate_challenge_nonce() -> String {
    let mut bytes = [0_u8; 24];
    OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

impl LicenseRuntime {
    pub async fn load(state_path: PathBuf, public_keys: BTreeMap<String, String>) -> Result<Self> {
        let persisted = match tokio::fs::read(&state_path).await {
            Ok(bytes) => {
                let mut saved: LicensePersistedState =
                    serde_json::from_slice(&bytes).context("État de licence illisible")?;
                if saved.schema_version != 1 {
                    bail!("Version d'état de licence non prise en charge");
                }
                if saved.device_key_fingerprint.len() != 64 {
                    bail!("Empreinte matérielle de licence invalide");
                }
                if saved
                    .pending_challenge
                    .as_ref()
                    .is_some_and(|c| c.nonce.trim().is_empty())
                {
                    saved.pending_challenge = None;
                }
                saved
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                let initial = LicensePersistedState {
                    schema_version: 1,
                    device_key_fingerprint: generate_hex_fingerprint(),
                    pending_challenge: None,
                    activated_envelope: None,
                    activated_challenge_nonce: None,
                };
                Self::persist_state(&state_path, &initial).await?;
                initial
            }
            Err(error) => return Err(error.into()),
        };

        Ok(Self {
            state_path,
            persisted,
            public_keys,
        })
    }

    async fn persist_state(path: &PathBuf, state: &LicensePersistedState) -> Result<()> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                tokio::fs::create_dir_all(parent).await?;
            }
        }
        let bytes = serde_json::to_vec_pretty(state)?;
        let temp = path.with_extension("json.tmp");
        let mut file = tokio::fs::File::create(&temp).await?;
        use tokio::io::AsyncWriteExt;
        file.write_all(&bytes).await?;
        file.sync_all().await?;
        drop(file);
        tokio::fs::rename(&temp, path).await?;
        Ok(())
    }

    pub async fn issue_challenge(
        &mut self,
        installation_id: &str,
        now_unix: i64,
    ) -> Result<LicenseStatusSnapshot> {
        let challenge = PendingChallenge {
            nonce: generate_challenge_nonce(),
            issued_at_unix: now_unix,
            expires_at_unix: now_unix + 15 * 60,
        };
        let mut candidate = self.persisted.clone();
        candidate.pending_challenge = Some(challenge);
        Self::persist_state(&self.state_path, &candidate).await?;
        self.persisted = candidate;
        Ok(self.status(installation_id, now_unix))
    }

    pub async fn activate_envelope(
        &mut self,
        envelope_json: &[u8],
        installation_id: &str,
        now_unix: i64,
    ) -> Result<LicenseStatusSnapshot> {
        let Some(challenge) = self.persisted.pending_challenge.clone() else {
            bail!("Générez d'abord un défi d'activation local.");
        };
        if now_unix > challenge.expires_at_unix {
            bail!("Le défi d'activation a expiré ; générez un nouveau défi.");
        }

        let (_claims, _state) = verify_signed_license(
            envelope_json,
            &self.public_keys,
            installation_id,
            &self.persisted.device_key_fingerprint,
            &challenge.nonce,
            now_unix,
        )?;

        let envelope: SignedLicense = serde_json::from_slice(envelope_json)?;
        let mut candidate = self.persisted.clone();
        candidate.pending_challenge = None;
        candidate.activated_envelope = Some(envelope);
        candidate.activated_challenge_nonce = Some(challenge.nonce);
        Self::persist_state(&self.state_path, &candidate).await?;
        self.persisted = candidate;

        Ok(self.status(installation_id, now_unix))
    }

    pub fn has_valid_entitlement(&self, installation_id: &str, now_unix: i64) -> bool {
        self.status(installation_id, now_unix).entitled
    }

    pub fn status(&self, installation_id: &str, now_unix: i64) -> LicenseStatusSnapshot {
        let active_challenge = self
            .persisted
            .pending_challenge
            .as_ref()
            .filter(|c| now_unix <= c.expires_at_unix);

        let base = LicenseStatusSnapshot {
            status: "unlicensed",
            entitled: false,
            installation_id: installation_id.to_string(),
            device_key_fingerprint: self.persisted.device_key_fingerprint.clone(),
            pending_challenge_nonce: active_challenge.map(|c| c.nonce.clone()),
            pending_challenge_expires_at: active_challenge.map(|c| c.expires_at_unix),
            license_id: None,
            customer_account_id: None,
            license_term: None,
            deployment_mode: None,
            max_servers: None,
            max_terminals: None,
            max_stores: None,
            max_registers: None,
            max_organizations: None,
            expires_at: None,
            offline_valid_until: None,
            modules: Vec::new(),
            message: if self.public_keys.is_empty() {
                Some(
                    "Aucune clé publique d'éditeur configurée (POS_LICENSE_PUBLIC_KEYS)."
                        .to_string(),
                )
            } else {
                None
            },
        };

        let (Some(envelope), Some(nonce)) = (
            self.persisted.activated_envelope.as_ref(),
            self.persisted.activated_challenge_nonce.as_deref(),
        ) else {
            return base;
        };

        let Ok(envelope_bytes) = serde_json::to_vec(envelope) else {
            return LicenseStatusSnapshot {
                status: "invalid",
                message: Some("Licence stockée illisible.".to_string()),
                ..base
            };
        };

        match verify_signed_license(
            &envelope_bytes,
            &self.public_keys,
            installation_id,
            &self.persisted.device_key_fingerprint,
            nonce,
            now_unix,
        ) {
            Ok((claims, license_state)) => LicenseStatusSnapshot {
                status: match license_state {
                    LicenseState::Active => "active",
                    LicenseState::OfflineGrace => "offline_grace",
                },
                entitled: true,
                license_id: Some(claims.license_id),
                customer_account_id: Some(claims.customer_account_id),
                license_term: Some(claims.license_term),
                deployment_mode: Some(claims.deployment_mode),
                max_servers: Some(claims.max_servers),
                max_terminals: Some(claims.max_terminals),
                max_stores: Some(claims.max_stores.unwrap_or(claims.max_organizations)),
                max_registers: Some(claims.max_registers.unwrap_or(claims.max_terminals)),
                max_organizations: Some(1),
                expires_at: claims.expires_at,
                offline_valid_until: Some(claims.offline_valid_until),
                modules: claims.modules,
                message: None,
                ..base
            },
            Err(err) => LicenseStatusSnapshot {
                status: "invalid",
                entitled: false,
                message: Some(err.to_string()),
                ..base
            },
        }
    }
}

fn decode_hex_32(value: &str) -> Result<[u8; 32]> {
    if value.len() != 64 {
        bail!("Clé publique de licence invalide");
    }
    let mut output = [0_u8; 32];
    for (index, byte) in output.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&value[index * 2..index * 2 + 2], 16)
            .context("Clé publique de licence invalide")?;
    }
    Ok(output)
}

/// Verify the signature over the exact serialized payload bytes before parsing claims.
/// The keyring contains public keys only; private signing keys must never ship with POS.
pub fn verify_signed_license(
    envelope_json: &[u8],
    public_keys: &BTreeMap<String, String>,
    expected_installation_id: &str,
    expected_device_key_fingerprint: &str,
    expected_challenge_nonce: &str,
    now_unix: i64,
) -> Result<(LicenseClaims, LicenseState)> {
    let envelope: SignedLicense =
        serde_json::from_slice(envelope_json).context("Paquet de licence illisible")?;
    if envelope.envelope_version != 1 {
        bail!("Version du paquet de licence non prise en charge");
    }

    let public_key_hex = public_keys
        .get(&envelope.key_id)
        .context("Clé de signature de licence inconnue")?;
    let public_key_bytes = decode_hex_32(public_key_hex)?;
    let public_key =
        VerifyingKey::from_bytes(&public_key_bytes).context("Clé publique de licence invalide")?;

    let payload = BASE64
        .decode(&envelope.payload_base64)
        .context("Contenu de licence encodé invalide")?;
    let signature_bytes = BASE64
        .decode(&envelope.signature_base64)
        .context("Signature de licence encodée invalide")?;
    let signature = Signature::from_slice(&signature_bytes)
        .context("Taille de signature de licence invalide")?;
    public_key
        .verify_strict(&payload, &signature)
        .context("Signature de licence invalide")?;

    let claims: LicenseClaims =
        serde_json::from_slice(&payload).context("Données de licence invalides")?;
    if claims.format_version != 1 || claims.key_id != envelope.key_id {
        bail!("Version ou identifiant de clé de licence incohérent");
    }
    if claims.installation_id != expected_installation_id {
        bail!("Cette licence est destinée à une autre installation");
    }
    if claims.device_key_fingerprint != expected_device_key_fingerprint {
        bail!("Cette licence est liée à une autre clé matérielle");
    }
    if claims.challenge_nonce != expected_challenge_nonce {
        bail!("La demande d'activation ne correspond pas à cette licence");
    }
    let max_stores = claims.max_stores.unwrap_or(claims.max_organizations);
    let max_registers = claims.max_registers.unwrap_or(claims.max_terminals);
    if claims.max_servers == 0
        || claims.max_terminals == 0
        || max_stores == 0
        || max_registers == 0
        || claims.max_organizations == 0
    {
        bail!("Les quotas de licence doivent être strictement positifs");
    }
    match &claims.deployment_mode {
        DeploymentMode::SinglePost if claims.max_servers != 1 || claims.max_terminals != 1 => {
            bail!("Une licence monoposte doit limiter à un serveur et un terminal");
        }
        DeploymentMode::MultiPost if claims.max_terminals < 2 => {
            bail!("Une licence multipostes doit autoriser au moins deux terminaux");
        }
        _ => {}
    }
    match &claims.license_term {
        LicenseTerm::Lifetime if claims.expires_at.is_some() => {
            bail!("Une licence à vie ne doit pas avoir de date d'expiration");
        }
        LicenseTerm::Subscription if claims.expires_at.is_none() => {
            bail!("Une licence d'abonnement doit avoir une date d'expiration");
        }
        _ => {}
    }
    if claims.issued_at > now_unix || claims.not_before > now_unix {
        bail!("La licence n'est pas encore valide");
    }
    if claims.expires_at.is_some_and(|expires| now_unix > expires) {
        bail!("La licence a expiré");
    }
    if now_unix > claims.offline_valid_until {
        bail!("La période d'utilisation hors ligne autorisée est dépassée");
    }

    let state = if claims
        .expires_at
        .is_some_and(|expires| now_unix > expires - 7 * 86_400)
    {
        LicenseState::OfflineGrace
    } else {
        LicenseState::Active
    };
    Ok((claims, state))
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};
    use rand_core::OsRng;

    fn signed_fixture() -> (Vec<u8>, BTreeMap<String, String>, SigningKey, LicenseClaims) {
        let signing_key = SigningKey::generate(&mut OsRng);
        let claims = LicenseClaims {
            format_version: 1,
            license_id: "license-test".into(),
            customer_account_id: "account-test".into(),
            installation_id: "installation-test".into(),
            device_key_fingerprint: "installation-device-key-fingerprint-test".into(),
            challenge_nonce: "nonce-test".into(),
            license_term: LicenseTerm::Lifetime,
            deployment_mode: DeploymentMode::MultiPost,
            max_servers: 1,
            max_terminals: 5,
            max_stores: Some(3),
            max_registers: Some(6),
            max_organizations: 1,
            issued_at: 1_800_000_000,
            not_before: 1_800_000_000,
            expires_at: None,
            offline_valid_until: 2_000_000_000,
            key_id: "founder-key-1".into(),
            modules: vec!["pos".into(), "inventory".into()],
        };
        let payload = serde_json::to_vec(&claims).expect("serialize claims");
        let signature = signing_key.sign(&payload);
        let envelope = SignedLicense {
            envelope_version: 1,
            key_id: claims.key_id.clone(),
            payload_base64: BASE64.encode(payload),
            signature_base64: BASE64.encode(signature.to_bytes()),
        };
        let keys = BTreeMap::from([(
            claims.key_id.clone(),
            signing_key
                .verifying_key()
                .to_bytes()
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect(),
        )]);
        (
            serde_json::to_vec(&envelope).expect("serialize envelope"),
            keys,
            signing_key,
            claims,
        )
    }

    #[test]
    fn accepts_valid_offline_license() {
        let (envelope, keys, _, _) = signed_fixture();
        let (claims, state) = verify_signed_license(
            &envelope,
            &keys,
            "installation-test",
            "installation-device-key-fingerprint-test",
            "nonce-test",
            1_900_000_000,
        )
        .expect("valid signed license");
        assert_eq!(claims.max_terminals, 5);
        assert_eq!(state, LicenseState::Active);
    }

    #[test]
    fn rejects_license_for_another_installation() {
        let (envelope, keys, _, _) = signed_fixture();
        assert!(verify_signed_license(
            &envelope,
            &keys,
            "different-installation",
            "installation-device-key-fingerprint-test",
            "nonce-test",
            1_900_000_000,
        )
        .is_err());
    }

    #[test]
    fn rejects_license_cloned_to_another_hardware_key() {
        let (envelope, keys, _, _) = signed_fixture();
        assert!(verify_signed_license(
            &envelope,
            &keys,
            "installation-test",
            "different-installation-device-key",
            "nonce-test",
            1_900_000_000,
        )
        .is_err());
    }

    #[test]
    fn rejects_replayed_or_wrong_challenge() {
        let (envelope, keys, _, _) = signed_fixture();
        assert!(verify_signed_license(
            &envelope,
            &keys,
            "installation-test",
            "installation-device-key-fingerprint-test",
            "different-nonce",
            1_900_000_000,
        )
        .is_err());
    }

    #[test]
    fn rejects_tampered_payload() {
        let (envelope, keys, _, _) = signed_fixture();
        let mut parsed: SignedLicense = serde_json::from_slice(&envelope).expect("envelope");
        parsed.payload_base64 = BASE64.encode(b"{\"license_id\":\"forged\"}");
        let tampered = serde_json::to_vec(&parsed).expect("tampered envelope");
        assert!(verify_signed_license(
            &tampered,
            &keys,
            "installation-test",
            "installation-device-key-fingerprint-test",
            "nonce-test",
            1_900_000_000,
        )
        .is_err());
    }

    #[test]
    fn rejects_expired_offline_entitlement() {
        let (envelope, keys, _, _) = signed_fixture();
        assert!(verify_signed_license(
            &envelope,
            &keys,
            "installation-test",
            "installation-device-key-fingerprint-test",
            "nonce-test",
            2_000_000_001,
        )
        .is_err());
    }

    #[tokio::test]
    async fn license_runtime_persists_challenge_activates_signed_envelope_and_survives_reload() {
        let path =
            std::env::temp_dir().join(format!("pos-license-runtime-{}.json", std::process::id()));
        let signing_key = SigningKey::generate(&mut OsRng);
        let key_id = "founder-key-1".to_string();
        let keys = BTreeMap::from([(
            key_id.clone(),
            signing_key
                .verifying_key()
                .to_bytes()
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect(),
        )]);

        let mut runtime = LicenseRuntime::load(path.clone(), keys.clone())
            .await
            .expect("load runtime");
        let snapshot = runtime
            .issue_challenge("install-abc", 1_900_000_000)
            .await
            .expect("issue challenge");
        let nonce = snapshot.pending_challenge_nonce.expect("challenge nonce");
        let fingerprint = snapshot.device_key_fingerprint.clone();

        let claims = LicenseClaims {
            format_version: 1,
            license_id: "lic-001".into(),
            customer_account_id: "cust-001".into(),
            installation_id: "install-abc".into(),
            device_key_fingerprint: fingerprint,
            challenge_nonce: nonce,
            license_term: LicenseTerm::Lifetime,
            deployment_mode: DeploymentMode::SinglePost,
            max_servers: 1,
            max_terminals: 1,
            max_stores: Some(1),
            max_registers: Some(1),
            max_organizations: 1,
            issued_at: 1_900_000_000,
            not_before: 1_900_000_000,
            expires_at: None,
            offline_valid_until: 2_100_000_000,
            key_id: key_id.clone(),
            modules: vec!["pos".into(), "inventory".into()],
        };
        let payload = serde_json::to_vec(&claims).unwrap();
        let signature = signing_key.sign(&payload);
        let envelope = SignedLicense {
            envelope_version: 1,
            key_id,
            payload_base64: BASE64.encode(payload),
            signature_base64: BASE64.encode(signature.to_bytes()),
        };
        let envelope_bytes = serde_json::to_vec(&envelope).unwrap();

        let activated = runtime
            .activate_envelope(&envelope_bytes, "install-abc", 1_900_000_010)
            .await
            .expect("activate envelope");
        assert!(activated.entitled);
        assert_eq!(activated.status, "active");

        let reloaded = LicenseRuntime::load(path.clone(), keys)
            .await
            .expect("reload runtime");
        assert!(reloaded.has_valid_entitlement("install-abc", 1_900_000_020));
        assert!(!reloaded.has_valid_entitlement("other-install", 1_900_000_020));

        let _ = tokio::fs::remove_file(path).await;
    }
}

use std::collections::BTreeMap;

use anyhow::{bail, Context, Result};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use ed25519_dalek::{Signature, VerifyingKey};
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
    if claims.max_servers == 0 || claims.max_terminals == 0 || claims.max_organizations == 0 {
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
            max_organizations: 3,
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
}

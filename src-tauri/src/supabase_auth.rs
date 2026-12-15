use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::Duration;
use uuid::Uuid;

fn is_privileged_supabase_key(key: &str) -> bool {
    use base64::engine::general_purpose::{URL_SAFE, URL_SAFE_NO_PAD};
    use base64::Engine as _;

    let normalized = key.trim().to_ascii_lowercase();
    if normalized.starts_with("sb_secret_") || normalized.contains("service_role") {
        return true;
    }
    let mut segments = key.split('.');
    let _header = segments.next();
    let Some(payload) = segments.next() else {
        return false;
    };
    if segments.next().is_none() {
        return false;
    }
    let decoded = URL_SAFE_NO_PAD
        .decode(payload)
        .or_else(|_| URL_SAFE.decode(payload));
    let Ok(decoded) = decoded else {
        return false;
    };
    let Ok(claims) = serde_json::from_slice::<Value>(&decoded) else {
        return false;
    };
    claims
        .get("role")
        .and_then(Value::as_str)
        .is_some_and(|role| role.eq_ignore_ascii_case("service_role"))
}

#[derive(Debug, Deserialize)]
struct SupabaseUserResponse {
    id: Uuid,
    email: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct VerifiedSupabaseIdentity {
    pub user_id: Uuid,
    pub email: Option<String>,
}

/// Verifies an access token against Supabase Auth itself.
/// The publishable key is public by design; secret/service-role keys are rejected.
pub async fn verify_supabase_access_token(
    raw_url: String,
    publishable_key: String,
    access_token: String,
) -> Result<VerifiedSupabaseIdentity> {
    let parsed = reqwest::Url::parse(raw_url.trim()).context("URL Supabase invalide")?;
    let host = parsed.host_str().unwrap_or_default();
    if parsed.scheme() != "https"
        || !host.ends_with(".supabase.co")
        || host.len() <= ".supabase.co".len()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.port().is_some()
    {
        bail!("Utilisez le domaine HTTPS officiel du projet Supabase, sans identifiants ni port personnalisé");
    }
    if parsed.query().is_some() || parsed.fragment().is_some() || parsed.path() != "/" {
        bail!("L'URL Supabase doit désigner la racine du projet");
    }

    let key = publishable_key.trim();
    if key.is_empty()
        || key.len() > 4096
        || is_privileged_supabase_key(key)
        || key.bytes().any(|byte| byte == b'\r' || byte == b'\n')
    {
        bail!("Clé publique Supabase invalide");
    }
    let token = access_token.trim();
    if token.is_empty()
        || token.len() > 16_384
        || token.bytes().any(|byte| byte == b'\r' || byte == b'\n')
    {
        bail!("Jeton de session invalide");
    }

    let client = reqwest::Client::builder()
        .https_only(true)
        .timeout(Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .context("Initialisation du client Auth impossible")?;

    let response = client
        .get(parsed.join("auth/v1/user")?)
        .header("apikey", key)
        .bearer_auth(token)
        .send()
        .await
        .context("Le serveur Supabase Auth est injoignable")?;

    if !response.status().is_success() {
        bail!(
            "Supabase Auth a refusé la session (HTTP {})",
            response.status()
        );
    }

    let user: SupabaseUserResponse = response
        .json()
        .await
        .context("Réponse d'identité Supabase invalide")?;

    Ok(VerifiedSupabaseIdentity {
        user_id: user.id,
        email: user.email,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_non_https_supabase_urls() {
        assert!(reqwest::Url::parse("http://example.com").is_ok());
        assert!(verify_url_shape("http://example.com").is_err());
        assert!(verify_url_shape("https://project-ref.supabase.co").is_ok());
        assert!(verify_url_shape("https://example.com").is_err());
        assert!(verify_url_shape("https://project-ref.supabase.co/path").is_err());
        assert!(verify_url_shape("https://user:pass@project-ref.supabase.co").is_err());
        assert!(verify_url_shape("https://project-ref.supabase.co:8443").is_err());
    }

    fn verify_url_shape(raw: &str) -> Result<()> {
        let parsed = reqwest::Url::parse(raw)?;
        let host = parsed.host_str().unwrap_or_default();
        if parsed.scheme() != "https"
            || !host.ends_with(".supabase.co")
            || host.len() <= ".supabase.co".len()
            || !parsed.username().is_empty()
            || parsed.password().is_some()
            || parsed.port().is_some()
            || parsed.query().is_some()
            || parsed.fragment().is_some()
            || parsed.path() != "/"
        {
            bail!("URL invalide");
        }
        Ok(())
    }

    #[test]
    fn rejects_legacy_service_role_jwt_as_publishable_key() {
        assert!(is_privileged_supabase_key(
            "header.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.signature"
        ));
        assert!(!is_privileged_supabase_key(
            "header.eyJyb2xlIjoiYW5vbiJ9.signature"
        ));
        assert!(is_privileged_supabase_key("sb_secret_test"));
    }

    #[test]
    fn identity_serializes_without_access_token() {
        let identity = VerifiedSupabaseIdentity {
            user_id: Uuid::nil(),
            email: Some("pos@example.com".into()),
        };
        let value = serde_json::to_value(identity).expect("serialize identity");
        assert!(value.get("access_token").is_none());
        assert_eq!(value["email"], "pos@example.com");
    }
}

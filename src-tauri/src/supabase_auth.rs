use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use std::time::Duration;
use uuid::Uuid;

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
    if parsed.scheme() != "https" || parsed.host_str().is_none() {
        bail!("La connexion Supabase doit utiliser HTTPS");
    }
    if parsed.query().is_some() || parsed.fragment().is_some() || parsed.path() != "/" {
        bail!("L'URL Supabase doit désigner la racine du projet");
    }

    let key = publishable_key.trim();
    if key.is_empty()
        || key.len() > 4096
        || key.starts_with("sb_secret_")
        || key.to_ascii_lowercase().contains("service_role")
        || key.bytes().any(|byte| byte == b'\\r' || byte == b'\\n')
    {
        bail!("Clé publique Supabase invalide");
    }
    let token = access_token.trim();
    if token.is_empty() || token.len() > 16_384 || token.bytes().any(|byte| byte == b'\\r' || byte == b'\\n') {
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
        bail!("Supabase Auth a refusé la session (HTTP {})", response.status());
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
        assert!(verify_url_shape("https://example.com").is_ok());
        assert!(verify_url_shape("https://example.com/path").is_err());
    }

    fn verify_url_shape(raw: &str) -> Result<()> {
        let parsed = reqwest::Url::parse(raw)?;
        if parsed.scheme() != "https" || parsed.host_str().is_none()
            || parsed.query().is_some() || parsed.fragment().is_some() || parsed.path() != "/"
        {
            bail!("URL invalide");
        }
        Ok(())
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

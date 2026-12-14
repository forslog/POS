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
        || key.starts_with("sb_secret_")
        || key.to_ascii_lowercase().contains("service_role")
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

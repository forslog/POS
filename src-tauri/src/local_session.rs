use anyhow::{bail, Context, Result};
use sha2::{Digest, Sha256};
use serde::Serialize;
use sqlx::{PgPool, Row};
use uuid::Uuid;

const SESSION_TTL_SECONDS: i64 = 8 * 60 * 60;

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct LocalSession {
    pub session_id: Uuid,
    pub user_id: Uuid,
    pub token: String,
    pub expires_at_unix: i64,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct AuthenticatedLocalSession {
    pub session_id: Uuid,
    pub user_id: Uuid,
    pub expires_at_unix: i64,
}

fn token_hash(token: &str) -> [u8; 32] {
    Sha256::digest(token.as_bytes()).into()
}

fn validate_token(token: &str) -> Result<()> {
    if token.len() != 64 || !token.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        bail!("Jeton de session locale invalide");
    }
    Ok(())
}

fn new_token() -> String {
    // Two independently generated UUIDv4 values provide 244 bits of random token material.
    format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple())
}

pub async fn create_session(pool: &PgPool, user_id: Uuid) -> Result<LocalSession> {
    let token = new_token();
    let hash = token_hash(&token);
    let session_id = Uuid::new_v4();
    let row = sqlx::query(
        "INSERT INTO pos_local_sessions (id, user_id, token_hash, expires_at) \
         VALUES ($1, $2, $3, now() + make_interval(secs => $4)) \
         RETURNING floor(extract(epoch FROM expires_at))::bigint AS expires_at_unix",
    )
    .bind(session_id)
    .bind(user_id)
    .bind(hash.as_slice())
    .bind(SESSION_TTL_SECONDS as f64)
    .fetch_one(pool)
    .await
    .context("Création de la session locale impossible")?;
    Ok(LocalSession {
        session_id,
        user_id,
        token,
        expires_at_unix: row.try_get("expires_at_unix")?,
    })
}

pub async fn authenticate_session(pool: &PgPool, token: &str) -> Result<AuthenticatedLocalSession> {
    validate_token(token)?;
    let hash = token_hash(token);
    let row = sqlx::query(
        "UPDATE pos_local_sessions SET last_seen_at = now() \
         WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now() \
         RETURNING id, user_id, floor(extract(epoch FROM expires_at))::bigint AS expires_at_unix",
    )
    .bind(hash.as_slice())
    .fetch_optional(pool)
    .await
    .context("Vérification de la session locale impossible")?
    .context("Session locale absente, expirée ou révoquée")?;
    Ok(AuthenticatedLocalSession {
        session_id: row.try_get("id")?,
        user_id: row.try_get("user_id")?,
        expires_at_unix: row.try_get("expires_at_unix")?,
    })
}

pub async fn revoke_session(pool: &PgPool, session_id: Uuid, user_id: Uuid) -> Result<bool> {
    let result = sqlx::query(
        "UPDATE pos_local_sessions SET revoked_at = now() \
         WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL",
    )
    .bind(session_id)
    .bind(user_id)
    .execute(pool)
    .await
    .context("Révocation de la session locale impossible")?;
    Ok(result.rows_affected() == 1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generated_tokens_are_random_format_and_only_hash_is_stored() {
        let first = new_token();
        let second = new_token();
        assert_eq!(first.len(), 64);
        assert!(first.bytes().all(|byte| byte.is_ascii_hexdigit()));
        assert_ne!(first, second);
        assert_ne!(token_hash(&first), token_hash(&second));
        assert_eq!(token_hash(&first).len(), 32);
    }

    #[test]
    fn token_validation_rejects_malformed_values() {
        assert!(validate_token("x").is_err());
        assert!(validate_token(&"g".repeat(64)).is_err());
        assert!(validate_token(&"a".repeat(63)).is_err());
        assert!(validate_token(&"a".repeat(65)).is_err());
        assert!(validate_token(&"a".repeat(64)).is_ok());
        assert!(validate_token(&format!("{}\\n", "a".repeat(63))).is_err());
    }
}

use std::collections::BTreeSet;

use anyhow::Context;
use serde::Serialize;
use sqlx::{migrate::Migrator, postgres::PgPoolOptions, PgPool};

pub static MIGRATOR: Migrator = sqlx::migrate!("./migrations");

#[derive(Clone, Debug, Serialize)]
pub struct MigrationStatus {
    pub schema_ready: bool,
    pub applied_count: usize,
    pub expected_count: usize,
    pub pending_versions: Vec<i64>,
}

pub fn valid_sql_role_identifier(role: &str) -> bool {
    let trimmed = role.trim();
    if trimmed.is_empty() || trimmed.len() > 63 {
        return false;
    }
    let mut chars = trimmed.bytes();
    let Some(first) = chars.next() else {
        return false;
    };
    if !(first.is_ascii_lowercase() || first == b'_') {
        return false;
    }
    chars.all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}

pub fn validate_postgres_url(value: &str, label: &str) -> anyhow::Result<String> {
    if !(value.starts_with("postgres://") || value.starts_with("postgresql://")) {
        anyhow::bail!("{label} must use postgres:// or postgresql://");
    }
    if value.contains('\n') || value.contains('\r') {
        anyhow::bail!("{label} contains invalid line breaks");
    }
    Ok(value.to_string())
}

pub fn validate_migration_and_runtime_separation(
    migration_url: &str,
    runtime_url: &str,
) -> anyhow::Result<()> {
    if migration_url.trim() == runtime_url.trim() {
        anyhow::bail!(
            "POS_STORE_MIGRATION_DATABASE_URL must use a dedicated migration role distinct from POS_STORE_DATABASE_URL"
        );
    }
    Ok(())
}

/// Ensures the least-privilege runtime role exists (non-superuser, no DDL rights on schema)
/// before running embedded SQLx migrations with the migration owner connection.
pub async fn run_migrations(
    migration_database_url: &str,
    runtime_role: &str,
) -> anyhow::Result<usize> {
    let migration_url =
        validate_postgres_url(migration_database_url, "POS_STORE_MIGRATION_DATABASE_URL")?;
    if !valid_sql_role_identifier(runtime_role) {
        anyhow::bail!("POS_STORE_APP_ROLE must be a lowercase SQL identifier");
    }
    if runtime_role != "pos_app" {
        anyhow::bail!(
            "POS_STORE_APP_ROLE must be 'pos_app' because the embedded SQL migrations grant runtime privileges to that role"
        );
    }

    let pool = PgPoolOptions::new()
        .max_connections(2)
        .connect(&migration_url)
        .await
        .context("Impossible de se connecter avec le rôle de migration PostgreSQL")?;

    let ensure_role_sql = format!(
        "DO $$ BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{runtime_role}') THEN
                CREATE ROLE {runtime_role} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
            END IF;
        END $$;"
    );
    sqlx::raw_sql(sqlx::AssertSqlSafe(ensure_role_sql))
        .execute(&pool)
        .await
        .context("Vérification du rôle runtime PostgreSQL impossible")?;

    let grant_schema_sql = format!("GRANT USAGE ON SCHEMA public TO {runtime_role};");
    sqlx::raw_sql(sqlx::AssertSqlSafe(grant_schema_sql))
        .execute(&pool)
        .await
        .context("Attribution USAGE sur public au rôle runtime impossible")?;

    MIGRATOR
        .run(&pool)
        .await
        .context("Échec d'exécution des migrations locales versionnées")?;

    let count = MIGRATOR.iter().count();
    pool.close().await;
    Ok(count)
}

pub async fn inspect_migrations(pool: &PgPool) -> MigrationStatus {
    let expected_versions: Vec<i64> = MIGRATOR.iter().map(|m| m.version).collect();
    let applied_rows = sqlx::query_scalar::<_, i64>(
        "SELECT version FROM _sqlx_migrations WHERE success = TRUE ORDER BY version ASC",
    )
    .fetch_all(pool)
    .await;

    match applied_rows {
        Ok(rows) => {
            let applied_set: BTreeSet<i64> = rows.into_iter().collect();
            let pending_versions: Vec<i64> = expected_versions
                .iter()
                .copied()
                .filter(|v| !applied_set.contains(v))
                .collect();
            MigrationStatus {
                schema_ready: pending_versions.is_empty(),
                applied_count: expected_versions.len() - pending_versions.len(),
                expected_count: expected_versions.len(),
                pending_versions,
            }
        }
        Err(_) => MigrationStatus {
            schema_ready: false,
            applied_count: 0,
            expected_count: expected_versions.len(),
            pending_versions: expected_versions,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embedded_migrations_are_ordered_and_present() {
        let versions: Vec<i64> = MIGRATOR.iter().map(|m| m.version).collect();
        assert!(
            versions.len() >= 5,
            "expected at least 5 embedded migrations"
        );
        for pair in versions.windows(2) {
            assert!(
                pair[0] < pair[1],
                "migration versions must be strictly ascending: {} < {}",
                pair[0],
                pair[1]
            );
        }
    }

    #[test]
    fn role_identifier_validation_blocks_injection_and_uppercase() {
        assert!(valid_sql_role_identifier("pos_app"));
        assert!(valid_sql_role_identifier("pos_runtime_1"));
        assert!(!valid_sql_role_identifier(""));
        assert!(!valid_sql_role_identifier("PosApp"));
        assert!(!valid_sql_role_identifier("pos_app; DROP TABLE users;--"));
        assert!(!valid_sql_role_identifier("123role"));
    }

    #[test]
    fn migration_url_must_differ_from_runtime_url() {
        assert!(validate_migration_and_runtime_separation(
            "postgres://pos_migrator:pw@127.0.0.1/pos",
            "postgres://pos_app:pw@127.0.0.1/pos"
        )
        .is_ok());
        assert!(validate_migration_and_runtime_separation(
            "postgres://pos_app:pw@127.0.0.1/pos",
            "postgres://pos_app:pw@127.0.0.1/pos"
        )
        .is_err());
    }
}

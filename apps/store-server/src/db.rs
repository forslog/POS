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
    pub unknown_versions: Vec<i64>,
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

pub fn postgres_url_target(value: &str) -> anyhow::Result<String> {
    let after_scheme = value
        .split_once("://")
        .map(|(_, rest)| rest)
        .ok_or_else(|| anyhow::anyhow!("PostgreSQL URL has no scheme separator"))?;
    let without_query = after_scheme.split('?').next().unwrap_or_default();
    let (authority, database_path) = without_query
        .split_once('/')
        .ok_or_else(|| anyhow::anyhow!("PostgreSQL URL must include a database name"))?;
    let host = authority
        .rsplit_once('@')
        .map(|(_, host)| host)
        .ok_or_else(|| anyhow::anyhow!("PostgreSQL URL must include a host"))?;
    if host.is_empty() || database_path.trim_matches('/').is_empty() {
        anyhow::bail!("PostgreSQL URL must include a host and database name");
    }
    Ok(format!(
        "{}{}",
        host.to_ascii_lowercase(),
        database_path.trim_end_matches('/')
    ))
}

pub fn postgres_url_username(value: &str) -> anyhow::Result<&str> {
    let authority = value
        .split_once("://")
        .map(|(_, rest)| rest)
        .ok_or_else(|| anyhow::anyhow!("PostgreSQL URL has no scheme separator"))?
        .split('/')
        .next()
        .unwrap_or_default();
    let user_info = authority
        .rsplit_once('@')
        .map(|(user_info, _)| user_info)
        .ok_or_else(|| anyhow::anyhow!("PostgreSQL URL must include a login role"))?;
    let username = user_info.split(':').next().unwrap_or_default();
    if !valid_sql_role_identifier(username) {
        anyhow::bail!("PostgreSQL login role must be a lowercase SQL identifier");
    }
    Ok(username)
}

pub fn validate_migration_and_runtime_separation(
    migration_url: &str,
    runtime_url: &str,
) -> anyhow::Result<()> {
    if migration_url.trim() == runtime_url.trim()
        || postgres_url_username(migration_url)? == postgres_url_username(runtime_url)?
    {
        anyhow::bail!(
            "POS_STORE_MIGRATION_DATABASE_URL must use a dedicated migration login role distinct from POS_STORE_DATABASE_URL"
        );
    }
    if postgres_url_target(migration_url)? != postgres_url_target(runtime_url)? {
        anyhow::bail!(
            "POS_STORE_MIGRATION_DATABASE_URL and POS_STORE_DATABASE_URL must target the same PostgreSQL host, port and database"
        );
    }
    Ok(())
}

/// Ensures the least-privilege runtime role exists (non-superuser, no DDL rights on schema)
/// before running embedded SQLx migrations with the migration owner connection.
pub async fn run_migrations(
    migration_database_url: &str,
    runtime_database_url: &str,
    runtime_role: &str,
) -> anyhow::Result<usize> {
    let migration_url =
        validate_postgres_url(migration_database_url, "POS_STORE_MIGRATION_DATABASE_URL")?;
    let runtime_url = validate_postgres_url(runtime_database_url, "POS_STORE_DATABASE_URL")?;
    validate_migration_and_runtime_separation(&migration_url, &runtime_url)?;
    let runtime_login = postgres_url_username(&runtime_url)?;
    let migration_login = postgres_url_username(&migration_url)?;
    if runtime_login == migration_login {
        anyhow::bail!("Runtime and migration PostgreSQL login roles must be distinct");
    }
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

    let role_exists =
        sqlx::query_scalar::<_, bool>("SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1)")
            .bind(runtime_role)
            .fetch_one(&pool)
            .await
            .context("Vérification de l'existence du rôle runtime PostgreSQL impossible")?;
    if !role_exists {
        let create_role_sql = format!(
            "CREATE ROLE {runtime_role} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;"
        );
        sqlx::raw_sql(sqlx::AssertSqlSafe(create_role_sql))
            .execute(&pool)
            .await
            .context("Création du rôle runtime PostgreSQL impossible")?;
    }

    let ensure_role_sql = format!(
        "ALTER ROLE {runtime_role} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;"
    );
    sqlx::raw_sql(sqlx::AssertSqlSafe(ensure_role_sql))
        .execute(&pool)
        .await
        .context("Durcissement du rôle runtime PostgreSQL impossible")?;

    let grant_schema_sql = format!("GRANT USAGE ON SCHEMA public TO {runtime_role};");
    sqlx::raw_sql(sqlx::AssertSqlSafe(grant_schema_sql))
        .execute(&pool)
        .await
        .context("Attribution USAGE sur public au rôle runtime impossible")?;

    MIGRATOR
        .run(&pool)
        .await
        .context("Échec d'exécution des migrations locales versionnées")?;

    // The runtime role needs read-only access to the SQLx ledger for /ready.
    sqlx::query("GRANT SELECT ON TABLE _sqlx_migrations TO pos_app")
        .execute(&pool)
        .await
        .context("Attribution lecture du registre de migrations au rôle runtime impossible")?;

    let runtime_attributes = sqlx::query_as::<_, (bool, bool, bool, bool, bool)>(
        "SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolbypassrls
         FROM pg_roles WHERE rolname = $1",
    )
    .bind(runtime_login)
    .fetch_optional(&pool)
    .await
    .context("Vérification du rôle de connexion runtime impossible")?
    .context("Le rôle de connexion runtime PostgreSQL n'existe pas")?;
    let (can_login, is_superuser, can_create_db, can_create_role, bypass_rls) = runtime_attributes;
    if !can_login || is_superuser || can_create_db || can_create_role || bypass_rls {
        anyhow::bail!(
            "Runtime PostgreSQL login must be LOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE and NOBYPASSRLS"
        );
    }

    let grant_runtime_sql = format!("GRANT pos_app TO {runtime_login};");
    sqlx::raw_sql(sqlx::AssertSqlSafe(grant_runtime_sql))
        .execute(&pool)
        .await
        .context("Attribution du rôle applicatif pos_app au login runtime impossible")?;

    let count = MIGRATOR.iter().count();
    pool.close().await;
    Ok(count)
}

fn migration_status(expected_versions: &[i64], applied_versions: &[i64]) -> MigrationStatus {
    let expected_set: BTreeSet<i64> = expected_versions.iter().copied().collect();
    let applied_set: BTreeSet<i64> = applied_versions.iter().copied().collect();
    let pending_versions = expected_set
        .difference(&applied_set)
        .copied()
        .collect::<Vec<_>>();
    let unknown_versions = applied_set
        .difference(&expected_set)
        .copied()
        .collect::<Vec<_>>();

    MigrationStatus {
        schema_ready: pending_versions.is_empty() && unknown_versions.is_empty(),
        applied_count: expected_set.intersection(&applied_set).count(),
        expected_count: expected_set.len(),
        pending_versions,
        unknown_versions,
    }
}

pub async fn inspect_migrations(pool: &PgPool) -> MigrationStatus {
    let expected_versions: Vec<i64> = MIGRATOR.iter().map(|m| m.version).collect();
    let applied_rows = sqlx::query_scalar::<_, i64>(
        "SELECT version FROM _sqlx_migrations WHERE success = TRUE ORDER BY version ASC",
    )
    .fetch_all(pool)
    .await;

    match applied_rows {
        Ok(rows) => migration_status(&expected_versions, &rows),
        Err(_) => MigrationStatus {
            schema_ready: false,
            applied_count: 0,
            expected_count: expected_versions.len(),
            pending_versions: expected_versions,
            unknown_versions: Vec::new(),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migration_readiness_rejects_unknown_remote_versions() {
        let status = migration_status(&[10, 20, 30], &[10, 20, 99]);
        assert!(!status.schema_ready);
        assert_eq!(status.applied_count, 2);
        assert_eq!(status.pending_versions, vec![30]);
        assert_eq!(status.unknown_versions, vec![99]);
    }

    #[test]
    fn migration_readiness_accepts_only_an_exact_version_set() {
        let status = migration_status(&[10, 20], &[20, 10, 20]);
        assert!(status.schema_ready);
        assert_eq!(status.applied_count, 2);
        assert!(status.pending_versions.is_empty());
        assert!(status.unknown_versions.is_empty());
    }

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
    fn postgres_urls_must_target_the_same_database() {
        let migration = "postgres://migrator:secret@db.example.test:5432/pos?sslmode=require";
        let runtime = "postgres://runtime:secret@DB.EXAMPLE.TEST:5432/pos?sslmode=require";
        assert!(validate_migration_and_runtime_separation(migration, runtime).is_ok());
        assert!(validate_migration_and_runtime_separation(
            migration,
            "postgres://runtime:secret@db.example.test:5432/another_db"
        )
        .is_err());
    }

    #[test]
    fn postgres_url_username_is_extracted_and_validated() {
        assert_eq!(
            postgres_url_username("postgres://pos_runtime:secret@127.0.0.1:5432/pos").unwrap(),
            "pos_runtime"
        );
        assert!(postgres_url_username("postgres://bad-role:secret@127.0.0.1/pos").is_err());
        assert!(postgres_url_username("postgres://127.0.0.1/pos").is_err());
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

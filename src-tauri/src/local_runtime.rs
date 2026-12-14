use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};

use crate::installation_identity::load_or_create_identity;
use anyhow::{Context, Result};
use axum::{extract::State, http::StatusCode, routing::get, Json, Router};
use postgresql_embedded::{PostgreSQL, SettingsBuilder, VersionReq};
use serde::Serialize;
use sqlx::{postgres::PgConnectOptions, postgres::PgPoolOptions, PgPool};
use tokio::{
    net::TcpListener,
    sync::{watch, RwLock},
};
use uuid::Uuid;

const POSTGRES_VERSION: &str = "=18";
const POSTGRES_PORT: u16 = 5433;
const LOCAL_API_PORT: u16 = 8765;
const DATABASE_NAME: &str = "pos_local";
const DATABASE_ADMIN: &str = "pos_admin";
const DATABASE_APP: &str = "pos_app";

#[derive(Clone, Serialize)]
pub struct LocalRuntimeStatus {
    pub state: String,
    pub message: String,
    pub postgresql_version: Option<String>,
    pub api_url: String,
}

#[derive(Clone)]
pub struct LocalRuntimeControl {
    status: Arc<RwLock<LocalRuntimeStatus>>,
    shutdown: watch::Sender<bool>,
    database_pool: Arc<RwLock<Option<PgPool>>>,
}

impl LocalRuntimeControl {
    pub fn new() -> Self {
        let (shutdown, _) = watch::channel(false);
        Self {
            status: Arc::new(RwLock::new(LocalRuntimeStatus {
                state: "starting".to_string(),
                message: "Préparation du moteur PostgreSQL local…".to_string(),
                postgresql_version: None,
                api_url: format!("http://127.0.0.1:{LOCAL_API_PORT}"),
            })),
            shutdown,
            database_pool: Arc::new(RwLock::new(None)),
        }
    }

    pub async fn status(&self) -> LocalRuntimeStatus {
        self.status.read().await.clone()
    }

    pub async fn set_database_pool(&self, pool: Option<PgPool>) {
        *self.database_pool.write().await = pool;
    }

    pub async fn database_pool(&self) -> Result<PgPool> {
        self.database_pool
            .read()
            .await
            .clone()
            .context("PostgreSQL local n'est pas prêt")
    }

    pub fn request_shutdown(&self) {
        self.shutdown.send_replace(true);
    }

    pub async fn set_error(&self, message: String) {
        let mut current = self.status.write().await;
        current.state = "error".to_string();
        current.message = message;
        current.postgresql_version = None;
    }

    async fn update(&self, state: &str, message: &str, postgresql_version: Option<String>) {
        let mut current = self.status.write().await;
        current.state = state.to_string();
        current.message = message.to_string();
        current.postgresql_version = postgresql_version;
    }

    fn shutdown_receiver(&self) -> watch::Receiver<bool> {
        self.shutdown.subscribe()
    }
}

#[derive(Clone)]
struct ApiState {
    pool: PgPool,
    postgresql_version: String,
}

#[derive(Serialize)]
struct HealthResponse {
    status: &'static str,
    database: &'static str,
    engine: &'static str,
    postgresql_version: String,
}

fn health_status(database_ready: bool) -> (StatusCode, &'static str, &'static str) {
    if database_ready {
        (StatusCode::OK, "ok", "ready")
    } else {
        (StatusCode::SERVICE_UNAVAILABLE, "degraded", "unavailable")
    }
}

async fn health(State(state): State<ApiState>) -> (StatusCode, Json<HealthResponse>) {
    let database_ready = sqlx::query_scalar::<_, i32>("SELECT 1")
        .fetch_one(&state.pool)
        .await
        .is_ok();

    let (http_status, status, database) = health_status(database_ready);

    (
        http_status,
        Json(HealthResponse {
            status,
            database,
            engine: "PostgreSQL",
            postgresql_version: state.postgresql_version,
        }),
    )
}

fn validate_secret(secret: &str, file_name: &str) -> Result<String> {
    let secret = secret.trim();
    if secret.len() != 64 || !secret.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        anyhow::bail!(
            "Le secret local {} est invalide. Une réparation contrôlée est nécessaire.",
            file_name
        );
    }
    Ok(secret.to_string())
}

fn load_or_create_secret(secret_dir: &Path, file_name: &str) -> Result<String> {
    fs::create_dir_all(secret_dir).with_context(|| {
        format!(
            "Création du répertoire secret impossible : {}",
            secret_dir.display()
        )
    })?;
    let secret_path = secret_dir.join(file_name);

    if secret_path.exists() {
        let secret = fs::read_to_string(&secret_path)
            .with_context(|| format!("Lecture du secret {} impossible", file_name))?;
        return validate_secret(&secret, file_name);
    }

    let secret = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let temporary_path = secret_dir.join(format!(".{file_name}-{}.tmp", Uuid::new_v4()));

    let write_result = (|| -> Result<()> {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary_path)
            .with_context(|| format!("Création du fichier temporaire {} impossible", file_name))?;
        file.write_all(secret.as_bytes())?;
        file.sync_all()?;
        Ok(())
    })();

    if let Err(error) = write_result {
        let _ = fs::remove_file(&temporary_path);
        return Err(error);
    }

    match fs::rename(&temporary_path, &secret_path) {
        Ok(()) => Ok(secret),
        Err(rename_error) if secret_path.exists() => {
            let _ = fs::remove_file(&temporary_path);
            let existing = fs::read_to_string(&secret_path).with_context(|| {
                format!("Lecture du secret concurrent {} impossible", file_name)
            })?;
            validate_secret(&existing, file_name).with_context(|| {
                format!("Une initialisation concurrente a créé un secret invalide : {rename_error}")
            })
        }
        Err(error) => {
            let _ = fs::remove_file(&temporary_path);
            Err(error).with_context(|| format!("Finalisation du secret {} impossible", file_name))
        }
    }
}

fn connection_options(username: &str, password: &str, database: &str) -> PgConnectOptions {
    PgConnectOptions::new()
        .host("127.0.0.1")
        .port(POSTGRES_PORT)
        .username(username)
        .password(password)
        .database(database)
}

async fn provision_application_role(admin_pool: &PgPool, application_password: &str) -> Result<()> {
    // The password is generated as hexadecimal UUID data, so it cannot inject SQL.
    let exists =
        sqlx::query_scalar::<_, bool>("SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1)")
            .bind(DATABASE_APP)
            .fetch_one(admin_pool)
            .await?;

    let password = application_password.replace('\'', "''");
    if exists {
        let statement = format!(
            "ALTER ROLE {DATABASE_APP} WITH LOGIN PASSWORD '{password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS"
        );
        sqlx::raw_sql(sqlx::AssertSqlSafe(&*statement))
            .execute(admin_pool)
            .await?;
    } else {
        let statement = format!(
            "CREATE ROLE {DATABASE_APP} LOGIN PASSWORD '{password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS"
        );
        sqlx::raw_sql(sqlx::AssertSqlSafe(&*statement))
            .execute(admin_pool)
            .await?;
    }

    // The application role is deliberately non-privileged. Business migrations
    // must grant table/sequence permissions explicitly; the health API only needs
    // a database connection and does not require CREATE or blanket table grants.
    let grants = [
        format!("REVOKE ALL PRIVILEGES ON DATABASE {DATABASE_NAME} FROM {DATABASE_APP}"),
        format!("GRANT CONNECT ON DATABASE {DATABASE_NAME} TO {DATABASE_APP}"),
        format!("REVOKE ALL ON SCHEMA public FROM {DATABASE_APP}"),
        format!("GRANT USAGE ON SCHEMA public TO {DATABASE_APP}"),
        // Do not revoke table grants here: this runs on every startup, while
        // SQLx migrations run only once. Table-level least-privilege grants are
        // owned by versioned migrations and must survive subsequent restarts.
    ];
    for statement in grants {
        sqlx::raw_sql(sqlx::AssertSqlSafe(&*statement))
            .execute(admin_pool)
            .await?;
    }

    Ok(())
}

pub async fn run_local_runtime(data_root: PathBuf, control: LocalRuntimeControl) -> Result<()> {
    let mut shutdown_rx = control.shutdown_receiver();
    if *shutdown_rx.borrow() {
        return Ok(());
    }

    std::fs::create_dir_all(&data_root).with_context(|| {
        format!(
            "Création du répertoire POS local impossible : {}",
            data_root.display()
        )
    })?;

    // Persist one identity per installation. This ID is not an authority grant and
    // does not enable LAN access; cluster enrollment is a separate authenticated step.
    let _installation_identity = load_or_create_identity(&data_root)?;

    control
        .update(
            "installing",
            "Installation et initialisation de PostgreSQL 18…",
            None,
        )
        .await;

    let secrets_dir = data_root.join("secrets");
    let admin_password = load_or_create_secret(&secrets_dir, "postgresql-admin-password")?;
    let app_password = load_or_create_secret(&secrets_dir, "postgresql-app-password")?;
    let install_dir = data_root.join("postgresql-runtime");
    let database_dir = data_root.join("postgresql-data");

    let settings = SettingsBuilder::new()
        .version(VersionReq::parse(POSTGRES_VERSION)?)
        .installation_dir(install_dir)
        .data_dir(database_dir)
        .host("127.0.0.1")
        .port(POSTGRES_PORT)
        .username(DATABASE_ADMIN)
        .password(admin_password.clone())
        .temporary(false)
        .timeout(Some(Duration::from_secs(180)))
        .config("listen_addresses", "127.0.0.1")
        .config("max_connections", "100")
        .config("password_encryption", "scram-sha-256")
        .build();

    let mut postgres = PostgreSQL::new(settings);
    postgres
        .setup()
        .await
        .context("Installation PostgreSQL impossible")?;

    if *shutdown_rx.borrow() {
        return Ok(());
    }

    control
        .update("starting", "Démarrage du serveur PostgreSQL local…", None)
        .await;
    postgres
        .start()
        .await
        .context("Démarrage PostgreSQL impossible")?;

    let runtime_result: Result<()> = async {
        if *shutdown_rx.borrow() {
            return Ok(());
        }

        if !postgres.database_exists(DATABASE_NAME).await? {
            postgres.create_database(DATABASE_NAME).await?;
        }

        let admin_pool = PgPoolOptions::new()
            .max_connections(2)
            .connect_with(connection_options(DATABASE_ADMIN, &admin_password, DATABASE_NAME))
            .await
            .context("Connexion d'administration PostgreSQL impossible")?;

        // Create/update the restricted API role before migrations so migration
        // grants are not accidentally revoked during role provisioning.
        provision_application_role(&admin_pool, &app_password).await?;

        // Run versioned business migrations with the database owner. Migrations
        // are tracked by SQLx and are safe to re-check on every application startup.
        sqlx::migrate!("./migrations")
            .run(&admin_pool)
            .await
            .context("Application des migrations PostgreSQL locales impossible")?;
        admin_pool.close().await;

        let pool = PgPoolOptions::new()
            .max_connections(20)
            .connect_with(connection_options(DATABASE_APP, &app_password, DATABASE_NAME))
            .await
            .context("Connexion applicative PostgreSQL impossible")?;

        let postgresql_version = sqlx::query_scalar::<_, String>("SHOW server_version")
            .fetch_one(&pool)
            .await
            .context("Lecture de la version PostgreSQL impossible")?;

        control
            .update(
                "engine_ready",
                "PostgreSQL local et son schéma versionné sont prêts. Les opérations métier restent à activer.",
                Some(postgresql_version.clone()),
            )
            .await;

        control.set_database_pool(Some(pool.clone())).await;

        let api_state = ApiState {
            pool: pool.clone(),
            postgresql_version,
        };
        // The local API is currently consumed only through trusted Tauri IPC.
        // Do not publish permissive browser CORS headers on a loopback service.
        let router = Router::new()
            .route("/health", get(health))
            .with_state(api_state);

        let listener = TcpListener::bind(("127.0.0.1", LOCAL_API_PORT))
            .await
            .with_context(|| format!("Le port API local {LOCAL_API_PORT} est déjà utilisé"))?;

        let serve_result = axum::serve(listener, router)
            .with_graceful_shutdown(async move {
                let _ = shutdown_rx.changed().await;
            })
            .await
            .context("Arrêt inattendu de l'API locale");

        control.set_database_pool(None).await;
        pool.close().await;
        serve_result
    }
    .await;

    let stop_result = postgres.stop().await.context("Arrêt PostgreSQL impossible");
    runtime_result?;
    stop_result?;
    control
        .update(
            "stopped",
            "PostgreSQL local est arrêté.",
            Some("18".to_string()),
        )
        .await;

    Ok(())
}

#[cfg(test)]
mod secret_tests {
    use super::*;

    #[test]
    fn health_status_distinguishes_ready_from_degraded() {
        assert_eq!(health_status(true), (StatusCode::OK, "ok", "ready"));
        assert_eq!(
            health_status(false),
            (StatusCode::SERVICE_UNAVAILABLE, "degraded", "unavailable")
        );
    }

    #[test]
    fn accepts_only_64_character_hex_secrets() {
        assert!(validate_secret(&"a".repeat(64), "test.secret").is_ok());
        assert!(validate_secret(&"g".repeat(64), "test.secret").is_err());
        assert!(validate_secret(&"a".repeat(63), "test.secret").is_err());
        assert!(validate_secret(&format!("{}'", "a".repeat(63)), "test.secret").is_err());
    }

    #[test]
    fn secret_is_stable_and_invalid_existing_secret_fails_closed() {
        let root = std::env::temp_dir().join(format!("pos-secret-{}", Uuid::new_v4()));
        let first = load_or_create_secret(&root, "postgres-app.secret").expect("secret creation");
        let second = load_or_create_secret(&root, "postgres-app.secret").expect("secret reload");
        assert_eq!(first, second);
        assert_eq!(first.len(), 64);

        fs::write(root.join("broken.secret"), "not-a-valid-secret").expect("write invalid fixture");
        assert!(load_or_create_secret(&root, "broken.secret").is_err());
        let _ = fs::remove_dir_all(root);
    }
}

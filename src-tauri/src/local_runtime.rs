use std::{path::PathBuf, sync::Arc, time::Duration};

use anyhow::{Context, Result};
use axum::{extract::State, routing::get, Json, Router};
use postgresql_embedded::{PostgreSQL, SettingsBuilder, VersionReq};
use serde::Serialize;
use sqlx::{postgres::PgConnectOptions, postgres::PgPoolOptions, PgPool};
use tokio::{net::TcpListener, sync::{watch, RwLock}};
use tower_http::cors::{Any, CorsLayer};
use uuid::Uuid;

const POSTGRES_VERSION: &str = "=18.1.0";
const POSTGRES_PORT: u16 = 5433;
const LOCAL_API_PORT: u16 = 8765;
const DATABASE_NAME: &str = "pos_local";
const DATABASE_USER: &str = "pos_local";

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
        }
    }

    pub async fn status(&self) -> LocalRuntimeStatus {
        self.status.read().await.clone()
    }

    pub fn request_shutdown(&self) {
        let _ = self.shutdown.send(true);
    }

    pub async fn set_error(&self, message: String) {
        let mut current = self.status.write().await;
        current.state = "error".to_string();
        current.message = message;
        current.postgresql_version = None;
    }

    async fn update(
        &self,
        state: &str,
        message: &str,
        postgresql_version: Option<String>,
    ) {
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

async fn health(State(state): State<ApiState>) -> Json<HealthResponse> {
    let database_ready = sqlx::query_scalar::<_, i32>("SELECT 1")
        .fetch_one(&state.pool)
        .await
        .is_ok();

    Json(HealthResponse {
        status: if database_ready { "ok" } else { "degraded" },
        database: if database_ready { "ready" } else { "unavailable" },
        engine: "PostgreSQL",
        postgresql_version: state.postgresql_version,
    })
}

fn load_or_create_database_password(secret_dir: &PathBuf) -> Result<String> {
    std::fs::create_dir_all(secret_dir)
        .with_context(|| format!("Création du répertoire secret impossible : {}", secret_dir.display()))?;
    let password_path = secret_dir.join("postgresql-password");

    if password_path.exists() {
        let password = std::fs::read_to_string(&password_path)
            .context("Lecture du secret PostgreSQL local impossible")?;
        let password = password.trim().to_string();
        if password.len() >= 32 {
            return Ok(password);
        }
        anyhow::bail!("Le secret PostgreSQL local est invalide. Une réparation contrôlée est nécessaire.");
    }

    let password = Uuid::new_v4().simple().to_string() + &Uuid::new_v4().simple().to_string();
    std::fs::write(&password_path, &password)
        .context("Écriture du secret PostgreSQL local impossible")?;
    Ok(password)
}

pub async fn run_local_runtime(
    data_root: PathBuf,
    control: LocalRuntimeControl,
) -> Result<()> {
    let mut shutdown_rx = control.shutdown_receiver();

    std::fs::create_dir_all(&data_root)
        .with_context(|| format!("Création du répertoire POS local impossible : {}", data_root.display()))?;

    control
        .update("installing", "Téléchargement et initialisation de PostgreSQL 18.1…", None)
        .await;

    let password = load_or_create_database_password(&data_root.join("secrets"))?;
    let install_dir = data_root.join("postgresql-runtime");
    let database_dir = data_root.join("postgresql-data");

    let settings = SettingsBuilder::new()
        .version(VersionReq::parse(POSTGRES_VERSION)?)
        .installation_dir(install_dir)
        .data_dir(database_dir)
        .host("127.0.0.1")
        .port(POSTGRES_PORT)
        .username(DATABASE_USER)
        .password(password.clone())
        .temporary(false)
        .timeout(Some(Duration::from_secs(180)))
        .config("listen_addresses", "127.0.0.1")
        .config("max_connections", "100")
        .config("password_encryption", "scram-sha-256")
        .build();

    let mut postgres = PostgreSQL::new(settings);
    postgres.setup().await.context("Installation PostgreSQL impossible")?;

    if *shutdown_rx.borrow() {
        return Ok(());
    }

    control
        .update("starting", "Démarrage du serveur PostgreSQL local…", None)
        .await;
    postgres.start().await.context("Démarrage PostgreSQL impossible")?;

    if !postgres.database_exists(DATABASE_NAME).await? {
        postgres.create_database(DATABASE_NAME).await?;
    }

    let connect_options = PgConnectOptions::new()
        .host("127.0.0.1")
        .port(POSTGRES_PORT)
        .username(DATABASE_USER)
        .password(&password)
        .database(DATABASE_NAME);

    let pool = PgPoolOptions::new()
        .max_connections(20)
        .connect_with(connect_options)
        .await
        .context("Connexion au PostgreSQL local impossible")?;

    let postgresql_version = sqlx::query_scalar::<_, String>("SHOW server_version")
        .fetch_one(&pool)
        .await
        .context("Lecture de la version PostgreSQL impossible")?;

    control
        .update("ready", "PostgreSQL local est prêt. API locale active en boucle locale.", Some(postgresql_version.clone()))
        .await;

    let api_state = ApiState {
        pool: pool.clone(),
        postgresql_version,
    };
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods([axum::http::Method::GET])
        .allow_headers(Any);
    let router = Router::new()
        .route("/health", get(health))
        .with_state(api_state)
        .layer(cors);

    let listener = TcpListener::bind(("127.0.0.1", LOCAL_API_PORT))
        .await
        .with_context(|| format!("Le port API local {LOCAL_API_PORT} est déjà utilisé"))?;

    axum::serve(listener, router)
        .with_graceful_shutdown(async move {
            let _ = shutdown_rx.changed().await;
        })
        .await
        .context("Arrêt inattendu de l'API locale")?;

    pool.close().await;
    postgres.stop().await.context("Arrêt PostgreSQL impossible")?;
    control
        .update("stopped", "PostgreSQL local est arrêté.", Some("18.1".to_string()))
        .await;

    Ok(())
}

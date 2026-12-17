use std::{collections::BTreeSet, str::FromStr};

use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Algorithm, Argon2, Params, Version,
};
use axum::{
    extract::{Path, Query, Request, State},
    http::{HeaderMap, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    Extension, Json,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use pos_core::{
    rules::role_permissions,
    types::{Permission, StaffRole},
};
use rand::{rngs::OsRng, RngCore};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use uuid::Uuid;

use crate::AppState;

const SESSION_SECONDS: i64 = 12 * 60 * 60;
const RESET_SECONDS: i64 = 15 * 60;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct MembershipScope {
    pub membership_id: Uuid,
    pub organization_id: Uuid,
    pub organization_name: String,
    pub store_id: Option<Uuid>,
    pub store_name: Option<String>,
    pub role: StaffRole,
    pub permissions: Vec<Permission>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct AuthenticatedActor {
    pub user_id: Uuid,
    pub username: String,
    pub display_name: String,
    pub status: String,
    pub must_change_password: bool,
    pub cloud_provider: Option<String>,
    pub cloud_subject: Option<String>,
    pub memberships: Vec<MembershipScope>,
}

impl AuthenticatedActor {
    pub fn is_active(&self) -> bool {
        self.status == "active"
    }

    pub fn is_org_owner(&self, organization_id: Uuid) -> bool {
        self.is_active()
            && !self.must_change_password
            && self
                .memberships
                .iter()
                .any(|m| m.organization_id == organization_id && m.role == StaffRole::Owner)
    }

    pub fn has_permission(
        &self,
        organization_id: Uuid,
        store_id: Option<Uuid>,
        permission: Permission,
    ) -> bool {
        if !self.is_active() || self.must_change_password {
            return false;
        }
        self.memberships.iter().any(|membership| {
            if membership.organization_id != organization_id {
                return false;
            }
            let scope_matches = match store_id {
                None => membership.store_id.is_none(),
                Some(target_store) => {
                    membership.store_id.is_none() || membership.store_id == Some(target_store)
                }
            };
            scope_matches && membership.permissions.contains(&permission)
        })
    }

    pub fn has_any_org_permission(&self, permission: Permission) -> bool {
        if !self.is_active() || self.must_change_password {
            return false;
        }
        self.memberships
            .iter()
            .any(|membership| membership.permissions.contains(&permission))
    }

    pub fn can_access_store(&self, organization_id: Uuid, store_id: Uuid) -> bool {
        if !self.is_active() || self.must_change_password {
            return false;
        }
        self.memberships.iter().any(|membership| {
            membership.organization_id == organization_id
                && (membership.store_id.is_none() || membership.store_id == Some(store_id))
        })
    }

    pub fn store_permissions(&self, organization_id: Uuid, store_id: Uuid) -> Vec<Permission> {
        if !self.is_active() || self.must_change_password {
            return Vec::new();
        }
        let mut collected = Vec::new();
        for membership in &self.memberships {
            if membership.organization_id == organization_id
                && (membership.store_id.is_none() || membership.store_id == Some(store_id))
            {
                for permission in &membership.permissions {
                    if !collected.contains(permission) {
                        collected.push(*permission);
                    }
                }
            }
        }
        collected
    }
}

pub fn can_assign_role(actor_is_owner: bool, target_role: StaffRole) -> bool {
    match target_role {
        StaffRole::Owner => actor_is_owner,
        StaffRole::Admin | StaffRole::Manager | StaffRole::Cashier | StaffRole::Courier => true,
    }
}

pub fn role_requires_store(role: StaffRole) -> bool {
    matches!(
        role,
        StaffRole::Manager | StaffRole::Cashier | StaffRole::Courier
    )
}

fn parse_role(raw: &str) -> Option<StaffRole> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "owner" => Some(StaffRole::Owner),
        "admin" => Some(StaffRole::Admin),
        "manager" => Some(StaffRole::Manager),
        "cashier" => Some(StaffRole::Cashier),
        "courier" => Some(StaffRole::Courier),
        _ => None,
    }
}

fn normalize_username(raw: &str) -> Option<String> {
    let normalized = raw.trim().to_ascii_lowercase();
    if !(3..=80).contains(&normalized.len()) {
        return None;
    }
    let valid = normalized
        .bytes()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'_' | b'-'));
    if valid {
        Some(normalized)
    } else {
        None
    }
}

fn digest(value: &str) -> Vec<u8> {
    Sha256::digest(value.as_bytes()).to_vec()
}

fn random_token() -> String {
    let mut bytes = [0_u8; 32];
    OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

pub fn valid_password(password: &str) -> bool {
    (12..=1024).contains(&password.len())
        && password.bytes().any(|b| b.is_ascii_lowercase())
        && password.bytes().any(|b| b.is_ascii_uppercase())
        && password.bytes().any(|b| b.is_ascii_digit())
}

pub fn hash_password(password: &str) -> anyhow::Result<String> {
    if !valid_password(password) {
        anyhow::bail!(
            "Le mot de passe doit contenir au moins 12 caractères, une minuscule, une majuscule et un chiffre"
        );
    }
    let salt = SaltString::generate(&mut OsRng);
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, Params::default());
    let hash = argon2
        .hash_password(password.as_bytes(), &salt)
        .map_err(|error| anyhow::anyhow!("Impossible de hacher le mot de passe : {error}"))?;
    Ok(hash.to_string())
}

pub fn verify_password(hash: &str, password: &str) -> bool {
    if !hash.starts_with("$argon2id$") {
        return false;
    }
    let Ok(parsed) = PasswordHash::new(hash) else {
        return false;
    };
    Argon2::default()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok()
}

pub fn extract_session_token(headers: &HeaderMap) -> Option<&str> {
    if let Some(token) = headers
        .get("x-pos-session-token")
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        return Some(token);
    }
    headers
        .get("authorization")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

fn api_error(status: StatusCode, code: &'static str, message: &'static str) -> Response {
    (
        status,
        Json(serde_json::json!({
            "code": code,
            "error": code,
            "message": message,
        })),
    )
        .into_response()
}

pub(crate) async fn load_actor_by_token(
    pool: &PgPool,
    token: &str,
) -> Result<AuthenticatedActor, Response> {
    let row = sqlx::query_as::<
        _,
        (
            Uuid,
            Uuid,
            String,
            String,
            String,
            bool,
            Option<String>,
            Option<String>,
        ),
    >(
        "SELECT s.id, u.id, u.username, u.display_name, u.status, u.must_change_password,
                u.cloud_provider, u.cloud_subject
         FROM pos_local_sessions s
         JOIN pos_local_users u ON u.id = s.user_id
         WHERE s.token_hash = $1
           AND s.revoked_at IS NULL
           AND s.expires_at > now()",
    )
    .bind(digest(token))
    .fetch_optional(pool)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "auth_database_unavailable",
            "Base d'authentification locale indisponible.",
        )
    })?;

    let Some((
        session_id,
        user_id,
        username,
        display_name,
        status,
        must_change_password,
        cloud_provider,
        cloud_subject,
    )) = row
    else {
        return Err(api_error(
            StatusCode::UNAUTHORIZED,
            "invalid_or_expired_session",
            "Session locale absente, expirée ou révoquée.",
        ));
    };

    if status != "active" {
        return Err(api_error(
            StatusCode::UNAUTHORIZED,
            "account_suspended_or_disabled",
            "Ce compte local est suspendu ou désactivé.",
        ));
    }

    let _ = sqlx::query(
        "UPDATE pos_local_sessions
         SET last_seen_at = now()
         WHERE id = $1 AND last_seen_at < now() - interval '60 seconds'",
    )
    .bind(session_id)
    .execute(pool)
    .await;

    let memberships = load_user_memberships(pool, user_id).await?;

    Ok(AuthenticatedActor {
        user_id,
        username,
        display_name,
        status,
        must_change_password,
        cloud_provider,
        cloud_subject,
        memberships,
    })
}

async fn load_user_memberships(
    pool: &PgPool,
    user_id: Uuid,
) -> Result<Vec<MembershipScope>, Response> {
    let rows = sqlx::query_as::<_, (Uuid, Uuid, String, Option<Uuid>, Option<String>, String)>(
        "SELECT m.id, m.organization_id, o.name, m.store_id, st.name, m.role
         FROM pos_local_memberships m
         JOIN pos_local_organizations o ON o.id = m.organization_id
         LEFT JOIN pos_local_stores st
           ON st.id = m.store_id AND st.organization_id = m.organization_id
         WHERE m.user_id = $1
           AND m.is_active = TRUE
           AND (m.store_id IS NULL OR st.is_active = TRUE)
         ORDER BY o.name ASC, m.role ASC",
    )
    .bind(user_id)
    .fetch_all(pool)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "auth_database_unavailable",
            "Impossible de charger les autorisations locales.",
        )
    })?;

    let mut memberships = Vec::with_capacity(rows.len());
    for (membership_id, organization_id, organization_name, store_id, store_name, role_raw) in rows
    {
        if let Some(role) = parse_role(&role_raw) {
            memberships.push(MembershipScope {
                membership_id,
                organization_id,
                organization_name,
                store_id,
                store_name,
                role,
                permissions: role_permissions(role).to_vec(),
            });
        }
    }
    Ok(memberships)
}

async fn record_audit(
    executor: impl sqlx::Executor<'_, Database = sqlx::Postgres>,
    organization_id: Option<Uuid>,
    actor_user_id: Option<Uuid>,
    subject_user_id: Option<Uuid>,
    action: &str,
    details: serde_json::Value,
) {
    let _ = sqlx::query(
        "INSERT INTO pos_local_audit_events (organization_id, actor_user_id, subject_user_id, action, details)
         VALUES ($1, $2, $3, $4, $5)",
    )
    .bind(organization_id)
    .bind(actor_user_id)
    .bind(subject_user_id)
    .bind(action)
    .bind(details)
    .execute(executor)
    .await;
}

pub async fn session_gate(State(state): State<AppState>, mut req: Request, next: Next) -> Response {
    let Some(token) = extract_session_token(req.headers()) else {
        return api_error(
            StatusCode::UNAUTHORIZED,
            "session_required",
            "Authentification locale requise.",
        );
    };
    let actor = match load_actor_by_token(&state.pool, token).await {
        Ok(actor) => actor,
        Err(response) => return response,
    };
    req.extensions_mut().insert(actor);
    next.run(req).await
}

pub async fn require_password_updated(req: Request, next: Next) -> Response {
    let Some(actor) = req.extensions().get::<AuthenticatedActor>() else {
        return api_error(
            StatusCode::UNAUTHORIZED,
            "session_required",
            "Authentification locale requise.",
        );
    };
    if actor.must_change_password {
        return api_error(
            StatusCode::FORBIDDEN,
            "password_change_required",
            "Changement du mot de passe initial requis avant d'accéder aux opérations.",
        );
    }
    next.run(req).await
}

#[derive(Serialize)]
pub struct BootstrapStatusReply {
    pub initialized: bool,
}

pub async fn bootstrap_status(
    State(state): State<AppState>,
) -> Result<Json<BootstrapStatusReply>, Response> {
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM pos_local_users")
        .fetch_one(&state.pool)
        .await
        .map_err(|_| {
            api_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "auth_database_unavailable",
                "Base d'authentification locale indisponible.",
            )
        })?;
    Ok(Json(BootstrapStatusReply {
        initialized: count > 0,
    }))
}

#[derive(Deserialize)]
pub struct BootstrapInput {
    pub organization_name: String,
    pub store_name: String,
    pub username: String,
    pub display_name: String,
    pub password: String,
}

#[derive(Serialize)]
pub struct LoginReply {
    pub user_id: Uuid,
    pub username: String,
    pub display_name: String,
    pub token: String,
    pub expires_in_seconds: i64,
    pub must_change_password: bool,
    pub memberships: Vec<MembershipScope>,
}

pub async fn bootstrap_owner(
    State(state): State<AppState>,
    Json(input): Json<BootstrapInput>,
) -> Response {
    let org_name = input.organization_name.trim();
    let store_name = input.store_name.trim();
    let display_name = input.display_name.trim();
    let Some(username) = normalize_username(&input.username) else {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_username",
            "Identifiant invalide (3 à 80 caractères alphanumériques, ., _ ou -).",
        );
    };
    if !(2..=120).contains(&org_name.len())
        || !(2..=120).contains(&store_name.len())
        || !(1..=120).contains(&display_name.len())
    {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_bootstrap_fields",
            "Nom d'organisation, magasin et nom complet requis (2 à 120 caractères).",
        );
    }
    let password_hash = match hash_password(&input.password) {
        Ok(hash) => hash,
        Err(_) => {
            return api_error(
                StatusCode::BAD_REQUEST,
                "weak_password",
                "Mot de passe trop faible (12 caractères min., minuscule, majuscule et chiffre).",
            );
        }
    };

    let mut tx = match state.pool.begin().await {
        Ok(tx) => tx,
        Err(_) => {
            return api_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "auth_database_unavailable",
                "Base locale indisponible.",
            );
        }
    };

    if sqlx::query("LOCK TABLE pos_local_users IN SHARE ROW EXCLUSIVE MODE")
        .execute(&mut *tx)
        .await
        .is_err()
    {
        return api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "auth_database_unavailable",
            "Impossible de verrouiller l'initialisation locale.",
        );
    }

    let existing: i64 = match sqlx::query_scalar("SELECT count(*) FROM pos_local_users")
        .fetch_one(&mut *tx)
        .await
    {
        Ok(count) => count,
        Err(_) => {
            return api_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "auth_database_unavailable",
                "Base locale indisponible.",
            );
        }
    };

    if existing > 0 {
        return api_error(
            StatusCode::CONFLICT,
            "already_initialized",
            "Un compte propriétaire local existe déjà. Connectez-vous pour gérer les utilisateurs.",
        );
    }

    let org_id = Uuid::new_v4();
    let store_id = Uuid::new_v4();
    let user_id = Uuid::new_v4();
    let membership_id = Uuid::new_v4();
    let session_id = Uuid::new_v4();
    let token = random_token();

    if sqlx::query("INSERT INTO pos_local_organizations (id, name) VALUES ($1, $2)")
        .bind(org_id)
        .bind(org_name)
        .execute(&mut *tx)
        .await
        .is_err()
    {
        return api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "organization_create_failed",
            "Création de l'organisation locale impossible.",
        );
    }

    if sqlx::query(
        "INSERT INTO pos_tenants (id, name, currency) VALUES ($1, $2, 'DZD') ON CONFLICT (id) DO NOTHING",
    )
    .bind(org_id)
    .bind(org_name)
    .execute(&mut *tx)
    .await
    .is_err()
    {
        return api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "tenant_create_failed",
            "Initialisation du tenant local impossible.",
        );
    }

    if sqlx::query("INSERT INTO pos_local_stores (id, organization_id, name) VALUES ($1, $2, $3)")
        .bind(store_id)
        .bind(org_id)
        .bind(store_name)
        .execute(&mut *tx)
        .await
        .is_err()
    {
        return api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "store_create_failed",
            "Création du magasin local impossible.",
        );
    }

    if sqlx::query(
        "INSERT INTO pos_local_warehouses (id, organization_id, store_id, name, is_default, is_active)
         VALUES ($1, $2, $3, 'Entrepôt principal', TRUE, TRUE)",
    )
    .bind(Uuid::new_v4())
    .bind(org_id)
    .bind(store_id)
    .execute(&mut *tx)
    .await
    .is_err()
        || sqlx::query(
            "INSERT INTO pos_local_registers (id, organization_id, store_id, name, is_default, is_active)
             VALUES ($1, $2, $3, 'Caisse 1', TRUE, TRUE)",
        )
        .bind(Uuid::new_v4())
        .bind(org_id)
        .bind(store_id)
        .execute(&mut *tx)
        .await
        .is_err()
    {
        return api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "store_defaults_failed",
            "Initialisation de l'entrepôt ou de la caisse par défaut impossible.",
        );
    }

    if sqlx::query(
        "INSERT INTO pos_local_users (id, username, display_name, password_hash, status, must_change_password)
         VALUES ($1, $2, $3, $4, 'active', FALSE)",
    )
    .bind(user_id)
    .bind(&username)
    .bind(display_name)
    .bind(password_hash)
    .execute(&mut *tx)
    .await
    .is_err()
    {
        return api_error(
            StatusCode::CONFLICT,
            "user_create_failed",
            "Création du propriétaire local impossible.",
        );
    }

    if sqlx::query(
        "INSERT INTO pos_local_memberships (id, user_id, organization_id, store_id, role, is_active)
         VALUES ($1, $2, $3, NULL, 'owner', TRUE)",
    )
    .bind(membership_id)
    .bind(user_id)
    .bind(org_id)
    .execute(&mut *tx)
    .await
    .is_err()
    {
        return api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "membership_create_failed",
            "Attribution du rôle propriétaire impossible.",
        );
    }

    if sqlx::query(
        "INSERT INTO pos_local_sessions (id, user_id, token_hash, expires_at)
         VALUES ($1, $2, $3, now() + interval '12 hours')",
    )
    .bind(session_id)
    .bind(user_id)
    .bind(digest(&token))
    .execute(&mut *tx)
    .await
    .is_err()
    {
        return api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "session_create_failed",
            "Création de la session initiale impossible.",
        );
    }

    record_audit(
        &mut *tx,
        Some(org_id),
        Some(user_id),
        Some(user_id),
        "bootstrap_owner",
        serde_json::json!({
            "username": username,
            "store_id": store_id,
            "store_name": store_name,
        }),
    )
    .await;

    if tx.commit().await.is_err() {
        return api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "auth_database_unavailable",
            "Validation de l'initialisation impossible.",
        );
    }

    let memberships = vec![MembershipScope {
        membership_id,
        organization_id: org_id,
        organization_name: org_name.to_string(),
        store_id: None,
        store_name: None,
        role: StaffRole::Owner,
        permissions: role_permissions(StaffRole::Owner).to_vec(),
    }];

    (
        StatusCode::CREATED,
        Json(LoginReply {
            user_id,
            username,
            display_name: display_name.to_string(),
            token,
            expires_in_seconds: SESSION_SECONDS,
            must_change_password: false,
            memberships,
        }),
    )
        .into_response()
}

#[derive(Deserialize)]
pub struct LoginInput {
    pub username: String,
    pub password: String,
}

pub async fn login(State(state): State<AppState>, Json(input): Json<LoginInput>) -> Response {
    let Some(username) = normalize_username(&input.username) else {
        return api_error(
            StatusCode::UNAUTHORIZED,
            "invalid_credentials",
            "Identifiant ou mot de passe invalide.",
        );
    };

    let row = sqlx::query_as::<_, (Uuid, String, String, String, String, bool)>(
        "SELECT id, username, display_name, password_hash, status, must_change_password
         FROM pos_local_users
         WHERE username = $1",
    )
    .bind(&username)
    .fetch_optional(&state.pool)
    .await;

    let user = match row {
        Ok(Some(user)) => user,
        Ok(None) => {
            record_audit(
                &state.pool,
                None,
                None,
                None,
                "login_failed",
                serde_json::json!({ "username": username, "reason": "unknown_user" }),
            )
            .await;
            return api_error(
                StatusCode::UNAUTHORIZED,
                "invalid_credentials",
                "Identifiant ou mot de passe invalide.",
            );
        }
        Err(_) => {
            return api_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "auth_database_unavailable",
                "Base d'authentification locale indisponible.",
            );
        }
    };

    let (user_id, db_username, display_name, password_hash, status, must_change_password) = user;
    if status != "active" {
        record_audit(
            &state.pool,
            None,
            None,
            Some(user_id),
            "login_blocked_inactive",
            serde_json::json!({ "status": status }),
        )
        .await;
        return api_error(
            StatusCode::UNAUTHORIZED,
            "account_suspended_or_disabled",
            "Compte suspendu ou désactivé.",
        );
    }

    if !verify_password(&password_hash, &input.password) {
        record_audit(
            &state.pool,
            None,
            None,
            Some(user_id),
            "login_failed",
            serde_json::json!({ "username": db_username, "reason": "bad_password" }),
        )
        .await;
        return api_error(
            StatusCode::UNAUTHORIZED,
            "invalid_credentials",
            "Identifiant ou mot de passe invalide.",
        );
    }

    let token = random_token();
    if sqlx::query(
        "INSERT INTO pos_local_sessions (id, user_id, token_hash, expires_at)
         VALUES ($1, $2, $3, now() + interval '12 hours')",
    )
    .bind(Uuid::new_v4())
    .bind(user_id)
    .bind(digest(&token))
    .execute(&state.pool)
    .await
    .is_err()
    {
        return api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "session_create_failed",
            "Impossible de créer la session locale.",
        );
    }

    let memberships = match load_user_memberships(&state.pool, user_id).await {
        Ok(memberships) => memberships,
        Err(response) => return response,
    };

    let first_org = memberships.first().map(|m| m.organization_id);
    record_audit(
        &state.pool,
        first_org,
        Some(user_id),
        Some(user_id),
        "login_succeeded",
        serde_json::json!({ "username": db_username }),
    )
    .await;

    (
        StatusCode::OK,
        Json(LoginReply {
            user_id,
            username: db_username,
            display_name,
            token,
            expires_in_seconds: SESSION_SECONDS,
            must_change_password,
            memberships,
        }),
    )
        .into_response()
}

pub async fn me(Extension(actor): Extension<AuthenticatedActor>) -> Json<AuthenticatedActor> {
    Json(actor)
}

pub async fn logout(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    headers: HeaderMap,
) -> Response {
    let Some(token) = extract_session_token(&headers) else {
        return api_error(
            StatusCode::UNAUTHORIZED,
            "session_required",
            "Session absente.",
        );
    };
    let result = sqlx::query(
        "UPDATE pos_local_sessions
         SET revoked_at = now()
         WHERE token_hash = $1 AND user_id = $2 AND revoked_at IS NULL",
    )
    .bind(digest(token))
    .bind(actor.user_id)
    .execute(&state.pool)
    .await;

    if result.is_err() {
        return api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "auth_database_unavailable",
            "Déconnexion impossible.",
        );
    }

    let first_org = actor.memberships.first().map(|m| m.organization_id);
    record_audit(
        &state.pool,
        first_org,
        Some(actor.user_id),
        Some(actor.user_id),
        "logout",
        serde_json::json!({}),
    )
    .await;

    (
        StatusCode::OK,
        Json(serde_json::json!({ "status": "logged_out" })),
    )
        .into_response()
}

#[derive(Deserialize)]
pub struct PasswordChangeInput {
    pub current_password: String,
    pub new_password: String,
}

pub async fn change_password(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Json(input): Json<PasswordChangeInput>,
) -> Response {
    if input.current_password == input.new_password {
        return api_error(
            StatusCode::BAD_REQUEST,
            "password_unchanged",
            "Le nouveau mot de passe doit être différent de l'actuel.",
        );
    }

    let current_hash = match sqlx::query_scalar::<_, String>(
        "SELECT password_hash FROM pos_local_users WHERE id = $1",
    )
    .bind(actor.user_id)
    .fetch_one(&state.pool)
    .await
    {
        Ok(hash) => hash,
        Err(_) => {
            return api_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "auth_database_unavailable",
                "Base locale indisponible.",
            );
        }
    };

    if !verify_password(&current_hash, &input.current_password) {
        return api_error(
            StatusCode::UNAUTHORIZED,
            "invalid_credentials",
            "Mot de passe actuel incorrect.",
        );
    }

    let new_hash = match hash_password(&input.new_password) {
        Ok(hash) => hash,
        Err(_) => {
            return api_error(
                StatusCode::BAD_REQUEST,
                "weak_password",
                "Mot de passe trop faible (12 caractères min., minuscule, majuscule et chiffre).",
            );
        }
    };

    let mut tx = match state.pool.begin().await {
        Ok(tx) => tx,
        Err(_) => {
            return api_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "auth_database_unavailable",
                "Base locale indisponible.",
            );
        }
    };

    if sqlx::query(
        "UPDATE pos_local_users
         SET password_hash = $2, must_change_password = FALSE, updated_at = now()
         WHERE id = $1",
    )
    .bind(actor.user_id)
    .bind(new_hash)
    .execute(&mut *tx)
    .await
    .is_err()
    {
        return api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "password_update_failed",
            "Impossible de mettre à jour le mot de passe.",
        );
    }

    if sqlx::query(
        "UPDATE pos_local_sessions
         SET revoked_at = now()
         WHERE user_id = $1 AND revoked_at IS NULL",
    )
    .bind(actor.user_id)
    .execute(&mut *tx)
    .await
    .is_err()
    {
        return api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "session_revocation_failed",
            "Impossible de révoquer les anciennes sessions.",
        );
    }

    let new_token = random_token();
    if sqlx::query(
        "INSERT INTO pos_local_sessions (id, user_id, token_hash, expires_at)
         VALUES ($1, $2, $3, now() + interval '12 hours')",
    )
    .bind(Uuid::new_v4())
    .bind(actor.user_id)
    .bind(digest(&new_token))
    .execute(&mut *tx)
    .await
    .is_err()
    {
        return api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "session_create_failed",
            "Impossible de créer la nouvelle session.",
        );
    }

    let first_org = actor.memberships.first().map(|m| m.organization_id);
    record_audit(
        &mut *tx,
        first_org,
        Some(actor.user_id),
        Some(actor.user_id),
        "password_changed",
        serde_json::json!({ "sessions_revoked": true }),
    )
    .await;

    if tx.commit().await.is_err() {
        return api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "password_update_failed",
            "Validation de la mise à jour impossible.",
        );
    }

    (
        StatusCode::OK,
        Json(serde_json::json!({
            "status": "password_changed",
            "sessions_revoked": true,
            "token": new_token,
            "expires_in_seconds": SESSION_SECONDS,
        })),
    )
        .into_response()
}

#[derive(Deserialize)]
pub struct ResetConsumeInput {
    pub token: String,
    pub new_password: String,
}

pub async fn consume_reset(
    State(state): State<AppState>,
    Json(input): Json<ResetConsumeInput>,
) -> Response {
    let token_trimmed = input.token.trim();
    if token_trimmed.is_empty() {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_or_expired_reset",
            "Jeton de réinitialisation invalide ou expiré.",
        );
    }
    let new_hash = match hash_password(&input.new_password) {
        Ok(hash) => hash,
        Err(_) => {
            return api_error(
                StatusCode::BAD_REQUEST,
                "weak_password",
                "Mot de passe trop faible (12 caractères min., minuscule, majuscule et chiffre).",
            );
        }
    };

    let mut tx = match state.pool.begin().await {
        Ok(tx) => tx,
        Err(_) => {
            return api_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "auth_database_unavailable",
                "Base locale indisponible.",
            );
        }
    };

    let row = sqlx::query_as::<_, (Uuid, Uuid, String)>(
        "SELECT r.id, r.user_id, u.status
         FROM pos_local_password_resets r
         JOIN pos_local_users u ON u.id = r.user_id
         WHERE r.token_hash = $1
           AND r.consumed_at IS NULL
           AND r.expires_at > now()
         FOR UPDATE OF r",
    )
    .bind(digest(token_trimmed))
    .fetch_optional(&mut *tx)
    .await;

    let Some((reset_id, user_id, status)) = (match row {
        Ok(found) => found,
        Err(_) => {
            return api_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "auth_database_unavailable",
                "Base locale indisponible.",
            );
        }
    }) else {
        return api_error(
            StatusCode::UNAUTHORIZED,
            "invalid_or_expired_reset",
            "Jeton de réinitialisation invalide ou expiré.",
        );
    };

    if status != "active" {
        return api_error(
            StatusCode::UNAUTHORIZED,
            "account_suspended_or_disabled",
            "Ce compte est suspendu ou désactivé.",
        );
    }

    if sqlx::query("UPDATE pos_local_password_resets SET consumed_at = now() WHERE id = $1")
        .bind(reset_id)
        .execute(&mut *tx)
        .await
        .is_err()
        || sqlx::query(
            "UPDATE pos_local_users
             SET password_hash = $2, must_change_password = FALSE, updated_at = now()
             WHERE id = $1",
        )
        .bind(user_id)
        .bind(new_hash)
        .execute(&mut *tx)
        .await
        .is_err()
        || sqlx::query(
            "UPDATE pos_local_sessions
             SET revoked_at = now()
             WHERE user_id = $1 AND revoked_at IS NULL",
        )
        .bind(user_id)
        .execute(&mut *tx)
        .await
        .is_err()
    {
        return api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "password_reset_failed",
            "Réinitialisation du mot de passe impossible.",
        );
    }

    record_audit(
        &mut *tx,
        None,
        Some(user_id),
        Some(user_id),
        "password_reset_consumed",
        serde_json::json!({ "reset_id": reset_id }),
    )
    .await;

    if tx.commit().await.is_err() {
        return api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "password_reset_failed",
            "Validation de la réinitialisation impossible.",
        );
    }

    (
        StatusCode::OK,
        Json(serde_json::json!({
            "status": "password_reset",
            "sessions_revoked": true,
        })),
    )
        .into_response()
}

#[derive(Deserialize)]
pub struct CloudLinkInput {
    pub provider: String,
    pub subject: String,
    pub verification_proof: String,
}

pub async fn link_cloud_identity(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Json(input): Json<CloudLinkInput>,
) -> Response {
    let provider = input.provider.trim().to_ascii_lowercase();
    let subject = input.subject.trim();
    let proof = input.verification_proof.trim();
    if !matches!(provider.as_str(), "google" | "supabase_email") {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_cloud_provider",
            "Fournisseur cloud non pris en charge (google ou supabase_email).",
        );
    }
    if subject.is_empty() || subject.len() > 255 || proof.len() < 16 {
        return api_error(
            StatusCode::BAD_REQUEST,
            "cloud_verification_required",
            "Une preuve d'authentification cloud vérifiée est requise pour lier ce compte.",
        );
    }

    let result = sqlx::query(
        "UPDATE pos_local_users
         SET cloud_provider = $2,
             cloud_subject = $3,
             cloud_linked_at = now(),
             updated_at = now()
         WHERE id = $1",
    )
    .bind(actor.user_id)
    .bind(&provider)
    .bind(subject)
    .execute(&state.pool)
    .await;

    if let Err(error) = result {
        let is_conflict = matches!(
            error,
            sqlx::Error::Database(ref db_err) if db_err.code().as_deref() == Some("23505")
        );
        if is_conflict {
            return api_error(
                StatusCode::CONFLICT,
                "cloud_identity_already_linked",
                "Cette identité cloud est déjà rattachée à un autre compte local.",
            );
        }
        return api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "cloud_link_failed",
            "Impossible de rattacher l'identité cloud.",
        );
    }

    let first_org = actor.memberships.first().map(|m| m.organization_id);
    record_audit(
        &state.pool,
        first_org,
        Some(actor.user_id),
        Some(actor.user_id),
        "cloud_linked",
        serde_json::json!({ "provider": provider, "subject": subject }),
    )
    .await;

    (
        StatusCode::OK,
        Json(serde_json::json!({
            "status": "cloud_linked",
            "cloud_provider": provider,
            "cloud_subject": subject,
        })),
    )
        .into_response()
}

pub async fn unlink_cloud_identity(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
) -> Response {
    if sqlx::query(
        "UPDATE pos_local_users
         SET cloud_provider = NULL,
             cloud_subject = NULL,
             cloud_linked_at = NULL,
             updated_at = now()
         WHERE id = $1",
    )
    .bind(actor.user_id)
    .execute(&state.pool)
    .await
    .is_err()
    {
        return api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "cloud_unlink_failed",
            "Impossible de délier l'identité cloud.",
        );
    }

    let first_org = actor.memberships.first().map(|m| m.organization_id);
    record_audit(
        &state.pool,
        first_org,
        Some(actor.user_id),
        Some(actor.user_id),
        "cloud_unlinked",
        serde_json::json!({}),
    )
    .await;

    (
        StatusCode::OK,
        Json(serde_json::json!({
            "status": "cloud_unlinked",
            "local_account_preserved": true,
        })),
    )
        .into_response()
}

#[derive(Serialize)]
pub struct LocalStoreSummary {
    pub id: Uuid,
    pub organization_id: Uuid,
    pub name: String,
    pub is_active: bool,
}

#[derive(Serialize)]
pub struct LocalOrganizationSummary {
    pub id: Uuid,
    pub name: String,
    pub stores: Vec<LocalStoreSummary>,
}

pub async fn list_organizations(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
) -> Result<Json<Vec<LocalOrganizationSummary>>, Response> {
    let org_ids: Vec<Uuid> = actor
        .memberships
        .iter()
        .map(|m| m.organization_id)
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();

    if org_ids.is_empty() {
        return Ok(Json(Vec::new()));
    }

    let org_rows = sqlx::query_as::<_, (Uuid, String)>(
        "SELECT id, name FROM pos_local_organizations WHERE id = ANY($1) ORDER BY name ASC",
    )
    .bind(&org_ids)
    .fetch_all(&state.pool)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "auth_database_unavailable",
            "Impossible de charger les organisations locales.",
        )
    })?;

    let store_rows = sqlx::query_as::<_, (Uuid, Uuid, String, bool)>(
        "SELECT id, organization_id, name, is_active
         FROM pos_local_stores
         WHERE organization_id = ANY($1)
         ORDER BY name ASC",
    )
    .bind(&org_ids)
    .fetch_all(&state.pool)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "auth_database_unavailable",
            "Impossible de charger les magasins locaux.",
        )
    })?;

    let result = org_rows
        .into_iter()
        .map(|(org_id, name)| {
            let stores = store_rows
                .iter()
                .filter(|(store_id, s_org_id, _, _)| {
                    *s_org_id == org_id && actor.can_access_store(org_id, *store_id)
                })
                .map(
                    |(store_id, s_org_id, store_name, is_active)| LocalStoreSummary {
                        id: *store_id,
                        organization_id: *s_org_id,
                        name: store_name.clone(),
                        is_active: *is_active,
                    },
                )
                .collect();
            LocalOrganizationSummary {
                id: org_id,
                name,
                stores,
            }
        })
        .collect();

    Ok(Json(result))
}

#[derive(Deserialize)]
pub struct CreateStoreInput {
    pub organization_id: Uuid,
    pub name: String,
}

pub async fn create_store(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Json(input): Json<CreateStoreInput>,
) -> Response {
    if !actor.has_permission(input.organization_id, None, Permission::StoreManage) {
        return api_error(
            StatusCode::FORBIDDEN,
            "store_manage_required",
            "Permission store.manage requise pour créer un magasin.",
        );
    }
    let name = input.name.trim();
    if !(2..=120).contains(&name.len()) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_store_name",
            "Le nom du magasin doit contenir entre 2 et 120 caractères.",
        );
    }

    let store_id = Uuid::new_v4();
    let installation_id = state.installation.snapshot().installation_id;
    let license_status = state
        .license
        .lock()
        .await
        .status(&installation_id, crate::context::unix_seconds_now() as i64);
    let max_stores = license_status.max_stores.unwrap_or(1);
    let max_registers = license_status.max_registers.unwrap_or(1);

    let mut tx = match state.pool.begin().await {
        Ok(tx) => tx,
        Err(_) => {
            return api_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "auth_database_unavailable",
                "Base locale indisponible.",
            );
        }
    };
    if sqlx::query("SELECT id FROM pos_local_organizations WHERE id=$1 FOR UPDATE")
        .bind(input.organization_id)
        .fetch_optional(&mut *tx)
        .await
        .ok()
        .flatten()
        .is_none()
    {
        return api_error(
            StatusCode::NOT_FOUND,
            "organization_not_found",
            "Organisation locale introuvable.",
        );
    }
    let store_count = match sqlx::query_scalar::<_, i64>(
        "SELECT count(*) FROM pos_local_stores WHERE organization_id=$1 AND is_active=TRUE",
    )
    .bind(input.organization_id)
    .fetch_one(&mut *tx)
    .await
    {
        Ok(count) => count,
        Err(_) => {
            return api_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "auth_database_unavailable",
                "Comptage des boutiques impossible.",
            )
        }
    };
    if store_count >= i64::from(max_stores) {
        return api_error(
            StatusCode::CONFLICT,
            "store_quota_exceeded",
            "La licence a atteint son nombre maximal de boutiques.",
        );
    }
    let register_count = match sqlx::query_scalar::<_, i64>(
        "SELECT count(*) FROM pos_local_registers WHERE organization_id=$1 AND is_active=TRUE",
    )
    .bind(input.organization_id)
    .fetch_one(&mut *tx)
    .await
    {
        Ok(count) => count,
        Err(_) => {
            return api_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "auth_database_unavailable",
                "Comptage des caisses impossible.",
            )
        }
    };
    if register_count >= i64::from(max_registers) {
        return api_error(
            StatusCode::CONFLICT,
            "register_quota_exceeded",
            "La licence ne permet pas d'ajouter la caisse par défaut de cette boutique.",
        );
    }
    if sqlx::query(
        "INSERT INTO pos_local_stores (id, organization_id, name) VALUES ($1, $2, $3)",
    )
    .bind(store_id)
    .bind(input.organization_id)
    .bind(name)
    .execute(&mut *tx)
    .await
    .is_err()
        || sqlx::query(
            "INSERT INTO pos_local_warehouses (id, organization_id, store_id, name, is_default, is_active)
             VALUES ($1, $2, $3, 'Entrepôt principal', TRUE, TRUE)",
        )
        .bind(Uuid::new_v4())
        .bind(input.organization_id)
        .bind(store_id)
        .execute(&mut *tx)
        .await
        .is_err()
        || sqlx::query(
            "INSERT INTO pos_local_registers (id, organization_id, store_id, name, is_default, is_active)
             VALUES ($1, $2, $3, 'Caisse 1', TRUE, TRUE)",
        )
        .bind(Uuid::new_v4())
        .bind(input.organization_id)
        .bind(store_id)
        .execute(&mut *tx)
        .await
        .is_err()
    {
        return api_error(
            StatusCode::BAD_REQUEST,
            "store_create_failed",
            "Impossible de créer le magasin.",
        );
    }

    record_audit(
        &mut *tx,
        Some(input.organization_id),
        Some(actor.user_id),
        None,
        "store_created",
        serde_json::json!({ "store_id": store_id, "name": name }),
    )
    .await;

    if tx.commit().await.is_err() {
        return api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "store_create_failed",
            "Validation de la création du magasin impossible.",
        );
    }

    (
        StatusCode::CREATED,
        Json(LocalStoreSummary {
            id: store_id,
            organization_id: input.organization_id,
            name: name.to_string(),
            is_active: true,
        }),
    )
        .into_response()
}

#[derive(Deserialize)]
pub struct OrgQuery {
    pub organization_id: Uuid,
}

#[derive(Serialize)]
pub struct UserMembershipSummary {
    pub membership_id: Uuid,
    pub store_id: Option<Uuid>,
    pub store_name: Option<String>,
    pub role: StaffRole,
    pub is_active: bool,
}

#[derive(Serialize)]
pub struct LocalUserSummary {
    pub id: Uuid,
    pub username: String,
    pub display_name: String,
    pub status: String,
    pub must_change_password: bool,
    pub cloud_provider: Option<String>,
    pub memberships: Vec<UserMembershipSummary>,
}

pub async fn list_users(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Query(query): Query<OrgQuery>,
) -> Result<Json<Vec<LocalUserSummary>>, Response> {
    if !actor.has_permission(query.organization_id, None, Permission::UsersManage) {
        return Err(api_error(
            StatusCode::FORBIDDEN,
            "users_manage_required",
            "Permission users.manage requise.",
        ));
    }

    let rows = sqlx::query_as::<
        _,
        (
            Uuid,
            String,
            String,
            String,
            bool,
            Option<String>,
            Uuid,
            Option<Uuid>,
            Option<String>,
            String,
            bool,
        ),
    >(
        "SELECT u.id, u.username, u.display_name, u.status, u.must_change_password,
                u.cloud_provider, m.id, m.store_id, st.name, m.role, m.is_active
         FROM pos_local_memberships m
         JOIN pos_local_users u ON u.id = m.user_id
         LEFT JOIN pos_local_stores st
           ON st.id = m.store_id AND st.organization_id = m.organization_id
         WHERE m.organization_id = $1
         ORDER BY u.display_name ASC, u.username ASC, m.role ASC",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "auth_database_unavailable",
            "Impossible de lister les utilisateurs locaux.",
        )
    })?;

    let mut users: Vec<LocalUserSummary> = Vec::new();
    for (
        user_id,
        username,
        display_name,
        status,
        must_change_password,
        cloud_provider,
        membership_id,
        store_id,
        store_name,
        role_raw,
        is_active,
    ) in rows
    {
        let Some(role) = parse_role(&role_raw) else {
            continue;
        };
        let membership = UserMembershipSummary {
            membership_id,
            store_id,
            store_name,
            role,
            is_active,
        };
        if let Some(existing) = users.iter_mut().find(|u| u.id == user_id) {
            existing.memberships.push(membership);
        } else {
            users.push(LocalUserSummary {
                id: user_id,
                username,
                display_name,
                status,
                must_change_password,
                cloud_provider,
                memberships: vec![membership],
            });
        }
    }

    Ok(Json(users))
}

#[derive(Deserialize)]
pub struct CreateUserInput {
    pub organization_id: Uuid,
    pub username: String,
    pub display_name: String,
    pub password: String,
    pub role: String,
    #[serde(default)]
    pub store_ids: Vec<Uuid>,
    pub store_id: Option<Uuid>,
    pub must_change_password: Option<bool>,
}

pub async fn create_user(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Json(input): Json<CreateUserInput>,
) -> Response {
    if !actor.has_permission(input.organization_id, None, Permission::UsersManage) {
        return api_error(
            StatusCode::FORBIDDEN,
            "users_manage_required",
            "Permission users.manage requise pour créer un compte.",
        );
    }

    let Some(role) = parse_role(&input.role) else {
        return api_error(StatusCode::BAD_REQUEST, "invalid_role", "Rôle inconnu.");
    };

    if !can_assign_role(actor.is_org_owner(input.organization_id), role) {
        return api_error(
            StatusCode::FORBIDDEN,
            "owner_role_required",
            "Seul un propriétaire peut créer ou attribuer le rôle Owner.",
        );
    }

    let Some(username) = normalize_username(&input.username) else {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_username",
            "Identifiant invalide (3 à 80 caractères alphanumériques, ., _ ou -).",
        );
    };
    let display_name = input.display_name.trim();
    if !(1..=120).contains(&display_name.len()) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_display_name",
            "Nom d'affichage requis (1 à 120 caractères).",
        );
    }

    let mut store_ids: Vec<Uuid> = input.store_ids;
    if let Some(single) = input.store_id {
        if !store_ids.contains(&single) {
            store_ids.push(single);
        }
    }
    store_ids.sort();
    store_ids.dedup();

    if role_requires_store(role) && store_ids.is_empty() {
        return api_error(
            StatusCode::BAD_REQUEST,
            "store_scope_required",
            "Un gérant, caissier ou livreur doit être affecté à au moins un magasin.",
        );
    }

    let password_hash = match hash_password(&input.password) {
        Ok(hash) => hash,
        Err(_) => {
            return api_error(
                StatusCode::BAD_REQUEST,
                "weak_password",
                "Mot de passe trop faible (12 caractères min., minuscule, majuscule et chiffre).",
            );
        }
    };

    let must_change_password = input.must_change_password.unwrap_or(true);
    let user_id = Uuid::new_v4();

    let mut tx = match state.pool.begin().await {
        Ok(tx) => tx,
        Err(_) => {
            return api_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "auth_database_unavailable",
                "Base locale indisponible.",
            );
        }
    };

    if sqlx::query(
        "INSERT INTO pos_local_users (id, username, display_name, password_hash, status, must_change_password)
         VALUES ($1, $2, $3, $4, 'active', $5)",
    )
    .bind(user_id)
    .bind(&username)
    .bind(display_name)
    .bind(password_hash)
    .bind(must_change_password)
    .execute(&mut *tx)
    .await
    .is_err()
    {
        return api_error(
            StatusCode::CONFLICT,
            "username_already_exists",
            "Cet identifiant existe déjà.",
        );
    }

    if store_ids.is_empty() {
        if sqlx::query(
            "INSERT INTO pos_local_memberships (id, user_id, organization_id, store_id, role, is_active)
             VALUES ($1, $2, $3, NULL, $4, TRUE)",
        )
        .bind(Uuid::new_v4())
        .bind(user_id)
        .bind(input.organization_id)
        .bind(role.as_str())
        .execute(&mut *tx)
        .await
        .is_err()
        {
            return api_error(
                StatusCode::BAD_REQUEST,
                "invalid_membership_or_organization",
                "Attribution du rôle dans l'organisation impossible.",
            );
        }
    } else {
        for store_id in &store_ids {
            if sqlx::query(
                "INSERT INTO pos_local_memberships (id, user_id, organization_id, store_id, role, is_active)
                 VALUES ($1, $2, $3, $4, $5, TRUE)",
            )
            .bind(Uuid::new_v4())
            .bind(user_id)
            .bind(input.organization_id)
            .bind(*store_id)
            .bind(role.as_str())
            .execute(&mut *tx)
            .await
            .is_err()
            {
                return api_error(
                    StatusCode::BAD_REQUEST,
                    "invalid_membership_or_store",
                    "Magasin invalide ou n'appartenant pas à cette organisation.",
                );
            }
        }
    }

    record_audit(
        &mut *tx,
        Some(input.organization_id),
        Some(actor.user_id),
        Some(user_id),
        "user_created",
        serde_json::json!({
            "username": username,
            "role": role.as_str(),
            "store_ids": store_ids,
            "must_change_password": must_change_password,
        }),
    )
    .await;

    if tx.commit().await.is_err() {
        return api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "auth_database_unavailable",
            "Création du compte impossible.",
        );
    }

    (
        StatusCode::CREATED,
        Json(serde_json::json!({
            "user_id": user_id,
            "username": username,
            "status": "active",
            "must_change_password": must_change_password,
        })),
    )
        .into_response()
}

#[derive(Deserialize)]
pub struct MembershipChangeInput {
    pub user_id: Uuid,
    pub organization_id: Uuid,
    pub store_id: Option<Uuid>,
    pub role: String,
    pub is_active: Option<bool>,
}

pub async fn upsert_membership(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Json(input): Json<MembershipChangeInput>,
) -> Response {
    if !actor.has_permission(input.organization_id, None, Permission::UsersManage) {
        return api_error(
            StatusCode::FORBIDDEN,
            "users_manage_required",
            "Permission users.manage requise.",
        );
    }
    let Some(role) = parse_role(&input.role) else {
        return api_error(StatusCode::BAD_REQUEST, "invalid_role", "Rôle inconnu.");
    };
    if role_requires_store(role) && input.store_id.is_none() {
        return api_error(
            StatusCode::BAD_REQUEST,
            "store_scope_required",
            "Ce rôle doit être associé à un magasin précis.",
        );
    }
    let actor_is_owner = actor.is_org_owner(input.organization_id);
    if !can_assign_role(actor_is_owner, role) {
        return api_error(
            StatusCode::FORBIDDEN,
            "owner_role_required",
            "Seul un propriétaire peut attribuer le rôle Owner.",
        );
    }

    let target_is_owner = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(
            SELECT 1 FROM pos_local_memberships
            WHERE user_id = $1 AND organization_id = $2 AND role = 'owner' AND is_active = TRUE
        )",
    )
    .bind(input.user_id)
    .bind(input.organization_id)
    .fetch_one(&state.pool)
    .await;

    match target_is_owner {
        Ok(true) if !actor_is_owner => {
            return api_error(
                StatusCode::FORBIDDEN,
                "owner_role_required",
                "Seul un propriétaire peut modifier les droits d'un Owner.",
            );
        }
        Err(_) => {
            return api_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "auth_database_unavailable",
                "Base locale indisponible.",
            );
        }
        _ => {}
    }

    let is_active = input.is_active.unwrap_or(true);
    let query_result = match input.store_id {
        None => {
            sqlx::query(
                "INSERT INTO pos_local_memberships (id, user_id, organization_id, store_id, role, is_active)
                 VALUES ($1, $2, $3, NULL, $4, $5)
                 ON CONFLICT (user_id, organization_id) WHERE store_id IS NULL
                 DO UPDATE SET role = EXCLUDED.role, is_active = EXCLUDED.is_active, updated_at = now()",
            )
            .bind(Uuid::new_v4())
            .bind(input.user_id)
            .bind(input.organization_id)
            .bind(role.as_str())
            .bind(is_active)
            .execute(&state.pool)
            .await
        }
        Some(store_id) => {
            sqlx::query(
                "INSERT INTO pos_local_memberships (id, user_id, organization_id, store_id, role, is_active)
                 VALUES ($1, $2, $3, $4, $5, $6)
                 ON CONFLICT (user_id, organization_id, store_id) WHERE store_id IS NOT NULL
                 DO UPDATE SET role = EXCLUDED.role, is_active = EXCLUDED.is_active, updated_at = now()",
            )
            .bind(Uuid::new_v4())
            .bind(input.user_id)
            .bind(input.organization_id)
            .bind(store_id)
            .bind(role.as_str())
            .bind(is_active)
            .execute(&state.pool)
            .await
        }
    };

    if query_result.is_err() {
        return api_error(
            StatusCode::BAD_REQUEST,
            "membership_invalid",
            "Utilisateur, organisation ou magasin invalide.",
        );
    }

    record_audit(
        &state.pool,
        Some(input.organization_id),
        Some(actor.user_id),
        Some(input.user_id),
        "membership_saved",
        serde_json::json!({
            "store_id": input.store_id,
            "role": role.as_str(),
            "is_active": is_active,
        }),
    )
    .await;

    (
        StatusCode::OK,
        Json(serde_json::json!({ "status": "membership_saved" })),
    )
        .into_response()
}

#[derive(Deserialize)]
pub struct UserStatusInput {
    pub organization_id: Uuid,
    pub user_id: Uuid,
    pub status: Option<String>,
    pub suspended: Option<bool>,
}

async fn verify_target_user_in_org(
    pool: &PgPool,
    organization_id: Uuid,
    target_user_id: Uuid,
    actor_is_owner: bool,
) -> Result<(), Response> {
    let target_roles = sqlx::query_scalar::<_, String>(
        "SELECT role FROM pos_local_memberships
         WHERE user_id = $1 AND organization_id = $2",
    )
    .bind(target_user_id)
    .bind(organization_id)
    .fetch_all(pool)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "auth_database_unavailable",
            "Base locale indisponible.",
        )
    })?;

    if target_roles.is_empty() {
        return Err(api_error(
            StatusCode::NOT_FOUND,
            "user_not_found",
            "Utilisateur introuvable dans cette organisation.",
        ));
    }

    if target_roles.iter().any(|role| role == "owner") && !actor_is_owner {
        return Err(api_error(
            StatusCode::FORBIDDEN,
            "owner_role_required",
            "Seul un propriétaire peut administrer un compte Owner.",
        ));
    }

    Ok(())
}

pub async fn set_user_status(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Json(input): Json<UserStatusInput>,
) -> Response {
    if !actor.has_permission(input.organization_id, None, Permission::UsersManage) {
        return api_error(
            StatusCode::FORBIDDEN,
            "users_manage_required",
            "Permission users.manage requise.",
        );
    }

    let next_status = match (input.status.as_deref(), input.suspended) {
        (Some(raw), _) => match raw.trim().to_ascii_lowercase().as_str() {
            "active" => "active",
            "suspended" => "suspended",
            "disabled" => "disabled",
            _ => {
                return api_error(
                    StatusCode::BAD_REQUEST,
                    "invalid_status",
                    "Statut invalide (active, suspended ou disabled).",
                );
            }
        },
        (None, Some(true)) => "suspended",
        (None, Some(false)) => "active",
        (None, None) => {
            return api_error(
                StatusCode::BAD_REQUEST,
                "invalid_status",
                "Statut cible requis.",
            );
        }
    };

    let actor_is_owner = actor.is_org_owner(input.organization_id);
    if let Err(response) = verify_target_user_in_org(
        &state.pool,
        input.organization_id,
        input.user_id,
        actor_is_owner,
    )
    .await
    {
        return response;
    }

    if next_status != "active" && input.user_id == actor.user_id {
        return api_error(
            StatusCode::BAD_REQUEST,
            "cannot_suspend_self",
            "Un administrateur ne peut pas suspendre sa propre session active.",
        );
    }

    let mut tx = match state.pool.begin().await {
        Ok(tx) => tx,
        Err(_) => {
            return api_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "auth_database_unavailable",
                "Base locale indisponible.",
            );
        }
    };

    if next_status != "active" {
        let target_is_active_owner = sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(
                SELECT 1 FROM pos_local_memberships
                WHERE user_id = $1 AND organization_id = $2 AND role = 'owner' AND is_active = TRUE
            )",
        )
        .bind(input.user_id)
        .bind(input.organization_id)
        .fetch_one(&mut *tx)
        .await
        .unwrap_or(false);

        if target_is_active_owner {
            let other_active_owners = sqlx::query_scalar::<_, i64>(
                "SELECT count(DISTINCT m.user_id)
                 FROM pos_local_memberships m
                 JOIN pos_local_users u ON u.id = m.user_id
                 WHERE m.organization_id = $1
                   AND m.user_id <> $2
                   AND m.role = 'owner'
                   AND m.is_active = TRUE
                   AND u.status = 'active'",
            )
            .bind(input.organization_id)
            .bind(input.user_id)
            .fetch_one(&mut *tx)
            .await
            .unwrap_or(0);

            if other_active_owners == 0 {
                return api_error(
                    StatusCode::CONFLICT,
                    "cannot_suspend_last_owner",
                    "Impossible de suspendre ou désactiver le dernier propriétaire actif.",
                );
            }
        }
    }

    if sqlx::query(
        "UPDATE pos_local_users
         SET status = $2,
             suspended_at = CASE WHEN $2 = 'suspended' THEN now() ELSE NULL END,
             disabled_at = CASE WHEN $2 = 'disabled' THEN now() ELSE NULL END,
             updated_at = now()
         WHERE id = $1",
    )
    .bind(input.user_id)
    .bind(next_status)
    .execute(&mut *tx)
    .await
    .is_err()
    {
        return api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "user_update_failed",
            "Impossible de modifier le statut de l'utilisateur.",
        );
    }

    let revoke_sessions = next_status != "active";
    if revoke_sessions
        && sqlx::query(
            "UPDATE pos_local_sessions
             SET revoked_at = now()
             WHERE user_id = $1 AND revoked_at IS NULL",
        )
        .bind(input.user_id)
        .execute(&mut *tx)
        .await
        .is_err()
    {
        return api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "session_revocation_failed",
            "Impossible de révoquer les sessions de l'utilisateur.",
        );
    }

    let action = if revoke_sessions {
        "user_suspended_or_disabled"
    } else {
        "user_reactivated"
    };
    record_audit(
        &mut *tx,
        Some(input.organization_id),
        Some(actor.user_id),
        Some(input.user_id),
        action,
        serde_json::json!({ "status": next_status, "all_sessions_revoked": revoke_sessions }),
    )
    .await;

    if tx.commit().await.is_err() {
        return api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "user_update_failed",
            "Validation de la mise à jour impossible.",
        );
    }

    (
        StatusCode::OK,
        Json(serde_json::json!({
            "status": next_status,
            "all_sessions_revoked": revoke_sessions,
        })),
    )
        .into_response()
}

#[derive(Deserialize)]
pub struct RevokeSessionsInput {
    pub organization_id: Uuid,
    pub user_id: Uuid,
}

pub async fn revoke_user_sessions(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Json(input): Json<RevokeSessionsInput>,
) -> Response {
    if !actor.has_permission(input.organization_id, None, Permission::UsersManage) {
        return api_error(
            StatusCode::FORBIDDEN,
            "users_manage_required",
            "Permission users.manage requise.",
        );
    }
    if let Err(response) = verify_target_user_in_org(
        &state.pool,
        input.organization_id,
        input.user_id,
        actor.is_org_owner(input.organization_id),
    )
    .await
    {
        return response;
    }

    let result = sqlx::query(
        "UPDATE pos_local_sessions
         SET revoked_at = now()
         WHERE user_id = $1 AND revoked_at IS NULL",
    )
    .bind(input.user_id)
    .execute(&state.pool)
    .await;

    let Ok(updated) = result else {
        return api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "session_revocation_failed",
            "Impossible de révoquer les sessions.",
        );
    };

    record_audit(
        &state.pool,
        Some(input.organization_id),
        Some(actor.user_id),
        Some(input.user_id),
        "sessions_revoked",
        serde_json::json!({ "revoked_count": updated.rows_affected() }),
    )
    .await;

    (
        StatusCode::OK,
        Json(serde_json::json!({
            "status": "sessions_revoked",
            "revoked_count": updated.rows_affected(),
        })),
    )
        .into_response()
}

#[derive(Deserialize)]
pub struct ResetIssueInput {
    pub organization_id: Uuid,
    pub user_id: Uuid,
}

pub async fn issue_reset(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Json(input): Json<ResetIssueInput>,
) -> Response {
    if !actor.has_permission(input.organization_id, None, Permission::UsersManage) {
        return api_error(
            StatusCode::FORBIDDEN,
            "users_manage_required",
            "Permission users.manage requise.",
        );
    }

    if let Err(response) = verify_target_user_in_org(
        &state.pool,
        input.organization_id,
        input.user_id,
        actor.is_org_owner(input.organization_id),
    )
    .await
    {
        return response;
    }

    let secret = random_token();
    let mut tx = match state.pool.begin().await {
        Ok(tx) => tx,
        Err(_) => {
            return api_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "auth_database_unavailable",
                "Base locale indisponible.",
            );
        }
    };

    let _ = sqlx::query(
        "UPDATE pos_local_password_resets
         SET consumed_at = now()
         WHERE user_id = $1 AND consumed_at IS NULL",
    )
    .bind(input.user_id)
    .execute(&mut *tx)
    .await;

    if sqlx::query(
        "INSERT INTO pos_local_password_resets (id, user_id, issued_by_user_id, token_hash, expires_at)
         VALUES ($1, $2, $3, $4, now() + interval '15 minutes')",
    )
    .bind(Uuid::new_v4())
    .bind(input.user_id)
    .bind(actor.user_id)
    .bind(digest(&secret))
    .execute(&mut *tx)
    .await
    .is_err()
    {
        return api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "reset_issue_failed",
            "Impossible de générer le jeton de réinitialisation.",
        );
    }

    record_audit(
        &mut *tx,
        Some(input.organization_id),
        Some(actor.user_id),
        Some(input.user_id),
        "password_reset_issued",
        serde_json::json!({ "expires_in_seconds": RESET_SECONDS }),
    )
    .await;

    if tx.commit().await.is_err() {
        return api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "reset_issue_failed",
            "Impossible de valider la génération du jeton.",
        );
    }

    (
        StatusCode::OK,
        Json(serde_json::json!({
            "token": secret,
            "expires_in_seconds": RESET_SECONDS,
            "delivery": "local_admin_channel_only",
        })),
    )
        .into_response()
}

#[derive(Serialize)]
pub struct LocalAuditEntry {
    pub id: i64,
    pub organization_id: Option<Uuid>,
    pub actor_user_id: Option<Uuid>,
    pub subject_user_id: Option<Uuid>,
    pub action: String,
    pub details: serde_json::Value,
    pub occurred_at: String,
}

pub async fn list_auth_audit(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Query(query): Query<OrgQuery>,
) -> Result<Json<Vec<LocalAuditEntry>>, Response> {
    if !actor.has_permission(query.organization_id, None, Permission::UsersManage) {
        return Err(api_error(
            StatusCode::FORBIDDEN,
            "users_manage_required",
            "Permission users.manage requise.",
        ));
    }

    let rows = sqlx::query_as::<
        _,
        (
            i64,
            Option<Uuid>,
            Option<Uuid>,
            Option<Uuid>,
            String,
            serde_json::Value,
            String,
        ),
    >(
        "SELECT id, organization_id, actor_user_id, subject_user_id, action, details,
                to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')
         FROM pos_local_audit_events
         WHERE organization_id = $1
         ORDER BY id DESC
         LIMIT 100",
    )
    .bind(query.organization_id)
    .fetch_all(&state.pool)
    .await
    .map_err(|_| {
        api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "auth_database_unavailable",
            "Journal d'identité indisponible.",
        )
    })?;

    Ok(Json(
        rows.into_iter()
            .map(|row| LocalAuditEntry {
                id: row.0,
                organization_id: row.1,
                actor_user_id: row.2,
                subject_user_id: row.3,
                action: row.4,
                details: row.5,
                occurred_at: row.6,
            })
            .collect(),
    ))
}

#[derive(Serialize)]
pub struct StoreAccessReply {
    pub store_id: Uuid,
    pub organization_id: Uuid,
    pub store_name: String,
    pub user_id: Uuid,
    pub permissions: Vec<Permission>,
}

/// Verifies that the authenticated user can access the requested store and holds
/// at least `pos.access` or `deliveries.view` for that store.
pub async fn check_store_access(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
) -> Response {
    let Ok(store_id) = Uuid::from_str(&raw_store_id) else {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_store_id",
            "Identifiant de magasin invalide.",
        );
    };

    let row = sqlx::query_as::<_, (Uuid, String, bool)>(
        "SELECT organization_id, name, is_active FROM pos_local_stores WHERE id = $1",
    )
    .bind(store_id)
    .fetch_optional(&state.pool)
    .await;

    let Some((organization_id, store_name, is_active)) = (match row {
        Ok(found) => found,
        Err(_) => {
            return api_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "auth_database_unavailable",
                "Base locale indisponible.",
            );
        }
    }) else {
        return api_error(
            StatusCode::NOT_FOUND,
            "store_not_found",
            "Magasin introuvable.",
        );
    };

    if !is_active {
        return api_error(
            StatusCode::FORBIDDEN,
            "store_inactive",
            "Ce magasin est désactivé.",
        );
    }

    if !actor.can_access_store(organization_id, store_id) {
        return api_error(
            StatusCode::FORBIDDEN,
            "store_access_denied",
            "Accès refusé : votre compte n'est pas autorisé sur ce magasin.",
        );
    }

    let permissions = actor.store_permissions(organization_id, store_id);
    if !permissions.contains(&Permission::PosAccess)
        && !permissions.contains(&Permission::DeliveriesView)
    {
        return api_error(
            StatusCode::FORBIDDEN,
            "store_permission_denied",
            "Votre rôle ne dispose d'aucune permission opérationnelle sur ce magasin.",
        );
    }

    (
        StatusCode::OK,
        Json(StoreAccessReply {
            store_id,
            organization_id,
            store_name,
            user_id: actor.user_id,
            permissions,
        }),
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_actor(role: StaffRole, org_id: Uuid, store_id: Option<Uuid>) -> AuthenticatedActor {
        AuthenticatedActor {
            user_id: Uuid::new_v4(),
            username: "tester".to_string(),
            display_name: "Testeur".to_string(),
            status: "active".to_string(),
            must_change_password: false,
            cloud_provider: None,
            cloud_subject: None,
            memberships: vec![MembershipScope {
                membership_id: Uuid::new_v4(),
                organization_id: org_id,
                organization_name: "Magasin Central".to_string(),
                store_id,
                store_name: store_id.map(|_| "Boutique A".to_string()),
                role,
                permissions: role_permissions(role).to_vec(),
            }],
        }
    }

    #[test]
    fn argon2id_hashes_and_verifies_valid_passwords_only() {
        assert!(!valid_password("short1A"));
        assert!(!valid_password("nouppercase1234"));
        assert!(!valid_password("NOLOWERCASE1234"));
        assert!(!valid_password("NoDigitsAnywhere"));
        assert!(valid_password("SecurePos2026!"));

        let hash = hash_password("SecurePos2026!").expect("argon2id hash");
        assert!(hash.starts_with("$argon2id$"));
        assert!(verify_password(&hash, "SecurePos2026!"));
        assert!(!verify_password(&hash, "WrongPassword2026!"));
        assert!(!verify_password(
            "$argon2i$v=19$m=19456,t=2,p=1$abc$def",
            "SecurePos2026!"
        ));
    }

    #[test]
    fn cashier_access_is_strictly_scoped_to_assigned_store_and_permissions() {
        let org_id = Uuid::new_v4();
        let store_a = Uuid::new_v4();
        let store_b = Uuid::new_v4();
        let other_org = Uuid::new_v4();

        let cashier = sample_actor(StaffRole::Cashier, org_id, Some(store_a));

        assert!(cashier.can_access_store(org_id, store_a));
        assert!(!cashier.can_access_store(org_id, store_b));
        assert!(!cashier.can_access_store(other_org, store_a));

        assert!(cashier.has_permission(org_id, Some(store_a), Permission::PosAccess));
        assert!(cashier.has_permission(org_id, Some(store_a), Permission::SalesCreate));
        assert!(!cashier.has_permission(org_id, Some(store_b), Permission::PosAccess));
        assert!(!cashier.has_permission(org_id, Some(store_a), Permission::SalesRefund));
        assert!(!cashier.has_permission(org_id, Some(store_a), Permission::UsersManage));
        assert!(!cashier.has_permission(org_id, None, Permission::UsersManage));
    }

    #[test]
    fn suspended_or_must_change_password_blocks_all_operational_permissions() {
        let org_id = Uuid::new_v4();
        let store_a = Uuid::new_v4();

        let mut suspended = sample_actor(StaffRole::Owner, org_id, None);
        suspended.status = "suspended".to_string();
        assert!(!suspended.can_access_store(org_id, store_a));
        assert!(!suspended.has_permission(org_id, Some(store_a), Permission::PosAccess));
        assert!(!suspended.has_permission(org_id, None, Permission::UsersManage));

        let mut pending_pw = sample_actor(StaffRole::Cashier, org_id, Some(store_a));
        pending_pw.must_change_password = true;
        assert!(!pending_pw.can_access_store(org_id, store_a));
        assert!(!pending_pw.has_permission(org_id, Some(store_a), Permission::PosAccess));
    }

    #[test]
    fn privilege_escalation_and_store_requirement_invariants() {
        assert!(can_assign_role(true, StaffRole::Owner));
        assert!(!can_assign_role(false, StaffRole::Owner));
        assert!(can_assign_role(false, StaffRole::Admin));
        assert!(can_assign_role(false, StaffRole::Cashier));

        assert!(!role_requires_store(StaffRole::Owner));
        assert!(!role_requires_store(StaffRole::Admin));
        assert!(role_requires_store(StaffRole::Manager));
        assert!(role_requires_store(StaffRole::Cashier));
        assert!(role_requires_store(StaffRole::Courier));
    }

    #[test]
    fn session_token_extraction_prefers_explicit_session_header_without_device_collision() {
        let mut headers = HeaderMap::new();
        headers.insert("authorization", "Bearer device-cred-123".parse().unwrap());
        headers.insert("x-pos-session-token", "user-sess-456".parse().unwrap());
        assert_eq!(extract_session_token(&headers), Some("user-sess-456"));

        let mut auth_only = HeaderMap::new();
        auth_only.insert("authorization", "Bearer user-sess-789".parse().unwrap());
        assert_eq!(extract_session_token(&auth_only), Some("user-sess-789"));
    }
}

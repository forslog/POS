//! Supabase client for the native desktop app.
//!
//! Talks to the same PostgREST tables and RPCs as the web app
//! (`pos_finalize_sale`, `pos_open_register_session`, product and
//! stock RPCs — see `src/lib/posTransactions.ts`), so the Rust exe
//! operates on the exact same backend data. Row/RPC-response mapping
//! mirrors `src/App.tsx` and `src/lib/posTransactions.ts`.

use pos_core::types::*;
use serde_json::{json, Value};
use std::collections::HashMap;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SupabaseConfig {
    pub base_url: String,
    pub publishable_key: String,
}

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

impl SupabaseConfig {
    pub fn is_valid(&self) -> bool {
        let Ok(url) = reqwest::Url::parse(self.base_url.trim()) else {
            return false;
        };
        let host = url.host_str().unwrap_or_default();
        let secure_transport = url.scheme() == "https";
        // Plain HTTP is permitted only for loopback development/test servers.
        let loopback_http = url.scheme() == "http"
            && (host == "localhost" || host == "127.0.0.1" || host == "[::1]");
        let key = self.publishable_key.trim();
        (secure_transport || loopback_http)
            && !host.is_empty()
            && url.username().is_empty()
            && url.password().is_none()
            && (loopback_http || url.port().is_none())
            && (url.path().is_empty() || url.path() == "/")
            && url.query().is_none()
            && url.fragment().is_none()
            && !key.is_empty()
            && key.len() <= 4096
            && !is_privileged_supabase_key(key)
            && !key.bytes().any(|byte| byte == b'\r' || byte == b'\n')
    }
}

#[derive(Debug, Clone)]
pub struct AuthSession {
    pub access_token: String,
    pub refresh_token: String,
    pub user_id: String,
    pub email: String,
}

/// Distinguishes transport failures (safe to queue offline) from
/// server-side business rejections (must be shown, never queued).
#[derive(Debug, Clone)]
pub enum ApiError {
    Network(String),
    Business(String),
}

impl std::fmt::Display for ApiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ApiError::Network(msg) => write!(f, "Réseau : {msg}"),
            ApiError::Business(msg) => write!(f, "{msg}"),
        }
    }
}

pub type ApiResult<T> = Result<T, ApiError>;

fn business(message: impl Into<String>) -> ApiError {
    ApiError::Business(message.into())
}

pub struct Client {
    http: reqwest::Client,
    config: SupabaseConfig,
    access_token: Option<String>,
    refresh_token: Option<String>,
}

#[derive(Debug, Clone)]
pub struct WorkspaceData {
    pub stores: Vec<Store>,
    pub products: Vec<Product>,
    pub movements: Vec<StockMovement>,
    pub sessions: Vec<RegisterSession>,
    pub org_names: HashMap<String, String>,
}

#[derive(Debug, Clone)]
pub struct ClosedSessionInfo {
    pub closing_cash_minor: i64,
    pub expected_cash_minor: i64,
    pub variance_minor: i64,
    pub closed_at: String,
}

impl Client {
    pub fn new(config: SupabaseConfig) -> Self {
        let http = reqwest::Client::builder()
            .connect_timeout(std::time::Duration::from_secs(10))
            .timeout(std::time::Duration::from_secs(30))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("valid Supabase HTTP client configuration");
        Self {
            http,
            config,
            access_token: None,
            refresh_token: None,
        }
    }

    pub fn set_refresh_token(&mut self, token: impl Into<String>) {
        self.refresh_token = Some(token.into());
    }

    pub fn set_tokens(&mut self, access_token: String, refresh_token: String) {
        self.access_token = Some(access_token);
        self.refresh_token = Some(refresh_token);
    }

    pub fn clear_session(&mut self) {
        self.access_token = None;
        self.refresh_token = None;
    }

    pub(crate) fn config(&self) -> &SupabaseConfig {
        &self.config
    }

    pub(crate) fn http(&self) -> &reqwest::Client {
        &self.http
    }

    pub(crate) fn access_token(&self) -> String {
        self.auth_header_value()
    }

    fn auth_header_value(&self) -> String {
        self.access_token
            .clone()
            .unwrap_or_else(|| self.config.publishable_key.clone())
    }

    async fn execute(
        &mut self,
        method: reqwest::Method,
        url: reqwest::Url,
        body: Option<Value>,
    ) -> ApiResult<Value> {
        let mut retried = false;
        loop {
            let mut request = self
                .http
                .request(method.clone(), url.clone())
                .header("apikey", &self.config.publishable_key)
                .header(
                    "Authorization",
                    format!("Bearer {}", self.auth_header_value()),
                )
                .header("Accept", "application/json");
            if let Some(body) = &body {
                request = request.json(body);
            }
            let response = match request.send().await {
                Ok(r) => r,
                Err(err) => return Err(ApiError::Network(err.to_string())),
            };
            let status = response.status();
            if status == reqwest::StatusCode::UNAUTHORIZED
                && !retried
                && self.refresh_token.is_some()
            {
                retried = true;
                match self.refresh().await {
                    Ok(_) => continue,
                    Err(_) => return Err(business("Session expirée. Reconnectez-vous.")),
                }
            }
            let text = response.text().await.unwrap_or_default();
            if !status.is_success() {
                let message = extract_error_message(&text)
                    .unwrap_or_else(|| format!("Erreur HTTP {}", status.as_u16()));
                return Err(business(message));
            }
            if text.trim().is_empty() {
                return Ok(Value::Null);
            }
            return serde_json::from_str(&text)
                .map_err(|err| business(format!("Réponse serveur illisible : {err}")));
        }
    }

    fn url(&self, path: &str, params: &[(&str, String)]) -> reqwest::Url {
        let mut url = reqwest::Url::parse(&format!(
            "{}/{}",
            self.config.base_url.trim_end_matches('/'),
            path.trim_start_matches('/')
        ))
        .expect("valid supabase url");
        if !params.is_empty() {
            url.query_pairs_mut()
                .extend_pairs(params.iter().map(|(k, v)| (*k, v.as_str())));
        }
        url
    }

    pub async fn sign_in(&mut self, email: &str, password: &str) -> ApiResult<AuthSession> {
        let url = self.url("auth/v1/token", &[("grant_type", "password".to_string())]);
        let body = json!({ "email": email, "password": password });
        let request = self
            .http
            .post(url)
            .header("apikey", &self.config.publishable_key)
            .json(&body);
        let response = match request.send().await {
            Ok(r) => r,
            Err(err) => return Err(ApiError::Network(err.to_string())),
        };
        let status = response.status();
        let text = response.text().await.unwrap_or_default();
        if !status.is_success() {
            let message = extract_error_message(&text)
                .unwrap_or_else(|| "Email ou mot de passe invalide.".to_string());
            return Err(business(message));
        }
        let value: Value = serde_json::from_str(&text)
            .map_err(|err| business(format!("Réponse d’authentification illisible : {err}")))?;
        let session = parse_auth_session(&value)?;
        self.access_token = Some(session.access_token.clone());
        self.refresh_token = Some(session.refresh_token.clone());
        Ok(session)
    }

    /// Exchanges a PKCE authorization code (Google OAuth via the
    /// system browser) for a Supabase session.
    pub async fn exchange_pkce(&mut self, code: &str, verifier: &str) -> ApiResult<AuthSession> {
        let url = self.url("auth/v1/token", &[("grant_type", "pkce".to_string())]);
        let body = json!({ "auth_code": code, "code_verifier": verifier });
        let response = match self
            .http
            .post(url)
            .header("apikey", &self.config.publishable_key)
            .json(&body)
            .send()
            .await
        {
            Ok(r) => r,
            Err(err) => return Err(ApiError::Network(err.to_string())),
        };
        let status = response.status();
        let text = response.text().await.unwrap_or_default();
        if !status.is_success() {
            let message = extract_error_message(&text)
                .unwrap_or_else(|| "Échange du code OAuth refusé.".to_string());
            return Err(business(message));
        }
        let value: Value = serde_json::from_str(&text)
            .map_err(|err| business(format!("Réponse de session illisible : {err}")))?;
        let session = parse_auth_session(&value)?;
        self.access_token = Some(session.access_token.clone());
        self.refresh_token = Some(session.refresh_token.clone());
        Ok(session)
    }

    pub async fn refresh(&mut self) -> ApiResult<AuthSession> {
        let refresh_token = self
            .refresh_token
            .clone()
            .ok_or_else(|| business("Aucune session à rafraîchir."))?;
        let url = self.url(
            "auth/v1/token",
            &[("grant_type", "refresh_token".to_string())],
        );
        let body = json!({ "refresh_token": refresh_token });
        let response = match self
            .http
            .post(url)
            .header("apikey", &self.config.publishable_key)
            .json(&body)
            .send()
            .await
        {
            Ok(r) => r,
            Err(err) => return Err(ApiError::Network(err.to_string())),
        };
        let status = response.status();
        let text = response.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(business("Session expirée. Reconnectez-vous."));
        }
        let value: Value = serde_json::from_str(&text)
            .map_err(|err| business(format!("Réponse de session illisible : {err}")))?;
        let mut session = parse_auth_session(&value)?;
        if session.refresh_token.is_empty() {
            session.refresh_token = refresh_token;
        }
        self.access_token = Some(session.access_token.clone());
        self.refresh_token = Some(session.refresh_token.clone());
        // Supabase rotates refresh tokens; persist the replacement even when
        // this refresh was triggered transparently by an ordinary 401 retry.
        crate::local_store::save_refresh_token(&session.refresh_token);
        Ok(session)
    }

    /// GET a table with `limit`/`offset` paging (500 rows per page).
    pub async fn get_paged(
        &mut self,
        table: &str,
        params: &[(&str, String)],
        max_rows: usize,
    ) -> ApiResult<Vec<Value>> {
        let mut rows: Vec<Value> = Vec::new();
        let mut offset = 0usize;
        loop {
            let mut page_params: Vec<(&str, String)> = params.to_vec();
            page_params.push(("limit", "500".to_string()));
            page_params.push(("offset", offset.to_string()));
            let url = self.url(&format!("rest/v1/{table}"), &page_params);
            let value = self.execute(reqwest::Method::GET, url, None).await?;
            let page = value
                .as_array()
                .cloned()
                .ok_or_else(|| business("Réponse de liste invalide."))?;
            let count = page.len();
            rows.extend(page);
            offset += count;
            if count < 500 || rows.len() >= max_rows {
                break;
            }
        }
        rows.truncate(max_rows);
        Ok(rows)
    }

    pub async fn rpc(&mut self, name: &str, body: Value) -> ApiResult<Value> {
        let url = self.url(&format!("rest/v1/rpc/{name}"), &[]);
        self.execute(reqwest::Method::POST, url, Some(body)).await
    }

    pub async fn load_memberships(&mut self, user_id: &str) -> ApiResult<Vec<OrganizationMember>> {
        let rows = self
            .get_paged(
                "organization_members",
                &[
                    ("select", "id,organization_id,firebase_uid,display_name,email,role,max_discount_bps,max_refund_minor,is_active,status,updated_at".to_string()),
                    ("firebase_uid", format!("eq.{user_id}")),
                    ("is_active", "eq.true".to_string()),
                    ("status", "eq.active".to_string()),
                ],
                200,
            )
            .await?;
        Ok(parse_memberships(&rows))
    }

    pub async fn load_workspace(&mut self, organization_id: &str) -> ApiResult<WorkspaceData> {
        let store_rows = self
            .get_paged(
                "stores",
                &[
                    (
                        "select",
                        "id,organization_id,name,phone,address".to_string(),
                    ),
                    ("organization_id", format!("eq.{organization_id}")),
                    ("status", "eq.active".to_string()),
                    ("deleted_at", "is.null".to_string()),
                    ("order", "name.asc".to_string()),
                ],
                200,
            )
            .await?;
        let warehouse_rows = self
            .get_paged(
                "warehouses",
                &[
                    ("select", "id,store_id".to_string()),
                    ("organization_id", format!("eq.{organization_id}")),
                    ("status", "eq.active".to_string()),
                ],
                500,
            )
            .await?;
        let register_rows = self
            .get_paged(
                "registers",
                &[
                    ("select", "id,store_id".to_string()),
                    ("organization_id", format!("eq.{organization_id}")),
                    ("status", "eq.active".to_string()),
                ],
                500,
            )
            .await?;
        let product_rows = self
            .get_paged(
                "products",
                &[
                    ("select", "*".to_string()),
                    ("organization_id", format!("eq.{organization_id}")),
                    ("is_active", "eq.true".to_string()),
                    ("deleted_at", "is.null".to_string()),
                    ("order", "name.asc".to_string()),
                ],
                5000,
            )
            .await?;
        let movement_rows = self
            .get_paged(
                "stock_movements",
                &[
                    ("select", "*".to_string()),
                    ("organization_id", format!("eq.{organization_id}")),
                    ("order", "occurred_at.asc".to_string()),
                ],
                20000,
            )
            .await?;
        let session_rows = self
            .get_paged(
                "register_sessions",
                &[
                    ("select", "*".to_string()),
                    ("organization_id", format!("eq.{organization_id}")),
                    ("order", "opened_at.desc".to_string()),
                ],
                200,
            )
            .await?;
        let org_rows = self
            .get_paged(
                "organizations",
                &[
                    ("select", "id,name".to_string()),
                    ("id", format!("eq.{organization_id}")),
                ],
                5,
            )
            .await?;

        let mut org_names = HashMap::new();
        for row in &org_rows {
            if let (Some(id), Some(name)) = (get_str(row, "id"), get_str(row, "name")) {
                org_names.insert(id, name);
            }
        }

        let stores = parse_stores(&store_rows, &warehouse_rows, &register_rows);
        let products = parse_products(&product_rows);
        let movements = parse_movements(&movement_rows);
        let sessions = session_rows
            .iter()
            .map(|row| parse_session_row(row, ""))
            .collect();

        Ok(WorkspaceData {
            stores,
            products,
            movements,
            sessions,
            org_names,
        })
    }

    pub async fn load_session_sales(
        &mut self,
        organization_id: &str,
        session_id: &str,
    ) -> ApiResult<Vec<Sale>> {
        let rows = self
            .get_paged(
                "sales",
                &[
                    ("select", "*,sale_lines(*)".to_string()),
                    ("organization_id", format!("eq.{organization_id}")),
                    ("register_session_id", format!("eq.{session_id}")),
                    ("status", "eq.completed".to_string()),
                    ("order", "created_at.asc".to_string()),
                ],
                5000,
            )
            .await?;
        Ok(rows.iter().map(sale_from_table_row).collect())
    }

    pub async fn open_session(
        &mut self,
        organization_id: &str,
        store_id: &str,
        register_id: &str,
        opening_cash_minor: i64,
        opened_by_name: &str,
    ) -> ApiResult<RegisterSession> {
        let body = json!({
            "p_organization_id": organization_id,
            "p_store_id": store_id,
            "p_register_id": register_id,
            "p_opening_cash_minor": opening_cash_minor,
        });
        let row = self.rpc("pos_open_register_session", body).await?;
        parse_opened_session(&row, opened_by_name)
    }

    pub async fn close_session(
        &mut self,
        organization_id: &str,
        session_id: &str,
        closing_cash_minor: i64,
    ) -> ApiResult<ClosedSessionInfo> {
        let body = json!({
            "p_organization_id": organization_id,
            "p_session_id": session_id,
            "p_closing_cash_minor": closing_cash_minor,
        });
        let row = self.rpc("pos_close_register_session", body).await?;
        Ok(ClosedSessionInfo {
            closing_cash_minor: req_num(&row, "closing_cash_minor")?,
            expected_cash_minor: req_num(&row, "expected_cash_minor")?,
            variance_minor: req_num(&row, "variance_minor")?,
            closed_at: req_str(&row, "closed_at")?,
        })
    }

    /// Finalizes a sale through the server RPC (authoritative stock,
    /// numbering and idempotency). Handles the `replayed` response by
    /// re-reading the persisted sale, exactly like the web app.
    pub async fn finalize_sale(
        &mut self,
        organization_id: &str,
        body: Value,
        idempotency_key: &str,
    ) -> ApiResult<Sale> {
        let row = self.rpc("pos_finalize_sale", body).await?;
        if row.get("replayed").and_then(Value::as_bool) == Some(true) {
            let sale_id = req_str(&row, "sale_id")?;
            let rows = self
                .get_paged(
                    "sales",
                    &[
                        ("select", "*,sale_lines(*)".to_string()),
                        ("organization_id", format!("eq.{organization_id}")),
                        ("id", format!("eq.{sale_id}")),
                    ],
                    5,
                )
                .await?;
            let persisted = rows
                .first()
                .ok_or_else(|| business("Vente déjà enregistrée, relecture impossible."))?;
            return Ok(sale_from_table_row(persisted));
        }
        parse_finalize_sale_response(&row, idempotency_key)
    }

    pub async fn create_product(&mut self, body: Value) -> ApiResult<Product> {
        let row = self.rpc("pos_create_product", body).await?;
        product_from_rpc(&row)
    }

    pub async fn update_product(&mut self, body: Value) -> ApiResult<Product> {
        let row = self.rpc("pos_update_product", body).await?;
        product_from_rpc(&row)
    }

    pub async fn adjust_stock(&mut self, body: Value) -> ApiResult<StockMovement> {
        let row = self.rpc("pos_adjust_stock", body).await?;
        Ok(StockMovement {
            id: req_str(&row, "movement_id")?,
            organization_id: req_str(&row, "organization_id")?,
            warehouse_id: req_str(&row, "warehouse_id")?,
            product_id: req_str(&row, "product_id")?,
            delta: req_f64(&row, "quantity_delta")?,
            reason: parse_movement_reason(get_str(&row, "reason").as_deref()),
            reference_type: StockReferenceType::Manual,
            reference_id: req_str(&row, "product_id")?,
            actor_uid: String::new(),
            idempotency_key: req_str(&row, "idempotency_key")?,
            created_at: req_str(&row, "occurred_at")?,
        })
    }
}

fn extract_error_message(text: &str) -> Option<String> {
    let value: Value = serde_json::from_str(text).ok()?;
    value
        .get("message")
        .and_then(Value::as_str)
        .or_else(|| value.get("error_description").and_then(Value::as_str))
        .or_else(|| value.get("error").and_then(Value::as_str))
        .map(|s| s.to_string())
}

pub(crate) fn parse_auth_session(value: &Value) -> ApiResult<AuthSession> {
    let user = value.get("user").cloned().unwrap_or(Value::Null);
    Ok(AuthSession {
        access_token: req_str(value, "access_token")?,
        refresh_token: value
            .get("refresh_token")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        user_id: req_str(&user, "id")?,
        email: user
            .get("email")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
    })
}

// ---- Pure mapping helpers (unit-tested below) ----

pub fn get_str(row: &Value, key: &str) -> Option<String> {
    row.get(key).and_then(Value::as_str).map(|s| s.to_string())
}

pub fn req_str(row: &Value, key: &str) -> ApiResult<String> {
    get_str(row, key).ok_or_else(|| business(format!("Réponse Supabase incomplète : {key}.")))
}

pub fn req_num(row: &Value, key: &str) -> ApiResult<i64> {
    row.get(key)
        .and_then(Value::as_i64)
        .or_else(|| {
            row.get(key)
                .and_then(Value::as_f64)
                .map(|f| f.round() as i64)
        })
        .ok_or_else(|| business(format!("Réponse Supabase invalide : {key}.")))
}

pub fn req_f64(row: &Value, key: &str) -> ApiResult<f64> {
    row.get(key)
        .and_then(Value::as_f64)
        .ok_or_else(|| business(format!("Réponse Supabase invalide : {key}.")))
}

fn opt_num(row: &Value, key: &str) -> Option<i64> {
    row.get(key).and_then(Value::as_i64).or_else(|| {
        row.get(key)
            .and_then(Value::as_f64)
            .map(|f| f.round() as i64)
    })
}

fn metadata_str(row: &Value, key: &str) -> String {
    row.get("metadata")
        .and_then(|m| m.get(key))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string()
}

fn parse_staff_role(value: Option<&str>) -> Option<StaffRole> {
    match value {
        Some("owner") => Some(StaffRole::Owner),
        Some("admin") => Some(StaffRole::Admin),
        Some("manager") => Some(StaffRole::Manager),
        Some("cashier") => Some(StaffRole::Cashier),
        Some("courier") => Some(StaffRole::Courier),
        _ => None,
    }
}

pub fn parse_memberships(rows: &[Value]) -> Vec<OrganizationMember> {
    rows.iter()
        .filter_map(|row| {
            let role = parse_staff_role(get_str(row, "role").as_deref())?;
            Some(OrganizationMember {
                id: get_str(row, "id")?,
                organization_id: get_str(row, "organization_id")?,
                auth_user_id: get_str(row, "firebase_uid")?,
                display_name: get_str(row, "display_name").unwrap_or_default(),
                email: get_str(row, "email").unwrap_or_default(),
                role,
                store_ids: Vec::new(),
                max_discount_bps: opt_num(row, "max_discount_bps").unwrap_or(0),
                max_refund_minor: opt_num(row, "max_refund_minor").unwrap_or(0),
                is_active: row
                    .get("is_active")
                    .and_then(Value::as_bool)
                    .unwrap_or(true),
                updated_at: get_str(row, "updated_at"),
            })
        })
        .collect()
}

pub fn parse_stores(store_rows: &[Value], warehouses: &[Value], registers: &[Value]) -> Vec<Store> {
    store_rows
        .iter()
        .filter_map(|row| {
            let address = row.get("address").cloned().unwrap_or(Value::Null);
            let text = |src: &Value, key: &str| {
                src.get(key)
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string()
            };
            Some(Store {
                id: get_str(row, "id")?,
                organization_id: get_str(row, "organization_id")?,
                name: get_str(row, "name").unwrap_or_default(),
                wilaya: text(&address, "wilaya"),
                commune: text(&address, "commune"),
                phone: get_str(row, "phone").unwrap_or_default(),
                warehouse_id: warehouses
                    .iter()
                    .find(|w| get_str(w, "store_id").as_deref() == get_str(row, "id").as_deref())
                    .and_then(|w| get_str(w, "id"))
                    .unwrap_or_default(),
                register_id: registers
                    .iter()
                    .find(|r| get_str(r, "store_id").as_deref() == get_str(row, "id").as_deref())
                    .and_then(|r| get_str(r, "id"))
                    .unwrap_or_default(),
                click_and_collect_enabled: address
                    .get("click_and_collect_enabled")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
            })
        })
        .collect()
}

fn product_from_fields(
    id: String,
    organization_id: String,
    sku: String,
    barcode: String,
    name: String,
    name_ar: String,
    category: String,
    description: String,
    unit: String,
    unit_price_minor: i64,
    cost_price_minor: i64,
    tax_bps: i64,
    image_url: Option<String>,
    image_license_source: Option<String>,
    is_exact_photo: bool,
    allow_offline_sale: bool,
    is_public: bool,
    version: i64,
) -> Product {
    Product {
        id,
        organization_id,
        sku,
        barcode,
        name,
        name_ar,
        category,
        description,
        unit,
        unit_price_minor,
        cost_price_minor,
        tax_bps,
        image_url,
        image_license_source,
        is_exact_photo,
        allow_offline_sale,
        is_public,
        version,
    }
}

pub fn parse_products(rows: &[Value]) -> Vec<Product> {
    rows.iter()
        .filter_map(|row| {
            Some(product_from_fields(
                get_str(row, "id")?,
                get_str(row, "organization_id")?,
                get_str(row, "sku").unwrap_or_default(),
                get_str(row, "barcode").unwrap_or_default(),
                get_str(row, "name").unwrap_or_default(),
                metadata_str(row, "name_ar"),
                get_str(row, "category").unwrap_or_default(),
                get_str(row, "description").unwrap_or_default(),
                get_str(row, "unit").unwrap_or_else(|| "pièce".to_string()),
                opt_num(row, "unit_price_minor")?,
                opt_num(row, "cost_price_minor")?,
                opt_num(row, "tax_bps")?,
                {
                    let v = metadata_str(row, "image_url");
                    if v.is_empty() {
                        None
                    } else {
                        Some(v)
                    }
                },
                {
                    let v = metadata_str(row, "image_license_source");
                    if v.is_empty() {
                        None
                    } else {
                        Some(v)
                    }
                },
                row.get("metadata")
                    .and_then(|m| m.get("is_exact_photo"))
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
                row.get("allow_offline_sale")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
                row.get("is_public")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
                opt_num(row, "version")?,
            ))
        })
        .collect()
}

pub fn product_from_rpc(row: &Value) -> ApiResult<Product> {
    let image_url = metadata_str(row, "image_url");
    let license = metadata_str(row, "image_license_source");
    Ok(product_from_fields(
        req_str(row, "product_id")?,
        req_str(row, "organization_id")?,
        req_str(row, "sku")?,
        get_str(row, "barcode").unwrap_or_default(),
        req_str(row, "name")?,
        metadata_str(row, "name_ar"),
        get_str(row, "category").unwrap_or_default(),
        get_str(row, "description").unwrap_or_default(),
        get_str(row, "unit").unwrap_or_else(|| "pièce".to_string()),
        req_num(row, "unit_price_minor")?,
        req_num(row, "cost_price_minor")?,
        req_num(row, "tax_bps")?,
        if image_url.is_empty() {
            None
        } else {
            Some(image_url)
        },
        if license.is_empty() {
            None
        } else {
            Some(license)
        },
        row.get("metadata")
            .and_then(|m| m.get("is_exact_photo"))
            .and_then(Value::as_bool)
            .unwrap_or(false),
        row.get("allow_offline_sale")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        row.get("is_public")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        req_num(row, "version")?,
    ))
}

pub fn parse_movement_reason(value: Option<&str>) -> StockMovementReason {
    match value {
        Some("purchase_receipt") => StockMovementReason::PurchaseReceipt,
        Some("pos_sale") => StockMovementReason::PosSale,
        Some("web_reservation") => StockMovementReason::WebReservation,
        Some("web_release") => StockMovementReason::WebRelease,
        Some("return_restock") => StockMovementReason::ReturnRestock,
        Some("transfer") => StockMovementReason::Transfer,
        _ => StockMovementReason::Adjustment,
    }
}

pub fn parse_movements(rows: &[Value]) -> Vec<StockMovement> {
    rows.iter()
        .filter_map(|row| {
            Some(StockMovement {
                id: get_str(row, "id")?,
                organization_id: get_str(row, "organization_id")?,
                warehouse_id: get_str(row, "warehouse_id")?,
                product_id: get_str(row, "product_id")?,
                delta: row.get("quantity_delta").and_then(Value::as_f64)?,
                reason: parse_movement_reason(get_str(row, "movement_type").as_deref()),
                reference_type: match get_str(row, "source_type").as_deref() {
                    Some("pos_sale") => StockReferenceType::PosSale,
                    Some("web_order") => StockReferenceType::WebOrder,
                    Some("return") => StockReferenceType::Return,
                    _ => StockReferenceType::Manual,
                },
                reference_id: get_str(row, "source_id").unwrap_or_default(),
                actor_uid: get_str(row, "actor_uid").unwrap_or_default(),
                idempotency_key: get_str(row, "idempotency_key").unwrap_or_default(),
                created_at: get_str(row, "occurred_at").unwrap_or_default(),
            })
        })
        .collect()
}

pub fn parse_session_row(row: &Value, opened_by_name: &str) -> RegisterSession {
    RegisterSession {
        id: get_str(row, "id").unwrap_or_default(),
        organization_id: get_str(row, "organization_id").unwrap_or_default(),
        store_id: get_str(row, "store_id").unwrap_or_default(),
        register_id: get_str(row, "register_id").unwrap_or_default(),
        opened_by_uid: get_str(row, "opened_by").unwrap_or_default(),
        opened_by_name: opened_by_name.to_string(),
        opening_cash_minor: opt_num(row, "opening_cash_minor").unwrap_or(0),
        closing_cash_minor: opt_num(row, "closing_cash_minor"),
        expected_cash_minor: opt_num(row, "expected_cash_minor"),
        variance_minor: opt_num(row, "variance_minor"),
        variance_note: get_str(row, "variance_note"),
        status: if get_str(row, "status").as_deref() == Some("open") {
            RegisterSessionStatus::Open
        } else {
            RegisterSessionStatus::Closed
        },
        opened_at: get_str(row, "opened_at").unwrap_or_default(),
        closed_at: get_str(row, "closed_at"),
    }
}

fn parse_opened_session(row: &Value, opened_by_name: &str) -> ApiResult<RegisterSession> {
    Ok(RegisterSession {
        id: req_str(row, "id")?,
        organization_id: req_str(row, "organization_id")?,
        store_id: req_str(row, "store_id")?,
        register_id: req_str(row, "register_id")?,
        opened_by_uid: req_str(row, "opened_by")?,
        opened_by_name: opened_by_name.to_string(),
        opening_cash_minor: req_num(row, "opening_cash_minor")?,
        closing_cash_minor: None,
        expected_cash_minor: None,
        variance_minor: None,
        variance_note: None,
        status: RegisterSessionStatus::Open,
        opened_at: req_str(row, "opened_at")?,
        closed_at: None,
    })
}

fn parse_payment_method(value: Option<&str>) -> PaymentMethod {
    match value {
        Some("card") => PaymentMethod::Card,
        Some("mixed") => PaymentMethod::Mixed,
        _ => PaymentMethod::Cash,
    }
}

pub fn parse_finalize_sale_response(row: &Value, idempotency_key: &str) -> ApiResult<Sale> {
    let raw_lines = row
        .get("lines")
        .and_then(Value::as_array)
        .ok_or_else(|| business("Les lignes du ticket sont absentes de la réponse."))?;
    if raw_lines.is_empty() {
        return Err(business(
            "La vente a été enregistrée, mais les lignes du ticket sont absentes de la réponse.",
        ));
    }
    let lines: Vec<SaleLine> = raw_lines
        .iter()
        .map(|line| {
            Ok(SaleLine {
                id: req_str(line, "id")?,
                product_id: req_str(line, "product_id")?,
                snapshot_name: req_str(line, "name")?,
                snapshot_sku: get_str(line, "sku").unwrap_or_default(),
                unit_price_minor: req_num(line, "unit_price_minor")?,
                quantity: req_f64(line, "quantity")?,
                line_total_minor: req_num(line, "line_total_minor")?,
            })
        })
        .collect::<ApiResult<Vec<_>>>()?;

    Ok(Sale {
        id: req_str(row, "sale_id")?,
        receipt_number: req_str(row, "sale_number")?,
        organization_id: String::new(),
        store_id: String::new(),
        register_id: String::new(),
        session_id: String::new(),
        cashier_uid: String::new(),
        cashier_name: String::new(),
        customer_id: None,
        customer_name: None,
        currency: "DZD".to_string(),
        payment_method: parse_payment_method(get_str(row, "payment_method").as_deref()),
        amount_tendered_minor: req_num(row, "amount_tendered_minor")?,
        change_due_minor: req_num(row, "change_due_minor")?,
        subtotal_minor: req_num(row, "subtotal_minor")?,
        discount_minor: req_num(row, "discount_minor")?,
        tax_minor: req_num(row, "tax_minor")?,
        total_minor: req_num(row, "total_minor")?,
        status: SaleStatus::Completed,
        immutable: true,
        idempotency_key: idempotency_key.to_string(),
        payload_hash: idempotency_key.to_string(),
        lines,
        finalized_at: req_str(row, "finalized_at")?,
        sync_state: SyncState::Synced,
    })
}

/// Maps a `sales` table row (with embedded `sale_lines`) to a domain
/// Sale, mirroring `src/App.tsx`.
pub fn sale_from_table_row(row: &Value) -> Sale {
    let snapshot = row.get("customer_snapshot").cloned().unwrap_or(Value::Null);
    let snap_num = |key: &str, fallback: i64| -> i64 {
        snapshot
            .get(key)
            .and_then(Value::as_i64)
            .or_else(|| {
                snapshot
                    .get(key)
                    .and_then(Value::as_f64)
                    .map(|f| f.round() as i64)
            })
            .unwrap_or(fallback)
    };
    let total = opt_num(row, "total_minor").unwrap_or(0);
    let lines = row
        .get("sale_lines")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .map(|line| SaleLine {
                    id: get_str(line, "id").unwrap_or_default(),
                    product_id: get_str(line, "product_id").unwrap_or_default(),
                    snapshot_name: get_str(line, "name_snapshot").unwrap_or_default(),
                    snapshot_sku: get_str(line, "sku_snapshot").unwrap_or_default(),
                    unit_price_minor: opt_num(line, "unit_price_minor").unwrap_or(0),
                    quantity: line.get("quantity").and_then(Value::as_f64).unwrap_or(0.0),
                    line_total_minor: opt_num(line, "line_total_minor").unwrap_or(0),
                })
                .collect()
        })
        .unwrap_or_default();

    Sale {
        id: get_str(row, "id").unwrap_or_default(),
        receipt_number: get_str(row, "sale_number").unwrap_or_default(),
        organization_id: get_str(row, "organization_id").unwrap_or_default(),
        store_id: get_str(row, "store_id").unwrap_or_default(),
        register_id: get_str(row, "register_id").unwrap_or_default(),
        session_id: get_str(row, "register_session_id").unwrap_or_default(),
        cashier_uid: get_str(row, "created_by").unwrap_or_default(),
        cashier_name: String::new(),
        customer_id: get_str(row, "customer_id"),
        customer_name: snapshot
            .get("name")
            .and_then(Value::as_str)
            .map(|s| s.to_string()),
        currency: "DZD".to_string(),
        payment_method: parse_payment_method(
            snapshot.get("payment_method").and_then(Value::as_str),
        ),
        amount_tendered_minor: snap_num("amount_tendered_minor", total),
        change_due_minor: snap_num("change_due_minor", 0),
        subtotal_minor: opt_num(row, "subtotal_minor").unwrap_or(0),
        discount_minor: opt_num(row, "discount_minor").unwrap_or(0),
        tax_minor: opt_num(row, "tax_minor").unwrap_or(0),
        total_minor: total,
        status: SaleStatus::Completed,
        immutable: true,
        idempotency_key: get_str(row, "idempotency_key").unwrap_or_default(),
        payload_hash: get_str(row, "notes")
            .map(|n| n.strip_prefix("pos-payload:").unwrap_or(&n).to_string())
            .unwrap_or_default(),
        lines,
        finalized_at: get_str(row, "finalized_at")
            .or_else(|| get_str(row, "created_at"))
            .unwrap_or_default(),
        sync_state: SyncState::Synced,
    }
}

// ---- RPC request builders (pure, unit-tested) ----

pub struct FinalizeSaleRequest {
    pub organization_id: String,
    pub store_id: String,
    pub warehouse_id: String,
    pub register_id: String,
    pub session_id: String,
    pub idempotency_key: String,
    pub payment_method: PaymentMethod,
    pub discount_minor: i64,
    pub amount_tendered_minor: i64,
    pub customer_name: String,
    pub items: Vec<(String, f64)>,
}

pub fn build_finalize_sale_body(request: &FinalizeSaleRequest) -> Value {
    let items: Vec<Value> = request
        .items
        .iter()
        .map(|(product_id, quantity)| {
            json!({
                "product_id": product_id,
                "quantity": serde_json::Number::from_f64(*quantity)
                    .unwrap_or_else(|| serde_json::Number::from(0)),
            })
        })
        .collect();
    json!({
        "p_request": {
            "organization_id": request.organization_id,
            "store_id": request.store_id,
            "warehouse_id": request.warehouse_id,
            "register_id": request.register_id,
            "register_session_id": request.session_id,
            "idempotency_key": request.idempotency_key,
            "payment_method": request.payment_method.as_str(),
            "discount_minor": request.discount_minor,
            "amount_tendered_minor": request.amount_tendered_minor,
            "customer_name": request.customer_name,
            "items": items,
        }
    })
}

pub struct ProductWritePayload {
    pub sku: String,
    pub barcode: String,
    pub name: String,
    pub category: String,
    pub description: String,
    pub unit: String,
    pub unit_price_minor: i64,
    pub cost_price_minor: i64,
    pub tax_bps: i64,
    pub image_url: Option<String>,
    pub allow_offline_sale: bool,
    pub initial_stock: f64,
}

pub fn build_create_product_body(
    organization_id: &str,
    store_id: &str,
    warehouse_id: &str,
    idempotency_key: &str,
    payload: &ProductWritePayload,
) -> Value {
    json!({
        "p_request": {
            "organization_id": organization_id,
            "store_id": store_id,
            "warehouse_id": warehouse_id,
            "idempotency_key": idempotency_key,
            "sku": payload.sku,
            "barcode": payload.barcode,
            "name": payload.name,
            "category": payload.category,
            "description": payload.description,
            "unit": payload.unit,
            "unit_price_minor": payload.unit_price_minor,
            "cost_price_minor": payload.cost_price_minor,
            "tax_bps": payload.tax_bps,
            "image_url": payload.image_url,
            "image_license_source": Value::Null,
            "is_exact_photo": false,
            "allow_offline_sale": payload.allow_offline_sale,
            "is_public": true,
            "initial_stock": payload.initial_stock,
        }
    })
}

pub fn build_update_product_body(
    organization_id: &str,
    store_id: &str,
    warehouse_id: &str,
    product: &Product,
    payload: &ProductWritePayload,
) -> Value {
    json!({
        "p_request": {
            "organization_id": organization_id,
            "store_id": store_id,
            "warehouse_id": warehouse_id,
            "product_id": product.id,
            "expected_version": product.version,
            "patch": {
                "sku": payload.sku,
                "barcode": payload.barcode,
                "name": payload.name,
                "category": payload.category,
                "description": payload.description,
                "unit": payload.unit,
                "unit_price_minor": payload.unit_price_minor,
                "cost_price_minor": payload.cost_price_minor,
                "tax_bps": product.tax_bps,
                "image_url": payload.image_url,
                "image_license_source": Value::Null,
                "is_exact_photo": false,
                "allow_offline_sale": payload.allow_offline_sale,
                "is_public": product.is_public,
            },
        }
    })
}

pub fn build_adjust_stock_body(
    organization_id: &str,
    store_id: &str,
    warehouse_id: &str,
    product_id: &str,
    quantity_delta: f64,
    reason: &str,
    idempotency_key: &str,
) -> Value {
    json!({
        "p_request": {
            "organization_id": organization_id,
            "store_id": store_id,
            "warehouse_id": warehouse_id,
            "product_id": product_id,
            "quantity_delta": quantity_delta,
            "reason": reason,
            "idempotency_key": idempotency_key,
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn supabase_config_requires_https_except_loopback_development() {
        let config = |base_url: &str, publishable_key: &str| SupabaseConfig {
            base_url: base_url.to_string(),
            publishable_key: publishable_key.to_string(),
        };
        assert!(config("https://project.supabase.co", "sb_publishable_test").is_valid());
        assert!(config("https://auth.example.com/", "anon-test").is_valid());
        assert!(config("http://127.0.0.1:54321", "anon-test").is_valid());
        assert!(config("http://localhost:54321", "anon-test").is_valid());
        assert!(!config("http://project.supabase.co", "anon-test").is_valid());
        assert!(!config("https://user:pass@project.supabase.co", "anon-test").is_valid());
        assert!(!config("https://project.supabase.co/custom-path", "anon-test").is_valid());
        assert!(!config("https://project.supabase.co?redirect=other", "anon-test").is_valid());
        assert!(!config("https://project.supabase.co:8443", "anon-test").is_valid());
        assert!(!config("https://project.supabase.co", "sb_secret_test").is_valid());
        assert!(!config("https://project.supabase.co", "service_role").is_valid());
        assert!(!config(
            "https://project.supabase.co",
            "header.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.signature"
        )
        .is_valid());
        assert!(config(
            "https://project.supabase.co",
            "header.eyJyb2xlIjoiYW5vbiJ9.signature"
        )
        .is_valid());
        assert!(!config("https://project.supabase.co", "bad\nkey").is_valid());
    }

    #[test]
    fn parse_products_maps_metadata_and_defaults() {
        let rows = vec![json!({
            "id": "p1", "organization_id": "org1", "sku": "SKU-1", "barcode": null,
            "name": "Mitigeur", "category": null, "description": null, "unit": "pièce",
            "unit_price_minor": 1250000, "cost_price_minor": 820000, "tax_bps": 1900,
            "allow_offline_sale": true, "is_public": true, "version": 3,
            "metadata": {"name_ar": "صنبور", "image_url": "https://x/y.jpg", "is_exact_photo": true}
        })];
        let products = parse_products(&rows);
        assert_eq!(products.len(), 1);
        let p = &products[0];
        assert_eq!(p.barcode, "");
        assert_eq!(p.category, "");
        assert_eq!(p.name_ar, "صنبور");
        assert_eq!(p.image_url.as_deref(), Some("https://x/y.jpg"));
        assert!(p.is_exact_photo);
        assert_eq!(p.unit_price_minor, 1_250_000);
        assert_eq!(p.version, 3);
    }

    #[test]
    fn parse_movements_maps_types() {
        let rows = vec![json!({
            "id": "m1", "organization_id": "o", "warehouse_id": "w", "product_id": "p1",
            "quantity_delta": -2.5, "movement_type": "pos_sale", "source_type": "pos_sale",
            "source_id": "s1", "actor_uid": "u1", "idempotency_key": "k1",
            "occurred_at": "2026-12-14T10:00:00Z"
        })];
        let movements = parse_movements(&rows);
        assert_eq!(movements[0].delta, -2.5);
        assert_eq!(movements[0].reason, StockMovementReason::PosSale);
        assert_eq!(movements[0].reference_type, StockReferenceType::PosSale);
    }

    #[test]
    fn build_finalize_body_shape() {
        let body = build_finalize_sale_body(&FinalizeSaleRequest {
            organization_id: "org1".into(),
            store_id: "st1".into(),
            warehouse_id: "wh1".into(),
            register_id: "rg1".into(),
            session_id: "se1".into(),
            idempotency_key: "idem-1".into(),
            payment_method: PaymentMethod::Cash,
            discount_minor: 100,
            amount_tendered_minor: 200_000,
            customer_name: String::new(),
            items: vec![("p1".into(), 2.0), ("p2".into(), 1.5)],
        });
        assert_eq!(body["p_request"]["organization_id"], "org1");
        assert_eq!(body["p_request"]["items"][0]["product_id"], "p1");
        assert_eq!(body["p_request"]["items"][1]["quantity"], 1.5);
        assert_eq!(body["p_request"]["idempotency_key"], "idem-1");
    }

    #[test]
    fn parse_finalize_response_maps_lines() {
        let row = json!({
            "sale_id": "s1", "sale_number": "TK-1", "subtotal_minor": 2500000,
            "discount_minor": 0, "tax_minor": 399160, "total_minor": 2500000,
            "amount_tendered_minor": 3000000, "change_due_minor": 500000,
            "payment_method": "cash", "finalized_at": "2026-12-14T10:00:00Z",
            "lines": [{"id": "l1", "product_id": "p1", "name": "Mitigeur", "sku": "SKU-1",
                       "unit_price_minor": 1250000, "quantity": 2, "line_total_minor": 2500000}]
        });
        let sale = parse_finalize_sale_response(&row, "idem-1").expect("sale");
        assert_eq!(sale.receipt_number, "TK-1");
        assert_eq!(sale.change_due_minor, 500_000);
        assert_eq!(sale.lines[0].snapshot_name, "Mitigeur");
        assert_eq!(sale.sync_state, SyncState::Synced);
    }

    #[test]
    fn sale_from_table_row_uses_snapshot() {
        let row = json!({
            "id": "s9", "sale_number": "TK-9", "organization_id": "o", "store_id": "st",
            "register_id": "rg", "register_session_id": "se", "created_by": "u1",
            "customer_id": null, "subtotal_minor": 1000, "discount_minor": 100,
            "tax_minor": 140, "total_minor": 900, "status": "completed",
            "idempotency_key": "ik", "notes": "pos-payload:abc123",
            "customer_snapshot": {"payment_method": "card", "amount_tendered_minor": 900, "change_due_minor": 0},
            "finalized_at": "2026-12-14T10:00:00Z", "created_at": "2026-12-14T10:00:00Z",
            "sale_lines": [{"id": "l1", "product_id": "p1", "name_snapshot": "Prod",
                            "sku_snapshot": "SKU", "unit_price_minor": 1000,
                            "quantity": 1, "line_total_minor": 900}]
        });
        let sale = sale_from_table_row(&row);
        assert_eq!(sale.payment_method, PaymentMethod::Card);
        assert_eq!(sale.payload_hash, "abc123");
        assert_eq!(sale.lines[0].snapshot_name, "Prod");
    }

    fn serve_mock_supabase(port_ready: std::sync::mpsc::Sender<u16>) {
        use std::io::{BufRead, BufReader, Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind mock");
        let port = listener.local_addr().expect("addr").port();
        let _ = port_ready.send(port);
        for _ in 0..2 {
            let Ok((mut stream, _)) = listener.accept() else {
                return;
            };
            let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(5)));
            let mut reader = BufReader::new(stream);
            let mut first_line = String::new();
            let _ = reader.read_line(&mut first_line);
            let mut content_length: usize = 0;
            loop {
                let mut line = String::new();
                match reader.read_line(&mut line) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {
                        let lower = line.to_lowercase();
                        if lower.starts_with("content-length:") {
                            content_length = lower
                                .trim()
                                .trim_start_matches("content-length:")
                                .trim()
                                .parse()
                                .unwrap_or(0);
                        }
                        if line.trim().is_empty() {
                            break;
                        }
                    }
                }
            }
            let mut body_buf = vec![0u8; content_length];
            let _ = reader.read_exact(&mut body_buf);
            let payload = if first_line.contains("/auth/v1/token") {
                r#"{"access_token":"at-1","refresh_token":"rt-1","user":{"id":"u1","email":"a@b.dz"}}"#
            } else {
                r#"{"sale_id":"s1","sale_number":"TK-1","subtotal_minor":2500000,"discount_minor":0,"tax_minor":399160,"total_minor":2500000,"amount_tendered_minor":3000000,"change_due_minor":500000,"payment_method":"cash","finalized_at":"2026-12-14T10:00:00Z","lines":[{"id":"l1","product_id":"p1","name":"Mitigeur","sku":"SKU-1","unit_price_minor":1250000,"quantity":2,"line_total_minor":2500000}]}"#
            };
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                payload.len(),
                payload
            );
            let _ = reader.get_mut().write_all(response.as_bytes());
        }
    }

    #[tokio::test]
    async fn client_signs_in_and_finalizes_against_mock_server() {
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || serve_mock_supabase(tx));
        let port = rx.recv().expect("mock port");
        let mut client = Client::new(SupabaseConfig {
            base_url: format!("http://127.0.0.1:{port}"),
            publishable_key: "anon-test".to_string(),
        });
        let session = client.sign_in("a@b.dz", "secret").await.expect("sign in");
        assert_eq!(session.user_id, "u1");

        let body = build_finalize_sale_body(&FinalizeSaleRequest {
            organization_id: "org1".into(),
            store_id: "st1".into(),
            warehouse_id: "wh1".into(),
            register_id: "rg1".into(),
            session_id: "se1".into(),
            idempotency_key: "idem-1".into(),
            payment_method: PaymentMethod::Cash,
            discount_minor: 0,
            amount_tendered_minor: 3_000_000,
            customer_name: String::new(),
            items: vec![("p1".into(), 2.0)],
        });
        let sale = client
            .finalize_sale("org1", body, "idem-1")
            .await
            .expect("finalize");
        assert_eq!(sale.receipt_number, "TK-1");
        assert_eq!(sale.total_minor, 2_500_000);
    }
}

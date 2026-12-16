//! Typed command/event protocol between the UI (egui frame loop) and
//! the async backend worker.
//!
//! The UI sends `Cmd` values and drains `Msg` values with `try_recv`
//! each frame; the worker runs on a dedicated tokio runtime thread
//! and performs all network, disk and heavy domain work off the UI
//! thread.

use crate::local_store::{PendingSale, Settings};
use crate::supabase::{
    build_finalize_sale_body, ApiError, AuthSession, Client, ClosedSessionInfo,
    FinalizeSaleRequest, SupabaseConfig, WorkspaceData,
};
use pos_core::types::*;
use pos_core::{
    compute_product_demand_profit_analytics, compute_sales_margin_report, create_return_request,
    finalize_pos_sale, process_return_step, upsert_delivery_zone, upsert_organization_member,
    CreateReturnRequestInput, FinalizePosSaleInput, ProcessReturnStepInput,
    ProductDemandProfitAnalytics, ReturnRecord, SalesMarginReport, UpsertDeliveryZoneInput,
    UpsertOrganizationMemberInput,
};
use serde_json::Value;
use std::path::PathBuf;

/// Lightweight stats bundle computed by the worker (never on the UI thread).
#[derive(Debug, Clone)]
pub struct StatsData {
    pub margin: SalesMarginReport,
    pub analytics: ProductDemandProfitAnalytics,
}

/// Result of a worker-side checkout: domain preview plus the server sale
/// (or the preview again when the sale was queued offline).
#[derive(Debug, Clone)]
pub struct CheckoutOutcome {
    pub preview_sale: Sale,
    pub preview_movements: Vec<StockMovement>,
    pub sale: Sale,
    pub queued: bool,
    pub rpc_body: Value,
}

/// Zone form draft sent by the UI; existing zones are loaded and the
/// domain validation runs in the worker.
#[derive(Debug, Clone)]
pub struct ZoneDraft {
    pub zone_id: Option<String>,
    pub wilaya: String,
    pub commune: String,
    pub fee_minor: i64,
    pub free_threshold_minor: Option<i64>,
    pub min_order_minor: i64,
    pub estimated_delay_label: String,
    pub is_active: bool,
}

pub enum Cmd {
    Configure(SupabaseConfig),
    RestoreSession(String),
    Login {
        email: String,
        password: String,
    },
    LoadMemberships {
        user_id: String,
    },
    LoadWorkspace {
        org_id: String,
    },
    LoadSessionSales {
        org_id: String,
        session_id: String,
    },
    OpenSession {
        org_id: String,
        store_id: String,
        register_id: String,
        opening_minor: i64,
        opened_by_name: String,
    },
    CloseSession {
        org_id: String,
        session_id: String,
        closing_minor: i64,
    },
    Checkout {
        org_id: String,
        input: FinalizePosSaleInput,
    },
    SyncPending {
        items: Vec<PendingSale>,
    },
    ReloadAfterSale {
        org_id: String,
        session_id: Option<String>,
    },
    CreateProduct {
        body: Value,
    },
    UpdateProduct {
        body: Value,
    },
    AdjustStock {
        body: Value,
    },
    LoadOrders {
        org_id: String,
        store_ids: Vec<String>,
    },
    TransitionOrder {
        order_id: String,
        next: OrderStatus,
        note: Option<String>,
    },
    AssignCourier {
        order_id: String,
        courier_uid: String,
    },
    TransitionDelivery {
        order_id: String,
        next: DeliveryStatus,
        note: Option<String>,
    },
    RecordCod {
        order_id: String,
        amount_minor: i64,
        recipient_name: String,
        otp: String,
        /// Signature strokes as (x, y) points relative to the pad.
        /// Rasterized to PNG in the worker.
        strokes: Vec<Vec<(f32, f32)>>,
        signature_path: String,
        idempotency_key: String,
    },
    ReconcileCod {
        org_id: String,
        store_id: String,
        courier_uid: String,
        handed_over_minor: i64,
        justification: Option<String>,
        idempotency_key: String,
    },
    LoadPurchasing {
        org_id: String,
    },
    SupplierCreate {
        body: Value,
    },
    SupplierUpdate {
        body: Value,
    },
    PoCreate {
        body: Value,
    },
    PoUpdate {
        body: Value,
    },
    PoCancel {
        body: Value,
    },
    PoReceive {
        body: Value,
    },
    ZoneUpsert {
        org_id: String,
        store_id: String,
        draft: ZoneDraft,
        actor: OrganizationMember,
        now_iso: String,
        now_ms: i64,
    },
    MemberUpdate {
        org_id: String,
        member_id: String,
        role: StaffRole,
        is_active: bool,
        max_discount_bps: i64,
        max_refund_minor: i64,
        store_ids: Vec<String>,
        actor: OrganizationMember,
        now_iso: String,
        now_ms: i64,
    },
    LoadStats {
        org_id: String,
        warehouse_id: String,
    },
    WriteTextFile {
        path: PathBuf,
        content: String,
    },
    LoadLocalState,
    SavePending {
        items: Vec<PendingSale>,
    },
    SaveReturns {
        items: Vec<ReturnRecord>,
    },
    SaveSettings {
        settings: Settings,
    },
    PersistSession {
        refresh_token: String,
        email: String,
    },
    ClearToken,
    ReturnCreate {
        input: CreateReturnRequestInput,
    },
    ReturnProcess {
        input: ProcessReturnStepInput,
        org_id: String,
        store_id: String,
        warehouse_id: String,
    },
    /// Prints a plain-text receipt through the configured ESC/POS
    /// network printer (settings are read by the worker).
    PrintReceipt {
        text: String,
    },
    /// Starts the Google OAuth PKCE flow in a spawned task; the result
    /// comes back as `Msg::GoogleSession`.
    GoogleLogin,
    /// Installs tokens obtained by the OAuth task into the worker client.
    AdoptSession {
        access_token: String,
        refresh_token: String,
    },
    Logout,
}

pub enum Msg {
    SessionReady(Result<AuthSession, ApiError>),
    GoogleSession(Result<AuthSession, ApiError>),
    Memberships(Result<Vec<OrganizationMember>, ApiError>),
    Workspace(Result<Box<WorkspaceData>, ApiError>),
    SessionSales(Result<Vec<Sale>, ApiError>),
    SessionOpened(Result<RegisterSession, ApiError>),
    SessionClosed(Result<ClosedSessionInfo, ApiError>),
    CheckoutDone {
        result: Result<CheckoutOutcome, ApiError>,
    },
    PendingSynced {
        done_keys: Vec<String>,
        sales: Vec<Sale>,
        error: Option<String>,
    },
    StockAndSales(Result<(Vec<StockMovement>, Vec<Sale>), ApiError>),
    ProductCreated(Result<Product, ApiError>),
    ProductUpdated(Result<Product, ApiError>),
    StockAdjusted(Result<StockMovement, ApiError>),
    OrdersLoaded(Result<crate::orders_client::OrdersData, ApiError>),
    OrdersMutation(Result<(), ApiError>),
    CodRecorded(Result<crate::orders_client::CodRpcOutcome, ApiError>),
    Reconciled(Result<CourierReconciliation, ApiError>),
    PurchasingLoaded(Result<crate::purchasing_client::PurchasingData, ApiError>),
    PurchasingMutation(Result<(), ApiError>),
    StatsLoaded(Result<StatsData, ApiError>),
    FileWritten(Result<String, ApiError>),
    LocalStateLoaded {
        pending: Vec<PendingSale>,
        returns: Vec<ReturnRecord>,
    },
    ReturnCreated(Result<ReturnRecord, ApiError>),
    ReturnProcessed(Result<(ReturnRecord, Vec<StockMovement>), ApiError>),
    ReceiptPrinted(Result<(), ApiError>),
    RefreshTokenPersisted(Result<(), String>),
}

/// UI → backend command channel (owned by the UI, drained by the worker).
pub type CmdSender = tokio::sync::mpsc::UnboundedSender<Cmd>;
/// Backend → UI event channel (owned by the UI, polled with `try_recv`).
pub type MsgReceiver = tokio::sync::mpsc::UnboundedReceiver<Msg>;

/// Creates the backend→UI event channel.
pub fn msg_channel() -> (tokio::sync::mpsc::UnboundedSender<Msg>, MsgReceiver) {
    tokio::sync::mpsc::unbounded_channel::<Msg>()
}

fn base64url_nopad(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = *chunk.get(1).unwrap_or(&0) as u32;
        let b2 = *chunk.get(2).unwrap_or(&0) as u32;
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(ALPHABET[((triple >> 18) & 63) as usize] as char);
        out.push(ALPHABET[((triple >> 12) & 63) as usize] as char);
        if chunk.len() > 1 {
            out.push(ALPHABET[((triple >> 6) & 63) as usize] as char);
        }
        if chunk.len() > 2 {
            out.push(ALPHABET[(triple & 63) as usize] as char);
        }
    }
    out
}

/// PKCE S256 challenge: base64url(SHA-256(verifier)), no padding.
pub fn pkce_challenge(verifier: &str) -> String {
    use sha2::Digest;
    let digest = sha2::Sha256::digest(verifier.as_bytes());
    base64url_nopad(&digest)
}

/// Generates 256 bits of cryptographic randomness as lowercase hex.
fn secure_random_hex_32() -> Result<String, ApiError> {
    let mut bytes = [0u8; 32];
    getrandom::getrandom(&mut bytes).map_err(|error| {
        ApiError::Business(format!(
            "Générateur aléatoire sécurisé indisponible : {error}"
        ))
    })?;
    let mut output = String::with_capacity(64);
    for byte in bytes {
        output.push_str(&format!("{byte:02x}"));
    }
    Ok(output)
}

fn percent_encode(value: &str) -> String {
    let mut out = String::new();
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char)
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("");
                match u8::from_str_radix(hex, 16) {
                    Ok(b) => {
                        out.push(b);
                        i += 3;
                    }
                    Err(_) => {
                        out.push(bytes[i]);
                        i += 1;
                    }
                }
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub fn build_authorize_url(base_url: &str, port: u16, challenge: &str, state: &str) -> String {
    let redirect = format!("http://127.0.0.1:{port}/auth/callback");
    format!(
        "{}/auth/v1/authorize?provider=google&code_challenge={}&code_challenge_method=s256&redirect_to={}&state={}",
        base_url.trim_end_matches('/'),
        percent_encode(challenge),
        percent_encode(&redirect),
        percent_encode(state),
    )
}

/// Parses `(code, state)` from the loopback callback request line.
pub fn parse_callback_request(request_line: &str) -> Option<(String, String)> {
    let path = request_line.split_whitespace().nth(1)?;
    let (callback_path, query) = path.split_once('?')?;
    if callback_path != "/auth/callback" {
        return None;
    }
    let mut code: Option<String> = None;
    let mut state: Option<String> = None;
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            match k {
                "code" => code = Some(percent_decode(v)),
                "state" => state = Some(percent_decode(v)),
                _ => {}
            }
        }
    }
    match (code, state) {
        (Some(c), Some(s)) if !c.is_empty() => Some((c, s)),
        _ => None,
    }
}

fn validated_callback_error(request_line: &str, expected_state: &str) -> Option<ApiError> {
    let path = request_line.split_whitespace().nth(1)?;
    let (callback_path, query) = path.split_once('?')?;
    if callback_path != "/auth/callback" {
        return None;
    }

    let mut returned_state: Option<String> = None;
    let mut error: Option<String> = None;
    let mut description: Option<String> = None;
    for pair in query.split('&') {
        if let Some((key, value)) = pair.split_once('=') {
            match key {
                "state" => returned_state = Some(percent_decode(value)),
                "error" => error = Some(percent_decode(value)),
                "error_description" => description = Some(percent_decode(value)),
                _ => {}
            }
        }
    }

    if returned_state.as_deref() != Some(expected_state) {
        return None;
    }
    let code = error.filter(|value| !value.is_empty())?;
    let detail = description
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "Le fournisseur n’a pas fourni de détail.".to_string());
    Some(ApiError::Business(format!(
        "Échec de la connexion Google ({code}) : {detail}"
    )))
}

fn validated_callback_code(request_line: &str, expected_state: &str) -> Option<String> {
    let (code, returned_state) = parse_callback_request(request_line)?;
    (returned_state == expected_state).then_some(code)
}

/// Full Google PKCE flow: bind a loopback listener, open the system
/// browser on the Supabase authorize URL, wait for the redirect,
/// then exchange the code. Runs as its own task so the worker loop
/// stays responsive.
async fn run_google_pkce(config: SupabaseConfig) -> Result<AuthSession, ApiError> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| ApiError::Business(format!("Port de retour OAuth indisponible : {e}")))?;
    let port = listener
        .local_addr()
        .map_err(|e| ApiError::Business(format!("Port de retour OAuth indisponible : {e}")))?
        .port();
    // OAuth verifier and state must come from the OS cryptographic RNG;
    // time/PID-derived identifiers are not suitable for PKCE or CSRF defense.
    let verifier_seed = secure_random_hex_32()?;
    let challenge = pkce_challenge(&verifier_seed);
    let state = secure_random_hex_32()?;
    let url = build_authorize_url(&config.base_url, port, &challenge, &state);

    std::process::Command::new("cmd")
        .args(["/C", "start", "", &url])
        .spawn()
        .map_err(|e| ApiError::Business(format!("Impossible d’ouvrir le navigateur : {e}")))?;

    // Ignore unsolicited loopback requests instead of allowing another local
    // process to consume the one-shot listener and deny the real OAuth callback.
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(180);
    let code = loop {
        let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
        if remaining.is_zero() {
            return Err(ApiError::Business(
                "Délai dépassé : aucun retour de Google.".to_string(),
            ));
        }
        let (mut stream, _) = tokio::time::timeout(remaining, listener.accept())
            .await
            .map_err(|_| ApiError::Business("Délai dépassé : aucun retour de Google.".to_string()))?
            .map_err(|e| ApiError::Network(e.to_string()))?;

        let mut buf = vec![0u8; 8192];
        let read_timeout = deadline
            .saturating_duration_since(tokio::time::Instant::now())
            .min(std::time::Duration::from_secs(10));
        let read = tokio::time::timeout(read_timeout, stream.read(&mut buf)).await;
        let request_text = match read {
            Ok(Ok(n)) => String::from_utf8_lossy(&buf[..n]).into_owned(),
            _ => String::new(),
        };
        let first_line = request_text.lines().next().unwrap_or("");
        if let Some(error) = validated_callback_error(first_line, &state) {
            let body = "La connexion Google a échoué. Vous pouvez fermer cette fenêtre et consulter le message dans POS.";
            let response = format!(
                "HTTP/1.1 400 Bad Request\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            let _ = stream.write_all(response.as_bytes()).await;
            let _ = stream.flush().await;
            break Err(error);
        }
        let Some(candidate_code) = validated_callback_code(first_line, &state) else {
            let body = "Retour OAuth invalide. Retournez dans POS et réessayez.";
            let response = format!(
                "HTTP/1.1 400 Bad Request\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            let _ = stream.write_all(response.as_bytes()).await;
            let _ = stream.flush().await;
            continue;
        };
        let html = "<html><head><meta charset=\"utf-8\"></head><body style=\"font-family:sans-serif;text-align:center;padding:48px\"><h2>Connexion terminée</h2><p>Vous pouvez fermer cette fenêtre et retourner dans POS.</p></body></html>";
        let response = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            html.len(),
            html
        );
        let _ = stream.write_all(response.as_bytes()).await;
        let _ = stream.flush().await;
        break Ok(candidate_code);
    }?;
    let mut client = Client::new(config);
    client.exchange_pkce(&code, &verifier_seed).await
}

pub fn spawn_backend(tx: tokio::sync::mpsc::UnboundedSender<Msg>) -> CmdSender {
    let (cmd_tx, mut cmd_rx) = tokio::sync::mpsc::unbounded_channel::<Cmd>();
    std::thread::spawn(move || {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .expect("tokio runtime");
        runtime.block_on(async move {
            let mut client: Option<Client> = None;
            while let Some(cmd) = cmd_rx.recv().await {
                match cmd {
                    Cmd::Configure(config) => {
                        client = Some(Client::new(config));
                    }
                    Cmd::Logout => {
                        if let Some(c) = client.as_mut() {
                            c.clear_session();
                        }
                    }
                    Cmd::GoogleLogin => {
                        let config = client.as_ref().map(|c| c.config().clone());
                        match config {
                            Some(config) => {
                                let task_tx = tx.clone();
                                tokio::spawn(async move {
                                    let result = run_google_pkce(config).await;
                                    let _ = task_tx.send(Msg::GoogleSession(result));
                                });
                            }
                            None => {
                                let _ = tx.send(Msg::GoogleSession(Err(ApiError::Business(
                                    "Configuration Supabase manquante. Ouvrez Paramètres."
                                        .to_string(),
                                ))));
                            }
                        }
                    }
                    Cmd::AdoptSession {
                        access_token,
                        refresh_token,
                    } => {
                        if let Some(c) = client.as_mut() {
                            c.set_tokens(access_token, refresh_token);
                        }
                    }
                    Cmd::RestoreSession(refresh_token) => {
                        let result = match client.as_mut() {
                            Some(c) => {
                                c.set_refresh_token(refresh_token);
                                c.refresh().await
                            }
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::SessionReady(result));
                    }
                    Cmd::Login { email, password } => {
                        let result = match client.as_mut() {
                            Some(c) => c.sign_in(&email, &password).await,
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::SessionReady(result));
                    }
                    Cmd::LoadMemberships { user_id } => {
                        let result = match client.as_mut() {
                            Some(c) => c.load_memberships(&user_id).await,
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::Memberships(result));
                    }
                    Cmd::LoadWorkspace { org_id } => {
                        let result = match client.as_mut() {
                            Some(c) => c.load_workspace(&org_id).await.map(Box::new),
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::Workspace(result));
                    }
                    Cmd::LoadSessionSales { org_id, session_id } => {
                        let result = match client.as_mut() {
                            Some(c) => c.load_session_sales(&org_id, &session_id).await,
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::SessionSales(result));
                    }
                    Cmd::OpenSession {
                        org_id,
                        store_id,
                        register_id,
                        opening_minor,
                        opened_by_name,
                    } => {
                        let result = match client.as_mut() {
                            Some(c) => {
                                c.open_session(
                                    &org_id,
                                    &store_id,
                                    &register_id,
                                    opening_minor,
                                    &opened_by_name,
                                )
                                .await
                            }
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::SessionOpened(result));
                    }
                    Cmd::CloseSession {
                        org_id,
                        session_id,
                        closing_minor,
                    } => {
                        let result = match client.as_mut() {
                            Some(c) => c.close_session(&org_id, &session_id, closing_minor).await,
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::SessionClosed(result));
                    }
                    Cmd::Checkout { org_id, input } => {
                        let result = match client.as_mut() {
                            Some(c) => match finalize_pos_sale(input.clone()) {
                                Ok(preview) => {
                                    let body = build_finalize_sale_body(&FinalizeSaleRequest {
                                        organization_id: input.organization_id.clone(),
                                        store_id: input.store_id.clone(),
                                        warehouse_id: input.warehouse_id.clone(),
                                        register_id: input.register_id.clone(),
                                        session_id: input
                                            .session
                                            .as_ref()
                                            .map(|s| s.id.clone())
                                            .unwrap_or_default(),
                                        idempotency_key: input.idempotency_key.clone(),
                                        payment_method: input.payment_method,
                                        discount_minor: input.discount_minor,
                                        amount_tendered_minor: input.amount_tendered_minor,
                                        customer_name: input
                                            .customer_name
                                            .clone()
                                            .unwrap_or_default(),
                                        items: input
                                            .items
                                            .iter()
                                            .map(|i| (i.product.id.clone(), i.quantity))
                                            .collect(),
                                    });
                                    match c
                                        .finalize_sale(&org_id, body.clone(), &input.idempotency_key)
                                        .await
                                    {
                                        Ok(sale) => Ok(CheckoutOutcome {
                                            preview_sale: preview.sale.clone(),
                                            preview_movements: preview.movements.clone(),
                                            sale,
                                            queued: false,
                                            rpc_body: body,
                                        }),
                                        Err(ApiError::Network(_)) => {
                                            // Revalidate with the offline stock rule before queuing.
                                            let mut offline = input.clone();
                                            offline.is_online = false;
                                            match finalize_pos_sale(offline) {
                                                Ok(local) => Ok(CheckoutOutcome {
                                                    preview_sale: local.sale.clone(),
                                                    preview_movements: local.movements,
                                                    sale: local.sale,
                                                    queued: true,
                                                    rpc_body: body,
                                                }),
                                                Err(err) => Err(ApiError::Business(format!(
                                                    "{} — {}",
                                                    err.code, err.message
                                                ))),
                                            }
                                        },
                                        Err(err) => Err(err),
                                    }
                                }
                                Err(err) => Err(ApiError::Business(format!(
                                    "{} — {}",
                                    err.code, err.message
                                ))),
                            },
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::CheckoutDone { result });
                    }
                    Cmd::SyncPending { items } => {
                        let mut done_keys: Vec<String> = Vec::new();
                        let mut sales: Vec<Sale> = Vec::new();
                        let mut error: Option<String> = None;
                        for item in &items {
                            let org_id = item
                                .rpc_body
                                .pointer("/p_request/organization_id")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .to_string();
                            let result = match client.as_mut() {
                                Some(c) => {
                                    c.finalize_sale(
                                        &org_id,
                                        item.rpc_body.clone(),
                                        &item.idempotency_key,
                                    )
                                    .await
                                }
                                None => Err(ApiError::Business(
                                    "Configuration Supabase manquante. Ouvrez Paramètres."
                                        .to_string(),
                                )),
                            };
                            match result {
                                Ok(sale) => {
                                    done_keys.push(item.idempotency_key.clone());
                                    sales.push(sale);
                                }
                                Err(err) => {
                                    error = Some(err.to_string());
                                    break;
                                }
                            }
                        }
                        let _ = tx.send(Msg::PendingSynced {
                            done_keys,
                            sales,
                            error,
                        });
                    }
                    Cmd::ReloadAfterSale { org_id, session_id } => {
                        let result = match client.as_mut() {
                            Some(c) => {
                                let movements = async {
                                    let rows = c
                                        .get_paged(
                                            "stock_movements",
                                            &[
                                                ("select", "*".to_string()),
                                                ("organization_id", format!("eq.{org_id}")),
                                                ("order", "occurred_at.asc".to_string()),
                                            ],
                                            20000,
                                        )
                                        .await?;
                                    Ok::<_, ApiError>(crate::supabase::parse_movements(&rows))
                                }
                                .await;
                                match movements {
                                    Ok(movements) => {
                                        let sales = match &session_id {
                                            Some(sid) => c
                                                .load_session_sales(&org_id, sid)
                                                .await
                                                .unwrap_or_default(),
                                            None => Vec::new(),
                                        };
                                        Ok((movements, sales))
                                    }
                                    Err(err) => Err(err),
                                }
                            }
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::StockAndSales(result));
                    }
                    Cmd::CreateProduct { body } => {
                        let result = match client.as_mut() {
                            Some(c) => c.create_product(body).await,
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::ProductCreated(result));
                    }
                    Cmd::UpdateProduct { body } => {
                        let result = match client.as_mut() {
                            Some(c) => c.update_product(body).await,
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::ProductUpdated(result));
                    }
                    Cmd::AdjustStock { body } => {
                        let result = match client.as_mut() {
                            Some(c) => c.adjust_stock(body).await,
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::StockAdjusted(result));
                    }
                    Cmd::LoadOrders { org_id, store_ids } => {
                        let result = match client.as_mut() {
                            Some(c) => c.load_orders_workspace(&org_id, &store_ids).await,
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::OrdersLoaded(result));
                    }
                    Cmd::TransitionOrder {
                        order_id,
                        next,
                        note,
                    } => {
                        let result = match client.as_mut() {
                            Some(c) => {
                                c.transition_web_order(&order_id, next, note.as_deref())
                                    .await
                            }
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::OrdersMutation(result));
                    }
                    Cmd::AssignCourier {
                        order_id,
                        courier_uid,
                    } => {
                        let result = match client.as_mut() {
                            Some(c) => c.assign_courier(&order_id, &courier_uid).await,
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::OrdersMutation(result));
                    }
                    Cmd::TransitionDelivery {
                        order_id,
                        next,
                        note,
                    } => {
                        let result = match client.as_mut() {
                            Some(c) => {
                                c.transition_web_delivery(&order_id, next, note.as_deref())
                                    .await
                            }
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::OrdersMutation(result));
                    }
                    Cmd::RecordCod {
                        order_id,
                        amount_minor,
                        recipient_name,
                        otp,
                        strokes,
                        signature_path,
                        idempotency_key,
                    } => {
                        let png_bytes = crate::orders_client::strokes_to_png(&strokes);
                        let device_id = crate::local_store::device_id();
                        let result = match (client.as_mut(), png_bytes) {
                            (Some(c), Some(png_bytes)) => {
                                match c.upload_signature(&signature_path, png_bytes).await {
                                    Ok(()) => {
                                        c.record_cod_collection(
                                            &order_id,
                                            amount_minor,
                                            &recipient_name,
                                            &otp,
                                            &signature_path,
                                            &device_id,
                                            &idempotency_key,
                                        )
                                        .await
                                    }
                                    Err(err) => Err(err),
                                }
                            }
                            (Some(_), None) => Err(ApiError::Business(
                                "La signature du client est obligatoire.".to_string(),
                            )),
                            (None, _) => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::CodRecorded(result));
                    }
                    Cmd::ReconcileCod {
                        org_id,
                        store_id,
                        courier_uid,
                        handed_over_minor,
                        justification,
                        idempotency_key,
                    } => {
                        let result = match client.as_mut() {
                            Some(c) => {
                                c.reconcile_courier_cod(
                                    &org_id,
                                    &store_id,
                                    &courier_uid,
                                    handed_over_minor,
                                    justification,
                                    &idempotency_key,
                                )
                                .await
                            }
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::Reconciled(result));
                    }
                    Cmd::LoadPurchasing { org_id } => {
                        let result = match client.as_mut() {
                            Some(c) => c.load_purchasing(&org_id).await,
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::PurchasingLoaded(result));
                    }
                    Cmd::SupplierCreate { body } => {
                        let result = match client.as_mut() {
                            Some(c) => c.create_supplier(body).await,
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::PurchasingMutation(result));
                    }
                    Cmd::SupplierUpdate { body } => {
                        let result = match client.as_mut() {
                            Some(c) => c.update_supplier(body).await,
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::PurchasingMutation(result));
                    }
                    Cmd::PoCreate { body } => {
                        let result = match client.as_mut() {
                            Some(c) => c.create_purchase_order(body).await,
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::PurchasingMutation(result));
                    }
                    Cmd::PoUpdate { body } => {
                        let result = match client.as_mut() {
                            Some(c) => c.update_purchase_order(body).await,
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::PurchasingMutation(result));
                    }
                    Cmd::PoCancel { body } => {
                        let result = match client.as_mut() {
                            Some(c) => c.cancel_purchase_order(body).await,
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::PurchasingMutation(result));
                    }
                    Cmd::PoReceive { body } => {
                        let result = match client.as_mut() {
                            Some(c) => c.receive_purchase_order(body).await,
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::PurchasingMutation(result));
                    }
                    Cmd::ZoneUpsert {
                        org_id,
                        store_id,
                        draft,
                        actor,
                        now_iso,
                        now_ms,
                    } => {
                        let result = match client.as_mut() {
                            Some(c) => {
                                let loaded = async {
                                    let rows = c
                                        .get_paged(
                                            "delivery_zones",
                                            &[
                                                ("select", "*".to_string()),
                                                ("organization_id", format!("eq.{org_id}")),
                                                ("order", "name.asc".to_string()),
                                            ],
                                            500,
                                        )
                                        .await?;
                                    Ok::<_, ApiError>(crate::orders_client::parse_zones(
                                        &rows,
                                        &org_id,
                                        &[store_id.clone()],
                                    ))
                                }
                                .await;
                                match loaded {
                                    Ok(existing_zones) => {
                                        let core_input = UpsertDeliveryZoneInput {
                                            zone_id: draft.zone_id.clone(),
                                            organization_id: org_id.clone(),
                                            store_id: store_id.clone(),
                                            wilaya: draft.wilaya.clone(),
                                            commune: draft.commune.clone(),
                                            fee_minor: draft.fee_minor,
                                            free_threshold_minor: draft.free_threshold_minor,
                                            min_order_minor: draft.min_order_minor,
                                            estimated_delay_label: draft.estimated_delay_label.clone(),
                                            is_active: draft.is_active,
                                            existing_zones,
                                            actor,
                                            now_iso,
                                            now_ms,
                                        };
                                        match upsert_delivery_zone(core_input) {
                                            Ok(result) => {
                                                let is_generated = draft.zone_id.is_none()
                                                    && result.zone.id.starts_with("zone-");
                                                let payload =
                                                    crate::purchasing_client::ZonePayload {
                                                        zone_id: if is_generated {
                                                            None
                                                        } else {
                                                            Some(result.zone.id.clone())
                                                        },
                                                        wilaya: result.zone.wilaya.clone(),
                                                        commune: result.zone.commune.clone(),
                                                        fee_minor: result.zone.fee_minor,
                                                        free_threshold_minor: result
                                                            .zone
                                                            .free_threshold_minor,
                                                        min_order_minor: result.zone.min_order_minor,
                                                        estimated_delay_label: result
                                                            .zone
                                                            .estimated_delay_label
                                                            .clone(),
                                                        is_active: result.zone.is_active,
                                                    };
                                                let body = crate::purchasing_client::build_upsert_zone_body(
                                                    &org_id, &payload,
                                                );
                                                c.upsert_delivery_zone(body).await
                                            }
                                            Err(err) => Err(ApiError::Business(format!(
                                                "{} — {}",
                                                err.code, err.message
                                            ))),
                                        }
                                    }
                                    Err(err) => Err(err),
                                }
                            }
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::PurchasingMutation(result));
                    }
                    Cmd::MemberUpdate {
                        org_id,
                        member_id,
                        role,
                        is_active,
                        max_discount_bps,
                        max_refund_minor,
                        store_ids,
                        actor,
                        now_iso,
                        now_ms,
                    } => {
                        let result = match client.as_mut() {
                            Some(c) => {
                                match c.load_org_members(&org_id).await {
                                    Ok(members) => {
                                        let target = members.iter().find(|m| m.id == member_id).cloned();
                                        match target {
                                            Some(target) => {
                                                let core_input = UpsertOrganizationMemberInput {
                                                    member_id: Some(member_id.clone()),
                                                    organization_id: org_id.clone(),
                                                    display_name: target.display_name.clone(),
                                                    email: target.email.clone(),
                                                    role,
                                                    store_ids: store_ids.clone(),
                                                    max_discount_bps,
                                                    max_refund_minor,
                                                    is_active,
                                                    existing_members: members,
                                                    actor,
                                                    now_iso,
                                                    now_ms,
                                                };
                                                match upsert_organization_member(core_input) {
                                                    Ok(result) => {
                                                        let body = crate::purchasing_client::build_update_member_body(
                                                            &org_id,
                                                            &member_id,
                                                            result.member.role,
                                                            result.member.is_active,
                                                            result.member.max_discount_bps,
                                                            result.member.max_refund_minor,
                                                            &result.member.store_ids,
                                                            target.updated_at.as_deref(),
                                                            &crate::local_store::gen_uuid_like(),
                                                        );
                                                        c.update_organization_member(body).await
                                                    }
                                                    Err(err) => Err(ApiError::Business(format!(
                                                        "{} — {}",
                                                        err.code, err.message
                                                    ))),
                                                }
                                            }
                                            None => Err(ApiError::Business(
                                                "Membre introuvable.".to_string(),
                                            )),
                                        }
                                    }
                                    Err(err) => Err(err),
                                }
                            }
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::PurchasingMutation(result));
                    }
                    Cmd::LoadStats {
                        org_id,
                        warehouse_id,
                    } => {
                        let result = match client.as_mut() {
                            Some(c) => {
                                let loaded = async {
                                    let ws = c.load_workspace(&org_id).await?;
                                    let store_ids: Vec<String> =
                                        ws.stores.iter().map(|s| s.id.clone()).collect();
                                    let orders_data =
                                        c.load_orders_workspace(&org_id, &store_ids).await?;
                                    let purchasing = c.load_purchasing(&org_id).await?;
                                    Ok::<_, ApiError>((ws, orders_data.orders, purchasing.all_sales))
                                }
                                .await;
                                match loaded {
                                    Ok((ws, orders, all_sales)) => Ok(StatsData {
                                        margin: compute_sales_margin_report(&all_sales, &ws.products),
                                        analytics: compute_product_demand_profit_analytics(
                                            &ws.products,
                                            &ws.movements,
                                            &warehouse_id,
                                            &all_sales,
                                            &orders,
                                        ),
                                    }),
                                    Err(err) => Err(err),
                                }
                            }
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::StatsLoaded(result));
                    }
                    Cmd::WriteTextFile { path, content } => {
                        let result = match std::fs::write(&path, &content) {
                            Ok(()) => Ok(path.display().to_string()),
                            Err(err) => Err(ApiError::Business(format!(
                                "Écriture du fichier impossible : {err}"
                            ))),
                        };
                        let _ = tx.send(Msg::FileWritten(result));
                    }
                    Cmd::LoadLocalState => {
                        let _ = tx.send(Msg::LocalStateLoaded {
                            pending: crate::local_store::load_pending_sales(),
                            returns: crate::local_store::load_returns(),
                        });
                    }
                    Cmd::SavePending { items } => {
                        crate::local_store::save_pending_sales(&items);
                    }
                    Cmd::SaveReturns { items } => {
                        crate::local_store::save_returns(&items);
                    }
                    Cmd::SaveSettings { settings } => {
                        crate::local_store::save_settings(&settings);
                    }
                    Cmd::PersistSession {
                        refresh_token,
                        email,
                    } => {
                        let persist_result =
                            crate::local_store::save_refresh_token(&refresh_token);
                        let _ = tx.send(Msg::RefreshTokenPersisted(persist_result));
                        let mut settings = crate::local_store::load_settings();
                        settings.last_email = email;
                        crate::local_store::save_settings(&settings);
                    }
                    Cmd::ClearToken => {
                        crate::local_store::clear_refresh_token();
                    }
                    Cmd::ReturnCreate { input } => {
                        let result = create_return_request(input).map_err(|err| {
                            ApiError::Business(format!("{} — {}", err.code, err.message))
                        });
                        let _ = tx.send(Msg::ReturnCreated(result));
                    }
                    Cmd::ReturnProcess {
                        input,
                        org_id,
                        store_id,
                        warehouse_id,
                    } => {
                        let result = match process_return_step(input) {
                            Ok(res) => {
                                let mut applied: Vec<StockMovement> = Vec::new();
                                let mut failure: Option<ApiError> = None;
                                for movement in &res.restock_movements {
                                    let body = crate::supabase::build_adjust_stock_body(
                                        &org_id,
                                        &store_id,
                                        &warehouse_id,
                                        &movement.product_id,
                                        movement.delta,
                                        "adjustment",
                                        &movement.idempotency_key,
                                    );
                                    match client.as_mut() {
                                        Some(c) => match c.adjust_stock(body).await {
                                            Ok(server_movement) => applied.push(server_movement),
                                            Err(err) => {
                                                failure = Some(err);
                                                break;
                                            }
                                        },
                                        None => {
                                            failure = Some(ApiError::Business(
                                                "Configuration Supabase manquante."
                                                    .to_string(),
                                            ));
                                            break;
                                        }
                                    }
                                }
                                match failure {
                                    Some(err) => Err(err),
                                    None => {
                                        if res.restock_movements.is_empty() {
                                            Ok((res.updated_return, applied))
                                        } else {
                                            Ok((res.updated_return, applied))
                                        }
                                    }
                                }
                            }
                            Err(err) => Err(ApiError::Business(format!(
                                "{} — {}",
                                err.code, err.message
                            ))),
                        };
                        let _ = tx.send(Msg::ReturnProcessed(result));
                    }
                    Cmd::PrintReceipt { text } => {
                        let settings = crate::local_store::load_settings();
                        let result = match settings.printer_mode.as_str() {
                            "tcp" if !settings.printer_host.trim().is_empty() => {
                                let payload = crate::printer::build_escpos(&text, 42);
                                crate::printer::print_tcp(
                                    settings.printer_host.trim(),
                                    settings.printer_port,
                                    &payload,
                                )
                                .await
                                .map_err(ApiError::Business)
                            }
                            "windows" => {
                                let payload = crate::printer::build_escpos(&text, 42);
                                crate::printer::print_windows(
                                    settings.printer_name.trim(),
                                    &payload,
                                )
                                .map_err(ApiError::Business)
                            }
                            "serial" => {
                                let payload = crate::printer::build_escpos(&text, 42);
                                crate::printer::print_serial(
                                    settings.printer_serial_port.trim(),
                                    settings.printer_baud,
                                    &payload,
                                )
                                .map_err(ApiError::Business)
                            }
                            _ => Err(ApiError::Business(
                                "Aucune imprimante configurée (Paramètres).".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::ReceiptPrinted(result));
                    }
                }
            }
        });
    });
    cmd_tx
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkce_challenge_matches_rfc7636_vector() {
        assert_eq!(
            pkce_challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn authorize_url_encodes_loopback_redirect() {
        let url = build_authorize_url("https://demo.supabase.co/", 54321, "chal-lenge_1", "st ate");
        assert!(url.starts_with("https://demo.supabase.co/auth/v1/authorize?provider=google"));
        assert!(url.contains("code_challenge_method=s256"));
        assert!(url.contains("redirect_to=http%3A%2F%2F127.0.0.1%3A54321%2Fauth%2Fcallback"));
        assert!(url.contains("state=st%20ate"));
    }

    #[test]
    fn oauth_verifier_and_state_use_independent_cryptographic_random_values() {
        let verifier = secure_random_hex_32().expect("secure random verifier");
        let state = secure_random_hex_32().expect("secure random state");
        assert_eq!(verifier.len(), 64);
        assert_eq!(state.len(), 64);
        assert!(verifier.bytes().all(|byte| byte.is_ascii_hexdigit()));
        assert!(state.bytes().all(|byte| byte.is_ascii_hexdigit()));
        assert_ne!(verifier, state);
    }

    #[test]
    fn callback_request_parsing() {
        let parsed =
            parse_callback_request("GET /auth/callback?code=aBc-123&state=xy%20z HTTP/1.1");
        assert_eq!(parsed, Some(("aBc-123".to_string(), "xy z".to_string())));
        assert_eq!(parse_callback_request("GET /favicon.ico HTTP/1.1"), None);
        assert_eq!(
            parse_callback_request("GET /auth/callback?state=s HTTP/1.1"),
            None
        );
        assert_eq!(
            parse_callback_request("GET /other?code=aBc-123&state=xy HTTP/1.1"),
            None
        );
    }

    #[test]
    fn callback_oauth_errors_are_returned_only_for_the_expected_state() {
        let error = validated_callback_error(
            "GET /auth/callback?error=access_denied&error_description=User+cancelled&state=expected HTTP/1.1",
            "expected",
        );
        assert!(matches!(error, Some(ApiError::Business(message))
            if message.contains("access_denied") && message.contains("User cancelled")));
        assert!(validated_callback_error(
            "GET /auth/callback?error=access_denied&state=attacker HTTP/1.1",
            "expected",
        )
        .is_none());
        assert!(validated_callback_error(
            "GET /auth/callback?error=access_denied&state=expected HTTP/1.1",
            "expected",
        )
        .is_some());
    }

    #[test]
    fn callback_requires_the_expected_state() {
        assert_eq!(
            validated_callback_code(
                "GET /auth/callback?code=valid-code&state=expected-state HTTP/1.1",
                "expected-state"
            ),
            Some("valid-code".to_string())
        );
        assert_eq!(
            validated_callback_code(
                "GET /auth/callback?code=attacker&state=wrong HTTP/1.1",
                "expected-state"
            ),
            None
        );
        assert_eq!(
            validated_callback_code("GET /favicon.ico HTTP/1.1", "expected-state"),
            None
        );
    }
}

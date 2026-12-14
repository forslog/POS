#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! POS Windows desktop application ” 100 % native Rust (`egui`/`eframe`).
//!
//! No WebView, no JavaScript: the window is rendered directly, sale
//! rules come from `pos-core`, and data goes through the same Supabase
//! RPCs as the web app (`supabase.rs`). Offline sales are queued
//! locally and replayed with their original idempotency key.
//!
//! Scope of this build: Caisse (with register-session open/close and
//! Z report) and Backoffice product/stock management, for the spaces
//! the signed-in role may access. See `docs/RUST_DESKTOP_MIGRATION.md`.

mod local_store;
mod orders_client;
mod purchasing_client;
mod supabase;
mod ui;
mod ui_orders;
mod ui_purchasing;
mod ui_views;

use eframe::egui;
use local_store::*;
use pos_core::types::*;
use pos_core::*;
use serde_json::Value;
use supabase::{
    build_adjust_stock_body, build_create_product_body, build_finalize_sale_body,
    build_update_product_body, ApiError, AuthSession, Client, ClosedSessionInfo,
    FinalizeSaleRequest, ProductWritePayload, SupabaseConfig, WorkspaceData,
};

// ---------------------------------------------------------------------------
// Backend thread (tokio) <-> UI thread (egui) messaging
// ---------------------------------------------------------------------------

enum Cmd {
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
    Finalize {
        org_id: String,
        body: Value,
        idempotency_key: String,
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
        png_bytes: Vec<u8>,
        signature_path: String,
        device_id: String,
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
        body: Value,
    },
    MemberUpdate {
        body: Value,
    },
    Logout,
}

enum Msg {
    SessionReady(Result<AuthSession, ApiError>),
    Memberships(Result<Vec<OrganizationMember>, ApiError>),
    Workspace(Result<Box<WorkspaceData>, ApiError>),
    SessionSales(Result<Vec<Sale>, ApiError>),
    SessionOpened(Result<RegisterSession, ApiError>),
    SessionClosed(Result<ClosedSessionInfo, ApiError>),
    SaleFinalized {
        result: Result<Sale, ApiError>,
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
    OrdersLoaded(Result<orders_client::OrdersData, ApiError>),
    OrdersMutation(Result<(), ApiError>),
    CodRecorded(Result<orders_client::CodRpcOutcome, ApiError>),
    Reconciled(Result<CourierReconciliation, ApiError>),
    PurchasingLoaded(Result<purchasing_client::PurchasingData, ApiError>),
    PurchasingMutation(Result<(), ApiError>),
}

fn spawn_backend(
    tx: tokio::sync::mpsc::UnboundedSender<Msg>,
) -> tokio::sync::mpsc::UnboundedSender<Cmd> {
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
                    Cmd::Finalize {
                        org_id,
                        body,
                        idempotency_key,
                    } => {
                        let result = match client.as_mut() {
                            Some(c) => c.finalize_sale(&org_id, body, &idempotency_key).await,
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::SaleFinalized { result });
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
                                    Ok::<_, ApiError>(supabase::parse_movements(&rows))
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
                        png_bytes,
                        signature_path,
                        device_id,
                        idempotency_key,
                    } => {
                        let result = match client.as_mut() {
                            Some(c) => match c.upload_signature(&signature_path, png_bytes).await {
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
                            },
                            None => Err(ApiError::Business(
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
                    Cmd::ZoneUpsert { body } => {
                        let result = match client.as_mut() {
                            Some(c) => c.upsert_delivery_zone(body).await,
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::PurchasingMutation(result));
                    }
                    Cmd::MemberUpdate { body } => {
                        let result = match client.as_mut() {
                            Some(c) => c.update_organization_member(body).await,
                            None => Err(ApiError::Business(
                                "Configuration Supabase manquante. Ouvrez Paramètres.".to_string(),
                            )),
                        };
                        let _ = tx.send(Msg::PurchasingMutation(result));
                    }
                }
            }
        });
    });
    cmd_tx
}

// ---------------------------------------------------------------------------
// Config resolution
// ---------------------------------------------------------------------------

fn valid_pair(url: &str, key: &str) -> Option<SupabaseConfig> {
    let config = SupabaseConfig {
        base_url: url.trim().trim_end_matches('/').to_string(),
        publishable_key: key.trim().to_string(),
    };
    if config.is_valid()
        && (config.base_url.starts_with("https://") || config.base_url.starts_with("http://"))
        && !config.base_url.contains("placeholder.supabase.co")
    {
        Some(config)
    } else {
        None
    }
}

fn resolve_config(settings: &Settings) -> Option<SupabaseConfig> {
    let env_pair = match (
        std::env::var("POS_SUPABASE_URL").ok(),
        std::env::var("POS_SUPABASE_PUBLISHABLE_KEY").ok(),
    ) {
        (Some(u), Some(k)) => valid_pair(&u, &k),
        _ => None,
    };
    if let Some(c) = env_pair {
        return Some(c);
    }
    if let Some(c) = valid_pair(&settings.supabase_url, &settings.publishable_key) {
        return Some(c);
    }
    match (
        option_env!("POS_SUPABASE_URL").or_else(|| option_env!("VITE_SUPABASE_URL")),
        option_env!("POS_SUPABASE_PUBLISHABLE_KEY")
            .or_else(|| option_env!("VITE_SUPABASE_PUBLISHABLE_KEY")),
    ) {
        (Some(u), Some(k)) => valid_pair(u, k),
        _ => None,
    }
}

// ---------------------------------------------------------------------------
// App state
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Tab {
    Caisse,
    Backoffice,
    Commandes,
    Livreur,
    Retours,
    Suivi,
    Achats,
    Statistiques,
    Zones,
    Membres,
    RapportZ,
    Parametres,
}

#[derive(Debug, Clone)]
struct CartLine {
    product_id: String,
    quantity: f64,
}

#[derive(Debug, Clone)]
struct CheckoutContext {
    key: String,
    preview: Sale,
    preview_movements: Vec<StockMovement>,
    org_id: String,
    store_id: String,
    register_id: String,
    session_id: String,
    cashier_uid: String,
    cashier_name: String,
    customer_name: String,
}

struct PosApp {
    cmd_tx: tokio::sync::mpsc::UnboundedSender<Cmd>,
    msg_rx: tokio::sync::mpsc::UnboundedReceiver<Msg>,

    settings: Settings,
    config: Option<SupabaseConfig>,
    config_url_input: String,
    config_key_input: String,

    email: String,
    password: String,
    user_id: Option<String>,
    busy: bool,
    error: Option<String>,
    notice: Option<String>,

    memberships: Vec<OrganizationMember>,
    workspace: Option<Box<WorkspaceData>>,
    selected_store: String,
    session_sales: Vec<Sale>,
    pending: Vec<PendingSale>,

    tab: Tab,
    cart: Vec<CartLine>,
    search: String,
    scan: String,
    last_scan: Option<LastScan>,
    discount_input: String,
    tendered_input: String,
    customer_input: String,
    payment: PaymentMethod,
    last_sale: Option<Sale>,
    idem_counter: u64,
    checkout_context: Option<CheckoutContext>,
    rpc_body_pending: Option<Value>,

    opening_cash_input: String,
    closing_cash_input: String,
    confirm_close: bool,
    closed_info: Option<ClosedSessionInfo>,

    // Backoffice product form
    bo_search: String,
    selected_product: Option<String>,
    form_name: String,
    form_sku: String,
    form_barcode: String,
    form_category: String,
    form_unit: String,
    form_price_dzd: String,
    form_cost_dzd: String,
    form_tax_bps: String,
    form_initial_stock: String,
    form_allow_offline: bool,
    adjust_delta_input: String,
    adjust_reason: String,

    // Orders / deliveries / COD / returns (native spaces)
    orders: Vec<WebOrder>,
    collections: Vec<CodCollection>,
    reconciliations: Vec<CourierReconciliation>,
    zones: Vec<DeliveryZone>,
    org_members: Vec<OrganizationMember>,
    returns: Vec<ReturnRecord>,
    selected_order: Option<String>,
    assign_courier_uid: String,
    delivery_note: String,
    failed_reason: String,
    cod_amount_input: String,
    cod_recipient: String,
    cod_otp: String,
    signature_strokes: Vec<Vec<egui::Pos2>>,
    reconcile_courier_uid: String,
    reconcile_handed_input: String,
    reconcile_justification: String,
    tracking_query: String,
    ret_source_type: String,
    ret_source_id: String,
    ret_product_id: String,
    ret_product_name: String,
    ret_qty_input: String,
    ret_reason: String,
    selected_return: Option<String>,

    // Purchasing / stats / zones / members
    suppliers: Vec<Supplier>,
    purchase_orders: Vec<PurchaseOrder>,
    all_sales: Vec<Sale>,
    selected_supplier: Option<String>,
    selected_po: Option<String>,
    sup_name: String,
    sup_contact: String,
    sup_phone: String,
    sup_email: String,
    sup_wilaya: String,
    sup_nif: String,
    sup_active: bool,
    po_supplier_id: String,
    po_product_id: String,
    po_product_name: String,
    po_qty_input: String,
    po_cost_input: String,
    po_note_input: String,
    po_line_qty: std::collections::HashMap<String, String>,
    po_line_ordered: std::collections::HashMap<String, String>,
    po_line_cost: std::collections::HashMap<String, String>,
    po_cancel_reason: String,
    zone_edit_id: Option<String>,
    zone_wilaya: String,
    zone_commune: String,
    zone_fee_input: String,
    zone_free_input: String,
    zone_min_input: String,
    zone_delay: String,
    zone_active: bool,
    memb_sel: Option<String>,
    memb_role: String,
    memb_active: bool,
    memb_discount_input: String,
    memb_refund_input: String,
    memb_store_ids: Vec<String>,
}

fn js_number(value: f64) -> String {
    if value.fract() == 0.0 && value.abs() < 9_007_199_254_740_992.0 {
        format!("{}", value as i64)
    } else {
        format!("{value}")
    }
}

fn parse_dzd_minor(input: &str) -> Option<i64> {
    let trimmed = input.trim().replace('\u{202f}', "").replace(' ', "");
    if trimmed.is_empty() {
        return Some(0);
    }
    let normalized = trimmed.replace(',', ".");
    let value: f64 = normalized.parse().ok()?;
    Some((value * 100.0).round() as i64)
}

fn format_dzd_input(minor: i64) -> String {
    let whole = minor / 100;
    let cents = minor.rem_euclid(100);
    if cents == 0 {
        format!("{whole}")
    } else {
        format!("{whole},{cents:02}")
    }
}

impl PosApp {
    fn new() -> Self {
        let (msg_tx, msg_rx) = tokio::sync::mpsc::unbounded_channel::<Msg>();
        let cmd_tx = spawn_backend(msg_tx);
        let settings = load_settings();
        let config = resolve_config(&settings);
        let refresh_token = load_refresh_token();

        let app = Self {
            cmd_tx,
            msg_rx,
            config_url_input: config
                .as_ref()
                .map(|c| c.base_url.clone())
                .unwrap_or_else(|| settings.supabase_url.clone()),
            config_key_input: config
                .as_ref()
                .map(|c| c.publishable_key.clone())
                .unwrap_or_else(|| settings.publishable_key.clone()),
            settings,
            config: config.clone(),
            email: String::new(),
            password: String::new(),
            user_id: None,
            busy: false,
            error: None,
            notice: None,
            memberships: Vec::new(),
            workspace: None,
            selected_store: String::new(),
            session_sales: Vec::new(),
            pending: load_pending_sales(),
            tab: Tab::Caisse,
            cart: Vec::new(),
            search: String::new(),
            scan: String::new(),
            last_scan: None,
            discount_input: String::new(),
            tendered_input: String::new(),
            customer_input: String::new(),
            payment: PaymentMethod::Cash,
            last_sale: None,
            idem_counter: 1,
            checkout_context: None,
            rpc_body_pending: None,
            opening_cash_input: String::new(),
            closing_cash_input: String::new(),
            confirm_close: false,
            closed_info: None,
            bo_search: String::new(),
            selected_product: None,
            form_name: String::new(),
            form_sku: String::new(),
            form_barcode: String::new(),
            form_category: String::new(),
            form_unit: "pièce".to_string(),
            form_price_dzd: String::new(),
            form_cost_dzd: String::new(),
            form_tax_bps: "1900".to_string(),
            form_initial_stock: String::new(),
            form_allow_offline: true,
            adjust_delta_input: String::new(),
            adjust_reason: "purchase_receipt".to_string(),
            orders: Vec::new(),
            collections: Vec::new(),
            reconciliations: Vec::new(),
            zones: Vec::new(),
            org_members: Vec::new(),
            returns: load_returns(),
            selected_order: None,
            assign_courier_uid: String::new(),
            delivery_note: String::new(),
            failed_reason: String::new(),
            cod_amount_input: String::new(),
            cod_recipient: String::new(),
            cod_otp: String::new(),
            signature_strokes: Vec::new(),
            reconcile_courier_uid: String::new(),
            reconcile_handed_input: String::new(),
            reconcile_justification: String::new(),
            tracking_query: String::new(),
            ret_source_type: "pos_sale".to_string(),
            ret_source_id: String::new(),
            ret_product_id: String::new(),
            ret_product_name: String::new(),
            ret_qty_input: String::new(),
            ret_reason: String::new(),
            selected_return: None,
            suppliers: Vec::new(),
            purchase_orders: Vec::new(),
            all_sales: Vec::new(),
            selected_supplier: None,
            selected_po: None,
            sup_name: String::new(),
            sup_contact: String::new(),
            sup_phone: String::new(),
            sup_email: String::new(),
            sup_wilaya: String::new(),
            sup_nif: String::new(),
            sup_active: true,
            po_supplier_id: String::new(),
            po_product_id: String::new(),
            po_product_name: String::new(),
            po_qty_input: String::new(),
            po_cost_input: String::new(),
            po_note_input: String::new(),
            po_line_qty: std::collections::HashMap::new(),
            po_line_ordered: std::collections::HashMap::new(),
            po_line_cost: std::collections::HashMap::new(),
            po_cancel_reason: String::new(),
            zone_edit_id: None,
            zone_wilaya: String::new(),
            zone_commune: String::new(),
            zone_fee_input: String::new(),
            zone_free_input: String::new(),
            zone_min_input: String::new(),
            zone_delay: String::new(),
            zone_active: true,
            memb_sel: None,
            memb_role: "cashier".to_string(),
            memb_active: true,
            memb_discount_input: String::new(),
            memb_refund_input: String::new(),
            memb_store_ids: Vec::new(),
        };

        let mut app = app;
        app.email = app.settings.last_email.clone();
        if let Some(config) = &config {
            let _ = app.cmd_tx.send(Cmd::Configure(config.clone()));
            if let Some(token) = refresh_token {
                app.busy = true;
                let _ = app.cmd_tx.send(Cmd::RestoreSession(token));
            }
        }
        app
    }

    // -- derived state -----------------------------------------------------

    fn membership(&self) -> Option<&OrganizationMember> {
        self.memberships.first()
    }

    fn actor(&self) -> Option<OrganizationMember> {
        let mut actor = self.membership()?.clone();
        if let Some(ws) = &self.workspace {
            actor.store_ids = ws.stores.iter().map(|s| s.id.clone()).collect();
        }
        Some(actor)
    }

    fn actor_role(&self) -> Option<ActorRole> {
        self.membership().map(|m| ActorRole::from_staff(m.role))
    }

    fn selected_store_data(&self) -> Option<&Store> {
        let ws = self.workspace.as_ref()?;
        ws.stores
            .iter()
            .find(|s| s.id == self.selected_store)
            .or_else(|| ws.stores.first())
    }

    fn open_session(&self) -> Option<RegisterSession> {
        let ws = self.workspace.as_ref()?;
        let store = self.selected_store_data()?;
        ws.sessions
            .iter()
            .find(|s| {
                s.status == RegisterSessionStatus::Open
                    && s.store_id == store.id
                    && s.register_id == store.register_id
            })
            .cloned()
    }

    fn display_session(&self) -> Option<RegisterSession> {
        if let Some(open) = self.open_session() {
            return Some(open);
        }
        let ws = self.workspace.as_ref()?;
        let store = self.selected_store_data()?;
        ws.sessions
            .iter()
            .find(|s| s.store_id == store.id && s.register_id == store.register_id)
            .cloned()
    }

    fn effective_sales(&self) -> Vec<Sale> {
        let mut sales = self.session_sales.clone();
        for pending in &self.pending {
            sales.push(pending.preview.clone());
        }
        sales
    }

    fn stock_of(&self, product_id: &str, warehouse_id: &str) -> f64 {
        match &self.workspace {
            Some(ws) => compute_stock_balance(&ws.movements, warehouse_id, product_id),
            None => 0.0,
        }
    }

    fn product_by_id<'a>(&'a self, id: &str) -> Option<&'a Product> {
        self.workspace
            .as_ref()
            .and_then(|ws| ws.products.iter().find(|p| p.id == id))
    }

    // -- backend send helpers ----------------------------------------------

    fn send(&mut self, cmd: Cmd) {
        self.busy = true;
        let _ = self.cmd_tx.send(cmd);
    }

    fn after_workspace_loaded(&mut self) {
        if let Some(ws) = &self.workspace {
            if self.selected_store.is_empty()
                || !ws.stores.iter().any(|s| s.id == self.selected_store)
            {
                self.selected_store = ws.stores.first().map(|s| s.id.clone()).unwrap_or_default();
            }
        }
        self.refresh_session_sales();
        self.load_orders();
        self.load_purchasing();
    }

    fn load_purchasing(&mut self) {
        if let Some(m) = self.membership().cloned() {
            self.send(Cmd::LoadPurchasing {
                org_id: m.organization_id,
            });
        }
    }

    fn load_orders(&mut self) {
        if let (Some(m), Some(ws)) = (self.membership().cloned(), self.workspace.clone()) {
            let store_ids: Vec<String> = ws.stores.iter().map(|s| s.id.clone()).collect();
            self.send(Cmd::LoadOrders {
                org_id: m.organization_id,
                store_ids,
            });
        }
    }

    fn refresh_session_sales(&mut self) {
        self.session_sales.clear();
        if let (Some(open), Some(m)) = (self.open_session(), self.membership()) {
            let org_id = m.organization_id.clone();
            self.send(Cmd::LoadSessionSales {
                org_id,
                session_id: open.id.clone(),
            });
        }
    }

    fn reload_catalog(&mut self) {
        if let Some(m) = self.membership() {
            let org_id = m.organization_id.clone();
            self.send(Cmd::LoadWorkspace { org_id });
        }
    }

    // -- actions ------------------------------------------------------------

    fn do_login(&mut self) {
        self.error = None;
        self.notice = None;
        let email = self.email.trim().to_string();
        let password = self.password.clone();
        if email.is_empty() || password.is_empty() {
            self.error = Some("Saisissez votre email et votre mot de passe.".to_string());
            return;
        }
        self.send(Cmd::Login { email, password });
    }

    fn save_config_from_inputs(&mut self) {
        let Some(config) = valid_pair(&self.config_url_input, &self.config_key_input) else {
            self.error = Some(
                "Configuration invalide : URL HTTPS du projet Supabase et clé publique (publishable/anon) requises."
                    .to_string(),
            );
            return;
        };
        self.settings.supabase_url = config.base_url.clone();
        self.settings.publishable_key = config.publishable_key.clone();
        save_settings(&self.settings);
        self.config = Some(config.clone());
        // Reset auth state: a new backend config means a fresh login.
        self.user_id = None;
        self.memberships.clear();
        self.workspace = None;
        self.session_sales.clear();
        self.cart.clear();
        clear_refresh_token();
        let _ = self.cmd_tx.send(Cmd::Configure(config));
        self.error = None;
        self.notice = Some("Configuration enregistrée. Connectez-vous.".to_string());
        self.tab = Tab::Parametres;
    }

    fn logout(&mut self) {
        clear_refresh_token();
        let _ = self.cmd_tx.send(Cmd::Logout);
        self.user_id = None;
        self.memberships.clear();
        self.workspace = None;
        self.session_sales.clear();
        self.cart.clear();
        self.password.clear();
        self.error = None;
        self.notice = Some("Déconnecté.".to_string());
    }

    fn add_to_cart(&mut self, product_id: &str) {
        self.error = None;
        if let Some(line) = self.cart.iter_mut().find(|l| l.product_id == product_id) {
            line.quantity += 1.0;
        } else {
            self.cart.push(CartLine {
                product_id: product_id.to_string(),
                quantity: 1.0,
            });
        }
    }

    fn cart_items(&self) -> Vec<FinalizePosSaleItem> {
        self.cart
            .iter()
            .filter_map(|line| {
                self.product_by_id(&line.product_id)
                    .map(|p| FinalizePosSaleItem {
                        product: p.clone(),
                        quantity: line.quantity,
                    })
            })
            .collect()
    }

    fn totals(&self) -> VatBreakdown {
        let items: Vec<VatLineInput> = self
            .cart_items()
            .iter()
            .map(|item| VatLineInput {
                id: item.product.id.clone(),
                unit_price_minor: item.product.unit_price_minor,
                quantity: item.quantity,
                tax_bps: item.product.tax_bps,
            })
            .collect();
        let discount = parse_dzd_minor(&self.discount_input).unwrap_or(0);
        compute_inclusive_vat_breakdown(&items, discount)
    }

    fn handle_scan(&mut self) {
        let raw = self.scan.trim().to_string();
        if raw.is_empty() {
            return;
        }
        let normalized = raw.to_lowercase();
        let matches = |code: &str| code == normalized;
        let now = now_ms();
        let duplicate = self
            .last_scan
            .as_ref()
            .map(|last| matches(&last.code) && (0..120).contains(&(now - last.at_ms)))
            .unwrap_or(false);
        self.scan.clear();
        if duplicate {
            return;
        }
        self.last_scan = Some(LastScan {
            code: normalized,
            at_ms: now,
        });
        let found = self
            .workspace
            .as_ref()
            .and_then(|ws| resolve_product_from_scan(&ws.products, &raw).map(|p| p.id.clone()));
        match found {
            Some(id) => self.add_to_cart(&id),
            None => {
                self.error = Some(format!("Code « {raw} » introuvable ou ambigu."));
            }
        }
    }

    fn checkout(&mut self) {
        self.error = None;
        self.notice = None;
        let Some(membership) = self.membership().cloned() else {
            self.error = Some("Aucun membre connecté.".to_string());
            return;
        };
        let Some(store) = self.selected_store_data().cloned() else {
            self.error = Some("Aucun magasin sélectionné.".to_string());
            return;
        };
        let Some(session) = self.open_session() else {
            self.error = Some("Ouvrez une session de caisse avant d’encaisser.".to_string());
            return;
        };
        if self.cart.is_empty() {
            self.error = Some("Le panier est vide.".to_string());
            return;
        }
        let discount_minor = match parse_dzd_minor(&self.discount_input) {
            Some(v) => v,
            None => {
                self.error = Some("Remise invalide.".to_string());
                return;
            }
        };
        let amount_tendered_minor = if self.payment == PaymentMethod::Cash {
            if self.tendered_input.trim().is_empty() {
                self.error =
                    Some("Montant reçu invalide : saisissez l’argent du client.".to_string());
                return;
            }
            match parse_dzd_minor(&self.tendered_input) {
                Some(v) => v,
                None => {
                    self.error = Some("Montant reçu invalide.".to_string());
                    return;
                }
            }
        } else {
            0
        };

        let actor = match self.actor() {
            Some(a) => a,
            None => {
                self.error = Some("Acteur inconnu.".to_string());
                return;
            }
        };
        let items = self.cart_items();
        if items.is_empty() {
            self.error = Some("Le panier est vide.".to_string());
            return;
        }

        let mut existing = self.effective_sales();
        existing.retain(|s| s.session_id == session.id || s.session_id.is_empty());

        let preview_input = FinalizePosSaleInput {
            sale_id: format!("local-preview-{}-{}", now_ms(), self.idem_counter),
            receipt_number: "TK-LOCAL".to_string(),
            organization_id: membership.organization_id.clone(),
            store_id: store.id.clone(),
            warehouse_id: store.warehouse_id.clone(),
            register_id: store.register_id.clone(),
            session: Some(session.clone()),
            actor: actor.clone(),
            customer_id: None,
            customer_name: if self.customer_input.trim().is_empty() {
                None
            } else {
                Some(self.customer_input.trim().to_string())
            },
            payment_method: self.payment,
            amount_tendered_minor,
            discount_minor,
            items: items.clone(),
            existing_sales: existing,
            stock_movements: self
                .workspace
                .as_ref()
                .map(|ws| ws.movements.clone())
                .unwrap_or_default(),
            is_online: true,
            device_id: "desktop-native-windows".to_string(),
            idempotency_key: String::new(), // preview only; the RPC key is generated below
            now_iso: now_iso_utc(),
        };
        let preview = match finalize_pos_sale(preview_input) {
            Ok(result) => result,
            Err(err) => {
                self.error = Some(format!("{} ” {}", err.code, err.message));
                return;
            }
        };

        let key = format!("rust-native-{}-{}", now_ms(), self.idem_counter);
        self.idem_counter += 1;
        let body = build_finalize_sale_body(&FinalizeSaleRequest {
            organization_id: membership.organization_id.clone(),
            store_id: store.id.clone(),
            warehouse_id: store.warehouse_id.clone(),
            register_id: store.register_id.clone(),
            session_id: session.id.clone(),
            idempotency_key: key.clone(),
            payment_method: self.payment,
            discount_minor,
            amount_tendered_minor,
            customer_name: self.customer_input.trim().to_string(),
            items: items
                .iter()
                .map(|i| (i.product.id.clone(), i.quantity))
                .collect(),
        });

        self.checkout_context = Some(CheckoutContext {
            key: key.clone(),
            preview: preview.sale.clone(),
            preview_movements: preview.movements.clone(),
            org_id: membership.organization_id.clone(),
            store_id: store.id.clone(),
            register_id: store.register_id.clone(),
            session_id: session.id.clone(),
            cashier_uid: membership.auth_user_id.clone(),
            cashier_name: membership.display_name.clone(),
            customer_name: self.customer_input.trim().to_string(),
        });
        self.rpc_body_pending = Some(body.clone());
        self.send(Cmd::Finalize {
            org_id: membership.organization_id.clone(),
            body,
            idempotency_key: key,
        });
    }

    fn sync_pending(&mut self) {
        if self.pending.is_empty() || self.busy {
            return;
        }
        self.error = None;
        self.send(Cmd::SyncPending {
            items: self.pending.clone(),
        });
    }

    fn receipt_text(sale: &Sale) -> String {
        let mut text = format!(
            "POS ” Ticket {}\n{}\n------------------------------\n",
            sale.receipt_number, sale.finalized_at
        );
        for line in &sale.lines {
            text.push_str(&format!(
                "{} × {} ” {}\n",
                js_number(line.quantity),
                line.snapshot_name,
                format_money_dzd(line.line_total_minor)
            ));
        }
        text.push_str("------------------------------\n");
        if sale.discount_minor > 0 {
            text.push_str(&format!(
                "Remise : -{}\n",
                format_money_dzd(sale.discount_minor)
            ));
        }
        text.push_str(&format!(
            "Sous-total : {}\n",
            format_money_dzd(sale.subtotal_minor)
        ));
        text.push_str(&format!(
            "dont TVA : {}\n",
            format_money_dzd(sale.tax_minor)
        ));
        text.push_str(&format!("TOTAL : {}\n", format_money_dzd(sale.total_minor)));
        if sale.payment_method == PaymentMethod::Cash {
            text.push_str(&format!(
                "Reçu : {} ” Monnaie : {}\n",
                format_money_dzd(sale.amount_tendered_minor),
                format_money_dzd(sale.change_due_minor)
            ));
        }
        text
    }

    // -- message handling -----------------------------------------------------

    fn apply_msg(&mut self, msg: Msg) {
        match msg {
            Msg::SessionReady(result) => {
                self.busy = false;
                match result {
                    Ok(session) => {
                        self.user_id = Some(session.user_id.clone());
                        self.settings.last_email = session.email.clone();
                        save_settings(&self.settings);
                        save_refresh_token(&session.refresh_token);
                        self.password.clear();
                        self.error = None;
                        self.send(Cmd::LoadMemberships {
                            user_id: session.user_id,
                        });
                    }
                    Err(err) => {
                        self.error = Some(err.to_string());
                        clear_refresh_token();
                    }
                }
            }
            Msg::Memberships(result) => match result {
                Ok(mut memberships) => {
                    memberships.sort_by(|a, b| a.organization_id.cmp(&b.organization_id));
                    self.memberships = memberships;
                    self.busy = false;
                    if self.memberships.is_empty() {
                        self.error = Some(
                                "Aucun membership actif pour cet utilisateur. Contactez un administrateur."
                                    .to_string(),
                            );
                        self.user_id = None;
                    } else if self.memberships.len() == 1 {
                        let org_id = self.memberships[0].organization_id.clone();
                        self.send(Cmd::LoadWorkspace { org_id });
                    }
                }
                Err(err) => {
                    self.busy = false;
                    self.error = Some(err.to_string());
                }
            },
            Msg::Workspace(result) => {
                self.busy = false;
                match result {
                    Ok(workspace) => {
                        let keep_cart = !self.cart.is_empty();
                        self.workspace = Some(workspace);
                        self.after_workspace_loaded();
                        if !keep_cart {
                            self.cart.clear();
                        }
                        self.notice = Some("Données chargées.".to_string());
                    }
                    Err(err) => {
                        self.error = Some(err.to_string());
                    }
                }
            }
            Msg::SessionSales(result) => {
                self.busy = false;
                match result {
                    Ok(sales) => self.session_sales = sales,
                    Err(err) => self.error = Some(err.to_string()),
                }
            }
            Msg::SessionOpened(result) => {
                self.busy = false;
                match result {
                    Ok(session) => {
                        if let Some(ws) = &mut self.workspace {
                            ws.sessions.insert(0, session.clone());
                        }
                        self.notice = Some("Session de caisse ouverte.".to_string());
                        self.refresh_session_sales();
                    }
                    Err(err) => self.error = Some(err.to_string()),
                }
            }
            Msg::SessionClosed(result) => {
                self.busy = false;
                self.confirm_close = false;
                match result {
                    Ok(info) => {
                        self.closed_info = Some(info.clone());
                        if let Some(ws) = &mut self.workspace {
                            for s in ws.sessions.iter_mut() {
                                if s.status == RegisterSessionStatus::Open {
                                    s.status = RegisterSessionStatus::Closed;
                                    s.closing_cash_minor = Some(info.closing_cash_minor);
                                    s.expected_cash_minor = Some(info.expected_cash_minor);
                                    s.variance_minor = Some(info.variance_minor);
                                    s.closed_at = Some(info.closed_at.clone());
                                }
                            }
                        }
                        self.notice = Some(format!(
                            "Session clôturée. Écart : {}",
                            format_money_dzd(info.variance_minor)
                        ));
                        self.closing_cash_input.clear();
                    }
                    Err(err) => self.error = Some(err.to_string()),
                }
            }
            Msg::SaleFinalized { result } => {
                self.busy = false;
                let context = self.checkout_context.take();
                match result {
                    Ok(mut sale) => {
                        if let Some(ctx) = &context {
                            sale.organization_id = ctx.org_id.clone();
                            sale.store_id = ctx.store_id.clone();
                            sale.register_id = ctx.register_id.clone();
                            sale.session_id = ctx.session_id.clone();
                            sale.cashier_uid = ctx.cashier_uid.clone();
                            sale.cashier_name = ctx.cashier_name.clone();
                            if !ctx.customer_name.is_empty() {
                                sale.customer_name = Some(ctx.customer_name.clone());
                            }
                            self.send(Cmd::ReloadAfterSale {
                                org_id: ctx.org_id.clone(),
                                session_id: Some(ctx.session_id.clone()),
                            });
                        }
                        self.session_sales.push(sale.clone());
                        self.last_sale = Some(sale);
                        self.cart.clear();
                        self.discount_input.clear();
                        self.tendered_input.clear();
                        self.customer_input.clear();
                        self.rpc_body_pending = None;
                        self.notice = Some("Vente enregistrée.".to_string());
                    }
                    Err(ApiError::Network(message)) => {
                        if let Some(ctx) = &context {
                            let pending = PendingSale {
                                idempotency_key: ctx.key.clone(),
                                rpc_body: self.rpc_body_pending.clone().unwrap_or(Value::Null),
                                preview: ctx.preview.clone(),
                                created_at: now_iso_utc(),
                            };
                            self.pending.push(pending);
                            save_pending_sales(&self.pending);
                            if let Some(ws) = &mut self.workspace {
                                ws.movements.extend(ctx.preview_movements.iter().cloned());
                            }
                            self.last_sale = Some(ctx.preview.clone());
                            self.cart.clear();
                            self.discount_input.clear();
                            self.tendered_input.clear();
                            self.customer_input.clear();
                            self.rpc_body_pending = None;
                            self.notice = Some(format!(
                                "Hors ligne ({message}) : vente mise en file, synchronisation au retour du réseau."
                            ));
                        } else {
                            self.error = Some(format!("Réseau : {message}"));
                        }
                    }
                    Err(ApiError::Business(message)) => {
                        self.error = Some(message);
                    }
                }
            }
            Msg::PendingSynced {
                done_keys,
                sales,
                error,
            } => {
                self.busy = false;
                if !done_keys.is_empty() {
                    self.pending
                        .retain(|p| !done_keys.contains(&p.idempotency_key));
                    save_pending_sales(&self.pending);
                    for sale in &sales {
                        self.session_sales.push(sale.clone());
                    }
                    if let Some(last) = sales.last() {
                        self.last_sale = Some(last.clone());
                    }
                    self.reload_catalog();
                }
                if let Some(error) = error {
                    self.error = Some(format!("Synchronisation interrompue : {error}"));
                } else if !done_keys.is_empty() {
                    self.notice = Some("Ventes en attente synchronisées.".to_string());
                }
            }
            Msg::StockAndSales(result) => {
                self.busy = false;
                match result {
                    Ok((movements, sales)) => {
                        if let Some(ws) = &mut self.workspace {
                            ws.movements = movements;
                        }
                        if !sales.is_empty() {
                            self.session_sales = sales;
                        }
                    }
                    Err(err) => self.error = Some(err.to_string()),
                }
            }
            Msg::ProductCreated(result) => {
                self.busy = false;
                match result {
                    Ok(product) => {
                        if let Some(ws) = &mut self.workspace {
                            ws.products.push(product);
                        }
                        self.notice = Some("Produit créé.".to_string());
                        self.clear_product_form();
                        self.reload_catalog();
                    }
                    Err(err) => self.error = Some(err.to_string()),
                }
            }
            Msg::ProductUpdated(result) => {
                self.busy = false;
                match result {
                    Ok(product) => {
                        if let Some(ws) = &mut self.workspace {
                            if let Some(existing) =
                                ws.products.iter_mut().find(|p| p.id == product.id)
                            {
                                *existing = product;
                            }
                        }
                        self.notice = Some("Produit mis à jour.".to_string());
                    }
                    Err(err) => self.error = Some(err.to_string()),
                }
            }
            Msg::StockAdjusted(result) => {
                self.busy = false;
                match result {
                    Ok(movement) => {
                        if let Some(ws) = &mut self.workspace {
                            ws.movements.push(movement);
                        }
                        self.adjust_delta_input.clear();
                        self.notice = Some("Stock ajusté.".to_string());
                    }
                    Err(err) => self.error = Some(err.to_string()),
                }
            }
            Msg::OrdersLoaded(result) => {
                self.busy = false;
                match result {
                    Ok(data) => {
                        self.org_members = data.members;
                        self.orders = data.orders;
                        self.collections = data.collections;
                        self.reconciliations = data.reconciliations;
                        self.zones = data.zones;
                    }
                    Err(err) => self.error = Some(err.to_string()),
                }
            }
            Msg::OrdersMutation(result) => {
                self.busy = false;
                match result {
                    Ok(()) => {
                        self.notice = Some("Commande mise à jour.".to_string());
                        self.load_orders();
                    }
                    Err(err) => self.error = Some(err.to_string()),
                }
            }
            Msg::CodRecorded(result) => {
                self.busy = false;
                match result {
                    Ok(outcome) => {
                        self.collections.insert(0, outcome.collection.clone());
                        if let Some(order) = self
                            .orders
                            .iter_mut()
                            .find(|o| o.id == outcome.collection.order_id)
                        {
                            if let Some(status) = outcome.order_status {
                                order.order_status = status;
                            }
                            if let Some(status) = outcome.delivery_status {
                                order.delivery_status = status;
                            }
                            if let Some(status) = outcome.payment_status {
                                order.payment_status = status;
                            }
                            if let Some(collected) = outcome.cod_collected_minor {
                                order.cod_collected_minor = Some(collected);
                            }
                            order.updated_at = now_iso_utc();
                        }
                        self.cod_otp.clear();
                        self.cod_recipient.clear();
                        self.cod_amount_input.clear();
                        self.signature_strokes.clear();
                        self.notice = Some("Encaissement COD enregistré.".to_string());
                        self.load_orders();
                    }
                    Err(err) => self.error = Some(err.to_string()),
                }
            }
            Msg::Reconciled(result) => {
                self.busy = false;
                match result {
                    Ok(rec) => {
                        self.reconciliations.insert(0, rec);
                        self.reconcile_handed_input.clear();
                        self.reconcile_justification.clear();
                        self.notice = Some("Caisse livreur rapprochée.".to_string());
                        self.load_orders();
                    }
                    Err(err) => self.error = Some(err.to_string()),
                }
            }
            Msg::PurchasingLoaded(result) => {
                self.busy = false;
                match result {
                    Ok(data) => {
                        self.suppliers = data.suppliers;
                        self.purchase_orders = data.purchase_orders;
                        self.all_sales = data.all_sales;
                    }
                    Err(err) => self.error = Some(err.to_string()),
                }
            }
            Msg::PurchasingMutation(result) => {
                self.busy = false;
                match result {
                    Ok(()) => {
                        self.notice = Some("Opération enregistrée.".to_string());
                        self.load_purchasing();
                        self.load_orders();
                        self.reload_catalog();
                    }
                    Err(err) => self.error = Some(err.to_string()),
                }
            }
        }
    }

    fn poll_messages(&mut self, ctx: &egui::Context) {
        let mut got = false;
        while let Ok(msg) = self.msg_rx.try_recv() {
            self.apply_msg(msg);
            got = true;
        }
        if got || self.busy {
            ctx.request_repaint_after(std::time::Duration::from_millis(200));
        }
    }

    // -- product form ---------------------------------------------------------

    fn clear_product_form(&mut self) {
        self.selected_product = None;
        self.form_name.clear();
        self.form_sku.clear();
        self.form_barcode.clear();
        self.form_category.clear();
        self.form_unit = "pièce".to_string();
        self.form_price_dzd.clear();
        self.form_cost_dzd.clear();
        self.form_tax_bps = "1900".to_string();
        self.form_initial_stock.clear();
        self.form_allow_offline = true;
    }

    fn load_product_into_form(&mut self, product_id: &str) {
        let Some(product) = self.product_by_id(product_id).cloned() else {
            return;
        };
        self.selected_product = Some(product.id.clone());
        self.form_name = product.name.clone();
        self.form_sku = product.sku.clone();
        self.form_barcode = product.barcode.clone();
        self.form_category = product.category.clone();
        self.form_unit = product.unit.clone();
        self.form_price_dzd = format_dzd_input(product.unit_price_minor);
        self.form_cost_dzd = format_dzd_input(product.cost_price_minor);
        self.form_tax_bps = product.tax_bps.to_string();
        self.form_initial_stock.clear();
        self.form_allow_offline = product.allow_offline_sale;
    }

    fn product_payload(&self) -> Option<ProductWritePayload> {
        let price = parse_dzd_minor(&self.form_price_dzd)?;
        let cost = parse_dzd_minor(&self.form_cost_dzd).unwrap_or(0);
        let tax_bps: i64 = self.form_tax_bps.trim().parse().ok()?;
        Some(ProductWritePayload {
            sku: self.form_sku.trim().to_string(),
            barcode: self.form_barcode.trim().to_string(),
            name: self.form_name.trim().to_string(),
            category: self.form_category.trim().to_string(),
            description: String::new(),
            unit: if self.form_unit.trim().is_empty() {
                "pièce".to_string()
            } else {
                self.form_unit.trim().to_string()
            },
            unit_price_minor: price,
            cost_price_minor: cost,
            tax_bps,
            image_url: None,
            allow_offline_sale: self.form_allow_offline,
            initial_stock: self
                .form_initial_stock
                .trim()
                .replace(',', ".")
                .parse()
                .unwrap_or(0.0),
        })
    }

    fn submit_product_create(&mut self) {
        let Some(membership) = self.membership().cloned() else {
            return;
        };
        let Some(store) = self.selected_store_data().cloned() else {
            return;
        };
        let Some(payload) = self.product_payload() else {
            self.error = Some("Formulaire produit invalide (prix/TVA).".to_string());
            return;
        };
        if payload.sku.is_empty() || payload.name.is_empty() {
            self.error = Some("SKU et nom sont requis.".to_string());
            return;
        }
        let key = format!("rust-product-{}-{}", now_ms(), self.idem_counter);
        self.idem_counter += 1;
        let body = build_create_product_body(
            &membership.organization_id,
            &store.id,
            &store.warehouse_id,
            &key,
            &payload,
        );
        self.send(Cmd::CreateProduct { body });
    }

    fn submit_product_update(&mut self) {
        let Some(product_id) = self.selected_product.clone() else {
            return;
        };
        let Some(product) = self.product_by_id(&product_id).cloned() else {
            return;
        };
        let Some(membership) = self.membership().cloned() else {
            return;
        };
        let Some(store) = self.selected_store_data().cloned() else {
            return;
        };
        let Some(payload) = self.product_payload() else {
            self.error = Some("Formulaire produit invalide (prix/TVA).".to_string());
            return;
        };
        let body = build_update_product_body(
            &membership.organization_id,
            &store.id,
            &store.warehouse_id,
            &product,
            &payload,
        );
        self.send(Cmd::UpdateProduct { body });
    }

    fn submit_stock_adjust(&mut self) {
        let Some(product_id) = self.selected_product.clone() else {
            self.error = Some("Sélectionnez d’abord un produit.".to_string());
            return;
        };
        let Some(membership) = self.membership().cloned() else {
            return;
        };
        let Some(store) = self.selected_store_data().cloned() else {
            return;
        };
        let delta: f64 = match self.adjust_delta_input.trim().replace(',', ".").parse() {
            Ok(v) => v,
            Err(_) => {
                self.error = Some("Quantité invalide.".to_string());
                return;
            }
        };
        let key = format!("rust-stock-{}-{}", now_ms(), self.idem_counter);
        self.idem_counter += 1;
        let body = build_adjust_stock_body(
            &membership.organization_id,
            &store.id,
            &store.warehouse_id,
            &product_id,
            delta,
            &self.adjust_reason,
            &key,
        );
        self.send(Cmd::AdjustStock { body });
    }
}

fn main() -> eframe::Result<()> {
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_inner_size([1320.0, 840.0])
            .with_title("POS ” Caisse (Rust natif)"),
        ..Default::default()
    };
    eframe::run_native(
        "POS ” Caisse (Rust natif)",
        options,
        Box::new(|_creation_context| Ok(Box::new(PosApp::new()))),
    )
}

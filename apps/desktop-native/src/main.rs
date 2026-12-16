#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! POS Windows desktop application — 100 % native Rust (`egui`/`eframe`).
//!
//! No WebView, no JavaScript: the window is rendered directly, sale
//! rules come from `pos-core`, and data goes through the same Supabase
//! RPCs as the web app (`supabase.rs`). Offline sales are queued
//! locally and replayed with their original idempotency key.
//!
//! Scope of this build: Caisse (with register-session open/close and
//! Z report) and Backoffice product/stock management, for the spaces
//! the signed-in role may access. See `docs/RUST_DESKTOP_MIGRATION.md`.

mod arabic;
mod ui;
mod ui_orders;
mod ui_purchasing;
mod ui_views;

use eframe::egui;
use pos_core::types::*;
use pos_core::*;
use pos_infra::local_store::*;
use pos_infra::protocol::{spawn_backend, Cmd, CmdSender, Msg, MsgReceiver};
use pos_infra::supabase::{
    build_adjust_stock_body, build_create_product_body, build_update_product_body, ApiError,
    AuthSession, ClosedSessionInfo, ProductWritePayload, SupabaseConfig, WorkspaceData,
};

// ---------------------------------------------------------------------------
// Backend thread (tokio) <-> UI thread (egui) messaging
// ---------------------------------------------------------------------------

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
enum Lang {
    Fr,
    En,
    Ar,
}

impl Lang {
    fn from_code(code: &str) -> Self {
        match code.trim().to_lowercase().as_str() {
            "en" => Lang::En,
            "ar" => Lang::Ar,
            _ => Lang::Fr,
        }
    }

    fn code(&self) -> &'static str {
        match self {
            Lang::Fr => "fr",
            Lang::En => "en",
            Lang::Ar => "ar",
        }
    }
}

/// Free translation helper shared by status-label functions.
pub(crate) fn tr(lang: Lang, fr: &str, en: &str, ar: &str) -> String {
    match lang {
        Lang::Fr => fr.to_string(),
        Lang::En => en.to_string(),
        Lang::Ar => arabic::shape_arabic(ar),
    }
}

/// Shapes database text (product/customer/supplier names) for display
/// when it contains Arabic script, whatever the interface language.
pub(crate) fn display_text(s: &str) -> String {
    if s.chars().any(|c| ('\u{0600}'..='\u{06ff}').contains(&c)) {
        arabic::shape_arabic(s)
    } else {
        s.to_string()
    }
}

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
    org_id: String,
    store_id: String,
    register_id: String,
    session_id: String,
    cashier_uid: String,
    cashier_name: String,
    customer_name: String,
}

struct PosApp {
    cmd_tx: CmdSender,
    msg_rx: MsgReceiver,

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
    stats_margin: Option<SalesMarginReport>,
    stats_analytics: Option<ProductDemandProfitAnalytics>,
    stats_key: Option<String>,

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
    printer_mode_input: String,
    printer_host_input: String,
    printer_port_input: String,
    printer_name_input: String,
    printer_serial_input: String,
    printer_baud_input: String,
    lang: Lang,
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
        let (msg_tx, msg_rx) = pos_infra::protocol::msg_channel();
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
            pending: Vec::new(),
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
            returns: Vec::new(),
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
            stats_margin: None,
            stats_analytics: None,
            stats_key: None,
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
            printer_mode_input: String::new(),
            printer_host_input: String::new(),
            printer_port_input: "9100".to_string(),
            printer_name_input: String::new(),
            printer_serial_input: "COM3".to_string(),
            printer_baud_input: "9600".to_string(),
            lang: Lang::Fr,
        };

        let mut app = app;
        app.email = app.settings.last_email.clone();
        app.printer_mode_input = app.settings.printer_mode.clone();
        app.printer_host_input = app.settings.printer_host.clone();
        app.printer_port_input = app.settings.printer_port.to_string();
        app.printer_name_input = app.settings.printer_name.clone();
        app.printer_serial_input = app.settings.printer_serial_port.clone();
        app.printer_baud_input = app.settings.printer_baud.to_string();
        app.lang = Lang::from_code(&app.settings.language.clone());
        let _ = app.cmd_tx.send(Cmd::LoadLocalState);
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

    /// Localized label: French default, English translation, and
    /// Arabic shaped to visual order for egui's renderer.
    pub(crate) fn l(&self, fr: &str, en: &str, ar: &str) -> String {
        tr(self.lang, fr, en, ar)
    }

    fn on_session_ready(&mut self, result: Result<AuthSession, ApiError>, adopt_in_worker: bool) {
        self.busy = false;
        match result {
            Ok(session) => {
                if adopt_in_worker {
                    let _ = self.cmd_tx.send(Cmd::AdoptSession {
                        access_token: session.access_token.clone(),
                        refresh_token: session.refresh_token.clone(),
                    });
                }
                self.user_id = Some(session.user_id.clone());
                self.settings.last_email = session.email.clone();
                let _ = self.cmd_tx.send(Cmd::PersistSession {
                    refresh_token: session.refresh_token.clone(),
                    email: session.email.clone(),
                });
                self.password.clear();
                self.error = None;
                self.send(Cmd::LoadMemberships {
                    user_id: session.user_id,
                });
            }
            Err(err) => {
                self.error = Some(err.to_string());
                let _ = self.cmd_tx.send(Cmd::ClearToken);
            }
        }
    }

    fn do_login(&mut self) {
        self.error = None;
        self.notice = None;
        let email = self.email.trim().to_string();
        let password = self.password.clone();
        if email.is_empty() || password.is_empty() {
            self.error = Some(self.l(
                "Saisissez votre email et votre mot de passe.",
                "Enter your email and password.",
                "أدخل بريدك الإلكتروني وكلمة المرور.",
            ));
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
        let _ = self.cmd_tx.send(Cmd::SaveSettings {
            settings: self.settings.clone(),
        });
        self.config = Some(config.clone());
        // Reset auth state: a new backend config means a fresh login.
        self.user_id = None;
        self.memberships.clear();
        self.workspace = None;
        self.session_sales.clear();
        self.cart.clear();
        let _ = self.cmd_tx.send(Cmd::ClearToken);
        let _ = self.cmd_tx.send(Cmd::Configure(config));
        self.error = None;
        self.notice = Some(self.l(
            "Configuration enregistrée. Connectez-vous.",
            "Configuration saved. Please log in.",
            "تم حفظ التكوين. سجل الدخول.",
        ));
        self.tab = Tab::Parametres;
    }

    fn logout(&mut self) {
        let _ = self.cmd_tx.send(Cmd::ClearToken);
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
                self.error = Some(format!(
                    "{} « {} » {}",
                    self.l("Code", "Code", "الرمز"),
                    raw,
                    self.l(
                        "introuvable ou ambigu",
                        "not found or ambiguous",
                        "غير موجود أو غامض"
                    )
                ));
            }
        }
    }

    fn checkout(&mut self) {
        self.error = None;
        self.notice = None;
        let Some(membership) = self.membership().cloned() else {
            self.error = Some(self.l(
                "Aucun membre connecté.",
                "No member connected.",
                "لا يوجد عضو متصل.",
            ));
            return;
        };
        let Some(store) = self.selected_store_data().cloned() else {
            self.error = Some(self.l(
                "Aucun magasin sélectionné.",
                "No store selected.",
                "لم يتم اختيار متجر.",
            ));
            return;
        };
        let Some(session) = self.open_session() else {
            self.error = Some(self.l(
                "Ouvrez une session de caisse avant d’encaisser.",
                "Open a register session before charging.",
                "افتح جلسة صندوق قبل التحصيل.",
            ));
            return;
        };
        if self.cart.is_empty() {
            self.error = Some(self.l("Le panier est vide.", "Cart is empty.", "السلة فارغة."));
            return;
        }
        let discount_minor = match parse_dzd_minor(&self.discount_input) {
            Some(v) => v,
            None => {
                self.error = Some(self.l("Remise invalide.", "Invalid discount.", "خصم غير صالح."));
                return;
            }
        };
        let amount_tendered_minor = if self.payment == PaymentMethod::Cash {
            if self.tendered_input.trim().is_empty() {
                self.error = Some(self.l(
                    "Montant reçu invalide : saisissez l’argent du client.",
                    "Invalid amount received: enter the customer's money.",
                    "المبلغ المستلم غير صالح: أدخل نقود الزبون.",
                ));
                return;
            }
            match parse_dzd_minor(&self.tendered_input) {
                Some(v) => v,
                None => {
                    self.error = Some(self.l(
                        "Montant reçu invalide.",
                        "Invalid amount received.",
                        "المبلغ المستلم غير صالح.",
                    ));
                    return;
                }
            }
        } else {
            0
        };

        let actor = match self.actor() {
            Some(a) => a,
            None => {
                self.error = Some(self.l("Acteur inconnu.", "Unknown actor.", "فاعل غير معروف."));
                return;
            }
        };
        let items = self.cart_items();
        if items.is_empty() {
            self.error = Some(self.l("Le panier est vide.", "Cart is empty.", "السلة فارغة."));
            return;
        }

        let mut existing = self.effective_sales();
        existing.retain(|s| s.session_id == session.id || s.session_id.is_empty());

        let key = format!("rust-native-{}-{}", now_ms(), self.idem_counter);
        self.idem_counter += 1;

        // The UI only assembles the domain input DTO; validation,
        // preview computation and the RPC run in the backend worker.
        let input = FinalizePosSaleInput {
            sale_id: format!("local-preview-{}-{}", now_ms(), self.idem_counter),
            // Provisional offline reference; the official number comes from the server.
            receipt_number: format!("PROV-{}", key.trim_start_matches("rust-native-")),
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
            items,
            existing_sales: existing,
            stock_movements: self
                .workspace
                .as_ref()
                .map(|ws| ws.movements.clone())
                .unwrap_or_default(),
            is_online: true,
            device_id: "desktop-native-windows".to_string(),
            idempotency_key: key.clone(),
            now_iso: now_iso_utc(),
        };

        self.checkout_context = Some(CheckoutContext {
            key: key.clone(),
            org_id: membership.organization_id.clone(),
            store_id: store.id.clone(),
            register_id: store.register_id.clone(),
            session_id: session.id.clone(),
            cashier_uid: membership.auth_user_id.clone(),
            cashier_name: membership.display_name.clone(),
            customer_name: self.customer_input.trim().to_string(),
        });
        self.send(Cmd::Checkout {
            org_id: membership.organization_id.clone(),
            input,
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

    fn receipt_text(sale: &Sale, lang: Lang) -> String {
        // Printed documents stay in FR/EN; Arabic falls back to French
        // (thermal printers have no Arabic codepage, accents are folded).
        let (ticket, discount, subtotal, vat, tendered, change) = match lang {
            Lang::En => (
                "Receipt",
                "Discount",
                "Subtotal",
                "incl. VAT",
                "Tendered",
                "Change",
            ),
            _ => (
                "Ticket",
                "Remise",
                "Sous-total",
                "dont TVA",
                "Reçu",
                "Monnaie",
            ),
        };
        let mut text = format!(
            "POS - {ticket} {}\n{}\n------------------------------\n",
            sale.receipt_number, sale.finalized_at
        );
        for line in &sale.lines {
            text.push_str(&format!(
                "{} x {} - {}\n",
                js_number(line.quantity),
                line.snapshot_name,
                format_money_dzd(line.line_total_minor)
            ));
        }
        text.push_str("------------------------------\n");
        if sale.discount_minor > 0 {
            text.push_str(&format!(
                "{discount} : -{}\n",
                format_money_dzd(sale.discount_minor)
            ));
        }
        text.push_str(&format!(
            "{subtotal} : {}\n",
            format_money_dzd(sale.subtotal_minor)
        ));
        text.push_str(&format!("{vat} : {}\n", format_money_dzd(sale.tax_minor)));
        text.push_str(&format!("TOTAL : {}\n", format_money_dzd(sale.total_minor)));
        if sale.payment_method == PaymentMethod::Cash {
            text.push_str(&format!(
                "{tendered} : {} - {change} : {}\n",
                format_money_dzd(sale.amount_tendered_minor),
                format_money_dzd(sale.change_due_minor)
            ));
        }
        text
    }

    fn apply_msg(&mut self, msg: Msg) {
        match msg {
            Msg::SessionReady(result) => {
                self.on_session_ready(result, false);
            }
            Msg::GoogleSession(result) => {
                self.on_session_ready(result, true);
            }
            Msg::RefreshTokenPersisted(result) => {
                if let Err(error) = result {
                    self.notice = Some(format!(
                        "Connexion active, mais la session ne sera pas mémorisée sur cet appareil : {error}"
                    ));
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
                        self.notice =
                            Some(self.l("Données chargées.", "Data loaded.", "تم تحميل البيانات."));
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
                        self.notice = Some(self.l(
                            "Session de caisse ouverte.",
                            "Register session opened.",
                            "تم فتح جلسة الصندوق.",
                        ));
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
                            "{} : {}",
                            self.l(
                                "Session clôturée. Écart",
                                "Session closed. Variance",
                                "تم إغلاق الجلسة. الفرق"
                            ),
                            format_money_dzd(info.variance_minor)
                        ));
                        self.closing_cash_input.clear();
                    }
                    Err(err) => self.error = Some(err.to_string()),
                }
            }
            Msg::CheckoutDone { result } => {
                self.busy = false;
                let context = self.checkout_context.take();
                match result {
                    Ok(outcome) if outcome.queued => {
                        if let Some(ctx) = &context {
                            let pending = PendingSale {
                                idempotency_key: ctx.key.clone(),
                                rpc_body: outcome.rpc_body.clone(),
                                preview: outcome.preview_sale.clone(),
                                created_at: now_iso_utc(),
                            };
                            self.pending.push(pending);
                            let _ = self.cmd_tx.send(Cmd::SavePending {
                                items: self.pending.clone(),
                            });
                            if let Some(ws) = &mut self.workspace {
                                ws.movements
                                    .extend(outcome.preview_movements.iter().cloned());
                            }
                            self.last_sale = Some(outcome.preview_sale.clone());
                            self.cart.clear();
                            self.discount_input.clear();
                            self.tendered_input.clear();
                            self.customer_input.clear();
                            self.notice = Some(
                                "Hors ligne : vente mise en file, synchronisation au retour du réseau."
                                    .to_string(),
                            );
                        } else {
                            self.error = Some(self.l(
                                "Réponse de vente invalide.",
                                "Invalid sale response.",
                                "استجابة بيع غير صالحة.",
                            ));
                        }
                    }
                    Ok(outcome) => {
                        let mut sale = outcome.sale;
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
                        self.notice =
                            Some(self.l("Vente enregistrée.", "Sale recorded.", "تم تسجيل البيع."));
                    }
                    Err(err) => {
                        self.error = Some(err.to_string());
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
                    let _ = self.cmd_tx.send(Cmd::SavePending {
                        items: self.pending.clone(),
                    });
                    for sale in &sales {
                        self.session_sales.push(sale.clone());
                    }
                    if let Some(last) = sales.last() {
                        self.last_sale = Some(last.clone());
                    }
                    self.reload_catalog();
                }
                if let Some(error) = error {
                    self.error = Some(format!(
                        "{} : {error}",
                        self.l(
                            "Synchronisation interrompue",
                            "Synchronization interrupted",
                            "توقفت المزامنة"
                        )
                    ));
                } else if !done_keys.is_empty() {
                    self.notice = Some(self.l(
                        "Ventes en attente synchronisées.",
                        "Pending sales synchronized.",
                        "تمت مزامنة المبيعات المعلقة.",
                    ));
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
                        self.notice =
                            Some(self.l("Produit créé.", "Product created.", "تم إنشاء المنتج."));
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
                        self.notice = Some(self.l(
                            "Produit mis à jour.",
                            "Product updated.",
                            "تم تحديث المنتج.",
                        ));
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
                        self.notice =
                            Some(self.l("Stock ajusté.", "Stock adjusted.", "تم تعديل المخزون."));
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
                        self.notice = Some(self.l(
                            "Commande mise à jour.",
                            "Order updated.",
                            "تم تحديث الطلب.",
                        ));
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
                        self.notice = Some(self.l(
                            "Encaissement COD enregistré.",
                            "COD collection recorded.",
                            "تم تسجيل تحصيل COD.",
                        ));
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
                        self.notice = Some(self.l(
                            "Caisse livreur rapprochée.",
                            "Courier cash reconciled.",
                            "تمت تسوية صندوق المندوب.",
                        ));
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
                        self.notice = Some(self.l(
                            "Opération enregistrée.",
                            "Operation saved.",
                            "تم حفظ العملية.",
                        ));
                        self.load_purchasing();
                        self.load_orders();
                        self.reload_catalog();
                    }
                    Err(err) => self.error = Some(err.to_string()),
                }
            }
            Msg::StatsLoaded(result) => {
                self.busy = false;
                match result {
                    Ok(data) => {
                        self.stats_margin = Some(data.margin);
                        self.stats_analytics = Some(data.analytics);
                    }
                    Err(err) => self.error = Some(err.to_string()),
                }
            }
            Msg::FileWritten(result) => {
                self.busy = false;
                match result {
                    Ok(path) => {
                        self.notice = Some(format!(
                            "{} : {path}",
                            self.l("CSV enregistré", "CSV saved", "تم حفظ CSV")
                        ))
                    }
                    Err(err) => self.error = Some(err.to_string()),
                }
            }
            Msg::LocalStateLoaded { pending, returns } => {
                self.pending = pending;
                self.returns = returns;
            }
            Msg::ReturnCreated(result) => {
                self.busy = false;
                match result {
                    Ok(ret) => {
                        self.returns.insert(0, ret);
                        let _ = self.cmd_tx.send(Cmd::SaveReturns {
                            items: self.returns.clone(),
                        });
                        self.ret_reason.clear();
                        self.ret_qty_input.clear();
                        self.notice = Some(self.l(
                            "Demande de retour créée.",
                            "Return request created.",
                            "تم إنشاء طلب المرتجع.",
                        ));
                    }
                    Err(err) => self.error = Some(err.to_string()),
                }
            }
            Msg::ReturnProcessed(result) => {
                self.busy = false;
                match result {
                    Ok((updated, movements)) => {
                        if let Some(existing) = self.returns.iter_mut().find(|r| r.id == updated.id)
                        {
                            *existing = updated;
                        }
                        if let Some(ws) = &mut self.workspace {
                            ws.movements.extend(movements);
                        }
                        let _ = self.cmd_tx.send(Cmd::SaveReturns {
                            items: self.returns.clone(),
                        });
                        self.notice = Some(self.l(
                            "Retour mis à jour.",
                            "Return updated.",
                            "تم تحديث المرتجع.",
                        ));
                    }
                    Err(err) => self.error = Some(err.to_string()),
                }
            }
            Msg::ReceiptPrinted(result) => {
                self.busy = false;
                match result {
                    Ok(()) => {
                        self.notice = Some(self.l(
                            "Ticket envoyé à l’imprimante.",
                            "Receipt sent to printer.",
                            "تم إرسال الإيصال إلى الطابعة.",
                        ))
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
            self.error = Some(self.l(
                "Formulaire produit invalide (prix/TVA).",
                "Invalid product form (price/VAT).",
                "نموذج المنتج غير صالح (السعر/الضريبة).",
            ));
            return;
        };
        if payload.sku.is_empty() || payload.name.is_empty() {
            self.error = Some(self.l(
                "SKU et nom sont requis.",
                "SKU and name are required.",
                "رمز SKU والاسم مطلوبان.",
            ));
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
            self.error = Some(self.l(
                "Formulaire produit invalide (prix/TVA).",
                "Invalid product form (price/VAT).",
                "نموذج المنتج غير صالح (السعر/الضريبة).",
            ));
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
            self.error = Some(self.l(
                "Sélectionnez d’abord un produit.",
                "Select a product first.",
                "اختر منتجًا أولًا.",
            ));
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
                self.error =
                    Some(self.l("Quantité invalide.", "Invalid quantity.", "كمية غير صالحة."));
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
    let icon = image::load_from_memory(include_bytes!("../../../assets/iconbrico.png"))
        .expect("Brico Yaïci application icon must be a valid PNG")
        .into_rgba8();
    let (icon_width, icon_height) = icon.dimensions();
    let icon_data = egui::IconData {
        rgba: icon.into_raw(),
        width: icon_width,
        height: icon_height,
    };
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_inner_size([1320.0, 840.0])
            .with_title("POS — Caisse (Rust natif)")
            .with_icon(std::sync::Arc::new(icon_data)),
        ..Default::default()
    };
    eframe::run_native(
        "POS — Caisse (Rust natif)",
        options,
        Box::new(|creation_context| {
            // Embed Noto Sans Arabic (OFL) as a fallback family so
            // Arabic product names and labels can render glyphs.
            let mut fonts = egui::FontDefinitions::default();
            fonts.font_data.insert(
                "noto_arabic".to_owned(),
                egui::FontData::from_static(include_bytes!(
                    "../assets/fonts/NotoSansArabic-Regular.ttf"
                ))
                .into(),
            );
            fonts.font_data.insert(
                "noto_arabic_bold".to_owned(),
                egui::FontData::from_static(include_bytes!(
                    "../assets/fonts/NotoSansArabic-Bold.ttf"
                ))
                .into(),
            );
            fonts
                .families
                .entry(egui::FontFamily::Proportional)
                .or_default()
                .push("noto_arabic".to_owned());
            fonts
                .families
                .entry(egui::FontFamily::Monospace)
                .or_default()
                .push("noto_arabic".to_owned());
            creation_context.egui_ctx.set_fonts(fonts);
            Ok(Box::new(PosApp::new()))
        }),
    )
}

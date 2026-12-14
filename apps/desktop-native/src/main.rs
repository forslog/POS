#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! POS Windows desktop application — 100 % native Rust (`egui`/`eframe`).
//!
//! No WebView, no JavaScript: the window is rendered directly and all
//! sale rules come from `pos-core` (the Rust port of `src/domain`).
//!
//! Migration milestone 1 (see `docs/RUST_DESKTOP_MIGRATION.md`): the
//! Caisse (point of sale) screen only, running on an explicitly labelled
//! local demo catalog. Connecting Supabase / the embedded local
//! PostgreSQL runtime is milestone 2; the other spaces (Backoffice,
//! Boutique, Livreur, Suivi client) follow afterwards, screen by screen.

use eframe::egui;
use pos_core::types::*;
use pos_core::*;
use std::time::{SystemTime, UNIX_EPOCH};

const ORG_ID: &str = "org-selsebil";
const STORE_ID: &str = "store-alger";
const WAREHOUSE_ID: &str = "wh-alger";
const REGISTER_ID: &str = "reg-alger-1";
const SESSION_ID: &str = "sess-rust-native-1";

#[derive(Debug, Clone)]
struct CartLine {
    product_id: String,
    quantity: f64,
}

struct PosApp {
    catalog: Vec<Product>,
    movements: Vec<StockMovement>,
    sales: Vec<Sale>,
    cart: Vec<CartLine>,
    search: String,
    scan: String,
    last_scan: Option<LastScan>,
    discount_input: String,
    tendered_input: String,
    payment: PaymentMethod,
    actor: OrganizationMember,
    receipt_seq: u32,
    idem_seq: u32,
    pending_idempotency_key: Option<String>,
    status: Option<String>,
    error: Option<String>,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Current UTC time as `YYYY-MM-DDTHH:MM:SSZ` (std-only civil conversion).
fn now_iso_utc() -> String {
    let secs = (now_ms() / 1000).max(0);
    let days = secs.div_euclid(86_400);
    let tod = secs.rem_euclid(86_400);
    let (hour, minute, second) = (tod / 3600, (tod % 3600) / 60, tod % 60);

    // Howard Hinnant's civil-from-days algorithm.
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if month <= 2 { y + 1 } else { y };

    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}Z")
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

fn demo_product(
    id: &str,
    sku: &str,
    barcode: &str,
    name: &str,
    category: &str,
    unit_price_minor: i64,
    tax_bps: i64,
) -> Product {
    Product {
        id: id.to_string(),
        organization_id: ORG_ID.to_string(),
        sku: sku.to_string(),
        barcode: barcode.to_string(),
        name: name.to_string(),
        name_ar: String::new(),
        category: category.to_string(),
        description: String::new(),
        unit: "pièce".to_string(),
        unit_price_minor,
        cost_price_minor: unit_price_minor * 2 / 3,
        tax_bps,
        image_url: None,
        image_license_source: None,
        is_exact_photo: false,
        allow_offline_sale: true,
        is_public: true,
        version: 1,
    }
}

impl PosApp {
    fn new() -> Self {
        // Explicitly labelled demo catalog (milestone 1). Names/prices
        // mirror the TS test fixtures; real data arrives with the
        // Supabase/local-PostgreSQL connection (milestone 2).
        let catalog: Vec<(Product, f64)> = vec![
            (
                demo_product(
                    "prod-faucet-brass",
                    "ROB-LAIT-001",
                    "6130001000011",
                    "Mitigeur Lavabo Laiton",
                    "Robinetterie",
                    1_250_000,
                    1900,
                ),
                25.0,
            ),
            (
                demo_product(
                    "prod-fittings-pack",
                    "RAC-CUIV-015",
                    "6130001000028",
                    "Coffret Raccords Cuivre",
                    "Raccords & Vannes",
                    480_000,
                    1900,
                ),
                40.0,
            ),
            (
                demo_product(
                    "prod-water-heater",
                    "CHAUF-INS-012",
                    "6130001000035",
                    "Chauffe-Eau Instantané 12L",
                    "Chauffe-eau",
                    3_200_000,
                    1900,
                ),
                8.0,
            ),
            (
                demo_product(
                    "prod-pvc-pipe",
                    "PVC-TUY-100",
                    "6130001000042",
                    "Tuyau PVC Ø100 — 4 m",
                    "Évacuation",
                    185_000,
                    1900,
                ),
                120.0,
            ),
            (
                demo_product(
                    "prod-brass-valve",
                    "VAN-LAIT-020",
                    "6130001000059",
                    "Vanne Laiton 3/4\"",
                    "Raccords & Vannes",
                    95_000,
                    900,
                ),
                60.0,
            ),
            (
                demo_product(
                    "prod-silicone",
                    "JOI-SIL-001",
                    "6130001000066",
                    "Joint Silicone Sanitaire",
                    "Étanchéité",
                    45_000,
                    900,
                ),
                200.0,
            ),
        ];

        let movements: Vec<StockMovement> = catalog
            .iter()
            .map(|(product, stock)| StockMovement {
                id: format!("seed-{}", product.id),
                organization_id: ORG_ID.to_string(),
                warehouse_id: WAREHOUSE_ID.to_string(),
                product_id: product.id.clone(),
                delta: *stock,
                reason: StockMovementReason::PurchaseReceipt,
                reference_type: StockReferenceType::Seed,
                reference_id: "seed-demo".to_string(),
                actor_uid: "uid-demo-owner".to_string(),
                idempotency_key: format!("seed-{}-key", product.id),
                created_at: "2026-12-14T08:00:00Z".to_string(),
            })
            .collect();

        Self {
            catalog: catalog.into_iter().map(|(p, _)| p).collect(),
            movements,
            sales: Vec::new(),
            cart: Vec::new(),
            search: String::new(),
            scan: String::new(),
            last_scan: None,
            discount_input: String::new(),
            tendered_input: String::new(),
            payment: PaymentMethod::Cash,
            actor: OrganizationMember {
                id: "mem-rust-cashier".to_string(),
                organization_id: ORG_ID.to_string(),
                auth_user_id: "uid-rust-cashier".to_string(),
                display_name: "Caissier (démo)".to_string(),
                email: "caissier@demo.local".to_string(),
                role: StaffRole::Cashier,
                store_ids: vec![STORE_ID.to_string()],
                max_discount_bps: 500,
                max_refund_minor: 500_000,
                is_active: true,
            },
            receipt_seq: 1,
            idem_seq: 1,
            pending_idempotency_key: None,
            status: None,
            error: None,
        }
    }

    fn product(&self, product_id: &str) -> Option<&Product> {
        self.catalog.iter().find(|p| p.id == product_id)
    }

    fn stock_of(&self, product_id: &str) -> f64 {
        compute_stock_balance(&self.movements, WAREHOUSE_ID, product_id)
    }

    fn add_to_cart(&mut self, product_id: &str) {
        self.error = None;
        self.status = None;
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
                self.product(&line.product_id)
                    .map(|product| FinalizePosSaleItem {
                        product: product.clone(),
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

    fn checkout(&mut self) {
        self.error = None;
        self.status = None;

        let discount_minor = match parse_dzd_minor(&self.discount_input) {
            Some(v) => v,
            None => {
                self.error = Some("Remise invalide : saisissez un montant en DZD.".to_string());
                return;
            }
        };
        let amount_tendered_minor = if self.payment == PaymentMethod::Cash {
            match parse_dzd_minor(&self.tendered_input) {
                Some(v) if !self.tendered_input.trim().is_empty() => v,
                _ => {
                    self.error =
                        Some("Montant reçu invalide : saisissez l’argent du client.".to_string());
                    return;
                }
            }
        } else {
            0
        };

        let idempotency_key = self
            .pending_idempotency_key
            .clone()
            .unwrap_or_else(|| format!("rust-native-sale-{}", self.idem_seq));

        let input = FinalizePosSaleInput {
            sale_id: format!("sale-rust-{:04}", self.receipt_seq),
            receipt_number: format!("TK-RUST-{:04}", self.receipt_seq),
            organization_id: ORG_ID.to_string(),
            store_id: STORE_ID.to_string(),
            warehouse_id: WAREHOUSE_ID.to_string(),
            register_id: REGISTER_ID.to_string(),
            session: Some(RegisterSession {
                id: SESSION_ID.to_string(),
                organization_id: ORG_ID.to_string(),
                store_id: STORE_ID.to_string(),
                register_id: REGISTER_ID.to_string(),
                opened_by_uid: self.actor.auth_user_id.clone(),
                opened_by_name: self.actor.display_name.clone(),
                opening_cash_minor: 2_000_000,
                closing_cash_minor: None,
                expected_cash_minor: None,
                variance_minor: None,
                variance_note: None,
                status: RegisterSessionStatus::Open,
                opened_at: "2026-12-14T08:00:00Z".to_string(),
                closed_at: None,
            }),
            actor: self.actor.clone(),
            customer_id: None,
            customer_name: None,
            payment_method: self.payment,
            amount_tendered_minor,
            discount_minor,
            items: self.cart_items(),
            existing_sales: self.sales.clone(),
            stock_movements: self.movements.clone(),
            is_online: true,
            device_id: "desktop-native-windows".to_string(),
            idempotency_key: idempotency_key.clone(),
            now_iso: now_iso_utc(),
        };

        match finalize_pos_sale(input) {
            Ok(result) => {
                self.pending_idempotency_key = None;
                self.idem_seq += 1;
                self.receipt_seq += 1;
                if !result.replayed {
                    self.movements.extend(result.movements.iter().cloned());
                    self.sales.push(result.sale.clone());
                }
                let change = if result.sale.payment_method == PaymentMethod::Cash {
                    format!(
                        " — monnaie à rendre : {}",
                        format_money_dzd(result.sale.change_due_minor)
                    )
                } else {
                    String::new()
                };
                self.status = Some(format!(
                    "Ticket {} encaissé : {}{}",
                    result.sale.receipt_number,
                    format_money_dzd(result.sale.total_minor),
                    change
                ));
                self.cart.clear();
                self.discount_input.clear();
                self.tendered_input.clear();
            }
            Err(err) => {
                // Keep the same idempotency key so a retry cannot double-sell.
                self.pending_idempotency_key = Some(idempotency_key);
                self.error = Some(format!("{} — {}", err.code, err.message));
            }
        }
    }

    fn handle_scan(&mut self) {
        let raw = self.scan.trim().to_string();
        if raw.is_empty() {
            return;
        }
        let normalized = raw.to_lowercase();
        let now = now_ms();
        if should_ignore_duplicate_scan_burst(self.last_scan.as_ref(), &raw, now, 120) {
            self.scan.clear();
            return;
        }
        self.last_scan = Some(LastScan {
            code: normalized,
            at_ms: now,
        });
        match resolve_product_from_scan(&self.catalog, &raw) {
            Some(product) => {
                let id = product.id.clone();
                self.add_to_cart(&id);
            }
            None => {
                self.error = Some(format!("Code « {raw} » introuvable ou ambigu."));
            }
        }
        self.scan.clear();
    }

    fn filtered_catalog(&self) -> Vec<&Product> {
        let needle = self.search.trim().to_lowercase();
        self.catalog
            .iter()
            .filter(|p| {
                needle.is_empty()
                    || p.name.to_lowercase().contains(&needle)
                    || p.sku.to_lowercase().contains(&needle)
                    || p.barcode.contains(&needle)
                    || p.category.to_lowercase().contains(&needle)
            })
            .collect()
    }
}

impl eframe::App for PosApp {
    fn update(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        egui::TopBottomPanel::top("top_bar").show(ctx, |ui| {
            ui.horizontal(|ui| {
                ui.heading("POS — Caisse");
                ui.label("(application Windows native Rust, aucun WebView)");
                ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                    ui.label(format!("{} vente(s) cette session", self.sales.len()));
                });
            });
            ui.label(
                egui::RichText::new(
                    "Étape 1 de la migration : catalogue de démonstration local. \
                     La connexion Supabase / PostgreSQL local arrive à l’étape 2 \
                     (voir docs/RUST_DESKTOP_MIGRATION.md).",
                )
                .small()
                .color(egui::Color32::from_rgb(160, 100, 0)),
            );
        });

        egui::SidePanel::right("cart_panel")
            .default_width(380.0)
            .show(ctx, |ui| {
                ui.heading("Panier");
                ui.separator();

                if self.cart.is_empty() {
                    ui.label("Le panier est vide. Touchez un produit ou scannez un code-barres.");
                } else {
                    let mut to_remove: Option<usize> = None;
                    egui::ScrollArea::vertical()
                        .max_height(280.0)
                        .show(ui, |ui| {
                            let lines: Vec<(usize, CartLine, String, i64)> = self
                                .cart
                                .iter()
                                .enumerate()
                                .map(|(idx, line)| {
                                    let name = self
                                        .product(&line.product_id)
                                        .map(|p| p.name.clone())
                                        .unwrap_or_else(|| line.product_id.clone());
                                    let total = self
                                        .product(&line.product_id)
                                        .map(|p| {
                                            (p.unit_price_minor as f64 * line.quantity).round()
                                                as i64
                                        })
                                        .unwrap_or(0);
                                    (idx, line.clone(), name, total)
                                })
                                .collect();
                            for (idx, line, name, total) in lines {
                                ui.horizontal(|ui| {
                                    if ui.button("✕").clicked() {
                                        to_remove = Some(idx);
                                    }
                                    ui.vertical(|ui| {
                                        ui.label(egui::RichText::new(name).strong());
                                        ui.label(format_money_dzd(total));
                                    });
                                    ui.with_layout(
                                        egui::Layout::right_to_left(egui::Align::Center),
                                        |ui| {
                                            if ui.button("+").clicked() {
                                                self.cart[idx].quantity += 1.0;
                                            }
                                            ui.label(js_number(self.cart[idx].quantity));
                                            if ui.button("−").clicked() {
                                                if self.cart[idx].quantity > 1.0 {
                                                    self.cart[idx].quantity -= 1.0;
                                                }
                                            }
                                            let _ = line;
                                        },
                                    );
                                });
                                ui.separator();
                            }
                        });
                    if let Some(idx) = to_remove {
                        if idx < self.cart.len() {
                            self.cart.remove(idx);
                        }
                    }
                }

                let totals = self.totals();
                ui.add_space(8.0);
                ui.horizontal(|ui| {
                    ui.label("Remise (DZD) :");
                    ui.add(
                        egui::TextEdit::singleline(&mut self.discount_input).desired_width(90.0),
                    );
                });
                ui.label(format!(
                    "Sous-total : {}",
                    format_money_dzd(totals.subtotal_minor)
                ));
                if totals.applied_discount_minor > 0 {
                    ui.label(format!(
                        "Remise appliquée : -{}",
                        format_money_dzd(totals.applied_discount_minor)
                    ));
                }
                ui.label(format!(
                    " dont TVA incluse : {}",
                    format_money_dzd(totals.tax_minor)
                ));
                ui.heading(format!("Total : {}", format_money_dzd(totals.total_minor)));

                ui.add_space(8.0);
                ui.horizontal(|ui| {
                    ui.label("Paiement :");
                    ui.radio_value(&mut self.payment, PaymentMethod::Cash, "Espèces");
                    ui.radio_value(&mut self.payment, PaymentMethod::Card, "Carte");
                });
                if self.payment == PaymentMethod::Cash {
                    ui.horizontal(|ui| {
                        ui.label("Montant reçu (DZD) :");
                        ui.add(
                            egui::TextEdit::singleline(&mut self.tendered_input)
                                .desired_width(110.0),
                        );
                    });
                }

                ui.add_space(10.0);
                let can_checkout = !self.cart.is_empty();
                if ui
                    .add_enabled(can_checkout, egui::Button::new("Encaisser"))
                    .clicked()
                {
                    self.checkout();
                }
                if ui.button("Vider le panier").clicked() {
                    self.cart.clear();
                    self.discount_input.clear();
                    self.tendered_input.clear();
                    self.error = None;
                    self.status = None;
                }

                if let Some(status) = &self.status {
                    ui.add_space(8.0);
                    ui.label(
                        egui::RichText::new(status).color(egui::Color32::from_rgb(20, 130, 60)),
                    );
                }
                if let Some(error) = &self.error {
                    ui.add_space(8.0);
                    ui.label(
                        egui::RichText::new(error).color(egui::Color32::from_rgb(200, 40, 40)),
                    );
                }
            });

        egui::CentralPanel::default().show(ctx, |ui| {
            ui.horizontal(|ui| {
                ui.label("Recherche :");
                ui.add(
                    egui::TextEdit::singleline(&mut self.search)
                        .hint_text("Nom, SKU, code-barres, catégorie…")
                        .desired_width(320.0),
                );
                ui.label("Scan :");
                let scan_response = ui.add(
                    egui::TextEdit::singleline(&mut self.scan)
                        .hint_text("Code-barres puis Entrée")
                        .desired_width(220.0),
                );
                if scan_response.lost_focus()
                    && ui.ctx().input(|input| input.key_pressed(egui::Key::Enter))
                {
                    self.handle_scan();
                }
            });
            ui.separator();

            let products = self.filtered_catalog();
            if products.is_empty() {
                ui.label("Aucun produit ne correspond à la recherche.");
            }

            let mut clicked: Option<String> = None;
            egui::ScrollArea::vertical().show(ui, |ui| {
                egui::Grid::new("product_grid")
                    .spacing(egui::vec2(10.0, 10.0))
                    .show(ui, |ui| {
                        for (index, product) in products.iter().enumerate() {
                            let stock = self.stock_of(&product.id);
                            let label = format!(
                                "{}\n{}\n{}",
                                product.name,
                                format_money_dzd(product.unit_price_minor),
                                if stock <= 0.0 {
                                    "Rupture".to_string()
                                } else {
                                    format!("Stock : {}", js_number(stock))
                                }
                            );
                            if ui.button(label).clicked() {
                                clicked = Some(product.id.clone());
                            }
                            if (index + 1) % 3 == 0 {
                                ui.end_row();
                            }
                        }
                    });
            });
            if let Some(product_id) = clicked {
                self.add_to_cart(&product_id);
            }
        });
    }
}

fn main() -> eframe::Result<()> {
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_inner_size([1280.0, 800.0])
            .with_title("POS — Caisse (Rust natif)"),
        ..Default::default()
    };
    eframe::run_native(
        "POS — Caisse (Rust natif)",
        options,
        Box::new(|_creation_context| Ok(Box::new(PosApp::new()))),
    )
}

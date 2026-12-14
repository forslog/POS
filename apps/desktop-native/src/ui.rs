//! Login, organisation picker and Caisse screens for the native app.

use crate::*;
use eframe::egui;
use pos_core::types::*;
use pos_core::*;

impl PosApp {
    pub(crate) fn show_login(&mut self, ctx: &egui::Context) {
        let mut do_login = false;
        let mut do_google = false;
        let mut do_save_config = false;
        egui::Window::new(self.l("POS — Connexion", "POS — Log in", "POS — تسجيل الدخول"))
            .collapsible(false)
            .resizable(false)
            .anchor(egui::Align2::CENTER_CENTER, egui::vec2(0.0, 0.0))
            .show(ctx, |ui| {
                ui.set_width(420.0);
                ui.heading(self.l("POS — Caisse", "POS — Checkout", "نقطة البيع"));
                ui.label(self.l("Application windows native Rust (egui, sans WebView).", "Native Windows Rust app (egui, no WebView).", "تطبيق ويندوز أصلي بلغة Rust (egui، بدون WebView)."));
                ui.add_space(8.0);

                if self.config.is_none() {
                    ui.label(egui::RichText::new(self.l("Configuration Supabase requise :", "Supabase configuration required:", "تكوين Supabase مطلوب :")).strong());
                    ui.label(self.l("URL du projet :", "Project URL:", "رابط المشروع :"));
                    ui.add(
                        egui::TextEdit::singleline(&mut self.config_url_input)
                            .desired_width(360.0),
                    );
                    ui.label(self.l("Clé publique (publishable/anon) :", "Public key (publishable/anon):", "المفتاح العام (publishable/anon) :"));
                    ui.add(
                        egui::TextEdit::singleline(&mut self.config_key_input)
                            .password(true)
                            .desired_width(360.0),
                    );
                    if ui.button(self.l("Enregistrer la configuration", "Save configuration", "حفظ التكوين")).clicked() {
                        do_save_config = true;
                    }
                    ui.add_space(8.0);
                } else if let Some(config) = &self.config {
                    ui.label(format!("Supabase : {}", config.base_url));
                }

                ui.label(self.l("Email :", "Email:", "البريد الإلكتروني :"));
                let email_resp =
                    ui.add(egui::TextEdit::singleline(&mut self.email).desired_width(360.0));
                ui.label(self.l("Mot de passe :", "Password:", "كلمة المرور :"));
                let password_resp = ui.add(
                    egui::TextEdit::singleline(&mut self.password)
                        .password(true)
                        .desired_width(360.0),
                );
                let enter = (email_resp.lost_focus() || password_resp.lost_focus())
                    && ui.ctx().input(|input| input.key_pressed(egui::Key::Enter));
                ui.add_space(8.0);
                if ui
                    .add_enabled(!self.busy, egui::Button::new(self.l("Se connecter", "Log in", "تسجيل الدخول")))
                    .clicked()
                    || enter
                {
                    do_login = true;
                }
                if ui
                    .add_enabled(
                        !self.busy && self.config.is_some(),
                        egui::Button::new(self.l("Se connecter avec Google", "Log in with Google", "تسجيل الدخول عبر Google")),
                    )
                    .clicked()
                {
                    do_google = true;
                }
                if self.busy {
                    ui.horizontal(|ui| {
                        ui.spinner();
                        ui.label(self.l("Connexion en cours…", "Connecting…", "جارٍ الاتصال…"));
                    });
                }
                if let Some(error) = &self.error {
                    ui.add_space(6.0);
                    ui.label(
                        egui::RichText::new(error)
                            .color(egui::Color32::from_rgb(200, 40, 40)),
                    );
                }
                if let Some(notice) = &self.notice {
                    ui.add_space(6.0);
                    ui.label(
                        egui::RichText::new(notice)
                            .color(egui::Color32::from_rgb(20, 130, 60)),
                    );
                }
                ui.add_space(6.0);
                ui.label(
                    egui::RichText::new(
                        "Connexion email/mot de passe ou Google (navigateur système, retour automatique). Le jeton de session est conservé dans le gestionnaire d’identifiants windows.",
                    )
                    .small(),
                );
            });
        if do_save_config {
            self.save_config_from_inputs();
        }
        if do_login {
            self.do_login();
        }
        if do_google {
            self.error = None;
            self.notice = None;
            self.send(Cmd::GoogleLogin);
        }
    }

    pub(crate) fn show_org_picker(&mut self, ctx: &egui::Context) {
        let memberships = self.memberships.clone();
        let mut picked: Option<usize> = None;
        egui::Window::new(self.l(
            "Choisir une organisation",
            "Choose an organization",
            "اختيار منظمة",
        ))
        .collapsible(false)
        .resizable(false)
        .anchor(egui::Align2::CENTER_CENTER, egui::vec2(0.0, 0.0))
        .show(ctx, |ui| {
            ui.set_width(420.0);
            ui.label(self.l(
                "Plusieurs organisations sont liées à votre compte :",
                "Multiple organizations are linked to your account:",
                "عدة منظمات مرتبطة بحسابك :",
            ));
            for (idx, m) in memberships.iter().enumerate() {
                let label = format!(
                    "{} — {} ({})",
                    m.display_name,
                    m.organization_id,
                    m.role.as_str()
                );
                if ui.button(label).clicked() {
                    picked = Some(idx);
                }
            }
            if self.busy {
                ui.spinner();
            }
            if let Some(error) = &self.error {
                ui.label(egui::RichText::new(error).color(egui::Color32::from_rgb(200, 40, 40)));
            }
        });
        if let Some(idx) = picked {
            if idx < self.memberships.len() {
                let chosen = self.memberships.remove(idx);
                let org_id = chosen.organization_id.clone();
                self.memberships.insert(0, chosen);
                self.send(Cmd::LoadWorkspace { org_id });
            }
        }
    }

    pub(crate) fn show_loading(&mut self, ctx: &egui::Context) {
        let mut do_logout = false;
        egui::Window::new("POS")
            .collapsible(false)
            .resizable(false)
            .anchor(egui::Align2::CENTER_CENTER, egui::vec2(0.0, 0.0))
            .show(ctx, |ui| {
                ui.horizontal(|ui| {
                    ui.spinner();
                    ui.label(self.l(
                        "Chargement de l’organisation…",
                        "Loading organization…",
                        "جارٍ تحميل المنظمة…",
                    ));
                });
                if let Some(error) = &self.error {
                    ui.label(
                        egui::RichText::new(error).color(egui::Color32::from_rgb(200, 40, 40)),
                    );
                }
                if ui
                    .button(self.l("Se déconnecter", "Log out", "تسجيل الخروج"))
                    .clicked()
                {
                    do_logout = true;
                }
            });
        if do_logout {
            self.logout();
        }
    }

    fn show_session_banner(&mut self, ui: &mut egui::Ui) {
        match self.open_session() {
            Some(session) => {
                ui.label(format!(
                    "{} {} {} — {} : {}",
                    self.l(
                        "Session ouverte par",
                        "Session opened by",
                        "جلسة مفتوحة بواسطة"
                    ),
                    session.opened_by_name,
                    session.opened_at,
                    self.l("fond de caisse", "opening cash", "صندوق النقدية الافتتاحي"),
                    format_money_dzd(session.opening_cash_minor)
                ));
            }
            None => {
                let mut open_clicked = false;
                ui.horizontal(|ui| {
                    ui.label(self.l(
                        "Aucune session ouverte. Fond de caisse (DZD) :",
                        "No open session. Opening cash (DZD):",
                        "لا توجد جلسة مفتوحة. صندوق النقدية الافتتاحي (دج) :",
                    ));
                    ui.add(
                        egui::TextEdit::singleline(&mut self.opening_cash_input)
                            .desired_width(110.0),
                    );
                    if ui
                        .add_enabled(
                            !self.busy,
                            egui::Button::new(self.l(
                                "Ouvrir la caisse",
                                "Open register",
                                "فتح الصندوق",
                            )),
                        )
                        .clicked()
                    {
                        open_clicked = true;
                    }
                });
                if open_clicked {
                    let opening = parse_dzd_minor(&self.opening_cash_input).unwrap_or(0);
                    if let (Some(m), Some(store)) = (
                        self.membership().cloned(),
                        self.selected_store_data().cloned(),
                    ) {
                        self.send(Cmd::OpenSession {
                            org_id: m.organization_id.clone(),
                            store_id: store.id.clone(),
                            register_id: store.register_id.clone(),
                            opening_minor: opening,
                            opened_by_name: m.display_name.clone(),
                        });
                    }
                }
            }
        }
    }

    pub(crate) fn show_caisse(&mut self, ctx: &egui::Context) {
        let mut clicked_product: Option<String> = None;
        let mut checkout = false;
        let mut clear_cart = false;
        let mut sync_now = false;
        let mut inc: Option<usize> = None;
        let mut dec: Option<usize> = None;
        let mut remove: Option<usize> = None;
        let mut copy_receipt = false;
        let mut do_print = false;
        let mut do_scan = false;

        egui::SidePanel::right("cart_panel")
            .default_width(390.0)
            .show(ctx, |ui| {
                ui.heading(self.l("Panier", "Cart", "السلة"));
                self.show_session_banner(ui);
                ui.separator();

                if !self.pending.is_empty() {
                    ui.label(
                        egui::RichText::new(format!(
                            "{} {}",
                            self.pending.len(),
                            self.l(
                                "vente(s) en attente de synchronisation",
                                "sale(s) pending synchronization",
                                "عملية (عمليات) بانتظار المزامنة"
                            )
                        ))
                        .color(egui::Color32::from_rgb(180, 110, 0)),
                    );
                    if ui
                        .add_enabled(
                            !self.busy,
                            egui::Button::new(self.l(
                                "Synchroniser maintenant",
                                "Sync now",
                                "زامن الآن",
                            )),
                        )
                        .clicked()
                    {
                        sync_now = true;
                    }
                }

                if self.cart.is_empty() {
                    ui.label(self.l(
                        "Le panier est vide. Touchez un produit ou scannez un code-barres.",
                        "Cart is empty. Tap a product or scan a barcode.",
                        "السلة فارغة. المس منتجًا أو امسح الباركود.",
                    ));
                } else {
                    let lines: Vec<(usize, String, f64, i64)> = self
                        .cart
                        .iter()
                        .enumerate()
                        .map(|(idx, line)| {
                            let (name, total) = match self.product_by_id(&line.product_id) {
                                Some(p) => (
                                    display_text(&p.name),
                                    (p.unit_price_minor as f64 * line.quantity).round() as i64,
                                ),
                                None => (line.product_id.clone(), 0),
                            };
                            (idx, name, line.quantity, total)
                        })
                        .collect();
                    egui::ScrollArea::vertical()
                        .max_height(240.0)
                        .show(ui, |ui| {
                            for (idx, name, qty, total) in lines {
                                ui.horizontal(|ui| {
                                    if ui.button("✕").clicked() {
                                        remove = Some(idx);
                                    }
                                    ui.vertical(|ui| {
                                        ui.label(egui::RichText::new(name).strong());
                                        ui.label(format_money_dzd(total));
                                    });
                                    ui.with_layout(
                                        egui::Layout::right_to_left(egui::Align::Center),
                                        |ui| {
                                            if ui.button("+").clicked() {
                                                inc = Some(idx);
                                            }
                                            ui.label(js_number(qty));
                                            if ui.button("−").clicked() {
                                                dec = Some(idx);
                                            }
                                        },
                                    );
                                });
                                ui.separator();
                            }
                        });
                }

                let totals = self.totals();
                ui.add_space(6.0);
                ui.horizontal(|ui| {
                    ui.label(self.l(
                        "Client (optionnel) :",
                        "Customer (optional):",
                        "الزبون (اختياري) :",
                    ));
                    ui.add(
                        egui::TextEdit::singleline(&mut self.customer_input).desired_width(150.0),
                    );
                });
                ui.horizontal(|ui| {
                    ui.label(self.l("Remise (DZD) :", "Discount (DZD):", "الخصم (دج) :"));
                    ui.add(
                        egui::TextEdit::singleline(&mut self.discount_input).desired_width(90.0),
                    );
                });
                ui.label(format!(
                    "{} : {}",
                    self.l("Sous-total", "Subtotal", "المجموع الفرعي"),
                    format_money_dzd(totals.subtotal_minor)
                ));
                if totals.applied_discount_minor > 0 {
                    ui.label(format!(
                        "{} : -{}",
                        self.l("Remise appliquée", "Discount applied", "الخصم المطبق"),
                        format_money_dzd(totals.applied_discount_minor)
                    ));
                }
                ui.label(format!(
                    " {} : {}",
                    self.l("dont TVA incluse", "incl. VAT", "منها الضريبة"),
                    format_money_dzd(totals.tax_minor)
                ));
                ui.heading(format!(
                    "{} : {}",
                    self.l("Total", "Total", "المجموع"),
                    format_money_dzd(totals.total_minor)
                ));

                ui.add_space(8.0);
                ui.horizontal(|ui| {
                    ui.label(self.l("Paiement :", "Payment:", "الدفع :"));
                    ui.radio_value(
                        &mut self.payment,
                        PaymentMethod::Cash,
                        tr(self.lang, "Espèces", "Cash", "نقدًا"),
                    );
                    ui.radio_value(
                        &mut self.payment,
                        PaymentMethod::Card,
                        tr(self.lang, "Carte", "Card", "بطاقة"),
                    );
                    ui.radio_value(
                        &mut self.payment,
                        PaymentMethod::Mixed,
                        tr(self.lang, "Mixte", "Mixed", "مختلط"),
                    );
                });
                if self.payment == PaymentMethod::Cash {
                    ui.horizontal(|ui| {
                        ui.label(self.l(
                            "Montant reçu (DZD) :",
                            "Amount received (DZD):",
                            "المبلغ المستلم (دج) :",
                        ));
                        ui.add(
                            egui::TextEdit::singleline(&mut self.tendered_input)
                                .desired_width(110.0),
                        );
                    });
                }

                ui.add_space(10.0);
                let can_checkout =
                    !self.cart.is_empty() && self.open_session().is_some() && !self.busy;
                if ui
                    .add_enabled(
                        can_checkout,
                        egui::Button::new(self.l("Encaisser", "Charge", "تحصيل")),
                    )
                    .clicked()
                {
                    checkout = true;
                }
                if ui
                    .button(self.l("Vider le panier", "Clear cart", "إفراغ السلة"))
                    .clicked()
                {
                    clear_cart = true;
                }

                if let Some(sale) = &self.last_sale {
                    ui.add_space(10.0);
                    ui.separator();
                    ui.label(
                        egui::RichText::new(self.l("Dernier ticket", "Last receipt", "آخر إيصال"))
                            .strong(),
                    );
                    ui.label(format!(
                        "{} {}",
                        self.l("N°", "No.", "رقم"),
                        sale.receipt_number
                    ));
                    ui.label(format!(
                        "{} : {}",
                        self.l("Total", "Total", "المجموع"),
                        format_money_dzd(sale.total_minor)
                    ));
                    if sale.payment_method == PaymentMethod::Cash {
                        ui.label(format!(
                            "{} : {}",
                            self.l("Monnaie à rendre", "Change due", "الباقي المسترجع"),
                            format_money_dzd(sale.change_due_minor)
                        ));
                    }
                    if sale.sync_state == SyncState::PendingServer {
                        ui.label(
                            egui::RichText::new(self.l(
                                "En attente de synchronisation (hors ligne).",
                                "Pending synchronization (offline).",
                                "بانتظار المزامنة (غير متصل).",
                            ))
                            .color(egui::Color32::from_rgb(180, 110, 0)),
                        );
                    }
                    if ui
                        .button(self.l("Copier le ticket", "Copy receipt", "نسخ الإيصال"))
                        .clicked()
                    {
                        copy_receipt = true;
                    }
                    if ui
                        .button(self.l("Imprimer le ticket", "Print receipt", "طباعة الإيصال"))
                        .clicked()
                    {
                        do_print = true;
                    }
                }
            });

        egui::CentralPanel::default().show(ctx, |ui| {
            ui.horizontal(|ui| {
                ui.label(self.l("Recherche :", "Search:", "بحث :"));
                ui.add(
                    egui::TextEdit::singleline(&mut self.search)
                        .hint_text(tr(
                            self.lang,
                            "Nom, SKU, code-barres, catégorie…",
                            "Name, SKU, barcode, category…",
                            "الاسم، رمز SKU، الباركود، الفئة…",
                        ))
                        .desired_width(300.0),
                );
                ui.label(self.l("Scan :", "Scan:", "مسح :"));
                let scan_resp = ui.add(
                    egui::TextEdit::singleline(&mut self.scan)
                        .hint_text(tr(
                            self.lang,
                            "Code-barres puis Entrée",
                            "Barcode then Enter",
                            "الباركود ثم Enter",
                        ))
                        .desired_width(220.0),
                );
                if scan_resp.lost_focus()
                    && ui.ctx().input(|input| input.key_pressed(egui::Key::Enter))
                {
                    do_scan = true;
                }
            });
            ui.separator();

            let warehouse_id = self
                .selected_store_data()
                .map(|s| s.warehouse_id.clone())
                .unwrap_or_default();
            let needle = self.search.trim().to_lowercase();
            let products: Vec<(String, String, i64, f64)> = self
                .workspace
                .as_ref()
                .map(|ws| {
                    ws.products
                        .iter()
                        .filter(|p| {
                            needle.is_empty()
                                || p.name.to_lowercase().contains(&needle)
                                || p.sku.to_lowercase().contains(&needle)
                                || p.barcode.contains(&needle)
                                || p.category.to_lowercase().contains(&needle)
                        })
                        .map(|p| {
                            (
                                p.id.clone(),
                                display_text(&p.name),
                                p.unit_price_minor,
                                self.stock_of(&p.id, &warehouse_id),
                            )
                        })
                        .collect()
                })
                .unwrap_or_default();

            if products.is_empty() {
                ui.label(self.l(
                    "Aucun produit dans le catalogue de ce magasin.",
                    "No products in this store catalog.",
                    "لا توجد منتجات في كتالوج هذا المتجر.",
                ));
            }
            egui::ScrollArea::vertical().show(ui, |ui| {
                egui::Grid::new("product_grid")
                    .spacing(egui::vec2(10.0, 10.0))
                    .show(ui, |ui| {
                        for (index, (id, name, price, stock)) in products.iter().enumerate() {
                            let stock_label = if *stock <= 0.0 {
                                self.l("Rupture", "Out of stock", "نفد من المخزون")
                            } else {
                                format!(
                                    "{} : {}",
                                    self.l("Stock", "Stock", "المخزون"),
                                    js_number(*stock)
                                )
                            };
                            let label =
                                format!("{name}\n{}\n{stock_label}", format_money_dzd(*price));
                            if ui.button(label).clicked() {
                                clicked_product = Some(id.clone());
                            }
                            if (index + 1) % 3 == 0 {
                                ui.end_row();
                            }
                        }
                    });
            });
        });

        if do_scan {
            self.handle_scan();
        }
        if let Some(idx) = inc {
            if idx < self.cart.len() {
                self.cart[idx].quantity += 1.0;
            }
        }
        if let Some(idx) = dec {
            if idx < self.cart.len() && self.cart[idx].quantity > 1.0 {
                self.cart[idx].quantity -= 1.0;
            }
        }
        if let Some(idx) = remove {
            if idx < self.cart.len() {
                self.cart.remove(idx);
            }
        }
        if clear_cart {
            self.cart.clear();
            self.discount_input.clear();
            self.tendered_input.clear();
            self.customer_input.clear();
            self.error = None;
        }
        if sync_now {
            self.sync_pending();
        }
        if copy_receipt {
            if let Some(sale) = &self.last_sale {
                ctx.copy_text(Self::receipt_text(sale, self.lang));
                self.notice = Some(self.l(
                    "Ticket copié dans le presse-papiers.",
                    "Receipt copied to clipboard.",
                    "تم نسخ الإيصال إلى الحافظة.",
                ));
            }
        }
        if do_print {
            if let Some(sale) = &self.last_sale {
                let text = Self::receipt_text(sale, self.lang);
                self.send(Cmd::PrintReceipt { text });
            }
        }
        if let Some(id) = clicked_product {
            self.add_to_cart(&id);
        }
        if checkout {
            self.checkout();
        }
    }
}

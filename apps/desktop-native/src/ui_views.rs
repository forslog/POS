//! Backoffice, Z report, settings screens and the top-level `App` impl.

use crate::*;
use eframe::egui;
use pos_core::types::*;
use pos_core::*;

impl PosApp {
    pub(crate) fn show_backoffice(&mut self, ctx: &egui::Context) {
        let actor = self.actor();
        let can_manage = actor
            .as_ref()
            .map(|a| has_permission(Some(a), Permission::ProductsManage))
            .unwrap_or(false);
        let can_adjust = actor
            .as_ref()
            .map(|a| has_permission(Some(a), Permission::StockAdjust))
            .unwrap_or(false);

        let mut select_id: Option<String> = None;
        let mut do_create = false;
        let mut do_update = false;
        let mut do_adjust = false;
        let mut do_new = false;

        let warehouse_id = self
            .selected_store_data()
            .map(|s| s.warehouse_id.clone())
            .unwrap_or_default();
        let needle = self.bo_search.trim().to_lowercase();
        let rows: Vec<(String, String, String, i64, f64)> = self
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
                    })
                    .map(|p| {
                        (
                            p.id.clone(),
                            display_text(&p.name),
                            p.sku.clone(),
                            p.unit_price_minor,
                            self.stock_of(&p.id, &warehouse_id),
                        )
                    })
                    .collect()
            })
            .unwrap_or_default();

        egui::SidePanel::left("bo_products")
            .default_width(430.0)
            .show(ctx, |ui| {
                ui.heading(self.l("Produits", "Products", "المنتجات"));
                ui.add(
                    egui::TextEdit::singleline(&mut self.bo_search)
                        .hint_text(tr(self.lang, "Rechercher…", "Search…", "بحث…"))
                        .desired_width(380.0),
                );
                egui::ScrollArea::vertical().show(ui, |ui| {
                    for (id, name, sku, price, stock) in &rows {
                        let selected = self.selected_product.as_deref() == Some(id.as_str());
                        let label = format!(
                            "{name} ({sku}) — {} — stock {}",
                            format_money_dzd(*price),
                            js_number(*stock)
                        );
                        if ui.selectable_label(selected, label).clicked() {
                            select_id = Some(id.clone());
                        }
                    }
                });
            });

        egui::CentralPanel::default().show(ctx, |ui| {
            ui.heading(self.l("Fiche produit", "Product details", "بطاقة المنتج"));
            if !can_manage {
                ui.label("Votre rôle ne permet pas de modifier le catalogue (products.manage).");
            }
            let is_new = self.selected_product.is_none();
            ui.horizontal(|ui| {
                ui.label(self.l("Nom :", "Name:", "الاسم :"));
                ui.add(egui::TextEdit::singleline(&mut self.form_name).desired_width(320.0));
            });
            ui.horizontal(|ui| {
                ui.label(self.l("SKU :", "SKU:", "رمز SKU :"));
                ui.add(egui::TextEdit::singleline(&mut self.form_sku).desired_width(200.0));
                ui.label(self.l("Code-barres :", "Barcode:", "الباركود :"));
                ui.add(egui::TextEdit::singleline(&mut self.form_barcode).desired_width(180.0));
            });
            ui.horizontal(|ui| {
                ui.label(self.l("Catégorie :", "Category:", "الفئة :"));
                ui.add(egui::TextEdit::singleline(&mut self.form_category).desired_width(200.0));
                ui.label(self.l("Unité :", "Unit:", "الوحدة :"));
                ui.add(egui::TextEdit::singleline(&mut self.form_unit).desired_width(100.0));
            });
            ui.horizontal(|ui| {
                ui.label(self.l(
                    "Prix de vente (DZD) :",
                    "Sale price (DZD):",
                    "سعر البيع (دج) :",
                ));
                ui.add(egui::TextEdit::singleline(&mut self.form_price_dzd).desired_width(120.0));
                ui.label(self.l("Coût (DZD) :", "Cost (DZD):", "التكلفة (دج) :"));
                ui.add(egui::TextEdit::singleline(&mut self.form_cost_dzd).desired_width(120.0));
                ui.label(self.l("TVA (bps) :", "VAT (bps):", "الضريبة (bps) :"));
                ui.add(egui::TextEdit::singleline(&mut self.form_tax_bps).desired_width(70.0));
            });
            ui.horizontal(|ui| {
                if is_new {
                    ui.label(self.l("Stock initial :", "Initial stock:", "المخزون الأولي :"));
                    ui.add(
                        egui::TextEdit::singleline(&mut self.form_initial_stock)
                            .desired_width(90.0),
                    );
                }
                ui.checkbox(&mut self.form_allow_offline, "Vente hors ligne autorisée");
            });
            ui.add_space(8.0);
            ui.horizontal(|ui| {
                if ui.button(self.l("Nouveau", "New", "جديد")).clicked() {
                    do_new = true;
                }
                if ui
                    .add_enabled(
                        can_manage && !self.busy && is_new,
                        egui::Button::new(self.l("Créer", "Create", "إنشاء")),
                    )
                    .clicked()
                {
                    do_create = true;
                }
                if ui
                    .add_enabled(
                        can_manage && !self.busy && !is_new,
                        egui::Button::new(self.l("Enregistrer", "Save", "حفظ")),
                    )
                    .clicked()
                {
                    do_update = true;
                }
            });

            ui.add_space(14.0);
            ui.separator();
            ui.heading(self.l("Ajustement de stock", "Stock adjustment", "تعديل المخزون"));
            if !can_adjust {
                ui.label("Votre rôle ne permet pas d’ajuster le stock (stock.adjust).");
            }
            ui.horizontal(|ui| {
                ui.label(self.l("Variation (+/-) :", "Variation (+/-):", "التغيير (+/-) :"));
                ui.add(
                    egui::TextEdit::singleline(&mut self.adjust_delta_input)
                        .hint_text(tr(
                            self.lang,
                            "ex. 12 ou -3",
                            "e.g. 12 or -3",
                            "مثال 12 أو -3",
                        ))
                        .desired_width(110.0),
                );
                egui::ComboBox::from_label(self.l("Motif", "Reason", "السبب"))
                    .selected_text(&self.adjust_reason)
                    .show_ui(ui, |ui| {
                        ui.selectable_value(
                            &mut self.adjust_reason,
                            "purchase_receipt".to_string(),
                            "Réception d’achat",
                        );
                        ui.selectable_value(
                            &mut self.adjust_reason,
                            "adjustment".to_string(),
                            "Ajustement / inventaire",
                        );
                    });
            });
            if ui
                .add_enabled(
                    can_adjust && !self.busy && self.selected_product.is_some(),
                    egui::Button::new(self.l(
                        "Appliquer l’ajustement",
                        "Apply adjustment",
                        "تطبيق التعديل",
                    )),
                )
                .clicked()
            {
                do_adjust = true;
            }
        });

        if let Some(id) = select_id {
            self.load_product_into_form(&id);
        }
        if do_new {
            self.clear_product_form();
        }
        if do_create {
            self.submit_product_create();
        }
        if do_update {
            self.submit_product_update();
        }
        if do_adjust {
            self.submit_stock_adjust();
        }
    }

    pub(crate) fn show_z_report(&mut self, ctx: &egui::Context) {
        let mut do_close = false;
        let mut do_print_z = false;
        let session = self.display_session();
        let sales = self.effective_sales();
        let z_text: Option<String> = session.as_ref().map(|s| {
            let r = compute_session_z_report(s, &sales);
            // Printed document: FR/EN templates (Arabic falls back to FR).
            let template = match self.lang {
                Lang::En => "Z REPORT\nSession {}\nRegister {}\nOpened by {}\n{} \nTickets: {}\nOpening cash: {}\nTotal incl. VAT: {}\nDiscounts: {}\nVAT: {}\nNet excl. VAT: {}\nCash: {}\nCard: {}\nMixed: {}\nExpected cash: {}\nStatus: {}",
                _ => "RAPPORT Z\nSession {}\nCaisse {}\nOuverte par {}\n{} \nTickets: {}\nFond de caisse: {}\nTotal TTC: {}\nRemises: {}\nTVA: {}\nNet HT: {}\nEspeces: {}\nCarte: {}\nMixte: {}\nEspeces attendues: {}\nStatut: {}",
            };
            let mut text = template.to_string();
            let values: Vec<String> = vec![
                r.session_id.clone(),
                r.register_id.clone(),
                r.opened_by_name.clone(),
                r.opened_at.clone(),
                r.ticket_count.to_string(),
                format_money_dzd(r.opening_cash_minor),
                format_money_dzd(r.gross_ttc_minor),
                format_money_dzd(r.discount_minor),
                format_money_dzd(r.vat_minor),
                format_money_dzd(r.net_ht_minor),
                format_money_dzd(r.cash_sales_minor),
                format_money_dzd(r.card_sales_minor),
                format_money_dzd(r.mixed_sales_minor),
                format_money_dzd(r.expected_cash_minor),
                r.status.clone(),
            ];
            for value in &values {
                text = text.replacen("{}", value, 1);
            }
            text
        });
        egui::CentralPanel::default().show(ctx, |ui| {
            ui.heading(self.l(
                "Rapport Z — Session de caisse",
                "Z report — Register session",
                "تقرير Z — جلسة الصندوق",
            ));
            let Some(session) = &session else {
                ui.label(self.l(
                    "Aucune session pour ce magasin.",
                    "No session for this store.",
                    "لا توجد جلسة لهذا المتجر.",
                ));
                return;
            };
            let report = compute_session_z_report(session, &sales);
            let is_open = session.status == RegisterSessionStatus::Open;

            egui::Grid::new("z_grid")
                .num_columns(2)
                .spacing(egui::vec2(24.0, 4.0))
                .show(ui, |ui| {
                    let mut row = |label: &str, value: String| {
                        ui.label(label);
                        ui.label(value);
                        ui.end_row();
                    };
                    row(
                        &self.l("Session", "Session", "الجلسة"),
                        report.session_id.clone(),
                    );
                    row(
                        &self.l("Caisse", "Register", "الصندوق"),
                        report.register_id.clone(),
                    );
                    row(
                        &self.l("Ouverte par", "Opened by", "فتحه"),
                        report.opened_by_name.clone(),
                    );
                    row(
                        &self.l("Ouverte le", "Opened on", "تاريخ الفتح"),
                        report.opened_at.clone(),
                    );
                    row(&self.l("Statut", "Status", "الحالة"), report.status.clone());
                    row(
                        &self.l("Tickets", "Receipts", "الإيصالات"),
                        report.ticket_count.to_string(),
                    );
                    row(
                        "Fond de caisse",
                        format_money_dzd(report.opening_cash_minor),
                    );
                    row(
                        &self.l("Total TTC", "Total (incl. VAT)", "المجموع مع الضريبة"),
                        format_money_dzd(report.gross_ttc_minor),
                    );
                    row(
                        &self.l("Remises", "Discounts", "الخصومات"),
                        format_money_dzd(report.discount_minor),
                    );
                    row(
                        &self.l("TVA incluse", "VAT included", "منها الضريبة"),
                        format_money_dzd(report.vat_minor),
                    );
                    row(
                        &self.l("Net HT", "Net excl. VAT", "الصافي دون ضريبة"),
                        format_money_dzd(report.net_ht_minor),
                    );
                    row(
                        &self.l("Ventes espèces", "Cash sales", "مبيعات نقدية"),
                        format_money_dzd(report.cash_sales_minor),
                    );
                    row(
                        &self.l("Ventes carte", "Card sales", "مبيعات بالبطاقة"),
                        format_money_dzd(report.card_sales_minor),
                    );
                    row(
                        &self.l("Ventes mixtes", "Mixed sales", "مبيعات مختلطة"),
                        format_money_dzd(report.mixed_sales_minor),
                    );
                    row(
                        "Espèces attendues",
                        format_money_dzd(report.expected_cash_minor),
                    );
                    if let Some(counted) = report.counted_cash_minor {
                        row(
                            &self.l("Espèces comptées", "Counted cash", "النقدية المعدودة"),
                            format_money_dzd(counted),
                        );
                        row(
                            &self.l("Écart", "Variance", "الفرق"),
                            format_money_dzd(report.variance_minor),
                        );
                    }
                });

            if ui
                .button(self.l("Imprimer le rapport Z", "Print Z report", "طباعة تقرير Z"))
                .clicked()
            {
                do_print_z = true;
            }

            if is_open {
                ui.add_space(12.0);
                ui.horizontal(|ui| {
                    ui.label(self.l(
                        "Espèces comptées à la clôture (DZD) :",
                        "Cash counted at closing (DZD):",
                        "النقدية المعدودة عند الإغلاق (دج) :",
                    ));
                    ui.add(
                        egui::TextEdit::singleline(&mut self.closing_cash_input)
                            .desired_width(120.0),
                    );
                });
                if !self.confirm_close {
                    if ui
                        .add_enabled(
                            !self.busy,
                            egui::Button::new(self.l(
                                "Clôturer la session",
                                "Close session",
                                "إغلاق الجلسة",
                            )),
                        )
                        .clicked()
                    {
                        self.confirm_close = true;
                    }
                } else {
                    let closing = parse_dzd_minor(&self.closing_cash_input).unwrap_or(0);
                    ui.label(
                        self.l(
                            "Confirmer la clôture avec {} comptés ? Écart attendu : {}.",
                            "Confirm closing with {} counted? Expected variance: {}.",
                            "تأكيد الإغلاق بمبلغ {} معدود؟ الفرق المتوقع: {}.",
                        )
                        .replacen("{}", &format_money_dzd(closing), 1)
                        .replacen(
                            "{}",
                            &format_money_dzd(closing - report.expected_cash_minor),
                            1,
                        ),
                    );
                    ui.horizontal(|ui| {
                        if ui
                            .button(self.l(
                                "Confirmer la clôture",
                                "Confirm closing",
                                "تأكيد الإغلاق",
                            ))
                            .clicked()
                        {
                            do_close = true;
                        }
                        if ui.button(self.l("Annuler", "Cancel", "إلغاء")).clicked() {
                            self.confirm_close = false;
                        }
                    });
                }
            }

            ui.add_space(14.0);
            ui.separator();
            ui.label(egui::RichText::new("Tickets de la session").strong());
            egui::ScrollArea::vertical().show(ui, |ui| {
                for sale in sales.iter().filter(|s| s.session_id == session.id) {
                    ui.label(format!(
                        "{} — {} — {} ({})",
                        sale.receipt_number,
                        sale.finalized_at,
                        format_money_dzd(sale.total_minor),
                        sale.payment_method.as_str()
                    ));
                }
            });
        });

        if do_close {
            let closing = parse_dzd_minor(&self.closing_cash_input).unwrap_or(0);
            if let (Some(m), Some(open)) = (self.membership().cloned(), self.open_session()) {
                self.send(Cmd::CloseSession {
                    org_id: m.organization_id.clone(),
                    session_id: open.id.clone(),
                    closing_minor: closing,
                });
            }
        }
        if do_print_z {
            if let Some(text) = z_text {
                self.send(Cmd::PrintReceipt { text });
            }
        }
    }

    pub(crate) fn show_settings(&mut self, ctx: &egui::Context) {
        let mut do_save = false;
        let mut do_logout = false;
        let mut do_sync = false;
        let mut do_save_printer = false;
        let mut do_lang_save = false;
        egui::CentralPanel::default().show(ctx, |ui| {
            ui.heading(self.l("Paramètres", "Settings", "الإعدادات"));
            ui.add_space(6.0);
            if let Some(config) = &self.config {
                let masked = if config.publishable_key.len() > 10 {
                    format!("{}…", &config.publishable_key.chars().take(10).collect::<String>())
                } else {
                    config.publishable_key.clone()
                };
                ui.label(format!("Supabase : {} ({} {masked})", config.base_url, self.l("clé", "key", "المفتاح")));
            } else {
                ui.label(self.l("Supabase : non configuré.", "Supabase: not configured.", "Supabase : غير مكوّن."));
            }
            ui.label(self.l("URL Supabase :", "Supabase URL:", "رابط Supabase :"));
            ui.add(egui::TextEdit::singleline(&mut self.config_url_input).desired_width(420.0));
            ui.label(self.l("Clé publique (publishable/anon) :", "Public key (publishable/anon):", "المفتاح العام (publishable/anon) :"));
            ui.add(
                egui::TextEdit::singleline(&mut self.config_key_input)
                    .password(true)
                    .desired_width(420.0),
            );
            if ui
                .button("Enregistrer et reconfigurer (reconnexion requise)")
                .clicked()
            {
                do_save = true;
            }
            ui.add_space(10.0);
            if let Some(m) = self.membership() {
                ui.label(format!(
                    "{} : {} — {} ({})", self.l("Connecté", "Connected", "متصل"),
                    m.display_name,
                    m.email,
                    m.role.as_str()
                ));
            }
            ui.label(format!(
                "{} : {}", self.l("Ventes en attente de synchronisation", "Sales pending synchronization", "مبيعات بانتظار المزامنة"),
                self.pending.len()
            ));
            if !self.pending.is_empty() && ui.button(self.l("Synchroniser maintenant", "Sync now", "زامن الآن")).clicked() {
                do_sync = true;
            }
            ui.add_space(10.0);
            egui::ComboBox::from_label(self.l("Langue d’interface", "Interface language", "لغة الواجهة"))
                .selected_text(match self.lang {
                    Lang::Fr => "Français".to_string(),
                    Lang::En => "English".to_string(),
                    Lang::Ar => crate::arabic::shape_arabic("العربية"),
                })
                .show_ui(ui, |ui| {
                    if ui.selectable_label(self.lang == Lang::Fr, "Français").clicked() {
                        self.lang = Lang::Fr;
                        do_lang_save = true;
                    }
                    if ui.selectable_label(self.lang == Lang::En, "English").clicked() {
                        self.lang = Lang::En;
                        do_lang_save = true;
                    }
                    if ui
                        .selectable_label(
                            self.lang == Lang::Ar,
                            crate::arabic::shape_arabic("العربية"),
                        )
                        .clicked()
                    {
                        self.lang = Lang::Ar;
                        do_lang_save = true;
                    }
                });
            ui.add_space(14.0);
            ui.separator();
            ui.heading(self.l("Imprimante thermique (réseau ESC/POS)", "Thermal printer (ESC/POS network)", "الطابعة الحرارية (شبكة ESC/POS)"));
            egui::ComboBox::from_label(self.l("Mode", "Mode", "الوضع"))
                .selected_text(match self.printer_mode_input.as_str() {
                    "tcp" => self.l("Réseau TCP", "TCP network", "شبكة TCP"),
                    "windows" => self.l(
                        "Imprimante Windows (USB)",
                        "Windows printer (USB)",
                        "طابعة ويندوز (USB)",
                    ),
                    "serial" => self.l("Série (COM)", "Serial (COM)", "تسلسلي (COM)"),
                    _ => self.l("Aucune imprimante", "No printer", "لا توجد طابعة"),
                })
                .show_ui(ui, |ui| {
                    if ui
                        .selectable_label(
                            self.printer_mode_input.is_empty(),
                            self.l("Aucune imprimante", "No printer", "لا توجد طابعة"),
                        )
                        .clicked()
                    {
                        self.printer_mode_input = String::new();
                    }
                    if ui
                        .selectable_label(
                            self.printer_mode_input == "tcp",
                            self.l("Réseau TCP", "TCP network", "شبكة TCP"),
                        )
                        .clicked()
                    {
                        self.printer_mode_input = "tcp".to_string();
                    }
                    if ui
                        .selectable_label(
                            self.printer_mode_input == "windows",
                            self.l(
                                "Imprimante Windows (USB)",
                                "Windows printer (USB)",
                                "طابعة ويندوز (USB)",
                            ),
                        )
                        .clicked()
                    {
                        self.printer_mode_input = "windows".to_string();
                    }
                    if ui
                        .selectable_label(
                            self.printer_mode_input == "serial",
                            self.l("Série (COM)", "Serial (COM)", "تسلسلي (COM)"),
                        )
                        .clicked()
                    {
                        self.printer_mode_input = "serial".to_string();
                    }
                });
            ui.horizontal(|ui| {
                ui.label(self.l("Adresse IP :", "IP address:", "عنوان IP :"));
                ui.add(
                    egui::TextEdit::singleline(&mut self.printer_host_input)
                        .hint_text("192.168.1.50")
                        .desired_width(170.0),
                );
                ui.label(self.l("Port :", "Port:", "المنفذ :"));
                ui.add(
                    egui::TextEdit::singleline(&mut self.printer_port_input).desired_width(70.0),
                );
            });
            ui.horizontal(|ui| {
                ui.label(self.l(
                    "Nom de l’imprimante Windows (vide = imprimante par défaut) :",
                    "Windows printer name (empty = default printer):",
                    "اسم طابعة ويندوز (فارغ = الطابعة الافتراضية) :",
                ));
                ui.add(
                    egui::TextEdit::singleline(&mut self.printer_name_input)
                        .desired_width(240.0),
                );
            });
            ui.horizontal(|ui| {
                ui.label(self.l("Port série :", "Serial port:", "المنفذ التسلسلي :"));
                ui.add(
                    egui::TextEdit::singleline(&mut self.printer_serial_input)
                        .hint_text("COM3")
                        .desired_width(110.0),
                );
                ui.label(self.l("Vitesse (bauds) :", "Baud rate:", "السرعة (باود) :"));
                ui.add(
                    egui::TextEdit::singleline(&mut self.printer_baud_input).desired_width(90.0),
                );
            });
            if ui.button(self.l("Enregistrer l’imprimante", "Save printer", "حفظ الطابعة")).clicked() {
                do_save_printer = true;
            }
            ui.add_space(10.0);
            if ui.button(self.l("Se déconnecter", "Log out", "تسجيل الخروج")).clicked() {
                do_logout = true;
            }
            ui.add_space(14.0);
            ui.separator();
            ui.label(self.l("POS natif Rust — version {}.", "Native POS Rust — version {}.", "POS الأصلي بلغة Rust — الإصدار {}.").replacen("{}", env!("CARGO_PKG_VERSION"), 1));
            ui.label(self.l("Caisse, Backoffice, Commandes, Livreur/COD, Retours, Achats, Statistiques, Zones, Membres, Suivi client et Rapport Z sont natifs (egui) et branchés sur Supabase.", "Checkout, Backoffice, Orders, Delivery/COD, Returns, Purchasing, Statistics, Zones, Members, Client tracking and Z report are native (egui) and connected to Supabase.", "الصندوق والمكتب الخلفي والطلبات والتوصيل/الدفع عند التسليم والمرتجعات والمشتريات والإحصائيات والمناطق والأعضاء وتتبع العميل وتقرير Z كلها أصلية (egui) ومتصلة بـ Supabase."));
        });
        if do_save {
            self.save_config_from_inputs();
        }
        if do_save_printer {
            self.settings.printer_mode = self.printer_mode_input.clone();
            self.settings.printer_host = self.printer_host_input.trim().to_string();
            self.settings.printer_port = self.printer_port_input.trim().parse().unwrap_or(9100);
            self.settings.printer_name = self.printer_name_input.trim().to_string();
            self.settings.printer_serial_port = self.printer_serial_input.trim().to_string();
            self.settings.printer_baud = self.printer_baud_input.trim().parse().unwrap_or(9600);
            let _ = self.cmd_tx.send(Cmd::SaveSettings {
                settings: self.settings.clone(),
            });
            self.notice = Some(self.l(
                "Configuration imprimante enregistrée.",
                "Printer configuration saved.",
                "تم حفظ تكوين الطابعة.",
            ));
        }
        if do_lang_save {
            self.settings.language = self.lang.code().to_string();
            let _ = self.cmd_tx.send(Cmd::SaveSettings {
                settings: self.settings.clone(),
            });
        }
        if do_sync {
            self.sync_pending();
        }
        if do_logout {
            self.logout();
        }
    }
}

impl eframe::App for PosApp {
    fn update(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        self.poll_messages(ctx);

        match pos_infra::local_store::demo_trial_status() {
            pos_infra::local_store::DemoTrialStatus::Expired
            | pos_infra::local_store::DemoTrialStatus::ClockRollback
            | pos_infra::local_store::DemoTrialStatus::SecureStorageUnavailable => {
                egui::CentralPanel::default().show(ctx, |ui| {
                    ui.vertical_centered(|ui| {
                        ui.add_space(72.0);
                        ui.heading("Période de démonstration terminée");
                        ui.add_space(12.0);
                        ui.label("L'accès à la caisse et aux données est verrouillé.");
                        ui.label("Activez une licence POS pour continuer.");
                        ui.add_space(18.0);
                        ui.label("L'activation QR/PIN doit être finalisée pour rétablir l'accès.");
                    });
                });
                return;
            }
            pos_infra::local_store::DemoTrialStatus::Active { days_remaining } => {
                ctx.data_mut(|data| data.insert_temp(egui::Id::new("pos_demo_days_remaining"), days_remaining));
            }
        }

        if self.user_id.is_none() {
            self.show_login(ctx);
            return;
        }
        if self.workspace.is_none() {
            if self.memberships.len() > 1 {
                self.show_org_picker(ctx);
            } else {
                self.show_loading(ctx);
            }
            return;
        }

        let role = self.actor_role().unwrap_or(ActorRole::Guest);
        let show_caisse = can_access_space(role, AppSpace::Pos);
        let show_bo = can_access_space(role, AppSpace::Backoffice);
        let show_z = show_caisse || show_bo;
        let actor_opt = self.actor();
        let show_commandes = show_bo
            || actor_opt
                .as_ref()
                .map(|a| has_permission(Some(a), Permission::OrdersView))
                .unwrap_or(false);
        let show_livreur = can_access_space(role, AppSpace::Courier)
            || actor_opt
                .as_ref()
                .map(|a| has_permission(Some(a), Permission::DeliveriesView))
                .unwrap_or(false);
        let show_retours = show_caisse || show_bo;
        let show_achats = show_bo;
        let show_stats = show_bo;
        let show_zones = show_bo;
        let show_membres = show_bo;
        let fallback_tab = if show_caisse {
            Tab::Caisse
        } else if show_livreur {
            Tab::Livreur
        } else if show_bo {
            Tab::Backoffice
        } else {
            Tab::Parametres
        };
        match self.tab {
            Tab::Caisse if !show_caisse => self.tab = fallback_tab,
            Tab::Backoffice if !show_bo => self.tab = fallback_tab,
            Tab::Commandes if !show_commandes => self.tab = fallback_tab,
            Tab::Livreur if !show_livreur => self.tab = fallback_tab,
            Tab::Retours if !show_retours => self.tab = fallback_tab,
            Tab::Achats if !show_achats => self.tab = fallback_tab,
            Tab::Statistiques if !show_stats => self.tab = fallback_tab,
            Tab::Zones if !show_zones => self.tab = fallback_tab,
            Tab::Membres if !show_membres => self.tab = fallback_tab,
            Tab::RapportZ if !show_z => self.tab = fallback_tab,
            _ => {}
        }

        let mut store_changed = false;
        let mut do_refresh = false;
        let mut do_logout = false;
        let mut do_sync_top = false;
        let mut dismiss_messages = false;

        egui::TopBottomPanel::top("top_bar").show(ctx, |ui| {
            ui.horizontal(|ui| {
                ui.heading(self.l("POS — Rust natif", "POS — Native Rust", "POS — Rust أصلي"));
                if let Some(m) = self.membership() {
                    let org_name = self
                        .workspace
                        .as_ref()
                        .and_then(|ws| ws.org_names.get(&m.organization_id))
                        .cloned()
                        .unwrap_or_else(|| m.organization_id.clone());
                    ui.label(format!(
                        "{} — {} ({})",
                        m.display_name,
                        org_name,
                        m.role.as_str()
                    ));
                }
                let stores: Vec<(String, String)> = self
                    .workspace
                    .as_ref()
                    .map(|ws| {
                        ws.stores
                            .iter()
                            .map(|s| (s.id.clone(), display_text(&s.name)))
                            .collect()
                    })
                    .unwrap_or_default();
                if stores.len() > 1 {
                    let current_name = stores
                        .iter()
                        .find(|(id, _)| *id == self.selected_store)
                        .map(|(_, name)| name.clone())
                        .unwrap_or_default();
                    egui::ComboBox::from_label("Magasin")
                        .selected_text(current_name)
                        .show_ui(ui, |ui| {
                            for (id, name) in &stores {
                                if ui
                                    .selectable_label(self.selected_store == *id, name)
                                    .clicked()
                                {
                                    self.selected_store = id.clone();
                                    store_changed = true;
                                }
                            }
                        });
                } else if let Some((_, name)) = stores.first() {
                    ui.label(format!("{} : {name}", self.l("Magasin", "Store", "المتجر")));
                }
                ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                    if ui
                        .button(self.l("Se déconnecter", "Log out", "تسجيل الخروج"))
                        .clicked()
                    {
                        do_logout = true;
                    }
                    if ui
                        .button(self.l("Actualiser", "Refresh", "تحديث"))
                        .clicked()
                    {
                        do_refresh = true;
                    }
                    if !self.pending.is_empty()
                        && ui
                            .button(format!(
                                "{} ({})",
                                self.l("Synchroniser", "Sync", "مزامنة"),
                                self.pending.len()
                            ))
                            .clicked()
                    {
                        do_sync_top = true;
                    }
                    if self.busy {
                        ui.spinner();
                    }
                });
            });

            ui.horizontal(|ui| {
                if show_caisse
                    && ui
                        .selectable_label(
                            self.tab == Tab::Caisse,
                            self.l("Caisse", "Checkout", "الصندوق"),
                        )
                        .clicked()
                {
                    self.tab = Tab::Caisse;
                }
                if show_bo
                    && ui
                        .selectable_label(
                            self.tab == Tab::Backoffice,
                            self.l("Backoffice", "Back office", "الإدارة"),
                        )
                        .clicked()
                {
                    self.tab = Tab::Backoffice;
                }
                if show_commandes
                    && ui
                        .selectable_label(
                            self.tab == Tab::Commandes,
                            self.l("Commandes", "Orders", "الطلبات"),
                        )
                        .clicked()
                {
                    self.tab = Tab::Commandes;
                }
                if show_livreur
                    && ui
                        .selectable_label(
                            self.tab == Tab::Livreur,
                            self.l("Livreur", "Delivery", "التوصيل"),
                        )
                        .clicked()
                {
                    self.tab = Tab::Livreur;
                }
                if show_retours
                    && ui
                        .selectable_label(
                            self.tab == Tab::Retours,
                            self.l("Retours", "Returns", "المرتجعات"),
                        )
                        .clicked()
                {
                    self.tab = Tab::Retours;
                }
                if ui
                    .selectable_label(
                        self.tab == Tab::Suivi,
                        self.l("Suivi client", "Client tracking", "تتبع العميل"),
                    )
                    .clicked()
                {
                    self.tab = Tab::Suivi;
                }
                if show_achats
                    && ui
                        .selectable_label(
                            self.tab == Tab::Achats,
                            self.l("Achats", "Purchasing", "المشتريات"),
                        )
                        .clicked()
                {
                    self.tab = Tab::Achats;
                }
                if show_stats
                    && ui
                        .selectable_label(
                            self.tab == Tab::Statistiques,
                            self.l("Statistiques", "Statistics", "الإحصائيات"),
                        )
                        .clicked()
                {
                    self.tab = Tab::Statistiques;
                }
                if show_zones
                    && ui
                        .selectable_label(
                            self.tab == Tab::Zones,
                            self.l("Zones", "Zones", "مناطق التوصيل"),
                        )
                        .clicked()
                {
                    self.tab = Tab::Zones;
                }
                if show_membres
                    && ui
                        .selectable_label(
                            self.tab == Tab::Membres,
                            self.l("Membres", "Members", "الأعضاء"),
                        )
                        .clicked()
                {
                    self.tab = Tab::Membres;
                }
                if show_z
                    && ui
                        .selectable_label(
                            self.tab == Tab::RapportZ,
                            self.l("Rapport Z", "Z report", "تقرير Z"),
                        )
                        .clicked()
                {
                    self.tab = Tab::RapportZ;
                }
                if ui
                    .selectable_label(
                        self.tab == Tab::Parametres,
                        self.l("Paramètres", "Settings", "الإعدادات"),
                    )
                    .clicked()
                {
                    self.tab = Tab::Parametres;
                }
            });

            if self.error.is_some() || self.notice.is_some() {
                ui.horizontal(|ui| {
                    if let Some(error) = &self.error {
                        ui.label(
                            egui::RichText::new(error).color(egui::Color32::from_rgb(200, 40, 40)),
                        );
                    }
                    if let Some(notice) = &self.notice {
                        ui.label(
                            egui::RichText::new(notice).color(egui::Color32::from_rgb(20, 130, 60)),
                        );
                    }
                    if ui.button("✕").clicked() {
                        dismiss_messages = true;
                    }
                });
            }
        });

        match self.tab {
            Tab::Caisse => self.show_caisse(ctx),
            Tab::Backoffice => self.show_backoffice(ctx),
            Tab::Commandes => self.show_commandes(ctx),
            Tab::Livreur => self.show_livreur(ctx),
            Tab::Retours => self.show_retours(ctx),
            Tab::Suivi => self.show_suivi(ctx),
            Tab::Achats => self.show_achats(ctx),
            Tab::Statistiques => self.show_statistiques(ctx),
            Tab::Zones => self.show_zones(ctx),
            Tab::Membres => self.show_membres(ctx),
            Tab::RapportZ => self.show_z_report(ctx),
            Tab::Parametres => self.show_settings(ctx),
        }

        if store_changed {
            self.cart.clear();
            self.last_sale = None;
            self.closed_info = None;
            self.confirm_close = false;
            self.selected_order = None;
            self.clear_product_form();
            self.refresh_session_sales();
        }
        if dismiss_messages {
            self.error = None;
            self.notice = None;
        }
        if do_refresh {
            self.reload_catalog();
        }
        if do_sync_top {
            self.sync_pending();
        }
        if do_logout {
            self.logout();
        }
    }
}

//! Native screens: Achats (suppliers + purchase orders), Statistiques
//! (margins/analytics + CSV export), Zones and Membres management.

use crate::local_store::*;
use crate::purchasing_client::*;
use crate::*;
use eframe::egui;
use pos_core::types::*;
use pos_core::*;
use std::collections::HashMap;

fn parse_role(value: &str) -> Option<StaffRole> {
    match value {
        "owner" => Some(StaffRole::Owner),
        "admin" => Some(StaffRole::Admin),
        "manager" => Some(StaffRole::Manager),
        "cashier" => Some(StaffRole::Cashier),
        "courier" => Some(StaffRole::Courier),
        _ => None,
    }
}

fn po_status_label(status: PurchaseOrderStatus) -> &'static str {
    match status {
        PurchaseOrderStatus::Draft => "Brouillon",
        PurchaseOrderStatus::Ordered => "Commandé",
        PurchaseOrderStatus::PartiallyReceived => "Partiellement reçu",
        PurchaseOrderStatus::Received => "Reçu",
        PurchaseOrderStatus::Cancelled => "Annulé",
    }
}

impl PosApp {
    fn supplier_payload(&self) -> SupplierPayload {
        SupplierPayload {
            name: self.sup_name.trim().to_string(),
            contact_name: self.sup_contact.trim().to_string(),
            phone: self.sup_phone.trim().to_string(),
            email: self.sup_email.trim().to_string(),
            wilaya: self.sup_wilaya.trim().to_string(),
            nif: {
                let v = self.sup_nif.trim();
                if v.is_empty() {
                    None
                } else {
                    Some(v.to_string())
                }
            },
            is_active: self.sup_active,
        }
    }

    fn load_supplier_into_form(&mut self, id: &str) {
        let Some(supplier) = self.suppliers.iter().find(|s| s.id == id).cloned() else {
            return;
        };
        self.selected_supplier = Some(supplier.id.clone());
        self.sup_name = supplier.name.clone();
        self.sup_contact = supplier.contact_name.clone();
        self.sup_phone = supplier.phone.clone();
        self.sup_email = supplier.email.clone();
        self.sup_wilaya = supplier.wilaya.clone();
        self.sup_nif = supplier.nif.clone().unwrap_or_default();
        self.sup_active = supplier.is_active;
        self.po_supplier_id = supplier.id.clone();
    }

    fn clear_supplier_form(&mut self) {
        self.selected_supplier = None;
        self.sup_name.clear();
        self.sup_contact.clear();
        self.sup_phone.clear();
        self.sup_email.clear();
        self.sup_wilaya.clear();
        self.sup_nif.clear();
        self.sup_active = true;
    }

    fn submit_supplier_create(&mut self) {
        let Some(m) = self.membership().cloned() else {
            return;
        };
        let payload = self.supplier_payload();
        if payload.name.is_empty() {
            self.error = Some("Le nom du fournisseur est requis.".to_string());
            return;
        }
        let body = build_create_supplier_body(&m.organization_id, &payload, &gen_uuid_like());
        self.error = None;
        self.send(Cmd::SupplierCreate { body });
    }

    fn submit_supplier_update(&mut self) {
        let Some(id) = self.selected_supplier.clone() else {
            return;
        };
        let Some(supplier) = self.suppliers.iter().find(|s| s.id == id).cloned() else {
            return;
        };
        let Some(m) = self.membership().cloned() else {
            return;
        };
        let payload = self.supplier_payload();
        if payload.name.is_empty() {
            self.error = Some("Le nom du fournisseur est requis.".to_string());
            return;
        }
        let body = build_update_supplier_body(
            &m.organization_id,
            &id,
            supplier.updated_at.as_deref(),
            &payload,
            &gen_uuid_like(),
        );
        self.error = None;
        self.send(Cmd::SupplierUpdate { body });
    }

    fn selected_po(&self) -> Option<PurchaseOrder> {
        let id = self.selected_po.as_ref()?;
        self.purchase_orders.iter().find(|p| &p.id == id).cloned()
    }

    fn seed_po_edit_maps(&mut self, po: &PurchaseOrder) {
        self.po_supplier_id = po.supplier_id.clone();
        self.po_note_input = po.note.clone().unwrap_or_default();
        self.po_line_qty.clear();
        self.po_line_ordered.clear();
        self.po_line_cost.clear();
        for line in &po.lines {
            if let Some(lid) = &line.id {
                let remaining = (line.quantity - line.received_quantity.unwrap_or(0.0)).max(0.0);
                self.po_line_qty.insert(lid.clone(), js_number(remaining));
                self.po_line_ordered
                    .insert(lid.clone(), js_number(line.quantity));
                self.po_line_cost
                    .insert(lid.clone(), format_dzd_input(line.unit_cost_minor));
            }
        }
    }

    fn submit_po_create(&mut self) {
        let (Some(m), Some(store)) = (
            self.membership().cloned(),
            self.selected_store_data().cloned(),
        ) else {
            return;
        };
        if self.po_supplier_id.is_empty() {
            self.error = Some("Sélectionnez un fournisseur.".to_string());
            return;
        }
        if self.po_product_id.is_empty() {
            self.error = Some("Sélectionnez un produit.".to_string());
            return;
        }
        let qty: f64 = match self.po_qty_input.trim().replace(',', ".").parse() {
            Ok(v) if v > 0.0 => v,
            _ => {
                self.error = Some("Quantité invalide.".to_string());
                return;
            }
        };
        let cost = match parse_dzd_minor(&self.po_cost_input) {
            Some(v) if v >= 0 => v,
            _ => {
                self.error = Some("Coût unitaire invalide.".to_string());
                return;
            }
        };
        let body = build_create_purchase_order_body(
            &m.organization_id,
            &store.id,
            &store.warehouse_id,
            &self.po_supplier_id,
            &self.po_product_id,
            qty,
            cost,
            if self.po_note_input.trim().is_empty() {
                None
            } else {
                Some(self.po_note_input.trim())
            },
            &gen_uuid_like(),
        );
        self.error = None;
        self.send(Cmd::PoCreate { body });
    }

    fn submit_po_update(&mut self) {
        let Some(po) = self.selected_po() else {
            return;
        };
        let Some(m) = self.membership().cloned() else {
            return;
        };
        let mut lines: Vec<(String, f64, i64)> = Vec::new();
        for line in &po.lines {
            let Some(lid) = &line.id else {
                continue;
            };
            let qty: f64 = match self
                .po_line_ordered
                .get(lid)
                .unwrap_or(&line.quantity.to_string())
                .trim()
                .replace(',', ".")
                .parse()
            {
                Ok(v) if v > 0.0 => v,
                _ => {
                    self.error = Some("Quantités de lignes invalides.".to_string());
                    return;
                }
            };
            let cost = match parse_dzd_minor(
                self.po_line_cost
                    .get(lid)
                    .map(|s| s.as_str())
                    .unwrap_or("0"),
            ) {
                Some(v) if v >= 0 => v,
                _ => {
                    self.error = Some("Coûts de lignes invalides.".to_string());
                    return;
                }
            };
            lines.push((lid.clone(), qty, cost));
        }
        if lines.is_empty() {
            self.error = Some("Aucune ligne à modifier.".to_string());
            return;
        }
        let body = build_update_purchase_order_body(
            &m.organization_id,
            &po.id,
            &self.po_supplier_id,
            po.updated_at.as_deref(),
            if self.po_note_input.trim().is_empty() {
                None
            } else {
                Some(self.po_note_input.trim())
            },
            &lines,
            &gen_uuid_like(),
        );
        self.error = None;
        self.send(Cmd::PoUpdate { body });
    }

    fn submit_po_cancel(&mut self) {
        let Some(po) = self.selected_po() else {
            return;
        };
        let Some(m) = self.membership().cloned() else {
            return;
        };
        let reason = self.po_cancel_reason.trim();
        if !(3..=500).contains(&reason.len()) {
            self.error =
                Some("Le motif d’annulation doit contenir entre 3 et 500 caractères.".to_string());
            return;
        }
        let body = build_cancel_purchase_order_body(
            &m.organization_id,
            &po.id,
            po.updated_at.as_deref(),
            reason,
            &gen_uuid_like(),
        );
        self.error = None;
        self.send(Cmd::PoCancel { body });
    }

    fn submit_po_receive(&mut self) {
        let Some(po) = self.selected_po() else {
            return;
        };
        let Some(m) = self.membership().cloned() else {
            return;
        };
        // Collect explicit per-line received quantities; empty = full receipt.
        let mut items: Vec<(String, f64)> = Vec::new();
        for line in &po.lines {
            let Some(lid) = &line.id else {
                continue;
            };
            let raw = self.po_line_qty.get(lid).cloned().unwrap_or_default();
            let raw = raw.trim();
            if raw.is_empty() {
                continue;
            }
            match raw.replace(',', ".").parse::<f64>() {
                Ok(v) if v > 0.0 => items.push((lid.clone(), v)),
                _ => {
                    self.error = Some("Quantités de réception invalides.".to_string());
                    return;
                }
            }
        }
        let body = build_receive_purchase_order_body(
            &m.organization_id,
            &po.id,
            if items.is_empty() { None } else { Some(&items) },
            &gen_uuid_like(),
        );
        self.error = None;
        self.send(Cmd::PoReceive { body });
    }

    pub(crate) fn show_achats(&mut self, ctx: &egui::Context) {
        let can_suppliers = self.can(Permission::SuppliersManage);
        let can_receive = can_suppliers || self.can(Permission::StockAdjust);
        let mut select_supplier: Option<String> = None;
        let mut select_po: Option<String> = None;
        let mut do_sup_create = false;
        let mut do_sup_update = false;
        let mut do_sup_new = false;
        let mut do_po_create = false;
        let mut do_po_update = false;
        let mut do_po_cancel = false;
        let mut do_po_receive = false;
        let mut product_pick: Option<(String, String)> = None;
        let mut supplier_pick: Option<String> = None;

        let suppliers_snapshot: Vec<(String, String)> = self
            .suppliers
            .iter()
            .map(|s| (s.id.clone(), s.name.clone()))
            .collect();
        let pos_snapshot: Vec<(String, String, String, String)> = self
            .purchase_orders
            .iter()
            .map(|p| {
                (
                    p.id.clone(),
                    p.po_number.clone(),
                    p.supplier_name.clone(),
                    po_status_label(p.status).to_string(),
                )
            })
            .collect();
        let selected_po = self.selected_po();

        egui::SidePanel::left("suppliers_panel")
            .default_width(330.0)
            .show(ctx, |ui| {
                ui.heading("Fournisseurs");
                egui::ScrollArea::vertical()
                    .max_height(260.0)
                    .show(ui, |ui| {
                        for (id, name) in &suppliers_snapshot {
                            let sel = self.selected_supplier.as_deref() == Some(id.as_str());
                            if ui.selectable_label(sel, name).clicked() {
                                select_supplier = Some(id.clone());
                            }
                        }
                    });
                ui.separator();
                ui.label("Nom :");
                ui.add(egui::TextEdit::singleline(&mut self.sup_name).desired_width(280.0));
                ui.label("Contact :");
                ui.add(egui::TextEdit::singleline(&mut self.sup_contact).desired_width(280.0));
                ui.horizontal(|ui| {
                    ui.label("Téléphone :");
                    ui.add(egui::TextEdit::singleline(&mut self.sup_phone).desired_width(140.0));
                    ui.label("Wilaya :");
                    ui.add(egui::TextEdit::singleline(&mut self.sup_wilaya).desired_width(120.0));
                });
                ui.horizontal(|ui| {
                    ui.label("Email :");
                    ui.add(egui::TextEdit::singleline(&mut self.sup_email).desired_width(180.0));
                    ui.label("NIF :");
                    ui.add(egui::TextEdit::singleline(&mut self.sup_nif).desired_width(120.0));
                });
                ui.checkbox(&mut self.sup_active, "Actif");
                ui.horizontal(|ui| {
                    if ui.button("Nouveau").clicked() {
                        do_sup_new = true;
                    }
                    let is_new = self.selected_supplier.is_none();
                    if ui
                        .add_enabled(
                            can_suppliers && !self.busy && is_new,
                            egui::Button::new("Créer"),
                        )
                        .clicked()
                    {
                        do_sup_create = true;
                    }
                    if ui
                        .add_enabled(
                            can_suppliers && !self.busy && !is_new,
                            egui::Button::new("Enregistrer"),
                        )
                        .clicked()
                    {
                        do_sup_update = true;
                    }
                });
                if !can_suppliers {
                    ui.label("Votre rôle ne peut pas gérer les fournisseurs (suppliers.manage).");
                }
            });

        egui::CentralPanel::default().show(ctx, |ui| {
            egui::ScrollArea::vertical().show(ui, |ui| {
                ui.heading("Créer un bon de commande");
                ui.horizontal(|ui| {
                    // Supplier combo
                    let current = suppliers_snapshot
                        .iter()
                        .find(|(id, _)| *id == self.po_supplier_id)
                        .map(|(_, n)| n.clone())
                        .unwrap_or_else(|| "Fournisseur…".to_string());
                    egui::ComboBox::from_label("Fournisseur")
                        .selected_text(current)
                        .show_ui(ui, |ui| {
                            for (id, name) in &suppliers_snapshot {
                                if ui
                                    .selectable_label(self.po_supplier_id == *id, name)
                                    .clicked()
                                {
                                    supplier_pick = Some(id.clone());
                                }
                            }
                        });
                    // Product combo
                    let products_snapshot: Vec<(String, String)> = self
                        .workspace
                        .as_ref()
                        .map(|ws| {
                            ws.products
                                .iter()
                                .map(|p| (p.id.clone(), format!("{} — {}", p.sku, p.name)))
                                .collect()
                        })
                        .unwrap_or_default();
                    let current_p = if self.po_product_name.is_empty() {
                        "Produit…".to_string()
                    } else {
                        self.po_product_name.clone()
                    };
                    egui::ComboBox::from_label("Produit")
                        .selected_text(current_p)
                        .show_ui(ui, |ui| {
                            for (id, label) in &products_snapshot {
                                if ui
                                    .selectable_label(self.po_product_id == *id, label)
                                    .clicked()
                                {
                                    product_pick = Some((id.clone(), label.clone()));
                                }
                            }
                        });
                });
                ui.horizontal(|ui| {
                    ui.label("Quantité :");
                    ui.add(egui::TextEdit::singleline(&mut self.po_qty_input).desired_width(80.0));
                    ui.label("Coût unitaire (DZD) :");
                    ui.add(
                        egui::TextEdit::singleline(&mut self.po_cost_input).desired_width(110.0),
                    );
                    ui.label("Note :");
                    ui.add(
                        egui::TextEdit::singleline(&mut self.po_note_input).desired_width(200.0),
                    );
                });
                if ui
                    .add_enabled(
                        can_suppliers && !self.busy,
                        egui::Button::new("Créer le bon"),
                    )
                    .clicked()
                {
                    do_po_create = true;
                }

                ui.add_space(14.0);
                ui.separator();
                ui.heading("Bons de commande");
                for (id, number, supplier, status) in &pos_snapshot {
                    let sel = self.selected_po.as_deref() == Some(id.as_str());
                    if ui
                        .selectable_label(sel, format!("{number} — {supplier} ({status})"))
                        .clicked()
                    {
                        select_po = Some(id.clone());
                    }
                }
                if pos_snapshot.is_empty() {
                    ui.label("Aucun bon de commande.");
                }

                if let Some(po) = &selected_po {
                    ui.add_space(12.0);
                    ui.separator();
                    ui.heading(format!("Bon {} — {}", po.po_number, po.supplier_name));
                    ui.label(format!(
                        "Statut : {} · Total : {}",
                        po_status_label(po.status),
                        format_money_dzd(po.total_cost_minor)
                    ));
                    if let Some(reason) = &po.cancellation_reason {
                        ui.label(format!("Motif d’annulation : {reason}"));
                    }
                    // Lines with receive + edit inputs.
                    let line_ids: Vec<String> =
                        po.lines.iter().filter_map(|l| l.id.clone()).collect();
                    for line in &po.lines {
                        let Some(lid) = line.id.clone() else {
                            continue;
                        };
                        ui.horizontal(|ui| {
                            ui.label(format!(
                                "{} × {} (reçu {})",
                                line.snapshot_name,
                                js_number(line.quantity),
                                js_number(line.received_quantity.unwrap_or(0.0))
                            ));
                            ui.label("Réception :");
                            let entry = self.po_line_qty.entry(lid.clone()).or_default();
                            ui.add(egui::TextEdit::singleline(entry).desired_width(60.0));
                            ui.label("Commandé :");
                            let entry2 = self.po_line_ordered.entry(lid.clone()).or_default();
                            ui.add(egui::TextEdit::singleline(entry2).desired_width(60.0));
                            ui.label("Coût DZD :");
                            let entry3 = self.po_line_cost.entry(lid.clone()).or_default();
                            ui.add(egui::TextEdit::singleline(entry3).desired_width(80.0));
                        });
                    }
                    let _ = line_ids;
                    ui.horizontal(|ui| {
                        if ui
                            .add_enabled(
                                can_receive
                                    && !self.busy
                                    && po.status != PurchaseOrderStatus::Received
                                    && po.status != PurchaseOrderStatus::Cancelled,
                                egui::Button::new("Réceptionner"),
                            )
                            .clicked()
                        {
                            do_po_receive = true;
                        }
                        if ui
                            .add_enabled(
                                can_suppliers && !self.busy,
                                egui::Button::new("Enregistrer le bon"),
                            )
                            .clicked()
                        {
                            do_po_update = true;
                        }
                    });
                    ui.horizontal(|ui| {
                        ui.label("Motif d’annulation :");
                        ui.add(
                            egui::TextEdit::singleline(&mut self.po_cancel_reason)
                                .desired_width(280.0),
                        );
                        if ui
                            .add_enabled(
                                can_suppliers
                                    && !self.busy
                                    && po.status != PurchaseOrderStatus::Cancelled,
                                egui::Button::new("Annuler le bon"),
                            )
                            .clicked()
                        {
                            do_po_cancel = true;
                        }
                    });
                }
            });
        });

        if let Some(id) = select_supplier {
            self.load_supplier_into_form(&id);
        }
        if let Some(id) = supplier_pick {
            self.po_supplier_id = id;
        }
        if let Some((pid, name)) = product_pick {
            self.po_product_id = pid;
            self.po_product_name = name;
        }
        if do_sup_new {
            self.clear_supplier_form();
        }
        if do_sup_create {
            self.submit_supplier_create();
        }
        if do_sup_update {
            self.submit_supplier_update();
        }
        if do_po_create {
            self.submit_po_create();
        }
        if do_po_update {
            self.submit_po_update();
        }
        if do_po_cancel {
            self.submit_po_cancel();
        }
        if do_po_receive {
            self.submit_po_receive();
        }
        if let Some(id) = select_po {
            self.selected_po = Some(id.clone());
            if let Some(po) = self.purchase_orders.iter().find(|p| p.id == id).cloned() {
                self.seed_po_edit_maps(&po);
            }
        }
    }

    pub(crate) fn show_statistiques(&mut self, ctx: &egui::Context) {
        let warehouse_id = self
            .selected_store_data()
            .map(|s| s.warehouse_id.clone())
            .unwrap_or_default();
        let (margin, analytics) = match &self.workspace {
            Some(ws) => (
                compute_sales_margin_report(&self.all_sales, &ws.products),
                compute_product_demand_profit_analytics(
                    &ws.products,
                    &ws.movements,
                    &warehouse_id,
                    &self.all_sales,
                    &self.orders,
                ),
            ),
            None => {
                ui_empty(ctx);
                return;
            }
        };

        let mut do_export_sales = false;
        let mut do_export_analytics = false;

        egui::CentralPanel::default().show(ctx, |ui| {
            egui::ScrollArea::vertical().show(ui, |ui| {
                ui.heading("Statistiques de ventes");
                ui.label(format!("Tickets analysés : {}", margin.ticket_count));
                ui.label(format!("Chiffre d’affaires TTC : {}", format_money_dzd(margin.revenue_ttc_minor)));
                ui.label(format!("TVA incluse : {}", format_money_dzd(margin.vat_minor)));
                ui.label(format!("Chiffre d’affaires HT : {}", format_money_dzd(margin.revenue_ht_minor)));
                ui.label(format!("Coût des marchandises : {}", format_money_dzd(margin.cogs_minor)));
                if margin.cost_data_complete {
                    ui.label(format!(
                        "Marge brute : {} ({}%)",
                        format_money_dzd(margin.gross_margin_minor),
                        js_number(margin.margin_percent)
                    ));
                } else {
                    ui.label(format!(
                        "Marge non calculable : {} produit(s) sans coût d’achat.",
                        margin.cost_missing_products
                    ));
                }
                ui.label(format!(
                    "Par paiement — Espèces : {} · Carte : {} · Mixte : {}",
                    format_money_dzd(margin.by_method.cash_minor),
                    format_money_dzd(margin.by_method.card_minor),
                    format_money_dzd(margin.by_method.mixed_minor)
                ));
                ui.horizontal(|ui| {
                    if ui.button("Exporter les ventes (CSV)").clicked() {
                        do_export_sales = true;
                    }
                    if ui.button("Exporter l’analyse produits (CSV)").clicked() {
                        do_export_analytics = true;
                    }
                });

                ui.add_space(14.0);
                ui.separator();
                ui.heading("Analyse demande / profit par produit");
                ui.label(format!(
                    "Profit total (produits avec coût) : {} · CA HT : {} · Unités achetées : {} · Commandes : {}",
                    format_money_dzd(analytics.total_profit_minor),
                    format_money_dzd(analytics.total_revenue_ht_minor),
                    js_number(analytics.total_units_purchased),
                    analytics.total_orders_count
                ));

                if !analytics.recommendations.is_empty() {
                    ui.add_space(8.0);
                    ui.label(egui::RichText::new("Recommandations").strong());
                    for rec in &analytics.recommendations {
                        ui.label(format!(
                            "[{}] {} — {}",
                            rec.priority.as_str(),
                            rec.name,
                            rec.reason
                        ));
                    }
                }

                ui.add_space(8.0);
                egui::Grid::new("analytics_grid")
                    .num_columns(8)
                    .spacing(egui::vec2(14.0, 4.0))
                    .striped(true)
                    .show(ui, |ui| {
                        for header in ["Produit", "Stock", "Couverture", "Fréq.", "Achetées", "Profit", "Marge", "Coût complet"] {
                            ui.label(egui::RichText::new(header).strong());
                        }
                        ui.end_row();
                        for row in &analytics.rows {
                            ui.label(format!("{} ({})", row.name, row.sku));
                            ui.label(js_number(row.available_stock));
                            ui.label(js_number(row.stock_cover_ratio));
                            ui.label(row.total_order_frequency.to_string());
                            ui.label(js_number(row.units_purchased));
                            ui.label(format_money_dzd(row.profit_minor));
                            ui.label(format!("{}%", js_number(row.margin_percent)));
                            ui.label(if row.cost_data_complete { "oui" } else { "non" });
                            ui.end_row();
                        }
                    });
            });
        });

        if do_export_sales {
            let rows: Vec<Vec<CsvCell>> = self
                .all_sales
                .iter()
                .map(|s| {
                    vec![
                        CsvCell::Text(s.receipt_number.clone()),
                        CsvCell::Text(s.finalized_at.clone()),
                        CsvCell::Text(s.payment_method.as_str().to_string()),
                        CsvCell::Int(s.total_minor),
                        CsvCell::Int(s.tax_minor),
                        CsvCell::Int(s.discount_minor),
                    ]
                })
                .collect();
            let content = generate_csv_content(
                &[
                    "Ticket",
                    "Date",
                    "Paiement",
                    "Total TTC (minor)",
                    "TVA (minor)",
                    "Remise (minor)",
                ],
                &rows,
            );
            self.save_csv("pos-ventes.csv", &content);
        }
        if do_export_analytics {
            let rows: Vec<Vec<CsvCell>> = analytics
                .rows
                .iter()
                .map(|r| {
                    vec![
                        CsvCell::Text(r.name.clone()),
                        CsvCell::Text(r.sku.clone()),
                        CsvCell::Text(r.category.clone()),
                        CsvCell::Float(r.available_stock),
                        CsvCell::Int(r.total_order_frequency as i64),
                        CsvCell::Float(r.units_purchased),
                        CsvCell::Int(r.profit_minor),
                        CsvCell::Float(r.margin_percent),
                        CsvCell::Float(r.stock_cover_ratio),
                    ]
                })
                .collect();
            let content = generate_csv_content(
                &[
                    "Produit",
                    "SKU",
                    "Catégorie",
                    "Stock",
                    "Fréquence",
                    "Unités achetées",
                    "Profit (minor)",
                    "Marge %",
                    "Couverture",
                ],
                &rows,
            );
            self.save_csv("pos-analyse-produits.csv", &content);
        }
    }

    fn save_csv(&mut self, default_name: &str, content: &str) {
        let Some(path) = rfd::FileDialog::new()
            .set_file_name(default_name)
            .add_filter("CSV", &["csv"])
            .save_file()
        else {
            return;
        };
        match std::fs::write(&path, content) {
            Ok(()) => self.notice = Some(format!("CSV enregistré : {}", path.display())),
            Err(err) => self.error = Some(format!("Export impossible : {err}")),
        }
    }

    pub(crate) fn show_zones(&mut self, ctx: &egui::Context) {
        let store_id = self.selected_store.clone();
        let mut zones_map: HashMap<String, DeliveryZone> = HashMap::new();
        for zone in self.zones.iter().filter(|z| z.store_id == store_id) {
            zones_map.insert(zone.id.clone(), zone.clone());
        }
        let zone_rows: Vec<DeliveryZone> = zones_map.into_values().collect();
        let mut select_zone: Option<String> = None;
        let mut do_save = false;
        let mut do_new = false;

        egui::SidePanel::left("zones_list")
            .default_width(380.0)
            .show(ctx, |ui| {
                ui.heading("Zones de livraison");
                egui::ScrollArea::vertical().show(ui, |ui| {
                    for zone in &zone_rows {
                        let sel = self.zone_edit_id.as_deref() == Some(zone.id.as_str());
                        let label = format!(
                            "{} — {} · {} · {}",
                            zone.wilaya,
                            zone.commune,
                            format_money_dzd(zone.fee_minor),
                            if zone.is_active { "active" } else { "inactive" }
                        );
                        if ui.selectable_label(sel, label).clicked() {
                            select_zone = Some(zone.id.clone());
                        }
                    }
                    if zone_rows.is_empty() {
                        ui.label("Aucune zone pour ce magasin.");
                    }
                });
            });

        egui::CentralPanel::default().show(ctx, |ui| {
            ui.heading(if self.zone_edit_id.is_some() {
                "Modifier la zone"
            } else {
                "Nouvelle zone"
            });
            ui.horizontal(|ui| {
                ui.label("Wilaya :");
                ui.add(egui::TextEdit::singleline(&mut self.zone_wilaya).desired_width(180.0));
                ui.label("Commune :");
                ui.add(egui::TextEdit::singleline(&mut self.zone_commune).desired_width(200.0));
            });
            ui.horizontal(|ui| {
                ui.label("Frais (DZD) :");
                ui.add(egui::TextEdit::singleline(&mut self.zone_fee_input).desired_width(100.0));
                ui.label("Seuil gratuité (DZD, vide = jamais) :");
                ui.add(egui::TextEdit::singleline(&mut self.zone_free_input).desired_width(110.0));
                ui.label("Minimum (DZD) :");
                ui.add(egui::TextEdit::singleline(&mut self.zone_min_input).desired_width(100.0));
            });
            ui.horizontal(|ui| {
                ui.label("Délai estimé :");
                ui.add(egui::TextEdit::singleline(&mut self.zone_delay).desired_width(160.0));
                ui.checkbox(&mut self.zone_active, "Active");
            });
            ui.horizontal(|ui| {
                if ui.button("Nouvelle").clicked() {
                    do_new = true;
                }
                if ui
                    .add_enabled(
                        self.can(Permission::DeliveriesManageZones) && !self.busy,
                        egui::Button::new("Enregistrer"),
                    )
                    .clicked()
                {
                    do_save = true;
                }
            });
            if !self.can(Permission::DeliveriesManageZones) {
                ui.label("Votre rôle ne peut pas gérer les zones (deliveries.manage_zones).");
            }
        });

        if let Some(id) = select_zone {
            if let Some(zone) = self.zones.iter().find(|z| z.id == id).cloned() {
                self.zone_edit_id = Some(zone.id.clone());
                self.zone_wilaya = zone.wilaya.clone();
                self.zone_commune = zone.commune.clone();
                self.zone_fee_input = format_dzd_input(zone.fee_minor);
                self.zone_free_input = zone
                    .free_threshold_minor
                    .map(format_dzd_input)
                    .unwrap_or_default();
                self.zone_min_input = format_dzd_input(zone.min_order_minor);
                self.zone_delay = zone.estimated_delay_label.clone();
                self.zone_active = zone.is_active;
            }
        }
        if do_new {
            self.zone_edit_id = None;
            self.zone_wilaya.clear();
            self.zone_commune.clear();
            self.zone_fee_input.clear();
            self.zone_free_input.clear();
            self.zone_min_input.clear();
            self.zone_delay.clear();
            self.zone_active = true;
        }
        if do_save {
            self.submit_zone_upsert();
        }
    }

    fn submit_zone_upsert(&mut self) {
        let Some(actor) = self.actor() else {
            return;
        };
        let Some(m) = self.membership().cloned() else {
            return;
        };
        let store_id = self.selected_store.clone();
        let fee = parse_dzd_minor(&self.zone_fee_input).unwrap_or(-1);
        let min_order = if self.zone_min_input.trim().is_empty() {
            0
        } else {
            parse_dzd_minor(&self.zone_min_input).unwrap_or(-1)
        };
        let free = if self.zone_free_input.trim().is_empty() {
            None
        } else {
            parse_dzd_minor(&self.zone_free_input)
        };
        let existing_zones: Vec<DeliveryZone> = self
            .zones
            .iter()
            .filter(|z| z.store_id == store_id)
            .cloned()
            .collect();
        let core_input = UpsertDeliveryZoneInput {
            zone_id: self.zone_edit_id.clone(),
            organization_id: m.organization_id.clone(),
            store_id: store_id.clone(),
            wilaya: self.zone_wilaya.clone(),
            commune: self.zone_commune.clone(),
            fee_minor: fee,
            free_threshold_minor: free,
            min_order_minor: min_order,
            estimated_delay_label: self.zone_delay.clone(),
            is_active: self.zone_active,
            existing_zones,
            actor,
            now_iso: now_iso_utc(),
            now_ms: now_ms(),
        };
        match upsert_delivery_zone(core_input) {
            Ok(result) => {
                let payload = ZonePayload {
                    zone_id: if result.zone.id.starts_with("zone-") && self.zone_edit_id.is_none() {
                        None
                    } else {
                        Some(result.zone.id.clone())
                    },
                    wilaya: result.zone.wilaya.clone(),
                    commune: result.zone.commune.clone(),
                    fee_minor: result.zone.fee_minor,
                    free_threshold_minor: result.zone.free_threshold_minor,
                    min_order_minor: result.zone.min_order_minor,
                    estimated_delay_label: result.zone.estimated_delay_label.clone(),
                    is_active: result.zone.is_active,
                };
                let body = build_upsert_zone_body(&m.organization_id, &payload);
                self.error = None;
                self.send(Cmd::ZoneUpsert { body });
            }
            Err(err) => self.error = Some(format!("{} — {}", err.code, err.message)),
        }
    }

    pub(crate) fn show_membres(&mut self, ctx: &egui::Context) {
        let members_snapshot = self.org_members.clone();
        let mut select_id: Option<String> = None;
        let mut do_save = false;
        let stores_snapshot: Vec<(String, String)> = self
            .workspace
            .as_ref()
            .map(|ws| {
                ws.stores
                    .iter()
                    .map(|s| (s.id.clone(), s.name.clone()))
                    .collect()
            })
            .unwrap_or_default();

        egui::SidePanel::left("members_list")
            .default_width(380.0)
            .show(ctx, |ui| {
                ui.heading("Membres de l’organisation");
                egui::ScrollArea::vertical().show(ui, |ui| {
                    for m in &members_snapshot {
                        let sel = self.memb_sel.as_deref() == Some(m.id.as_str());
                        let label = format!(
                            "{} ({}) — {}{}",
                            m.display_name,
                            m.role.as_str(),
                            m.email,
                            if m.is_active { "" } else { " · suspendu" }
                        );
                        if ui.selectable_label(sel, label).clicked() {
                            select_id = Some(m.id.clone());
                        }
                    }
                });
            });

        egui::CentralPanel::default().show(ctx, |ui| {
            let Some(member) = members_snapshot
                .iter()
                .find(|m| Some(&m.id) == self.memb_sel.as_ref())
                .cloned()
            else {
                ui.label("Sélectionnez un membre à modifier. La création d’un compte membre se fait par invitation depuis l’application web.");
                return;
            };
            ui.heading(format!("{} — {}", member.display_name, member.email));
            ui.horizontal(|ui| {
                egui::ComboBox::from_label("Rôle")
                    .selected_text(&self.memb_role)
                    .show_ui(ui, |ui| {
                        for role in ["owner", "admin", "manager", "cashier", "courier"] {
                            if ui.selectable_label(self.memb_role == role, role).clicked() {
                                self.memb_role = role.to_string();
                            }
                        }
                    });
                ui.checkbox(&mut self.memb_active, "Actif");
            });
            ui.horizontal(|ui| {
                ui.label("Remise max (%) :");
                ui.add(egui::TextEdit::singleline(&mut self.memb_discount_input).desired_width(80.0));
                ui.label("Plafond remboursement (DZD) :");
                ui.add(egui::TextEdit::singleline(&mut self.memb_refund_input).desired_width(130.0));
            });
            ui.label("Magasins autorisés :");
            for (id, name) in &stores_snapshot {
                let mut checked = self.memb_store_ids.contains(id);
                if ui.checkbox(&mut checked, name).changed() {
                    if checked {
                        if !self.memb_store_ids.contains(id) {
                            self.memb_store_ids.push(id.clone());
                        }
                    } else {
                        self.memb_store_ids.retain(|s| s != id);
                    }
                }
            }
            if ui
                .add_enabled(self.can(Permission::UsersManage) && !self.busy, egui::Button::new("Enregistrer le membre"))
                .clicked()
            {
                do_save = true;
            }
            if !self.can(Permission::UsersManage) {
                ui.label("Votre rôle ne peut pas gérer les membres (users.manage).");
            }
        });

        if let Some(id) = select_id {
            self.memb_sel = Some(id.clone());
            if let Some(m) = self.org_members.iter().find(|m| m.id == id).cloned() {
                self.memb_role = m.role.as_str().to_string();
                self.memb_active = m.is_active;
                self.memb_discount_input = js_number(m.max_discount_bps as f64 / 100.0);
                self.memb_refund_input = format_dzd_input(m.max_refund_minor);
                self.memb_store_ids = m.store_ids.clone();
            }
        }
        if do_save {
            self.submit_member_update();
        }
    }

    fn submit_member_update(&mut self) {
        let Some(member) = self
            .org_members
            .iter()
            .find(|m| Some(&m.id) == self.memb_sel.as_ref())
            .cloned()
        else {
            return;
        };
        let Some(actor) = self.actor() else {
            return;
        };
        let Some(m) = self.membership().cloned() else {
            return;
        };
        let Some(role) = parse_role(&self.memb_role) else {
            self.error = Some("Rôle invalide.".to_string());
            return;
        };
        let discount_bps = self
            .memb_discount_input
            .trim()
            .replace(',', ".")
            .parse::<f64>()
            .map(|v| (v * 100.0).round() as i64)
            .unwrap_or(member.max_discount_bps);
        let refund_minor =
            parse_dzd_minor(&self.memb_refund_input).unwrap_or(member.max_refund_minor);

        // Domain pre-validation (same rules as the web app).
        let core_input = UpsertOrganizationMemberInput {
            member_id: Some(member.id.clone()),
            organization_id: m.organization_id.clone(),
            display_name: member.display_name.clone(),
            email: member.email.clone(),
            role,
            store_ids: self.memb_store_ids.clone(),
            max_discount_bps: discount_bps,
            max_refund_minor: refund_minor,
            is_active: self.memb_active,
            existing_members: self.org_members.clone(),
            actor,
            now_iso: now_iso_utc(),
            now_ms: now_ms(),
        };
        match upsert_organization_member(core_input) {
            Ok(result) => {
                let body = build_update_member_body(
                    &m.organization_id,
                    &member.id,
                    result.member.role,
                    result.member.is_active,
                    result.member.max_discount_bps,
                    result.member.max_refund_minor,
                    &result.member.store_ids,
                    member.updated_at.as_deref(),
                    &gen_uuid_like(),
                );
                self.error = None;
                self.send(Cmd::MemberUpdate { body });
            }
            Err(err) => self.error = Some(format!("{} — {}", err.code, err.message)),
        }
    }
}

fn ui_empty(ctx: &egui::Context) {
    egui::CentralPanel::default().show(ctx, |ui| {
        ui.label("Chargement des données…");
    });
}

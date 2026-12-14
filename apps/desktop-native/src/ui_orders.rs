//! Native screens: Commandes (web orders), Livreur (deliveries + COD),
//! Retours (returns) and Suivi client (tracking search).

use crate::*;
use eframe::egui;
use pos_core::types::*;
use pos_core::*;
use pos_infra::local_store::*;

fn order_status_label(lang: Lang, status: OrderStatus) -> String {
    match status {
        OrderStatus::Draft => tr(lang, "Brouillon", "Draft", "مسودة"),
        OrderStatus::Placed => tr(lang, "Nouvelle", "New", "جديد"),
        OrderStatus::Accepted => tr(lang, "Acceptée", "Accepted", "مقبول"),
        OrderStatus::Preparing => tr(lang, "En préparation", "In preparation", "قيد التحضير"),
        OrderStatus::ReadyForDispatch => {
            tr(lang, "Prête à partir", "Ready for dispatch", "جاهز للإرسال")
        }
        OrderStatus::Completed => tr(lang, "Terminée", "Completed", "مكتمل"),
        OrderStatus::Cancelled => tr(lang, "Annulée", "Cancelled", "ملغي"),
        OrderStatus::Rejected => tr(lang, "Refusée", "Rejected", "مرفوض"),
    }
}

fn delivery_status_label(lang: Lang, status: DeliveryStatus) -> String {
    match status {
        DeliveryStatus::NotScheduled => tr(lang, "Non programmée", "Not scheduled", "غير مجدول"),
        DeliveryStatus::Scheduled => tr(lang, "Programmée", "Scheduled", "مجدول"),
        DeliveryStatus::Assigned => tr(lang, "Affectée", "Assigned", "تم التعيين"),
        DeliveryStatus::PickedUp => tr(lang, "Prise en charge", "Picked up", "تم الاستلام"),
        DeliveryStatus::InTransit => tr(lang, "En transit", "In transit", "قيد النقل"),
        DeliveryStatus::OutForDelivery => {
            tr(lang, "En livraison", "Out for delivery", "قيد التوصيل")
        }
        DeliveryStatus::Delivered => tr(lang, "Livrée", "Delivered", "تم التوصيل"),
        DeliveryStatus::DeliveryFailed => {
            tr(lang, "Échec de livraison", "Delivery failed", "فشل التوصيل")
        }
        DeliveryStatus::ReturnedToStore => tr(
            lang,
            "Retournée au magasin",
            "Returned to store",
            "أعيد إلى المتجر",
        ),
        DeliveryStatus::ReturnInProgress => tr(
            lang,
            "Retour en cours",
            "Return in progress",
            "العودة جارية",
        ),
    }
}

fn payment_status_label(lang: Lang, status: PaymentStatus) -> String {
    match status {
        PaymentStatus::PendingCollection => tr(
            lang,
            "En attente d’encaissement",
            "Pending collection",
            "بانتظار التحصيل",
        ),
        PaymentStatus::PartiallyCollected => tr(
            lang,
            "Partiellement encaissée",
            "Partially collected",
            "محصل جزئيًا",
        ),
        PaymentStatus::Collected => tr(lang, "Encaissée", "Collected", "محصل"),
        PaymentStatus::CollectionFailed => tr(
            lang,
            "Échec d’encaissement",
            "Collection failed",
            "فشل التحصيل",
        ),
        PaymentStatus::Refunded => tr(lang, "Remboursée", "Refunded", "مسترد"),
        PaymentStatus::Cancelled => tr(lang, "Annulée", "Cancelled", "ملغي"),
    }
}

fn gen_uuid_like() -> String {
    let seed = format!("{}-{}", std::process::id(), now_ms());
    let h1 = deterministic_hash(&seed);
    let h2 = deterministic_hash(&format!("{seed}-cod"));
    let hex: String = format!("{h1}{h2}")
        .chars()
        .filter(|c| c.is_ascii_hexdigit())
        .collect();
    let hex = format!("{hex:0<32}");
    format!(
        "{}-{}-{}-{}-{}",
        &hex[0..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..32]
    )
}

impl PosApp {
    pub(crate) fn can(&self, permission: Permission) -> bool {
        self.actor()
            .map(|a| has_permission(Some(&a), permission))
            .unwrap_or(false)
    }

    fn selected_order_data(&self) -> Option<WebOrder> {
        let id = self.selected_order.as_ref()?;
        self.orders.iter().find(|o| &o.id == id).cloned()
    }

    fn cod_remaining_for(&self, order: &WebOrder) -> i64 {
        let collected: i64 = self
            .collections
            .iter()
            .filter(|c| c.order_id == order.id)
            .map(|c| c.amount_minor)
            .sum();
        (order.total_minor - collected).max(0)
    }

    fn submit_cod(&mut self) {
        let Some(order) = self.selected_order_data() else {
            self.error = Some(self.l(
                "Sélectionnez d’abord une commande.",
                "Select an order first.",
                "اختر طلبًا أولًا.",
            ));
            return;
        };
        let recipient = self.cod_recipient.trim().to_string();
        if recipient.is_empty() {
            self.error = Some(self.l(
                "Le nom du réceptionnaire est requis.",
                "Recipient name is required.",
                "اسم المستلم مطلوب.",
            ));
            return;
        }
        if !(self.cod_otp.len() == 4 && self.cod_otp.bytes().all(|b| b.is_ascii_digit())) {
            self.error = Some(self.l(
                "Le code OTP doit contenir exactement 4 chiffres.",
                "The OTP code must contain exactly 4 digits.",
                "يجب أن يحتوي رمز OTP على 4 أرقام بالضبط.",
            ));
            return;
        }
        let has_signature = self.signature_strokes.iter().any(|s| s.len() > 1);
        if !has_signature {
            self.error = Some(self.l(
                "La signature du client est obligatoire.",
                "Customer signature is required.",
                "توقيع الزبون إلزامي.",
            ));
            return;
        }
        let remaining = self.cod_remaining_for(&order);
        let amount = match parse_dzd_minor(&self.cod_amount_input) {
            Some(v) => v,
            None => {
                self.error = Some(self.l(
                    "Montant COD invalide.",
                    "Invalid COD amount.",
                    "مبلغ COD غير صالح.",
                ));
                return;
            }
        };
        if amount <= 0 || amount > remaining {
            self.error = Some(format!(
                "Le montant ne peut pas dépasser le solde restant de {}.",
                format_money_dzd(remaining)
            ));
            return;
        }
        let Some(membership) = self.membership().cloned() else {
            return;
        };
        let key = gen_uuid_like();
        let signature_path = format!("{}/{}/{}.png", membership.organization_id, order.id, key);
        self.error = None;
        let strokes: Vec<Vec<(f32, f32)>> = self
            .signature_strokes
            .iter()
            .map(|s| s.iter().map(|p| (p.x, p.y)).collect())
            .collect();
        self.send(Cmd::RecordCod {
            order_id: order.id.clone(),
            amount_minor: amount,
            recipient_name: recipient,
            otp: self.cod_otp.trim().to_string(),
            strokes,
            signature_path,
            idempotency_key: key,
        });
    }

    fn submit_reconcile(&mut self) {
        let Some(membership) = self.membership().cloned() else {
            return;
        };
        let Some(store) = self.selected_store_data().cloned() else {
            return;
        };
        if self.reconcile_courier_uid.is_empty() {
            self.error = Some(self.l(
                "Sélectionnez un livreur.",
                "Select a courier.",
                "اختر مندوبًا.",
            ));
            return;
        }
        let handed = match parse_dzd_minor(&self.reconcile_handed_input) {
            Some(v) => v,
            None => {
                self.error = Some(self.l(
                    "Montant remis invalide.",
                    "Invalid handed-over amount.",
                    "المبلغ المسلم غير صالح.",
                ));
                return;
            }
        };
        let justification = {
            let trimmed = self.reconcile_justification.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        };
        self.error = None;
        self.send(Cmd::ReconcileCod {
            org_id: membership.organization_id.clone(),
            store_id: store.id.clone(),
            courier_uid: self.reconcile_courier_uid.clone(),
            handed_over_minor: handed,
            justification,
            idempotency_key: gen_uuid_like(),
        });
    }

    fn submit_return_create(&mut self) {
        let Some(actor) = self.actor() else {
            self.error = Some(self.l(
                "Aucun membre connecté.",
                "No member connected.",
                "لا يوجد عضو متصل.",
            ));
            return;
        };
        let qty: f64 = match self.ret_qty_input.trim().replace(',', ".").parse() {
            Ok(v) => v,
            Err(_) => {
                self.error =
                    Some(self.l("Quantité invalide.", "Invalid quantity.", "كمية غير صالحة."));
                return;
            }
        };
        let (source_type, source_sale, source_order) = match self.ret_source_type.as_str() {
            "web_order" => {
                let order = self
                    .orders
                    .iter()
                    .find(|o| o.id == self.ret_source_id)
                    .cloned();
                (ReturnSourceType::WebOrder, None, order)
            }
            _ => {
                let sale = self
                    .session_sales
                    .iter()
                    .find(|s| s.id == self.ret_source_id)
                    .cloned();
                (ReturnSourceType::PosSale, sale, None)
            }
        };
        if self.ret_product_id.is_empty() {
            self.error = Some(self.l(
                "Sélectionnez un article du document source.",
                "Select an item from the source document.",
                "اختر منتجًا من المستند المصدر.",
            ));
            return;
        }
        let input = CreateReturnRequestInput {
            return_id: format!("ret-{}", now_ms()),
            return_number: format!(
                "RET-{}-{:04}",
                now_iso_utc().get(..4).unwrap_or("2026"),
                self.returns.len() + 1
            ),
            source_type,
            source_sale,
            source_order,
            requested_items: vec![ReturnRequestItem {
                product_id: self.ret_product_id.clone(),
                quantity: qty,
            }],
            existing_returns: self.returns.clone(),
            reason: self.ret_reason.clone(),
            actor_uid: actor.auth_user_id.clone(),
            actor_member: Some(actor),
            now_iso: now_iso_utc(),
        };
        self.error = None;
        self.send(Cmd::ReturnCreate { input });
    }

    fn process_selected_return(
        &mut self,
        next_status: ReturnStatus,
        condition: Option<InspectionCondition>,
    ) {
        let Some(ret_id) = self.selected_return.clone() else {
            return;
        };
        let Some(ret) = self.returns.iter().find(|r| r.id == ret_id).cloned() else {
            return;
        };
        let Some(actor) = self.actor() else {
            return;
        };
        let warehouse_id = self
            .selected_store_data()
            .map(|s| s.warehouse_id.clone())
            .unwrap_or_default();
        let Some(membership) = self.membership().cloned() else {
            return;
        };
        self.error = None;
        self.send(Cmd::ReturnProcess {
            input: ProcessReturnStepInput {
                ret,
                next_status,
                actor,
                warehouse_id: warehouse_id.clone(),
                condition,
                now_iso: now_iso_utc(),
            },
            org_id: membership.organization_id,
            store_id: self
                .returns
                .iter()
                .find(|r| r.id == ret_id)
                .map(|r| r.store_id.clone())
                .unwrap_or_default(),
            warehouse_id,
        });
    }

    fn order_detail(&mut self, ui: &mut egui::Ui, order: &WebOrder) {
        ui.label(format!(
            "{} — {} — {}",
            order.order_number, order.customer_name, order.customer_phone
        ));
        ui.label(format!(
            "{} · {} · {}",
            order.wilaya, order.commune, order.address_line
        ));
        if let Some(landmark) = &order.landmark {
            ui.label(format!(
                "{} : {}",
                self.l("Repère", "Landmark", "معلم"),
                landmark
            ));
        }
        ui.separator();
        for line in &order.lines {
            ui.label(format!(
                "{} × {} — {}",
                js_number(line.quantity),
                display_text(&line.snapshot_name),
                format_money_dzd(line.line_total_minor)
            ));
        }
        ui.separator();
        ui.label(format!(
            "{} : {}",
            self.l("Sous-total", "Subtotal", "المجموع الفرعي"),
            format_money_dzd(order.subtotal_minor)
        ));
        ui.label(format!(
            "{} : {}",
            self.l("Livraison", "Delivery", "التوصيل"),
            format_money_dzd(order.delivery_fee_minor)
        ));
        ui.label(format!(
            "{} : {}",
            self.l("Total", "Total", "المجموع"),
            format_money_dzd(order.total_minor)
        ));
        let collected = self
            .collections
            .iter()
            .filter(|c| c.order_id == order.id)
            .map(|c| c.amount_minor)
            .sum::<i64>();
        if collected > 0 {
            ui.label(format!(
                "{} : {}",
                self.l("Encaissé COD", "COD collected", "المحصل نقدًا عند التوصيل"),
                format_money_dzd(collected)
            ));
        }
        ui.label(format!(
            "{} : {}",
            self.l("Commande", "Order", "الطلب"),
            order_status_label(self.lang, order.order_status)
        ));
        ui.label(format!(
            "{} : {}",
            self.l("Livraison", "Delivery", "التوصيل"),
            delivery_status_label(self.lang, order.delivery_status)
        ));
        ui.label(format!(
            "{} : {}",
            self.l("Paiement", "Payment", "الدفع"),
            payment_status_label(self.lang, order.payment_status)
        ));
        if let Some(courier) = &order.assigned_courier_name {
            ui.label(format!(
                "{} : {}",
                self.l("Livreur", "Courier", "المندوب"),
                courier
            ));
        }
    }

    pub(crate) fn show_commandes(&mut self, ctx: &egui::Context) {
        let mut select_id: Option<String> = None;
        let store_filter = self.selected_store.clone();
        let rows: Vec<(String, String, String, i64, String)> = self
            .orders
            .iter()
            .filter(|o| o.store_id.is_empty() || o.store_id == store_filter)
            .map(|o| {
                (
                    o.id.clone(),
                    o.order_number.clone(),
                    display_text(&o.customer_name),
                    o.total_minor,
                    order_status_label(self.lang, o.order_status).to_string(),
                )
            })
            .collect();
        let order = self.selected_order_data();
        let mut do_transition: Option<OrderStatus> = None;
        let mut do_assign = false;

        egui::SidePanel::left("orders_list")
            .default_width(360.0)
            .show(ctx, |ui| {
                ui.heading(self.l("Commandes web", "Web orders", "طلبات الويب"));
                egui::ScrollArea::vertical().show(ui, |ui| {
                    for (id, number, customer, total, status) in &rows {
                        let selected = self.selected_order.as_deref() == Some(id.as_str());
                        let label = format!(
                            "{number} — {customer} — {} ({status})",
                            format_money_dzd(*total)
                        );
                        if ui.selectable_label(selected, label).clicked() {
                            select_id = Some(id.clone());
                        }
                    }
                });
            });

        egui::CentralPanel::default().show(ctx, |ui| {
            let Some(order) = &order else {
                ui.label(self.l(
                    "Sélectionnez une commande.",
                    "Select an order.",
                    "اختر طلبًا.",
                ));
                return;
            };
            self.order_detail(ui, order);
            ui.add_space(10.0);
            ui.label(egui::RichText::new("Statut de la commande").strong());
            ui.horizontal(|ui| {
                for next in valid_order_transitions(order.order_status) {
                    if ui.button(order_status_label(self.lang, *next)).clicked() {
                        do_transition = Some(*next);
                    }
                }
            });
            ui.add_space(10.0);
            ui.label(
                egui::RichText::new(self.l(
                    "Affecter un livreur",
                    "Assign a courier",
                    "تعيين مندوب",
                ))
                .strong(),
            );
            let couriers: Vec<(String, String)> = self
                .org_members
                .iter()
                .filter(|m| m.role == StaffRole::Courier && m.is_active)
                .map(|m| (m.auth_user_id.clone(), m.display_name.clone()))
                .collect();
            if couriers.is_empty() {
                ui.label(self.l(
                    "Aucun livreur actif dans l’organisation.",
                    "No active courier in the organization.",
                    "لا يوجد مندوب نشط في المنظمة.",
                ));
            } else {
                if self.assign_courier_uid.is_empty() {
                    self.assign_courier_uid = order
                        .assigned_courier_uid
                        .clone()
                        .unwrap_or_else(|| couriers[0].0.clone());
                }
                let current_name = couriers
                    .iter()
                    .find(|(uid, _)| *uid == self.assign_courier_uid)
                    .map(|(_, name)| name.clone())
                    .unwrap_or_default();
                egui::ComboBox::from_label("Livreur")
                    .selected_text(current_name)
                    .show_ui(ui, |ui| {
                        for (uid, name) in &couriers {
                            if ui
                                .selectable_label(self.assign_courier_uid == *uid, name)
                                .clicked()
                            {
                                self.assign_courier_uid = uid.clone();
                            }
                        }
                    });
                if ui
                    .add_enabled(
                        self.can(Permission::DeliveriesAssign) && !self.busy,
                        egui::Button::new(self.l("Affecter", "Assign", "تعيين")),
                    )
                    .clicked()
                {
                    do_assign = true;
                }
            }
        });

        if let Some(id) = select_id {
            self.selected_order = Some(id);
            self.assign_courier_uid.clear();
            self.signature_strokes.clear();
            self.cod_otp.clear();
        }
        if let (Some(next), Some(order)) = (do_transition, order) {
            self.send(Cmd::TransitionOrder {
                order_id: order.id.clone(),
                next,
                note: None,
            });
        }
        if do_assign {
            if let Some(order) = self.selected_order_data() {
                self.send(Cmd::AssignCourier {
                    order_id: order.id.clone(),
                    courier_uid: self.assign_courier_uid.clone(),
                });
            }
        }
    }

    pub(crate) fn show_livreur(&mut self, ctx: &egui::Context) {
        let my_uid = self
            .membership()
            .map(|m| m.auth_user_id.clone())
            .unwrap_or_default();
        let is_courier = self
            .membership()
            .map(|m| m.role == StaffRole::Courier)
            .unwrap_or(false);
        let store_filter = self.selected_store.clone();
        let rows: Vec<(String, String, String, String)> = self
            .orders
            .iter()
            .filter(|o| {
                (o.store_id.is_empty() || o.store_id == store_filter)
                    && (!is_courier || o.assigned_courier_uid.as_deref() == Some(my_uid.as_str()))
            })
            .map(|o| {
                (
                    o.id.clone(),
                    o.order_number.clone(),
                    display_text(&o.customer_name),
                    delivery_status_label(self.lang, o.delivery_status).to_string(),
                )
            })
            .collect();
        let order = self.selected_order_data();
        let mut select_id: Option<String> = None;
        let mut do_delivery: Option<DeliveryStatus> = None;
        let mut do_cod = false;
        let mut do_reconcile = false;
        let mut clear_signature = false;

        egui::SidePanel::left("deliveries_list")
            .default_width(360.0)
            .show(ctx, |ui| {
                ui.heading(self.l("Livraisons", "Deliveries", "عمليات التوصيل"));
                egui::ScrollArea::vertical().show(ui, |ui| {
                    for (id, number, customer, status) in &rows {
                        let selected = self.selected_order.as_deref() == Some(id.as_str());
                        let label = format!("{number} — {customer} ({status})");
                        if ui.selectable_label(selected, label).clicked() {
                            select_id = Some(id.clone());
                        }
                    }
                });
            });

        egui::CentralPanel::default().show(ctx, |ui| {
            egui::ScrollArea::vertical().show(ui, |ui| {
                let Some(order) = &order else {
                    ui.label(self.l(
                        "Sélectionnez une livraison.",
                        "Select a delivery.",
                        "اختر توصيلًا.",
                    ));
                    ui.add_space(16.0);
                    self.show_reconcile_section(ui, &mut do_reconcile);
                    return;
                };
                self.order_detail(ui, order);
                ui.add_space(8.0);
                ui.label(
                    egui::RichText::new(self.l(
                        "Avancer la livraison",
                        "Advance delivery",
                        "تقدم التوصيل",
                    ))
                    .strong(),
                );
                ui.horizontal(|ui| {
                    for next in valid_delivery_transitions(order.delivery_status) {
                        // « Livrée » passe par l’encaissement COD ci-dessous.
                        if *next == DeliveryStatus::Delivered || *next == DeliveryStatus::Assigned {
                            continue;
                        }
                        if ui.button(delivery_status_label(self.lang, *next)).clicked() {
                            do_delivery = Some(*next);
                        }
                    }
                });
                if order.delivery_status == DeliveryStatus::OutForDelivery {
                    ui.add_space(6.0);
                    ui.horizontal(|ui| {
                        ui.label(self.l("Motif d’échec :", "Failure reason:", "سبب الفشل :"));
                        ui.add(
                            egui::TextEdit::singleline(&mut self.failed_reason)
                                .desired_width(260.0),
                        );
                        if ui
                            .button(self.l("Enregistrer l’échec", "Record failure", "تسجيل الفشل"))
                            .clicked()
                        {
                            do_delivery = Some(DeliveryStatus::DeliveryFailed);
                        }
                    });
                }

                let remaining = self.cod_remaining_for(order);
                if order.delivery_status == DeliveryStatus::OutForDelivery && remaining > 0 {
                    ui.add_space(12.0);
                    ui.separator();
                    ui.heading(self.l(
                        "Encaissement COD à la remise",
                        "COD collection on delivery",
                        "تحصيل عند التسليم",
                    ));
                    ui.label(format!(
                        "{} : {}",
                        self.l(
                            "Solde restant à encaisser",
                            "Remaining balance to collect",
                            "الرصيد المتبقي للتحصيل"
                        ),
                        format_money_dzd(remaining)
                    ));
                    ui.horizontal(|ui| {
                        ui.label(self.l(
                            "Montant encaissé (DZD) :",
                            "Amount collected (DZD):",
                            "المبلغ المحصل (دج) :",
                        ));
                        ui.add(
                            egui::TextEdit::singleline(&mut self.cod_amount_input)
                                .hint_text(format_dzd_input(remaining))
                                .desired_width(130.0),
                        );
                    });
                    ui.horizontal(|ui| {
                        ui.label(self.l("Reçu par :", "Received by:", "استلمه :"));
                        ui.add(
                            egui::TextEdit::singleline(&mut self.cod_recipient)
                                .desired_width(240.0),
                        );
                        ui.label(self.l("Code OTP :", "OTP code:", "رمز OTP :"));
                        ui.add(
                            egui::TextEdit::singleline(&mut self.cod_otp)
                                .hint_text(tr(self.lang, "4 chiffres", "4 digits", "4 أرقام"))
                                .desired_width(90.0),
                        );
                    });
                    ui.label(self.l(
                        "Signature du client :",
                        "Customer signature:",
                        "توقيع الزبون :",
                    ));
                    // Signature pad: strokes stored relative to the pad rect.
                    let pad_size = egui::vec2(560.0, 150.0);
                    let (rect, pad_response) =
                        ui.allocate_exact_size(pad_size, egui::Sense::drag());
                    {
                        let painter = ui.painter_at(rect);
                        painter.rect_filled(rect, 4.0, egui::Color32::WHITE);
                        painter.rect_stroke(
                            rect,
                            4.0,
                            egui::Stroke::new(1.0_f32, egui::Color32::from_rgb(120, 120, 120)),
                            egui::StrokeKind::Inside,
                        );
                        for stroke in &self.signature_strokes {
                            for pair in stroke.windows(2) {
                                painter.line_segment(
                                    [rect.min + pair[0].to_vec2(), rect.min + pair[1].to_vec2()],
                                    egui::Stroke::new(2.0_f32, egui::Color32::BLACK),
                                );
                            }
                        }
                    }
                    if pad_response.drag_started() {
                        self.signature_strokes.push(Vec::new());
                    }
                    if pad_response.dragged() {
                        if let Some(pos) = pad_response.interact_pointer_pos() {
                            let rel = pos - rect.min;
                            if let Some(last) = self.signature_strokes.last_mut() {
                                last.push(egui::pos2(rel.x, rel.y));
                            }
                        }
                    }
                    ui.horizontal(|ui| {
                        if ui
                            .button(self.l(
                                "Effacer la signature",
                                "Clear signature",
                                "مسح التوقيع",
                            ))
                            .clicked()
                        {
                            clear_signature = true;
                        }
                        let can_cod = self.can(Permission::CodRecordCollection)
                            && !self.busy
                            && !self.cod_amount_input.trim().is_empty();
                        if ui
                            .add_enabled(
                                can_cod,
                                egui::Button::new(self.l(
                                    "Enregistrer l’encaissement",
                                    "Record collection",
                                    "تسجيل التحصيل",
                                )),
                            )
                            .clicked()
                        {
                            do_cod = true;
                        }
                    });
                    if !self.can(Permission::CodRecordCollection) {
                        ui.label(self.l(
                            "Votre rôle ne peut pas enregistrer d’encaissement COD.",
                            "Your role cannot record COD collections.",
                            "لا يمكن لدورك تسجيل تحصيل COD.",
                        ));
                    }
                }

                ui.add_space(16.0);
                ui.separator();
                self.show_reconcile_section(ui, &mut do_reconcile);
            });
        });

        if let Some(id) = select_id {
            self.selected_order = Some(id);
            self.signature_strokes.clear();
            self.cod_otp.clear();
            self.cod_amount_input.clear();
            if let Some(order) = self.selected_order_data() {
                let remaining = self.cod_remaining_for(&order);
                self.cod_amount_input = format_dzd_input(remaining);
            }
        }
        if clear_signature {
            self.signature_strokes.clear();
        }
        if let (Some(next), Some(order)) = (do_delivery, self.selected_order_data()) {
            let note = if next == DeliveryStatus::DeliveryFailed
                && !self.failed_reason.trim().is_empty()
            {
                Some(self.failed_reason.trim().to_string())
            } else if !self.delivery_note.trim().is_empty() {
                Some(self.delivery_note.trim().to_string())
            } else {
                None
            };
            self.send(Cmd::TransitionDelivery {
                order_id: order.id.clone(),
                next,
                note,
            });
            if next == DeliveryStatus::DeliveryFailed {
                self.failed_reason.clear();
            }
        }
        if do_cod {
            self.submit_cod();
        }
        if do_reconcile {
            self.submit_reconcile();
        }
    }

    fn show_reconcile_section(&mut self, ui: &mut egui::Ui, do_reconcile: &mut bool) {
        if !self.can(Permission::CodReconcile) {
            return;
        }
        ui.label(egui::RichText::new("Rapprochement de caisse livreur").strong());
        let couriers: Vec<(String, String)> = self
            .org_members
            .iter()
            .filter(|m| m.role == StaffRole::Courier && m.is_active)
            .map(|m| (m.auth_user_id.clone(), m.display_name.clone()))
            .collect();
        if couriers.is_empty() {
            ui.label(self.l(
                "Aucun livreur actif.",
                "No active courier.",
                "لا يوجد مندوب نشط.",
            ));
            return;
        }
        if self.reconcile_courier_uid.is_empty() {
            self.reconcile_courier_uid = couriers[0].0.clone();
        }
        let current_name = couriers
            .iter()
            .find(|(uid, _)| *uid == self.reconcile_courier_uid)
            .map(|(_, name)| name.clone())
            .unwrap_or_default();
        ui.horizontal(|ui| {
            egui::ComboBox::from_label("Livreur")
                .selected_text(current_name)
                .show_ui(ui, |ui| {
                    for (uid, name) in &couriers {
                        if ui
                            .selectable_label(self.reconcile_courier_uid == *uid, name)
                            .clicked()
                        {
                            self.reconcile_courier_uid = uid.clone();
                        }
                    }
                });
            let pending_sum: i64 = self
                .collections
                .iter()
                .filter(|c| c.courier_uid == self.reconcile_courier_uid && !c.reconciled)
                .map(|c| c.amount_minor)
                .sum();
            ui.label(format!(
                "{} : {}",
                self.l("Attendu", "Expected", "المتوقع"),
                format_money_dzd(pending_sum)
            ));
        });
        ui.horizontal(|ui| {
            ui.label(self.l("Remis (DZD) :", "Handed over (DZD):", "المسلم (دج) :"));
            ui.add(
                egui::TextEdit::singleline(&mut self.reconcile_handed_input).desired_width(120.0),
            );
            ui.label(self.l(
                "Justification (si écart) :",
                "Justification (if variance):",
                "التبرير (عند وجود فرق) :",
            ));
            ui.add(
                egui::TextEdit::singleline(&mut self.reconcile_justification).desired_width(220.0),
            );
        });
        if ui
            .add_enabled(
                !self.busy,
                egui::Button::new(self.l("Rapprocher", "Reconcile", "تسوية")),
            )
            .clicked()
        {
            *do_reconcile = true;
        }
        if !self.reconciliations.is_empty() {
            ui.add_space(6.0);
            for rec in self.reconciliations.iter().take(5) {
                ui.label(format!(
                    "{} — {} remis sur {} attendus (écart {})",
                    rec.created_at,
                    format_money_dzd(rec.handed_over_minor),
                    format_money_dzd(rec.expected_minor),
                    format_money_dzd(rec.variance_minor)
                ));
            }
        }
    }

    pub(crate) fn show_retours(&mut self, ctx: &egui::Context) {
        let mut select_return: Option<String> = None;
        let returns_snapshot = self.returns.clone();
        let selected = returns_snapshot
            .iter()
            .find(|r| Some(&r.id) == self.selected_return.as_ref())
            .cloned();
        let mut do_approve = false;
        let mut do_inspect_ok = false;
        let mut do_inspect_bad = false;
        let mut do_refund = false;
        let mut do_restock = false;
        let mut do_create = false;
        let mut product_pick: Option<(String, String)> = None;

        egui::SidePanel::left("returns_list")
            .default_width(360.0)
            .show(ctx, |ui| {
                ui.heading(self.l("Retours", "Returns", "المرتجعات"));
                egui::ScrollArea::vertical().show(ui, |ui| {
                    for ret in &returns_snapshot {
                        let sel = self.selected_return.as_deref() == Some(ret.id.as_str());
                        let label = format!(
                            "{} — {} — {}",
                            ret.return_number,
                            ret.source_reference,
                            format_money_dzd(ret.refund_amount_minor)
                        );
                        if ui.selectable_label(sel, label).clicked() {
                            select_return = Some(ret.id.clone());
                        }
                    }
                });
                if returns_snapshot.is_empty() {
                    ui.label(self.l(
                        "Aucun retour enregistré sur ce poste.",
                        "No returns recorded on this workstation.",
                        "لا توجد مرتجعات مسجلة على هذا الجهاز.",
                    ));
                }
            });

        egui::CentralPanel::default().show(ctx, |ui| {
            egui::ScrollArea::vertical().show(ui, |ui| {
                if let Some(ret) = &selected {
                    ui.heading(format!("{} — {}", ret.return_number, ret.source_reference));
                    ui.label(format!(
                        "{} : {}",
                        self.l("Statut", "Status", "الحالة"),
                        ret.status.as_str()
                    ));
                    ui.label(format!(
                        "{} : {}",
                        self.l("Motif", "Reason", "السبب"),
                        ret.reason
                    ));
                    ui.label(format!(
                        "{} : {}",
                        self.l("Inspection", "Inspection", "الفحص"),
                        ret.inspection_condition.as_str()
                    ));
                    ui.label(format!(
                        "{} : {}",
                        self.l("Remboursement", "Refund", "المبلغ المسترد"),
                        format_money_dzd(ret.refund_amount_minor)
                    ));
                    for line in &ret.lines {
                        ui.label(format!(
                            "{} × {}",
                            js_number(line.quantity),
                            line.snapshot_name
                        ));
                    }
                    ui.add_space(8.0);
                    ui.horizontal(|ui| {
                        if ui
                            .button(self.l("Approuver", "Approve", "موافقة"))
                            .clicked()
                        {
                            do_approve = true;
                        }
                        if ui
                            .button(self.l(
                                "Inspecter : revendable",
                                "Inspect: resellable",
                                "فحص: قابل لإعادة البيع",
                            ))
                            .clicked()
                        {
                            do_inspect_ok = true;
                        }
                        if ui
                            .button(self.l(
                                "Inspecter : endommagé",
                                "Inspect: damaged",
                                "فحص: تالف",
                            ))
                            .clicked()
                        {
                            do_inspect_bad = true;
                        }
                        if ui
                            .button(self.l("Rembourser", "Refund", "استرداد"))
                            .clicked()
                        {
                            do_refund = true;
                        }
                        if ui
                            .button(self.l("Réintégrer au stock", "Restock", "إعادة إلى المخزون"))
                            .clicked()
                        {
                            do_restock = true;
                        }
                    });
                } else {
                    ui.label(self.l(
                        "Sélectionnez un retour, ou créez-en un ci-dessous.",
                        "Select a return, or create one below.",
                        "اختر مرتجعًا أو أنشئ مرتجعًا أدناه.",
                    ));
                }

                ui.add_space(16.0);
                ui.separator();
                ui.heading(self.l("Créer un retour", "Create a return", "إنشاء مرتجع"));
                ui.horizontal(|ui| {
                    egui::ComboBox::from_label(self.l("Source", "Source", "المصدر"))
                        .selected_text(if self.ret_source_type == "web_order" {
                            "Commande web"
                        } else {
                            "Vente de caisse"
                        })
                        .show_ui(ui, |ui| {
                            if ui
                                .selectable_label(
                                    self.ret_source_type == "pos_sale",
                                    "Vente de caisse",
                                )
                                .clicked()
                            {
                                self.ret_source_type = "pos_sale".to_string();
                                self.ret_source_id.clear();
                                self.ret_product_id.clear();
                            }
                            if ui
                                .selectable_label(
                                    self.ret_source_type == "web_order",
                                    "Commande web",
                                )
                                .clicked()
                            {
                                self.ret_source_type = "web_order".to_string();
                                self.ret_source_id.clear();
                                self.ret_product_id.clear();
                            }
                        });
                });

                // Source document combo.
                let sources: Vec<(String, String)> = if self.ret_source_type == "web_order" {
                    self.orders
                        .iter()
                        .map(|o| {
                            (
                                o.id.clone(),
                                format!("{} — {}", o.order_number, o.customer_name),
                            )
                        })
                        .collect()
                } else {
                    self.session_sales
                        .iter()
                        .map(|s| {
                            (
                                s.id.clone(),
                                format!(
                                    "{} — {}",
                                    s.receipt_number,
                                    format_money_dzd(s.total_minor)
                                ),
                            )
                        })
                        .collect()
                };
                if sources.is_empty() {
                    ui.label(self.l(
                        "Aucun document source disponible (sessions/ventes chargées).",
                        "No source document available (loaded sessions/sales).",
                        "لا يوجد مستند مصدر متاح (الجلسات/المبيعات المحملة).",
                    ));
                } else {
                    if !sources.iter().any(|(id, _)| *id == self.ret_source_id) {
                        self.ret_source_id = sources[0].0.clone();
                    }
                    let current = sources
                        .iter()
                        .find(|(id, _)| *id == self.ret_source_id)
                        .map(|(_, label)| label.clone())
                        .unwrap_or_default();
                    egui::ComboBox::from_label(self.l("Document", "Document", "المستند"))
                        .selected_text(current)
                        .show_ui(ui, |ui| {
                            for (id, label) in &sources {
                                if ui
                                    .selectable_label(self.ret_source_id == *id, label)
                                    .clicked()
                                {
                                    self.ret_source_id = id.clone();
                                    self.ret_product_id.clear();
                                }
                            }
                        });
                }

                // Product combo from source lines.
                let source_lines: Vec<(String, String)> = if self.ret_source_type == "web_order" {
                    self.orders
                        .iter()
                        .find(|o| o.id == self.ret_source_id)
                        .map(|o| {
                            o.lines
                                .iter()
                                .map(|l| (l.product_id.clone(), display_text(&l.snapshot_name)))
                                .collect()
                        })
                        .unwrap_or_default()
                } else {
                    self.session_sales
                        .iter()
                        .find(|s| s.id == self.ret_source_id)
                        .map(|s| {
                            s.lines
                                .iter()
                                .map(|l| (l.product_id.clone(), display_text(&l.snapshot_name)))
                                .collect()
                        })
                        .unwrap_or_default()
                };
                if !source_lines.is_empty() {
                    if self.ret_product_id.is_empty() {
                        self.ret_product_id = source_lines[0].0.clone();
                        self.ret_product_name = source_lines[0].1.clone();
                    }
                    egui::ComboBox::from_label(self.l("Article", "Item", "المنتج"))
                        .selected_text(&self.ret_product_name)
                        .show_ui(ui, |ui| {
                            for (pid, name) in &source_lines {
                                if ui
                                    .selectable_label(self.ret_product_id == *pid, name)
                                    .clicked()
                                {
                                    product_pick = Some((pid.clone(), name.clone()));
                                }
                            }
                        });
                }

                ui.horizontal(|ui| {
                    ui.label(self.l("Quantité :", "Quantity:", "الكمية :"));
                    ui.add(egui::TextEdit::singleline(&mut self.ret_qty_input).desired_width(80.0));
                    ui.label(self.l("Motif :", "Reason:", "السبب :"));
                    ui.add(egui::TextEdit::singleline(&mut self.ret_reason).desired_width(280.0));
                });
                if ui
                    .add_enabled(
                        !self.busy,
                        egui::Button::new(self.l(
                            "Créer la demande",
                            "Create request",
                            "إنشاء الطلب",
                        )),
                    )
                    .clicked()
                {
                    do_create = true;
                }
            });
        });

        if let Some(id) = select_return {
            self.selected_return = Some(id);
        }
        if let Some((pid, name)) = product_pick {
            self.ret_product_id = pid;
            self.ret_product_name = name;
        }
        if do_approve {
            self.process_selected_return(ReturnStatus::Approved, None);
        }
        if do_inspect_ok {
            self.process_selected_return(
                ReturnStatus::Inspected,
                Some(InspectionCondition::Resellable),
            );
        }
        if do_inspect_bad {
            self.process_selected_return(
                ReturnStatus::Inspected,
                Some(InspectionCondition::Damaged),
            );
        }
        if do_refund {
            self.process_selected_return(ReturnStatus::Refunded, None);
        }
        if do_restock {
            self.process_selected_return(ReturnStatus::Restocked, None);
        }
        if do_create {
            self.submit_return_create();
        }
    }

    pub(crate) fn show_suivi(&mut self, ctx: &egui::Context) {
        let mut select_id: Option<String> = None;
        let query = self.tracking_query.trim().to_lowercase();
        let matches: Vec<(String, String, String, String)> = if query.is_empty() {
            Vec::new()
        } else {
            self.orders
                .iter()
                .filter(|o| {
                    o.order_number.to_lowercase().contains(&query)
                        || o.customer_phone.contains(&query)
                        || o.customer_name.to_lowercase().contains(&query)
                        || o.id.contains(&query)
                })
                .map(|o| {
                    (
                        o.id.clone(),
                        o.order_number.clone(),
                        display_text(&o.customer_name),
                        format!(
                            "{} · {} · {}",
                            order_status_label(self.lang, o.order_status),
                            delivery_status_label(self.lang, o.delivery_status),
                            payment_status_label(self.lang, o.payment_status)
                        ),
                    )
                })
                .collect()
        };
        let selected = self.selected_order_data();

        egui::SidePanel::left("tracking_list")
            .default_width(360.0)
            .show(ctx, |ui| {
                ui.heading(self.l("Suivi client", "Client tracking", "تتبع العميل"));
                ui.add(
                    egui::TextEdit::singleline(&mut self.tracking_query)
                        .hint_text("N° commande, téléphone ou nom…")
                        .desired_width(320.0),
                );
                egui::ScrollArea::vertical().show(ui, |ui| {
                    for (id, number, customer, statuses) in &matches {
                        let sel = self.selected_order.as_deref() == Some(id.as_str());
                        if ui
                            .selectable_label(sel, format!("{number} — {customer}\n{statuses}"))
                            .clicked()
                        {
                            select_id = Some(id.clone());
                        }
                    }
                    if query.is_empty() {
                        ui.label(self.l(
                            "Saisissez un numéro de commande, un téléphone ou un nom.",
                            "Enter an order number, phone or name.",
                            "أدخل رقم طلب أو هاتفًا أو اسمًا.",
                        ));
                    } else if matches.is_empty() {
                        ui.label(self.l(
                            "Aucune commande trouvée.",
                            "No order found.",
                            "لم يتم العثور على أي طلب.",
                        ));
                    }
                });
            });

        egui::CentralPanel::default().show(ctx, |ui| {
            let Some(order) = &selected else {
                ui.label(self.l(
                    "Sélectionnez une commande pour voir son suivi.",
                    "Select an order to see its tracking.",
                    "اختر طلبًا لعرض تتبعه.",
                ));
                return;
            };
            self.order_detail(ui, order);
            ui.add_space(10.0);
            ui.label(egui::RichText::new("Historique").strong());
            if order.timeline.is_empty() {
                ui.label(self.l(
                    "Aucun événement enregistré.",
                    "No recorded events.",
                    "لا توجد أحداث مسجلة.",
                ));
            }
            for entry in &order.timeline {
                let who = if entry.actor_name.is_empty() {
                    entry.actor_uid.clone()
                } else {
                    entry.actor_name.clone()
                };
                ui.label(format!(
                    "{} — {} · {} → {} · {who}{}",
                    entry.timestamp,
                    entry.dimension.as_str(),
                    entry.from_state,
                    entry.to_state,
                    entry
                        .note
                        .as_ref()
                        .map(|n| format!(" — {n}"))
                        .unwrap_or_default()
                ));
            }
        });

        if let Some(id) = select_id {
            self.selected_order = Some(id);
        }
    }
}

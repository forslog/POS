use std::str::FromStr;
use std::time::Duration;

use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    Extension, Json,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use pos_core::{
    reports::compute_session_z_report,
    types::{PaymentMethod, Permission, RegisterSession, RegisterSessionStatus, Sale},
};
use serde::{Deserialize, Serialize};
use tokio::{io::AsyncWriteExt, net::TcpStream};
use uuid::Uuid;

use crate::{
    auth::AuthenticatedActor,
    context::{append_audit_event, has_any_store_permission, json_error, resolve_store_scope},
    pos::load_sale_with_lines,
    reports::StoreSettingsDto,
    AppState,
};

#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PrinterTarget {
    Tcp { host: String, port: u16 },
    WindowsSpooler { printer_name: String },
}

#[derive(Deserialize)]
pub struct ReceiptPreviewQuery {
    pub width: Option<usize>,
}

#[derive(Deserialize)]
pub struct PrintSaleRequest {
    pub sale_id: Uuid,
    pub target: PrinterTarget,
    pub paper_width: Option<usize>,
    #[serde(default)]
    pub open_drawer: bool,
}

#[derive(Deserialize)]
pub struct PrintZReportRequest {
    pub session_id: Uuid,
    pub target: PrinterTarget,
    pub paper_width: Option<usize>,
}

#[derive(Deserialize)]
pub struct PrintTestRequest {
    pub target: PrinterTarget,
    pub paper_width: Option<usize>,
    #[serde(default)]
    pub open_drawer: bool,
}

pub fn fold_accents(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        match ch {
            'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' | 'À' | 'Á' | 'Â' | 'Ã' | 'Ä' | 'Å' => {
                out.push('a')
            }
            'ç' | 'Ç' => out.push('c'),
            'é' | 'è' | 'ê' | 'ë' | 'É' | 'È' | 'Ê' | 'Ë' => out.push('e'),
            'ì' | 'í' | 'î' | 'ï' | 'Ì' | 'Í' | 'Î' | 'Ï' => out.push('i'),
            'ñ' | 'Ñ' => out.push('n'),
            'ò' | 'ó' | 'ô' | 'õ' | 'ö' | 'Ò' | 'Ó' | 'Ô' | 'Õ' | 'Ö' => out.push('o'),
            'ù' | 'ú' | 'û' | 'ü' | 'Ù' | 'Ú' | 'Û' | 'Ü' => out.push('u'),
            'ý' | 'ÿ' | 'Ý' => out.push('y'),
            'œ' | 'Œ' => out.push_str("oe"),
            'æ' | 'Æ' => out.push_str("ae"),
            '€' => out.push_str("EUR"),
            '’' | '‘' | '‚' => out.push('\''),
            '“' | '”' | '«' | '»' | '"' => out.push('"'),
            '–' | '—' | '―' => out.push('-'),
            '•' | '·' => out.push('*'),
            '×' => out.push('x'),
            '\u{202f}' | '\u{a0}' => out.push(' '),
            _ => {
                if ch.is_ascii() {
                    out.push(ch);
                } else {
                    out.push('?');
                }
            }
        }
    }
    out
}

pub fn wrap_line(line: &str, width: usize) -> Vec<String> {
    if width == 0 {
        return vec![line.to_string()];
    }
    let mut out = Vec::new();
    let mut remaining = line.to_string();
    while remaining.chars().count() > width {
        let cut_byte = remaining
            .char_indices()
            .nth(width)
            .map(|(i, _)| i)
            .unwrap_or(remaining.len());
        out.push(remaining[..cut_byte].to_string());
        remaining = remaining[cut_byte..].trim_start().to_string();
    }
    out.push(remaining);
    out
}

pub fn build_escpos(text: &str, width: usize, open_drawer: bool) -> Vec<u8> {
    let clamped_width = width.clamp(24, 64);
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&[0x1B, 0x40]); // ESC @ initialize
    bytes.extend_from_slice(&[0x1B, 0x61, 0x00]); // ESC a 0 left align
    let folded = fold_accents(text);
    for raw_line in folded.lines() {
        for wrapped in wrap_line(raw_line, clamped_width) {
            bytes.extend_from_slice(wrapped.as_bytes());
            bytes.extend_from_slice(b"\r\n");
        }
    }
    bytes.extend_from_slice(b"\r\n\r\n");
    bytes.extend_from_slice(&[0x1D, 0x56, 0x42, 0x00]); // GS V feed + partial cut
    if open_drawer {
        bytes.extend_from_slice(&[0x1B, 0x70, 0x00, 0x19, 0xFA]); // ESC p drawer pulse
    }
    bytes
}

fn format_minor(minor: i64, currency: &str) -> String {
    let unit = if currency.eq_ignore_ascii_case("DZD") {
        "DA"
    } else {
        currency
    };
    format!("{:.2} {unit}", minor as f64 / 100.0)
}

fn pad_pair(left: &str, right: &str, width: usize) -> String {
    let l = fold_accents(left);
    let r = fold_accents(right);
    let total = l.len() + r.len();
    if total + 1 <= width {
        format!("{l}{}{r}", " ".repeat(width - total))
    } else {
        format!("{l} {r}")
    }
}

pub fn format_sale_receipt_text(store_name: &str, sale: &Sale, width: usize) -> String {
    format_sale_receipt_text_with_settings(store_name, sale, None, width)
}

pub fn format_sale_receipt_text_with_settings(
    store_name: &str,
    sale: &Sale,
    settings: Option<&StoreSettingsDto>,
    width: usize,
) -> String {
    let w = width.clamp(24, 64);
    let sep = "-".repeat(w);
    let mut lines = vec!["FORSLOG POS".to_string(), fold_accents(store_name)];
    if let Some(cfg) = settings {
        if let Some(header) = cfg
            .receipt_header
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            for hline in header.lines() {
                let folded = fold_accents(hline.trim());
                if !folded.is_empty() {
                    lines.push(folded);
                }
            }
        }
        if let Some(addr) = cfg
            .address
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            lines.push(fold_accents(addr));
        }
        if let Some(phone) = cfg
            .phone
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            lines.push(format!("Tel: {}", fold_accents(phone)));
        }
        let mut fiscal_parts = Vec::new();
        if let Some(nif) = cfg.nif.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            fiscal_parts.push(format!("NIF {}", fold_accents(nif)));
        }
        if let Some(rc) = cfg.rc.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            fiscal_parts.push(format!("RC {}", fold_accents(rc)));
        }
        if let Some(nis) = cfg.nis.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            fiscal_parts.push(format!("NIS {}", fold_accents(nis)));
        }
        if let Some(art) = cfg.art.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            fiscal_parts.push(format!("ART {}", fold_accents(art)));
        }
        if !fiscal_parts.is_empty() {
            lines.push(fiscal_parts.join(" | "));
        }
    }
    lines.push(sep.clone());
    lines.push(format!("Ticket : {}", sale.receipt_number));
    lines.push(format!("Date   : {}", sale.finalized_at));
    lines.push(format!("Caissier: {}", fold_accents(&sale.cashier_name)));
    if let Some(cust) = &sale.customer_name {
        if !cust.trim().is_empty() {
            lines.push(format!("Client : {}", fold_accents(cust)));
        }
    }
    lines.push(sep.clone());
    for item in &sale.lines {
        lines.push(fold_accents(&item.snapshot_name));
        let qty_label = format!(
            "  {:.2} x {}",
            item.quantity,
            format_minor(item.unit_price_minor, &sale.currency)
        );
        let line_total = format_minor(item.line_total_minor, &sale.currency);
        lines.push(pad_pair(&qty_label, &line_total, w));
    }
    lines.push(sep.clone());
    lines.push(pad_pair(
        "Sous-total",
        &format_minor(sale.subtotal_minor, &sale.currency),
        w,
    ));
    if sale.discount_minor > 0 {
        lines.push(pad_pair(
            "Remise",
            &format!("-{}", format_minor(sale.discount_minor, &sale.currency)),
            w,
        ));
    }
    lines.push(pad_pair(
        "TVA incluse",
        &format_minor(sale.tax_minor, &sale.currency),
        w,
    ));
    lines.push(pad_pair(
        "TOTAL TTC",
        &format_minor(sale.total_minor, &sale.currency),
        w,
    ));
    lines.push(sep.clone());
    let method_label = match sale.payment_method {
        PaymentMethod::Cash => "Especes",
        PaymentMethod::Card => "Carte / CIB",
        PaymentMethod::Mixed => "Mixte",
    };
    lines.push(pad_pair("Paiement", method_label, w));
    lines.push(pad_pair(
        "Montant recu",
        &format_minor(sale.amount_tendered_minor, &sale.currency),
        w,
    ));
    lines.push(pad_pair(
        "Rendu",
        &format_minor(sale.change_due_minor, &sale.currency),
        w,
    ));
    lines.push(sep);
    let custom_footer = settings
        .and_then(|cfg| cfg.receipt_footer.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    if let Some(footer) = custom_footer {
        for fline in footer.lines() {
            let folded = fold_accents(fline.trim());
            if !folded.is_empty() {
                lines.push(folded);
            }
        }
    } else {
        lines.push("Merci de votre visite !".to_string());
    }
    lines.join("\n")
}

fn validate_target(target: &PrinterTarget) -> Result<(), String> {
    match target {
        PrinterTarget::Tcp { host, port } => {
            let trimmed = host.trim();
            if trimmed.is_empty()
                || trimmed.len() > 253
                || trimmed.chars().any(|c| c.is_whitespace() || c.is_control())
            {
                return Err("Adresse IP ou hote d'imprimante invalide.".into());
            }
            if *port == 0 {
                return Err("Port TCP d'imprimante invalide (ex: 9100).".into());
            }
            Ok(())
        }
        PrinterTarget::WindowsSpooler { printer_name } => {
            if printer_name.len() > 256 || printer_name.chars().any(|c| c.is_control()) {
                return Err("Nom d'imprimante Windows invalide.".into());
            }
            Ok(())
        }
    }
}

async fn send_payload(target: &PrinterTarget, payload: &[u8]) -> Result<(), String> {
    validate_target(target)?;
    match target {
        PrinterTarget::Tcp { host, port } => {
            let addr = format!("{}:{}", host.trim(), port);
            let mut stream =
                tokio::time::timeout(Duration::from_secs(5), TcpStream::connect(&addr))
                    .await
                    .map_err(|_| format!("Delai depasse pour joindre l'imprimante {addr}."))?
                    .map_err(|e| format!("Imprimante {addr} injoignable : {e}"))?;
            stream
                .write_all(payload)
                .await
                .map_err(|e| format!("Ecriture vers l'imprimante impossible : {e}"))?;
            let _ = stream.flush().await;
            let _ = stream.shutdown().await;
            Ok(())
        }
        PrinterTarget::WindowsSpooler { printer_name } => {
            let name = printer_name.clone();
            let bytes = payload.to_vec();
            tokio::task::spawn_blocking(move || print_windows_raw(&name, &bytes))
                .await
                .map_err(|e| format!("Erreur thread impression Windows : {e}"))?
        }
    }
}

#[cfg(windows)]
fn print_windows_raw(printer_name: &str, payload: &[u8]) -> Result<(), String> {
    use std::ffi::c_void;

    #[repr(C)]
    #[allow(non_snake_case)]
    struct DocInfo1W {
        pDocName: *mut u16,
        pOutputFile: *mut u16,
        pDatatype: *mut u16,
    }

    #[link(name = "winspool")]
    extern "system" {
        fn OpenPrinterW(
            pPrinterName: *const u16,
            phPrinter: *mut *mut c_void,
            pDefault: *const c_void,
        ) -> i32;
        fn ClosePrinter(hPrinter: *mut c_void) -> i32;
        fn StartDocPrinterW(hPrinter: *mut c_void, Level: u32, pDocInfo: *const DocInfo1W) -> u32;
        fn EndDocPrinter(hPrinter: *mut c_void) -> i32;
        fn StartPagePrinter(hPrinter: *mut c_void) -> i32;
        fn EndPagePrinter(hPrinter: *mut c_void) -> i32;
        fn WritePrinter(
            hPrinter: *mut c_void,
            pBuf: *const c_void,
            cbBuf: u32,
            pcWritten: *mut u32,
        ) -> i32;
    }

    let wide_name: Vec<u16> = printer_name
        .trim()
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    let name_ptr = if printer_name.trim().is_empty() {
        std::ptr::null()
    } else {
        wide_name.as_ptr()
    };

    let mut handle: *mut c_void = std::ptr::null_mut();
    let opened = unsafe { OpenPrinterW(name_ptr, &mut handle, std::ptr::null()) };
    if opened == 0 || handle.is_null() {
        return Err(format!(
            "Imprimante Windows introuvable ou inaccessible ({}).",
            if printer_name.trim().is_empty() {
                "imprimante par defaut"
            } else {
                printer_name.trim()
            }
        ));
    }

    let result = (|| -> Result<(), String> {
        let mut doc_name: Vec<u16> = "FORSLOG POS Ticket"
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        let mut datatype: Vec<u16> = "RAW".encode_utf16().chain(std::iter::once(0)).collect();
        let doc = DocInfo1W {
            pDocName: doc_name.as_mut_ptr(),
            pOutputFile: std::ptr::null_mut(),
            pDatatype: datatype.as_mut_ptr(),
        };
        unsafe {
            if StartDocPrinterW(handle, 1, &doc) == 0 {
                return Err("Impossible de demarrer le document d'impression Windows.".into());
            }
            if StartPagePrinter(handle) == 0 {
                let _ = EndDocPrinter(handle);
                return Err("Impossible de demarrer la page d'impression Windows.".into());
            }
            let mut written: u32 = 0;
            let ok = WritePrinter(
                handle,
                payload.as_ptr() as *const c_void,
                payload.len() as u32,
                &mut written,
            );
            let _ = EndPagePrinter(handle);
            let _ = EndDocPrinter(handle);
            if ok == 0 {
                return Err("Ecriture brute RAW vers l'imprimante Windows echouee.".into());
            }
        }
        Ok(())
    })();

    unsafe {
        let _ = ClosePrinter(handle);
    }
    result
}

#[cfg(not(windows))]
fn print_windows_raw(_printer_name: &str, _payload: &[u8]) -> Result<(), String> {
    Err("Impression spooler Windows disponible uniquement sous Windows.".to_string())
}

pub async fn get_sale_receipt_preview(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path((raw_store_id, raw_sale_id)): Path<(String, String)>,
    Query(query): Query<ReceiptPreviewQuery>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::PosAccess, Permission::SalesViewAll],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };
    let Ok(sale_id) = Uuid::from_str(&raw_sale_id) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_sale_id",
            "Identifiant de vente invalide.",
        );
    };
    let Ok(Some(sale)) = load_sale_with_lines(&state.pool, scope.organization_id, sale_id).await
    else {
        return json_error(
            StatusCode::NOT_FOUND,
            "sale_not_found",
            "Vente introuvable.",
        );
    };
    if sale.store_id != scope.store_id.to_string() {
        return json_error(
            StatusCode::FORBIDDEN,
            "ERR_STORE_SCOPE",
            "Cette vente appartient à un autre magasin.",
        );
    }
    let can_view_all = has_any_store_permission(
        &actor,
        scope.organization_id,
        scope.store_id,
        &[Permission::SalesViewAll],
    );
    if !can_view_all && sale.cashier_uid != actor.user_id.to_string() {
        return json_error(
            StatusCode::FORBIDDEN,
            "ERR_FORBIDDEN",
            "Accès refusé à ce ticket.",
        );
    }
    let settings = crate::reports::load_store_settings(
        &state.pool,
        scope.organization_id,
        scope.store_id,
        &scope.store_name,
    )
    .await
    .ok();
    let width = query.width.unwrap_or(42).clamp(24, 64);
    let receipt_text =
        format_sale_receipt_text_with_settings(&scope.store_name, &sale, settings.as_ref(), width);
    let escpos_base64 = BASE64.encode(build_escpos(&receipt_text, width, false));
    (
        StatusCode::OK,
        Json(serde_json::json!({
            "store_name": scope.store_name,
            "sale": sale,
            "receipt_text": receipt_text,
            "escpos_base64": escpos_base64,
        })),
    )
        .into_response()
}

pub async fn print_sale_receipt(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
    Json(input): Json<PrintSaleRequest>,
) -> Response {
    let scope =
        match resolve_store_scope(&state.pool, &actor, &raw_store_id, &[Permission::PosAccess])
            .await
        {
            Ok(scope) => scope,
            Err(resp) => return resp,
        };

    let Ok(Some(sale)) =
        load_sale_with_lines(&state.pool, scope.organization_id, input.sale_id).await
    else {
        return json_error(
            StatusCode::NOT_FOUND,
            "sale_not_found",
            "Vente introuvable.",
        );
    };
    if sale.store_id != scope.store_id.to_string() {
        return json_error(
            StatusCode::FORBIDDEN,
            "ERR_STORE_SCOPE",
            "Vente hors magasin.",
        );
    }

    let settings = crate::reports::load_store_settings(
        &state.pool,
        scope.organization_id,
        scope.store_id,
        &scope.store_name,
    )
    .await
    .ok();
    let width = input.paper_width.unwrap_or(42).clamp(24, 64);
    let receipt_text =
        format_sale_receipt_text_with_settings(&scope.store_name, &sale, settings.as_ref(), width);
    let escpos = build_escpos(&receipt_text, width, input.open_drawer);

    if let Err(err) = send_payload(&input.target, &escpos).await {
        return json_error(StatusCode::BAD_GATEWAY, "printer_error", &err);
    }

    if let Ok(mut tx) = state.pool.begin().await {
        let _ = append_audit_event(
            &mut tx,
            scope.organization_id,
            &actor.user_id.to_string(),
            "printer.sale_printed",
            "sale",
            Some(input.sale_id),
            serde_json::json!({
                "receipt_number": sale.receipt_number,
                "open_drawer": input.open_drawer,
                "bytes": escpos.len(),
            }),
        )
        .await;
        let _ = tx.commit().await;
    }

    (
        StatusCode::OK,
        Json(serde_json::json!({
            "printed": true,
            "bytes_sent": escpos.len(),
            "receipt_text": receipt_text,
        })),
    )
        .into_response()
}

pub async fn print_z_report(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
    Json(input): Json<PrintZReportRequest>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::PosAccess, Permission::SalesViewAll],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    let row = sqlx::query_as::<
        _,
        (
            Uuid,
            Uuid,
            Uuid,
            Uuid,
            String,
            String,
            i64,
            Option<i64>,
            Option<i64>,
            Option<i64>,
            Option<String>,
            String,
            String,
            Option<String>,
        ),
    >(
        "SELECT id, organization_id, store_id, register_id, opened_by_uid, opened_by_name,
                opening_cash_minor, closing_cash_minor, expected_cash_minor, variance_minor,
                variance_note, status,
                to_char(opened_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
                CASE WHEN closed_at IS NULL THEN NULL
                     ELSE to_char(closed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') END
         FROM pos_local_register_sessions
         WHERE organization_id = $1 AND store_id = $2 AND id = $3",
    )
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(input.session_id)
    .fetch_optional(&state.pool)
    .await;

    let Ok(Some(r)) = row else {
        return json_error(
            StatusCode::NOT_FOUND,
            "session_not_found",
            "Session introuvable.",
        );
    };

    let session = RegisterSession {
        id: r.0.to_string(),
        organization_id: r.1.to_string(),
        store_id: r.2.to_string(),
        register_id: r.3.to_string(),
        opened_by_uid: r.4,
        opened_by_name: r.5,
        opening_cash_minor: r.6,
        closing_cash_minor: r.7,
        expected_cash_minor: r.8,
        variance_minor: r.9,
        variance_note: r.10,
        status: if r.11 == "open" {
            RegisterSessionStatus::Open
        } else {
            RegisterSessionStatus::Closed
        },
        opened_at: r.12,
        closed_at: r.13,
    };

    let sales =
        crate::pos::load_sales_for_session(&state.pool, scope.organization_id, input.session_id)
            .await
            .unwrap_or_default();
    let report = compute_session_z_report(&session, &sales);
    let (pay_in_minor, pay_out_minor) =
        crate::pos::load_session_cash_totals(&state.pool, scope.organization_id, input.session_id)
            .await
            .unwrap_or((0, 0));
    let (expected_cash_minor, variance_minor) = crate::pos::apply_cash_movements_to_expected(
        report.expected_cash_minor,
        pay_in_minor,
        pay_out_minor,
        report.counted_cash_minor,
    );

    let width = input.paper_width.unwrap_or(42).clamp(24, 64);
    let sep = "-".repeat(width);
    let report_text = [
        "FORSLOG POS - RAPPORT Z".to_string(),
        fold_accents(&scope.store_name),
        sep.clone(),
        format!("Session  : {}", report.session_id),
        format!("Caissier : {}", fold_accents(&report.opened_by_name)),
        format!("Statut   : {}", report.status),
        format!("Ouverture: {}", report.opened_at),
        format!(
            "Cloture  : {}",
            report.closed_at.as_deref().unwrap_or("en cours")
        ),
        sep.clone(),
        pad_pair("Tickets", &report.ticket_count.to_string(), width),
        pad_pair(
            "Fond initial",
            &format_minor(report.opening_cash_minor, "DZD"),
            width,
        ),
        pad_pair(
            "CA TTC",
            &format_minor(report.gross_ttc_minor, "DZD"),
            width,
        ),
        pad_pair(
            "Remises",
            &format_minor(report.discount_minor, "DZD"),
            width,
        ),
        pad_pair("TVA", &format_minor(report.vat_minor, "DZD"), width),
        pad_pair("Net HT", &format_minor(report.net_ht_minor, "DZD"), width),
        sep.clone(),
        pad_pair(
            "Ventes Especes",
            &format_minor(report.cash_sales_minor, "DZD"),
            width,
        ),
        pad_pair(
            "Ventes Carte",
            &format_minor(report.card_sales_minor, "DZD"),
            width,
        ),
        pad_pair(
            "Ventes Mixtes",
            &format_minor(report.mixed_sales_minor, "DZD"),
            width,
        ),
        pad_pair("Entrees caisse", &format_minor(pay_in_minor, "DZD"), width),
        pad_pair("Sorties caisse", &format_minor(pay_out_minor, "DZD"), width),
        sep.clone(),
        pad_pair(
            "Especes attendues",
            &format_minor(expected_cash_minor, "DZD"),
            width,
        ),
        pad_pair(
            "Especes comptees",
            &report
                .counted_cash_minor
                .map(|v| format_minor(v, "DZD"))
                .unwrap_or_else(|| "-".to_string()),
            width,
        ),
        pad_pair("Ecart", &format_minor(variance_minor, "DZD"), width),
        sep,
    ]
    .join("\n");

    let escpos = build_escpos(&report_text, width, false);
    if let Err(err) = send_payload(&input.target, &escpos).await {
        return json_error(StatusCode::BAD_GATEWAY, "printer_error", &err);
    }

    (
        StatusCode::OK,
        Json(serde_json::json!({
            "printed": true,
            "bytes_sent": escpos.len(),
            "receipt_text": report_text,
        })),
    )
        .into_response()
}

pub async fn print_test_ticket(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
    Json(input): Json<PrintTestRequest>,
) -> Response {
    let scope =
        match resolve_store_scope(&state.pool, &actor, &raw_store_id, &[Permission::PosAccess])
            .await
        {
            Ok(scope) => scope,
            Err(resp) => return resp,
        };

    let width = input.paper_width.unwrap_or(42).clamp(24, 64);
    let sep = "-".repeat(width);
    let text = [
        "FORSLOG POS",
        "TEST IMPRIMANTE THERMIQUE ESC/POS",
        &sep,
        &format!("Magasin : {}", fold_accents(&scope.store_name)),
        &format!("Operateur: {}", fold_accents(&actor.display_name)),
        &format!("Largeur : {} colonnes", width),
        &format!(
            "Tiroir  : {}",
            if input.open_drawer {
                "Impulsion envoyee"
            } else {
                "Non demande"
            }
        ),
        &sep,
        "Impression locale operationnelle.",
    ]
    .join("\n");

    let escpos = build_escpos(&text, width, input.open_drawer);
    if let Err(err) = send_payload(&input.target, &escpos).await {
        return json_error(StatusCode::BAD_GATEWAY, "printer_error", &err);
    }

    (
        StatusCode::OK,
        Json(serde_json::json!({
            "printed": true,
            "bytes_sent": escpos.len(),
            "receipt_text": text,
        })),
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use pos_core::types::{SaleLine, SaleStatus, SyncState};

    #[test]
    fn folds_accents_and_builds_escpos_with_optional_drawer() {
        assert_eq!(fold_accents("Café — à 12,50 €"), "Cafe - a 12,50 EUR");
        let no_drawer = build_escpos("Test ticket", 32, false);
        assert_eq!(&no_drawer[0..2], &[0x1B, 0x40]);
        assert_eq!(&no_drawer[no_drawer.len() - 4..], &[0x1D, 0x56, 0x42, 0x00]);

        let with_drawer = build_escpos("Test ticket", 32, true);
        assert_eq!(
            &with_drawer[with_drawer.len() - 5..],
            &[0x1B, 0x70, 0x00, 0x19, 0xFA]
        );
    }

    #[test]
    fn sale_receipt_formats_lines_and_totals() {
        let sale = Sale {
            id: "sale-1".into(),
            receipt_number: "POS-2026-0001".into(),
            organization_id: "org-1".into(),
            store_id: "store-1".into(),
            register_id: "reg-1".into(),
            session_id: "sess-1".into(),
            cashier_uid: "u-1".into(),
            cashier_name: "Amine".into(),
            customer_id: None,
            customer_name: Some("Chérif".into()),
            currency: "DZD".into(),
            payment_method: PaymentMethod::Cash,
            amount_tendered_minor: 200000,
            change_due_minor: 50000,
            subtotal_minor: 150000,
            discount_minor: 0,
            tax_minor: 23950,
            total_minor: 150000,
            status: SaleStatus::Completed,
            immutable: true,
            idempotency_key: "k-1".into(),
            payload_hash: "h-1".into(),
            lines: vec![SaleLine {
                id: "l-1".into(),
                product_id: "p-1".into(),
                snapshot_name: "Robinet laiton 1/2".into(),
                snapshot_sku: "ROB-01".into(),
                unit_price_minor: 150000,
                quantity: 1.0,
                line_total_minor: 150000,
            }],
            finalized_at: "2026-12-17T10:00:00Z".into(),
            sync_state: SyncState::PendingServer,
        };
        let text = format_sale_receipt_text("Brico Alger", &sale, 42);
        assert!(text.contains("POS-2026-0001"));
        assert!(text.contains("Cherif"));
        assert!(text.contains("1500.00 DA"));
        assert!(text.contains("Merci de votre visite !"));
    }

    #[test]
    fn rejects_invalid_tcp_printer_target() {
        assert!(validate_target(&PrinterTarget::Tcp {
            host: "".into(),
            port: 9100
        })
        .is_err());
        assert!(validate_target(&PrinterTarget::Tcp {
            host: "192.168.1.50".into(),
            port: 0
        })
        .is_err());
        assert!(validate_target(&PrinterTarget::Tcp {
            host: "192.168.1.50".into(),
            port: 9100
        })
        .is_ok());
    }

    #[test]
    fn rejects_control_chars_in_windows_spooler_target() {
        assert!(validate_target(&PrinterTarget::WindowsSpooler {
            printer_name: "EPSON TM-T20III".into(),
        })
        .is_ok());
        assert!(validate_target(&PrinterTarget::WindowsSpooler {
            printer_name: "".into(),
        })
        .is_ok());
        assert!(validate_target(&PrinterTarget::WindowsSpooler {
            printer_name: "Printer\nInject".into(),
        })
        .is_err());
    }

    #[test]
    fn sale_receipt_includes_store_settings_header_fiscal_and_footer() {
        let sale = Sale {
            id: "sale-1".into(),
            receipt_number: "POS-2026-0002".into(),
            organization_id: "org-1".into(),
            store_id: "store-1".into(),
            register_id: "reg-1".into(),
            session_id: "sess-1".into(),
            cashier_uid: "u-1".into(),
            cashier_name: "Amine".into(),
            customer_id: None,
            customer_name: None,
            currency: "DZD".into(),
            payment_method: PaymentMethod::Card,
            amount_tendered_minor: 150000,
            change_due_minor: 0,
            subtotal_minor: 150000,
            discount_minor: 0,
            tax_minor: 23950,
            total_minor: 150000,
            status: SaleStatus::Completed,
            immutable: true,
            idempotency_key: "k-2".into(),
            payload_hash: "h-2".into(),
            lines: vec![],
            finalized_at: "2026-12-17T10:00:00Z".into(),
            sync_state: SyncState::PendingServer,
        };
        let settings = StoreSettingsDto {
            organization_id: Uuid::nil(),
            store_id: Uuid::nil(),
            store_name: "Brico Alger".into(),
            receipt_header: Some("Quincaillerie Pro".into()),
            receipt_footer: Some("A bientot chez Brico !".into()),
            nif: Some("001234567890123".into()),
            rc: Some("16/00-123456B24".into()),
            nis: None,
            art: None,
            phone: Some("0550000000".into()),
            address: Some("Rue Didouche".into()),
            default_tax_bps: 1900,
            updated_at: None,
        };
        let text =
            format_sale_receipt_text_with_settings("Brico Alger", &sale, Some(&settings), 42);
        assert!(text.contains("Quincaillerie Pro"));
        assert!(text.contains("NIF 001234567890123"));
        assert!(text.contains("RC 16/00-123456B24"));
        assert!(text.contains("A bientot chez Brico !"));
    }
}

//! Local persistence for the native desktop app: Supabase UI settings,
//! the offline pending-sales queue, and the refresh token (stored in
//! the OS credential manager via `keyring`, never in a plain file).

use pos_core::types::Sale;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Current UTC time as `YYYY-MM-DDTHH:MM:SSZ` (std-only civil conversion).
pub fn now_iso_utc() -> String {
    let secs = (now_ms() / 1000).max(0);
    let days = secs.div_euclid(86_400);
    let tod = secs.rem_euclid(86_400);
    let (hour, minute, second) = (tod / 3600, (tod % 3600) / 60, tod % 60);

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

pub fn app_data_dir() -> PathBuf {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(".pos-native-rust"));
    let dir = base.join("POS-NativeRust");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn default_printer_port() -> u16 {
    9100
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Settings {
    pub supabase_url: String,
    pub publishable_key: String,
    #[serde(default)]
    pub last_email: String,
    /// "" or "none" = no printer, "tcp" = network ESC/POS printer.
    #[serde(default)]
    pub printer_mode: String,
    #[serde(default)]
    pub printer_host: String,
    #[serde(default = "default_printer_port")]
    pub printer_port: u16,
    #[serde(default)]
    pub printer_name: String,
    #[serde(default = "default_serial_port")]
    pub printer_serial_port: String,
    #[serde(default = "default_printer_baud")]
    pub printer_baud: u32,
    #[serde(default)]
    pub language: String,
}

fn default_serial_port() -> String {
    "COM3".to_string()
}

fn default_printer_baud() -> u32 {
    9600
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            supabase_url: String::new(),
            publishable_key: String::new(),
            last_email: String::new(),
            printer_mode: String::new(),
            printer_host: String::new(),
            printer_port: default_printer_port(),
            printer_name: String::new(),
            printer_serial_port: default_serial_port(),
            printer_baud: default_printer_baud(),
            language: String::new(),
        }
    }
}

fn settings_path() -> PathBuf {
    app_data_dir().join("settings.json")
}

pub fn load_settings() -> Settings {
    std::fs::read_to_string(settings_path())
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

pub fn save_settings(settings: &Settings) {
    if let Ok(raw) = serde_json::to_string_pretty(settings) {
        let _ = std::fs::write(settings_path(), raw);
    }
}

/// A sale finalized locally while the network was unreachable. Retried
/// against the same Supabase RPC with the same idempotency key, so a
/// retry can never double-record the sale server-side.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PendingSale {
    pub idempotency_key: String,
    /// Full RPC body: `{"p_request": {...}}`
    pub rpc_body: Value,
    pub preview: Sale,
    pub created_at: String,
}

fn pending_path() -> PathBuf {
    app_data_dir().join("pending_sales.json")
}

pub fn load_pending_sales() -> Vec<PendingSale> {
    std::fs::read_to_string(pending_path())
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

pub fn save_pending_sales(items: &[PendingSale]) {
    if let Ok(raw) = serde_json::to_string_pretty(items) {
        let _ = std::fs::write(pending_path(), raw);
    }
}

const KEYRING_SERVICE: &str = "POS-NativeRust";
const KEYRING_USER: &str = "supabase-refresh-token";

pub fn save_refresh_token(token: &str) -> Result<(), String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER)
        .map_err(|error| format!("Coffre d’identifiants Windows indisponible : {error}"))?;
    entry.set_password(token).map_err(|error| {
        format!("Enregistrement du jeton dans le coffre Windows impossible : {error}")
    })
}

pub fn load_refresh_token() -> Option<String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).ok()?;
    entry.get_password().ok()
}

pub fn clear_refresh_token() {
    if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER) {
        let _ = entry.delete_credential();
    }
}

/// Fresh UUID-shaped idempotency key (36 chars, hex + dashes).
pub fn gen_uuid_like() -> String {
    let seed = format!(
        "{}-{}-{}",
        std::process::id(),
        now_ms(),
        now_ms() % 1_000_003
    );
    let h1 = pos_core::deterministic_hash(&seed);
    let h2 = pos_core::deterministic_hash(&format!("{seed}-key"));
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

/// Persistent per-installation device id (UUID-shaped), generated once
/// and stored in a plain file (identifies the device, not a secret).
pub fn device_id() -> String {
    let path = app_data_dir().join("device_id.txt");
    if let Ok(existing) = std::fs::read_to_string(&path) {
        let trimmed = existing.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    let seed = format!("{}-{}", std::process::id(), now_ms());
    let h1 = pos_core::deterministic_hash(&seed);
    let h2 = pos_core::deterministic_hash(&format!("{seed}-device"));
    let hex: String = format!("{h1}{h2}")
        .chars()
        .filter(|c| c.is_ascii_hexdigit())
        .collect();
    let hex = format!("{hex:0<32}");
    let id = format!(
        "{}-{}-{}-{}-{}",
        &hex[0..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..32]
    );
    let _ = std::fs::write(&path, &id);
    id
}

fn returns_path() -> PathBuf {
    app_data_dir().join("returns.json")
}

/// Returns are managed locally on this workstation (created and
/// processed with the `pos-core` domain rules); restock movements are
/// persisted server-side through `pos_adjust_stock`.
pub fn load_returns() -> Vec<pos_core::types::ReturnRecord> {
    std::fs::read_to_string(returns_path())
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

pub fn save_returns(items: &[pos_core::types::ReturnRecord]) {
    if let Ok(raw) = serde_json::to_string_pretty(items) {
        let _ = std::fs::write(returns_path(), raw);
    }
}

/// Demo-trial status stored in the operating-system credential vault.
/// The vault entry survives ordinary app-data deletion/reinstallation.
/// If secure storage is unavailable or the system clock moves backwards,
/// fail closed rather than silently granting a fresh trial.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DemoTrialStatus {
    Active { days_remaining: u64 },
    Expired,
    ClockRollback,
    SecureStorageUnavailable,
}

const DEMO_TRIAL_SERVICE: &str = "POS-NativeRust";
const DEMO_TRIAL_USER: &str = "demo-trial-v1";
const DEMO_TRIAL_SECONDS: u64 = 15 * 24 * 60 * 60;

pub fn demo_trial_status() -> DemoTrialStatus {
    use std::time::{SystemTime, UNIX_EPOCH};
    let now = match SystemTime::now().duration_since(UNIX_EPOCH) {
        Ok(value) => value.as_secs(),
        Err(_) => return DemoTrialStatus::SecureStorageUnavailable,
    };
    let entry = match keyring::Entry::new(DEMO_TRIAL_SERVICE, DEMO_TRIAL_USER) {
        Ok(value) => value,
        Err(_) => return DemoTrialStatus::SecureStorageUnavailable,
    };
    let saved = entry.get_password().ok();
    let (first, maximum) = match saved {
        Some(raw) => {
            let mut parts = raw.split(':');
            let first = parts.next().and_then(|v| v.parse::<u64>().ok());
            let maximum = parts.next().and_then(|v| v.parse::<u64>().ok());
            match (first, maximum, parts.next()) {
                (Some(first), Some(maximum), None) => (first, maximum),
                _ => return DemoTrialStatus::SecureStorageUnavailable,
            }
        }
        None => {
            let initial = format!("{now}:{now}");
            if entry.set_password(&initial).is_err() {
                return DemoTrialStatus::SecureStorageUnavailable;
            }
            (now, now)
        }
    };
    if now < maximum || now < first {
        return DemoTrialStatus::ClockRollback;
    }
    let updated = format!("{first}:{now}");
    if entry.set_password(&updated).is_err() {
        return DemoTrialStatus::SecureStorageUnavailable;
    }
    let elapsed = now.saturating_sub(first);
    if elapsed >= DEMO_TRIAL_SECONDS {
        DemoTrialStatus::Expired
    } else {
        let remaining = DEMO_TRIAL_SECONDS - elapsed;
        DemoTrialStatus::Active { days_remaining: (remaining + 86_399) / 86_400 }
    }
}

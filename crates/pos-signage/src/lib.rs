//! Portable domain model and deterministic scheduling for POS digital signage.
//! Native display enumeration and media decoding belong to the Windows player.

pub mod cache;

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

pub const CONTRACT_VERSION: u16 = 1;
pub const MIN_CACHE_BYTES: u64 = 10 * 1024 * 1024;
pub const MAX_CACHE_BYTES: u64 = 500 * 1024 * 1024 * 1024;

fn default_true() -> bool {
    true
}

fn default_campaign_version() -> u32 {
    1
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MediaKind {
    Image,
    Video,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FitMode {
    Contain,
    Cover,
    Stretch,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Transition {
    Cut,
    Fade,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum CampaignStatus {
    Draft,
    #[default]
    Published,
    Archived,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum WindowMode {
    #[default]
    BorderlessFullscreen,
    Maximized,
    Windowed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MediaAsset {
    pub id: String,
    pub kind: MediaKind,
    /// Content-addressed cache key, never a caller-controlled absolute path.
    pub cache_key: String,
    pub content_sha256: String,
    pub mime_type: String,
    pub duration_seconds: Option<u32>,
    pub enabled: bool,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub byte_size: Option<u64>,
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub codec: Option<String>,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlaylistItem {
    pub media_id: String,
    pub order: u32,
    pub duration_seconds: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BannerPosition {
    Top,
    Bottom,
    TopLeft,
    TopRight,
    BottomLeft,
    BottomRight,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BannerSize {
    Small,
    Medium,
    Large,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Banner {
    pub id: String,
    pub enabled: bool,
    pub text: String,
    pub logo_media_id: Option<String>,
    pub position: BannerPosition,
    pub size: BannerSize,
    pub color: String,
    pub background: String,
    pub opacity: u8,
    pub scroll: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Playlist {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub repeat: bool,
    pub shuffle: bool,
    pub fit: FitMode,
    pub transition: Transition,
    pub items: Vec<PlaylistItem>,
    #[serde(default)]
    pub banners: Vec<Banner>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScheduleWindow {
    /// ISO weekday: Monday=1 … Sunday=7.
    pub weekday: u8,
    pub start_second: u32,
    pub end_second: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CampaignException {
    pub id: String,
    pub starts_at_unix: i64,
    pub ends_at_unix: i64,
    #[serde(default)]
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Campaign {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub status: CampaignStatus,
    pub priority: i32,
    pub enabled: bool,
    pub starts_at_unix: Option<i64>,
    pub ends_at_unix: Option<i64>,
    pub windows: Vec<ScheduleWindow>,
    #[serde(default)]
    pub exceptions: Vec<CampaignException>,
    #[serde(default)]
    pub display_ids: Vec<String>,
    pub playlist_id: String,
    #[serde(default = "default_campaign_version")]
    pub version: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DisplaySelector {
    /// Windows display selector. Current WPF player resolves this against DisplayConfig device path.
    DevicePath(String),
    Primary,
    AnySecondary,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DisplayAssignment {
    pub id: String,
    pub label: String,
    pub selector: DisplaySelector,
    pub enabled: bool,
    pub playlist_id: Option<String>,
    pub fit: FitMode,
    #[serde(default)]
    pub window_mode: WindowMode,
    #[serde(default)]
    pub clone_from_display_id: Option<String>,
    pub audio_enabled: bool,
    pub muted: bool,
    pub priority: i32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SignageConfig {
    pub contract_version: u16,
    pub enabled: bool,
    pub timezone: String,
    pub default_playlist_id: Option<String>,
    #[serde(default)]
    pub max_cache_bytes: Option<u64>,
    #[serde(default = "default_true")]
    pub autostart_with_pos: bool,
    #[serde(default = "default_true")]
    pub prevent_sleep: bool,
    #[serde(default)]
    pub reduced_motion: bool,
    #[serde(default)]
    pub performance_mode: bool,
    pub displays: Vec<DisplayAssignment>,
    pub campaigns: Vec<Campaign>,
    pub playlists: Vec<Playlist>,
    pub media: Vec<MediaAsset>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ConfigError {
    UnsupportedContractVersion,
    EmptyId(&'static str),
    DuplicateId(&'static str, String),
    MissingPlaylist(String),
    MissingMedia(String),
    UnknownDisplay(String),
    InvalidSchedule(String),
    InvalidCampaignRange(String),
    InvalidMedia(String),
    InvalidBanner(String),
    InvalidDisplayClone(String),
    InvalidCacheQuota(String),
    EmptyPlaylist(String),
    InvalidTimezone,
}

impl std::fmt::Display for ConfigError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{self:?}")
    }
}

impl std::error::Error for ConfigError {}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScheduleMoment {
    pub unix_seconds: i64,
    /// ISO weekday: Monday=1 … Sunday=7, resolved in the store timezone.
    pub weekday: u8,
    pub second_of_day: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlaybackSelection {
    pub playlist_id: String,
    pub campaign_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DisplaySimulation {
    pub display_id: String,
    pub display_label: String,
    pub display_enabled: bool,
    pub selected_playlist_id: Option<String>,
    pub selected_campaign_id: Option<String>,
    pub overlapping_campaign_ids: Vec<String>,
    pub reason: String,
}

impl SignageConfig {
    pub fn validate(&self) -> Result<(), ConfigError> {
        if self.contract_version != CONTRACT_VERSION {
            return Err(ConfigError::UnsupportedContractVersion);
        }
        if self.timezone.trim().is_empty() {
            return Err(ConfigError::InvalidTimezone);
        }
        if let Some(limit) = self.max_cache_bytes {
            if !(MIN_CACHE_BYTES..=MAX_CACHE_BYTES).contains(&limit) {
                return Err(ConfigError::InvalidCacheQuota(format!("{limit} bytes")));
            }
        }

        unique_ids(self.displays.iter().map(|x| x.id.as_str()), "display")?;
        unique_ids(self.campaigns.iter().map(|x| x.id.as_str()), "campaign")?;
        unique_ids(self.playlists.iter().map(|x| x.id.as_str()), "playlist")?;
        unique_ids(self.media.iter().map(|x| x.id.as_str()), "media")?;

        let mut selectors = HashSet::new();
        for display in &self.displays {
            let key = match &display.selector {
                DisplaySelector::DevicePath(path) => {
                    format!("device:{}", path.to_ascii_lowercase())
                }
                DisplaySelector::Primary => "primary".to_string(),
                DisplaySelector::AnySecondary => "any_secondary".to_string(),
            };
            if !selectors.insert(key.clone()) {
                return Err(ConfigError::DuplicateId("display_selector", key));
            }
        }

        let playlists: HashSet<&str> = self.playlists.iter().map(|x| x.id.as_str()).collect();
        let media: HashMap<&str, &MediaAsset> =
            self.media.iter().map(|x| (x.id.as_str(), x)).collect();
        let display_map: HashMap<&str, &DisplayAssignment> =
            self.displays.iter().map(|d| (d.id.as_str(), d)).collect();

        if let Some(id) = &self.default_playlist_id {
            if !playlists.contains(id.as_str()) {
                return Err(ConfigError::MissingPlaylist(id.clone()));
            }
        }

        for display in &self.displays {
            if display.id.trim().is_empty() {
                return Err(ConfigError::EmptyId("display"));
            }
            if let Some(id) = &display.playlist_id {
                if !playlists.contains(id.as_str()) {
                    return Err(ConfigError::MissingPlaylist(id.clone()));
                }
            }
            if let DisplaySelector::DevicePath(path) = &display.selector {
                if path.trim().is_empty() {
                    return Err(ConfigError::EmptyId("display_device_path"));
                }
            }
            if let Some(source_id) = &display.clone_from_display_id {
                if source_id == &display.id || !display_map.contains_key(source_id.as_str()) {
                    return Err(ConfigError::InvalidDisplayClone(display.id.clone()));
                }
                // Detect clone cycles.
                let mut seen = HashSet::from([display.id.as_str()]);
                let mut cursor = source_id.as_str();
                while let Some(next_display) = display_map.get(cursor) {
                    if !seen.insert(next_display.id.as_str()) {
                        return Err(ConfigError::InvalidDisplayClone(display.id.clone()));
                    }
                    match next_display.clone_from_display_id.as_deref() {
                        Some(next_id) => cursor = next_id,
                        None => break,
                    }
                }
            }
        }

        for playlist in &self.playlists {
            if playlist.name.trim().is_empty() {
                return Err(ConfigError::EmptyId("playlist_name"));
            }
            if playlist.enabled && playlist.items.is_empty() {
                return Err(ConfigError::EmptyPlaylist(playlist.id.clone()));
            }
            unique_ids(
                playlist.banners.iter().map(|banner| banner.id.as_str()),
                "banner",
            )?;
            for banner in &playlist.banners {
                let valid_color = |value: &str| {
                    value.len() == 7
                        && value.starts_with('#')
                        && value[1..].bytes().all(|byte| byte.is_ascii_hexdigit())
                };
                if !valid_color(&banner.color)
                    || !valid_color(&banner.background)
                    || banner.opacity > 100
                    || banner.text.chars().count() > 200
                {
                    return Err(ConfigError::InvalidBanner(banner.id.clone()));
                }
                if let Some(id) = &banner.logo_media_id {
                    let Some(asset) = media.get(id.as_str()) else {
                        return Err(ConfigError::MissingMedia(id.clone()));
                    };
                    if asset.kind != MediaKind::Image || !asset.enabled {
                        return Err(ConfigError::InvalidMedia(id.clone()));
                    }
                }
            }
            let mut orders = HashSet::new();
            for item in &playlist.items {
                if !orders.insert(item.order) {
                    return Err(ConfigError::DuplicateId(
                        "playlist_order",
                        item.order.to_string(),
                    ));
                }
                let asset = media
                    .get(item.media_id.as_str())
                    .ok_or_else(|| ConfigError::MissingMedia(item.media_id.clone()))?;
                if !asset.enabled {
                    return Err(ConfigError::InvalidMedia(asset.id.clone()));
                }
                if asset.kind == MediaKind::Image
                    && item
                        .duration_seconds
                        .or(asset.duration_seconds)
                        .unwrap_or(0)
                        == 0
                {
                    return Err(ConfigError::InvalidMedia(asset.id.clone()));
                }
            }
        }

        let display_ids: HashSet<&str> = self
            .displays
            .iter()
            .map(|display| display.id.as_str())
            .collect();
        for campaign in &self.campaigns {
            let mut targeted = HashSet::new();
            for display_id in &campaign.display_ids {
                if !targeted.insert(display_id.as_str()) {
                    return Err(ConfigError::DuplicateId(
                        "campaign_display",
                        display_id.clone(),
                    ));
                }
                if !display_ids.contains(display_id.as_str()) {
                    return Err(ConfigError::UnknownDisplay(display_id.clone()));
                }
            }
            if !playlists.contains(campaign.playlist_id.as_str()) {
                return Err(ConfigError::MissingPlaylist(campaign.playlist_id.clone()));
            }
            if campaign.name.trim().is_empty() {
                return Err(ConfigError::EmptyId("campaign_name"));
            }
            if campaign.version == 0 {
                return Err(ConfigError::InvalidSchedule(campaign.id.clone()));
            }
            if let (Some(start), Some(end)) = (campaign.starts_at_unix, campaign.ends_at_unix) {
                if end <= start {
                    return Err(ConfigError::InvalidCampaignRange(campaign.id.clone()));
                }
            }
            unique_ids(
                campaign.exceptions.iter().map(|exc| exc.id.as_str()),
                "campaign_exception",
            )?;
            for exc in &campaign.exceptions {
                if exc.ends_at_unix <= exc.starts_at_unix || exc.reason.chars().count() > 200 {
                    return Err(ConfigError::InvalidCampaignRange(campaign.id.clone()));
                }
            }
            for window in &campaign.windows {
                if !(1..=7).contains(&window.weekday)
                    || window.start_second >= 86_400
                    || window.end_second > 86_400
                    || window.start_second == window.end_second
                {
                    return Err(ConfigError::InvalidSchedule(campaign.id.clone()));
                }
            }
        }
        Ok(())
    }

    fn resolve_clone_root<'a>(&'a self, display: &'a DisplayAssignment) -> &'a DisplayAssignment {
        let mut current = display;
        for _ in 0..self.displays.len() {
            let Some(source_id) = current.clone_from_display_id.as_deref() else {
                break;
            };
            let Some(source) = self.displays.iter().find(|d| d.id == source_id) else {
                break;
            };
            current = source;
        }
        current
    }

    /// Highest-priority eligible campaign wins; stable ID breaks priority ties.
    /// Explicit clone chains resolve against the root source display.
    pub fn select_for_display(
        &self,
        display_id: &str,
        moment: &ScheduleMoment,
    ) -> Option<PlaybackSelection> {
        if !self.enabled {
            return None;
        }
        let display = self
            .displays
            .iter()
            .find(|d| d.id == display_id && d.enabled)?;
        let effective = self.resolve_clone_root(display);
        self.select_for_effective_display(&effective.id, effective, moment)
    }

    fn select_for_effective_display(
        &self,
        target_id: &str,
        effective_display: &DisplayAssignment,
        moment: &ScheduleMoment,
    ) -> Option<PlaybackSelection> {
        let campaign = self
            .campaigns
            .iter()
            .filter(|c| c.enabled && campaign_is_active(c, moment))
            .filter(|c| {
                self.playlists
                    .iter()
                    .any(|p| p.id == c.playlist_id && p.enabled)
            })
            .filter(|c| c.display_ids.is_empty() || c.display_ids.iter().any(|id| id == target_id))
            .max_by(|a, b| a.priority.cmp(&b.priority).then_with(|| b.id.cmp(&a.id)));

        if let Some(campaign) = campaign {
            return Some(PlaybackSelection {
                playlist_id: campaign.playlist_id.clone(),
                campaign_id: Some(campaign.id.clone()),
            });
        }

        let id = effective_display
            .playlist_id
            .as_ref()
            .or(self.default_playlist_id.as_ref())?;
        self.playlists
            .iter()
            .any(|playlist| playlist.id == *id && playlist.enabled)
            .then(|| PlaybackSelection {
                playlist_id: id.clone(),
                campaign_id: None,
            })
    }

    /// Simulates schedule selection across every display at `moment`, reporting
    /// any lower-priority overlapping eligible campaigns for pre-publish review.
    pub fn simulate_at(&self, moment: &ScheduleMoment) -> Vec<DisplaySimulation> {
        self.displays
            .iter()
            .map(|display| {
                if !self.enabled {
                    return DisplaySimulation {
                        display_id: display.id.clone(),
                        display_label: display.label.clone(),
                        display_enabled: display.enabled,
                        selected_playlist_id: None,
                        selected_campaign_id: None,
                        overlapping_campaign_ids: vec![],
                        reason: "signage_disabled".into(),
                    };
                }
                if !display.enabled {
                    return DisplaySimulation {
                        display_id: display.id.clone(),
                        display_label: display.label.clone(),
                        display_enabled: false,
                        selected_playlist_id: None,
                        selected_campaign_id: None,
                        overlapping_campaign_ids: vec![],
                        reason: "display_disabled".into(),
                    };
                }

                let is_cloned = display.clone_from_display_id.is_some();
                let effective = self.resolve_clone_root(display);

                let mut eligible: Vec<&Campaign> = self
                    .campaigns
                    .iter()
                    .filter(|c| c.enabled && campaign_is_active(c, moment))
                    .filter(|c| {
                        self.playlists
                            .iter()
                            .any(|p| p.id == c.playlist_id && p.enabled)
                    })
                    .filter(|c| {
                        c.display_ids.is_empty()
                            || c.display_ids.iter().any(|id| id == &effective.id)
                    })
                    .collect();
                eligible.sort_by(|a, b| b.priority.cmp(&a.priority).then_with(|| a.id.cmp(&b.id)));

                if let Some(winner) = eligible.first() {
                    let overlaps = eligible.iter().skip(1).map(|c| c.id.clone()).collect();
                    return DisplaySimulation {
                        display_id: display.id.clone(),
                        display_label: display.label.clone(),
                        display_enabled: true,
                        selected_playlist_id: Some(winner.playlist_id.clone()),
                        selected_campaign_id: Some(winner.id.clone()),
                        overlapping_campaign_ids: overlaps,
                        reason: if is_cloned {
                            "cloned_from_display".into()
                        } else {
                            "campaign_active".into()
                        },
                    };
                }

                let fallback = effective
                    .playlist_id
                    .as_ref()
                    .or(self.default_playlist_id.as_ref())
                    .filter(|id| {
                        self.playlists
                            .iter()
                            .any(|playlist| playlist.id == **id && playlist.enabled)
                    })
                    .cloned();
                let reason = if fallback.is_some() {
                    if is_cloned {
                        "cloned_from_display"
                    } else {
                        "display_or_default_playlist"
                    }
                } else {
                    "no_active_playlist"
                };

                DisplaySimulation {
                    display_id: display.id.clone(),
                    display_label: display.label.clone(),
                    display_enabled: true,
                    selected_playlist_id: fallback,
                    selected_campaign_id: None,
                    overlapping_campaign_ids: vec![],
                    reason: reason.into(),
                }
            })
            .collect()
    }

    /// Returns media IDs that are not referenced by any playlist item or banner logo.
    pub fn unreferenced_media_ids(&self) -> Vec<String> {
        let referenced = self.referenced_media_id_set();
        self.media
            .iter()
            .filter(|m| !referenced.contains(m.id.as_str()))
            .map(|m| m.id.clone())
            .collect()
    }

    /// Returns media IDs safe to purge automatically (unreferenced AND not pinned offline).
    pub fn auto_purgeable_media_ids(&self) -> Vec<String> {
        let referenced = self.referenced_media_id_set();
        self.media
            .iter()
            .filter(|m| !m.pinned && !referenced.contains(m.id.as_str()))
            .map(|m| m.id.clone())
            .collect()
    }

    /// Returns lowercase SHA-256 digests protected from eviction (referenced or pinned offline).
    pub fn protected_media_shas(&self) -> HashSet<String> {
        let referenced = self.referenced_media_id_set();
        self.media
            .iter()
            .filter(|m| m.pinned || referenced.contains(m.id.as_str()))
            .map(|m| m.content_sha256.to_ascii_lowercase())
            .collect()
    }

    fn referenced_media_id_set(&self) -> HashSet<&str> {
        let mut referenced: HashSet<&str> = HashSet::new();
        for playlist in &self.playlists {
            for item in &playlist.items {
                referenced.insert(item.media_id.as_str());
            }
            for banner in &playlist.banners {
                if let Some(logo) = banner.logo_media_id.as_deref() {
                    referenced.insert(logo);
                }
            }
        }
        referenced
    }
}

fn unique_ids<'a>(
    values: impl Iterator<Item = &'a str>,
    kind: &'static str,
) -> Result<(), ConfigError> {
    let mut seen = HashSet::new();
    for value in values {
        if value.trim().is_empty() {
            return Err(ConfigError::EmptyId(kind));
        }
        if !seen.insert(value) {
            return Err(ConfigError::DuplicateId(kind, value.to_owned()));
        }
    }
    Ok(())
}

fn campaign_is_active(campaign: &Campaign, moment: &ScheduleMoment) -> bool {
    if campaign.status != CampaignStatus::Published {
        return false;
    }
    if campaign
        .starts_at_unix
        .is_some_and(|start| moment.unix_seconds < start)
        || campaign
            .ends_at_unix
            .is_some_and(|end| moment.unix_seconds >= end)
    {
        return false;
    }
    if campaign.exceptions.iter().any(|exc| {
        moment.unix_seconds >= exc.starts_at_unix && moment.unix_seconds < exc.ends_at_unix
    }) {
        return false;
    }

    campaign.windows.is_empty()
        || campaign.windows.iter().any(|window| {
            if window.start_second < window.end_second {
                window.weekday == moment.weekday
                    && moment.second_of_day >= window.start_second
                    && moment.second_of_day < window.end_second
            } else {
                let previous_weekday = if moment.weekday == 1 {
                    7
                } else {
                    moment.weekday - 1
                };
                (window.weekday == moment.weekday && moment.second_of_day >= window.start_second)
                    || (window.weekday == previous_weekday
                        && moment.second_of_day < window.end_second)
            }
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn asset(id: &str, kind: MediaKind, sha_char: &str, pinned: bool) -> MediaAsset {
        MediaAsset {
            id: id.into(),
            kind: kind.clone(),
            cache_key: format!("sha256/{id}"),
            content_sha256: sha_char.repeat(64),
            mime_type: if kind == MediaKind::Video {
                "video/mp4".into()
            } else {
                "image/png".into()
            },
            duration_seconds: if kind == MediaKind::Image {
                Some(12)
            } else {
                None
            },
            enabled: true,
            pinned,
            byte_size: Some(1024),
            source: Some("test".into()),
            codec: None,
            width: Some(1920),
            height: Some(1080),
        }
    }

    fn display(
        id: &str,
        label: &str,
        selector: DisplaySelector,
        playlist_id: &str,
    ) -> DisplayAssignment {
        DisplayAssignment {
            id: id.into(),
            label: label.into(),
            selector,
            enabled: true,
            playlist_id: Some(playlist_id.into()),
            fit: FitMode::Cover,
            window_mode: WindowMode::BorderlessFullscreen,
            clone_from_display_id: None,
            audio_enabled: false,
            muted: true,
            priority: 0,
        }
    }

    fn campaign(id: &str, name: &str, priority: i32, playlist_id: &str) -> Campaign {
        Campaign {
            id: id.into(),
            name: name.into(),
            status: CampaignStatus::Published,
            priority,
            enabled: true,
            starts_at_unix: None,
            ends_at_unix: None,
            windows: vec![],
            exceptions: vec![],
            display_ids: vec![],
            playlist_id: playlist_id.into(),
            version: 1,
        }
    }

    fn config() -> SignageConfig {
        let mut weekend = campaign("weekend", "Weekend", 20, "promos");
        weekend.starts_at_unix = Some(100);
        weekend.ends_at_unix = Some(500);
        weekend.windows = vec![ScheduleWindow {
            weekday: 6,
            start_second: 36000,
            end_second: 64800,
        }];

        SignageConfig {
            contract_version: CONTRACT_VERSION,
            enabled: true,
            timezone: "Africa/Algiers".into(),
            default_playlist_id: Some("general".into()),
            max_cache_bytes: Some(512 * 1024 * 1024),
            autostart_with_pos: true,
            prevent_sleep: true,
            reduced_motion: false,
            performance_mode: false,
            displays: vec![
                display("screen-1", "Vitrine", DisplaySelector::Primary, "general"),
                display(
                    "screen-2",
                    "Promotions",
                    DisplaySelector::AnySecondary,
                    "promos",
                ),
                display(
                    "screen-3",
                    "Accueil",
                    DisplaySelector::DevicePath("DISPLAY#3".into()),
                    "general",
                ),
                display(
                    "screen-4",
                    "Caisse",
                    DisplaySelector::DevicePath("DISPLAY#4".into()),
                    "promos",
                ),
            ],
            campaigns: vec![weekend],
            playlists: vec![
                Playlist {
                    id: "general".into(),
                    name: "Générale".into(),
                    enabled: true,
                    repeat: true,
                    shuffle: false,
                    fit: FitMode::Cover,
                    transition: Transition::Fade,
                    banners: vec![],
                    items: vec![PlaylistItem {
                        media_id: "poster".into(),
                        order: 1,
                        duration_seconds: Some(12),
                    }],
                },
                Playlist {
                    id: "promos".into(),
                    name: "Promotions".into(),
                    enabled: true,
                    repeat: true,
                    shuffle: false,
                    fit: FitMode::Contain,
                    transition: Transition::Cut,
                    banners: vec![],
                    items: vec![PlaylistItem {
                        media_id: "video".into(),
                        order: 1,
                        duration_seconds: None,
                    }],
                },
            ],
            media: vec![
                asset("poster", MediaKind::Image, "a", false),
                asset("video", MediaKind::Video, "b", false),
            ],
        }
    }

    fn moment(ts: i64, weekday: u8, second: u32) -> ScheduleMoment {
        ScheduleMoment {
            unix_seconds: ts,
            weekday,
            second_of_day: second,
        }
    }

    #[test]
    fn validates_four_or_more_independent_display_assignments() {
        let config = config();
        assert!(config.validate().is_ok());
        assert_eq!(config.displays.len(), 4);
        assert_eq!(
            config
                .select_for_display("screen-4", &moment(200, 6, 43200))
                .unwrap()
                .playlist_id,
            "promos"
        );
        assert_eq!(
            config
                .select_for_display("screen-2", &moment(200, 6, 43200))
                .unwrap()
                .playlist_id,
            "promos"
        );
    }

    #[test]
    fn campaign_priority_and_date_boundaries_are_deterministic() {
        let mut config = config();
        config
            .campaigns
            .push(campaign("lower", "Lower", 10, "general"));
        assert_eq!(
            config
                .select_for_display("screen-2", &moment(200, 6, 43200))
                .unwrap()
                .campaign_id
                .as_deref(),
            Some("weekend")
        );
        assert_eq!(
            config
                .select_for_display("screen-2", &moment(500, 6, 43200))
                .unwrap()
                .campaign_id
                .as_deref(),
            Some("lower")
        );
    }

    #[test]
    fn disabled_signage_stops_all_selection() {
        let mut config = config();
        config.enabled = false;
        assert!(config
            .select_for_display("screen-1", &moment(200, 6, 43200))
            .is_none());
    }

    #[test]
    fn rejects_duplicate_displays_and_missing_media() {
        let mut duplicate_config = config();
        duplicate_config
            .displays
            .push(duplicate_config.displays[0].clone());
        assert!(matches!(
            duplicate_config.validate(),
            Err(ConfigError::DuplicateId("display", _))
        ));

        let mut config = config();
        config.playlists[0].items[0].media_id = "absent".into();
        assert!(matches!(
            config.validate(),
            Err(ConfigError::MissingMedia(_))
        ));
    }

    #[test]
    fn campaign_targeting_overrides_only_selected_displays() {
        let mut config = config();
        config.campaigns[0].display_ids = vec!["screen-2".into()];
        let mut one = campaign("screen-one", "Screen one", 100, "promos");
        one.display_ids = vec!["screen-1".into()];
        config.campaigns.push(one);

        assert_eq!(
            config
                .select_for_display("screen-1", &moment(200, 6, 43200))
                .unwrap()
                .playlist_id,
            "promos"
        );
        assert_eq!(
            config
                .select_for_display("screen-2", &moment(200, 6, 43200))
                .unwrap()
                .playlist_id,
            "promos"
        );
        assert_eq!(
            config
                .select_for_display("screen-3", &moment(200, 6, 43200))
                .unwrap()
                .playlist_id,
            "general"
        );
    }

    #[test]
    fn overnight_campaign_window_crosses_week_boundary() {
        let mut config = config();
        config.campaigns[0].windows = vec![ScheduleWindow {
            weekday: 7,
            start_second: 22 * 3600,
            end_second: 2 * 3600,
        }];
        assert!(config
            .select_for_display("screen-2", &moment(200, 7, 23 * 3600))
            .is_some());
        assert!(config
            .select_for_display("screen-2", &moment(200, 1, 1 * 3600))
            .is_some());
        assert_eq!(
            config
                .select_for_display("screen-2", &moment(200, 1, 3 * 3600))
                .unwrap()
                .campaign_id,
            None
        );
    }

    #[test]
    fn campaign_rejects_unknown_display_targets() {
        let mut config = config();
        config.campaigns[0].display_ids = vec!["unknown-screen".into()];
        assert!(matches!(
            config.validate(),
            Err(ConfigError::UnknownDisplay(_))
        ));
    }

    #[test]
    fn rejects_duplicate_physical_display_selectors() {
        let mut config = config();
        config.displays[2].selector = DisplaySelector::Primary;
        assert!(matches!(
            config.validate(),
            Err(ConfigError::DuplicateId("display_selector", _))
        ));
    }

    #[test]
    fn rejects_invalid_image_duration_and_schedule() {
        let mut image_config = config();
        image_config.playlists[0].items[0].duration_seconds = Some(0);
        image_config.media[0].duration_seconds = None;
        assert!(matches!(
            image_config.validate(),
            Err(ConfigError::InvalidMedia(_))
        ));

        let mut config = config();
        config.campaigns[0].windows[0].end_second = 86401;
        assert!(matches!(
            config.validate(),
            Err(ConfigError::InvalidSchedule(_))
        ));
    }

    #[test]
    fn draft_archived_and_exceptions_prevent_campaign_playback() {
        let mut cfg = config();
        cfg.campaigns[0].exceptions.push(CampaignException {
            id: "eid".into(),
            starts_at_unix: 250,
            ends_at_unix: 300,
            reason: "Fermeture exceptionnelle".into(),
        });
        assert!(cfg.validate().is_ok());

        // Inside exception -> campaign skipped, display fallback playlist used
        assert_eq!(
            cfg.select_for_display("screen-1", &moment(260, 6, 43200))
                .unwrap()
                .campaign_id,
            None
        );
        // Outside exception -> campaign active
        assert_eq!(
            cfg.select_for_display("screen-1", &moment(200, 6, 43200))
                .unwrap()
                .campaign_id
                .as_deref(),
            Some("weekend")
        );

        // Draft and archived never play
        cfg.campaigns[0].status = CampaignStatus::Draft;
        assert_eq!(
            cfg.select_for_display("screen-1", &moment(200, 6, 43200))
                .unwrap()
                .campaign_id,
            None
        );
        cfg.campaigns[0].status = CampaignStatus::Archived;
        assert_eq!(
            cfg.select_for_display("screen-1", &moment(200, 6, 43200))
                .unwrap()
                .campaign_id,
            None
        );
    }

    #[test]
    fn explicit_display_cloning_resolves_target_and_blocks_cycles() {
        let mut cfg = config();
        cfg.displays[2].clone_from_display_id = Some("screen-2".into());
        assert!(cfg.validate().is_ok());

        let selected = cfg
            .select_for_display("screen-3", &moment(50, 1, 1000))
            .unwrap();
        assert_eq!(selected.playlist_id, "promos");

        let sim = cfg.simulate_at(&moment(50, 1, 1000));
        let screen3 = sim.iter().find(|s| s.display_id == "screen-3").unwrap();
        assert_eq!(screen3.reason, "cloned_from_display");

        // Self-clone rejected
        cfg.displays[2].clone_from_display_id = Some("screen-3".into());
        assert!(matches!(
            cfg.validate(),
            Err(ConfigError::InvalidDisplayClone(_))
        ));

        // Cycle rejected
        cfg.displays[2].clone_from_display_id = Some("screen-2".into());
        cfg.displays[1].clone_from_display_id = Some("screen-3".into());
        assert!(matches!(
            cfg.validate(),
            Err(ConfigError::InvalidDisplayClone(_))
        ));
    }

    #[test]
    fn simulation_reports_overlapping_campaigns_and_protects_pinned_media_from_purge() {
        let mut cfg = config();
        let mut low = campaign("low-prio", "Low Prio", 5, "general");
        low.display_ids = vec!["screen-1".into()];
        cfg.campaigns.push(low);
        cfg.media
            .push(asset("unused-asset", MediaKind::Image, "c", false));
        cfg.media
            .push(asset("pinned-asset", MediaKind::Image, "d", true));

        let sim = cfg.simulate_at(&moment(200, 6, 43200));
        let screen1 = sim.iter().find(|s| s.display_id == "screen-1").unwrap();
        assert_eq!(screen1.selected_campaign_id.as_deref(), Some("weekend"));
        assert_eq!(
            screen1.overlapping_campaign_ids,
            vec!["low-prio".to_string()]
        );

        assert_eq!(
            cfg.unreferenced_media_ids(),
            vec!["unused-asset".to_string(), "pinned-asset".to_string()]
        );
        assert_eq!(
            cfg.auto_purgeable_media_ids(),
            vec!["unused-asset".to_string()]
        );
        let protected = cfg.protected_media_shas();
        assert!(protected.contains(&"d".repeat(64)));
        assert!(!protected.contains(&"c".repeat(64)));
    }
}

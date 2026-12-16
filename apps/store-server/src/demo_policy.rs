//! Pure policy for the local 15-day demo entitlement.
//!
//! This module deliberately does not persist trial state or identify hardware.
//! Those responsibilities belong to the local store-server database and the
//! platform device-key provider; callers must not treat this policy as a
//! complete licensing implementation.

pub const DEMO_DURATION_SECONDS: i64 = 15 * 24 * 60 * 60;
pub const DEMO_MAX_DEVICES_TOTAL: u32 = 3; // host/server is included

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum DemoState {
    NotStarted,
    Active { expires_at: i64 },
    Expired { expires_at: i64 },
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RequestClass {
    /// Health and readiness endpoints do not expose business data.
    Health,
    /// The only user-facing operation retained after trial expiration.
    LicenseActivation,
    /// All POS operations, including LAN sessions, sales, stock and import/export.
    Business,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum DemoDenial {
    TrialNotStarted,
    TrialExpired,
    DeviceLimitReached,
}

/// `trusted_now` must come from a verified time attestation issued by the licensing\n/// authority, never from SystemTime/local OS clock or a client request.\npub fn state(started_at: Option<i64>, trusted_now: i64) -> DemoState {
    let Some(started_at) = started_at else {
        return DemoState::NotStarted;
    };
    let expires_at = started_at.saturating_add(DEMO_DURATION_SECONDS);
    if trusted_now < expires_at {
        DemoState::Active { expires_at }
    } else {
        DemoState::Expired { expires_at }
    }
}

/// Expired demo is a total business lockout. Only health/readiness and
/// activation are outside the business gate; no data export exception exists.
pub fn authorize_request(
    demo_state: DemoState,
    request: RequestClass,
) -> Result<(), DemoDenial> {
    match request {
        RequestClass::Health | RequestClass::LicenseActivation => Ok(()),
        RequestClass::Business => match demo_state {
            DemoState::NotStarted => Err(DemoDenial::TrialNotStarted),
            DemoState::Active { .. } => Ok(()),
            DemoState::Expired { .. } => Err(DemoDenial::TrialExpired),
        },
    }
}

/// The three-device demo allowance counts the host/server as one device.
pub fn authorize_device_count(current_total: u32) -> Result<(), DemoDenial> {
    if current_total < DEMO_MAX_DEVICES_TOTAL {
        Ok(())
    } else {
        Err(DemoDenial::DeviceLimitReached)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn demo_is_active_for_exactly_fifteen_days() {
        let start = 1_800_000_000;
        assert_eq!(
            state(Some(start), start + DEMO_DURATION_SECONDS - 1),
            DemoState::Active { expires_at: start + DEMO_DURATION_SECONDS }
        );
        assert_eq!(
            state(Some(start), start + DEMO_DURATION_SECONDS),
            DemoState::Expired { expires_at: start + DEMO_DURATION_SECONDS }
        );
    }

    #[test]
    fn unstarted_trial_cannot_run_business_operations() {
        assert_eq!(
            authorize_request(DemoState::NotStarted, RequestClass::Business),
            Err(DemoDenial::TrialNotStarted)
        );
    }

    #[test]
    fn expiration_blocks_every_business_path_but_keeps_activation() {
        let expired = DemoState::Expired { expires_at: 100 };
        assert_eq!(
            authorize_request(expired, RequestClass::Business),
            Err(DemoDenial::TrialExpired)
        );
        assert_eq!(authorize_request(expired, RequestClass::LicenseActivation), Ok(()));
        assert_eq!(authorize_request(expired, RequestClass::Health), Ok(()));
    }

    #[test]
    fn demo_allows_three_devices_including_host_and_rejects_fourth() {
        assert_eq!(authorize_device_count(0), Ok(()));
        assert_eq!(authorize_device_count(1), Ok(()));
        assert_eq!(authorize_device_count(2), Ok(()));
        assert_eq!(authorize_device_count(3), Err(DemoDenial::DeviceLimitReached));
    }
}

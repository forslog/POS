//! Pure policy for the local 15-day calendar-day demo entitlement.
//!
//! The caller supplies accumulated runtime seconds from the protected local
//! trial store. Time while the host is powered off is not consumed. This module
//! does not persist or protect that value and is not, by itself, enforcement.

pub const DEMO_DURATION_SECONDS: u64 = 15 * 24 * 60 * 60;
pub const DEMO_MAX_DEVICES_TOTAL: u32 = 3; // host/server is included

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum DemoState {
    NotStarted,
    Active { remaining_seconds: u64 },
    Expired,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RequestClass {
    /// Health and readiness endpoints do not expose business data.
    Health,
    /// The only user-facing operation retained after trial expiration.
    LicenseActivation,
    /// Import/export used to recover customer data; always allowed.
    /// All POS operations, including LAN sessions, sales, stock and import/export.
    Business,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum DemoDenial {
    TrialNotStarted,
    TrialExpired,
    DeviceLimitReached,
}

/// elapsed_calendar_seconds is elapsed calendar time since the trial started.
/// None means the trial has not been started.
pub fn state(elapsed_calendar_seconds: Option<u64>) -> DemoState {
    let Some(elapsed) = elapsed_calendar_seconds else {
        return DemoState::NotStarted;
    };
    if elapsed >= DEMO_DURATION_SECONDS {
        DemoState::Expired
    } else {
        DemoState::Active {
            remaining_seconds: DEMO_DURATION_SECONDS - elapsed,
        }
    }
}

/// Expired demo blocks business operations but preserves activation and
/// data recovery. Recovery endpoints must be routed outside the business gate.
pub fn authorize_request(demo_state: DemoState, request: RequestClass) -> Result<(), DemoDenial> {
    match request {
        RequestClass::Health | RequestClass::LicenseActivation | RequestClass::DataRecovery => {
            Ok(())
        }
        RequestClass::Business => match demo_state {
            DemoState::NotStarted => Err(DemoDenial::TrialNotStarted),
            DemoState::Active { .. } => Ok(()),
            DemoState::Expired => Err(DemoDenial::TrialExpired),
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
    fn demo_is_active_until_exactly_fifteen_days_of_runtime() {
        assert_eq!(
            state(Some(DEMO_DURATION_SECONDS - 1)),
            DemoState::Active {
                remaining_seconds: 1
            }
        );
        assert_eq!(state(Some(DEMO_DURATION_SECONDS)), DemoState::Expired);
        assert_eq!(state(Some(DEMO_DURATION_SECONDS + 1)), DemoState::Expired);
    }

    #[test]
    fn calendar_days_count_while_the_host_is_powered_off() {
        let elapsed_before_shutdown = 3 * 24 * 60 * 60;
        let elapsed_after_three_more_calendar_days_offline = 6 * 24 * 60 * 60;
        assert_eq!(
            state(Some(elapsed_before_shutdown)),
            DemoState::Active {
                remaining_seconds: 12 * 24 * 60 * 60
            }
        );
        assert_eq!(
            state(Some(elapsed_after_three_more_calendar_days_offline)),
            DemoState::Active {
                remaining_seconds: 9 * 24 * 60 * 60
            }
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
    fn expiration_blocks_business_but_keeps_activation_and_data_recovery() {
        assert_eq!(
            authorize_request(DemoState::Expired, RequestClass::Business),
            Err(DemoDenial::TrialExpired)
        );
        assert_eq!(
            authorize_request(DemoState::Expired, RequestClass::LicenseActivation),
            Ok(())
        );
        assert_eq!(
            authorize_request(DemoState::Expired, RequestClass::Health),
            Ok(())
        );
        assert_eq!(
            authorize_request(DemoState::Expired, RequestClass::DataRecovery),
            Ok(())
        );
    }

    #[test]
    fn demo_allows_three_devices_including_host_and_rejects_fourth() {
        assert_eq!(authorize_device_count(0), Ok(()));
        assert_eq!(authorize_device_count(1), Ok(()));
        assert_eq!(authorize_device_count(2), Ok(()));
        assert_eq!(
            authorize_device_count(3),
            Err(DemoDenial::DeviceLimitReached)
        );
    }
}

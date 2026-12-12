use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AdvertisedAuthority {
    Active,
    Standby,
    Fenced,
    Unknown,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct ServerAdvertisement {
    pub server_id: String,
    pub cluster_id: String,
    pub organization_id: String,
    pub address: String,
    pub software_version: String,
    pub authority_epoch: u64,
    pub authority: AdvertisedAuthority,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum LanServerAssessment {
    NoServer,
    SingleAuthority {
        server: ServerAdvertisement,
    },
    NoVerifiedAuthority {
        candidates: Vec<ServerAdvertisement>,
    },
    MultipleAuthorities {
        candidates: Vec<ServerAdvertisement>,
    },
    MultipleClusters {
        candidates: Vec<ServerAdvertisement>,
    },
}

/// Assess only servers belonging to the same organization as the local installation.
/// Discovery is not proof of authority: only an explicit Active advertisement is counted,
/// and even one Active candidate must be verified by the future lease/fencing protocol
/// before the API may accept writes.
pub fn assess_lan_servers(
    local_organization_id: &str,
    candidates: impl IntoIterator<Item = ServerAdvertisement>,
) -> LanServerAssessment {
    let mut by_cluster: BTreeMap<String, Vec<ServerAdvertisement>> = BTreeMap::new();
    for candidate in candidates {
        if candidate.organization_id == local_organization_id {
            by_cluster
                .entry(candidate.cluster_id.clone())
                .or_default()
                .push(candidate);
        }
    }

    if by_cluster.is_empty() {
        return LanServerAssessment::NoServer;
    }

    let cluster_ids: BTreeSet<_> = by_cluster.keys().cloned().collect();
    if cluster_ids.len() > 1 {
        let mut all = by_cluster.into_values().flatten().collect::<Vec<_>>();
        all.sort_by(|a, b| a.server_id.cmp(&b.server_id));
        return LanServerAssessment::MultipleClusters { candidates: all };
    }

    let mut candidates = by_cluster.into_values().next().unwrap_or_default();
    candidates.sort_by(|a, b| a.server_id.cmp(&b.server_id));

    let active = candidates
        .iter()
        .filter(|candidate| candidate.authority == AdvertisedAuthority::Active)
        .cloned()
        .collect::<Vec<_>>();

    match active.as_slice() {
        [server] => LanServerAssessment::SingleAuthority {
            server: server.clone(),
        },
        [] => LanServerAssessment::NoVerifiedAuthority { candidates },
        _ => LanServerAssessment::MultipleAuthorities { candidates: active },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn server(
        id: &str,
        cluster: &str,
        organization: &str,
        authority: AdvertisedAuthority,
    ) -> ServerAdvertisement {
        ServerAdvertisement {
            server_id: id.into(),
            cluster_id: cluster.into(),
            organization_id: organization.into(),
            address: format!("192.168.1.{}", if id == "a" { 10 } else { 11 }),
            software_version: "1.0.0".into(),
            authority_epoch: 1,
            authority,
        }
    }

    #[test]
    fn ignores_servers_from_other_organizations() {
        let result = assess_lan_servers(
            "org-a",
            [server(
                "b",
                "cluster-b",
                "org-b",
                AdvertisedAuthority::Active,
            )],
        );
        assert_eq!(result, LanServerAssessment::NoServer);
    }

    #[test]
    fn reports_one_active_authority_without_claiming_it_is_fenced() {
        let expected = server("a", "cluster-a", "org-a", AdvertisedAuthority::Active);
        let result = assess_lan_servers("org-a", [expected.clone()]);
        assert_eq!(
            result,
            LanServerAssessment::SingleAuthority { server: expected }
        );
    }

    #[test]
    fn reports_multiple_active_servers_in_the_same_cluster() {
        let result = assess_lan_servers(
            "org-a",
            [
                server("a", "cluster-a", "org-a", AdvertisedAuthority::Active),
                server("b", "cluster-a", "org-a", AdvertisedAuthority::Active),
            ],
        );
        assert!(
            matches!(result, LanServerAssessment::MultipleAuthorities { candidates } if candidates.len() == 2)
        );
    }

    #[test]
    fn does_not_elect_a_standby_or_unknown_server() {
        let result = assess_lan_servers(
            "org-a",
            [
                server("a", "cluster-a", "org-a", AdvertisedAuthority::Standby),
                server("b", "cluster-a", "org-a", AdvertisedAuthority::Unknown),
            ],
        );
        assert!(
            matches!(result, LanServerAssessment::NoVerifiedAuthority { candidates } if candidates.len() == 2)
        );
    }

    #[test]
    fn reports_separate_clusters_for_manual_reconciliation() {
        let result = assess_lan_servers(
            "org-a",
            [
                server("a", "cluster-a", "org-a", AdvertisedAuthority::Active),
                server("b", "cluster-b", "org-a", AdvertisedAuthority::Active),
            ],
        );
        assert!(
            matches!(result, LanServerAssessment::MultipleClusters { candidates } if candidates.len() == 2)
        );
    }
}

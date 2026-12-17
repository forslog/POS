use std::{
    str::FromStr,
    time::{SystemTime, UNIX_EPOCH},
};

use axum::{
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use pos_core::{
    error::DomainError,
    rules::role_permissions,
    types::{OrganizationMember, Permission, StaffRole},
};
use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

use crate::auth::{AuthenticatedActor, MembershipScope};

#[derive(Clone, Debug)]
pub struct StoreScopeContext {
    pub organization_id: Uuid,
    pub store_id: Uuid,
    pub store_name: String,
    pub default_warehouse_id: Uuid,
    pub default_register_id: Uuid,
    pub role: StaffRole,
    pub member: OrganizationMember,
}

pub fn json_error(status: StatusCode, code: &str, message: &str) -> Response {
    (
        status,
        Json(serde_json::json!({
            "code": code,
            "error": code,
            "message": message,
        })),
    )
        .into_response()
}

pub fn domain_error_response(err: DomainError) -> Response {
    let status = match err.code.as_str() {
        "ERR_FORBIDDEN"
        | "ERR_STORE_SCOPE"
        | "ERR_COURIER_SCOPE"
        | "ERR_DISCOUNT_FORBIDDEN"
        | "ERR_SALE_IMMUTABLE"
        | "ERR_APPROVAL_REQUIRED" => StatusCode::FORBIDDEN,
        "ERR_NOT_FOUND" | "ERR_LINE_NOT_FOUND" | "ERR_NO_OPEN_SESSION" => StatusCode::NOT_FOUND,
        "ERR_IDEMPOTENCY_CONFLICT"
        | "ERR_DUPLICATE_SKU"
        | "ERR_DUPLICATE_BARCODE"
        | "ERR_DUPLICATE_ZONE"
        | "ERR_PO_ALREADY_RECEIVED"
        | "ERR_PO_CANCELLED"
        | "ERR_INSUFFICIENT_STOCK" => StatusCode::CONFLICT,
        _ => StatusCode::UNPROCESSABLE_ENTITY,
    };
    json_error(status, &err.code, &err.message)
}

pub fn unix_seconds_now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub fn default_discount_cap_bps(role: StaffRole) -> i64 {
    match role {
        StaffRole::Owner => 5000,
        StaffRole::Admin => 5000,
        StaffRole::Manager => 2000,
        StaffRole::Cashier => 500,
        StaffRole::Courier => 0,
    }
}

pub fn default_refund_cap_minor(role: StaffRole) -> i64 {
    match role {
        StaffRole::Owner | StaffRole::Admin => 5_000_000,
        StaffRole::Manager => 1_000_000,
        StaffRole::Cashier | StaffRole::Courier => 0,
    }
}

fn role_rank(role: StaffRole) -> u8 {
    match role {
        StaffRole::Owner => 5,
        StaffRole::Admin => 4,
        StaffRole::Manager => 3,
        StaffRole::Cashier => 2,
        StaffRole::Courier => 1,
    }
}

fn highest_matching_membership<'a>(
    actor: &'a AuthenticatedActor,
    organization_id: Uuid,
    store_id: Uuid,
) -> Option<&'a MembershipScope> {
    actor
        .memberships
        .iter()
        .filter(|m| {
            m.organization_id == organization_id
                && (m.store_id.is_none() || m.store_id == Some(store_id))
        })
        .max_by_key(|m| role_rank(m.role))
}

pub fn has_any_store_permission(
    actor: &AuthenticatedActor,
    organization_id: Uuid,
    store_id: Uuid,
    required: &[Permission],
) -> bool {
    let granted = actor.store_permissions(organization_id, store_id);
    required.iter().any(|perm| granted.contains(perm))
}

pub async fn resolve_store_scope(
    pool: &PgPool,
    actor: &AuthenticatedActor,
    raw_store_id: &str,
    required_any: &[Permission],
) -> Result<StoreScopeContext, Response> {
    let Ok(store_id) = Uuid::from_str(raw_store_id) else {
        return Err(json_error(
            StatusCode::BAD_REQUEST,
            "invalid_store_id",
            "Identifiant de magasin invalide.",
        ));
    };

    if !actor.is_active() || actor.must_change_password {
        return Err(json_error(
            StatusCode::FORBIDDEN,
            "actor_not_operational",
            "Compte inactif ou changement de mot de passe requis.",
        ));
    }

    let store_row = sqlx::query_as::<_, (Uuid, String, bool)>(
        "SELECT organization_id, name, is_active FROM pos_local_stores WHERE id = $1",
    )
    .bind(store_id)
    .fetch_optional(pool)
    .await
    .map_err(|error| {
        json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            &format!("Base locale indisponible : {error}"),
        )
    })?;

    let Some((organization_id, store_name, is_active)) = store_row else {
        return Err(json_error(
            StatusCode::NOT_FOUND,
            "store_not_found",
            "Magasin introuvable.",
        ));
    };

    if !is_active {
        return Err(json_error(
            StatusCode::FORBIDDEN,
            "store_inactive",
            "Ce magasin est désactivé.",
        ));
    }

    if !actor.can_access_store(organization_id, store_id) {
        return Err(json_error(
            StatusCode::FORBIDDEN,
            "store_access_denied",
            "Accès refusé : votre compte n'est pas autorisé sur ce magasin.",
        ));
    }

    if !required_any.is_empty()
        && !has_any_store_permission(actor, organization_id, store_id, required_any)
    {
        return Err(json_error(
            StatusCode::FORBIDDEN,
            "ERR_FORBIDDEN",
            "Votre rôle ne dispose pas des permissions nécessaires pour cette opération.",
        ));
    }

    let warehouse_id = sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM pos_local_warehouses
         WHERE organization_id = $1 AND store_id = $2 AND is_active = TRUE
         ORDER BY is_default DESC, created_at ASC
         LIMIT 1",
    )
    .bind(organization_id)
    .bind(store_id)
    .fetch_optional(pool)
    .await
    .map_err(|error| {
        json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            &format!("Entrepôt local indisponible : {error}"),
        )
    })?
    .ok_or_else(|| {
        json_error(
            StatusCode::CONFLICT,
            "warehouse_not_configured",
            "Aucun entrepôt actif configuré pour ce magasin.",
        )
    })?;

    let register_id = sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM pos_local_registers
         WHERE organization_id = $1 AND store_id = $2 AND is_active = TRUE
         ORDER BY is_default DESC, created_at ASC
         LIMIT 1",
    )
    .bind(organization_id)
    .bind(store_id)
    .fetch_optional(pool)
    .await
    .map_err(|error| {
        json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            &format!("Caisse locale indisponible : {error}"),
        )
    })?
    .ok_or_else(|| {
        json_error(
            StatusCode::CONFLICT,
            "register_not_configured",
            "Aucune caisse active configurée pour ce magasin.",
        )
    })?;

    let best = highest_matching_membership(actor, organization_id, store_id).ok_or_else(|| {
        json_error(
            StatusCode::FORBIDDEN,
            "store_access_denied",
            "Aucune appartenance active sur ce magasin.",
        )
    })?;

    let member = OrganizationMember {
        id: best.membership_id.to_string(),
        organization_id: organization_id.to_string(),
        auth_user_id: actor.user_id.to_string(),
        display_name: actor.display_name.clone(),
        email: format!("{}@local", actor.username),
        role: best.role,
        store_ids: vec![store_id.to_string()],
        max_discount_bps: default_discount_cap_bps(best.role),
        max_refund_minor: default_refund_cap_minor(best.role),
        is_active: actor.is_active(),
        updated_at: None,
    };

    // Ensure role_permissions link is exercised
    let _ = role_permissions(best.role);

    Ok(StoreScopeContext {
        organization_id,
        store_id,
        store_name,
        default_warehouse_id: warehouse_id,
        default_register_id: register_id,
        role: best.role,
        member,
    })
}

pub async fn append_outbox_event(
    tx: &mut Transaction<'_, Postgres>,
    organization_id: Uuid,
    aggregate_type: &str,
    aggregate_id: Uuid,
    event_type: &str,
    payload: serde_json::Value,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO pos_outbox_events (id, tenant_id, aggregate_type, aggregate_id, event_type, schema_version, payload, state)
         VALUES ($1, $2, $3, $4, $5, 1, $6, 'pending')",
    )
    .bind(Uuid::new_v4())
    .bind(organization_id)
    .bind(aggregate_type)
    .bind(aggregate_id)
    .bind(event_type)
    .bind(payload)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub async fn append_audit_event(
    tx: &mut Transaction<'_, Postgres>,
    organization_id: Uuid,
    actor_uid: &str,
    action: &str,
    entity_type: &str,
    entity_id: Option<Uuid>,
    details: serde_json::Value,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO pos_audit_events (id, tenant_id, actor_id, action, entity_type, entity_id, details)
         VALUES ($1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(Uuid::new_v4())
    .bind(organization_id)
    .bind(actor_uid)
    .bind(action)
    .bind(entity_type)
    .bind(entity_id)
    .bind(details)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

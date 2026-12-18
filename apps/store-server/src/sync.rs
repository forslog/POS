use axum::{
    extract::{Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    Extension, Json,
};
use pos_core::types::Permission;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::{
    auth::AuthenticatedActor,
    context::{json_error, unix_seconds_now},
    AppState,
};

#[derive(Deserialize)]
pub struct OutboxQuery {
    pub organization_id: Uuid,
    pub state: Option<String>,
    pub limit: Option<i64>,
    pub claim: Option<bool>,
}

#[derive(Serialize)]
pub struct OutboxEventDto {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub aggregate_type: String,
    pub aggregate_id: Uuid,
    pub event_type: String,
    pub schema_version: i32,
    pub payload: serde_json::Value,
    pub state: String,
    pub attempts: i32,
    pub last_error: Option<String>,
    pub occurred_at: String,
    pub available_at: String,
    pub claim_token: Option<Uuid>,
}

#[derive(Deserialize)]
pub struct OutboxAckRequest {
    pub organization_id: Uuid,
    pub event_id: Uuid,
    pub claim_token: Uuid,
    pub result: String,
    pub remote_receipt_id: Option<String>,
    pub error_message: Option<String>,
}

#[derive(Deserialize)]
pub struct InboxIngestRequest {
    pub organization_id: Uuid,
    pub source: String,
    pub source_event_id: Uuid,
    pub event_type: String,
    pub payload: serde_json::Value,
}

pub async fn list_outbox_events(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Query(query): Query<OutboxQuery>,
) -> Response {
    if !actor.has_permission(query.organization_id, None, Permission::SyncManage) {
        return json_error(
            StatusCode::FORBIDDEN,
            "ERR_FORBIDDEN",
            "Permission sync.manage requise pour lire l'outbox.",
        );
    }

    let limit = query.limit.unwrap_or(50).clamp(1, 200);
    let claim = query.claim.unwrap_or(false);

    if claim {
        let mut tx = match state.pool.begin().await {
            Ok(tx) => tx,
            Err(error) => {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "database_unavailable",
                    &format!("Base locale indisponible : {error}"),
                );
            }
        };

        let claimed_rows = sqlx::query_as::<
            _,
            (
                Uuid,
                Uuid,
                String,
                Uuid,
                String,
                i32,
                serde_json::Value,
                String,
                i32,
                Option<String>,
                String,
                String,
                Option<Uuid>,
            ),
        >(
            "WITH candidate AS (
                SELECT id
                FROM pos_outbox_events
                WHERE tenant_id = $1
                  AND attempts < 10
                  AND available_at <= now()
                  AND (state = 'pending' OR (state = 'in_flight' AND (lease_expires_at IS NULL OR lease_expires_at <= now())))
                ORDER BY occurred_at ASC
                LIMIT $2
                FOR UPDATE SKIP LOCKED
             )
             UPDATE pos_outbox_events o
             SET state = 'in_flight',
                 attempts = o.attempts + 1,
                 claim_token = gen_random_uuid(),
                 lease_expires_at = now() + interval '120 seconds'
             FROM candidate
             WHERE o.id = candidate.id
             RETURNING o.id, o.tenant_id, o.aggregate_type, o.aggregate_id, o.event_type,
                       o.schema_version, o.payload, o.state, o.attempts, o.last_error,
                       to_char(o.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
                       to_char(o.available_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"',
                       o.claim_token)",
        )
        .bind(query.organization_id)
        .bind(limit)
        .fetch_all(&mut *tx)
        .await;

        let rows = match claimed_rows {
            Ok(r) => r,
            Err(error) => {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "database_unavailable",
                    &format!("Réservation du lot outbox impossible : {error}"),
                );
            }
        };

        if let Err(error) = tx.commit().await {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "outbox_claim_commit_failed",
                &format!("Validation lot outbox impossible : {error}"),
            );
        }

        let dtos: Vec<OutboxEventDto> = rows
            .into_iter()
            .map(|r| OutboxEventDto {
                id: r.0,
                tenant_id: r.1,
                aggregate_type: r.2,
                aggregate_id: r.3,
                event_type: r.4,
                schema_version: r.5,
                payload: r.6,
                state: r.7,
                attempts: r.8,
                last_error: r.9,
                occurred_at: r.10,
                available_at: r.11,
                claim_token: r.12,
            })
            .collect();
        return (StatusCode::OK, Json(dtos)).into_response();
    }

    let state_filter = query
        .state
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);

    let rows = sqlx::query_as::<
        _,
        (
            Uuid,
            Uuid,
            String,
            Uuid,
            String,
            i32,
            serde_json::Value,
            String,
            i32,
            Option<String>,
            String,
            String,
            Option<Uuid>,
        ),
    >(
        "SELECT id, tenant_id, aggregate_type, aggregate_id, event_type,
                schema_version, payload, state, attempts, last_error,
                to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
                to_char(available_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
                claim_token
         FROM pos_outbox_events
         WHERE tenant_id = $1
           AND ($2::text IS NULL OR state = $2)
         ORDER BY occurred_at DESC
         LIMIT $3",
    )
    .bind(query.organization_id)
    .bind(state_filter)
    .bind(limit)
    .fetch_all(&state.pool)
    .await;

    match rows {
        Ok(list) => (
            StatusCode::OK,
            Json(
                list.into_iter()
                    .map(|r| OutboxEventDto {
                        id: r.0,
                        tenant_id: r.1,
                        aggregate_type: r.2,
                        aggregate_id: r.3,
                        event_type: r.4,
                        schema_version: r.5,
                        payload: r.6,
                        state: r.7,
                        attempts: r.8,
                        last_error: r.9,
                        occurred_at: r.10,
                        available_at: r.11,
                        claim_token: r.12,
                    })
                    .collect::<Vec<_>>(),
            ),
        )
            .into_response(),
        Err(error) => json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            &format!("Lecture outbox impossible : {error}"),
        ),
    }
}

pub async fn ack_outbox_event(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Json(input): Json<OutboxAckRequest>,
) -> Response {
    if !actor.has_permission(input.organization_id, None, Permission::SyncManage) {
        return json_error(
            StatusCode::FORBIDDEN,
            "ERR_FORBIDDEN",
            "Permission sync.manage requise pour acquitter un événement.",
        );
    }

    let action = input.result.trim().to_ascii_lowercase();
    if !matches!(
        action.as_str(),
        "acked" | "conflict" | "retry" | "dead_letter"
    ) {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_ack_result",
            "Résultat d'acquittement invalide (acked, conflict, retry ou dead_letter).",
        );
    }

    if action == "acked" {
        let valid_receipt = input
            .remote_receipt_id
            .as_deref()
            .map(str::trim)
            .is_some_and(|s| s.len() >= 4);
        if !valid_receipt {
            return json_error(
                StatusCode::UNPROCESSABLE_ENTITY,
                "ERR_REMOTE_RECEIPT_REQUIRED",
                "Un événement outbox ne peut passer à acked qu'avec une preuve de persistance distante (remote_receipt_id).",
            );
        }
    }

    let err_note = input
        .error_message
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);

    let updated = match action.as_str() {
        "acked" => {
            sqlx::query_scalar::<_, String>(
                "UPDATE pos_outbox_events
                 SET state = 'acked', last_error = NULL,
                     remote_receipt_id = $4, acked_at = now(),
                     claim_token = NULL, lease_expires_at = NULL
                 WHERE tenant_id = $1 AND id = $2 AND state = 'in_flight' AND claim_token = $3 AND lease_expires_at > now()
                 RETURNING state",
            )
            .bind(input.organization_id)
            .bind(input.event_id)
            .bind(input.claim_token)
            .bind(input.remote_receipt_id.as_deref())
            .fetch_optional(&state.pool)
            .await
        }
        "conflict" => {
            sqlx::query_scalar::<_, String>(
                "UPDATE pos_outbox_events
                 SET state = 'conflict', last_error = $4, claim_token = NULL, lease_expires_at = NULL
                 WHERE tenant_id = $1 AND id = $2 AND state = 'in_flight' AND claim_token = $3 AND lease_expires_at > now()
                 RETURNING state",
            )
            .bind(input.organization_id)
            .bind(input.event_id)
            .bind(input.claim_token)
            .bind(err_note)
            .fetch_optional(&state.pool)
            .await
        }
        "dead_letter" => {
            sqlx::query_scalar::<_, String>(
                "UPDATE pos_outbox_events
                 SET state = 'dead_letter', last_error = $4, claim_token = NULL, lease_expires_at = NULL
                 WHERE tenant_id = $1 AND id = $2 AND state = 'in_flight' AND claim_token = $3 AND lease_expires_at > now()
                 RETURNING state",
            )
            .bind(input.organization_id)
            .bind(input.event_id)
            .bind(input.claim_token)
            .bind(err_note)
            .fetch_optional(&state.pool)
            .await
        }
        _ => {
            sqlx::query_scalar::<_, String>(
                "UPDATE pos_outbox_events
                 SET state = CASE WHEN attempts >= 10 THEN 'dead_letter' ELSE 'pending' END,
                     available_at = now() + interval '30 seconds',
                     last_error = $4, claim_token = NULL, lease_expires_at = NULL
                 WHERE tenant_id = $1 AND id = $2 AND state = 'in_flight' AND claim_token = $3 AND lease_expires_at > now()
                 RETURNING state",
            )
            .bind(input.organization_id)
            .bind(input.event_id)
            .bind(input.claim_token)
            .bind(err_note)
            .fetch_optional(&state.pool)
            .await
        }
    };

    match updated {
        Ok(Some(next_state)) => (
            StatusCode::OK,
            Json(serde_json::json!({
                "event_id": input.event_id,
                "state": next_state,
                "acked_at_unix": unix_seconds_now(),
            })),
        )
            .into_response(),
        Ok(None) => json_error(
            StatusCode::NOT_FOUND,
            "outbox_event_not_found",
            "Événement outbox introuvable.",
        ),
        Err(error) => json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            &format!("Acquittement outbox impossible : {error}"),
        ),
    }
}

pub async fn ingest_inbox_event(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Json(input): Json<InboxIngestRequest>,
) -> Response {
    if !actor.has_permission(input.organization_id, None, Permission::SyncManage) {
        return json_error(
            StatusCode::FORBIDDEN,
            "ERR_FORBIDDEN",
            "Permission sync.manage requise pour injecter dans l'inbox.",
        );
    }

    let source = input.source.trim().to_string();
    let event_type = input.event_type.trim().to_string();
    if source.is_empty() || event_type.is_empty() {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_inbox_event",
            "Source et type d'événement requis.",
        );
    }

    let serialized = serde_json::to_vec(&input.payload).unwrap_or_default();
    let digest = Sha256::digest(&serialized);
    let payload_hash: String = digest.iter().map(|b| format!("{b:02x}")).collect();

    let mut tx = match state.pool.begin().await {
        Ok(tx) => tx,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Base locale indisponible : {error}"),
            );
        }
    };

    let existing = sqlx::query_as::<_, (Uuid, String)>(
        "SELECT id, payload_hash
         FROM pos_inbox_events
         WHERE tenant_id = $1 AND source = $2 AND source_event_id = $3
         FOR UPDATE",
    )
    .bind(input.organization_id)
    .bind(&source)
    .bind(input.source_event_id)
    .fetch_optional(&mut *tx)
    .await;

    match existing {
        Ok(Some((inbox_id, existing_hash))) => {
            if existing_hash != payload_hash {
                return json_error(
                    StatusCode::CONFLICT,
                    "ERR_INBOX_PAYLOAD_CONFLICT",
                    "Événement inbox déjà reçu avec une empreinte différente.",
                );
            }
            return (
                StatusCode::OK,
                Json(serde_json::json!({
                    "replayed": true,
                    "inbox_id": inbox_id,
                    "payload_hash": payload_hash,
                })),
            )
                .into_response();
        }
        Ok(None) => {}
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Lecture inbox impossible : {error}"),
            );
        }
    }

    let inbox_id = Uuid::new_v4();
    if let Err(error) = sqlx::query(
        "INSERT INTO pos_inbox_events (
            id, tenant_id, source_event_id, source, payload_hash, processed_at
         ) VALUES ($1, $2, $3, $4, $5, now())",
    )
    .bind(inbox_id)
    .bind(input.organization_id)
    .bind(input.source_event_id)
    .bind(&source)
    .bind(&payload_hash)
    .execute(&mut *tx)
    .await
    {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "inbox_persist_failed",
            &format!("Enregistrement inbox impossible : {error}"),
        );
    }

    let _ = sqlx::query(
        "INSERT INTO pos_audit_events (id, tenant_id, actor_id, action, entity_type, entity_id, details)
         VALUES ($1, $2, $3, 'inbox.received', 'inbox_event', $4, $5)",
    )
    .bind(Uuid::new_v4())
    .bind(input.organization_id)
    .bind(actor.user_id.to_string())
    .bind(inbox_id)
    .bind(serde_json::json!({
        "source": source,
        "source_event_id": input.source_event_id,
        "event_type": event_type,
        "payload_hash": payload_hash,
    }))
    .execute(&mut *tx)
    .await;

    if let Err(error) = tx.commit().await {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "inbox_commit_failed",
            &format!("Validation inbox impossible : {error}"),
        );
    }

    (
        StatusCode::CREATED,
        Json(serde_json::json!({
            "replayed": false,
            "inbox_id": inbox_id,
            "payload_hash": payload_hash,
        })),
    )
        .into_response()
}

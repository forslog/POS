use anyhow::{bail, Context, Result};
use serde::Serialize;
use serde_json::json;
use sqlx::{PgPool, Row};
use uuid::Uuid;

#[derive(Clone, Debug)]
pub struct CodPaymentInput {
    pub tenant_id: Uuid,
    pub delivery_id: Uuid,
    pub idempotency_key: String,
    pub amount: String,
    pub currency: String,
    pub method: String,
    pub reference: Option<String>,
    pub collected_by: String,
    pub collected_at: String,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct CodPaymentReceipt {
    pub payment_id: Uuid,
    pub delivery_id: Uuid,
    pub amount: String,
    pub currency: String,
    pub total_collected: String,
    pub remaining_due: String,
    pub payment_status: String,
    pub replayed: bool,
}

fn validate_cod_input(input: &CodPaymentInput) -> Result<()> {
    if input.idempotency_key.trim().len() < 8 || input.idempotency_key.len() > 200 {
        bail!("Clé d'idempotence invalide");
    }
    if input.collected_by.trim().is_empty() {
        bail!("L'identifiant du collecteur est obligatoire");
    }
    if !matches!(input.method.as_str(), "cash" | "card" | "transfer" | "other") {
        bail!("Mode d'encaissement COD invalide");
    }
    if input.currency.len() != 3 || !input.currency.bytes().all(|b| b.is_ascii_uppercase()) {
        bail!("Devise invalide");
    }
    if input.amount.trim().is_empty() || input.amount.starts_with('-') || input.amount.starts_with('+') {
        bail!("Montant COD invalide");
    }
    Ok(())
}

/// Records a COD collection atomically. The delivery row lock serializes concurrent
/// collectors; idempotency is scoped to the tenant; ledger and outbox commit together.
pub async fn record_cod_payment(pool: &PgPool, input: CodPaymentInput) -> Result<CodPaymentReceipt> {
    validate_cod_input(&input)?;
    let mut tx = pool.begin().await.context("Ouverture transaction COD impossible")?;

    // Serialize all payments for this delivery before checking balance/idempotency.
    let delivery = sqlx::query(
        "SELECT cod_due::text AS cod_due, currency::text AS currency, status
         FROM pos_deliveries WHERE tenant_id = $1 AND id = $2 FOR UPDATE"
    )
    .bind(input.tenant_id)
    .bind(input.delivery_id)
    .fetch_optional(&mut *tx)
    .await?
    .context("Livraison introuvable pour ce tenant")?;

    let due: String = delivery.get("cod_due");
    let delivery_currency: String = delivery.get("currency");
    let delivery_status: String = delivery.get("status");
    if !matches!(delivery_status.as_str(), "out_for_delivery" | "delivered") {
        bail!("L'encaissement COD est autorisé uniquement pendant la livraison ou après remise");
    }
    if delivery_currency != input.currency {
        bail!("La devise de l'encaissement ne correspond pas à celle de la livraison");
    }

    let existing = sqlx::query(
        "SELECT id, delivery_id, amount::text AS amount, currency::text AS currency,
                method, COALESCE(reference, '') AS reference
         FROM pos_cod_payments WHERE tenant_id = $1 AND idempotency_key = $2"
    )
    .bind(input.tenant_id)
    .bind(&input.idempotency_key)
    .fetch_optional(&mut *tx)
    .await?;

    let payment_id = if let Some(row) = existing {
        let matches = row.get::<Uuid, _>("delivery_id") == input.delivery_id
            && row.get::<String, _>("amount") == input.amount
            && row.get::<String, _>("currency") == input.currency
            && row.get::<String, _>("method") == input.method
            && row.get::<String, _>("reference") == input.reference.clone().unwrap_or_default();
        if !matches {
            bail!("Clé d'idempotence déjà utilisée avec des données différentes");
        }
        let payment_id: Uuid = row.get("id");
        let totals = cod_totals(&mut tx, input.tenant_id, input.delivery_id, &due).await?;
        tx.commit().await?;
        return Ok(CodPaymentReceipt {
            payment_id, delivery_id: input.delivery_id, amount: input.amount,
            currency: input.currency, total_collected: totals.0,
            remaining_due: totals.1, payment_status: totals.2, replayed: true,
        });
    } else {
        let id = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO pos_cod_payments
             (id, tenant_id, delivery_id, idempotency_key, amount, currency, method,
              reference, collected_by, collected_at)
             VALUES ($1,$2,$3,$4,$5::numeric,$6,$7,$8,$9,$10::timestamptz)"
        )
        .bind(id)
        .bind(input.tenant_id)
        .bind(input.delivery_id)
        .bind(&input.idempotency_key)
        .bind(&input.amount)
        .bind(&input.currency)
        .bind(&input.method)
        .bind(&input.reference)
        .bind(&input.collected_by)
        .bind(&input.collected_at)
        .execute(&mut *tx)
        .await
        .context("Enregistrement du paiement COD impossible")?;
        id
    };

    let totals = cod_totals(&mut tx, input.tenant_id, input.delivery_id, &due).await?;
    sqlx::query(
        "INSERT INTO pos_outbox_events
         (tenant_id, aggregate_type, aggregate_id, event_type, payload)
         VALUES ($1, 'delivery', $2, 'cod.payment_recorded', $3)"
    )
    .bind(input.tenant_id)
    .bind(input.delivery_id)
    .bind(json!({
        "payment_id": payment_id,
        "delivery_id": input.delivery_id,
        "amount": input.amount,
        "currency": input.currency,
        "method": input.method,
        "collected_by": input.collected_by,
        "collected_at": input.collected_at,
        "total_collected": totals.0,
        "remaining_due": totals.1
    }))
    .execute(&mut *tx)
    .await
    .context("Création de l'événement de synchronisation COD impossible")?;

    sqlx::query("UPDATE pos_deliveries SET updated_at = now() WHERE tenant_id = $1 AND id = $2")
        .bind(input.tenant_id)
        .bind(input.delivery_id)
        .execute(&mut *tx)
        .await?;

    tx.commit().await.context("Validation transaction COD impossible")?;

    Ok(CodPaymentReceipt {
        payment_id,
        delivery_id: input.delivery_id,
        amount: input.amount,
        currency: input.currency,
        total_collected: totals.0,
        remaining_due: totals.1,
        payment_status: totals.2,
        replayed: false,
    })
}

async fn cod_totals(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    tenant_id: Uuid,
    delivery_id: Uuid,
    due: &str,
) -> Result<(String, String, String)> {
    let row = sqlx::query(
        "SELECT COALESCE(SUM(amount), 0)::text AS collected,
                ($3::numeric - COALESCE(SUM(amount), 0))::text AS remaining
         FROM pos_cod_payments WHERE tenant_id = $1 AND delivery_id = $2"
    )
    .bind(tenant_id)
    .bind(delivery_id)
    .bind(due)
    .fetch_one(&mut **tx)
    .await?;
    let collected: String = row.get("collected");
    let remaining: String = row.get("remaining");
    if remaining.starts_with('-') {
        bail!("Le montant encaissé dépasse le montant COD dû");
    }
    let status = if remaining == "0" || remaining.starts_with("0.") {
        "collected"
    } else if collected == "0" || collected.starts_with("0.") {
        "to_collect"
    } else {
        "partially_collected"
    };
    Ok((collected, remaining, status.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input() -> CodPaymentInput {
        CodPaymentInput {
            tenant_id: Uuid::nil(),
            delivery_id: Uuid::nil(),
            idempotency_key: "cod-test-0001".into(),
            amount: "1250.00".into(),
            currency: "DZD".into(),
            method: "cash".into(),
            reference: None,
            collected_by: "driver-01".into(),
            collected_at: "2026-12-13T10:00:00Z".into(),
        }
    }

    #[test]
    fn accepts_valid_cod_input() {
        assert!(validate_cod_input(&input()).is_ok());
    }

    #[test]
    fn rejects_short_idempotency_key() {
        let mut value = input();
        value.idempotency_key = "short".into();
        assert!(validate_cod_input(&value).is_err());
    }

    #[test]
    fn rejects_unknown_payment_method() {
        let mut value = input();
        value.method = "crypto".into();
        assert!(validate_cod_input(&value).is_err());
    }

    #[test]
    fn rejects_invalid_currency_and_negative_amount() {
        let mut value = input();
        value.currency = "dz".into();
        assert!(validate_cod_input(&value).is_err());
        value = input();
        value.amount = "-1.00".into();
        assert!(validate_cod_input(&value).is_err());
    }
}

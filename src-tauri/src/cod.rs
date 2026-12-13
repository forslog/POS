use anyhow::{bail, Context, Result};
use serde::Serialize;
use serde_json::json;
use sqlx::{types::Uuid, PgPool, Row};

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
    if input.collected_by.trim().is_empty() || input.collected_by.len() > 200 {
        bail!("L'identifiant du collecteur est obligatoire et limité à 200 caractères");
    }
    if input
        .reference
        .as_ref()
        .is_some_and(|value| value.len() > 200)
    {
        bail!("La référence du paiement est limitée à 200 caractères");
    }
    if input.collected_at.trim().is_empty() || input.collected_at.len() > 64 {
        bail!("Date d'encaissement COD invalide");
    }
    if !matches!(
        input.method.as_str(),
        "cash" | "card" | "transfer" | "other"
    ) {
        bail!("Mode d'encaissement COD invalide");
    }
    if input.currency.len() != 3 || !input.currency.bytes().all(|b| b.is_ascii_uppercase()) {
        bail!("Devise invalide");
    }
    // Match NUMERIC(18,2) exactly: no sign, exponent, separators, or silent
    // rounding of fractions beyond cents. PostgreSQL remains the final authority.
    let amount = input.amount.trim();
    let mut parts = amount.split('.');
    let whole = parts.next().unwrap_or_default();
    let fraction = parts.next();
    let whole_value = whole.parse::<u64>().unwrap_or(0);
    let fraction_is_nonzero = fraction.is_some_and(|value| value.bytes().any(|byte| byte != b'0'));
    if parts.next().is_some()
        || whole.is_empty()
        || whole.len() > 16
        || !whole.bytes().all(|byte| byte.is_ascii_digit())
        || fraction.is_some_and(|value| {
            value.is_empty() || value.len() > 2 || !value.bytes().all(|byte| byte.is_ascii_digit())
        })
        || (whole_value == 0 && !fraction_is_nonzero)
    {
        bail!("Montant COD invalide : utilisez un montant positif avec deux décimales maximum");
    }
    Ok(())
}

/// Records a COD collection atomically. The delivery row lock serializes concurrent
/// collectors; idempotency is scoped to the tenant; ledger and outbox commit together.
pub async fn record_cod_payment(
    pool: &PgPool,
    input: CodPaymentInput,
) -> Result<CodPaymentReceipt> {
    validate_cod_input(&input)?;
    let mut tx = pool
        .begin()
        .await
        .context("Ouverture transaction COD impossible")?;

    // Serialize reuse of an idempotency key even when concurrent requests target
    // different deliveries. The tenant prefix keeps independent tenants isolated.
    let idempotency_lock = format!("{}:{}", input.tenant_id, input.idempotency_key);
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
        .bind(idempotency_lock)
        .execute(&mut *tx)
        .await
        .context("Verrouillage de la clé d'idempotence COD impossible")?;

    // Serialize all payments for this delivery before checking balance/idempotency.
    let delivery = sqlx::query(
        "SELECT cod_due::text AS cod_due, currency::text AS currency, status
         FROM pos_deliveries WHERE tenant_id = $1 AND id = $2 FOR UPDATE",
    )
    .bind(input.tenant_id)
    .bind(input.delivery_id)
    .fetch_optional(&mut *tx)
    .await?
    .context("Livraison introuvable pour ce tenant")?;

    let due: String = delivery.get("cod_due");
    let delivery_currency: String = delivery.get("currency");
    let delivery_status: String = delivery.get("status");
    if delivery_currency != input.currency {
        bail!("La devise de l'encaissement ne correspond pas à celle de la livraison");
    }

    let existing = sqlx::query(
        "SELECT id, delivery_id, amount::text AS amount, currency::text AS currency,
                method, COALESCE(reference, '') AS reference, collected_by,
                (collected_at = $3::timestamptz) AS collected_at_matches
         FROM pos_cod_payments
         WHERE tenant_id = $1 AND idempotency_key = $2",
    )
    .bind(input.tenant_id)
    .bind(&input.idempotency_key)
    .bind(&input.collected_at)
    .fetch_optional(&mut *tx)
    .await?;

    let payment_id = if let Some(row) = existing {
        let existing_amount: String = row.get("amount");
        let amount_matches = sqlx::query_scalar::<_, bool>("SELECT $1::numeric = $2::numeric")
            .bind(&existing_amount)
            .bind(&input.amount)
            .fetch_one(&mut *tx)
            .await?;
        let matches = row.get::<Uuid, _>("delivery_id") == input.delivery_id
            && amount_matches
            && row.get::<String, _>("currency") == input.currency
            && row.get::<String, _>("method") == input.method
            && row.get::<String, _>("reference") == input.reference.clone().unwrap_or_default()
            && row.get::<String, _>("collected_by") == input.collected_by
            && row.get::<bool, _>("collected_at_matches");
        if !matches {
            bail!("Clé d'idempotence déjà utilisée avec des données différentes");
        }
        let payment_id: Uuid = row.get("id");
        let stored_amount: String = row.get("amount");
        let totals = cod_totals(&mut tx, input.tenant_id, input.delivery_id, &due).await?;
        tx.commit().await?;
        return Ok(CodPaymentReceipt {
            payment_id,
            delivery_id: input.delivery_id,
            amount: stored_amount,
            currency: input.currency,
            total_collected: totals.0,
            remaining_due: totals.1,
            payment_status: totals.2,
            replayed: true,
        });
    } else {
        if !matches!(delivery_status.as_str(), "out_for_delivery" | "delivered") {
            bail!(
                "L'encaissement COD est autorisé uniquement pendant la livraison ou après remise"
            );
        }
        let id = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO pos_cod_payments
             (id, tenant_id, delivery_id, idempotency_key, amount, currency, method,
              reference, collected_by, collected_at)
             VALUES ($1,$2,$3,$4,$5::numeric,$6,$7,$8,$9,$10::timestamptz)",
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
         VALUES ($1, 'delivery', $2, 'cod.payment_recorded', $3)",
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

    tx.commit()
        .await
        .context("Validation transaction COD impossible")?;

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
                ($3::numeric - COALESCE(SUM(amount), 0))::text AS remaining,
                ($3::numeric - COALESCE(SUM(amount), 0)) <= 0 AS is_collected,
                COALESCE(SUM(amount), 0) = 0 AS is_unpaid
         FROM pos_cod_payments WHERE tenant_id = $1 AND delivery_id = $2",
    )
    .bind(tenant_id)
    .bind(delivery_id)
    .bind(due)
    .fetch_one(&mut **tx)
    .await?;
    let collected: String = row.get("collected");
    let remaining: String = row.get("remaining");
    let is_collected: bool = row.get("is_collected");
    let is_unpaid: bool = row.get("is_unpaid");
    if remaining.starts_with('-') {
        bail!("Le montant encaissé dépasse le montant COD dû");
    }
    let status = if is_collected {
        "collected"
    } else if is_unpaid {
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
    fn rejects_missing_collector_and_empty_timestamp() {
        let mut value = input();
        value.collected_by = "  ".into();
        assert!(validate_cod_input(&value).is_err());
        value = input();
        value.collected_at = "  ".into();
        assert!(validate_cod_input(&value).is_err());
    }

    #[test]
    fn rejects_amounts_that_would_be_rounded_or_overflow_numeric() {
        for amount in [
            "0",
            "0.00",
            "1.001",
            "1e3",
            "1,50",
            "-1",
            "+1",
            "12345678901234567.00",
        ] {
            let mut value = input();
            value.amount = amount.into();
            assert!(validate_cod_input(&value).is_err(), "accepted {amount}");
        }
    }

    #[test]
    fn accepts_positive_amount_with_at_most_two_decimals() {
        for amount in ["1", "0.01", "1250.5", "9999999999999999.99"] {
            let mut value = input();
            value.amount = amount.into();
            assert!(validate_cod_input(&value).is_ok(), "rejected {amount}");
        }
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

    #[test]
    fn rejects_invalid_currency_shapes_and_payment_metadata() {
        for currency in ["dz", "DZD ", "US", "USDD", "D1D", " DZD"] {
            let mut value = input();
            value.currency = currency.into();
            assert!(
                validate_cod_input(&value).is_err(),
                "accepted currency {currency:?}"
            );
        }

        for method in ["", "CASH", "bank_transfer", "cash "] {
            let mut value = input();
            value.method = method.into();
            assert!(
                validate_cod_input(&value).is_err(),
                "accepted method {method:?}"
            );
        }

        let mut value = input();
        value.reference = Some("r".repeat(201));
        assert!(validate_cod_input(&value).is_err());

        value = input();
        value.collected_by = "c".repeat(201);
        assert!(validate_cod_input(&value).is_err());

        value = input();
        value.collected_at = "x".repeat(65);
        assert!(validate_cod_input(&value).is_err());
    }

    #[test]
    fn rejects_idempotency_keys_outside_supported_bounds() {
        for key in ["", "1234567", &"k".repeat(201)] {
            let mut value = input();
            value.idempotency_key = key.into();
            assert!(
                validate_cod_input(&value).is_err(),
                "accepted key length {}",
                key.len()
            );
        }
    }

    #[test]
    fn accepts_optional_reference_and_exact_field_boundaries() {
        let mut value = input();
        value.reference = Some("r".repeat(200));
        value.collected_by = "c".repeat(200);
        value.idempotency_key = "k".repeat(200);
        assert!(validate_cod_input(&value).is_ok());
    }
}

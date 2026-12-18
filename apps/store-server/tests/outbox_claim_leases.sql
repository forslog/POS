-- Rollback-only PostgreSQL integration test for durable, fenced outbox claims.
BEGIN;

DO $outbox_lease_test$
DECLARE
    v_tenant UUID;
    v_pending UUID;
    v_conflict UUID;
    v_expired UUID;
    v_active UUID;
    v_old_token UUID := gen_random_uuid();
    v_active_token UUID := gen_random_uuid();
    v_claim_token UUID;
    v_claimed INTEGER;
    v_updated INTEGER;
BEGIN
    INSERT INTO pos_tenants (name, currency)
    VALUES ('outbox-lease-regression-' || gen_random_uuid()::text, 'DZD')
    RETURNING id INTO v_tenant;

    INSERT INTO pos_outbox_events (tenant_id, aggregate_type, aggregate_id, event_type, payload, state)
    VALUES (v_tenant, 'test', gen_random_uuid(), 'test.pending', '{}'::jsonb, 'pending')
    RETURNING id INTO v_pending;

    INSERT INTO pos_outbox_events (tenant_id, aggregate_type, aggregate_id, event_type, payload, state)
    VALUES (v_tenant, 'test', gen_random_uuid(), 'test.conflict', '{}'::jsonb, 'conflict')
    RETURNING id INTO v_conflict;

    INSERT INTO pos_outbox_events (
        tenant_id, aggregate_type, aggregate_id, event_type, payload, state,
        claim_token, lease_expires_at
    ) VALUES (
        v_tenant, 'test', gen_random_uuid(), 'test.expired', '{}'::jsonb, 'in_flight',
        v_old_token, now() - interval '1 second'
    ) RETURNING id INTO v_expired;

    INSERT INTO pos_outbox_events (
        tenant_id, aggregate_type, aggregate_id, event_type, payload, state,
        claim_token, lease_expires_at
    ) VALUES (
        v_tenant, 'test', gen_random_uuid(), 'test.active', '{}'::jsonb, 'in_flight',
        v_active_token, now() + interval '2 minutes'
    ) RETURNING id INTO v_active;

    UPDATE pos_outbox_events
    SET state = 'acked', remote_receipt_id = 'expired-before-reclaim',
        acked_at = now(), claim_token = NULL, lease_expires_at = NULL
    WHERE id = v_expired AND state = 'in_flight'
      AND claim_token = v_old_token AND lease_expires_at > now();
    GET DIAGNOSTICS v_updated = ROW_COUNT;
    IF v_updated <> 0 THEN
        RAISE EXCEPTION 'EXPIRED_LEASE_MUST_NOT_ACK_BEFORE_RECLAIM';
    END IF;

    WITH candidate AS (
        SELECT id
        FROM pos_outbox_events
        WHERE tenant_id = v_tenant
          AND attempts < 10
          AND available_at <= now()
          AND (
            state = 'pending'
            OR (state = 'in_flight' AND (lease_expires_at IS NULL OR lease_expires_at <= now()))
          )
        ORDER BY occurred_at ASC
        LIMIT 20
        FOR UPDATE SKIP LOCKED
    )
    UPDATE pos_outbox_events o
    SET state = 'in_flight',
        attempts = o.attempts + 1,
        claim_token = gen_random_uuid(),
        lease_expires_at = now() + interval '120 seconds'
    FROM candidate
    WHERE o.id = candidate.id;

    SELECT count(*) INTO v_claimed
    FROM pos_outbox_events
    WHERE tenant_id = v_tenant
      AND id IN (v_pending, v_expired)
      AND state = 'in_flight'
      AND claim_token IS NOT NULL
      AND lease_expires_at > now();

    IF v_claimed <> 2 THEN
        RAISE EXCEPTION 'PENDING_AND_EXPIRED_CLAIMS_EXPECTED_2_GOT_%', v_claimed;
    END IF;

    IF EXISTS (SELECT 1 FROM pos_outbox_events WHERE id = v_conflict AND state <> 'conflict') THEN
        RAISE EXCEPTION 'CONFLICT_EVENT_MUST_NOT_BE_AUTOMATICALLY_RECLAIMED';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pos_outbox_events
        WHERE id = v_active AND state = 'in_flight' AND claim_token = v_active_token
    ) THEN
        RAISE EXCEPTION 'ACTIVE_LEASE_MUST_NOT_BE_STOLEN';
    END IF;

    SELECT claim_token INTO v_claim_token FROM pos_outbox_events WHERE id = v_expired;

    UPDATE pos_outbox_events
    SET state = 'acked', remote_receipt_id = 'stale-receipt', acked_at = now(),
        claim_token = NULL, lease_expires_at = NULL
    WHERE id = v_expired AND state = 'in_flight' AND claim_token = v_old_token;
    GET DIAGNOSTICS v_updated = ROW_COUNT;
    IF v_updated <> 0 THEN
        RAISE EXCEPTION 'STALE_CLAIM_TOKEN_MUST_NOT_ACKNOWLEDGE';
    END IF;

    UPDATE pos_outbox_events
    SET state = 'acked', remote_receipt_id = 'receipt-1234', acked_at = now(),
        claim_token = NULL, lease_expires_at = NULL
    WHERE id = v_expired AND state = 'in_flight' AND claim_token = v_claim_token;
    GET DIAGNOSTICS v_updated = ROW_COUNT;
    IF v_updated <> 1 THEN
        RAISE EXCEPTION 'CURRENT_CLAIM_TOKEN_MUST_ACKNOWLEDGE';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pos_outbox_events
        WHERE id = v_expired AND state = 'acked'
          AND remote_receipt_id = 'receipt-1234' AND acked_at IS NOT NULL
          AND claim_token IS NULL AND lease_expires_at IS NULL
    ) THEN
        RAISE EXCEPTION 'REMOTE_RECEIPT_MUST_BE_PERSISTED';
    END IF;
END;
$outbox_lease_test$;

ROLLBACK;

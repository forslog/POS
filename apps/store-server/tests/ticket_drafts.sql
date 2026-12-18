-- Exercise the same revision/ownership predicates used by the ticket-draft API.
-- Run after all embedded migrations on an isolated CI database.
DO $$
DECLARE
    v_org UUID := gen_random_uuid();
    v_store UUID := gen_random_uuid();
    v_actor UUID := gen_random_uuid();
    v_other_actor UUID := gen_random_uuid();
    v_draft UUID := gen_random_uuid();
    v_revision BIGINT;
    v_rows BIGINT;
    v_payload JSONB;
BEGIN
    INSERT INTO pos_local_organizations (id, name)
    VALUES (v_org, 'Ticket draft integration test');

    INSERT INTO pos_local_stores (id, organization_id, name)
    VALUES (v_store, v_org, 'Draft test store');

    INSERT INTO pos_local_users (id, username, display_name, password_hash)
    VALUES
      (v_actor, 'draft_owner_' || substr(v_actor::text, 1, 8), 'Draft owner', 'test-hash'),
      (v_other_actor, 'draft_other_' || substr(v_other_actor::text, 1, 8), 'Other cashier', 'test-hash');

    -- Initial save: expected revision zero creates revision one.
    INSERT INTO pos_local_ticket_drafts
      (id, organization_id, store_id, actor_user_id, label, payload, revision)
    VALUES
      (v_draft, v_org, v_store, v_actor, 'Draft ticket', '{"items":[1]}'::jsonb, 1)
    RETURNING revision INTO v_revision;

    IF v_revision IS DISTINCT FROM 1 THEN
      RAISE EXCEPTION 'initial draft revision should be 1, got %', v_revision;
    END IF;

    -- Stale writer must not update a revision-one draft with expected revision zero.
    UPDATE pos_local_ticket_drafts
       SET payload = '{"items":[99]}'::jsonb,
           revision = revision + 1,
           updated_at = now()
     WHERE id = v_draft
       AND organization_id = v_org
       AND store_id = v_store
       AND actor_user_id = v_actor
       AND revision = 0;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows <> 0 THEN
      RAISE EXCEPTION 'stale revision unexpectedly modified a ticket draft';
    END IF;

    -- Correct writer advances revision one to two.
    UPDATE pos_local_ticket_drafts
       SET payload = '{"items":[2]}'::jsonb,
           revision = revision + 1,
           updated_at = now()
     WHERE id = v_draft
       AND organization_id = v_org
       AND store_id = v_store
       AND actor_user_id = v_actor
       AND revision = 1
     RETURNING revision INTO v_revision;
    IF v_revision IS DISTINCT FROM 2 THEN
      RAISE EXCEPTION 'valid draft update should advance revision to 2, got %', v_revision;
    END IF;

    -- A different cashier cannot mutate or delete the owner's draft.
    UPDATE pos_local_ticket_drafts
       SET payload = '{"items":[77]}'::jsonb,
           revision = revision + 1
     WHERE id = v_draft
       AND organization_id = v_org
       AND store_id = v_store
       AND actor_user_id = v_other_actor;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows <> 0 THEN
      RAISE EXCEPTION 'another cashier unexpectedly modified the ticket draft';
    END IF;

    DELETE FROM pos_local_ticket_drafts
     WHERE id = v_draft
       AND organization_id = v_org
       AND store_id = v_store
       AND actor_user_id = v_other_actor;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows <> 0 THEN
      RAISE EXCEPTION 'another cashier unexpectedly deleted the ticket draft';
    END IF;

    SELECT payload INTO v_payload
      FROM pos_local_ticket_drafts
     WHERE id = v_draft
       AND actor_user_id = v_actor;
    IF v_payload <> '{"items":[2]}'::jsonb THEN
      RAISE EXCEPTION 'draft payload changed after rejected cross-cashier writes: %', v_payload;
    END IF;

    DELETE FROM pos_local_ticket_drafts
     WHERE id = v_draft
       AND organization_id = v_org
       AND store_id = v_store
       AND actor_user_id = v_actor;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows <> 1 THEN
      RAISE EXCEPTION 'owner should be able to delete their own draft, deleted % rows', v_rows;
    END IF;

    DELETE FROM pos_local_users WHERE id IN (v_actor, v_other_actor);
    DELETE FROM pos_local_organizations WHERE id = v_org;
END;
$$;

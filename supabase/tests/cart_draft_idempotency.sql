-- Rollback-only regression for POS cart draft create idempotency.
-- Uses one existing active staff membership, open register session and active product.
-- No business data survives this test.
begin;
set local role authenticated;

do $$
declare
  v_org uuid;
  v_uid text;
  v_store uuid;
  v_register uuid;
  v_session uuid;
  v_product uuid;
  v_key text := 'test-cart-draft-' || txid_current()::text;
  v_request jsonb;
  v_update jsonb;
  v_replay jsonb;
  v_collision jsonb;
  v_first jsonb;
  v_second jsonb;
  v_edited jsonb;
  v_collision_seen boolean := false;
begin
  select m.organization_id,m.firebase_uid,s.store_id,s.register_id,s.id,p.id
    into v_org,v_uid,v_store,v_register,v_session,v_product
  from public.organization_members m
  join public.register_sessions s on s.organization_id=m.organization_id and s.status='open'
  join public.products p on p.organization_id=m.organization_id and p.is_active=true and p.deleted_at is null
  where m.is_active=true and m.status='active'
    and m.role in ('owner','admin','manager','cashier')
  order by s.opened_at desc
  limit 1;

  if v_org is null then
    raise exception 'Test requires an active staff member, open register session and active product';
  end if;

  perform set_config('request.jwt.claim.sub',v_uid,true);
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub',v_uid,'role','authenticated')::text,true);

  v_request := jsonb_build_object(
    'organization_id',v_org,'store_id',v_store,'register_id',v_register,
    'register_session_id',v_session,'status','open',
    'customer_name','Idempotency regression','items',
    jsonb_build_array(jsonb_build_object('product_id',v_product,'quantity',1)),
    'discount_minor',0,'payment_method','cash','amount_tendered_minor',0,
    'idempotency_key',v_key
  );

  v_first := public.pos_save_cart_draft(v_request);
  v_second := public.pos_save_cart_draft(v_request);
  if v_first->>'id' is distinct from v_second->>'id' then
    raise exception 'Repeated create produced different draft IDs';
  end if;

  v_update := v_request || jsonb_build_object(
    'draft_id',v_first->>'id','expected_version',1,'status','parked'
  );
  v_edited := public.pos_save_cart_draft(v_update);
  if v_edited->>'status' <> 'parked' or (v_edited->>'version')::integer <> 2 then
    raise exception 'Draft update did not advance state/version';
  end if;

  -- Replaying the original create after the draft was edited must return the same
  -- current draft, not create a duplicate or compare against mutable current fields.
  v_replay := public.pos_save_cart_draft(v_request);
  if v_replay->>'id' is distinct from v_first->>'id'
     or v_replay->>'status' <> 'parked'
     or (v_replay->>'version')::integer <> 2 then
    raise exception 'Create replay did not resolve to the already-edited draft';
  end if;

  v_collision := jsonb_set(v_request,'{items,0,quantity}','2'::jsonb);
  begin
    perform public.pos_save_cart_draft(v_collision);
  exception when unique_violation then
    v_collision_seen := true;
  end;
  if not v_collision_seen then
    raise exception 'Reusing an idempotency key with a different payload was not rejected';
  end if;
end;
$$;

rollback;

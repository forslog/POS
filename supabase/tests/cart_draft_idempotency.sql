-- Rollback-only regression for POS cart draft create idempotency.
-- The fixture is selected before switching to the authenticated role; the RPC
-- itself is executed with authenticated JWT claims. No business data survives.
begin;

create temporary table pos_cart_draft_idempotency_fixture (
  organization_id uuid not null,
  firebase_uid text not null,
  store_id uuid not null,
  register_id uuid not null,
  session_id uuid,
  product_id uuid not null
) on commit drop;

insert into pg_temp.pos_cart_draft_idempotency_fixture (
  organization_id,firebase_uid,store_id,register_id,product_id
)
select m.organization_id,m.firebase_uid,st.id,r.id,p.id
from public.organization_members m
join public.stores st on st.organization_id=m.organization_id and st.status='active'
join public.registers r on r.organization_id=m.organization_id and r.store_id=st.id and r.status='active'
join public.products p on p.organization_id=m.organization_id and p.is_active=true and p.deleted_at is null
where m.is_active=true and m.status='active'
  and m.role in ('owner','admin','manager','cashier')
  and not exists (
    select 1 from public.register_sessions rs
    where rs.organization_id=m.organization_id and rs.register_id=r.id and rs.status='open'
  )
order by m.role,m.created_at
limit 1;

grant select, update on pos_cart_draft_idempotency_fixture to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub',(select firebase_uid from pg_temp.pos_cart_draft_idempotency_fixture),true);
select set_config('request.jwt.claims',
  jsonb_build_object('sub',(select firebase_uid from pg_temp.pos_cart_draft_idempotency_fixture),'role','authenticated')::text,true);
update pg_temp.pos_cart_draft_idempotency_fixture f
set session_id = (public.pos_open_register_session(
  f.organization_id,f.store_id,f.register_id,0
)->>'id')::uuid;
reset role;

do $$
declare
  f record;
  v_key text := 'test-cart-draft-' || txid_current()::text;
  v_request jsonb;
  v_update jsonb;
  v_collision jsonb;
  v_conflict jsonb;
  v_conflict_seen boolean := false;
  v_first jsonb;
  v_second jsonb;
  v_edited jsonb;
  v_replay jsonb;
  v_collision_seen boolean := false;
begin
  select * into f from pg_temp.pos_cart_draft_idempotency_fixture;
  if not found then
    raise exception 'Test requires an active staff member, open register session and active product';
  end if;

  perform set_config('request.jwt.claim.sub',f.firebase_uid,true);
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub',f.firebase_uid,'role','authenticated')::text,true);

  v_request := jsonb_build_object(
    'organization_id',f.organization_id,'store_id',f.store_id,
    'register_id',f.register_id,'register_session_id',f.session_id,
    'status','open','customer_name','Idempotency regression',
    'items',jsonb_build_array(jsonb_build_object('product_id',f.product_id,'quantity',1)),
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
  -- Replaying the same versioned update after its ACK was lost is idempotent.
  v_replay := public.pos_save_cart_draft(v_update);
  if v_replay->>'id' is distinct from v_edited->>'id'
     or (v_replay->>'version')::integer <> 2 then
    raise exception 'Update replay created a second version or draft';
  end if;

  -- A stale write with different content must not overwrite a concurrent update.
  v_conflict := jsonb_set(v_update,'{items,0,quantity}','2'::jsonb);
  begin
    perform public.pos_save_cart_draft(v_conflict);
  exception when serialization_failure then
    v_conflict_seen := true;
  end;
  if not v_conflict_seen then
    raise exception 'Conflicting stale update was not rejected';
  end if;

  -- A replay after an edit returns the same current draft.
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

reset role;
rollback;

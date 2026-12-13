-- Rollback-only regression proving multiple drafts remain independent in one register session.
begin;

create temporary table pos_cart_draft_multi_fixture on commit drop as
select m.organization_id,m.firebase_uid,st.id as store_id,r.id as register_id,p.id as product_id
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
order by m.organization_id,st.created_at,r.created_at,p.created_at
limit 1;

grant select on pos_cart_draft_multi_fixture to authenticated;
set local role authenticated;

do $$
declare
  f record;
  v_key text := 'test-multi-cart-' || txid_current()::text;
  v_a jsonb;
  v_b jsonb;
  v_a_parked jsonb;
  v_b_parked jsonb;
  v_a_resumed jsonb;
  v_list jsonb;
  v_a_list jsonb;
  v_b_list jsonb;
  v_session jsonb;
  v_session_id uuid;
begin
  select * into f from pg_temp.pos_cart_draft_multi_fixture;
  if not found then
    raise notice 'SKIP: no active staff member, open register session and active product fixture exists; no business data was available for this rollback-only scenario.';
    return;
  end if;
  perform set_config('request.jwt.claim.sub',f.firebase_uid,true);
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub',f.firebase_uid,'role','authenticated')::text,true);

  v_session := public.pos_open_register_session(
    f.organization_id,f.store_id,f.register_id,0
  );
  v_session_id := (v_session->>'id')::uuid;
  if v_session_id is null or v_session->>'status'<>'open' then
    raise exception 'Temporary register session was not opened';
  end if;

  v_a := public.pos_save_cart_draft(jsonb_build_object(
    'organization_id',f.organization_id,'store_id',f.store_id,
    'register_id',f.register_id,'register_session_id',v_session_id,
    'status','open','customer_name','Ticket A',
    'items',jsonb_build_array(jsonb_build_object('product_id',f.product_id,'quantity',1)),
    'discount_minor',0,'payment_method','cash','amount_tendered_minor',0,
    'idempotency_key',v_key||'-a'
  ));
  v_b := public.pos_save_cart_draft(jsonb_build_object(
    'organization_id',f.organization_id,'store_id',f.store_id,
    'register_id',f.register_id,'register_session_id',v_session_id,
    'status','open','customer_name','Ticket B',
    'items',jsonb_build_array(jsonb_build_object('product_id',f.product_id,'quantity',2)),
    'discount_minor',0,'payment_method','cash','amount_tendered_minor',0,
    'idempotency_key',v_key||'-b'
  ));
  if v_a->>'id' = v_b->>'id' then raise exception 'Two tickets resolved to the same draft'; end if;

  v_a_parked := public.pos_save_cart_draft(jsonb_build_object(
    'organization_id',f.organization_id,'store_id',f.store_id,
    'register_id',f.register_id,'register_session_id',v_session_id,
    'draft_id',v_a->>'id','expected_version',1,'status','parked',
    'customer_name','Ticket A',
    'items',jsonb_build_array(jsonb_build_object('product_id',f.product_id,'quantity',1)),
    'discount_minor',0,'payment_method','cash','amount_tendered_minor',0
  ));
  v_b_parked := public.pos_save_cart_draft(jsonb_build_object(
    'organization_id',f.organization_id,'store_id',f.store_id,
    'register_id',f.register_id,'register_session_id',v_session_id,
    'draft_id',v_b->>'id','expected_version',1,'status','parked',
    'customer_name','Ticket B',
    'items',jsonb_build_array(jsonb_build_object('product_id',f.product_id,'quantity',2)),
    'discount_minor',0,'payment_method','cash','amount_tendered_minor',0
  ));
  v_a_resumed := public.pos_save_cart_draft(jsonb_build_object(
    'organization_id',f.organization_id,'store_id',f.store_id,
    'register_id',f.register_id,'register_session_id',v_session_id,
    'draft_id',v_a->>'id','expected_version',2,'status','open',
    'customer_name','Ticket A',
    'items',jsonb_build_array(jsonb_build_object('product_id',f.product_id,'quantity',1)),
    'discount_minor',0,'payment_method','cash','amount_tendered_minor',0
  ));

  v_list := public.pos_list_cart_drafts(f.organization_id,f.store_id,f.register_id,v_session_id);
  if jsonb_array_length(v_list)<>2 then raise exception 'Expected exactly two active drafts'; end if;
  select value into v_a_list from jsonb_array_elements(v_list) where value->>'id'=v_a->>'id';
  select value into v_b_list from jsonb_array_elements(v_list) where value->>'id'=v_b->>'id';
  if v_a_list->>'status'<>'open' or (v_a_list->>'version')::integer<>3
     or v_a_list->>'customer_name'<>'Ticket A'
     or (v_a_list->'items'->0->>'quantity')::numeric<>1 then
    raise exception 'Ticket A state was not isolated';
  end if;
  if v_b_list->>'status'<>'parked' or (v_b_list->>'version')::integer<>2
     or v_b_list->>'customer_name'<>'Ticket B'
     or (v_b_list->'items'->0->>'quantity')::numeric<>2 then
    raise exception 'Ticket B state was not isolated';
  end if;
end;
$$;

reset role;
rollback;

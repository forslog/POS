-- Rollback-only regression: one staff member cannot read, edit or cancel another member's cart.
begin;

create temporary table pos_cart_draft_owner_fixture on commit drop as
select
  m1.organization_id,
  m1.id as owner_member_id,
  m1.firebase_uid as owner_uid,
  m2.id as other_member_id,
  m2.firebase_uid as other_uid,
  st.id as store_id,
  r.id as register_id,
  p.id as product_id
from public.organization_members m1
join public.organization_members m2
  on m2.organization_id=m1.organization_id and m2.firebase_uid<>m1.firebase_uid
join public.stores st on st.organization_id=m1.organization_id and st.status='active'
join public.registers r on r.organization_id=m1.organization_id and r.store_id=st.id and r.status='active'
join public.products p on p.organization_id=m1.organization_id and p.is_active=true and p.deleted_at is null
where m1.is_active=true and m1.status='active' and m1.role='admin'
  and m2.is_active=true and m2.status='active' and m2.role='cashier'
  and not exists (
    select 1 from public.register_sessions rs
    where rs.organization_id=m1.organization_id and rs.register_id=r.id and rs.status='open'
  )
order by st.created_at,r.created_at,p.created_at
limit 1;

insert into public.member_store_scopes(organization_id,member_id,store_id)
select f.organization_id,f.other_member_id,f.store_id
from pg_temp.pos_cart_draft_owner_fixture f
where not exists (
  select 1 from public.member_store_scopes s
  where s.organization_id=f.organization_id and s.member_id=f.other_member_id and s.store_id=f.store_id
);

grant select on pos_cart_draft_owner_fixture to authenticated;
set local role authenticated;

do $$
declare
  f record;
  v_session jsonb;
  v_session_id uuid;
  v_draft jsonb;
  v_list jsonb;
begin
  select * into f from pg_temp.pos_cart_draft_owner_fixture;
  if not found then
    raise notice 'SKIP: no active admin/cashier pair and unused register were available.';
    return;
  end if;

  perform set_config('request.jwt.claim.sub',f.owner_uid,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.owner_uid,'role','authenticated')::text,true);
  v_session:=public.pos_open_register_session(f.organization_id,f.store_id,f.register_id,0);
  v_session_id:=(v_session->>'id')::uuid;
  if v_session_id is null or v_session->>'status'<>'open' then
    raise exception 'Temporary register session was not opened';
  end if;

  v_draft:=public.pos_save_cart_draft(jsonb_build_object(
    'organization_id',f.organization_id,'store_id',f.store_id,
    'register_id',f.register_id,'register_session_id',v_session_id,
    'status','open','customer_name','Owner cart isolation test',
    'items',jsonb_build_array(jsonb_build_object('product_id',f.product_id,'quantity',1)),
    'discount_minor',0,'payment_method','cash','amount_tendered_minor',0,
    'idempotency_key','cart-owner-isolation-'||txid_current()::text
  ));

  perform set_config('request.jwt.claim.sub',f.other_uid,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.other_uid,'role','authenticated')::text,true);
  v_list:=public.pos_list_cart_drafts(f.organization_id,f.store_id,f.register_id,v_session_id);
  if jsonb_array_length(v_list)<>0 then
    raise exception 'SECURITY FAILURE: another staff member can list this cart';
  end if;

  begin
    perform public.pos_save_cart_draft(jsonb_build_object(
      'organization_id',f.organization_id,'store_id',f.store_id,
      'register_id',f.register_id,'register_session_id',v_session_id,
      'draft_id',v_draft->>'id','expected_version',1,'status','parked',
      'customer_name','Hijack attempt',
      'items',jsonb_build_array(jsonb_build_object('product_id',f.product_id,'quantity',1)),
      'discount_minor',0,'payment_method','cash','amount_tendered_minor',0
    ));
    raise exception 'SECURITY FAILURE: another staff member updated this cart';
  exception when others then
    if sqlerrm<>'cart_draft_not_editable' then raise; end if;
  end;

  begin
    perform public.pos_transition_cart_draft(f.organization_id,(v_draft->>'id')::uuid,1,'cancelled');
    raise exception 'SECURITY FAILURE: another staff member transitioned this cart';
  exception when others then
    if sqlerrm<>'cart_draft_not_editable' then raise; end if;
  end;

  perform set_config('request.jwt.claim.sub',f.owner_uid,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.owner_uid,'role','authenticated')::text,true);
  v_list:=public.pos_list_cart_drafts(f.organization_id,f.store_id,f.register_id,v_session_id);
  if jsonb_array_length(v_list)<>1 then
    raise exception 'Owner cannot recover their own saved cart after account return';
  end if;
end;
$$;

reset role;
rollback;

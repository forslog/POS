-- Rollback-only regression: unfinished drafts block register closure.
-- Selects a real open session dynamically; all synthetic drafts and the attempted
-- close are rolled back. No production session is permanently modified.
begin;

create temporary table pos_close_guard_fixture on commit drop as
select m.organization_id,m.firebase_uid,s.store_id,s.register_id,s.id as session_id,
       gen_random_uuid() as open_draft_id,gen_random_uuid() as parked_draft_id,
       'test-close-guard-' || txid_current()::text as key_prefix
from public.organization_members m
join public.register_sessions s
  on s.organization_id=m.organization_id and s.status='open'
where m.is_active=true and m.status='active'
  and m.role in ('owner','admin')
order by s.opened_at desc
limit 1;

do $$
begin
  if not exists(select 1 from pg_temp.pos_close_guard_fixture) then
    raise exception 'Test requires an active Owner/Admin and an open register session';
  end if;
end;
$$;

insert into public.pos_cart_drafts(
 id,organization_id,store_id,register_id,register_session_id,created_by,status,
 customer_name,items,discount_minor,payment_method,amount_tendered_minor,idempotency_key
)
select open_draft_id,organization_id,store_id,register_id,session_id,firebase_uid,
 'open','Open rollback draft','[]'::jsonb,0,'cash',0,key_prefix||'-open'
from pg_temp.pos_close_guard_fixture
union all
select parked_draft_id,organization_id,store_id,register_id,session_id,firebase_uid,
 'parked','Parked rollback draft','[]'::jsonb,0,'cash',0,key_prefix||'-parked'
from pg_temp.pos_close_guard_fixture;

grant select on pos_close_guard_fixture to authenticated;
set local role authenticated;

do $$
declare
 f record;
 v_blocked boolean := false;
 v_result jsonb;
begin
 select * into f from pg_temp.pos_close_guard_fixture;
 perform set_config('request.jwt.claim.sub',f.firebase_uid,true);
 perform set_config('request.jwt.claims',
   jsonb_build_object('sub',f.firebase_uid,'role','authenticated')::text,true);

 begin
   perform public.pos_close_register_session(f.organization_id,f.session_id,0);
 exception when sqlstate '55006' then
   v_blocked := true;
 end;
 if not v_blocked then
   raise exception 'register_closed_with_unfinished_draft';
 end if;

 perform public.pos_transition_cart_draft(f.organization_id,f.open_draft_id,1,'cancelled');
 perform public.pos_transition_cart_draft(f.organization_id,f.parked_draft_id,1,'cancelled');
 v_result := public.pos_close_register_session(f.organization_id,f.session_id,0);
 if v_result->>'status' <> 'closed' then
   raise exception 'register_close_after_draft_cancel_failed';
 end if;
end
$$;

reset role;
rollback;

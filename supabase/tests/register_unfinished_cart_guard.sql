begin;
insert into public.pos_cart_drafts(
 id,organization_id,store_id,register_id,register_session_id,created_by,status,
 customer_name,items,discount_minor,payment_method,amount_tendered_minor,idempotency_key
) values
 ('9d3f9b4d-62bd-4f74-8fd1-5db4e15e42e0','dc233370-8176-41cb-9b09-ff23a21bc8b0','f9062cda-a135-47c6-8aa0-758a1236e35a','a01e39b5-90c1-46dc-9469-678599f51f73','167365b5-763e-4589-baf2-c9034763c167','dbc00ec9-bac7-4014-8b51-461d4866fa90','open','Open rollback draft','[]'::jsonb,0,'cash',0,'test-close-guard-9d3f9b4d-62bd-4f74-8fd1-5db4e15e42e0'),
 ('a4c28d37-4b0e-4b2d-9c88-8b7b4b8b0f27','dc233370-8176-41cb-9b09-ff23a21bc8b0','f9062cda-a135-47c6-8aa0-758a1236e35a','a01e39b5-90c1-46dc-9469-678599f51f73','167365b5-763e-4589-baf2-c9034763c167','dbc00ec9-bac7-4014-8b51-461d4866fa90','parked','Parked rollback draft','[]'::jsonb,0,'cash',0,'test-close-guard-a4c28d37-4b0e-4b2d-9c88-8b7b4b8b0f27');
set local role authenticated;
select set_config('request.jwt.claim.sub','dbc00ec9-bac7-4014-8b51-461d4866fa90',true);
select set_config('request.jwt.claims','{"sub":"dbc00ec9-bac7-4014-8b51-461d4866fa90","role":"authenticated"}',true);
do $$
declare
 v_org uuid := 'dc233370-8176-41cb-9b09-ff23a21bc8b0';
 v_session uuid := '167365b5-763e-4589-baf2-c9034763c167';
 v_blocked boolean := false;
 v_result jsonb;
begin
 begin
   perform public.pos_close_register_session(v_org,v_session,0);
 exception when sqlstate '55006' then v_blocked := true;
 end;
 if not v_blocked then raise exception 'register_closed_with_unfinished_draft'; end if;
 perform public.pos_transition_cart_draft(v_org,'9d3f9b4d-62bd-4f74-8fd1-5db4e15e42e0'::uuid,1,'cancelled');
 perform public.pos_transition_cart_draft(v_org,'a4c28d37-4b0e-4b2d-9c88-8b7b4b8b0f27'::uuid,1,'cancelled');
 v_result := public.pos_close_register_session(v_org,v_session,0);
 if v_result->>'status' <> 'closed' then raise exception 'register_close_after_draft_cancel_failed'; end if;
end
$$;
rollback;

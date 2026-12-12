begin;
insert into public.pos_cart_drafts(
 organization_id,store_id,register_id,register_session_id,created_by,status,
 customer_name,items,discount_minor,payment_method,amount_tendered_minor,idempotency_key
) values (
 'dc233370-8176-41cb-9b09-ff23a21bc8b0',
 'f9062cda-a135-47c6-8aa0-758a1236e35a',
 'a01e39b5-90c1-46dc-9469-678599f51f73',
 '167365b5-763e-4589-baf2-c9034763c167',
 'dbc00ec9-bac7-4014-8b51-461d4866fa90',
 'open','Rollback draft test','[]'::jsonb,0,'cash',0,'test-close-guard-'||gen_random_uuid()::text
);
set local role authenticated;
select set_config('request.jwt.claim.sub','dbc00ec9-bac7-4014-8b51-461d4866fa90',true);
select set_config('request.jwt.claims','{"sub":"dbc00ec9-bac7-4014-8b51-461d4866fa90","role":"authenticated"}',true);
do $$
declare
 v_org uuid := 'dc233370-8176-41cb-9b09-ff23a21bc8b0';
 v_session uuid := '167365b5-763e-4589-baf2-c9034763c167';
 v_draft public.pos_cart_drafts%rowtype;
 v_blocked boolean := false;
 v_result jsonb;
begin
 select * into v_draft from public.pos_cart_drafts
 where organization_id=v_org and register_session_id=v_session
   and idempotency_key like 'test-close-guard-%' order by created_at desc limit 1;
 if not found then raise exception 'test_draft_not_created'; end if;
 begin
   perform public.pos_close_register_session(v_org,v_session,0);
 exception when sqlstate '55006' then v_blocked := true;
 end;
 if not v_blocked then raise exception 'register_closed_with_open_draft'; end if;
 perform public.pos_transition_cart_draft(v_org,v_draft.id,v_draft.version,'cancelled');
 v_result := public.pos_close_register_session(v_org,v_session,0);
 if v_result->>'status' <> 'closed' then raise exception 'register_close_after_draft_cancel_failed'; end if;
end
$$;
rollback;

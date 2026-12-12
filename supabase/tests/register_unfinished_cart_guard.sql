begin;
do $$
declare
  v_org uuid := '04192872-d252-433c-853a-de0d25aec26d';
  v_store uuid := '18e5f099-b2fd-430a-9fc3-8f9539127a2c';
  v_register uuid := '2c2a5e33-f361-458b-bcc1-275e805c2ecb';
  v_uid text := '2f8ceadf-6dd8-46d5-b430-bf7d629f41da';
  v_session uuid;
  v_draft jsonb;
  v_blocked boolean := false;
  v_closed jsonb;
begin
  perform set_config('request.jwt.claim.sub',v_uid,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_uid,'role','authenticated')::text,true);
  v_session := (public.pos_open_register_session(v_org,v_store,v_register,0)->>'id')::uuid;
  v_draft := public.pos_save_cart_draft(jsonb_build_object(
    'organization_id',v_org,'store_id',v_store,'register_id',v_register,
    'register_session_id',v_session,'status','open','customer_name','Rollback draft test',
    'items','[]'::jsonb,'discount_minor',0,'payment_method','cash','amount_tendered_minor',0
  ));
  begin
    perform public.pos_close_register_session(v_org,v_session,0);
  exception when sqlstate '55006' then
    v_blocked := true;
  end;
  if not v_blocked then raise exception 'register_closed_with_open_draft'; end if;

  perform public.pos_transition_cart_draft(v_org,(v_draft->>'id')::uuid,(v_draft->>'version')::integer,'cancelled');
  v_closed := public.pos_close_register_session(v_org,v_session,0);
  if v_closed->>'status' <> 'closed' then raise exception 'register_close_after_draft_cancel_failed'; end if;
end
$$;
rollback;

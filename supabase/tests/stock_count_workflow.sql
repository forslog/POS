-- Rollback-only integration test for atomic stock counts.
-- Requires an active warehouse, at least one tracked product and a confirmed auth user
-- who is not already a member of the selected organization.
begin;

do $$
declare
  v_org uuid;
  v_warehouse uuid;
  v_actor record;
  v_start jsonb;
  v_finalize jsonb;
  v_cancel jsonb;
  v_count_id uuid;
  v_second_count_id uuid;
  v_first_product uuid;
  v_line record;
  v_index integer := 0;
  v_blocked boolean := false;
  v_counted numeric;
  v_idempotency_key text;
  v_replayed jsonb;
begin
  select w.organization_id,w.id into v_org,v_warehouse
  from public.warehouses w
  join public.products p on p.organization_id=w.organization_id
  where w.status='active' and p.track_stock and p.is_active and p.deleted_at is null
  order by w.created_at,p.created_at
  limit 1;
  if v_org is null then
    raise notice 'SKIP stock count test: active warehouse/tracked product fixture missing';
    return;
  end if;

  select u.id,u.email into v_actor
  from auth.users u
  where u.email_confirmed_at is not null and u.email is not null
    and not exists (
      select 1 from public.organization_members m
      where m.organization_id=v_org and m.firebase_uid=u.id::text
    )
  order by u.created_at
  limit 1;
  if v_actor.id is null then
    raise notice 'SKIP stock count test: no confirmed non-member auth user fixture';
    return;
  end if;

  perform set_config('request.jwt.claims',
    json_build_object('sub',v_actor.id::text,'email',v_actor.email,'role','authenticated')::text,true);

  insert into public.organization_members(
    organization_id,firebase_uid,email,display_name,role,status,is_active,max_discount_bps,max_refund_minor
  ) values(v_org,v_actor.id::text,v_actor.email,'Stock count test member','admin','active',true,10000,0);

  v_idempotency_key := 'stock-count-test-'||substr(gen_random_uuid()::text,1,16);
  v_start := public.pos_start_stock_count(jsonb_build_object(
    'organization_id',v_org,'warehouse_id',v_warehouse,
    'idempotency_key',v_idempotency_key,
    'notes','Rollback-only inventory count integration test'
  ));
  v_count_id := (v_start->>'stock_count_id')::uuid;
  if v_start->>'status'<>'in_progress' or (v_start->>'line_count')::int<1 then
    raise exception 'stock_count_start_failed';
  end if;

  v_replayed := public.pos_start_stock_count(jsonb_build_object(
    'organization_id',v_org,'warehouse_id',v_warehouse,
    'idempotency_key',v_idempotency_key,
    'notes','Rollback-only inventory count integration test'
  ));
  if (v_replayed->>'stock_count_id')::uuid<>v_count_id or not coalesce((v_replayed->>'replayed')::boolean,false) then
    raise exception 'stock_count_start_not_idempotent';
  end if;

  v_blocked := false;
  begin
    perform public.pos_start_stock_count(jsonb_build_object(
      'organization_id',v_org,'warehouse_id',v_warehouse,
      'idempotency_key','stock-count-parallel-'||substr(gen_random_uuid()::text,1,16)
    ));
  exception when sqlstate '55006' then v_blocked := true;
  end;
  if not v_blocked then raise exception 'second_active_stock_count_not_blocked'; end if;

  v_blocked := false;
  begin
    perform public.pos_finalize_stock_count(jsonb_build_object(
      'organization_id',v_org,'stock_count_id',v_count_id
    ));
  exception when sqlstate '23514' then v_blocked := true;
  end;
  if not v_blocked then raise exception 'uncounted_stock_count_finalized'; end if;

  select product_id into v_first_product
  from public.stock_count_lines
  where organization_id=v_org and stock_count_id=v_count_id
  order by product_id,variant_id nulls first limit 1;

  v_blocked := false;
  begin
    insert into public.stock_movements(
      organization_id,warehouse_id,product_id,movement_type,quantity_delta,
      currency,source_type,source_id,idempotency_key,actor_uid,occurred_at
    ) values(
      v_org,v_warehouse,v_first_product,'adjustment',1,'DZD','manual_test',v_first_product,
      'stock-count-blocked-'||substr(gen_random_uuid()::text,1,16),v_actor.id::text,now()
    );
  exception when sqlstate '55006' then v_blocked := true;
  end;
  if not v_blocked then raise exception 'movement_not_blocked_during_count'; end if;

  for v_line in
    select id,expected_quantity from public.stock_count_lines
    where organization_id=v_org and stock_count_id=v_count_id
    order by product_id,variant_id nulls first
  loop
    v_index := v_index+1;
    v_counted := v_line.expected_quantity + case when v_index=1 then 1 else 0 end;
    perform public.pos_record_stock_count_line(jsonb_build_object(
      'organization_id',v_org,'stock_count_id',v_count_id,'line_id',v_line.id,
      'counted_quantity',v_counted,'count_note','rollback test'
    ));
  end loop;

  v_finalize := public.pos_finalize_stock_count(jsonb_build_object(
    'organization_id',v_org,'stock_count_id',v_count_id
  ));
  if v_finalize->>'status'<>'completed' or (v_finalize->>'movement_count')::int<>1 then
    raise exception 'stock_count_finalize_failed';
  end if;
  if not coalesce((public.pos_finalize_stock_count(jsonb_build_object(
    'organization_id',v_org,'stock_count_id',v_count_id
  ))->>'replayed')::boolean,false) then
    raise exception 'stock_count_finalize_not_idempotent';
  end if;

  v_blocked := false;
  begin
    perform public.pos_record_stock_count_line(jsonb_build_object(
      'organization_id',v_org,'stock_count_id',v_count_id,
      'line_id',(select id from public.stock_count_lines where organization_id=v_org and stock_count_id=v_count_id limit 1),
      'counted_quantity',0
    ));
  exception when sqlstate '55000' then v_blocked := true;
  end;
  if not v_blocked then raise exception 'completed_stock_count_line_mutated'; end if;

  if exists(
    select 1 from public.stock_count_lines l
    where l.organization_id=v_org and l.stock_count_id=v_count_id
      and l.counted_quantity is distinct from coalesce((
        select sum(m.quantity_delta) from public.stock_movements m
        where m.organization_id=v_org and m.warehouse_id=v_warehouse
          and m.product_id=l.product_id and m.variant_id is not distinct from l.variant_id
      ),0)
  ) then raise exception 'ledger_counted_quantity_mismatch'; end if;

  if exists(
    select 1 from public.stock_count_lines l
    left join public.stock_balances b
      on b.organization_id=l.organization_id and b.warehouse_id=v_warehouse
     and b.product_id=l.product_id and b.variant_id is not distinct from l.variant_id
    where l.organization_id=v_org and l.stock_count_id=v_count_id
      and (b.id is null or b.quantity_on_hand is distinct from l.counted_quantity)
  ) then raise exception 'balance_projection_counted_quantity_mismatch'; end if;

  v_start := public.pos_start_stock_count(jsonb_build_object(
    'organization_id',v_org,'warehouse_id',v_warehouse,
    'idempotency_key','stock-count-cancel-'||substr(gen_random_uuid()::text,1,16)
  ));
  v_second_count_id := (v_start->>'stock_count_id')::uuid;
  v_cancel := public.pos_cancel_stock_count(jsonb_build_object(
    'organization_id',v_org,'stock_count_id',v_second_count_id,'reason','rollback test'
  ));
  if v_cancel->>'status'<>'cancelled' then raise exception 'stock_count_cancel_failed'; end if;
  v_cancel := public.pos_cancel_stock_count(jsonb_build_object(
    'organization_id',v_org,'stock_count_id',v_second_count_id,'reason','rollback test'
  ));
  if not coalesce((v_cancel->>'replayed')::boolean,false) then raise exception 'stock_count_cancel_not_idempotent'; end if;
end
$$;

rollback;

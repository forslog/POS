-- Add explicit, queryable Populate lineage to every generated operational row.
-- The Populate RPC sets a transaction-local context; BEFORE INSERT triggers stamp rows.
-- Cleanup preserves immutable ledgers and purchasing history with the same batch marker.

do $$
declare
  t text;
  tables text[] := array[
    'categories','brands','products','customers','suppliers',
    'purchase_orders','purchase_order_lines','goods_receipts',
    'web_orders','web_order_lines','stock_balances','stock_movements',
    'stock_reservations','stock_transfers','web_order_tracking_events',
    'order_status_history','audit_logs','mutation_receipts'
  ];
begin
  foreach t in array tables loop
    if to_regclass('public.'||t) is not null then
      execute format('alter table public.%I add column if not exists is_demo boolean not null default false',t);
      execute format('alter table public.%I add column if not exists demo_population_batch_id uuid',t);
      execute format('create index if not exists %I on public.%I (organization_id, demo_population_batch_id) where is_demo = true and demo_population_batch_id is not null',
        'idx_'||t||'_demo_batch',t);
    end if;
  end loop;
end $$;

create or replace function private.stamp_populate_demo_row()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_batch uuid;
  v_org uuid;
begin
  -- Only SECURITY DEFINER Populate/Cleanup RPCs run as postgres.
  if current_user <> 'postgres' then
    return new;
  end if;
  v_batch := nullif(current_setting('app.populate_batch_id', true),'')::uuid;
  v_org := nullif(current_setting('app.populate_org_id', true),'')::uuid;
  if v_batch is not null and v_org is not null
     and new.organization_id = v_org then
    new.is_demo := true;
    new.demo_population_batch_id := v_batch;
  end if;
  return new;
end;
$$;

do $$
declare
  t text;
  tables text[] := array[
    'categories','brands','products','customers','suppliers',
    'purchase_orders','purchase_order_lines','goods_receipts',
    'web_orders','web_order_lines','stock_balances','stock_movements',
    'stock_reservations','stock_transfers','web_order_tracking_events',
    'order_status_history','audit_logs','mutation_receipts'
  ];
begin
  foreach t in array tables loop
    if to_regclass('public.'||t) is not null then
      execute format('drop trigger if exists trg_stamp_populate_demo on public.%I',t);
      execute format('create trigger trg_stamp_populate_demo before insert on public.%I for each row execute function private.stamp_populate_demo_row()',t);
    end if;
  end loop;
end $$;

-- Backfill lineage for batches already generated before this migration.
update public.products p
set demo_population_batch_id = nullif(p.metadata->>'demo_population_batch_id','')::uuid
where p.is_demo = true and p.demo_population_batch_id is null
  and p.metadata->>'demo_population_batch_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

update public.categories c set is_demo=true, demo_population_batch_id=b.id
from public.demo_population_batches b where c.id=any(b.category_ids);
update public.brands x set is_demo=true, demo_population_batch_id=b.id
from public.demo_population_batches b where x.id=any(b.brand_ids);
update public.customers c set is_demo=true, demo_population_batch_id=b.id
from public.demo_population_batches b where c.id=any(b.customer_ids);
update public.suppliers s set is_demo=true, demo_population_batch_id=b.id
from public.demo_population_batches b where s.id=any(b.supplier_ids);
update public.purchase_orders p set is_demo=true, demo_population_batch_id=b.id
from public.demo_population_batches b where p.id=any(b.purchase_order_ids);
update public.goods_receipts g set is_demo=true, demo_population_batch_id=b.id
from public.demo_population_batches b where g.id=any(b.goods_receipt_ids);
update public.web_orders o set is_demo=true, demo_population_batch_id=b.id
from public.demo_population_batches b where o.id=any(b.order_ids);
update public.web_order_lines l set is_demo=true, demo_population_batch_id=b.id
from public.demo_population_batches b where l.order_id=any(b.order_ids);
update public.purchase_order_lines l set is_demo=true, demo_population_batch_id=b.id
from public.demo_population_batches b where l.purchase_order_id=any(b.purchase_order_ids);
update public.stock_balances s set is_demo=true, demo_population_batch_id=b.id
from public.demo_population_batches b where s.id=any(b.stock_balance_ids);
update public.stock_movements m set is_demo=true, demo_population_batch_id=b.id
from public.demo_population_batches b where m.id=any(b.stock_movement_ids);
update public.stock_movements m set is_demo=true, demo_population_batch_id=b.id
from public.demo_population_batches b where m.source_type='demo_populate' and m.source_id=b.id;
update public.stock_movements m set is_demo=true, demo_population_batch_id=b.id
from public.demo_population_batches b
where m.source_type='demo_purchase_receipt' and m.source_id=any(b.goods_receipt_ids);
update public.web_order_tracking_events e set is_demo=true, demo_population_batch_id=b.id
from public.demo_population_batches b where e.order_id=any(b.order_ids);
update public.order_status_history h set is_demo=true, demo_population_batch_id=b.id
from public.demo_population_batches b where h.order_id=any(b.order_ids);
update public.audit_logs a set is_demo=true, demo_population_batch_id=b.id
from public.demo_population_batches b where a.entity_type='demo_population_batch' and a.entity_id=b.id;
update public.mutation_receipts m set is_demo=true, demo_population_batch_id=b.id
from public.demo_population_batches b where m.entity_type='demo_population_batch' and m.entity_id=b.id;

-- Set the context inside the privileged generator, so triggers mark both direct inserts
-- and rows created by downstream database triggers (order events/reservations).
do $$
declare
  d text;
  u text;
  old_anchor text;
  new_anchor text;
begin
  d := pg_get_functiondef('private.pos_populate_demo_data_internal(jsonb)'::regprocedure);
  old_anchor := '  v_batch := gen_random_uuid();';
  new_anchor := old_anchor || E'\n  perform set_config(''app.populate_batch_id'',v_batch::text,true);\n  perform set_config(''app.populate_org_id'',v_org::text,true);';
  if position(new_anchor in d)=0 then
    if position(old_anchor in d)=0 then raise exception 'populate_batch_context_anchor_missing'; end if;
    d := replace(d,old_anchor,new_anchor);
  end if;
  old_anchor := '  return v_result || jsonb_build_object(''replayed'',false);';
  new_anchor := E'  perform set_config(''app.populate_batch_id'','''',true);\n  perform set_config(''app.populate_org_id'','''',true);\n' || old_anchor;
  if position(new_anchor in d)=0 then
    if position(old_anchor in d)=0 then raise exception 'populate_context_reset_anchor_missing'; end if;
    d := replace(d,old_anchor,new_anchor);
  end if;
  execute d;

  d := pg_get_functiondef('private.pos_cleanup_demo_population_internal(jsonb)'::regprocedure);
  old_anchor := '  if v_row.status=''cleaned'' then';
  new_anchor := E'  perform set_config(''app.populate_batch_id'',v_batch::text,true);\n  perform set_config(''app.populate_org_id'',v_org::text,true);\n' || old_anchor;
  if position(new_anchor in d)=0 then
    if position(old_anchor in d)=0 then raise exception 'cleanup_batch_context_anchor_missing'; end if;
    d := replace(d,old_anchor,new_anchor);
  end if;
  old_anchor := '  return v_result||jsonb_build_object(''replayed'',false);';
  new_anchor := E'  perform set_config(''app.populate_batch_id'','''',true);\n  perform set_config(''app.populate_org_id'','''',true);\n' || old_anchor;
  if position(new_anchor in d)=0 then
    if position(old_anchor in d)=0 then raise exception 'cleanup_context_reset_anchor_missing'; end if;
    d := replace(d,old_anchor,new_anchor);
  end if;
  execute d;
end $$;

revoke all on function private.stamp_populate_demo_row() from public, anon, authenticated;

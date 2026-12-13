-- Preserve demo lineage for append-only ledgers without rewriting immutable rows.
create table if not exists private.demo_population_ledger_refs (
  organization_id uuid not null,
  batch_id uuid not null references public.demo_population_batches(id) on delete restrict deferrable initially deferred,
  source_table text not null check (source_table in ('stock_movements','audit_logs')),
  source_record_id uuid not null,
  source_type text,
  source_id uuid,
  created_at timestamptz not null default now(),
  primary key (source_table, source_record_id)
);
alter table private.demo_population_ledger_refs enable row level security;
revoke all on private.demo_population_ledger_refs from public, anon, authenticated;

create or replace function private.register_demo_ledger_lineage()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch uuid;
  v_org uuid;
begin
  v_batch := nullif(current_setting('app.populate_batch_id', true),'')::uuid;
  v_org := nullif(current_setting('app.populate_org_id', true),'')::uuid;
  if v_batch is not null and v_org is not null and new.organization_id=v_org then
    insert into private.demo_population_ledger_refs(
      organization_id,batch_id,source_table,source_record_id,source_type,source_id
    ) values (
      new.organization_id,v_batch,tg_table_name,new.id,
      case when tg_table_name='stock_movements' then new.source_type else new.action end,
      case when tg_table_name='stock_movements' then new.source_id else new.entity_id end
    ) on conflict (source_table,source_record_id) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_register_demo_stock_ledger on public.stock_movements;
create trigger trg_register_demo_stock_ledger after insert on public.stock_movements
for each row execute function private.register_demo_ledger_lineage();

drop trigger if exists trg_register_demo_audit_ledger on public.audit_logs;
create trigger trg_register_demo_audit_ledger after insert on public.audit_logs
for each row execute function private.register_demo_ledger_lineage();

-- Backfill references for old Populate ledger rows. The ledger itself remains untouched.
insert into private.demo_population_ledger_refs(
  organization_id,batch_id,source_table,source_record_id,source_type,source_id
)
select m.organization_id,b.id,'stock_movements',m.id,m.source_type,m.source_id
from public.stock_movements m
join public.demo_population_batches b on
  m.id=any(b.stock_movement_ids)
  or (m.source_type='demo_populate' and m.source_id=b.id)
  or (m.source_type='demo_purchase_receipt' and m.source_id=any(b.goods_receipt_ids))
  or (m.source_type='demo_populate_cleanup' and m.source_id=b.id)
on conflict (source_table,source_record_id) do nothing;

insert into private.demo_population_ledger_refs(
  organization_id,batch_id,source_table,source_record_id,source_type,source_id
)
select a.organization_id,b.id,'audit_logs',a.id,a.action,a.entity_id
from public.audit_logs a
join public.demo_population_batches b
  on a.entity_type='demo_population_batch' and a.entity_id=b.id
on conflict (source_table,source_record_id) do nothing;

revoke all on function private.register_demo_ledger_lineage() from public, anon, authenticated;

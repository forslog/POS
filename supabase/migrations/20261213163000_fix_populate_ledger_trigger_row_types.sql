-- Branch on trigger row type before accessing table-specific fields.
create or replace function private.register_demo_ledger_lineage()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch uuid;
  v_org uuid;
  v_source_type text;
  v_source_id uuid;
begin
  v_batch := nullif(current_setting('app.populate_batch_id', true),'')::uuid;
  v_org := nullif(current_setting('app.populate_org_id', true),'')::uuid;
  if v_batch is null or v_org is null or new.organization_id is distinct from v_org then
    return new;
  end if;

  if tg_table_name='stock_movements' then
    v_source_type := new.source_type;
    v_source_id := new.source_id;
  elsif tg_table_name='audit_logs' then
    v_source_type := new.action;
    v_source_id := new.entity_id;
  else
    raise exception 'unsupported_demo_ledger_table: %',tg_table_name;
  end if;

  insert into private.demo_population_ledger_refs(
    organization_id,batch_id,source_table,source_record_id,source_type,source_id
  ) values (
    new.organization_id,v_batch,tg_table_name,new.id,v_source_type,v_source_id
  ) on conflict (source_table,source_record_id) do nothing;
  return new;
end;
$$;

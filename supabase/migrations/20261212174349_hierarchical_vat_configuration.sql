-- Hierarchical VAT configuration. Existing product rates are preserved as explicit overrides.
alter table public.organizations
  add column if not exists default_tax_bps integer not null default 1900;
alter table public.categories
  add column if not exists tax_bps integer null;
alter table public.products
  add column if not exists tax_bps_override integer null;

alter table public.organizations
  drop constraint if exists organizations_default_tax_bps_check;
alter table public.organizations
  add constraint organizations_default_tax_bps_check
  check (default_tax_bps between 0 and 10000);
alter table public.categories
  drop constraint if exists categories_tax_bps_check;
alter table public.categories
  add constraint categories_tax_bps_check
  check (tax_bps is null or tax_bps between 0 and 10000);
alter table public.products
  drop constraint if exists products_tax_bps_override_check;
alter table public.products
  add constraint products_tax_bps_override_check
  check (tax_bps_override is null or tax_bps_override between 0 and 10000);

-- Preserve every existing product's current effective rate. NULL means inherit.
update public.products
set tax_bps_override = tax_bps
where tax_bps_override is null;

-- Link legacy free-text category labels only when exactly one category matches in the organization.
with matches as (
  select p.id as product_id, min(c.id::text)::uuid as category_id
  from public.products p
  join public.categories c
    on c.organization_id = p.organization_id
   and c.deleted_at is null
   and lower(trim(c.name)) = lower(trim(p.category))
  where p.category_id is null and nullif(trim(p.category), '') is not null
  group by p.id
  having count(*) = 1
)
update public.products p
set category_id = matches.category_id
from matches
where p.id = matches.product_id;

create or replace function private.sync_product_effective_tax()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_category_tax integer;
  v_global_tax integer;
begin
  if tg_op = 'UPDATE'
     and coalesce(current_setting('app.tax_propagation', true), 'off') <> 'on'
     and new.tax_bps is distinct from old.tax_bps
     and new.tax_bps_override is not distinct from old.tax_bps_override then
    -- Backward compatibility: legacy product edits that write tax_bps are explicit article overrides.
    new.tax_bps_override := new.tax_bps;
  end if;

  if tg_op = 'UPDATE' and new.category is distinct from old.category
     and new.category_id is not distinct from old.category_id then
    new.category_id := null;
  end if;

  if new.category_id is null and nullif(trim(coalesce(new.category, '')), '') is not null then
    select c.id into new.category_id
    from public.categories c
    where c.organization_id = new.organization_id
      and c.deleted_at is null
      and lower(trim(c.name)) = lower(trim(new.category))
    order by c.created_at
    limit 1
    offset 0;
    if (select count(*) from public.categories c
        where c.organization_id = new.organization_id
          and c.deleted_at is null
          and lower(trim(c.name)) = lower(trim(new.category))) <> 1 then
      new.category_id := null;
    end if;
  end if;

  select c.tax_bps into v_category_tax
  from public.categories c
  where c.organization_id = new.organization_id
    and c.id = new.category_id
    and c.deleted_at is null;

  select o.default_tax_bps into v_global_tax
  from public.organizations o
  where o.id = new.organization_id;

  new.tax_bps := coalesce(new.tax_bps_override, v_category_tax, v_global_tax, 1900);
  return new;
end;
$$;

drop trigger if exists products_sync_effective_tax on public.products;
create trigger products_sync_effective_tax
before insert or update of organization_id, category, category_id, tax_bps, tax_bps_override
on public.products
for each row execute function private.sync_product_effective_tax();

create or replace function private.recompute_org_product_tax(p_org uuid)
returns void
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
begin
  perform set_config('app.tax_propagation', 'on', true);
  update public.products p
  set tax_bps = coalesce(
    p.tax_bps_override,
    (select c.tax_bps from public.categories c
     where c.organization_id = p.organization_id and c.id = p.category_id and c.deleted_at is null),
    (select o.default_tax_bps from public.organizations o where o.id = p.organization_id),
    1900
  )
  where p.organization_id = p_org and p.tax_bps_override is null;
  perform set_config('app.tax_propagation', 'off', true);
end;
$$;

create or replace function private.on_org_default_tax_changed()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
begin
  if new.default_tax_bps is distinct from old.default_tax_bps then
    perform private.recompute_org_product_tax(new.id);
  end if;
  return new;
end;
$$;

drop trigger if exists organizations_recompute_product_tax on public.organizations;
create trigger organizations_recompute_product_tax
after update of default_tax_bps on public.organizations
for each row execute function private.on_org_default_tax_changed();

create or replace function private.on_category_tax_changed()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
begin
  if new.tax_bps is distinct from old.tax_bps then
    perform private.recompute_org_product_tax(new.organization_id);
  end if;
  return new;
end;
$$;

drop trigger if exists categories_recompute_product_tax on public.categories;
create trigger categories_recompute_product_tax
after update of tax_bps on public.categories
for each row execute function private.on_category_tax_changed();

create or replace function public.pos_set_tax_configuration(p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_uid text := auth.uid()::text;
  v_org uuid := nullif(p_request->>'organization_id', '')::uuid;
  v_scope text := coalesce(p_request->>'scope', '');
  v_target uuid := nullif(p_request->>'target_id', '')::uuid;
  v_rate integer;
  v_member public.organization_members%rowtype;
  v_label text;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode = '28000'; end if;
  if v_org is null or v_scope not in ('global','category','product') then
    raise exception 'invalid_tax_configuration' using errcode = '22023';
  end if;
  if not (p_request ? 'tax_bps') or jsonb_typeof(p_request->'tax_bps') not in ('number','null') then
    raise exception 'invalid_tax_rate' using errcode = '22023';
  end if;
  if p_request->'tax_bps' = 'null'::jsonb then
    v_rate := null;
  else
    v_rate := (p_request->>'tax_bps')::integer;
    if v_rate < 0 or v_rate > 10000 then
      raise exception 'tax_rate_out_of_range' using errcode = '22023';
    end if;
  end if;
  if v_scope = 'global' and v_rate is null then
    raise exception 'global_tax_rate_required' using errcode = '22023';
  end if;
  if v_scope <> 'global' and v_target is null then
    raise exception 'tax_target_required' using errcode = '22023';
  end if;

  select * into v_member
  from public.organization_members m
  where m.organization_id = v_org and m.firebase_uid = v_uid
    and m.is_active and m.status = 'active'
  for share;
  if not found or v_member.role not in ('owner','admin') then
    raise exception 'tax_configuration_permission_denied' using errcode = '42501';
  end if;

  if v_scope = 'global' then
    update public.organizations
    set default_tax_bps = v_rate, updated_at = now()
    where id = v_org;
    if not found then raise exception 'organization_not_found' using errcode = 'P0002'; end if;
    v_label := 'global';
  elsif v_scope = 'category' then
    update public.categories
    set tax_bps = v_rate, updated_at = now()
    where organization_id = v_org and id = v_target and deleted_at is null;
    if not found then raise exception 'category_not_found' using errcode = 'P0002'; end if;
    v_label := 'category';
  else
    update public.products
    set tax_bps_override = v_rate, version = version + 1, updated_at = now()
    where organization_id = v_org and id = v_target and deleted_at is null;
    if not found then raise exception 'product_not_found' using errcode = 'P0002'; end if;
    v_label := 'product';
  end if;

  insert into public.audit_logs (
    organization_id, actor_uid, action, entity_type, entity_id, after_data
  ) values (
    v_org, v_uid, 'tax.configuration.updated', v_label,
    coalesce(v_target, v_org),
    jsonb_build_object('scope',v_scope,'tax_bps',v_rate)
  );

  return jsonb_build_object(
    'organization_id',v_org,'scope',v_scope,'target_id',v_target,
    'tax_bps',v_rate,'updated_at',now()
  );
end;
$$;

revoke all on function public.pos_set_tax_configuration(jsonb) from public, anon;
grant execute on function public.pos_set_tax_configuration(jsonb) to authenticated;

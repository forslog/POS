-- Critical security boundary hardening: keepalive, SECURITY DEFINER search paths,
-- and authenticated organization discovery.

create or replace function public.keepalive_cap()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.keepalive_pings
  where id in (
    select id from public.keepalive_pings order by id desc offset 200
  );
  return null;
end;
$$;

revoke all on function public.keepalive_cap() from public, anon, authenticated;

drop policy if exists keepalive_anon_all on public.keepalive_pings;
drop policy if exists keepalive_anon_insert on public.keepalive_pings;
create policy keepalive_anon_insert
on public.keepalive_pings
for insert to anon, authenticated
with check (
  id > 0
  and label ~ '^ping [0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([+-][0-9]{2}:[0-9]{2}|Z)$'
  and note ~ '^mis à jour [0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([+-][0-9]{2}:[0-9]{2}|Z)$'
  and updated_at is not null
  and updated_at >= now() - interval '10 minutes'
  and updated_at <= now() + interval '2 minutes'
);

revoke all on table public.keepalive_pings from public, anon, authenticated;
grant insert on table public.keepalive_pings to anon, authenticated;

alter function public.pos_adjust_stock(jsonb) set search_path = '';
alter function public.pos_create_product(jsonb) set search_path = '';
alter function public.pos_finalize_sale_v1_internal(jsonb) set search_path = '';
alter function public.pos_finalize_sale(jsonb) set search_path = '';
alter function public.pos_list_cart_drafts(uuid,uuid,uuid,uuid) set search_path = '';
alter function public.pos_open_register_session(uuid,uuid,uuid,bigint) set search_path = '';
alter function public.pos_save_cart_draft(jsonb) set search_path = '';
alter function public.pos_set_tax_configuration(jsonb) set search_path = '';
alter function public.pos_update_product(jsonb) set search_path = '';
alter function public.seed_demo_catalog(text,uuid) set search_path = '';

create or replace function public.pos_list_joinable_organizations()
returns table(id uuid, name text, slug text)
language sql
stable
security definer
set search_path = ''
as $$
  select o.id,o.name,o.slug
  from public.organizations o
  where auth.uid() is not null and o.status='active' and o.deleted_at is null
  order by o.name;
$$;

revoke all on function public.pos_list_joinable_organizations() from public, anon, authenticated;
grant execute on function public.pos_list_joinable_organizations() to authenticated;

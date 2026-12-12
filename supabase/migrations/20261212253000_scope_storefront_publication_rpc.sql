drop function if exists public.pos_set_public_storefront_enabled(boolean);

create or replace function public.pos_set_public_storefront_enabled(
  p_organization_id uuid,
  p_enabled boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid text := auth.uid()::text;
  v_slug text;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode = '28000'; end if;
  if p_organization_id is null or p_enabled is null then
    raise exception 'publication_scope_required' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.organization_members m
    where m.organization_id = p_organization_id
      and m.firebase_uid = v_uid
      and m.is_active = true and m.status = 'active'
      and m.role in ('owner','admin')
  ) then
    raise exception 'storefront_publication_permission_denied' using errcode = '42501';
  end if;

  if p_enabled then
    if not exists (
      select 1 from public.stores s
      where s.organization_id = p_organization_id and s.status = 'active' and s.deleted_at is null
    ) then raise exception 'active_store_required' using errcode = '23514'; end if;

    if not exists (
      select 1 from public.products p
      where p.organization_id = p_organization_id and p.is_public = true
        and p.is_active = true and p.is_demo = false and p.deleted_at is null
    ) then raise exception 'public_product_required' using errcode = '23514'; end if;

    if not exists (
      select 1 from public.delivery_zones z
      join public.organizations o on o.id = z.organization_id
      where z.organization_id = p_organization_id and z.is_active = true
        and z.country_code = o.country_code
    ) then raise exception 'active_delivery_zone_required' using errcode = '23514'; end if;
  end if;

  update public.organizations
  set public_storefront_enabled = p_enabled, updated_at = now()
  where id = p_organization_id
  returning slug into v_slug;

  insert into public.audit_logs (
    organization_id, actor_uid, action, entity_type, entity_id, after_data
  ) values (
    p_organization_id, v_uid,
    case when p_enabled then 'storefront.enabled' else 'storefront.disabled' end,
    'organization', p_organization_id,
    jsonb_build_object('public_storefront_enabled',p_enabled)
  );

  return jsonb_build_object(
    'organization_id',p_organization_id,'slug',v_slug,
    'public_storefront_enabled',p_enabled
  );
end;
$$;

revoke all on function public.pos_set_public_storefront_enabled(uuid,boolean) from public, anon, authenticated;
grant execute on function public.pos_set_public_storefront_enabled(uuid,boolean) to authenticated;

-- POS receipts need brand settings for all active organization members.
-- Keep the full configuration private to the tenant; the public storefront has its own projection.
create or replace function public.pos_get_shop_brand_settings(p_organization_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if auth.uid() is null
     or not (
       private.is_system_owner()
       or private.has_org_role(p_organization_id, null::text[])
     ) then
    raise exception using errcode = '42501', message = 'shop_settings_forbidden';
  end if;

  select jsonb_build_object(
    'organization_name', o.name,
    'shop_brand', jsonb_build_object('shopName', o.name) || coalesce(o.settings->'shop_brand','{}'::jsonb)
  )
  into v_result
  from public.organizations o
  where o.id = p_organization_id
    and o.status = 'active'
    and o.deleted_at is null;

  if v_result is null then
    raise exception using errcode = 'P0002', message = 'organization_not_found_or_inactive';
  end if;

  return v_result;
end;
$$;

revoke all on function public.pos_get_shop_brand_settings(uuid) from public, anon, authenticated;
grant execute on function public.pos_get_shop_brand_settings(uuid) to authenticated;

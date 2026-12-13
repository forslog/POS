-- Allow the verified platform Owner to administer tax configuration across organizations.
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

  if not private.is_system_owner() then
    select * into v_member
    from public.organization_members m
    where m.organization_id = v_org and m.firebase_uid = v_uid
      and m.is_active and m.status = 'active'
    for share;
    if not found or v_member.role not in ('owner','admin') then
      raise exception 'tax_configuration_permission_denied' using errcode = '42501';
    end if;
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

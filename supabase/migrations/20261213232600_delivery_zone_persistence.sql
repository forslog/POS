alter table public.delivery_zones
  add column if not exists free_threshold_minor bigint,
  add column if not exists min_order_minor bigint not null default 0,
  add column if not exists estimated_delay_label text not null default '1–3 jours';

alter table public.delivery_zones
  add constraint delivery_zones_fee_nonnegative check (price_minor >= 0),
  add constraint delivery_zones_free_threshold_nonnegative check (free_threshold_minor is null or free_threshold_minor >= 0),
  add constraint delivery_zones_min_order_nonnegative check (min_order_minor >= 0),
  add constraint delivery_zones_delay_length check (char_length(estimated_delay_label) between 1 and 80);

create or replace function public.pos_upsert_delivery_zone(
  p_organization_id uuid,
  p_zone jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid text := auth.uid()::text;
  v_org public.organizations%rowtype;
  v_zone_id uuid := nullif(p_zone->>'zone_id','')::uuid;
  v_wilaya text := btrim(coalesce(p_zone->>'wilaya',''));
  v_commune text := btrim(coalesce(p_zone->>'commune',''));
  v_delay text := btrim(coalesce(p_zone->>'estimated_delay_label',''));
  v_fee bigint;
  v_free bigint;
  v_min bigint;
  v_active boolean;
  v_regions text[];
  v_before jsonb;
  v_after jsonb;
begin
  if v_uid is null then
    raise exception using errcode='28000', message='authentication_required';
  end if;
  if not (
    private.is_system_owner()
    or private.has_org_role(p_organization_id, array['owner','admin','manager']::text[])
  ) then
    raise exception using errcode='42501', message='delivery_zone_forbidden';
  end if;
  if jsonb_typeof(p_zone) is distinct from 'object'
     or exists (
       select 1 from jsonb_object_keys(p_zone) supplied(key)
       where supplied.key not in ('zone_id','wilaya','commune','fee_minor','free_threshold_minor','min_order_minor','estimated_delay_label','is_active')
     ) then
    raise exception using errcode='22023', message='delivery_zone_payload_invalid';
  end if;
  if v_wilaya = '' or char_length(v_wilaya)>80 or v_commune='' or char_length(v_commune)>100
     or v_delay='' or char_length(v_delay)>80 then
    raise exception using errcode='22023', message='delivery_zone_text_invalid';
  end if;
  if jsonb_typeof(p_zone->'fee_minor') is distinct from 'number'
     or (p_zone->>'fee_minor') !~ '^[0-9]{1,12}$' then
    raise exception using errcode='22023', message='delivery_zone_fee_invalid';
  end if;
  v_fee := (p_zone->>'fee_minor')::bigint;
  if p_zone ? 'free_threshold_minor' and p_zone->'free_threshold_minor' <> 'null'::jsonb then
    if jsonb_typeof(p_zone->'free_threshold_minor') is distinct from 'number'
       or (p_zone->>'free_threshold_minor') !~ '^[0-9]{1,12}$' then
      raise exception using errcode='22023', message='delivery_zone_free_threshold_invalid';
    end if;
    v_free := (p_zone->>'free_threshold_minor')::bigint;
  end if;
  if jsonb_typeof(p_zone->'min_order_minor') is distinct from 'number'
     or (p_zone->>'min_order_minor') !~ '^[0-9]{1,12}$' then
    raise exception using errcode='22023', message='delivery_zone_min_order_invalid';
  end if;
  v_min := (p_zone->>'min_order_minor')::bigint;
  if jsonb_typeof(p_zone->'is_active') is distinct from 'boolean' then
    raise exception using errcode='22023', message='delivery_zone_active_invalid';
  end if;
  v_active := (p_zone->>'is_active')::boolean;
  v_regions := array[v_wilaya, v_commune];

  select * into v_org from public.organizations
  where id=p_organization_id and status='active' and deleted_at is null
  for update;
  if not found then
    raise exception using errcode='P0002', message='organization_not_found_or_inactive';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text || ':delivery-zone:' || lower(v_wilaya) || ':' || lower(v_commune), 41));

  if exists (
    select 1 from public.delivery_zones z
    where z.organization_id=p_organization_id
      and z.country_code=v_org.country_code
      and z.regions=v_regions
      and z.is_active=true
      and (v_zone_id is null or z.id<>v_zone_id)
      and v_active=true
  ) then
    raise exception using errcode='23505', message='delivery_zone_already_exists';
  end if;

  if v_zone_id is not null then
    select to_jsonb(z) into v_before
    from public.delivery_zones z
    where z.organization_id=p_organization_id and z.id=v_zone_id
    for update;
    if v_before is null then
      raise exception using errcode='P0002', message='delivery_zone_not_found';
    end if;
    update public.delivery_zones z
    set name=v_wilaya || ' — ' || v_commune,
        country_code=v_org.country_code,
        regions=v_regions,
        price_minor=v_fee,
        free_threshold_minor=v_free,
        min_order_minor=v_min,
        estimated_delay_label=v_delay,
        is_active=v_active,
        updated_at=now()
    where z.organization_id=p_organization_id and z.id=v_zone_id
    returning to_jsonb(z) into v_after;
  else
    insert into public.delivery_zones(
      organization_id,name,country_code,regions,price_minor,
      free_threshold_minor,min_order_minor,estimated_delay_label,is_active
    ) values (
      p_organization_id,v_wilaya || ' — ' || v_commune,v_org.country_code,v_regions,
      v_fee,v_free,v_min,v_delay,v_active
    ) returning to_jsonb(delivery_zones) into v_after;
    v_zone_id := (v_after->>'id')::uuid;
  end if;

  insert into public.audit_logs(
    organization_id,actor_uid,action,entity_type,entity_id,before_data,after_data
  ) values (
    p_organization_id,v_uid,'delivery_zone.upserted','delivery_zone',v_zone_id,v_before,v_after
  );

  return v_after;
end;
$function$;

revoke all on function public.pos_upsert_delivery_zone(uuid,jsonb) from public, anon;
grant execute on function public.pos_upsert_delivery_zone(uuid,jsonb) to authenticated;

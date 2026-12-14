-- Add tenant-scoped, idempotent supplier editing and soft deactivation.
CREATE OR REPLACE FUNCTION public.pos_update_supplier(p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid text := auth.uid()::text;
  v_org uuid := nullif(p_request->>'organization_id','')::uuid;
  v_supplier_id uuid := nullif(p_request->>'supplier_id','')::uuid;
  v_key text := nullif(trim(p_request->>'idempotency_key'),'');
  v_expected_updated_at timestamptz;
  v_name text := trim(coalesce(p_request->>'name',''));
  v_contact text := trim(coalesce(p_request->>'contact_name',''));
  v_phone text := trim(coalesce(p_request->>'phone',''));
  v_email text := lower(trim(coalesce(p_request->>'email','')));
  v_wilaya text := trim(coalesce(p_request->>'wilaya',''));
  v_tax text := nullif(trim(coalesce(p_request->>'tax_number','')),'');
  v_is_active boolean;
  v_hash text;
  v_existing public.mutation_receipts%rowtype;
  v_supplier public.suppliers%rowtype;
  v_before jsonb;
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'authentication_required' using errcode='28000';
  end if;
  if v_org is null or v_supplier_id is null
     or v_key is null or v_key !~* '^[0-9a-f-]{36}$'
     or length(v_name)<2 or length(v_name)>160
     or length(v_contact)<2 or length(v_contact)>160
     or length(v_phone)<5 or length(v_phone)>40
     or length(v_email)>254
     or length(v_wilaya)<2 or length(v_wilaya)>100
     or length(coalesce(v_tax,''))>80
     or jsonb_typeof(p_request->'is_active') is distinct from 'boolean' then
    raise exception 'invalid_supplier_update_request' using errcode='22023';
  end if;
  if v_email<>'' and v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
    raise exception 'invalid_supplier_email' using errcode='22023';
  end if;
  v_is_active := (p_request->>'is_active')::boolean;
  if nullif(trim(p_request->>'expected_updated_at'),'') is not null then
    begin
      v_expected_updated_at := (p_request->>'expected_updated_at')::timestamptz;
    exception when others then
      raise exception 'invalid_supplier_version' using errcode='22023';
    end;
  end if;
  if not private.has_org_role(v_org,array['owner','admin','manager']) then
    raise exception 'supplier_permission_denied' using errcode='42501';
  end if;
  if not exists(
    select 1 from public.organizations o
    where o.id=v_org and o.status='active' and o.deleted_at is null
  ) then
    raise exception 'organization_not_active' using errcode='42501';
  end if;

  v_hash := encode(extensions.digest((p_request-'idempotency_key')::text,'sha256'),'hex');
  perform pg_advisory_xact_lock(hashtextextended(v_org::text||':supplier-update:'||v_key,17));
  select * into v_existing from public.mutation_receipts
  where organization_id=v_org and idempotency_key=v_key
  for update;
  if found then
    if v_existing.payload_hash is distinct from v_hash then
      raise exception 'supplier_idempotency_key_payload_conflict' using errcode='23505';
    end if;
    return v_existing.result || jsonb_build_object('replayed',true);
  end if;

  select * into v_supplier from public.suppliers
  where organization_id=v_org and id=v_supplier_id
  for update;
  if not found then
    raise exception 'supplier_not_found' using errcode='P0002';
  end if;
  if v_expected_updated_at is not null and v_supplier.updated_at is distinct from v_expected_updated_at then
    raise exception 'supplier_version_conflict' using errcode='40001';
  end if;

  v_before := jsonb_build_object(
    'name',v_supplier.name,'contact_name',v_supplier.contact_name,
    'phone',v_supplier.phone,'email',v_supplier.email,'wilaya',v_supplier.wilaya,
    'tax_number',v_supplier.tax_number,'is_active',v_supplier.is_active
  );
  update public.suppliers
  set name=v_name,
      contact_name=v_contact,
      phone=nullif(v_phone,''),
      email=nullif(v_email,''),
      wilaya=v_wilaya,
      tax_number=v_tax,
      address=jsonb_set(coalesce(address,'{}'::jsonb),'{wilaya}',to_jsonb(v_wilaya),true),
      is_active=v_is_active,
      updated_at=now()
  where organization_id=v_org and id=v_supplier_id
  returning * into v_supplier;

  v_result := jsonb_build_object(
    'supplier_id',v_supplier.id,'organization_id',v_org,'name',v_supplier.name,
    'contact_name',v_supplier.contact_name,'phone',coalesce(v_supplier.phone,''),
    'email',coalesce(v_supplier.email,''),'wilaya',v_supplier.wilaya,
    'tax_number',v_supplier.tax_number,'is_active',v_supplier.is_active,
    'updated_at',v_supplier.updated_at,'replayed',false
  );
  insert into public.mutation_receipts(
    organization_id,idempotency_key,payload_hash,entity_type,entity_id,result
  ) values(v_org,v_key,v_hash,'supplier',v_supplier.id,v_result);
  insert into public.audit_logs(
    organization_id,actor_uid,action,entity_type,entity_id,before_data,after_data
  ) values(
    v_org,v_uid,
    case when v_is_active then 'supplier.updated' else 'supplier.deactivated' end,
    'supplier',v_supplier.id,v_before,
    jsonb_build_object(
      'name',v_supplier.name,'contact_name',v_supplier.contact_name,
      'phone',v_supplier.phone,'email',v_supplier.email,'wilaya',v_supplier.wilaya,
      'tax_number',v_supplier.tax_number,'is_active',v_supplier.is_active
    )
  );
  return v_result;
end;
$function$
;
revoke all on function public.pos_update_supplier(jsonb) from public,anon;
grant execute on function public.pos_update_supplier(jsonb) to authenticated;

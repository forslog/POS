create or replace function public.pos_create_account_organization(p_account_id uuid, p_organization_name text)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_org_id uuid;
  v_slug text;
  v_base text;
  v_limit integer;
  v_count integer;
begin
  if v_uid is null or not private.has_customer_account_role(p_account_id,array['account_admin']::text[]) then
    raise exception 'account_admin_required' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_organization_name,''))) not between 2 and 120 then
    raise exception 'invalid_organization_name' using errcode = '22023';
  end if;
  select l.max_organizations into v_limit
  from public.customer_account_licenses l
  join public.customer_accounts a on a.id = l.account_id
  where l.account_id = p_account_id and l.status = 'active' and a.status = 'active'
    and l.starts_at <= now() and (l.expires_at is null or l.expires_at > now())
  order by l.created_at desc limit 1 for update of l;
  if v_limit is null then raise exception 'active_account_license_required' using errcode = '42501'; end if;

  -- Archived organizations still consume a purchased seat/quota until permanently purged.
  select count(*)::integer into v_count from public.organizations o
  where o.customer_account_id = p_account_id;
  if v_count >= v_limit then raise exception 'organization_quota_exceeded' using errcode = '23514'; end if;

  v_base := nullif(trim(both '-' from regexp_replace(lower(trim(p_organization_name)), '[^a-z0-9]+', '-', 'g')), '');
  if v_base is null then v_base := 'org'; end if;
  v_slug := left(v_base,55) || '-' || substr(gen_random_uuid()::text,1,8);

  insert into public.organizations(name,slug,owner_uid,customer_account_id)
  values (btrim(p_organization_name),v_slug,v_uid::text,p_account_id)
  returning id into v_org_id;

  insert into public.roles(organization_id,role_key,name,is_system)
  values
    (v_org_id,'owner','Owner',true),
    (v_org_id,'admin','Admin',true),
    (v_org_id,'manager','Manager',true),
    (v_org_id,'cashier','Cashier',true),
    (v_org_id,'courier','Courier',true);

  insert into public.role_permissions(organization_id,role_id,permission_key,allowed)
  select v_org_id,r.id,p.permission_key,true
  from public.roles r cross join public.permissions p
  where r.organization_id=v_org_id and r.role_key='owner';

  insert into public.role_permissions(organization_id,role_id,permission_key,allowed)
  select v_org_id,r.id,p.permission_key,true
  from public.roles r
  join public.permissions p on
    (r.role_key='admin' and p.permission_key not in ('organization.manage','exports.manage'))
    or (r.role_key='manager' and p.permission_key in
      ('products.read','products.create','products.update','products.update_price','stock.read','stock.adjust','stock.transfer','purchases.manage','customers.read','customers.manage','sales.read','sales.create','sales.refund','payments.create','cash.manage','discount.apply','reports.read','orders.manage','media.manage'))
    or (r.role_key='cashier' and p.permission_key in
      ('products.read','stock.read','customers.read','sales.read','sales.create','payments.create','discount.apply'))
    or (r.role_key='courier' and p.permission_key in ('orders.manage'))
  where r.organization_id=v_org_id and r.role_key<>'owner';

  insert into public.organization_members(organization_id,firebase_uid,email,display_name,role,status,joined_at,is_active)
  select v_org_id,v_uid::text,u.email,coalesce(u.raw_user_meta_data->>'full_name',u.email),'admin','active',now(),true
  from auth.users u where u.id=v_uid;

  insert into public.subscriptions(organization_id,plan_code,status) values (v_org_id,'free','active');
  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,after_data)
  values (v_org_id,v_uid::text,'organization.created','organization',v_org_id,
    jsonb_build_object('name',btrim(p_organization_name),'provisioned_by','account_admin','customer_account_id',p_account_id));

  return jsonb_build_object('ok',true,'organization_id',v_org_id,'customer_account_id',p_account_id,'membership_created',true);
end;
$function$;
revoke all on function public.pos_create_account_organization(uuid,text) from public, anon;
grant execute on function public.pos_create_account_organization(uuid,text) to authenticated;

create or replace function public.pos_assign_organization_to_customer_account(p_organization_id uuid,p_account_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_limit integer;
  v_count integer;
  v_existing_account uuid;
  v_admin_count integer;
begin
  if not private.is_system_owner() then raise exception 'system_owner_required' using errcode = '42501'; end if;
  select o.customer_account_id into v_existing_account from public.organizations o where o.id=p_organization_id for update;
  if not found then raise exception 'organization_not_found' using errcode = 'P0002'; end if;
  if v_existing_account is not null then raise exception 'organization_already_assigned_to_customer_account' using errcode = '23505'; end if;

  select l.max_organizations into v_limit
  from public.customer_account_licenses l join public.customer_accounts a on a.id=l.account_id
  where l.account_id=p_account_id and l.status='active' and a.status='active'
    and l.starts_at<=now() and (l.expires_at is null or l.expires_at>now())
  order by l.created_at desc limit 1 for update of l;
  if v_limit is null then raise exception 'active_account_license_required' using errcode = '42501'; end if;

  -- Archived organizations also occupy the account quota.
  select count(*)::integer into v_count from public.organizations o where o.customer_account_id=p_account_id;
  if v_count>=v_limit then raise exception 'organization_quota_exceeded' using errcode = '23514'; end if;

  select count(*)::integer into v_admin_count from public.customer_account_members m
  where m.account_id=p_account_id and m.role='account_admin' and m.status='active';
  if v_admin_count=0 then raise exception 'active_account_admin_required' using errcode = '23514'; end if;

  update public.organizations set customer_account_id=p_account_id,updated_at=now() where id=p_organization_id;
  insert into public.organization_members(organization_id,firebase_uid,email,display_name,role,status,joined_at,is_active)
  select p_organization_id,u.id::text,u.email,coalesce(u.raw_user_meta_data->>'full_name',u.email),
    'admin','active',now(),true
  from public.customer_account_members m join auth.users u on u.id=m.user_id
  where m.account_id=p_account_id and m.role='account_admin' and m.status='active'
  on conflict (organization_id,firebase_uid) do nothing;

  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,after_data)
  values (p_organization_id,auth.uid()::text,'organization.assigned_to_customer_account','organization',p_organization_id,
    jsonb_build_object('customer_account_id',p_account_id,'account_admin_memberships_created',v_admin_count));
  return jsonb_build_object('ok',true,'organization_id',p_organization_id,'customer_account_id',p_account_id,
    'account_admin_memberships_created',v_admin_count);
end;
$function$;
revoke all on function public.pos_assign_organization_to_customer_account(uuid,uuid) from public, anon;
grant execute on function public.pos_assign_organization_to_customer_account(uuid,uuid) to authenticated;
